package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.Identifier;

import javax.imageio.ImageIO;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Asynchronous image decoder & GPU texture cache for inline chat screenshots
 * (supports both data:image/...;base64,... URLs and http(s):// remote URLs).
 */
public final class ChatImageCache {
    public record LoadedTex(Identifier id, int width, int height) {}

    private static final int MAX_THUMB_W = 360;
    private static final int MAX_THUMB_H = 220;
    private static final int MAX_FULL_W = 1024;
    private static final int MAX_FULL_H = 640;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    private final ExecutorService loader = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "RiftCompanion-ChatImages");
        t.setDaemon(true);
        return t;
    });

    private final Map<String, LoadedTex> thumbCache = new ConcurrentHashMap<>();
    private final Set<String> loadingThumbs = ConcurrentHashMap.newKeySet();
    private final Set<String> failedSources = ConcurrentHashMap.newKeySet();

    private volatile String fullSourceKey = null;
    private volatile LoadedTex fullTex = null;
    private final Set<String> loadingFull = ConcurrentHashMap.newKeySet();

    public boolean hasFailed(String source) {
        return source != null && failedSources.contains(cacheKey(source));
    }

    public LoadedTex getOrRequestThumb(Minecraft mc, String source) {
        if (mc == null || source == null || source.isBlank()) return null;
        String key = cacheKey(source);
        LoadedTex cached = thumbCache.get(key);
        if (cached != null) return cached;
        if (failedSources.contains(key)) return null;

        if (loadingThumbs.add(key)) {
            loader.execute(() -> {
                try {
                    BufferedImage raw = fetchOrDecode(source);
                    if (raw == null) {
                        failedSources.add(key);
                        return;
                    }
                    NativeImage scaled = scaleToNativeImage(raw, MAX_THUMB_W, MAX_THUMB_H);
                    int w = scaled.getWidth();
                    int h = scaled.getHeight();
                    mc.execute(() -> {
                        Identifier id = Identifier.fromNamespaceAndPath(
                                "riftcompanion",
                                "dynamic/chat_img_" + Integer.toUnsignedString(key.hashCode())
                        );
                        mc.getTextureManager().register(id, new LinearDynamicTexture("rift_chat_thumb", scaled));
                        thumbCache.put(key, new LoadedTex(id, w, h));
                    });
                } catch (Throwable err) {
                    failedSources.add(key);
                    RiftCompanionClient.LOGGER.debug("Chat image thumb decode failed: {}", err.getMessage());
                } finally {
                    loadingThumbs.remove(key);
                }
            });
        }
        return null;
    }

    public LoadedTex getOrRequestFull(Minecraft mc, String source) {
        if (mc == null || source == null || source.isBlank()) return null;
        String key = cacheKey(source);
        if (key.equals(fullSourceKey) && fullTex != null) {
            return fullTex;
        }
        if (loadingFull.add(key)) {
            loader.execute(() -> {
                try {
                    BufferedImage raw = fetchOrDecode(source);
                    if (raw == null) return;
                    NativeImage scaled = scaleToNativeImage(raw, MAX_FULL_W, MAX_FULL_H);
                    int w = scaled.getWidth();
                    int h = scaled.getHeight();
                    mc.execute(() -> {
                        Identifier id = Identifier.fromNamespaceAndPath("riftcompanion", "dynamic/chat_img_full");
                        if (fullTex != null) {
                            mc.getTextureManager().release(id);
                        }
                        mc.getTextureManager().register(id, new LinearDynamicTexture("rift_chat_full", scaled));
                        fullSourceKey = key;
                        fullTex = new LoadedTex(id, w, h);
                    });
                } catch (Throwable err) {
                    RiftCompanionClient.LOGGER.debug("Chat full image decode failed: {}", err.getMessage());
                } finally {
                    loadingFull.remove(key);
                }
            });
        }
        return thumbCache.get(key);
    }

    public void dispose(Minecraft mc) {
        loader.shutdownNow();
        if (mc != null && mc.getTextureManager() != null) {
            for (LoadedTex tex : thumbCache.values()) {
                mc.getTextureManager().release(tex.id());
            }
            if (fullTex != null) {
                mc.getTextureManager().release(fullTex.id());
            }
        }
        thumbCache.clear();
        fullTex = null;
        fullSourceKey = null;
    }

    private BufferedImage fetchOrDecode(String source) throws Exception {
        String trimmed = source.trim();
        if (trimmed.startsWith("data:")) {
            int comma = trimmed.indexOf(',');
            if (comma < 0) return null;
            String b64 = trimmed.substring(comma + 1).replaceAll("\\s+", "");
            byte[] bytes = Base64.getDecoder().decode(b64);
            return ImageIO.read(new ByteArrayInputStream(bytes));
        }
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            HttpRequest req = HttpRequest.newBuilder(URI.create(trimmed))
                    .timeout(Duration.ofSeconds(8))
                    .GET()
                    .build();
            HttpResponse<byte[]> res = httpClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
            if (res.statusCode() >= 200 && res.statusCode() < 300 && res.body() != null) {
                return ImageIO.read(new ByteArrayInputStream(res.body()));
            }
        }
        return null;
    }

    private static NativeImage scaleToNativeImage(BufferedImage src, int maxW, int maxH) {
        int sw = src.getWidth();
        int sh = src.getHeight();
        double scale = Math.min(1.0, Math.min((double) maxW / sw, (double) maxH / sh));
        int tw = Math.max(1, (int) Math.round(sw * scale));
        int th = Math.max(1, (int) Math.round(sh * scale));

        BufferedImage scaled = new BufferedImage(tw, th, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g2 = scaled.createGraphics();
        g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g2.drawImage(src, 0, 0, tw, th, null);
        g2.dispose();

        NativeImage out = new NativeImage(tw, th, false);
        for (int y = 0; y < th; y++) {
            for (int x = 0; x < tw; x++) {
                out.setPixel(x, y, scaled.getRGB(x, y));
            }
        }
        return out;
    }

    private static String cacheKey(String source) {
        if (source.length() <= 160) return source;
        return source.substring(0, 64) + ":" + source.length() + ":" + source.hashCode();
    }
}
