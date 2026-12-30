package app.rift.companion.ui;

import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.ConnectScreen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.client.multiplayer.resolver.ServerAddress;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.IntConsumer;

/**
 * Shared state, layout geometry, hit-testing, draggable scrollbar registry,
 * and reusable drawing helpers for all modular panels inside {@link RiftHubScreen}.
 */
final class HubContext {
    enum SocialMode {
        CHAT,
        FRIEND_PROFILE,
        MY_PROFILE,
        FRIENDS,
        DISCOVER
    }

    enum FriendFilter {
        ALL,
        ONLINE,
        IN_GAME,
        FAVORITE
    }

    enum ModpackSubTab {
        INSTALLED_MODS,
        SHARED_PACKS
    }

    enum ShotFilter {
        ALL,
        TODAY
    }

    enum AttachSubMode {
        MENU,
        SCREENSHOTS,
        MODPACKS
    }

    enum ProfileTab {
        WALL,
        FRIENDS,
        MEDIA,
        PACKS,
        GUESTBOOK
    }

    enum WardrobeTab {
        MODELS("riftcompanion.wardrobe.tab_models"),
        COSMETICS("riftcompanion.wardrobe.tab_cosmetics"),
        EMOTES("riftcompanion.wardrobe.tab_emotes"),
        LOOKS("riftcompanion.wardrobe.tab_looks");

        private final String labelKey;

        WardrobeTab(String labelKey) {
            this.labelKey = labelKey;
        }

        Component label() {
            return Component.translatable(labelKey);
        }
    }

    enum WardrobeStudioTab {
        FILES,
        INSPECTOR,
        ANIMATIONS,
        BONES
    }

    record BannerPreset(String id, int argb) {}

    static final BannerPreset[] BANNER_PRESETS = {
            new BannerPreset("pine", 0xFF3D6B4F),
            new BannerPreset("skyforge", 0xFF336699),
            new BannerPreset("amethyst", 0xFF634EA3),
            new BannerPreset("cherry", 0xFF9C4A74),
            new BannerPreset("brass", 0xFFA86234),
            new BannerPreset("slate", 0xFF3F444F)
    };

    static final String[] COMPOSER_EMOJIS = {
            "😀", "😂", "😅", "😍", "😎", "🤔",
            "😢", "😡", "👍", "👎", "❤️", "🔥",
            "🎉", "👀", "💀", "🙏", "⚔️", "⛏️",
            "💎", "🛡️", "🏹", "🧱", "🌲", "📦"
    };

    record HitRect(int x, int y, int w, int h, Runnable action) {
        boolean contains(double mx, double my) {
            return mx >= x && mx < x + w && my >= y && my < y + h;
        }
    }

    record SidebarFriendTarget(String peerId, int x, int y, int w, int h) {
        boolean contains(double mx, double my) {
            return mx >= x && mx < x + w && my >= y && my < y + h;
        }
    }

    record ScrollBarTrack(
            String id,
            int x,
            int y,
            int height,
            int scrollOffset,
            int maxScroll,
            int contentHeight,
            IntConsumer setter
    ) {
        int thumbHeight() {
            int h = Math.max(16, (int) ((long) height * height / Math.max(height, contentHeight)));
            return Math.min(h, height);
        }

        int thumbY() {
            int th = thumbHeight();
            return y + (int) ((long) scrollOffset * (height - th) / Math.max(1, maxScroll));
        }

        boolean hitTrack(double mx, double my) {
            return mx >= x - 4 && mx <= x + 7 && my >= y && my <= y + height;
        }
    }

    record ConfirmDialog(
            String title,
            String body,
            String confirmLabel,
            boolean danger,
            Runnable onConfirm
    ) {}

    record NavRoute(
            RiftHubScreen.Section section,
            SocialMode socialMode,
            String selectedPeerId,
            ProfileTab profileTab,
            ModpackSubTab modpackSubTab,
            WardrobeTab wardrobeTab,
            boolean wardrobeStudioOpen,
            Path selectedScreenshotPath
    ) {}

    static final int DESIGN_WIN_W = 620;
    static final int DESIGN_WIN_H = 352;
    static final int TITLEBAR_H   = 26;
    static final int OUTER_PAD    = 6;
    static final int ISLAND_GAP   = 6;
    static final int RAIL_W       = 36;
    static final int SIDEBAR_W    = 156;
    static final int HEADER_H     = 35;
    static final int FOOTER_H     = 37;
    static final int FRIEND_ROW_H = 38;
    static final int MOD_ROW_H    = 28;
    static final int PACK_ROW_H   = 44;

    static final String[] STATUS_OPTIONS = { "in_game", "online", "dnd", "offline" };

    private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    private static final boolean IS_MAC_OS = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("mac");

    final RiftHubScreen screen;
    final CompanionState state;
    final RiftIpcClient ipc;
    final CompanionConfig config;
    final ScreenshotGalleryManager gallery = new ScreenshotGalleryManager();
    final ChatImageCache chatImages = new ChatImageCache();

    // Navigation & selection state
    RiftHubScreen.Section activeSection = RiftHubScreen.Section.SOCIAL;
    SocialMode socialMode = SocialMode.CHAT;
    FriendFilter friendFilter = FriendFilter.ALL;
    ModpackSubTab modpackSubTab = ModpackSubTab.INSTALLED_MODS;

    // Sidebar morphing search state
    boolean sidebarSearchOpen = false;
    float sidebarSearchAnim = 0.0F;
    long sidebarSearchLastFrameMs = 0L;
    final List<SidebarFriendTarget> sidebarFriendTargets = new ArrayList<>();

