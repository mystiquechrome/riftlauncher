package app.rift.companion.avatar.mc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.RemoteAssetCache;
import app.rift.companion.avatar.core.RemoteAvatarRegistry;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.ipc.RiftIpcClient;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.world.phys.Vec3;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Thin MC 26.3 adapter driving multiplayer avatar &amp; emote sync:
 * <ul>
 *   <li>Tracks nearby players in {@code mc.level.players()}, subscribes to their UUIDs over Rift IPC,
 *       and feeds live positions into {@link RemoteAvatarRegistry}</li>
 *   <li>Publishes local {@link WardrobeStorage} loadout changes (and uploads local custom {@code .bbmodel}
 *       files by SHA-256 once per hash so friends can download them)</li>
 *   <li>Parses incoming {@code companion:*} WS relay events from {@link RiftIpcClient}</li>
 *   <li>Detects nearby waiting interactive emotes for the {@code [G]} HUD prompt</li>
 * </ul>
 */
public final class NearbyPlayerTracker {
    private static final long SUBSCRIBE_MIN_INTERVAL_MS = 850L;
    private static final long SUBSCRIBE_HEARTBEAT_MS = 25_000L;
    private static final int MAX_LOCAL_UPLOAD_BYTES = 4 * 1024 * 1024;

    private final RiftIpcClient ipcClient;
    private final WardrobeStorage wardrobe;
    private final RemoteAvatarRegistry registry;

    private final Set<String> lastSubscribedUuids = new HashSet<>();
    private final Set<String> uploadRequestedShas = ConcurrentHashMap.newKeySet();
    private long lastSubscribeSentMs = 0L;
    private boolean wasInLevel = false;

    private volatile RemoteAvatarRegistry.InteractCandidate currentInteractCandidate = null;
    private volatile boolean localLoadoutDirty = true;

    public NearbyPlayerTracker(
            RiftIpcClient ipcClient,
            WardrobeStorage wardrobe,
            RemoteAvatarRegistry registry
    ) {
        this.ipcClient = ipcClient;
        this.wardrobe = wardrobe;
        this.registry = registry;
    }

    public RemoteAvatarRegistry.InteractCandidate getCurrentInteractCandidate() {
        return currentInteractCandidate;
    }

    public void markLocalLoadoutDirty() {
        this.localLoadoutDirty = true;
    }

    /** Called on IPC connect / reconnect so server receives current loadout & nearby UUIDs immediately. */
    public void onIpcConnected(Minecraft mc) {
        this.lastSubscribedUuids.clear();
        this.lastSubscribeSentMs = 0L;
        this.localLoadoutDirty = true;
        syncLocalLoadoutNow();
        if (mc != null) {
            pollNearbyPlayers(mc, true);
        }
    }

    public void tick(Minecraft mc) {
        if (mc == null || mc.level == null || mc.player == null) {
            if (wasInLevel) {
                wasInLevel = false;
                currentInteractCandidate = null;
                if (!lastSubscribedUuids.isEmpty()) {
                    lastSubscribedUuids.clear();
                    if (ipcClient.isConnected()) {
                        ipcClient.sendSubscribeNearbyUuids(List.of());
                    }
                }
                registry.clearAll();
            }
            return;
        }
        wasInLevel = true;

        if (localLoadoutDirty && ipcClient.isConnected()) {
            localLoadoutDirty = false;
            syncLocalLoadoutNow();
        }

        pollNearbyPlayers(mc, false);
    }

