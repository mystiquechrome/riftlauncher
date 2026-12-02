package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.Identifier;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Stream;

/**
 * Local in-game screenshot gallery reader & async thumbnail cache for the running Minecraft instance.
 */
public final class ScreenshotGalleryManager {
    public record ShotItem(
            Path path,
            String fileName,
            long lastModifiedMs,
            long sizeBytes,
            boolean isToday
    ) {
        public String formattedTime() {
            return DateTimeFormatter.ofPattern("dd.MM HH:mm")
                    .withZone(ZoneId.systemDefault())
                    .format(Instant.ofEpochMilli(lastModifiedMs));
        }
    }

    public record LoadedTex(Identifier id, int width, int height) {}

    private static final int MAX_THUMB_W = 320;
    private static final int MAX_THUMB_H = 180;
    private static final int MAX_FULL_W = 960;
    private static final int MAX_FULL_H = 540;

    private final ExecutorService loader = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "RiftCompanion-Screenshots");
        t.setDaemon(true);
        return t;
    });

    private volatile List<ShotItem> items = List.of();
    private final Map<Path, LoadedTex> thumbCache = new ConcurrentHashMap<>();
    private final Set<Path> loadingThumbs = ConcurrentHashMap.newKeySet();

    private Path loadedFullPath = null;
    private LoadedTex loadedFullTex = null;
    private final Set<Path> loadingFull = ConcurrentHashMap.newKeySet();

    public Path screenshotsDir(Minecraft mc) {
        return mc.gameDirectory.toPath().resolve("screenshots");
    }

    public List<ShotItem> getItems() {
        return items;
    }

    public ShotItem getLatest() {
        List<ShotItem> list = items;
        return list.isEmpty() ? null : list.get(0);
    }

    public void refresh(Minecraft mc) {
        if (mc == null) return;
        Path dir = screenshotsDir(mc);
        loader.execute(() -> {
            List<ShotItem> found = new ArrayList<>();
            if (Files.isDirectory(dir)) {
                LocalDate today = LocalDate.now();
                try (Stream<Path> stream = Files.list(dir)) {
                    stream.filter(p -> Files.isRegularFile(p)
                                    && p.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".png"))
                            .forEach(p -> {
                                try {
                                    long mtime = Files.getLastModifiedTime(p).toMillis();
                                    long size = Files.size(p);
                                    LocalDate date = Instant.ofEpochMilli(mtime).atZone(ZoneId.systemDefault()).toLocalDate();
                                    found.add(new ShotItem(p, p.getFileName().toString(), mtime, size, date.equals(today)));
                                } catch (IOException ignored) {
                                }
                            });
                } catch (IOException ignored) {
                }
            }
            found.sort(Comparator.comparingLong(ShotItem::lastModifiedMs).reversed());
            this.items = List.copyOf(found);
        });
    }

    public LoadedTex getOrRequestThumbnail(Minecraft mc, ShotItem item) {
        LoadedTex cached = thumbCache.get(item.path());
        if (cached != null) return cached;
        if (loadingThumbs.add(item.path())) {
            loader.execute(() -> {
                try {
                    NativeImage scaled = loadScaledNativeImage(item.path(), MAX_THUMB_W, MAX_THUMB_H);
                    if (scaled != null) {
                        int w = scaled.getWidth();
                        int h = scaled.getHeight();
                        mc.execute(() -> {
                            Identifier id = Identifier.fromNamespaceAndPath(
                                    "riftcompanion",
                                    "dynamic/shot_thumb_" + Integer.toUnsignedString(item.path().hashCode())
                            );
                            mc.getTextureManager().register(id, new LinearDynamicTexture("rift_thumb", scaled));
                            thumbCache.put(item.path(), new LoadedTex(id, w, h));
                        });
                    }
                } catch (Throwable err) {
                    RiftCompanionClient.LOGGER.debug("Failed to load screenshot thumbnail: {}", err.getMessage());
                } finally {
                    loadingThumbs.remove(item.path());
                }
            });
        }
        return null;
    }

    public LoadedTex getOrRequestFullPreview(Minecraft mc, ShotItem item) {
        if (item.path().equals(loadedFullPath) && loadedFullTex != null) {
            return loadedFullTex;
        }
        if (loadingFull.add(item.path())) {
            loader.execute(() -> {
                try {
                    NativeImage scaled = loadScaledNativeImage(item.path(), MAX_FULL_W, MAX_FULL_H);
                    if (scaled != null) {
                        int w = scaled.getWidth();
                        int h = scaled.getHeight();
                        mc.execute(() -> {
                            Identifier id = Identifier.fromNamespaceAndPath("riftcompanion", "dynamic/shot_full_preview");
                            if (loadedFullTex != null) {
                                mc.getTextureManager().release(id);
                            }
                            mc.getTextureManager().register(id, new LinearDynamicTexture("rift_shot_full", scaled));
                            loadedFullPath = item.path();
                            loadedFullTex = new LoadedTex(id, w, h);
                        });
                    }
                } catch (Throwable err) {
                    RiftCompanionClient.LOGGER.debug("Failed to load full screenshot preview: {}", err.getMessage());
                } finally {
                    loadingFull.remove(item.path());
                }
            });
        }
        return thumbCache.get(item.path());
    }

    public boolean deleteScreenshot(Minecraft mc, ShotItem item) {
        try {
            Files.deleteIfExists(item.path());
            LoadedTex removed = thumbCache.remove(item.path());
            if (removed != null && mc != null) {
                mc.execute(() -> mc.getTextureManager().release(removed.id()));
            }
            if (item.path().equals(loadedFullPath)) {
                loadedFullPath = null;
                loadedFullTex = null;
            }
            refresh(mc);
            return true;
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.warn("Failed to delete screenshot: {}", err.getMessage());
            return false;
        }
    }

    public void openScreenshotsFolder(Minecraft mc) {
        if (mc == null) return;
        Path dir = screenshotsDir(mc);
        try {
            Files.createDirectories(dir);
            String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
            if (os.contains("mac")) {
                new ProcessBuilder("open", dir.toAbsolutePath().toString()).start();
            } else if (os.contains("win")) {
                new ProcessBuilder("explorer", dir.toAbsolutePath().toString()).start();
            } else {
                new ProcessBuilder("xdg-open", dir.toAbsolutePath().toString()).start();
            }
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.warn("Could not open screenshots folder: {}", err.getMessage());
        }
    }

    /**
     * Asynchronously compresses a screenshot to max 1200x800 JPEG data URL for fast chat / wall sharing.
     */
    public void encodeDataUrlAsync(Path path, java.util.function.Consumer<String> onEncoded) {
        loader.execute(() -> {
            try {
                BufferedImage src = ImageIO.read(path.toFile());
                if (src == null) return;
                int sw = src.getWidth();
                int sh = src.getHeight();
                double scale = Math.min(1.0, Math.min(1200.0 / sw, 800.0 / sh));
                int tw = Math.max(1, (int) Math.round(sw * scale));
                int th = Math.max(1, (int) Math.round(sh * scale));

                BufferedImage rgb = new BufferedImage(tw, th, BufferedImage.TYPE_INT_RGB);
                Graphics2D g2 = rgb.createGraphics();
                g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                g2.drawImage(src, 0, 0, tw, th, null);
                g2.dispose();

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                Iterator<ImageWriter> writers = ImageIO.getImageWritersByFormatName("jpeg");
                if (writers.hasNext()) {
                    ImageWriter writer = writers.next();
                    ImageWriteParam param = writer.getDefaultWriteParam();
                    if (param.canWriteCompressed()) {
                        param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                        param.setCompressionQuality(0.84F);
                    }
                    try (MemoryCacheImageOutputStream out = new MemoryCacheImageOutputStream(baos)) {
                        writer.setOutput(out);
                        writer.write(null, new IIOImage(rgb, null, null), param);
                    }
                    writer.dispose();
                    String b64 = Base64.getEncoder().encodeToString(baos.toByteArray());
                    onEncoded.accept("data:image/jpeg;base64," + b64);
                } else {
                    ImageIO.write(rgb, "png", baos);
                    String b64 = Base64.getEncoder().encodeToString(baos.toByteArray());
                    onEncoded.accept("data:image/png;base64," + b64);
                }
            } catch (Throwable err) {
                RiftCompanionClient.LOGGER.warn("Failed to encode screenshot: {}", err.getMessage());
            }
        });
    }

    public void dispose(Minecraft mc) {
        loader.shutdownNow();
        if (mc != null && mc.getTextureManager() != null) {
            for (LoadedTex tex : thumbCache.values()) {
                mc.getTextureManager().release(tex.id());
            }
            if (loadedFullTex != null) {
                mc.getTextureManager().release(loadedFullTex.id());
            }
        }
        thumbCache.clear();
        loadedFullTex = null;
        loadedFullPath = null;
    }

    private static NativeImage loadScaledNativeImage(Path path, int maxW, int maxH) throws IOException {
        BufferedImage src = ImageIO.read(path.toFile());
        if (src == null) return null;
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
}