    // Wardrobe v2 (Variant 3: 2-island visual 3D catalog + interactive stage) state
    WardrobeTab wardrobeTab = WardrobeTab.MODELS;
    String wardrobeSlotFilter = "all"; // all | head | ears | face | back | tail | arm | other
    String wardrobeSearchQuery = "";
    boolean wardrobeCategoryPopoverOpen = false;
    boolean wardrobeStudioOpen = false;
    WardrobeStudioTab wardrobeStudioTab = WardrobeStudioTab.FILES;
    String wardrobeSelectedStudioAssetId = null;
    boolean wardrobeStudioGrid = false;
    boolean wardrobeAutoSpin = false;
    long wardrobeLastFrameMs = System.currentTimeMillis();

    // Hover-to-try-on transient preview state (never mutates WardrobeStorage until clicked)
    String wardrobeHoveredModelId = null; // "__vanilla__" for Vanilla preview, or asset id
    String wardrobeHoveredCosmeticId = null;
    String wardrobeHoveredLookId = null;

    static final float DEFAULT_WARDROBE_YAW = 24.0F;
    static final float DEFAULT_WARDROBE_PITCH = 8.0F;
    static final float DEFAULT_WARDROBE_ZOOM = 1.0F;

    int wardrobeScroll = 0;
    int wardrobeStudioScroll = 0;
    float wardrobeYaw = DEFAULT_WARDROBE_YAW;
    float wardrobeTargetYaw = DEFAULT_WARDROBE_YAW;
    float wardrobePitch = DEFAULT_WARDROBE_PITCH;
    float wardrobeTargetPitch = DEFAULT_WARDROBE_PITCH;
    float wardrobeZoom = DEFAULT_WARDROBE_ZOOM;
    float wardrobeTargetZoom = DEFAULT_WARDROBE_ZOOM;
    float wardrobePanX = 0.0F;
    float wardrobeTargetPanX = 0.0F;
    float wardrobePanY = 0.0F;
    float wardrobeTargetPanY = 0.0F;
    boolean wardrobeStageInteracting = false;
    String wardrobePose = "idle"; // idle | walk | sprint | crouch | elytra
    boolean wardrobePosePopoverOpen = false;
    boolean wardrobeLayersPopoverOpen = false;
    int wardrobeCatalogX, wardrobeCatalogW;
    int wardrobeRightX, wardrobeRightW;
    int wardrobeStageX, wardrobeStageY, wardrobeStageW, wardrobeStageH;
    int wardrobeSearchBoxX, wardrobeSearchBoxY, wardrobeSearchBoxW, wardrobeSearchBoxH;
    final long wardrobeOpenedMs = System.currentTimeMillis();
    ShotFilter shotFilter = ShotFilter.ALL;
    ProfileTab profileTab = ProfileTab.WALL;
    boolean profileFriendsExpanded = false;
    String selectedPeerId = null;
    Path selectedScreenshotPath = null;
    String replyToMessageId = null;
    String editingMessageId = null;
    String highlightedMessageId = null;
    long highlightUntilMs = 0L;
    String jumpToMessageId = null;

    // In-chat morphing search, attachments drawer & per-peer drafts
    boolean chatSearchOpen = false;
    float chatSearchAnim = 0.0F;
    long chatSearchLastFrameMs = 0L;
    String chatSearchQuery = "";
    int chatSearchIdx = 0;
    boolean chatAttachmentsOpen = false;
    boolean chatAttachmentsMediaTab = false;
    int chatAttachmentsScroll = 0;
    final List<ChatMessageActions.Target> chatMessageTargets = new ArrayList<>();
    ChatMessageActions.Hover chatMessageHover;
    ChatMessageActions.Menu chatMessageMenu;
    boolean chatEmojiPickerOpen = false;
    final Map<String, String> chatDraftsByPeer = new HashMap<>();

    // Profile wall composer, inline post edit, TikTok-style threaded comments & profile editor modal
    boolean wallPostComposerOpen = false;
    String wallPostDraft = "";
    String wallPostAttachedPackId = null;
    Path wallPostAttachedShot = null;
    boolean wallAttachPopoverOpen = false;
    AttachSubMode wallAttachSubMode = AttachSubMode.MENU;
    int wallAttachScroll = 0;
    String editingPostId = null;
    String editPostDraft = "";
    String activeCommentPostId = null;
    String activeCommentParentId = null;
    String activeCommentReplyToId = null;
    String activeCommentReplyAuthor = null;
    String commentDraft = "";
    final Set<String> expandedCommentPosts = new HashSet<>();
    final Set<String> expandedCommentThreads = new HashSet<>();
    boolean profileEditorOpen = false;
    String editBioDraft = "";
    String editBannerPreset = "pine";
    String editPresenceDraft = "online";

    // Friend actions / Profile sections dropdown popover
    String friendMenuPeerId = null;
    int friendMenuAnchorX = 0;
    int friendMenuAnchorY = 0;
    boolean friendMenuShowProfileLink = false;
    boolean friendMenuIsProfileMenu = false;

    // In-place morph confirmation state (no dual-button spawn)
    String armedMorphKey = null;
    long armedMorphUntilMs = 0L;

    // Overlays, popovers & modals
    boolean statusPopoverOpen = false;
    boolean shareFriendPickerOpen = false;
    String sharePackIdPending = null;
    String sharePackNamePending = null;
    String sharePostIdPending = null;
    CompanionState.ChatMessage forwardMsgPending = null;
    String shareFriendQuery = "";
    int sharePickerScroll = 0;

