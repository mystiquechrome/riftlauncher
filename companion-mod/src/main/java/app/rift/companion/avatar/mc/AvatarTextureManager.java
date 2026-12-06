package app.rift.companion.avatar.mc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.BbModel;
import app.rift.companion.avatar.core.WardrobeAsset;
import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.resources.Identifier;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Thin Minecraft 26.3 GPU texture cache for Blockbench {@link WardrobeAsset} textures.
 * Handles embedded base64 PNGs, external PNG files, live player-skin texture redirects,
 * automatic alpha translucency detection, paired {@code _e} emissive textures, and hot-reload purges.
 */
public final class AvatarTextureManager {
    private static final int MAX_TEX_DIM = 1024;

    public record ResolvedTexture(
            Identifier baseId,
            boolean translucent,
            Identifier emissiveId
    ) {}

    private record UploadedTex(Identifier id, DynamicTexture dynamicTexture, boolean translucent) {}

    private final Map<String, UploadedTex> uploaded = new HashMap<>();
    private Identifier fallbackWhiteId = null;
    private DynamicTexture fallbackWhiteTex = null;
    private long cachedGeneration = -1L;

    /** Invalidates and releases all GPU textures when WardrobeStorage reloads from disk. */
    public void syncGeneration(Minecraft mc, long storageGeneration) {
        if (cachedGeneration != storageGeneration) {
            releaseUploaded(mc);
            cachedGeneration = storageGeneration;
        }
    }

    public ResolvedTexture resolve(
            Minecraft mc,
            WardrobeAsset asset,
            int textureIndex,
            Identifier playerSkinTexture
    ) {
        BbModel model = asset.model();
        if (model == null || textureIndex < 0 || textureIndex >= model.textures().size()) {
            return new ResolvedTexture(ensureWhiteTexture(mc), false, null);
        }

        BbModel.BbTexture tex = model.textures().get(textureIndex);
        if (tex.playerSkin()) {
            Identifier skin = playerSkinTexture != null ? playerSkinTexture : ensureWhiteTexture(mc);
            Identifier em = resolveEmissive(mc, asset, tex.pairedEmissiveIndex());
            return new ResolvedTexture(skin, true, em);
        }

        UploadedTex up = getOrUpload(mc, asset, tex);
        Identifier baseId = up != null ? up.id() : ensureWhiteTexture(mc);
        boolean translucent = up != null && up.translucent();
        Identifier em = resolveEmissive(mc, asset, tex.pairedEmissiveIndex());
        return new ResolvedTexture(baseId, translucent, em);
    }

    private Identifier resolveEmissive(Minecraft mc, WardrobeAsset asset, int emissiveIndex) {
        if (emissiveIndex < 0 || asset.model() == null || emissiveIndex >= asset.model().textures().size()) {
            return null;
        }
        UploadedTex up = getOrUpload(mc, asset, asset.model().textures().get(emissiveIndex));
        return up != null ? up.id() : null;
    }

    private UploadedTex getOrUpload(Minecraft mc, WardrobeAsset asset, BbModel.BbTexture tex) {
        String key = asset.id() + "#" + tex.index() + "@" + asset.lastModifiedMs();
        UploadedTex existing = uploaded.get(key);
        if (existing != null) return existing;

        NativeImage image = loadNativeImage(asset, tex);
        if (image == null) return null;

        if (image.getWidth() > MAX_TEX_DIM || image.getHeight() > MAX_TEX_DIM) {
            image.close();
            RiftCompanionClient.LOGGER.warn("Skipping oversized Blockbench texture {} in {}", tex.name(), asset.displayName());
            return null;
        }

        boolean translucent = detectPartialAlpha(image);
        String safeSlug = sanitizeId(asset.id()) + "_" + tex.index() + "_" + (System.nanoTime() & 0xFFFFF);
        Identifier id = Identifier.fromNamespaceAndPath(RiftCompanionClient.MOD_ID, "avatar_tex/" + safeSlug);
        DynamicTexture dyn = new DynamicTexture(() -> "rift_avatar_" + safeSlug, image);
        mc.getTextureManager().register(id, dyn);

        UploadedTex entry = new UploadedTex(id, dyn, translucent);
        uploaded.put(key, entry);
        return entry;
    }

