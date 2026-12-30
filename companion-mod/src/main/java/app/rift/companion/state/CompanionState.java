package app.rift.companion.state;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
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
            String bannerPreset,
            int bannerColorRgb,
            String bannerUrl,
            String customAvatarUrl,
            String presence,
            double playtimeHours,
            int friendsCount,
            int packsCount,
            int mediaCount
    ) {
        public static MeInfo empty(String fallbackUsername, String fallbackUuid) {
            return new MeInfo("me", fallbackUsername, fallbackUuid, "", "pine", 0x3A4733, "", "", "in_game", 0.0, 0, 0, 0);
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
            String bannerUrl,
            String customAvatarUrl,
            String presence,
            String playingLabel,
            String serverAddress,
            String lastSeenAt,
            double playtimeHours,
            int friendsCount,
            List<String> mutualFriendIds,
            String relation,
            boolean isFavorite,
            boolean isMuted,
            int unreadCount,
            boolean typing,
            String lastMessagePreview,
            String lastMessageAt,
            boolean lastMessageMine,
            boolean lastMessageRead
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
            boolean edited,
            String replyToId,
            String forwardedFromUsername,
            String sharedPackId,
            String sharedPackName,
            String sharedPostId,
            boolean hasImage,
            String imageUrl,
            boolean hasVideo
    ) {
        public boolean isMine() {
            return "me".equals(senderId);
        }

        /** Extracts server address if this message is a Rift server invite. */
        public String parseServerInviteAddress() {
            if (text == null || text.isBlank()) return null;
            String trimmed = text.trim();
            String lower = trimmed.toLowerCase(Locale.ROOT);
            String prefixRu = "приглашаю на сервер:";
            String prefixEn = "join my server:";
            String rest = null;
            if (lower.startsWith(prefixRu)) {
                rest = trimmed.substring(prefixRu.length()).trim();
            } else if (lower.startsWith(prefixEn)) {
                rest = trimmed.substring(prefixEn.length()).trim();
            }
            if (rest == null || rest.isEmpty()) return null;
            int spaceIdx = rest.indexOf(' ');
            int nlIdx = rest.indexOf('\n');
            int cut = rest.length();
            if (spaceIdx > 0) cut = Math.min(cut, spaceIdx);
            if (nlIdx > 0) cut = Math.min(cut, nlIdx);
            String candidate = rest.substring(0, cut).trim();
            return candidate.isEmpty() ? null : candidate;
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
            String publishedPackId,
            String publishedPackName,
            List<ModEntry> mods
    ) {
        public boolean hasPublishedPack() {
            return publishedPackId != null && !publishedPackId.isBlank();
        }
    }

    public record PackInfo(
            String id,
            String ownerId,
            String ownerName,
            String name,
            String description,
            String mcVersion,
            String loader,
            int modCount,
            String revision,
            String visibility,
            int likes,
            boolean likedByMe,
            boolean installed,
            boolean updateAvailable
    ) {}

    public record WallCommentInfo(
            String id,
            String authorId,
            String authorName,
            String authorUuid,
            String authorAvatarUrl,
            String text,
            String createdAt,
            int likes,
            boolean likedByMe,
            String parentId,
            String replyToId
    ) {
        public UUID parsedAuthorUuid() {
            return tryParseUuid(authorUuid, authorName);
        }
    }

    public record WallPostInfo(
            String id,
            String authorId,
            String authorName,
            String authorUuid,
            String authorAvatarUrl,
            String wallOwnerId,
            String createdAt,
            String text,
            boolean edited,
            List<String> images,
            int videoCount,
            String attachedPackId,
            int likes,
            boolean likedByMe,
            List<WallCommentInfo> comments
    ) {
        public UUID parsedAuthorUuid() {
            return tryParseUuid(authorUuid, authorName);
        }

        public boolean isGuestPost() {
            return wallOwnerId != null && !wallOwnerId.isBlank() && !wallOwnerId.equals(authorId);
        }
    }

    public record SocialNotificationInfo(
            String id,
            String actorId,
            String actorName,
            String actorUuid,
            String actorAvatarUrl,
            String kind,
            String postId,
            String excerpt,
            boolean read,
            String createdAt
    ) {
        public UUID parsedActorUuid() {
            return tryParseUuid(actorUuid, actorName);
        }
    }

    public record ActivityNotification(
            String id,
            String kind,
            String title,
            String body,
            String peerId,
            String createdAt
    ) {}

    public record Snapshot(
            int accentColorRgb,
            String language,
            String theme,
            boolean windowTransparency,
            boolean socialConnected,
            MeInfo me,
            InstanceInfo instance,
            List<FriendInfo> friends,
            List<FriendInfo> discoverPlayers,
            List<ChatMessage> messages,
            Map<String, String> pinnedMessages,
            List<PackInfo> packs,
            List<WallPostInfo> posts,
            List<SocialNotificationInfo> socialNotifications
    ) {
        public static Snapshot empty() {
            return new Snapshot(
                    0xE6E6E6,
                    "ru",
                    "dark",
                    true,
                    false,
                    MeInfo.empty("Player", ""),
                    null,
                    List.of(),
                    List.of(),
                    List.of(),
                    Map.of(),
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

    private final Set<String> locallyReadSocialNotifIds = ConcurrentHashMap.newKeySet();
    private final CopyOnWriteArrayList<ActivityNotification> activityLog = new CopyOnWriteArrayList<>();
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
    public void appendOptimisticMessage(
            String peerId,
            String text,
            String replyToId,
            String sharedPackId,
            String sharedPackName,
            boolean hasImage,
            String imageUrl
    ) {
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
                false,
                replyToId == null ? "" : replyToId,
                "",
                sharedPackId == null ? "" : sharedPackId,
                sharedPackName == null ? "" : sharedPackName,
                "",
                hasImage,
                imageUrl == null ? "" : imageUrl,
                false
        ));
        this.snapshot = new Snapshot(
                current.accentColorRgb(),
                current.language(),
                current.theme(),
                current.windowTransparency(),
                current.socialConnected(),
                current.me(),
                current.instance(),
                current.friends(),
                current.discoverPlayers(),
                Collections.unmodifiableList(nextMessages),
                current.pinnedMessages(),
                current.packs(),
                current.posts(),
                current.socialNotifications()
        );
        notifyListeners();
    }

    public String getPinnedMessageId(String peerId) {
        if (peerId == null) return null;
        return snapshot.pinnedMessages().get(peerId);
    }

    public PackInfo findPackById(String packId) {
        if (packId == null || packId.isBlank()) return null;
        for (PackInfo p : snapshot.packs()) {
            if (packId.equals(p.id())) return p;
        }
        return null;
    }

    public WallPostInfo findPostById(String postId) {
        if (postId == null || postId.isBlank()) return null;
        for (WallPostInfo p : snapshot.posts()) {
            if (postId.equals(p.id())) return p;
        }
        return null;
    }

    public List<WallPostInfo> getWallPostsFor(String ownerId) {
        List<WallPostInfo> out = new ArrayList<>();
        if (ownerId == null) return out;
        String myId = snapshot.me().id();
        for (WallPostInfo p : snapshot.posts()) {
            String wo = p.wallOwnerId() != null && !p.wallOwnerId().isBlank() ? p.wallOwnerId() : p.authorId();
            boolean match = ownerId.equals(wo)
                    || ("me".equals(ownerId) && myId != null && myId.equals(wo));
            if (match) out.add(p);
        }
        return out;
    }

    public List<WallPostInfo> getGuestWallPostsFor(String ownerId) {
        List<WallPostInfo> out = new ArrayList<>();
        for (WallPostInfo p : getWallPostsFor(ownerId)) {
            boolean same = ownerId.equals(p.authorId())
                    || ("me".equals(ownerId) && "me".equals(p.authorId()));
            if (!same) out.add(p);
        }
        return out;
    }

    public ChatMessage findMessageById(String peerId, String messageId) {
        if (peerId == null || messageId == null || messageId.isBlank()) return null;
        for (ChatMessage m : snapshot.messages()) {
            if (peerId.equals(m.peerId()) && messageId.equals(m.id())) {
                return m;
            }
        }
        return null;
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

    /** Fast lookup checking whether the given Minecraft UUID belongs to an accepted Rift friend. */
    public boolean isFriendUuid(String rawUuid) {
        if (rawUuid == null || rawUuid.isBlank()) return false;
        String target = app.rift.companion.avatar.core.RemoteAvatarRegistry.normalizeUuid(rawUuid);
        if (target.isEmpty()) return false;
        for (FriendInfo f : snapshot.friends()) {
            if (f.isFriend() && target.equals(
                    app.rift.companion.avatar.core.RemoteAvatarRegistry.normalizeUuid(f.uuid())
            )) {
                return true;
            }
        }
        return false;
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

    public boolean isLauncherLightTheme() {
        return "light".equalsIgnoreCase(snapshot.theme());
    }

    public boolean isLauncherWindowTransparency() {
        return snapshot.windowTransparency();
    }

    public boolean isSocialNotificationRead(SocialNotificationInfo n) {
        return n == null || n.read() || locallyReadSocialNotifIds.contains(n.id());
    }

    public int getUnreadSocialNotificationsCount() {
        int count = 0;
        for (SocialNotificationInfo n : snapshot.socialNotifications()) {
            if (!isSocialNotificationRead(n)) count++;
        }
        return count;
    }

    public void markSocialNotificationReadLocally(String id) {
        if (id != null && !id.isBlank()) {
            locallyReadSocialNotifIds.add(id);
        }
    }

    public void markAllSocialNotificationsReadLocally() {
        for (SocialNotificationInfo n : snapshot.socialNotifications()) {
            if (n.id() != null && !n.id().isBlank()) {
                locallyReadSocialNotifIds.add(n.id());
            }
        }
    }

    public void recordActivity(String kind, String title, String body, String peerId) {
        String cleanTitle = title == null ? "" : title.trim();
        String cleanBody = body == null ? "" : body.trim();
        if (cleanTitle.isEmpty() && cleanBody.isEmpty()) return;
        ActivityNotification item = new ActivityNotification(
                "act-" + System.currentTimeMillis() + "-" + activityLog.size(),
                kind == null ? "info" : kind,
                cleanTitle,
                cleanBody,
                peerId == null ? "" : peerId,
                java.time.Instant.now().toString()
        );
        activityLog.add(0, item);
        while (activityLog.size() > 24) {
            activityLog.remove(activityLog.size() - 1);
        }
    }

    public List<ActivityNotification> getActivityLog() {
        return List.copyOf(activityLog);
    }

    public void removeActivity(String id) {
        if (id == null) return;
        activityLog.removeIf(a -> id.equals(a.id()));
    }

    public void clearActivityLog() {
        activityLog.clear();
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