    boolean attachPopoverOpen = false;
    AttachSubMode attachSubMode = AttachSubMode.MENU;
    int attachScroll = 0;

    String chatLightboxImageUrl = null;
    ConfirmDialog confirmDialog = null;

    // Transient notices, zoom HUD & titlebar controls
    String inlineNotice = null;
    long inlineNoticeUntilMs = 0L;
    long zoomHudUntilMs = 0L;
    boolean zoomHudHovered = false;
    boolean zoomSliderDragging = false;
    double zoomDragStartRawX = 0.0;
    double zoomDragStartRatio = 0.0;
    double zoomDragRawTrackW = 100.0;
    int zoomTrackX, zoomTrackY, zoomTrackW, zoomTrackH;

    // Navigation history (Titlebar Back / Forward)
    final List<NavRoute> navHistory = new ArrayList<>();
    int navHistoryIndex = -1;

    // Titlebar Rainbow -> Quick Search palette & Notifications center
    boolean titlebarSearchOpen = false;
    boolean titlebarSearchHovered = false;
    float titlebarSearchAnim = 0.0F;
    long titlebarSearchLastFrameMs = 0L;
    String titlebarSearchQuery = "";
    int titlebarSearchSelectedIdx = 0;
    int titlebarSearchScroll = 0;
    int titlebarSearchBoxX, titlebarSearchBoxY, titlebarSearchBoxW, titlebarSearchBoxH;
    int titlebarSearchCloseX, titlebarSearchCloseY, titlebarSearchCloseW, titlebarSearchCloseH;

    boolean notificationsPopoverOpen = false;
    int notificationsScroll = 0;
    int bellBtnX, bellBtnY, bellBtnW, bellBtnH;

    // Preserved input values
    String friendSearchQuery = "";
    String discoverSearchQuery = "";
    String modFilterQuery = "";
    String chatDraft = "";
    String shotCaptionDraft = "";

    // Scroll offsets & max-scroll cache
    int friendsScroll = 0;
    int chatScroll = 0;
    int chatMaxScroll = 0;
    boolean chatPinnedToBottom = true;
    int modListScroll = 0;
    int profileScroll = 0;
    int profileMaxScroll = 0;
    int discoverScroll = 0;
    int shotsScroll = 0;
    int settingsScroll = 0;

    // Active draggable scrollbar state
    final List<ScrollBarTrack> scrollTracks = new ArrayList<>();
    String draggingScrollbarId = null;
    double dragStartY = 0.0;
    int dragStartScroll = 0;

    // Typing & search debounce
    long lastTypingSentMs = 0L;
    boolean typingActive = false;
    long lastDiscoverSearchMs = 0L;

    // Scale & virtual layout geometry
    int defaultPhysicalScale = 2;
    int minPhysicalScale = 1;
    int maxPhysicalScale = 4;
    int currentPhysicalScale = 2;
    float uiScaleFactor = 1.0F;
    int vWidth = 640;
    int vHeight = 360;

    int winX, winY, winW, winH;
    int islandY, islandH;
    int railX;
    int sidebarX, sidebarW;
    int mainX, mainW;
    int settingsMainX, settingsMainW;

    // Input box frames
    int searchBoxX, searchBoxY, searchBoxW, searchBoxH;
    int discoverBoxX, discoverBoxY, discoverBoxW, discoverBoxH;
    int chatBoxX, chatBoxY, chatBoxW, chatBoxH;
    int chatSearchBoxX, chatSearchBoxY, chatSearchBoxW, chatSearchBoxH;
    int modBoxX, modBoxY, modBoxW, modBoxH;
    int captionBoxX, captionBoxY, captionBoxW, captionBoxH;
    int pickerSearchBoxX, pickerSearchBoxY, pickerSearchBoxW, pickerSearchBoxH;
    int wallPostBoxX, wallPostBoxY, wallPostBoxW, wallPostBoxH;
    int wallEditPostBoxX, wallEditPostBoxY, wallEditPostBoxW, wallEditPostBoxH;
    int wallCommentBoxX, wallCommentBoxY, wallCommentBoxW, wallCommentBoxH;
    int profileBioBoxX, profileBioBoxY, profileBioBoxW, profileBioBoxH;

    // Native widgets owned by RiftHubScreen
    EditBox searchBox;
    EditBox discoverBox;
    EditBox chatInputBox;
    EditBox chatSearchBox;
    EditBox modFilterBox;
    EditBox wardrobeSearchBox;
    EditBox shotCaptionBox;
    EditBox pickerSearchBox;
    EditBox wallPostBox;
    EditBox wallEditPostBox;
    EditBox wallCommentBox;
    EditBox profileBioBox;
    EditBox titlebarSearchBox;

    // Per-frame hit regions & tooltip
    final List<HitRect> dynamicHitRects = new ArrayList<>();
    final List<HitRect> popoverHitRects = new ArrayList<>();
    final List<HitRect> modalHitRects = new ArrayList<>();
    int popoverX, popoverY, popoverW, popoverH;
    int modalX, modalY, modalW, modalH;
    Component pendingTooltip = null;

    HubContext(RiftHubScreen screen, CompanionState state, RiftIpcClient ipc, CompanionConfig config) {
        this.screen = screen;
        this.state = state;
        this.ipc = ipc;
        this.config = config;
    }

    Minecraft mc() {
        return screen.getMinecraftInstance();
    }

    Font font() {
        return screen.getFontInstance();
    }

    boolean isLightTheme() {
        return config.isLightTheme(state);
    }

    boolean isWindowTransparent() {
        return config.isWindowTransparent(state);
    }

