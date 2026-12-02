package app.rift.companion.ipc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.state.CompanionState;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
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
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "handshake");
        msg.addProperty("token", token);
        msg.addProperty("instance_id", instanceId);
        msg.addProperty("mod_version", RiftCompanionClient.MOD_VERSION);
        msg.addProperty("mc_version", "26.3");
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
        sendRichMessage(peerId, text, null, null, null);
    }

    public void sendRichMessage(String peerId, String text, String sharedPackId, String sharedPackName, String imageDataUrl) {
        if (peerId == null || peerId.isBlank()) return;
        String trimmed = text != null ? text.trim() : "";
        boolean hasPack = sharedPackId != null && !sharedPackId.isBlank();
        boolean hasImg = imageDataUrl != null && !imageDataUrl.isBlank();
        if (trimmed.isEmpty() && !hasPack && !hasImg) return;

        state.appendOptimisticMessage(peerId, trimmed, sharedPackId, sharedPackName, hasImg);

        JsonObject msg = new JsonObject();
        msg.addProperty("type", "send_message");
        msg.addProperty("peer_id", peerId);
        msg.addProperty("text", trimmed);
        if (hasPack) {
            msg.addProperty("shared_pack_id", sharedPackId);
        }
        if (hasImg) {
            msg.addProperty("image_data", imageDataUrl);
        }
        sendJson(msg);
    }

    public void createWallPost(String text, String imageDataUrl) {
        String trimmed = text != null ? text.trim() : "";
        boolean hasImg = imageDataUrl != null && !imageDataUrl.isBlank();
        if (trimmed.isEmpty() && !hasImg) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "create_wall_post");
        msg.addProperty("text", trimmed);
        if (hasImg) {
            msg.addProperty("image_data", imageDataUrl);
        }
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

    public void requestInstallPack(String packId) {
        if (packId == null || packId.isBlank()) return;
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "request_install_pack");
        msg.addProperty("pack_id", packId);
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
                    if (onToast != null) {
                        onToast.accept(new ToastPayload(
                                str(obj, "kind", "info"),
                                str(obj, "title", "Rift"),
                                str(obj, "body", ""),
                                str(obj, "peer_id", ""),
                                str(obj, "sender_username", ""),
                                str(obj, "sender_uuid", "")
                        ));
                    }
                }
                case "error" -> RiftCompanionClient.LOGGER.warn("Rift IPC error: {}", str(obj, "message", "unknown"));
                default -> {
                    // ignore pong or unknown future messages
                }
            }
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.debug("Malformed Rift IPC message: {}", err.getMessage());
        }
    }

    private static CompanionState.FriendInfo parsePlayer(JsonObject f) {
        return new CompanionState.FriendInfo(
                str(f, "id", ""),
                str(f, "username", "Player"),
                str(f, "uuid", ""),
                str(f, "bio", ""),
                CompanionState.parseHexColor(str(f, "banner_color", "#3A4733"), 0x3A4733),
                str(f, "presence", "offline"),
                str(f, "playing_label", ""),
                str(f, "server_address", ""),
                str(f, "last_seen_at", ""),
                dbl(f, "playtime_hours", 0.0),
                str(f, "relation", "friend"),
                bool(f, "is_favorite", false),
                bool(f, "is_muted", false),
                integer(f, "unread_count", 0),
                bool(f, "typing", false),
                str(f, "last_message_preview", ""),
                str(f, "last_message_at", "")
        );
    }

    private static CompanionState.Snapshot parseSnapshot(JsonObject root) {
        int accentRgb = CompanionState.parseHexColor(str(root, "accent_color", "#cfe391"), 0xCFE391);
        String language = str(root, "language", "ru");
        boolean socialConnected = bool(root, "social_connected", false);

        CompanionState.MeInfo me = CompanionState.MeInfo.empty("Player", "");
        if (root.has("me") && root.get("me").isJsonObject()) {
            JsonObject m = root.getAsJsonObject("me");
            me = new CompanionState.MeInfo(
                    str(m, "id", "me"),
                    str(m, "username", "Player"),
                    str(m, "uuid", ""),
                    str(m, "bio", ""),
                    CompanionState.parseHexColor(str(m, "banner_color", "#3A4733"), 0x3A4733),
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
                        str(msg, "shared_pack_id", ""),
                        str(msg, "shared_pack_name", ""),
                        bool(msg, "has_image", false),
                        bool(msg, "has_video", false)
                ));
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
                        str(p, "mc_version", ""),
                        str(p, "loader", ""),
                        integer(p, "mod_count", 0),
                        str(p, "revision", ""),
                        bool(p, "installed", false),
                        bool(p, "update_available", false)
                ));
            }
        }

        return new CompanionState.Snapshot(
                accentRgb,
                language,
                socialConnected,
                me,
                instance,
                List.copyOf(friends),
                List.copyOf(discoverPlayers),
                List.copyOf(messages),
                List.copyOf(packs)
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