    private void pollNearbyPlayers(Minecraft mc, boolean forceSubscribe) {
        if (mc.level == null || mc.player == null) return;
        long now = System.currentTimeMillis();
        String selfUuid = RemoteAvatarRegistry.normalizeUuid(mc.player.getUUID().toString());

        Set<String> presentUuids = new HashSet<>();
        List<String> nearbyToSubscribe = new ArrayList<>();

        for (AbstractClientPlayer p : mc.level.players()) {
            if (p == null) continue;
            String norm = RemoteAvatarRegistry.normalizeUuid(p.getUUID().toString());
            if (norm.isEmpty()) continue;
            presentUuids.add(norm);

            String name = p.getGameProfile() != null ? p.getGameProfile().name() : p.getName().getString();
            registry.recordPlayerTransform(
                    norm,
                    name,
                    p.getX(),
                    p.getY(),
                    p.getZ(),
                    p.yBodyRot,
                    now
            );

            if (!norm.equals(selfUuid)) {
                nearbyToSubscribe.add(norm);
            }
        }

        registry.pruneAbsentPlayers(presentUuids);

        // Update [G] interactive emote prompt
        Vec3 look = mc.player.getLookAngle();
        currentInteractCandidate = registry.findInteractableEmote(
                selfUuid,
                mc.player.getX(),
                mc.player.getY(),
                mc.player.getZ(),
                look.x,
                look.z,
                now
        );

        // Sync subscription diff over Rift IPC -> Rift WS server
        if (!ipcClient.isConnected()) return;
        Set<String> nextSet = new HashSet<>(nearbyToSubscribe);
        boolean changed = !nextSet.equals(lastSubscribedUuids);
        boolean heartbeat = (now - lastSubscribeSentMs) >= SUBSCRIBE_HEARTBEAT_MS && !nextSet.isEmpty();
        if (forceSubscribe || (changed && (now - lastSubscribeSentMs) >= SUBSCRIBE_MIN_INTERVAL_MS) || heartbeat) {
            lastSubscribedUuids.clear();
            lastSubscribedUuids.addAll(nextSet);
            lastSubscribeSentMs = now;
            ipcClient.sendSubscribeNearbyUuids(nearbyToSubscribe);
        }
    }

    /** Triggers TF2-style paired emote interaction with the nearest waiting player (bound to [G]). */
    public boolean tryInteractWithNearby(Minecraft mc) {
        if (mc == null || mc.player == null || !ipcClient.isConnected()) return false;
        RemoteAvatarRegistry.InteractCandidate cand = currentInteractCandidate;
        if (cand == null) return false;
        ipcClient.sendEmoteInteract(cand.targetUuid());
        return true;
    }

    /**
     * Publishes local player's active avatar &amp; cosmetics to the Rift server.
     * Built-in presets sync instantly by ID; local custom {@code .bbmodel} files are uploaded
     * once per SHA-256 hash so remote Rift Companion players can download &amp; render them.
     */
    public void syncLocalLoadoutNow() {
        if (!ipcClient.isConnected() || wardrobe == null) return;

        WardrobeAsset activeAvatar = wardrobe.getActiveAvatar();
        List<WardrobeAsset> cosmetics = wardrobe.getEquippedCosmetics();

        String avatarId = activeAvatar != null ? activeAvatar.id() : null;
        String avatarUrl = null;
        String avatarSha = null;
        List<String> cosmeticIds = new ArrayList<>();
        List<RemoteAssetCache.SyncedAssetRef> remoteRefs = new ArrayList<>();

        if (activeAvatar != null && !activeAvatar.builtIn()) {
            RemoteAssetCache.SyncedAssetRef ref = prepareLocalAssetForSync(activeAvatar);
            if (ref != null) {
                avatarUrl = ref.modelUrl();
                avatarSha = ref.sha256();
                remoteRefs.add(ref);
            }
        }

        for (WardrobeAsset cos : cosmetics) {
            if (cos == null) continue;
            cosmeticIds.add(cos.id());
            if (!cos.builtIn()) {
                RemoteAssetCache.SyncedAssetRef ref = prepareLocalAssetForSync(cos);
                if (ref != null) {
                    remoteRefs.add(ref);
                }
            }
        }

        Integer maskBits = wardrobe.getEffectiveVanillaMask().isEmpty()
                ? null
                : wardrobe.getEffectiveVanillaMask().bits();

        ipcClient.sendAvatarLoadout(avatarId, avatarUrl, avatarSha, cosmeticIds, remoteRefs, maskBits);
    }

    private RemoteAssetCache.SyncedAssetRef prepareLocalAssetForSync(WardrobeAsset asset) {
        Path src = asset.sourceFile();
        if (src == null || !Files.isRegularFile(src)) return null;
        try {
            long size = Files.size(src);
            if (size <= 0 || size > MAX_LOCAL_UPLOAD_BYTES) return null;
            byte[] modelBytes = Files.readAllBytes(src);
            String sha = RemoteAssetCache.sha256Hex(modelBytes);

            RemoteAvatarRegistry.UploadedAssetUrl uploaded = registry.findUploadedLocalAsset(sha);
            if (uploaded != null) {
                return new RemoteAssetCache.SyncedAssetRef(
                        asset.id(),
                        asset.kind() == WardrobeAsset.Kind.AVATAR ? "avatar" : "cosmetic",
                        asset.slot(),
                        asset.displayName(),
                        uploaded.modelUrl(),
                        uploaded.manifestUrl(),
                        sha
                );
            }

            // Trigger one-time async upload via Rift Launcher -> Rift API S3
            if (uploadRequestedShas.add(sha)) {
                String modelJson = new String(modelBytes, StandardCharsets.UTF_8);
                String manifestJson = readOptionalManifestJson(asset);
                ipcClient.sendUploadAvatarAsset(
                        asset.id(),
                        asset.displayName(),
                        asset.kind() == WardrobeAsset.Kind.AVATAR ? "avatar" : "cosmetic",
                        asset.slot(),
                        sha,
                        modelJson,
                        manifestJson
                );
            }
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.debug("Skipping local asset sync for {}: {}", asset.id(), err.getMessage());
        }
        return null;
    }