    RiftTheme theme() {
        return RiftUiTextures.theme();
    }

    boolean isMacOs() {
        return IS_MAC_OS;
    }

    String modKeySymbol() {
        return IS_MAC_OS ? "⌘" : "Ctrl+";
    }

    boolean hasOpenOverlay() {
        return confirmDialog != null || chatLightboxImageUrl != null || profileEditorOpen || hasOpenPopover();
    }

    boolean hasOpenPopover() {
        return titlebarSearchOpen
                || notificationsPopoverOpen
                || statusPopoverOpen
                || shareFriendPickerOpen
                || attachPopoverOpen
                || wallAttachPopoverOpen
                || chatMessageMenu != null
                || friendMenuPeerId != null
                || chatEmojiPickerOpen
                || wardrobeCategoryPopoverOpen
                || wardrobePosePopoverOpen
                || wardrobeLayersPopoverOpen;
    }

    void closePopovers() {
        titlebarSearchOpen = false;
        titlebarSearchQuery = "";
        titlebarSearchSelectedIdx = 0;
        titlebarSearchScroll = 0;
        if (titlebarSearchBox != null) {
            titlebarSearchBox.setValue("");
            titlebarSearchBox.visible = false;
            if (screen.getFocused() == titlebarSearchBox) {
                screen.setFocused(null);
            }
        }
        notificationsPopoverOpen = false;
        statusPopoverOpen = false;
        shareFriendPickerOpen = false;
        attachPopoverOpen = false;
        wallAttachPopoverOpen = false;
        chatMessageHover = null;
        chatMessageMenu = null;
        friendMenuPeerId = null;
        friendMenuIsProfileMenu = false;
        chatEmojiPickerOpen = false;
        wardrobeCategoryPopoverOpen = false;
        wardrobePosePopoverOpen = false;
        wardrobeLayersPopoverOpen = false;
        attachSubMode = AttachSubMode.MENU;
        wallAttachSubMode = AttachSubMode.MENU;
        sharePackIdPending = null;
        sharePackNamePending = null;
        sharePostIdPending = null;
        forwardMsgPending = null;
        if (pickerSearchBox != null) {
            pickerSearchBox.visible = false;
        }
    }

    NavRoute currentNavRoute() {
        SocialMode normSocial = activeSection == RiftHubScreen.Section.SOCIAL ? socialMode : SocialMode.CHAT;
        String normPeer = (activeSection == RiftHubScreen.Section.SOCIAL
                && (socialMode == SocialMode.CHAT || socialMode == SocialMode.FRIEND_PROFILE))
                ? selectedPeerId
                : null;
        ProfileTab normProfTab = (activeSection == RiftHubScreen.Section.SOCIAL
                && (socialMode == SocialMode.MY_PROFILE || socialMode == SocialMode.FRIEND_PROFILE))
                ? profileTab
                : ProfileTab.WALL;
        ModpackSubTab normPackTab = activeSection == RiftHubScreen.Section.MODPACK
                ? modpackSubTab
                : ModpackSubTab.INSTALLED_MODS;
        WardrobeTab normWardTab = activeSection == RiftHubScreen.Section.WARDROBE
                ? wardrobeTab
                : WardrobeTab.MODELS;
        boolean normStudio = activeSection == RiftHubScreen.Section.WARDROBE && wardrobeStudioOpen;
        Path normShot = activeSection == RiftHubScreen.Section.SCREENSHOTS ? selectedScreenshotPath : null;
        return new NavRoute(activeSection, normSocial, normPeer, normProfTab, normPackTab, normWardTab, normStudio, normShot);
    }

    void syncNavHistory() {
        NavRoute cur = currentNavRoute();
        if (navHistoryIndex >= 0 && navHistoryIndex < navHistory.size() && cur.equals(navHistory.get(navHistoryIndex))) {
            return;
        }
        while (navHistory.size() > navHistoryIndex + 1) {
            navHistory.remove(navHistory.size() - 1);
        }
        navHistory.add(cur);
        if (navHistory.size() > 50) {
            navHistory.remove(0);
        }
        navHistoryIndex = navHistory.size() - 1;
    }

    int findNextHistoryIndex(int step) {
        if (navHistory.isEmpty() || navHistoryIndex < 0) return -1;
        NavRoute cur = currentNavRoute();
        for (int i = navHistoryIndex + step; i >= 0 && i < navHistory.size(); i += step) {
            NavRoute candidate = navHistory.get(i);
            if (candidate.equals(cur)) continue;
            if (candidate.section() == RiftHubScreen.Section.SOCIAL) {
                if (candidate.socialMode() == SocialMode.CHAT && candidate.selectedPeerId() != null) {
                    CompanionState.FriendInfo f = state.findFriend(candidate.selectedPeerId());
                    if (f == null || !f.isFriend()) continue;
                } else if (candidate.socialMode() == SocialMode.FRIEND_PROFILE && candidate.selectedPeerId() != null) {
                    if (state.findFriend(candidate.selectedPeerId()) == null) continue;
                }
            }
            if (candidate.section() == RiftHubScreen.Section.SCREENSHOTS && candidate.selectedScreenshotPath() != null) {
                if (!java.nio.file.Files.isRegularFile(candidate.selectedScreenshotPath())) continue;
            }
            return i;
        }
        return -1;
    }

