package app.rift.companion.state;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Thread-safe client state synchronized from Rift Launcher over local IPC.
 */
public final class CompanionState {
    public enum ConnectionStatus {
        STANDALONE,
        CONNECTING,
        CONNECTED,
        DISCONNECTED
    }

    public record MeInfo(
            String id,
            String username,
            String uuid,
            String bio,
            int bannerColorRgb,
            String presence,
            double playtimeHours,
            int friendsCount,
            int packsCount,
            int mediaCount
    ) {
        public static MeInfo empty(String fallbackUsername, String fallbackUuid) {
            return new MeInfo("me", fallbackUsername, fallbackUuid, "", 0x3A4733, "in_game", 0.0, 0, 0, 0);
        }

        public int bannerArgb() {
            return 0xFF000000 | (bannerColorRgb & 0xFFFFFF);
        }
    }

    public record FriendInfo(
            String id,
            String username,
            String uuid,
            String bio,
            int bannerColorRgb,
            String presence,
            String playingLabel,
            String serverAddress,
            String lastSeenAt,
            double playtimeHours,
            String relation,
            boolean isFavorite,
            boolean isMuted,
            int unreadCount,
            boolean typing,
            String lastMessagePreview,
            String lastMessageAt
    ) {
        public UUID parsedUuid() {
            return tryParseUuid(uuid, username);
        }

        public int bannerArgb() {
            return 0xFF000000 | (bannerColorRgb & 0xFFFFFF);
        }

        public boolean isIncomingRequest() {
            return "incoming".equalsIgnoreCase(relation);
        }

        public boolean isOutgoingRequest() {
            return "outgoing".equalsIgnoreCase(relation);
        }

        public boolean isFriend() {
            return "friend".equalsIgnoreCase(relation);
        }

        public boolean hasJoinableServer() {
            return "in_game".equalsIgnoreCase(presence)
                    && serverAddress != null
                    && !serverAddress.isBlank();
        }
    }

    public record ChatMessage(
            String id,
            String peerId,
            String senderId,
            String text,
            String createdAt,
            boolean read,
            String sharedPackId,
            String sharedPackName,
            boolean hasImage,
            boolean hasVideo
    ) {
        public boolean isMine() {
            return "me".equals(senderId);
        }
    }

    public record ModEntry(
            String fileName,
            String name,
            String version,
            boolean enabled
    ) {}

    public record InstanceInfo(
            String id,
            String name,
            String mcVersion,
            String loader,
            String loaderVersion,
            int modCount,
            long playtimeSeconds,
            List<ModEntry> mods
    ) {}

    public record PackInfo(
            String id,
            String ownerId,
            String ownerName,
            String name,
            String mcVersion,
            String loader,
            int modCount,
            String revision,
            boolean installed,
            boolean updateAvailable
    ) {}

    public record Snapshot(
            int accentColorRgb,
            String language,
            boolean socialConnected,
            MeInfo me,
            InstanceInfo instance,
            List<FriendInfo> friends,
            List<FriendInfo> discoverPlayers,
            List<ChatMessage> messages,
            List<PackInfo> packs
    ) {
        public static Snapshot empty() {
            return new Snapshot(
                    0xCFE391,
                    "ru",
                    false,
                    MeInfo.empty("Player", ""),
                    null,
                    List.of(),
                    List.of(),
                    List.of(),
                    List.of()
            );
        }
    }

    private volatile ConnectionStatus connectionStatus = ConnectionStatus.STANDALONE;
    private volatile String launcherVersion = "";
    private volatile String instanceId = "";
    private volatile String instanceName = "";
    private volatile Snapshot snapshot = Snapshot.empty();

    private final CopyOnWriteArrayList<Runnable> listeners = new CopyOnWriteArrayList<>();

    public void addListener(Runnable listener) {
        listeners.addIfAbsent(listener);
    }

    public void removeListener(Runnable listener) {
        listeners.remove(listener);
    }

    private void notifyListeners() {
        for (Runnable listener : listeners) {
            try {
                listener.run();
            } catch (Throwable ignored) {
            }
        }
    }

    public ConnectionStatus getConnectionStatus() {
        return connectionStatus;
    }

    public void setConnectionStatus(ConnectionStatus status) {
        if (this.connectionStatus != status) {
            this.connectionStatus = status;
            notifyListeners();
        }
    }

    public void setLauncherInfo(String launcherVersion, String instanceId, String instanceName) {
        this.launcherVersion = launcherVersion == null ? "" : launcherVersion;
        this.instanceId = instanceId == null ? "" : instanceId;
        this.instanceName = instanceName == null ? "" : instanceName;
        notifyListeners();
    }

    public String getLauncherVersion() {
        return launcherVersion;
    }

    public String getInstanceId() {
        return instanceId;
    }

    public String getInstanceName() {
        return instanceName;
    }

    public Snapshot getSnapshot() {
        return snapshot;
    }

    public void updateSnapshot(Snapshot next) {
        this.snapshot = Objects.requireNonNull(next);
        notifyListeners();
    }

    /**
     * Optimistically appends a locally sent message so chat feels instantaneous
     * before the server roundtrip returns the updated snapshot.
     */
    public void appendOptimisticMessage(String peerId, String text, String sharedPackId, String sharedPackName, boolean hasImage) {
        Snapshot current = this.snapshot;
        List<ChatMessage> nextMessages = new ArrayList<>(current.messages().size() + 1);
        nextMessages.addAll(current.messages());
        nextMessages.add(new ChatMessage(
                "local-" + System.currentTimeMillis(),
                peerId,
                "me",
                text == null ? "" : text,
                java.time.Instant.now().toString(),
                true,
                sharedPackId == null ? "" : sharedPackId,
                sharedPackName == null ? "" : sharedPackName,
                hasImage,
                false
        ));
        this.snapshot = new Snapshot(
                current.accentColorRgb(),
                current.language(),
                current.socialConnected(),
                current.me(),
                current.instance(),
                current.friends(),
                current.discoverPlayers(),
                Collections.unmodifiableList(nextMessages),
                current.packs()
        );
        notifyListeners();
    }