    private static String readOptionalManifestJson(WardrobeAsset asset) {
        Path src = asset.sourceFile();
        if (src == null) return null;
        try {
            String fileName = src.getFileName().toString();
            String baseName = fileName.endsWith(".bbmodel")
                    ? fileName.substring(0, fileName.length() - ".bbmodel".length())
                    : fileName;
            Path sidecar = src.resolveSibling(baseName + ".meta.json");
            if (Files.isRegularFile(sidecar) && Files.size(sidecar) <= RemoteAssetCache.MAX_MANIFEST_BYTES) {
                return Files.readString(sidecar, StandardCharsets.UTF_8);
            }
            if (asset.assetDir() != null) {
                Path folderMeta = asset.assetDir().resolve("avatar.json");
                if (Files.isRegularFile(folderMeta) && Files.size(folderMeta) <= RemoteAssetCache.MAX_MANIFEST_BYTES) {
                    return Files.readString(folderMeta, StandardCharsets.UTF_8);
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    // ==================== INCOMING WS RELAY EVENTS ====================

    public void handleCompanionEvent(JsonObject root) {
        if (root == null) return;
        String type = str(root, "type", "");
        JsonObject payload = (root.has("payload") && root.get("payload").isJsonObject())
                ? root.getAsJsonObject("payload")
                : root;
        long now = System.currentTimeMillis();

        switch (type) {
            case "companion:players_state" -> {
                long serverTimeMs = lng(payload, "serverTimeMs", now);
                List<RemoteAvatarRegistry.PlayerStateSnapshot> list = new ArrayList<>();
                if (payload.has("players") && payload.get("players").isJsonArray()) {
                    for (JsonElement el : payload.getAsJsonArray("players")) {
                        if (!el.isJsonObject()) continue;
                        JsonObject po = el.getAsJsonObject();
                        String uuid = str(po, "uuid", "");
                        String playerId = str(po, "playerId", "");
                        RemoteAvatarRegistry.RemoteLoadout loadout = (po.has("loadout") && po.get("loadout").isJsonObject())
                                ? parseLoadout(po.getAsJsonObject("loadout"))
                                : null;
                        RemoteAvatarRegistry.RemoteEmote emote = (po.has("emote") && po.get("emote").isJsonObject())
                                ? parseEmote(po.getAsJsonObject("emote"))
                                : null;
                        list.add(new RemoteAvatarRegistry.PlayerStateSnapshot(uuid, playerId, loadout, emote));
                    }
                }
                registry.applyPlayersState(serverTimeMs, list, now);
            }
            case "companion:loadout_updated" -> {
                if (payload.has("loadout") && payload.get("loadout").isJsonObject()) {
                    registry.applyLoadoutUpdate(parseLoadout(payload.getAsJsonObject("loadout")));
                }
            }
            case "companion:emote_started" -> {
                long serverTimeMs = lng(payload, "serverTimeMs", now);
                if (payload.has("emote") && payload.get("emote").isJsonObject()) {
                    registry.applyEmoteStarted(parseEmote(payload.getAsJsonObject("emote")), serverTimeMs, now);
                }
            }
            case "companion:emote_stopped" -> {
                String uuid = str(payload, "uuid", "");
                String pairSid = optStr(payload, "pairSessionId");
                registry.applyEmoteStopped(uuid, pairSid);
            }
            case "companion:emote_pair_start" -> {
                registry.applyPairStart(
                        str(payload, "sessionId", ""),
                        str(payload, "emoteId", ""),
                        str(payload, "initiatorUuid", ""),
                        str(payload, "partnerUuid", ""),
                        lng(payload, "startAtMs", now),
                        lng(payload, "seed", 0L),
                        flt(payload, "distance", 1.25F),
                        lng(payload, "serverTimeMs", now),
                        now
                );
            }
            case "companion:asset_uploaded" -> {
                String assetId = str(payload, "assetId", "");
                String sha = str(payload, "sha256", "");
                String modelUrl = str(payload, "modelUrl", "");
                String manifestUrl = optStr(payload, "manifestUrl");
                if (!sha.isBlank() && !modelUrl.isBlank()) {
                    registry.recordUploadedLocalAsset(assetId, sha, modelUrl, manifestUrl);
                    localLoadoutDirty = true;
                }
            }
            default -> {
                // ignore other companion events
            }
        }
    }

    private static RemoteAvatarRegistry.RemoteLoadout parseLoadout(JsonObject obj) {
        List<String> cosmeticIds = new ArrayList<>();
        if (obj.has("cosmeticIds") && obj.get("cosmeticIds").isJsonArray()) {
            for (JsonElement el : obj.getAsJsonArray("cosmeticIds")) {
                if (el.isJsonPrimitive()) cosmeticIds.add(el.getAsString());
            }
        }
        List<RemoteAssetCache.SyncedAssetRef> assets = new ArrayList<>();
        if (obj.has("remoteAssets") && obj.get("remoteAssets").isJsonArray()) {
            for (JsonElement el : obj.getAsJsonArray("remoteAssets")) {
                if (!el.isJsonObject()) continue;
                JsonObject ao = el.getAsJsonObject();
                assets.add(new RemoteAssetCache.SyncedAssetRef(
                        str(ao, "id", ""),
                        str(ao, "kind", "cosmetic"),
                        str(ao, "slot", "other"),
                        str(ao, "name", ""),
                        str(ao, "modelUrl", ""),
                        optStr(ao, "manifestUrl"),
                        str(ao, "sha256", "")
                ));
            }
        }
        Integer maskBits = (obj.has("vanillaMaskBits") && !obj.get("vanillaMaskBits").isJsonNull())
                ? obj.get("vanillaMaskBits").getAsInt()
                : null;
        return new RemoteAvatarRegistry.RemoteLoadout(
                str(obj, "playerId", ""),
                str(obj, "uuid", ""),
                optStr(obj, "avatarId"),
                optStr(obj, "avatarUrl"),
                optStr(obj, "avatarSha256"),
                List.copyOf(cosmeticIds),
                List.copyOf(assets),
                maskBits,
                lng(obj, "updatedAtMs", 0L)
        );
    }

    private static RemoteAvatarRegistry.RemoteEmote parseEmote(JsonObject obj) {
        List<String> tags = new ArrayList<>();
        if (obj.has("tags") && obj.get("tags").isJsonArray()) {
            for (JsonElement el : obj.getAsJsonArray("tags")) {
                if (el.isJsonPrimitive()) tags.add(el.getAsString());
            }
        }
        Long pairStartAt = (obj.has("pairStartAtMs") && !obj.get("pairStartAtMs").isJsonNull())
                ? obj.get("pairStartAtMs").getAsLong()
                : null;
        Long pairSeed = (obj.has("pairSeed") && !obj.get("pairSeed").isJsonNull())
                ? obj.get("pairSeed").getAsLong()
                : null;
        return new RemoteAvatarRegistry.RemoteEmote(
                str(obj, "playerId", ""),
                str(obj, "uuid", ""),
                str(obj, "emoteId", ""),
                List.copyOf(tags),
                lng(obj, "startedAtMs", 0L),
                bool(obj, "looping", false),
                bool(obj, "syncPhase", false),
                bool(obj, "interactive", false),
                optStr(obj, "interactLabel"),
                flt(obj, "interactDistance", 1.35F),
                bool(obj, "waitingForPartner", false),
                optStr(obj, "partnerUuid"),
                optStr(obj, "pairSessionId"),
                optStr(obj, "pairRole"),
                pairStartAt,
                pairSeed,
                0L
        );
    }

    private static String str(JsonObject obj, String key, String fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsString();
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static String optStr(JsonObject obj, String key) {
        String s = str(obj, key, "");
        return s.isBlank() ? null : s;
    }

    private static boolean bool(JsonObject obj, String key, boolean fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsBoolean();
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static long lng(JsonObject obj, String key, long fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsLong();
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static float flt(JsonObject obj, String key, float fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsFloat();
        } catch (Throwable ignored) {
            return fallback;
        }
    }
}