    boolean goHistory(int step) {
        int targetIdx = findNextHistoryIndex(step);
        if (targetIdx < 0) return false;
        NavRoute route = navHistory.get(targetIdx);
        navHistoryIndex = targetIdx;
        screen.clearTypingIfNeeded();
        closePopovers();
        confirmDialog = null;
        chatLightboxImageUrl = null;
        activeSection = route.section();
        if (route.section() == RiftHubScreen.Section.SOCIAL) {
            socialMode = route.socialMode();
            if (route.selectedPeerId() != null) {
                selectedPeerId = route.selectedPeerId();
            }
            profileTab = route.profileTab();
            chatScroll = 0;
            profileScroll = 0;
            chatPinnedToBottom = true;
            if (socialMode == SocialMode.CHAT && selectedPeerId != null) {
                chatDraft = chatDraftsByPeer.getOrDefault(selectedPeerId, "");
                ipc.markRead(selectedPeerId);
            }
        } else if (route.section() == RiftHubScreen.Section.MODPACK) {
            modpackSubTab = route.modpackSubTab();
            modListScroll = 0;
        } else if (route.section() == RiftHubScreen.Section.WARDROBE) {
            wardrobeTab = route.wardrobeTab();
            wardrobeStudioOpen = route.wardrobeStudioOpen();
            wardrobeScroll = 0;
        } else if (route.section() == RiftHubScreen.Section.SCREENSHOTS) {
            selectedScreenshotPath = route.selectedScreenshotPath();
            if (mc() != null) gallery.refresh(mc());
        }
        screen.rebuildCurrentSection();
        return true;
    }

    void openFriendMenu(String peerId, int anchorRightX, int anchorBottomY, boolean showProfileLink) {
        boolean same = !friendMenuIsProfileMenu && peerId != null && peerId.equals(this.friendMenuPeerId);
        closePopovers();
        if (!same && peerId != null) {
            this.friendMenuPeerId = peerId;
            this.friendMenuAnchorX = anchorRightX;
            this.friendMenuAnchorY = anchorBottomY;
            this.friendMenuShowProfileLink = showProfileLink;
            this.friendMenuIsProfileMenu = false;
        }
    }

    void openProfileMenu(String ownerId, int anchorRightX, int anchorBottomY) {
        boolean same = friendMenuIsProfileMenu && ownerId != null && ownerId.equals(this.friendMenuPeerId);
        closePopovers();
        if (!same && ownerId != null) {
            this.friendMenuPeerId = ownerId;
            this.friendMenuAnchorX = anchorRightX;
            this.friendMenuAnchorY = anchorBottomY;
            this.friendMenuShowProfileLink = false;
            this.friendMenuIsProfileMenu = true;
        }
    }

    boolean isMorphArmed(String key) {
        if (key == null || !key.equals(armedMorphKey)) return false;
        if (System.currentTimeMillis() > armedMorphUntilMs) {
            armedMorphKey = null;
            return false;
        }
        return true;
    }

    void triggerMorphOrRun(String key, Runnable onConfirm) {
        if (isMorphArmed(key)) {
            armedMorphKey = null;
            armedMorphUntilMs = 0L;
            onConfirm.run();
        } else {
            armedMorphKey = key;
            armedMorphUntilMs = System.currentTimeMillis() + 2800L;
        }
    }

    void openProfileEditor() {
        closePopovers();
        CompanionState.MeInfo me = state.getSnapshot().me();
        editBioDraft = me.bio() != null ? me.bio() : "";
        editBannerPreset = (me.bannerPreset() != null && !me.bannerPreset().isBlank()) ? me.bannerPreset() : "pine";
        String p = me.presence();
        editPresenceDraft = ("online".equals(p) || "dnd".equals(p) || "offline".equals(p)) ? p : "online";
        profileEditorOpen = true;
        screen.syncProfileEditorWidget();
    }

    void openSharePostPicker(String postId) {
        closePopovers();
        this.sharePostIdPending = postId;
        this.shareFriendQuery = "";
        this.sharePickerScroll = 0;
        this.shareFriendPickerOpen = true;
        screen.syncPickerSearchWidget();
    }

    void openForwardMessagePicker(CompanionState.ChatMessage msg) {
        closePopovers();
        this.forwardMsgPending = msg;
        this.shareFriendQuery = "";
        this.sharePickerScroll = 0;
        this.shareFriendPickerOpen = true;
        screen.syncPickerSearchWidget();
    }

    /** Renders custom uploaded avatar if present, otherwise falls back to crisp MC 2D skin head. */
    void drawAvatar(
            GuiGraphicsExtractor g,
            UUID uuid,
            String username,
            String customAvatarUrl,
            int x,
            int y,
            int size,
            String presence,
            int dotBgArgb
    ) {
        RiftTheme t = theme();
        ChatImageCache.LoadedTex custom = (customAvatarUrl != null && !customAvatarUrl.isBlank())
                ? chatImages.getOrRequestThumb(mc(), customAvatarUrl)
                : null;
        if (custom != null) {
            RiftUiTextures.drawRoundedRect(g, x, y, size, size, 1, t.bgRecessed());
            g.blit(RenderPipelines.GUI_TEXTURED, custom.id(),
                    x, y, 0, 0, size, size,
                    custom.width(), custom.height(),
                    custom.width(), custom.height(),
                    0xFFFFFFFF);
            RiftUiTextures.drawCornerNotches(g, x, y, size, size, 1, dotBgArgb);
            RiftUiTextures.drawPresenceBadge(g, x, y, size, presence, dotBgArgb);
        } else if (mc() != null) {
            RiftUiTextures.drawPlayerHead(g, mc(), uuid, username, x, y, size, presence, dotBgArgb);
        }
    }

    void showNotice(String text) {
        this.inlineNotice = text;
        this.inlineNoticeUntilMs = System.currentTimeMillis() + 2600L;
        if (text != null && !text.isBlank()) {
            state.recordActivity("info", "", text, "");
        }
    }

