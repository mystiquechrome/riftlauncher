package app.rift.companion.ipc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.RemoteAssetCache;
import app.rift.companion.state.CompanionState;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.SharedConstants;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Local WebSocket IPC client connecting Rift Companion to Rift Launcher
 * using the standard JDK 25 {@link java.net.http.WebSocket} API.
 */
public final class RiftIpcClient {
    public record ToastPayload(
            String kind,
            String title,
            String body,
            String peerId,
            String senderUsername,
            String senderUuid
    ) {}

    private static final Gson GSON = new Gson();

    private final CompanionState state;
    private final Consumer<ToastPayload> onToast;
    private final Runnable onConnectedCallback;
    private volatile Consumer<JsonObject> onCompanionEvent;

    private final int port;
    private final String token;
    private final String instanceId;
    private final String instanceName;

    private final HttpClient httpClient;
    private final ScheduledExecutorService scheduler;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final AtomicBoolean connecting = new AtomicBoolean(false);

    private volatile WebSocket socket;
    private int reconnectDelaySec = 1;

    public RiftIpcClient(
            CompanionState state,
            Consumer<ToastPayload> onToast,
            Runnable onConnectedCallback
    ) {
        this.state = state;
        this.onToast = onToast;
        this.onConnectedCallback = onConnectedCallback;

        this.port = parsePort(System.getProperty("rift.ipc.port", ""));
        this.token = System.getProperty("rift.ipc.token", "").trim();
        this.instanceId = System.getProperty("rift.instance.id", "").trim();
        this.instanceName = System.getProperty("rift.instance.name", "").trim();

        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(4))
                .build();
        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "RiftCompanion-IPC");
            t.setDaemon(true);
            return t;
        });
    }

    public boolean isConfigured() {
        return port > 0 && !token.isEmpty();
    }

    public boolean isConnected() {
        return socket != null && state.getConnectionStatus() == CompanionState.ConnectionStatus.CONNECTED;
    }

    public void setCompanionEventHandler(Consumer<JsonObject> handler) {
        this.onCompanionEvent = handler;
    }

    public void start() {
        if (!isConfigured()) {
            RiftCompanionClient.LOGGER.info(
                    "Rift IPC parameters not set (-Drift.ipc.port / -Drift.ipc.token); running in standalone mode."
            );
            state.setConnectionStatus(CompanionState.ConnectionStatus.STANDALONE);
            return;
        }
        state.setLauncherInfo("", instanceId, instanceName);
        connectAsync();
        scheduler.scheduleAtFixedRate(this::sendPingIfConnected, 20, 20, TimeUnit.SECONDS);
    }

    public void shutdown() {
        closed.set(true);
        WebSocket ws = this.socket;
        this.socket = null;
        if (ws != null) {
            try {
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "shutdown");
            } catch (Throwable ignored) {
            }
        }
        scheduler.shutdownNow();
    }

    private void connectAsync() {
        if (closed.get() || !isConfigured()) return;
        if (!connecting.compareAndSet(false, true)) return;

        state.setConnectionStatus(CompanionState.ConnectionStatus.CONNECTING);
        URI uri = URI.create("ws://127.0.0.1:" + port + "/");

        httpClient.newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(4))
                .buildAsync(uri, new SocketListener())
                .whenComplete((ws, err) -> {
                    connecting.set(false);
                    if (err != null || ws == null) {
                        RiftCompanionClient.LOGGER.debug("Rift IPC connection failed: {}",
                                err != null ? err.getMessage() : "null socket");
                        state.setConnectionStatus(CompanionState.ConnectionStatus.DISCONNECTED);
                        scheduleReconnect();
                        return;
                    }
                    this.socket = ws;
                    this.reconnectDelaySec = 1;
                    sendHandshake();
                });
    }

    private void scheduleReconnect() {
        if (closed.get() || !isConfigured()) return;
        int delay = reconnectDelaySec;
        reconnectDelaySec = Math.min(reconnectDelaySec * 2, 15);
        scheduler.schedule(this::connectAsync, delay, TimeUnit.SECONDS);
    }

    private void sendHandshake() {
        String mcVer = "26.3";
        try {
            mcVer = SharedConstants.getCurrentVersion().name();
        } catch (Throwable ignored) {
        }
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "handshake");
        msg.addProperty("token", token);
        msg.addProperty("instance_id", instanceId);
        msg.addProperty("mod_version", RiftCompanionClient.MOD_VERSION);
        msg.addProperty("mc_version", mcVer);
        sendJson(msg);
    }

    private void sendPingIfConnected() {
        if (socket != null && state.getConnectionStatus() == CompanionState.ConnectionStatus.CONNECTED) {
            JsonObject msg = new JsonObject();
            msg.addProperty("type", "ping");
            sendJson(msg);
        }
    }

    public void sendPresenceUpdate(String presenceState, String detail, String serverAddress) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "presence_update");
        msg.addProperty("state", presenceState);
        if (detail != null && !detail.isBlank()) {
            msg.addProperty("detail", detail);
        }
        if (serverAddress != null && !serverAddress.isBlank()) {
            msg.addProperty("server_address", serverAddress);
        }
        sendJson(msg);
    }

    public void sendMessage(String peerId, String text) {
        sendRichMessage(peerId, text, null, null, null, null);
    }

    public void sendRichMessage(
            String peerId,
            String text,
            String replyToId,
            String sharedPackId,
            String sharedPackName,
            String imageDataUrl
    ) {
        sendRichMessage(peerId, text, replyToId, null, sharedPackId, sharedPackName, null, imageDataUrl);
    }

    public void sendRichMessage(
            String peerId,
            String text,
            String replyToId,
            String forwardedFromUsername,
            String sharedPackId,
            String sharedPackName,
            String sharedPostId,
            String imageDataUrl
    ) {
        if (peerId == null || peerId.isBlank()) return;
        String trimmed = text != null ? text.trim() : "";
        boolean hasReply = replyToId != null && !replyToId.isBlank();
        boolean hasFwd = forwardedFromUsername != null && !forwardedFromUsername.isBlank();
        boolean hasPack = sharedPackId != null && !sharedPackId.isBlank();
        boolean hasPost = sharedPostId != null && !sharedPostId.isBlank();
        boolean hasImg = imageDataUrl != null && !imageDataUrl.isBlank();
        if (trimmed.isEmpty() && !hasPack && !hasPost && !hasImg) return;

        if (!hasFwd && !hasPost) {
            state.appendOptimisticMessage(peerId, trimmed, replyToId, sharedPackId, sharedPackName, hasImg, imageDataUrl);
        }

        JsonObject msg = new JsonObject();
        msg.addProperty("type", "send_message");
        msg.addProperty("peer_id", peerId);
        msg.addProperty("text", trimmed);
        if (hasReply) msg.addProperty("reply_to_id", replyToId);
        if (hasFwd) msg.addProperty("forwarded_from_username", forwardedFromUsername);
        if (hasPack) msg.addProperty("shared_pack_id", sharedPackId);
        if (hasPost) msg.addProperty("shared_post_id", sharedPostId);
        if (hasImg) msg.addProperty("image_data", imageDataUrl);
        sendJson(msg);
    }

    public void editMessage(String messageId, String text) {
        if (messageId == null || messageId.isBlank() || text == null || text.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "edit_message");
        msg.addProperty("message_id", messageId);
        msg.addProperty("text", text.trim());
        sendJson(msg);
    }

    public void deleteMessage(String messageId) {
        if (messageId == null || messageId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "delete_message");
        msg.addProperty("message_id", messageId);
        sendJson(msg);
    }

    public void togglePinMessage(String peerId, String messageId) {
        if (peerId == null || peerId.isBlank() || messageId == null || messageId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "toggle_pin_message");
        msg.addProperty("peer_id", peerId);
        msg.addProperty("message_id", messageId);
        sendJson(msg);
    }

    public void updateMyProfile(String bio, String bannerPreset, String presence) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "update_my_profile");
        if (bio != null) msg.addProperty("bio", bio);
        if (bannerPreset != null && !bannerPreset.isBlank()) msg.addProperty("banner_preset", bannerPreset);
        if (presence != null && !presence.isBlank()) msg.addProperty("presence", presence);
        sendJson(msg);
    }

    public void createWallPost(String text, String imageDataUrl) {
        createWallPost(text, imageDataUrl, null, "me");
    }

    public void createWallPost(String text, String imageDataUrl, String attachedPackId, String wallOwnerId) {
        String trimmed = text != null ? text.trim() : "";
        boolean hasImg = imageDataUrl != null && !imageDataUrl.isBlank();
        boolean hasPack = attachedPackId != null && !attachedPackId.isBlank();
        if (trimmed.isEmpty() && !hasImg && !hasPack) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "create_wall_post");
        msg.addProperty("text", trimmed);
        if (hasImg) msg.addProperty("image_data", imageDataUrl);
        if (hasPack) msg.addProperty("attached_pack_id", attachedPackId);
        if (wallOwnerId != null && !wallOwnerId.isBlank()) msg.addProperty("wall_owner_id", wallOwnerId);
        sendJson(msg);
    }

    public void editWallPost(String postId, String text) {
        if (postId == null || postId.isBlank() || text == null || text.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "edit_wall_post");
        msg.addProperty("post_id", postId);
        msg.addProperty("text", text.trim());
        sendJson(msg);
    }

    public void deleteWallPost(String postId) {
        if (postId == null || postId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "delete_wall_post");
        msg.addProperty("post_id", postId);
        sendJson(msg);
    }

    public void togglePostLike(String postId) {
        if (postId == null || postId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "toggle_post_like");
        msg.addProperty("post_id", postId);
        sendJson(msg);
    }

    public void addPostComment(String postId, String text, String parentId, String replyToId) {
        if (postId == null || postId.isBlank() || text == null || text.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "add_post_comment");
        msg.addProperty("post_id", postId);
        msg.addProperty("text", text.trim());
        if (parentId != null && !parentId.isBlank()) msg.addProperty("parent_id", parentId);
        if (replyToId != null && !replyToId.isBlank()) msg.addProperty("reply_to_id", replyToId);
        sendJson(msg);
    }

    public void deletePostComment(String postId, String commentId) {
        if (postId == null || postId.isBlank() || commentId == null || commentId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "delete_post_comment");
        msg.addProperty("post_id", postId);
        msg.addProperty("comment_id", commentId);
        sendJson(msg);
    }

    public void toggleCommentLike(String postId, String commentId) {
        if (postId == null || postId.isBlank() || commentId == null || commentId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "toggle_comment_like");
        msg.addProperty("post_id", postId);
        msg.addProperty("comment_id", commentId);
        sendJson(msg);
    }

    public void togglePackLike(String packId) {
        if (packId == null || packId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "toggle_pack_like");
        msg.addProperty("pack_id", packId);
        sendJson(msg);
    }

    public void searchPlayers(String query) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "search_players");
        msg.addProperty("query", query == null ? "" : query.trim());
        sendJson(msg);
    }

    public void markRead(String peerId) {
        if (peerId == null || peerId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "mark_read");
        msg.addProperty("peer_id", peerId);
        sendJson(msg);
    }

    public void setTyping(String peerId, boolean isTyping) {
        if (peerId == null || peerId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "set_typing");
        msg.addProperty("peer_id", peerId);
        msg.addProperty("is_typing", isTyping);
        sendJson(msg);
    }

    public void setPresenceStatus(String status) {
        if (status == null || status.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "set_presence_status");
        msg.addProperty("status", status);
        sendJson(msg);
    }

    public void friendAction(String playerId, String action) {
        if (playerId == null || action == null) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "friend_action");
        msg.addProperty("player_id", playerId);
        msg.addProperty("action", action);
        sendJson(msg);
    }

    public void openLauncherPage(String section, String targetId) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "open_launcher_page");
        msg.addProperty("section", section);
        if (targetId != null && !targetId.isBlank()) {
            msg.addProperty("target_id", targetId);
        }
        sendJson(msg);
    }

    public void markSocialNotificationsRead(String notificationId) {
        if (notificationId != null && !notificationId.isBlank()) {
            state.markSocialNotificationReadLocally(notificationId);
        } else {
            state.markAllSocialNotificationsReadLocally();
        }
        openLauncherPage("mark_notifications_read", notificationId);
    }

    public void requestInstallPack(String packId) {
        if (packId == null || packId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "request_install_pack");
        msg.addProperty("pack_id", packId);
        sendJson(msg);
    }

    // ==================== MULTIPLAYER AVATAR & EMOTE SYNC ====================

    public void sendSubscribeNearbyUuids(List<String> uuids) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "subscribe_nearby_uuids");
        JsonArray arr = new JsonArray();
        if (uuids != null) {
            for (String u : uuids) {
                if (u != null && !u.isBlank()) arr.add(u);
            }
        }
        msg.add("uuids", arr);
        sendJson(msg);
    }

    public void sendAvatarLoadout(
            String avatarId,
            String avatarUrl,
            String avatarSha256,
            List<String> cosmeticIds,
            List<RemoteAssetCache.SyncedAssetRef> remoteAssets,
            Integer vanillaMaskBits
    ) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "sync_avatar_loadout");
        if (avatarId != null && !avatarId.isBlank()) msg.addProperty("avatar_id", avatarId);
        if (avatarUrl != null && !avatarUrl.isBlank()) msg.addProperty("avatar_url", avatarUrl);
        if (avatarSha256 != null && !avatarSha256.isBlank()) msg.addProperty("avatar_sha256", avatarSha256);

        JsonArray cosArr = new JsonArray();
        if (cosmeticIds != null) {
            for (String cid : cosmeticIds) {
                if (cid != null && !cid.isBlank()) cosArr.add(cid);
            }
        }
        msg.add("cosmetic_ids", cosArr);

        JsonArray assetsArr = new JsonArray();
        if (remoteAssets != null) {
            for (RemoteAssetCache.SyncedAssetRef ref : remoteAssets) {
                if (ref == null || ref.modelUrl() == null || ref.modelUrl().isBlank()) continue;
                JsonObject ro = new JsonObject();
                ro.addProperty("id", ref.id());
                ro.addProperty("kind", ref.kind());
                ro.addProperty("slot", ref.slot());
                ro.addProperty("name", ref.name());
                ro.addProperty("modelUrl", ref.modelUrl());
                if (ref.manifestUrl() != null && !ref.manifestUrl().isBlank()) {
                    ro.addProperty("manifestUrl", ref.manifestUrl());
                }
                if (ref.sha256() != null && !ref.sha256().isBlank()) {
                    ro.addProperty("sha256", ref.sha256());
                }
                assetsArr.add(ro);
            }
        }
        msg.add("remote_assets", assetsArr);
        if (vanillaMaskBits != null) {
            msg.addProperty("vanilla_mask_bits", vanillaMaskBits);
        }
        sendJson(msg);
    }

    public void sendUploadAvatarAsset(
            String assetId,
            String name,
            String kind,
            String slot,
            String sha256,
            String modelJson,
            String manifestJson
    ) {
        if (assetId == null || sha256 == null || modelJson == null || modelJson.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "upload_avatar_asset");
        msg.addProperty("asset_id", assetId);
        msg.addProperty("name", name != null ? name : "");
        msg.addProperty("kind", kind != null ? kind : "cosmetic");
        msg.addProperty("slot", slot != null ? slot : "other");
        msg.addProperty("sha256", sha256);
        msg.addProperty("model_json", modelJson);
        if (manifestJson != null && !manifestJson.isBlank()) {
            msg.addProperty("manifest_json", manifestJson);
        }
        sendJson(msg);
    }

    public void sendEmotePlay(
            String emoteId,
            List<String> tags,
            boolean looping,
            boolean syncPhase,
            boolean interactive,
            String interactLabel,
            float interactDistance
    ) {
        if (emoteId == null || emoteId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "play_emote");
        msg.addProperty("emote_id", emoteId);
        JsonArray tagArr = new JsonArray();
        if (tags != null) {
            for (String t : tags) {
                if (t != null && !t.isBlank()) tagArr.add(t);
            }
        }
        msg.add("tags", tagArr);
        msg.addProperty("looping", looping);
        msg.addProperty("sync_phase", syncPhase);
        msg.addProperty("interactive", interactive);
        if (interactLabel != null && !interactLabel.isBlank()) {
            msg.addProperty("interact_label", interactLabel);
        }
        msg.addProperty("interact_distance", interactDistance);
        sendJson(msg);
    }

    public void sendEmoteStop() {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "stop_emote");
        sendJson(msg);
    }

    public void sendEmoteInteract(String targetUuid) {
        if (targetUuid == null || targetUuid.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "interact_emote");
        msg.addProperty("target_uuid", targetUuid);
        sendJson(msg);
    }

    private void sendJson(JsonObject payload) {
        WebSocket ws = this.socket;
        if (ws == null) return;
        try {
            ws.sendText(GSON.toJson(payload), true);
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.debug("Failed to send Rift IPC message: {}", err.getMessage());
        }
    }

    private void handleIncomingText(String text) {
        try {
            JsonObject obj = JsonParser.parseString(text).getAsJsonObject();
            String type = str(obj, "type", "");
            switch (type) {
                case "welcome" -> {
                    state.setLauncherInfo(
                            str(obj, "launcher_version", ""),
                            str(obj, "instance_id", instanceId),
                            str(obj, "instance_name", instanceName)
                    );
                    state.setConnectionStatus(CompanionState.ConnectionStatus.CONNECTED);
                    RiftCompanionClient.LOGGER.info("Connected to Rift Launcher {}", state.getLauncherVersion());
                    if (onConnectedCallback != null) {
                        onConnectedCallback.run();
                    }
                }
                case "state_snapshot" -> state.updateSnapshot(parseSnapshot(obj));
                case "toast" -> {
                    ToastPayload payload = new ToastPayload(
                            str(obj, "kind", "info"),
                            str(obj, "title", "Rift"),
                            str(obj, "body", ""),
                            str(obj, "peer_id", ""),
                            str(obj, "sender_username", ""),
                            str(obj, "sender_uuid", "")
                    );
                    state.recordActivity(payload.kind(), payload.title(), payload.body(), payload.peerId());
                    if (onToast != null) {
                        onToast.accept(payload);
                    }
                }
                case "error" -> RiftCompanionClient.LOGGER.warn("Rift IPC error: {}", str(obj, "message", "unknown"));
                case "companion:players_state",
                     "companion:loadout_updated",
                     "companion:emote_started",
                     "companion:emote_stopped",
                     "companion:emote_pair_start",
                     "companion:asset_uploaded",
                     "accessories:updated" -> {
                    Consumer<JsonObject> handler = this.onCompanionEvent;
                    if (handler != null) {
                        handler.accept(obj);
                    }
                }
                default -> {
                    // ignore pong or unknown future messages
                }
            }
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.debug("Malformed Rift IPC message: {}", err.getMessage());
        }
    }

    private static CompanionState.FriendInfo parsePlayer(JsonObject f) {
        List<String> mutuals = new ArrayList<>();
        if (f.has("mutual_friend_ids") && f.get("mutual_friend_ids").isJsonArray()) {
            for (JsonElement el : f.getAsJsonArray("mutual_friend_ids")) {
                if (el.isJsonPrimitive()) mutuals.add(el.getAsString());
            }
        }
        return new CompanionState.FriendInfo(
                str(f, "id", ""),
                str(f, "username", "Player"),
                str(f, "uuid", ""),
                str(f, "bio", ""),
                CompanionState.parseHexColor(str(f, "banner_color", "#3A4733"), 0x3A4733),
                str(f, "banner_url", ""),
                str(f, "custom_avatar_url", ""),
                str(f, "presence", "offline"),
                str(f, "playing_label", ""),
                str(f, "server_address", ""),
                str(f, "last_seen_at", ""),
                dbl(f, "playtime_hours", 0.0),
                integer(f, "friends_count", 0),
                List.copyOf(mutuals),
                str(f, "relation", "friend"),
                bool(f, "is_favorite", false),
                bool(f, "is_muted", false),
                integer(f, "unread_count", 0),
                bool(f, "typing", false),
                str(f, "last_message_preview", ""),
                str(f, "last_message_at", ""),
                bool(f, "last_message_mine", false),
                bool(f, "last_message_read", true)
        );
    }

    private static CompanionState.Snapshot parseSnapshot(JsonObject root) {
        int accentRgb = CompanionState.parseHexColor(str(root, "accent_color", "#e6e6e6"), 0xE6E6E6);
        String language = str(root, "language", "ru");
        String theme = str(root, "theme", "dark");
        boolean windowTransparency = bool(root, "window_transparency", true);
        boolean socialConnected = bool(root, "social_connected", false);

        CompanionState.MeInfo me = CompanionState.MeInfo.empty("Player", "");
        if (root.has("me") && root.get("me").isJsonObject()) {
            JsonObject m = root.getAsJsonObject("me");
            me = new CompanionState.MeInfo(
                    str(m, "id", "me"),
                    str(m, "username", "Player"),
                    str(m, "uuid", ""),
                    str(m, "bio", ""),
                    str(m, "banner_preset", "pine"),
                    CompanionState.parseHexColor(str(m, "banner_color", "#3A4733"), 0x3A4733),
                    str(m, "banner_url", ""),
                    str(m, "custom_avatar_url", ""),
                    str(m, "presence", "in_game"),
                    dbl(m, "playtime_hours", 0.0),
                    integer(m, "friends_count", 0),
                    integer(m, "packs_count", 0),
                    integer(m, "media_count", 0)
            );
        }

        CompanionState.InstanceInfo instance = null;
        if (root.has("instance") && root.get("instance").isJsonObject()) {
            JsonObject inst = root.getAsJsonObject("instance");
            List<CompanionState.ModEntry> mods = new ArrayList<>();
            if (inst.has("mods") && inst.get("mods").isJsonArray()) {
                for (JsonElement el : inst.getAsJsonArray("mods")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject mo = el.getAsJsonObject();
                    mods.add(new CompanionState.ModEntry(
                            str(mo, "file_name", ""),
                            str(mo, "name", ""),
                            str(mo, "version", ""),
                            bool(mo, "enabled", true)
                    ));
                }
            }
            instance = new CompanionState.InstanceInfo(
                    str(inst, "id", ""),
                    str(inst, "name", ""),
                    str(inst, "mc_version", ""),
                    str(inst, "loader", ""),
                    str(inst, "loader_version", ""),
                    integer(inst, "mod_count", mods.size()),
                    lng(inst, "playtime_seconds", 0L),
                    str(inst, "published_pack_id", ""),
                    str(inst, "published_pack_name", ""),
                    List.copyOf(mods)
            );
        }

        List<CompanionState.FriendInfo> friends = new ArrayList<>();
        if (root.has("friends") && root.get("friends").isJsonArray()) {
            JsonArray arr = root.getAsJsonArray("friends");
            for (JsonElement el : arr) {
                if (!el.isJsonObject()) continue;
                friends.add(parsePlayer(el.getAsJsonObject()));
            }
        }

        List<CompanionState.FriendInfo> discoverPlayers = new ArrayList<>();
        if (root.has("discover_players") && root.get("discover_players").isJsonArray()) {
            for (JsonElement el : root.getAsJsonArray("discover_players")) {
                if (!el.isJsonObject()) continue;
                discoverPlayers.add(parsePlayer(el.getAsJsonObject()));
            }
        }

        List<CompanionState.ChatMessage> messages = new ArrayList<>();
        if (root.has("messages") && root.get("messages").isJsonArray()) {
            for (JsonElement el : root.getAsJsonArray("messages")) {
                if (!el.isJsonObject()) continue;
                JsonObject msg = el.getAsJsonObject();
                messages.add(new CompanionState.ChatMessage(
                        str(msg, "id", ""),
                        str(msg, "peer_id", ""),
                        str(msg, "sender_id", ""),
                        str(msg, "text", ""),
                        str(msg, "created_at", ""),
                        bool(msg, "read", true),
                        bool(msg, "edited", false),
                        str(msg, "reply_to_id", ""),
                        str(msg, "forwarded_from_username", ""),
                        str(msg, "shared_pack_id", ""),
                        str(msg, "shared_pack_name", ""),
                        str(msg, "shared_post_id", ""),
                        bool(msg, "has_image", false),
                        str(msg, "image_url", ""),
                        bool(msg, "has_video", false)
                ));
            }
        }

        Map<String, String> pinnedMessages = new HashMap<>();
        if (root.has("pinned_messages") && root.get("pinned_messages").isJsonObject()) {
            JsonObject pm = root.getAsJsonObject("pinned_messages");
            for (String k : pm.keySet()) {
                String v = str(pm, k, "");
                if (!v.isBlank()) pinnedMessages.put(k, v);
            }
        }

        List<CompanionState.PackInfo> packs = new ArrayList<>();
        if (root.has("packs") && root.get("packs").isJsonArray()) {
            for (JsonElement el : root.getAsJsonArray("packs")) {
                if (!el.isJsonObject()) continue;
                JsonObject p = el.getAsJsonObject();
                packs.add(new CompanionState.PackInfo(
                        str(p, "id", ""),
                        str(p, "owner_id", ""),
                        str(p, "owner_name", ""),
                        str(p, "name", ""),
                        str(p, "description", ""),
                        str(p, "mc_version", ""),
                        str(p, "loader", ""),
                        integer(p, "mod_count", 0),
                        str(p, "revision", ""),
                        str(p, "visibility", "friends"),
                        integer(p, "likes", 0),
                        bool(p, "liked_by_me", false),
                        bool(p, "installed", false),
                        bool(p, "update_available", false)
                ));
            }
        }

        List<CompanionState.WallPostInfo> posts = new ArrayList<>();
        if (root.has("posts") && root.get("posts").isJsonArray()) {
            for (JsonElement el : root.getAsJsonArray("posts")) {
                if (!el.isJsonObject()) continue;
                JsonObject po = el.getAsJsonObject();
                List<String> imgs = new ArrayList<>();
                if (po.has("images") && po.get("images").isJsonArray()) {
                    for (JsonElement ie : po.getAsJsonArray("images")) {
                        if (ie.isJsonPrimitive()) imgs.add(ie.getAsString());
                    }
                }
                List<CompanionState.WallCommentInfo> cmts = new ArrayList<>();
                if (po.has("comments") && po.get("comments").isJsonArray()) {
                    for (JsonElement ce : po.getAsJsonArray("comments")) {
                        if (!ce.isJsonObject()) continue;
                        JsonObject co = ce.getAsJsonObject();
                        cmts.add(new CompanionState.WallCommentInfo(
                                str(co, "id", ""),
                                str(co, "author_id", ""),
                                str(co, "author_name", "Player"),
                                str(co, "author_uuid", ""),
                                str(co, "author_avatar_url", ""),
                                str(co, "text", ""),
                                str(co, "created_at", ""),
                                integer(co, "likes", 0),
                                bool(co, "liked_by_me", false),
                                str(co, "parent_id", ""),
                                str(co, "reply_to_id", "")
                        ));
                    }
                }
                posts.add(new CompanionState.WallPostInfo(
                        str(po, "id", ""),
                        str(po, "author_id", ""),
                        str(po, "author_name", "Player"),
                        str(po, "author_uuid", ""),
                        str(po, "author_avatar_url", ""),
                        str(po, "wall_owner_id", ""),
                        str(po, "created_at", ""),
                        str(po, "text", ""),
                        bool(po, "edited", false),
                        List.copyOf(imgs),
                        integer(po, "video_count", 0),
                        str(po, "attached_pack_id", ""),
                        integer(po, "likes", 0),
                        bool(po, "liked_by_me", false),
                        List.copyOf(cmts)
                ));
            }
        }

        List<CompanionState.SocialNotificationInfo> socialNotifications = new ArrayList<>();
        if (root.has("social_notifications") && root.get("social_notifications").isJsonArray()) {
            for (JsonElement el : root.getAsJsonArray("social_notifications")) {
                if (!el.isJsonObject()) continue;
                JsonObject sn = el.getAsJsonObject();
                socialNotifications.add(new CompanionState.SocialNotificationInfo(
                        str(sn, "id", ""),
                        str(sn, "actor_id", ""),
                        str(sn, "actor_name", "Player"),
                        str(sn, "actor_uuid", ""),
                        str(sn, "actor_avatar_url", ""),
                        str(sn, "kind", "mention"),
                        str(sn, "post_id", ""),
                        str(sn, "excerpt", ""),
                        bool(sn, "read", false),
                        str(sn, "created_at", "")
                ));
            }
        }

        return new CompanionState.Snapshot(
                accentRgb,
                language,
                theme,
                windowTransparency,
                socialConnected,
                me,
                instance,
                List.copyOf(friends),
                List.copyOf(discoverPlayers),
                List.copyOf(messages),
                Map.copyOf(pinnedMessages),
                List.copyOf(packs),
                List.copyOf(posts),
                List.copyOf(socialNotifications)
        );
    }

    private final class SocketListener implements WebSocket.Listener {
        private final StringBuilder buffer = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (last) {
                String full = buffer.toString();
                buffer.setLength(0);
                handleIncomingText(full);
            }
            webSocket.request(1);
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            socket = null;
            state.setConnectionStatus(CompanionState.ConnectionStatus.DISCONNECTED);
            scheduleReconnect();
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            socket = null;
            state.setConnectionStatus(CompanionState.ConnectionStatus.DISCONNECTED);
            scheduleReconnect();
        }
    }

    private static int parsePort(String raw) {
        try {
            int p = Integer.parseInt(raw.trim());
            return (p > 0 && p <= 65535) ? p : -1;
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    private static String str(JsonObject obj, String key, String fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsString();
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static boolean bool(JsonObject obj, String key, boolean fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsBoolean();
        } catch (Throwable ignored) {
            return fallback;
        }
    }

    private static int integer(JsonObject obj, String key, int fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsInt();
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

    private static double dbl(JsonObject obj, String key, double fallback) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return fallback;
        try {
            return obj.get(key).getAsDouble();
        } catch (Throwable ignored) {
            return fallback;
        }
    }
}