    private NativeImage loadNativeImage(WardrobeAsset asset, BbModel.BbTexture tex) {
        try {
            if (tex.hasEmbeddedPng()) {
                try (InputStream in = new ByteArrayInputStream(tex.pngBytes())) {
                    return NativeImage.read(in);
                }
            }
            Path resolved = resolveExternalTexturePath(asset, tex);
            if (resolved != null && Files.isRegularFile(resolved)) {
                try (InputStream in = Files.newInputStream(resolved)) {
                    return NativeImage.read(in);
                }
            }
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.debug("Failed to load Blockbench texture {} for {}: {}",
                    tex.name(), asset.displayName(), err.getMessage());
        }
        return null;
    }

    private static Path resolveExternalTexturePath(WardrobeAsset asset, BbModel.BbTexture tex) {
        Path baseDir = asset.assetDir();
        if (baseDir == null) return null;

        if (tex.externalPath() != null && !tex.externalPath().isBlank()) {
            String cleanRel = tex.externalPath().replace('\\', '/');
            if (!cleanRel.contains("..")) {
                Path candidate = baseDir.resolve(cleanRel).normalize();
                if (candidate.startsWith(baseDir) && Files.isRegularFile(candidate)) {
                    return candidate;
                }
            }
        }
        if (tex.name() != null && !tex.name().isBlank()) {
            String fileName = tex.name().replace('\\', '/');
            int slash = fileName.lastIndexOf('/');
            if (slash >= 0) fileName = fileName.substring(slash + 1);
            if (!fileName.toLowerCase(Locale.ROOT).endsWith(".png")) {
                fileName = fileName + ".png";
            }
            Path direct = baseDir.resolve(fileName);
            if (Files.isRegularFile(direct)) return direct;
            Path inTextures = baseDir.resolve("textures").resolve(fileName);
            if (Files.isRegularFile(inTextures)) return inTextures;
        }
        return null;
    }

    private static boolean detectPartialAlpha(NativeImage img) {
        int w = img.getWidth();
        int h = img.getHeight();
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int alpha = (img.getPixel(x, y) >>> 24) & 0xFF;
                if (alpha > 0 && alpha < 255) {
                    return true;
                }
            }
        }
        return false;
    }

    private Identifier ensureWhiteTexture(Minecraft mc) {
        if (fallbackWhiteId != null) return fallbackWhiteId;
        NativeImage img = new NativeImage(2, 2, false);
        for (int y = 0; y < 2; y++) {
            for (int x = 0; x < 2; x++) {
                img.setPixel(x, y, 0xFFFFFFFF);
            }
        }
        fallbackWhiteId = Identifier.fromNamespaceAndPath(RiftCompanionClient.MOD_ID, "avatar_tex/white_fallback");
        fallbackWhiteTex = new DynamicTexture(() -> "rift_avatar_white", img);
        mc.getTextureManager().register(fallbackWhiteId, fallbackWhiteTex);
        return fallbackWhiteId;
    }

    private void releaseUploaded(Minecraft mc) {
        if (mc != null) {
            for (UploadedTex u : uploaded.values()) {
                try {
                    mc.getTextureManager().release(u.id());
                } catch (Throwable ignored) {
                }
            }
        }
        uploaded.clear();
    }

    public void dispose(Minecraft mc) {
        releaseUploaded(mc);
        if (mc != null && fallbackWhiteId != null) {
            try {
                mc.getTextureManager().release(fallbackWhiteId);
            } catch (Throwable ignored) {
            }
        }
        fallbackWhiteId = null;
        fallbackWhiteTex = null;
    }

    private static String sanitizeId(String raw) {
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = Character.toLowerCase(raw.charAt(i));
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_') {
                sb.append(c);
            } else {
                sb.append('_');
            }
        }
        String s = sb.toString();
        return s.length() > 40 ? s.substring(s.length() - 40) : s;
    }
}