    void flashZoomHud() {
        this.zoomHudUntilMs = System.currentTimeMillis() + 1800L;
    }

    /** Returns true if connected to Rift Launcher IPC, otherwise flashes an inline notice. */
    boolean requireConnected() {
        if (ipc != null && ipc.isConnected()) {
            return true;
        }
        showNotice(Component.translatable("riftcompanion.offline.action_blocked").getString());
        return false;
    }

    void openConfirm(String title, String body, String confirmLabel, boolean danger, Runnable onConfirm) {
        closePopovers();
        this.confirmDialog = new ConfirmDialog(title, body, confirmLabel, danger, onConfirm);
    }

    void openSharePackPicker(String packId, String packName) {
        closePopovers();
        this.sharePackIdPending = packId;
        this.sharePackNamePending = packName;
        this.shareFriendQuery = "";
        this.sharePickerScroll = 0;
        this.shareFriendPickerOpen = true;
        screen.syncPickerSearchWidget();
    }

    void openShareScreenshotPicker() {
        closePopovers();
        this.sharePackIdPending = null;
        this.sharePackNamePending = null;
        this.shareFriendQuery = "";
        this.sharePickerScroll = 0;
        this.shareFriendPickerOpen = true;
        screen.syncPickerSearchWidget();
    }

    void playClick() {
        Minecraft minecraft = mc();
        if (minecraft != null) {
            AbstractWidget.playButtonClickSound(minecraft.getSoundManager());
        }
    }

    boolean isInRect(int mx, int my, int x, int y, int w, int h) {
        return mx >= x && mx < x + w && my >= y && my < y + h;
    }

    /** Registers a draggable scrollbar and draws it if maxScroll > 0. */
    void drawDraggableScrollbar(
            GuiGraphicsExtractor g,
            String id,
            int x,
            int y,
            int height,
            int scrollOffset,
            int maxScroll,
            int contentHeight,
            int mx,
            int my,
            IntConsumer setter
    ) {
        if (maxScroll <= 0 || height < 16) return;
        RiftTheme t = theme();
        ScrollBarTrack track = new ScrollBarTrack(id, x, y, height, scrollOffset, maxScroll, contentHeight, setter);
        scrollTracks.add(track);

        boolean dragging = id.equals(draggingScrollbarId);
        boolean active = dragging || track.hitTrack(mx, my);
        int trackW = active ? 4 : 3;
        int thumbH = track.thumbHeight();
        int thumbY = track.thumbY();
        int color = dragging ? t.scrollbarDrag() : (active ? t.scrollbarHover() : t.scrollbarThumb());
        RiftUiTextures.drawRoundedRect(g, x, thumbY, trackW, thumbH, 1, color);
    }

    String resolveOwnUsername(CompanionState.MeInfo me) {
        if (me.username() != null && !me.username().isBlank() && !"Player".equals(me.username())) {
            return me.username();
        }
        Minecraft minecraft = mc();
        if (minecraft != null && minecraft.getUser() != null) {
            return minecraft.getUser().getName();
        }
        return "Player";
    }

    UUID resolveOwnUuid(CompanionState.MeInfo me, String username) {
        Minecraft minecraft = mc();
        if (minecraft != null && minecraft.getUser() != null && minecraft.getUser().getProfileId() != null) {
            return minecraft.getUser().getProfileId();
        }
        return CompanionState.tryParseUuid(me.uuid(), username);
    }

    /** Returns current multiplayer server IP if the player is currently connected to one, else null. */
    String getCurrentServerAddress() {
        Minecraft minecraft = mc();
        if (minecraft == null || minecraft.level == null || minecraft.hasSingleplayerServer()) {
            return null;
        }
        ServerData data = minecraft.getCurrentServer();
        if (data == null || data.ip == null || data.ip.isBlank()) {
            return null;
        }
        return data.ip.trim();
    }

    void sendServerInvite(String peerId, String peerUsername) {
        if (!requireConnected()) return;
        String addr = getCurrentServerAddress();
        if (addr == null) {
            showNotice(Component.translatable("riftcompanion.chats.not_on_server").getString());
            return;
        }
        String text = Component.translatable("riftcompanion.chats.invite_prefix", addr).getString();
        ipc.sendRichMessage(peerId, text, null, null, null, null);
        showNotice(Component.translatable("riftcompanion.chats.invite_sent").getString());
    }

    void joinServerAddress(String addressStr, String label) {
        Minecraft minecraft = mc();
        if (minecraft == null || addressStr == null || addressStr.isBlank()) return;
        String clean = addressStr.trim();
        if (!ServerAddress.isValidAddress(clean)) return;

        ServerAddress address = ServerAddress.parseString(clean);
        ServerData data = new ServerData(
                (label != null && !label.isBlank()) ? label : clean,
                clean,
                ServerData.Type.OTHER
        );
        screen.clearTypingIfNeeded();
        if (minecraft.level != null) {
            minecraft.disconnectWithProgressScreen();
        }
        ConnectScreen.startConnecting(new TitleScreen(), minecraft, address, data, false, null);
    }

    void copyToClipboard(String text, String noticeKey) {
        Minecraft minecraft = mc();
        if (minecraft != null && text != null && !text.isBlank()) {
            minecraft.keyboardHandler.setClipboard(text);
            if (noticeKey != null) {
                showNotice(Component.translatable(noticeKey).getString());
            }
        }
    }

    // ---- Shared Date / Time Formatting ----