    public int getTotalUnreadCount() {
        int sum = 0;
        for (FriendInfo f : snapshot.friends()) {
            if (!f.isMuted()) {
                sum += Math.max(0, f.unreadCount());
            }
        }
        return sum;
    }

    public int getIncomingRequestsCount() {
        int count = 0;
        for (FriendInfo f : snapshot.friends()) {
            if (f.isIncomingRequest()) {
                count++;
            }
        }
        return count;
    }

    public int getOnlineFriendsCount() {
        int count = 0;
        for (FriendInfo f : snapshot.friends()) {
            if (f.isFriend() && ("in_game".equals(f.presence()) || "online".equals(f.presence()))) {
                count++;
            }
        }
        return count;
    }

    public List<FriendInfo> getIncomingRequests() {
        List<FriendInfo> out = new ArrayList<>();
        for (FriendInfo f : snapshot.friends()) {
            if (f.isIncomingRequest()) {
                out.add(f);
            }
        }
        return out;
    }

    /**
     * Telegram / Rift Launcher order:
     * 1. Favorites
     * 2. Most recent message activity
     * 3. Online presence rank (in_game -> online -> dnd -> offline)
     * 4. Username
     */
    public List<FriendInfo> getSortedFriends(String query) {
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        List<FriendInfo> list = new ArrayList<>();
        for (FriendInfo f : snapshot.friends()) {
            if (!f.isFriend()) continue;
            if (!q.isEmpty()
                    && !f.username().toLowerCase(Locale.ROOT).contains(q)
                    && !(f.playingLabel() != null && f.playingLabel().toLowerCase(Locale.ROOT).contains(q))
                    && !(f.lastMessagePreview() != null && f.lastMessagePreview().toLowerCase(Locale.ROOT).contains(q))) {
                continue;
            }
            list.add(f);
        }
        list.sort(Comparator
                .comparingInt((FriendInfo f) -> f.isFavorite() ? 0 : 1)
                .thenComparing((a, b) -> {
                    String ta = a.lastMessageAt() != null ? a.lastMessageAt() : "";
                    String tb = b.lastMessageAt() != null ? b.lastMessageAt() : "";
                    return tb.compareTo(ta);
                })
                .thenComparingInt((FriendInfo f) -> presenceRank(f.presence()))
                .thenComparing(FriendInfo::username, String.CASE_INSENSITIVE_ORDER));
        return list;
    }

    public List<FriendInfo> getDiscoverResults(String query) {
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        List<FriendInfo> list = new ArrayList<>();
        for (FriendInfo p : snapshot.discoverPlayers()) {
            if (!q.isEmpty()
                    && !p.username().toLowerCase(Locale.ROOT).contains(q)
                    && !(p.bio() != null && p.bio().toLowerCase(Locale.ROOT).contains(q))) {
                continue;
            }
            list.add(p);
        }
        return list;
    }

    public FriendInfo findFriend(String peerId) {
        if (peerId == null) return null;
        for (FriendInfo f : snapshot.friends()) {
            if (peerId.equals(f.id())) {
                return f;
            }
        }
        for (FriendInfo p : snapshot.discoverPlayers()) {
            if (peerId.equals(p.id())) {
                return p;
            }
        }
        return null;
    }

    public List<ChatMessage> getMessagesForPeer(String peerId) {
        if (peerId == null) return List.of();
        List<ChatMessage> result = new ArrayList<>();
        for (ChatMessage msg : snapshot.messages()) {
            if (peerId.equals(msg.peerId())) {
                result.add(msg);
            }
        }
        return result;
    }

    public int getAccentArgb() {
        return 0xFF000000 | (snapshot.accentColorRgb() & 0xFFFFFF);
    }

    private static int presenceRank(String presence) {
        if (presence == null) return 4;
        return switch (presence) {
            case "in_game" -> 0;
            case "online" -> 1;
            case "dnd" -> 2;
            default -> 3;
        };
    }

    public static int parseHexColor(String hex, int fallbackRgb) {
        if (hex == null || hex.isBlank()) return fallbackRgb;
        String clean = hex.trim();
        if (clean.startsWith("#")) clean = clean.substring(1);
        if (clean.length() != 6) return fallbackRgb;
        try {
            return Integer.parseInt(clean, 16) & 0xFFFFFF;
        } catch (NumberFormatException ignored) {
            return fallbackRgb;
        }
    }

    public static UUID tryParseUuid(String raw, String fallbackName) {
        if (raw != null && !raw.isBlank()) {
            try {
                if (raw.length() == 32 && !raw.contains("-")) {
                    String dashed = raw.substring(0, 8) + "-" + raw.substring(8, 12) + "-"
                            + raw.substring(12, 16) + "-" + raw.substring(16, 20) + "-" + raw.substring(20);
                    return UUID.fromString(dashed);
                }
                return UUID.fromString(raw);
            } catch (IllegalArgumentException ignored) {
            }
        }
        String seed = "OfflinePlayer:" + (fallbackName == null ? "Player" : fallbackName);
        return UUID.nameUUIDFromBytes(seed.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
