package app.rift.companion.avatar.core;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pure-Java content-addressed remote asset cache &amp; async downloader for multiplayer Blockbench models.
 * <p>
 * Security guarantees:
 * - Only downloads {@code http://} or {@code https://} URLs (never {@code file://} or arbitrary schemes)
 * - Caps payload size at {@value #MAX_DOWNLOAD_BYTES} bytes (4 MB)
 * - Verifies SHA-256 hash when provided before caching or parsing
 * - Parses via {@link BbModelParser} which enforces strict element/quad/bone/texture ceilings
 * - Never blocks the caller/render thread: cache misses trigger background fetches and return {@code null} until ready
 */
public final class RemoteAssetCache {
    public static final int MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024;
    public static final int MAX_MANIFEST_BYTES = 256 * 1024;
    private static final int MAX_MEMORY_ASSETS = 64;
    private static final long FAILED_RETRY_COOLDOWN_MS = 30_000L;

    public record SyncedAssetRef(
            String id,
            String kind,
            String slot,
            String name,
            String modelUrl,
            String manifestUrl,
            String sha256
    ) {
        public String cacheKey() {
            if (sha256 != null && !sha256.isBlank()) {
                return sha256.trim().toLowerCase(Locale.ROOT);
            }
            return sha256Hex((modelUrl != null ? modelUrl : id).getBytes(StandardCharsets.UTF_8));
        }
    }

    private final Path cacheDir;
    private final HttpClient http;
    private final ExecutorService executor;

    private final Map<String, WardrobeAsset> memoryCache = Collections.synchronizedMap(
            new LinkedHashMap<>(32, 0.75F, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, WardrobeAsset> eldest) {
                    return size() > MAX_MEMORY_ASSETS;
                }
            }
    );
    private final Set<String> inFlight = ConcurrentHashMap.newKeySet();
    private final Map<String, Long> failedUntilMs = new ConcurrentHashMap<>();

    public RemoteAssetCache(Path cacheDir) {
        this.cacheDir = cacheDir;
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(6))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.executor = Executors.newFixedThreadPool(2, r -> {
            Thread t = new Thread(r, "RiftCompanion-AvatarCache");
            t.setDaemon(true);
            return t;
        });
    }

    /**
     * Returns the parsed {@link WardrobeAsset} immediately if cached in memory; otherwise
     * schedules an async disk/HTTP load and returns {@code null} until ready.
     */
    public WardrobeAsset getOrFetchAsync(SyncedAssetRef ref) {
        if (ref == null || ref.modelUrl() == null || ref.modelUrl().isBlank()) return null;
        String key = ref.cacheKey();
        WardrobeAsset hit = memoryCache.get(key);
        if (hit != null) return hit;

        Long retryAt = failedUntilMs.get(key);
        if (retryAt != null && System.currentTimeMillis() < retryAt) {
            return null;
        }
        if (!inFlight.add(key)) {
            return null;
        }
        executor.submit(() -> {
            try {
                WardrobeAsset loaded = loadOrDownloadBlocking(ref, key);
                if (loaded != null) {
                    memoryCache.put(key, loaded);
                    failedUntilMs.remove(key);
                } else {
                    failedUntilMs.put(key, System.currentTimeMillis() + FAILED_RETRY_COOLDOWN_MS);
                }
            } catch (Throwable ignored) {
                failedUntilMs.put(key, System.currentTimeMillis() + FAILED_RETRY_COOLDOWN_MS);
            } finally {
                inFlight.remove(key);
            }
        });
        return null;
    }

    /** Synchronously inserts a pre-parsed asset into cache (useful for unit tests and local-to-remote short-circuit). */
    public void putInMemory(String cacheKey, WardrobeAsset asset) {
        if (cacheKey != null && !cacheKey.isBlank() && asset != null) {
            memoryCache.put(cacheKey.trim().toLowerCase(Locale.ROOT), asset);
        }
    }

    public WardrobeAsset getCached(String cacheKey) {
        if (cacheKey == null || cacheKey.isBlank()) return null;
        return memoryCache.get(cacheKey.trim().toLowerCase(Locale.ROOT));
    }

    public void shutdown() {
        executor.shutdownNow();
    }

    private WardrobeAsset loadOrDownloadBlocking(SyncedAssetRef ref, String key) throws Exception {
        String safeFileHash = sanitizeHex(key);
        Path modelPath = cacheDir != null ? cacheDir.resolve(safeFileHash + ".bbmodel") : null;
        Path manifestPath = cacheDir != null ? cacheDir.resolve(safeFileHash + ".meta.json") : null;

        byte[] modelBytes = null;
        byte[] manifestBytes = null;

        // 1. Try disk cache first
        if (modelPath != null && Files.isRegularFile(modelPath)) {
            byte[] diskBytes = Files.readAllBytes(modelPath);
            if (verifyHashIfExpected(diskBytes, ref.sha256())) {
                modelBytes = diskBytes;
                if (manifestPath != null && Files.isRegularFile(manifestPath)) {
                    manifestBytes = Files.readAllBytes(manifestPath);
                }
            }
        }

        // 2. Download over HTTP(S) on cache miss
        if (modelBytes == null) {
            modelBytes = downloadBytes(ref.modelUrl(), MAX_DOWNLOAD_BYTES);
            if (modelBytes == null || modelBytes.length == 0) return null;
            if (!verifyHashIfExpected(modelBytes, ref.sha256())) {
                return null; // Reject tampered / corrupted payload
            }
            if (ref.manifestUrl() != null && !ref.manifestUrl().isBlank()) {
                manifestBytes = downloadBytes(ref.manifestUrl(), MAX_MANIFEST_BYTES);
            }
            if (cacheDir != null) {
                try {
                    Files.createDirectories(cacheDir);
                    if (modelPath != null) Files.write(modelPath, modelBytes);
                    if (manifestPath != null && manifestBytes != null) Files.write(manifestPath, manifestBytes);
                } catch (Throwable ignored) {
                }
            }
        }

        String displayName = (ref.name() != null && !ref.name().isBlank()) ? ref.name() : "Remote Model";
        BbModel model = BbModelParser.parse(modelBytes, displayName);
        AvatarManifest manifest = (manifestBytes != null && manifestBytes.length > 0)
                ? AvatarManifest.parseJson(new String(manifestBytes, StandardCharsets.UTF_8))
                : AvatarManifest.EMPTY;

        WardrobeAsset.Kind kind = "avatar".equalsIgnoreCase(ref.kind()) || "model".equalsIgnoreCase(ref.kind())
                ? WardrobeAsset.Kind.AVATAR
                : WardrobeAsset.Kind.COSMETIC;
        String slot = (ref.slot() != null && !ref.slot().isBlank()) ? ref.slot() : (kind == WardrobeAsset.Kind.AVATAR ? "model" : "other");
        String assetId = (ref.id() != null && !ref.id().isBlank()) ? ref.id() : ("remote:" + safeFileHash);

        return new WardrobeAsset(
                assetId,
                displayName,
                kind,
                slot,
                model,
                manifest,
                false,
                modelPath,
                cacheDir,
                System.currentTimeMillis()
        );
    }

    private byte[] downloadBytes(String rawUrl, int maxBytes) throws Exception {
        URI uri = URI.create(rawUrl.trim());
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
            return null;
        }
        HttpRequest req = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(12))
                .GET()
                .build();
        HttpResponse<byte[]> resp = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            return null;
        }
        byte[] body = resp.body();
        if (body == null || body.length == 0 || body.length > maxBytes) {
            return null;
        }
        return body;
    }

    private static boolean verifyHashIfExpected(byte[] bytes, String expectedSha256) {
        if (expectedSha256 == null || expectedSha256.isBlank()) return true;
        String actual = sha256Hex(bytes);
        return actual.equalsIgnoreCase(expectedSha256.trim());
    }

    public static String sha256Hex(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(bytes != null ? bytes : new byte[0]));
        } catch (Throwable err) {
            return Integer.toHexString(java.util.Arrays.hashCode(bytes));
        }
    }

    private static String sanitizeHex(String raw) {
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = Character.toLowerCase(raw.charAt(i));
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
                sb.append(c);
            }
        }
        String res = sb.toString();
        if (res.isEmpty()) return "asset";
        return res.length() > 64 ? res.substring(0, 64) : res;
    }
}