    static String formatMessageTime(String iso) {
        if (iso == null || iso.isBlank()) return "";
        try {
            Instant instant = Instant.parse(iso);
            return TIME_FMT.withZone(ZoneId.systemDefault()).format(instant);
        } catch (Throwable ignored) {
            return "";
        }
    }

    static LocalDate parseLocalDate(String iso) {
        if (iso == null || iso.isBlank()) return null;
        try {
            return Instant.parse(iso).atZone(ZoneId.systemDefault()).toLocalDate();
        } catch (Throwable ignored) {
            return null;
        }
    }

    static String formatDateSeparator(LocalDate date) {
        if (date == null) return "";
        LocalDate today = LocalDate.now();
        if (date.equals(today)) {
            return Component.translatable("riftcompanion.chats.today").getString();
        }
        if (date.equals(today.minusDays(1))) {
            return Component.translatable("riftcompanion.chats.yesterday").getString();
        }
        return DATE_FMT.format(date);
    }

    static String formatShortRelativeTime(String iso, boolean ru) {
        if (iso == null || iso.isBlank()) return "";
        try {
            Instant instant = Instant.parse(iso);
            long secs = Math.max(0L, Duration.between(instant, Instant.now()).getSeconds());
            if (secs < 60L) return ru ? "только что" : "just now";
            long mins = secs / 60L;
            if (mins < 60L) return ru ? (mins + "м назад") : (mins + "m ago");
            long hours = mins / 60L;
            if (hours < 24L) return ru ? (hours + "ч назад") : (hours + "h ago");
            long days = hours / 24L;
            if (days == 1L) return ru ? "вчера" : "yesterday";
            if (days < 30L) return ru ? (days + "д назад") : (days + "d ago");
            return DATE_FMT.format(instant.atZone(ZoneId.systemDefault()).toLocalDate());
        } catch (Throwable ignored) {
            return "";
        }
    }

    static String formatChatListTime(String iso, boolean ru) {
        if (iso == null || iso.isBlank()) return "";
        try {
            Instant instant = Instant.parse(iso);
            LocalDate d = instant.atZone(ZoneId.systemDefault()).toLocalDate();
            LocalDate today = LocalDate.now();
            if (d.equals(today)) {
                return TIME_FMT.withZone(ZoneId.systemDefault()).format(instant);
            }
            if (d.equals(today.minusDays(1))) {
                return ru ? "вчера" : "yest";
            }
            return DateTimeFormatter.ofPattern("dd.MM").format(d);
        } catch (Throwable ignored) {
            return "";
        }
    }

    boolean isRussian() {
        return "ru".equalsIgnoreCase(state.getSnapshot().language());
    }

    static String capitalize(String s) {
        if (s == null || s.isBlank()) return "";
        return Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    // ---- Shared Reusable Widgets ----

    void drawStatTile(GuiGraphicsExtractor g, int x, int y, int w, int h, String value, String label) {
        RiftTheme t = theme();
        RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.bgRecessed());
        g.text(font(), value, x + 8, y + 7, t.textPrimary(), false);
        g.text(font(), font().plainSubstrByWidth(label, w - 12), x + 8, y + 19, t.textMuted(), false);
    }

    void drawSidebarSubTab(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            String label,
            String countBadge,
            boolean active,
            int mx,
            int my,
            Runnable onClick
    ) {
        RiftTheme t = theme();
        boolean hov = !hasOpenOverlay() && isInRect(mx, my, x, y, w, h);
        int bg = active ? t.bgRowSelected() : (hov ? t.bgRowHover() : 0);
        if (bg != 0) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, bg);
        }

        int badgeW = 0;
        if (countBadge != null) {
            int visualW = RiftUiTextures.visualTextWidth(font(), countBadge);
            badgeW = Math.max(15, visualW + 8);
        }
        int badgeReserve = badgeW > 0 ? badgeW + 8 : 0;
        g.text(font(), font().plainSubstrByWidth(label, w - 16 - badgeReserve),
                x + 9, RiftUiTextures.centerTextY(y, h), (active || hov) ? t.textPrimary() : t.textSecondary(), false);

        if (countBadge != null) {
            int bh = 13;
            int bx = x + w - badgeW - 5;
            int by = y + (h - bh) / 2;
            RiftUiTextures.drawRoundedRect(g, bx, by, badgeW, bh, 1, t.bgRecessed());
            RiftUiTextures.drawTextCentered(g, font(), countBadge, bx, by, badgeW, bh,
                    active ? t.textPrimary() : t.textMuted());
        }

        dynamicHitRects.add(new HitRect(x, y, w, h, () -> {
            playClick();
            onClick.run();
        }));
    }

    void renderPackListArea(
            GuiGraphicsExtractor g,
            List<CompanionState.PackInfo> packs,
            int x,
            int listTop,
            int w,
            int listBottom,
            int mx,
            int my
    ) {
        int listH = Math.max(20, listBottom - listTop);
        if (packs.isEmpty()) {
            g.text(font(), Component.translatable("riftcompanion.pack.no_shared"), x + 2, listTop + 6, theme().textMuted(), false);
            return;
        }
        int contentH = packs.size() * PACK_ROW_H;
        int maxScroll = Math.max(0, contentH - listH);
        boolean isModpackSec = activeSection == RiftHubScreen.Section.MODPACK;
        int scroll = isModpackSec
                ? (modListScroll = Math.clamp(modListScroll, 0, maxScroll))
                : (profileScroll = Math.clamp(profileScroll, 0, maxScroll));
        int rowW = w - (maxScroll > 0 ? 7 : 0);

        g.enableScissor(x - 2, listTop, x + w + 2, listBottom);
        for (int i = 0; i < packs.size(); i++) {
            CompanionState.PackInfo pack = packs.get(i);
            int py = listTop + i * PACK_ROW_H - scroll;
            if (py + PACK_ROW_H < listTop || py > listBottom) continue;
            renderPackCardRow(g, pack, x, py, rowW, listTop, listBottom, mx, my);
        }
        g.disableScissor();
        drawDraggableScrollbar(g, isModpackSec ? "packs_modpack" : "packs_profile",
                x + w - 4, listTop, listH, scroll, maxScroll, contentH, mx, my,
                val -> {
                    if (isModpackSec) modListScroll = val;
                    else profileScroll = val;
                });
    }

    void renderPackCardRow(
            GuiGraphicsExtractor g,
            CompanionState.PackInfo pack,
            int x,
            int y,
            int w,
            int clipTop,
            int clipBottom,
            int mx,
            int my
    ) {
        RiftTheme t = theme();
        int h = PACK_ROW_H - 4;
        int cRowTop = Math.max(y, clipTop);
        int cRowH = Math.min(y + h, clipBottom) - cRowTop;
        boolean rowHov = !hasOpenOverlay() && cRowH > 0 && isInRect(mx, my, x, cRowTop, w, cRowH);
        RiftUiTextures.drawRoundedRect(g, x, y, w, h, 2, rowHov ? t.bgCardHover() : t.bgCard());
        RiftUiTextures.drawRoundedRect(g, x + 8, y + 8, 23, 23, 1, t.bgRecessed());
        RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, x + 8, y + 8, 23, 23, t.textSecondary());

        Component btnText = pack.updateAvailable()
                ? Component.translatable("riftcompanion.pack.update_available")
                : (pack.installed()
                        ? Component.translatable("riftcompanion.pack.installed")
                        : Component.translatable("riftcompanion.chats.install_pack"));
        int btnH = 19;
        int btnW = Math.max(56, font().width(btnText) + 14);
        int btnX = x + w - btnW - 8;
        int btnY = y + (h - btnH) / 2;

        // Share icon button + Like pill to the left of Install/Installed button
        int shareW = 19;
        int shareX = btnX - shareW - 4;
        String likeTxt = String.valueOf(pack.likes());
        int likeW = 20 + font().width(likeTxt);
        int likeX = shareX - likeW - 4;
        int textMaxW = Math.max(40, likeX - (x + 39) - 8);

        g.text(font(), font().plainSubstrByWidth(pack.name(), textMaxW), x + 39, y + 8, t.textPrimary(), false);
        String meta = pack.ownerName() + " · " + pack.mcVersion() + " " + capitalize(pack.loader()) + " · " + pack.modCount();
        g.text(font(), font().plainSubstrByWidth(meta, textMaxW), x + 39, y + 21, t.textMuted(), false);

        int cTop = Math.max(btnY, clipTop);
        int cH = Math.min(btnY + btnH, clipBottom) - cTop;

        boolean likeHov = !hasOpenOverlay() && cH > 0 && isInRect(mx, my, likeX, cTop, likeW, cH);
        int likeBg = pack.likedByMe()
                ? RiftUiTextures.withAlpha(t.toneLike(), 0x24)
                : (likeHov ? t.inkHover() : 0);
        if (likeBg != 0) {
            RiftUiTextures.drawRoundedRect(g, likeX, btnY, likeW, btnH, 1, likeBg);
        }
        RiftUiTextures.drawIconTextCentered(g, font(),
                pack.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                likeTxt, 3, likeX, btnY, likeW, btnH,
                pack.likedByMe() ? t.toneLike() : (likeHov ? t.textPrimary() : t.textMuted()),
                pack.likedByMe() ? t.toneLike() : t.textSecondary());
        if (cH > 0) {
            dynamicHitRects.add(new HitRect(likeX, cTop, likeW, cH, () -> {
                playClick();
                if (requireConnected()) {
                    ipc.togglePackLike(pack.id());
                }
            }));
        }

        boolean shareHov = !hasOpenOverlay() && cH > 0 && isInRect(mx, my, shareX, cTop, shareW, cH);
        RiftUiTextures.drawStyledButton(g, shareX, btnY, shareW, btnH, RiftUiTextures.ButtonStyle.GHOST, true, shareHov);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEND, shareX, btnY, shareW, btnH,
                shareHov ? t.textPrimary() : t.textMuted());
        if (shareHov) {
            pendingTooltip = Component.translatable("riftcompanion.profile.share_pack");
        }
        if (cH > 0) {
            dynamicHitRects.add(new HitRect(shareX, cTop, shareW, cH, () -> {
                playClick();
                if (requireConnected()) {
                    openSharePackPicker(pack.id(), pack.name());
                }
            }));
        }

        boolean btnHov = !hasOpenOverlay() && cH > 0 && isInRect(mx, my, btnX, cTop, btnW, cH);
        boolean isPrimary = pack.updateAvailable() || !pack.installed();
        RiftUiTextures.drawButtonBox(g, btnX, btnY, btnW, btnH, isPrimary, true, btnHov);
        RiftUiTextures.drawTextCentered(g, font(), font().plainSubstrByWidth(btnText.getString(), btnW - 8),
                btnX, btnY, btnW, btnH, isPrimary ? t.onAccent() : t.textPrimary());

        if (cH > 0) {
            dynamicHitRects.add(new HitRect(btnX, cTop, btnW, cH, () -> {
                playClick();
                if (requireConnected()) {
                    ipc.requestInstallPack(pack.id());
                    showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
                }
            }));
        }
    }
}
