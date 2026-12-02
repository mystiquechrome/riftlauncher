package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.platform.Window;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.PlayerSkinWidget;
import net.minecraft.client.gui.screens.ConnectScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.client.multiplayer.resolver.ServerAddress;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;
import net.minecraft.util.FormattedCharSequence;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.entity.player.PlayerSkin;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Rift Companion Hub — authentic Rift Launcher dark graphite aesthetic adapted for Minecraft:
 * - Crisp 0px square pixel-aligned islands (NavRail | Sidebar | Main) with zero fake window titlebar
 * - Exact integer physical pixel scaling decoupled from MC GUI Scale (Cmd/Ctrl +, -, 0) for razor-sharp text
 * - Essential-grade social/chats, 3D wardrobe, screenshots gallery, modpack & companion settings
 */
public final class RiftHubScreen extends Screen {
    public enum Section {
        SOCIAL,
        WARDROBE,
        SCREENSHOTS,
        MODPACK,
        SETTINGS
    }

    private enum SocialMode {
        CHAT,
        FRIEND_PROFILE,
        MY_PROFILE,
        DISCOVER
    }

    private enum WardrobeTab {
        SKINS,
        ACCESSORIES,
        CAPES
    }

    private enum ModpackSubTab {
        INSTALLED_MODS,
        SHARED_PACKS
    }

    private enum ShotFilter {
        ALL,
        TODAY
    }

    private record HitRect(int x, int y, int w, int h, Runnable action) {
        boolean contains(double mx, double my) {
            return mx >= x && mx < x + w && my >= y && my < y + h;
        }
    }

    private static final int OUTER_PAD    = 6;
    private static final int ISLAND_GAP   = 6;
    private static final int RAIL_W       = 40;
    private static final int HEADER_H     = 36;
    private static final int FOOTER_H     = 38;
    private static final int FRIEND_ROW_H = 38;
    private static final int MOD_ROW_H    = 28;
    private static final int PACK_ROW_H   = 44;

    private static final String[] STATUS_OPTIONS = { "in_game", "online", "dnd", "offline" };

    private final Screen parent;
    private final CompanionState state;
    private final RiftIpcClient ipc;
    private final CompanionConfig config;
    private final ScreenshotGalleryManager gallery = new ScreenshotGalleryManager();

    private Section activeSection = Section.SOCIAL;
    private SocialMode socialMode = SocialMode.CHAT;
    private WardrobeTab wardrobeTab = WardrobeTab.SKINS;
    private ModpackSubTab modpackSubTab = ModpackSubTab.INSTALLED_MODS;
    private ShotFilter shotFilter = ShotFilter.ALL;
    private String selectedPeerId = null;
    private Path selectedScreenshotPath = null;

    // Popovers & transient feedback
    private boolean statusPopoverOpen = false;
    private boolean shareFriendPickerOpen = false;
    private String sharePackIdPending = null;
    private String inlineNotice = null;
    private long inlineNoticeUntilMs = 0L;
    private long zoomHudUntilMs = 0L;
    private boolean zoomHudHovered = false;

    // Preserved input values across widget rebuilds
    private String friendSearchQuery = "";
    private String discoverSearchQuery = "";
    private String modFilterQuery = "";
    private String chatDraft = "";

    // Scroll offsets
    private int friendsScroll = 0;
    private int chatScroll = 0;
    private boolean chatPinnedToBottom = true;
    private int modListScroll = 0;
    private int profileScroll = 0;
    private int discoverScroll = 0;
    private int shotsScroll = 0;

    // Typing & search debounce
    private long lastTypingSentMs = 0L;
    private boolean typingActive = false;
    private long lastDiscoverSearchMs = 0L;

    // Exact integer physical scaling (decoupled from Minecraft GUI Scale, razor-sharp pixel font!)
    private int defaultPhysicalScale = 2;
    private int minPhysicalScale = 1;
    private int maxPhysicalScale = 4;
    private int currentPhysicalScale = 2;
    private float uiScaleFactor = 1.0F;
    private int vWidth = 640;
    private int vHeight = 360;

    // Square island layout geometry in virtual pixels
    private int winX, winY, winW, winH;
    private int islandY, islandH;
    private int railX;
    private int sidebarX, sidebarW;
    private int mainX, mainW;

    // Input box geometry in virtual pixels
    private int searchBoxX, searchBoxY, searchBoxW, searchBoxH;
    private int discoverBoxX, discoverBoxY, discoverBoxW, discoverBoxH;
    private int chatBoxX, chatBoxY, chatBoxW, chatBoxH;
    private int modBoxX, modBoxY, modBoxW, modBoxH;

    // Native widgets (laid out in virtual coords; skinWidget laid out in raw GUI coords)
    private EditBox searchBox;
    private EditBox discoverBox;
    private EditBox chatInputBox;
    private EditBox modFilterBox;
    private RiftFlatButton sendButton;
    private PlayerSkinWidget skinWidget;
    private boolean skinDragging = false;

    // Dynamic clickable regions populated per frame
    private final List<HitRect> dynamicHitRects = new ArrayList<>();
    private final List<HitRect> popoverHitRects = new ArrayList<>();
    private int popoverX, popoverY, popoverW, popoverH;
    private Component pendingTooltip = null;

    private final Runnable stateListener = () -> {
        Minecraft mc = this.minecraft;
        if (mc != null) {
            mc.execute(this::onStateUpdated);
        }
    };

    public RiftHubScreen(Screen parent, CompanionState state, RiftIpcClient ipc) {
        this(parent, state, ipc, Section.SOCIAL, null);
    }

    public RiftHubScreen(
            Screen parent,
            CompanionState state,
            RiftIpcClient ipc,
            Section initialSection,
            String initialPeerId
    ) {
        super(Component.translatable("riftcompanion.hub.title"));
        this.parent = parent;
        this.state = state;
        this.ipc = ipc;
        this.config = RiftCompanionClient.getConfig() != null
                ? RiftCompanionClient.getConfig()
                : new CompanionConfig();
        this.activeSection = initialSection != null ? initialSection : Section.SOCIAL;
        this.selectedPeerId = initialPeerId;
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    @Override
    public void added() {
        super.added();
        state.addListener(stateListener);
        if (this.minecraft != null) {
            gallery.refresh(this.minecraft);
        }
    }

    @Override
    public void removed() {
        state.removeListener(stateListener);
        clearTypingIfNeeded();
        if (this.minecraft != null) {
            gallery.dispose(this.minecraft);
        }
        super.removed();
    }

    @Override
    public void onClose() {
        clearTypingIfNeeded();
        if (this.minecraft != null) {
            this.minecraft.gui.setScreen(parent);
        }
    }

    private void showNotice(String text) {
        this.inlineNotice = text;
        this.inlineNoticeUntilMs = System.currentTimeMillis() + 2600L;
    }

    private void flashZoomHud() {
        this.zoomHudUntilMs = System.currentTimeMillis() + 1800L;
    }

    private void onStateUpdated() {
        if (activeSection == Section.SOCIAL) {
            ensureValidSelectedPeer();
            if (selectedPeerId != null && socialMode == SocialMode.CHAT) {
                CompanionState.FriendInfo friend = state.findFriend(selectedPeerId);
                if (friend != null && friend.unreadCount() > 0) {
                    ipc.markRead(selectedPeerId);
                }
            }
            updateChatWidgetVisibility();
        }
    }

    private void ensureValidSelectedPeer() {
        List<CompanionState.FriendInfo> friends = state.getSortedFriends(friendSearchQuery);
        if (selectedPeerId != null) {
            CompanionState.FriendInfo found = state.findFriend(selectedPeerId);
            if (found != null && (found.isFriend() || socialMode == SocialMode.FRIEND_PROFILE)) {
                return;
            }
        }
        if (!friends.isEmpty()) {
            selectedPeerId = friends.get(0).id();
            chatPinnedToBottom = true;
        } else {
            selectedPeerId = null;
        }
    }

    private void updateChatWidgetVisibility() {
        if (chatInputBox != null) {
            boolean canChat = activeSection == Section.SOCIAL
                    && socialMode == SocialMode.CHAT
                    && selectedPeerId != null;
            chatInputBox.visible = canChat;
            if (sendButton != null) {
                sendButton.visible = canChat;
            }
        }
    }

    /**
     * Computes an EXACT INTEGER physical pixel scale decoupled from Minecraft's GUI Scale.
     * Because composite GPU scale == currentPhysicalScale (exact integer 1x, 2x, 3x, 4x, 5x...),
     * every glyph of Minecraft's pixel bitmap font and every 1px border aligns cleanly to
     * physical framebuffer pixels — zero blur, zero subpixel shimmer, crisp at every zoom step.
     */
    private void computeVirtualGeometry() {
        int mcGuiScale = 2;
        int fbW = Math.max(640, this.width * 2);
        int fbH = Math.max(360, this.height * 2);
        float density = 1.0F;

        if (this.minecraft != null && this.minecraft.getWindow() != null) {
            Window window = this.minecraft.getWindow();
            fbW = Math.max(640, window.getWidth());
            fbH = Math.max(360, window.getHeight());
            mcGuiScale = Math.max(1, window.getGuiScale());

            int screenW = Math.max(1, window.getScreenWidth());
            float ratioDensity = (float) fbW / (float) screenW;
            density = Math.max(window.getPixelDensity(), ratioDensity);
            if (!Float.isFinite(density) || density < 1.0F) {
                density = 1.0F;
            }
        }

        // Default target: ~2.0 OS logical points per MC pixel (= crisp 16pt font on both 1x and 2x Retina)
        int defP = Math.max(1, Math.round(density * 2.0F));
        while (defP > 1 && (fbW / defP < 540 || fbH / defP < 310)) {
            defP--;
        }

        int minP = Math.max(1, (int) Math.floor(density));
        if (minP > defP) {
            minP = defP;
        }

        int maxP = defP;
        while (maxP < 10 && fbW / (maxP + 1) >= 440 && fbH / (maxP + 1) >= 260) {
            maxP++;
        }

        this.defaultPhysicalScale = defP;
        this.minPhysicalScale = minP;
        this.maxPhysicalScale = maxP;
        this.currentPhysicalScale = Math.clamp(defP + config.getScaleOffset(), minP, maxP);
        this.uiScaleFactor = (float) this.currentPhysicalScale / (float) mcGuiScale;

        this.vWidth = Math.max(420, fbW / this.currentPhysicalScale);
        this.vHeight = Math.max(250, fbH / this.currentPhysicalScale);

        // Generous Rift overlay filling ~90% of viewport with balanced breathing room
        int padX = Math.max(12, Math.min(34, this.vWidth / 24));
        int padY = Math.max(10, Math.min(26, this.vHeight / 22));
        this.winW = Math.max(400, Math.min(this.vWidth - padX * 2, 960));
        this.winH = Math.max(240, Math.min(this.vHeight - padY * 2, 600));
        this.winX = (this.vWidth - this.winW) / 2;
        this.winY = (this.vHeight - this.winH) / 2;

        // No fake window titlebar — 3 crisp square islands fill the full container height
        this.islandY = winY + OUTER_PAD;
        this.islandH = winH - OUTER_PAD * 2;

        this.railX = winX + OUTER_PAD;
        this.sidebarX = railX + RAIL_W + ISLAND_GAP;
        this.sidebarW = Math.max(154, Math.min(224, (winW - RAIL_W - OUTER_PAD * 2 - ISLAND_GAP * 2) * 30 / 100));
        this.mainX = sidebarX + sidebarW + ISLAND_GAP;
        this.mainW = (winX + winW - OUTER_PAD) - mainX;
    }

    @Override
    protected void init() {
        super.init();
        computeVirtualGeometry();
        rebuildSectionWidgets();
    }

    private void stepScale(int delta) {
        int nextP = Math.clamp(this.currentPhysicalScale + delta, this.minPhysicalScale, this.maxPhysicalScale);
        boolean changed = config.setScaleOffset(nextP - this.defaultPhysicalScale);
        if (changed) {
            computeVirtualGeometry();
            rebuildSectionWidgets();
        }
        flashZoomHud();
    }

    private void resetScale() {
        boolean changed = config.resetScaleOffset();
        if (changed) {
            computeVirtualGeometry();
            rebuildSectionWidgets();
        }
        flashZoomHud();
    }

    private String formatScaleLabel() {
        return this.currentPhysicalScale + "×";
    }

    private void rebuildSectionWidgets() {
        this.clearWidgets();
        this.searchBox = null;
        this.discoverBox = null;
        this.chatInputBox = null;
        this.modFilterBox = null;
        this.sendButton = null;
        this.skinWidget = null;
        this.skinDragging = false;

        switch (activeSection) {
            case SOCIAL -> initSocialWidgets();
            case WARDROBE -> initWardrobeWidgets();
            case MODPACK -> initModpackWidgets();
            case SCREENSHOTS, SETTINGS -> {
                // Pure custom crisp square controls
            }
        }
    }

    private EditBox createBorderlessInput(int x, int y, int w, Component hint, String initialValue, int maxLength) {
        EditBox box = new EditBox(this.font, x, y, w, 12, hint);
        box.setBordered(false);
        box.setTextShadow(false);
        box.setTextColor(RiftUiTextures.TEXT_PRIMARY);
        box.setHint(hint);
        box.setMaxLength(maxLength);
        box.setValue(initialValue);
        return box;
    }

    private void initSocialWidgets() {
        ensureValidSelectedPeer();

        // Sidebar search box (below header + compact My Profile hero tile)
        int pad = 8;
        this.searchBoxX = sidebarX + pad;
        this.searchBoxY = islandY + 69;
        this.searchBoxW = sidebarW - pad * 2;
        this.searchBoxH = 22;

        this.searchBox = createBorderlessInput(
                searchBoxX + 20,
                searchBoxY + 7,
                searchBoxW - 26,
                Component.translatable("riftcompanion.chats.search"),
                friendSearchQuery,
                48
        );
        this.searchBox.setResponder(val -> {
            this.friendSearchQuery = val;
            this.friendsScroll = 0;
        });
        this.addRenderableWidget(this.searchBox);

        if (socialMode == SocialMode.DISCOVER) {
            this.discoverBoxX = mainX + 12;
            this.discoverBoxY = islandY + HEADER_H + 8;
            this.discoverBoxW = mainW - 24;
            this.discoverBoxH = 24;

            this.discoverBox = createBorderlessInput(
                    discoverBoxX + 22,
                    discoverBoxY + 8,
                    discoverBoxW - 30,
                    Component.translatable("riftcompanion.discover.placeholder"),
                    discoverSearchQuery,
                    48
            );
            this.discoverBox.setResponder(val -> {
                this.discoverSearchQuery = val;
                this.discoverScroll = 0;
                long now = System.currentTimeMillis();
                if (now - lastDiscoverSearchMs > 180L) {
                    lastDiscoverSearchMs = now;
                    ipc.searchPlayers(val);
                }
            });
            this.addRenderableWidget(this.discoverBox);
            this.setFocused(this.discoverBox);
            return;
        }

        // Chat composer bar at bottom of Main Island
        int sendW = 52;
        int attachW = 24;
        this.chatBoxX = mainX + 10 + attachW + 6;
        this.chatBoxY = islandY + islandH - FOOTER_H + 7;
        this.chatBoxH = 24;
        this.chatBoxW = Math.max(70, mainW - attachW - sendW - 32);

        this.chatInputBox = createBorderlessInput(
                chatBoxX + 8,
                chatBoxY + 8,
                chatBoxW - 14,
                Component.translatable("riftcompanion.chats.input_hint"),
                chatDraft,
                500
        );
        this.chatInputBox.setResponder(val -> {
            this.chatDraft = val;
            notifyTypingChanged(!val.isBlank());
            if (this.sendButton != null) {
                this.sendButton.active = !val.isBlank();
            }
        });

        this.sendButton = new RiftFlatButton(
                chatBoxX + chatBoxW + 6,
                chatBoxY,
                sendW,
                chatBoxH,
                Component.translatable("riftcompanion.chats.send"),
                RiftFlatButton.Variant.PRIMARY,
                state::getAccentArgb,
                this::submitChatMessage
        );
        this.sendButton.active = !chatDraft.isBlank();

        this.addRenderableWidget(this.chatInputBox);
        this.addRenderableWidget(this.sendButton);
        updateChatWidgetVisibility();

        if (selectedPeerId != null && socialMode == SocialMode.CHAT) {
            CompanionState.FriendInfo friend = state.findFriend(selectedPeerId);
            if (friend != null && friend.unreadCount() > 0) {
                ipc.markRead(selectedPeerId);
            }
        }
    }

    private void initWardrobeWidgets() {
        // PlayerSkinWidget renders via PictureInPictureRenderState in RAW GUI coordinates
        if (this.minecraft != null) {
            int stageX = mainX + 12;
            int stageY = islandY + HEADER_H + 10;
            int stageW = mainW - 24;
            int stageH = islandH - HEADER_H - 22;

            int vWidgetW = Math.min(stageW - 20, 200);
            int vWidgetH = Math.max(110, stageH - 26);
            int vWidgetX = stageX + (stageW - vWidgetW) / 2;
            int vWidgetY = stageY + (stageH - vWidgetH) / 2 - 4;

            int rawW = Math.max(40, Math.round(vWidgetW * uiScaleFactor));
            int rawH = Math.max(60, Math.round(vWidgetH * uiScaleFactor));
            int rawX = Math.round(vWidgetX * uiScaleFactor);
            int rawY = Math.round(vWidgetY * uiScaleFactor);

            this.skinWidget = new PlayerSkinWidget(
                    rawW,
                    rawH,
                    this.minecraft.getEntityModels(),
                    RiftUiTextures.createOwnSkinSupplier(this.minecraft)
            );
            this.skinWidget.setX(rawX);
            this.skinWidget.setY(rawY);
            // Intentionally NOT added to Screen.renderables so we draw it outside scaled pose()!
        }
    }

    private void initModpackWidgets() {
        this.modBoxX = mainX + 10;
        this.modBoxY = islandY + 7;
        this.modBoxW = Math.max(80, mainW - 86);
        this.modBoxH = 22;

        this.modFilterBox = createBorderlessInput(
                modBoxX + 20,
                modBoxY + 7,
                modBoxW - 26,
                Component.translatable("riftcompanion.pack.search_mods"),
                modFilterQuery,
                64
        );
        this.modFilterBox.setResponder(val -> {
            this.modFilterQuery = val;
            this.modListScroll = 0;
        });
        this.addRenderableWidget(this.modFilterBox);
    }

    private void switchSection(Section next) {
        this.statusPopoverOpen = false;
        this.shareFriendPickerOpen = false;
        this.sharePackIdPending = null;
        if (this.activeSection == next) return;
        clearTypingIfNeeded();
        this.activeSection = next;
        if (next == Section.SCREENSHOTS && this.minecraft != null) {
            gallery.refresh(this.minecraft);
        }
        rebuildSectionWidgets();
    }

    private void selectFriend(String peerId, SocialMode targetMode) {
        if (peerId == null) return;
        clearTypingIfNeeded();
        this.statusPopoverOpen = false;
        this.shareFriendPickerOpen = false;
        this.selectedPeerId = peerId;
        this.socialMode = targetMode;
        this.chatScroll = 0;
        this.profileScroll = 0;
        this.chatPinnedToBottom = true;
        if (targetMode == SocialMode.CHAT) {
            ipc.markRead(peerId);
        }
        rebuildSectionWidgets();
        if (targetMode == SocialMode.CHAT && this.chatInputBox != null) {
            this.setFocused(this.chatInputBox);
        }
    }

    private void openDiscoverMode() {
        clearTypingIfNeeded();
        this.statusPopoverOpen = false;
        this.activeSection = Section.SOCIAL;
        this.socialMode = SocialMode.DISCOVER;
        this.discoverScroll = 0;
        ipc.searchPlayers(discoverSearchQuery);
        rebuildSectionWidgets();
    }

    private void openMyProfile() {
        clearTypingIfNeeded();
        this.statusPopoverOpen = false;
        this.activeSection = Section.SOCIAL;
        this.socialMode = SocialMode.MY_PROFILE;
        this.profileScroll = 0;
        rebuildSectionWidgets();
    }

    private void submitChatMessage() {
        if (selectedPeerId == null || chatInputBox == null) return;
        String text = chatInputBox.getValue().trim();
        if (text.isEmpty()) return;
        ipc.sendMessage(selectedPeerId, text);
        chatDraft = "";
        chatInputBox.setValue("");
        if (sendButton != null) {
            sendButton.active = false;
        }
        chatPinnedToBottom = true;
        clearTypingIfNeeded();
    }

    private void joinFriendServer(CompanionState.FriendInfo friend) {
        if (this.minecraft == null || !friend.hasJoinableServer()) return;
        String addressStr = friend.serverAddress().trim();
        if (!ServerAddress.isValidAddress(addressStr)) return;

        ServerAddress address = ServerAddress.parseString(addressStr);
        ServerData data = new ServerData(
                friend.username() + "'s Server",
                addressStr,
                ServerData.Type.OTHER
        );
        Minecraft mc = this.minecraft;
        clearTypingIfNeeded();
        if (mc.level != null) {
            mc.disconnectWithProgressScreen();
        }
        ConnectScreen.startConnecting(new TitleScreen(), mc, address, data, false, null);
    }

    private void notifyTypingChanged(boolean hasText) {
        if (selectedPeerId == null) return;
        long now = System.currentTimeMillis();
        if (hasText) {
            if (!typingActive || now - lastTypingSentMs > 2500L) {
                typingActive = true;
                lastTypingSentMs = now;
                ipc.setTyping(selectedPeerId, true);
            }
        } else if (typingActive) {
            typingActive = false;
            ipc.setTyping(selectedPeerId, false);
        }
    }

    private void clearTypingIfNeeded() {
        if (typingActive && selectedPeerId != null) {
            typingActive = false;
            ipc.setTyping(selectedPeerId, false);
        }
    }

    private void playClick() {
        if (this.minecraft != null) {
            AbstractWidget.playButtonClickSound(this.minecraft.getSoundManager());
        }
    }

    private boolean isInRect(int mx, int my, int x, int y, int w, int h) {
        return mx >= x && mx < x + w && my >= y && my < y + h;
    }

    // ==================== MAIN RENDER PASS ====================

    @Override
    public void extractBackground(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        if (this.minecraft != null && this.minecraft.level != null) {
            this.extractBlurredBackground(g);
        } else {
            this.extractPanorama(g, partialTick);
            this.extractBlurredBackground(g);
        }
        g.fill(0, 0, this.width, this.height, RiftUiTextures.BG_BACKDROP_DIM);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int rawMouseX, int rawMouseY, float partialTick) {
        dynamicHitRects.clear();
        popoverHitRects.clear();
        pendingTooltip = null;

        int mx = Math.round(rawMouseX / uiScaleFactor);
        int my = Math.round(rawMouseY / uiScaleFactor);

        // Push exact integer physical pixel coordinate space
        g.pose().pushMatrix();
        g.pose().scale(uiScaleFactor, uiScaleFactor);

        // 1. Crisp square drop shadow & outer Rift graphite canvas (#2A2A2A)
        RiftUiTextures.drawWindowShadow(g, winX, winY, winW, winH);
        RiftUiTextures.drawPanel(g, winX, winY, winW, winH, RiftUiTextures.BG_CANVAS, RiftUiTextures.BORDER_DEFAULT);

        // 2. Three crisp square Rift islands (#212121) separated by clean 6px gaps
        RiftUiTextures.drawPanel(g, railX, islandY, RAIL_W, islandH, RiftUiTextures.BG_PANEL, RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, sidebarX, islandY, sidebarW, islandH, RiftUiTextures.BG_PANEL, RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, mainX, islandY, mainW, islandH, RiftUiTextures.BG_PANEL, RiftUiTextures.BORDER_SUBTLE);

        // 3. Left NavRail (zero top window chrome!)
        renderNavRail(g, mx, my);

        // 4. Active section content inside Sidebar & Main islands
        switch (activeSection) {
            case SOCIAL -> renderSocialSection(g, mx, my);
            case WARDROBE -> renderWardrobeSection(g, mx, my);
            case SCREENSHOTS -> renderScreenshotsSection(g, mx, my);
            case MODPACK -> renderModpackSection(g, mx, my);
            case SETTINGS -> renderSettingsSection(g, mx, my);
        }

        // 5. Native scaled widgets (EditBoxes, RiftFlatButtons)
        super.extractRenderState(g, mx, my, partialTick);

        // 6. Transient floating HUD (only visible briefly during Cmd +/-/0 zoom or action notice)
        renderFloatingHud(g, mx, my);

        // 7. Floating popovers rendered on top of everything
        if (statusPopoverOpen) {
            renderStatusPopover(g, mx, my);
        } else if (shareFriendPickerOpen) {
            renderShareFriendPicker(g, mx, my);
        }

        g.pose().popMatrix();

        // 8. 3D PlayerSkinWidget renders in raw GUI coordinates outside scaled pose()
        if (activeSection == Section.WARDROBE && skinWidget != null) {
            skinWidget.extractRenderState(g, rawMouseX, rawMouseY, partialTick);
        }

        // 9. Tooltip in raw screen coordinates so it never drifts from cursor
        if (pendingTooltip != null) {
            g.setTooltipForNextFrame(this.font, pendingTooltip, rawMouseX, rawMouseY);
        }
    }

    // ==================== TRANSIENT FLOATING HUD (ZOOM / NOTICE ONLY) ====================

    private void renderFloatingHud(GuiGraphicsExtractor g, int mx, int my) {
        long now = System.currentTimeMillis();
        boolean showNotice = inlineNotice != null && now < inlineNoticeUntilMs;
        boolean showZoom = !showNotice && (now < zoomHudUntilMs || zoomHudHovered);
        if (!showNotice && !showZoom) {
            zoomHudHovered = false;
            return;
        }

        int accent = state.getAccentArgb();
        int centerX = winX + winW / 2;
        int hudY = winY + 12;

        if (showNotice) {
            int nw = this.font.width(inlineNotice) + 20;
            int nh = 18;
            int nx = centerX - nw / 2;
            RiftUiTextures.drawWindowShadow(g, nx, hudY, nw, nh);
            RiftUiTextures.drawPanel(g, nx, hudY, nw, nh, RiftUiTextures.BG_ELEVATED, RiftUiTextures.withAlpha(accent, 0x99));
            RiftUiTextures.drawDot(g, nx + 7, hudY + 7, 4, accent);
            g.text(this.font, inlineNotice, nx + 15, hudY + 5, RiftUiTextures.TEXT_PRIMARY, false);
            return;
        }

        String label = formatScaleLabel();
        int lblW = Math.max(26, this.font.width(label) + 12);
        int hudW = 16 + lblW + 16 + 8;
        int hudH = 20;
        int hudX = centerX - hudW / 2;

        zoomHudHovered = isInRect(mx, my, hudX - 4, hudY - 2, hudW + 8, hudH + 4);
        RiftUiTextures.drawWindowShadow(g, hudX, hudY, hudW, hudH);
        RiftUiTextures.drawPanel(g, hudX, hudY, hudW, hudH, RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_STRONG);

        // Minus button
        int mX = hudX + 3;
        int btnY = hudY + 2;
        boolean canOut = currentPhysicalScale > minPhysicalScale;
        boolean mHov = canOut && isInRect(mx, my, mX, btnY, 16, 16);
        if (mHov) RiftUiTextures.drawRect(g, mX, btnY, 16, 16, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, RiftIcons.Icon.MINUS, mX + 4, btnY + 4, 8,
                !canOut ? RiftUiTextures.TEXT_SUBTLE : (mHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        dynamicHitRects.add(new HitRect(mX, btnY, 16, 16, () -> {
            playClick();
            stepScale(-1);
        }));

        // Center reset button
        int pX = mX + 17;
        boolean pHov = isInRect(mx, my, pX, btnY, lblW, 16);
        if (pHov) RiftUiTextures.drawRect(g, pX, btnY, lblW, 16, RiftUiTextures.BG_SELECTED);
        g.centeredText(this.font, label, pX + lblW / 2, btnY + 5, RiftUiTextures.TEXT_PRIMARY);
        dynamicHitRects.add(new HitRect(pX, btnY, lblW, 16, () -> {
            playClick();
            resetScale();
        }));

        // Plus button
        int plX = pX + lblW + 1;
        boolean canIn = currentPhysicalScale < maxPhysicalScale;
        boolean plHov = canIn && isInRect(mx, my, plX, btnY, 16, 16);
        if (plHov) RiftUiTextures.drawRect(g, plX, btnY, 16, 16, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, RiftIcons.Icon.PLUS, plX + 4, btnY + 4, 8,
                !canIn ? RiftUiTextures.TEXT_SUBTLE : (plHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        dynamicHitRects.add(new HitRect(plX, btnY, 16, 16, () -> {
            playClick();
            stepScale(1);
        }));
    }

    // ==================== LEFT NAV RAIL (1-TO-1 WITH NavRail.tsx, SQUARE MINECRAFT STYLE) ====================

    private void renderNavRail(GuiGraphicsExtractor g, int mx, int my) {
        int btnSize = 28;
        int bx = railX + (RAIL_W - btnSize) / 2;
        int by = islandY + 6;
        int gap = 5;
        int unreadTotal = state.getTotalUnreadCount() + state.getIncomingRequestsCount();

        drawRailButton(g, bx, by, btnSize, Section.SOCIAL, RiftIcons.Icon.PLAYERS,
                activeSection == Section.SOCIAL ? 0 : unreadTotal,
                Component.translatable("riftcompanion.nav.chats"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap), btnSize, Section.WARDROBE, RiftIcons.Icon.WARDROBE, 0,
                Component.translatable("riftcompanion.nav.wardrobe"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap) * 2, btnSize, Section.SCREENSHOTS, RiftIcons.Icon.SCREENSHOTS, 0,
                Component.translatable("riftcompanion.nav.screenshots"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap) * 3, btnSize, Section.MODPACK, RiftIcons.Icon.MODPACK, 0,
                Component.translatable("riftcompanion.nav.modpack"), mx, my);

        // Bottom: Settings icon + Own avatar status trigger
        int avY = islandY + islandH - btnSize - 6;
        int setY = avY - btnSize - gap;

        drawRailButton(g, bx, setY, btnSize, Section.SETTINGS, RiftIcons.Icon.SETTINGS, 0,
                Component.translatable("riftcompanion.nav.settings"), mx, my);

        // Own avatar tile (clicks toggle status & profile popover)
        CompanionState.MeInfo me = state.getSnapshot().me();
        String username = resolveOwnUsername(me);
        UUID uuid = resolveOwnUuid(me, username);
        boolean avHover = isInRect(mx, my, bx, avY, btnSize, btnSize);
        int avBg = statusPopoverOpen ? RiftUiTextures.BG_SELECTED : (avHover ? RiftUiTextures.BG_CONTROL_HOV : RiftUiTextures.BG_CONTROL);
        int avBorder = statusPopoverOpen
                ? RiftUiTextures.withAlpha(state.getAccentArgb(), 0xCC)
                : (avHover ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, bx, avY, btnSize, btnSize, avBg, avBorder);

        if (this.minecraft != null) {
            int headSize = 20;
            int hx = bx + (btnSize - headSize) / 2;
            int hy = avY + (btnSize - headSize) / 2;
            RiftUiTextures.drawPlayerHead(g, this.minecraft, uuid, username, hx, hy, headSize, me.presence(), avBg);
        }
        if (avHover && !statusPopoverOpen) {
            pendingTooltip = Component.literal(username + " · " + Component.translatable(RiftUiTextures.presenceKey(me.presence())).getString());
        }
        dynamicHitRects.add(new HitRect(bx, avY, btnSize, btnSize, () -> {
            playClick();
            this.shareFriendPickerOpen = false;
            this.statusPopoverOpen = !this.statusPopoverOpen;
        }));
    }

    private void drawRailButton(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int size,
            Section section,
            RiftIcons.Icon icon,
            int badgeCount,
            Component tooltip,
            int mx,
            int my
    ) {
        boolean selected = activeSection == section;
        boolean hovered = !statusPopoverOpen && !shareFriendPickerOpen && isInRect(mx, my, x, y, size, size);
        int accent = state.getAccentArgb();

        if (selected) {
            RiftUiTextures.drawRect(g, x, y, size, size, accent);
        } else {
            int bg = hovered ? RiftUiTextures.BG_CONTROL_HOV : RiftUiTextures.BG_CONTROL;
            int border = hovered ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE;
            RiftUiTextures.drawPanel(g, x, y, size, size, bg, border);
        }

        int iconSize = 14;
        int ix = x + (size - iconSize) / 2;
        int iy = y + (size - iconSize) / 2;
        int iconColor = selected
                ? RiftUiTextures.contrastText(accent)
                : (hovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        RiftIcons.draw(g, icon, ix, iy, iconSize, iconColor);

        if (badgeCount > 0) {
            String countStr = badgeCount > 9 ? "9+" : String.valueOf(badgeCount);
            int bw = Math.max(12, this.font.width(countStr) + 4);
            int bh = 11;
            int bx = x + size - bw + 3;
            int by = y - 3;
            RiftUiTextures.drawRect(g, bx - 1, by - 1, bw + 2, bh + 2, RiftUiTextures.BG_PANEL);
            RiftUiTextures.drawRect(g, bx, by, bw, bh, accent);
            g.centeredText(this.font, countStr, bx + bw / 2, by + 2, RiftUiTextures.contrastText(accent));
        }

        if (hovered) {
            pendingTooltip = tooltip;
        }

        dynamicHitRects.add(new HitRect(x, y, size, size, () -> {
            playClick();
            switchSection(section);
        }));
    }

    // ==================== SECTION 1: SOCIAL (PLAYERS, CHATS, PROFILES, DISCOVER) ====================

    private void renderSocialSection(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        int pad = 8;
        int innerW = sidebarW - pad * 2;
        int sx = sidebarX + pad;

        // 1. Sidebar Header: PLAYERS + online count + '+' Find Player icon button
        int headerY = islandY + 8;
        String heading = Component.translatable("riftcompanion.chats.heading").getString().toUpperCase(Locale.ROOT);
        g.text(this.font, heading, sx + 2, headerY + 5, RiftUiTextures.TEXT_MUTED, false);

        int onlineCount = state.getOnlineFriendsCount();
        if (onlineCount > 0) {
            g.text(this.font, String.valueOf(onlineCount), sx + 6 + this.font.width(heading), headerY + 5, accent, false);
        }

        int plusSize = 18;
        int plusX = sidebarX + sidebarW - pad - plusSize;
        int plusY = headerY;
        boolean discoverActive = socialMode == SocialMode.DISCOVER;
        boolean plusHov = isInRect(mx, my, plusX, plusY, plusSize, plusSize);
        int plusBg = discoverActive ? RiftUiTextures.withAlpha(accent, 0x26) : (plusHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL);
        int plusBorder = discoverActive ? RiftUiTextures.withAlpha(accent, 0x80) : (plusHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, plusX, plusY, plusSize, plusSize, plusBg, plusBorder);
        RiftIcons.draw(g, RiftIcons.Icon.PLUS, plusX + 4, plusY + 4, 10,
                discoverActive ? accent : (plusHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        if (plusHov) {
            pendingTooltip = Component.translatable("riftcompanion.discover.title");
        }
        dynamicHitRects.add(new HitRect(plusX, plusY, plusSize, plusSize, () -> {
            playClick();
            openDiscoverMode();
        }));

        // 2. Compact "My Profile" hero card (matching PlayersSidebar.tsx)
        CompanionState.MeInfo me = state.getSnapshot().me();
        String myName = resolveOwnUsername(me);
        UUID myUuid = resolveOwnUuid(me, myName);
        int heroY = islandY + 31;
        int heroH = 32;
        boolean myProfActive = socialMode == SocialMode.MY_PROFILE;
        boolean heroHov = isInRect(mx, my, sx, heroY, innerW, heroH);
        int heroBg = myProfActive
                ? RiftUiTextures.blend(RiftUiTextures.BG_PANEL, accent, 0.10F)
                : (heroHov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
        int heroBorder = myProfActive
                ? RiftUiTextures.withAlpha(accent, 0x80)
                : (heroHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, sx, heroY, innerW, heroH, heroBg, heroBorder);

        if (this.minecraft != null) {
            RiftUiTextures.drawPlayerHead(g, this.minecraft, myUuid, myName, sx + 6, heroY + 6, 20, me.presence(), heroBg);
        }
        g.text(this.font, this.font.plainSubstrByWidth(myName, innerW - 48), sx + 32, heroY + 6, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, this.font.plainSubstrByWidth(Component.translatable("riftcompanion.profile.my_profile").getString(), innerW - 48),
                sx + 32, heroY + 17, accent, false);
        RiftIcons.draw(g, RiftIcons.Icon.CHEVRON_RIGHT, sx + innerW - 14, heroY + 11, 10, RiftUiTextures.TEXT_MUTED);

        dynamicHitRects.add(new HitRect(sx, heroY, innerW, heroH, () -> {
            playClick();
            openMyProfile();
        }));

        // 3. Recessed search bar
        boolean searchFocused = searchBox != null && searchBox.isFocused();
        RiftUiTextures.drawInputBox(g, searchBoxX, searchBoxY, searchBoxW, searchBoxH, searchFocused, accent);
        RiftIcons.draw(g, RiftIcons.Icon.SEARCH, searchBoxX + 6, searchBoxY + 6, 10,
                searchFocused ? accent : RiftUiTextures.TEXT_MUTED);

        // 4. Optional offline/reconnecting footer (only when NOT connected -> zero clutter in normal state)
        boolean showOfflineFooter = state.getConnectionStatus() != CompanionState.ConnectionStatus.CONNECTED;
        int footerReserve = showOfflineFooter ? 20 : 6;
        int listTop = searchBoxY + searchBoxH + 8;
        int listBottom = islandY + islandH - footerReserve;

        if (showOfflineFooter) {
            int fy = listBottom + 3;
            RiftUiTextures.drawHorizontalLine(g, sx, listBottom, innerW, RiftUiTextures.BORDER_SUBTLE);
            String stKey = switch (state.getConnectionStatus()) {
                case CONNECTING -> "riftcompanion.status.connecting";
                case DISCONNECTED -> "riftcompanion.status.disconnected";
                default -> "riftcompanion.status.standalone";
            };
            int dotCol = state.getConnectionStatus() == CompanionState.ConnectionStatus.CONNECTING
                    ? RiftUiTextures.COLOR_WARN
                    : RiftUiTextures.COLOR_DND;
            RiftUiTextures.drawDot(g, sx + 2, fy + 4, 5, dotCol);
            g.text(this.font, Component.translatable(stKey), sx + 11, fy + 3, RiftUiTextures.TEXT_MUTED, false);
        }

        // 5. Friends & Incoming Requests List
        List<CompanionState.FriendInfo> incoming = friendSearchQuery.isBlank() ? state.getIncomingRequests() : List.of();
        List<CompanionState.FriendInfo> friends = state.getSortedFriends(friendSearchQuery);

        if (incoming.isEmpty() && friends.isEmpty()) {
            int cardY = listTop + 6;
            RiftUiTextures.drawPanel(g, sx, cardY, innerW, 90, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
            RiftIcons.draw(g, RiftIcons.Icon.PLAYERS, sx + (innerW - 14) / 2, cardY + 10, 14, RiftUiTextures.TEXT_MUTED);
            g.centeredText(this.font, Component.translatable("riftcompanion.chats.empty_friends"),
                    sx + innerW / 2, cardY + 29, RiftUiTextures.TEXT_PRIMARY);
            int obW = innerW - 16;
            int obX = sx + 8;
            int obY = cardY + 60;
            boolean obHov = isInRect(mx, my, obX, obY, obW, 20);
            RiftUiTextures.drawButtonBox(g, obX, obY, obW, 20, true, true, obHov, accent);
            String findTxt = this.font.plainSubstrByWidth(Component.translatable("riftcompanion.discover.title").getString(), obW - 8);
            g.centeredText(this.font, findTxt, obX + obW / 2, obY + 6, RiftUiTextures.contrastText(accent));
            dynamicHitRects.add(new HitRect(obX, obY, obW, 20, () -> {
                playClick();
                openDiscoverMode();
            }));
        } else {
            int totalContentH = 0;
            if (!incoming.isEmpty()) {
                totalContentH += 14 + incoming.size() * 34 + 6;
            }
            if (!friends.isEmpty()) {
                totalContentH += 14 + friends.size() * FRIEND_ROW_H;
            }
            int listH = Math.max(10, listBottom - listTop);
            int maxScroll = Math.max(0, totalContentH - listH);
            friendsScroll = Math.clamp(friendsScroll, 0, maxScroll);
            int rowW = maxScroll > 0 ? innerW - 6 : innerW;

            g.enableScissor(sidebarX + 2, listTop, sidebarX + sidebarW - 2, listBottom);
            int curY = listTop - friendsScroll;

            if (!incoming.isEmpty()) {
                g.text(this.font,
                        Component.translatable("riftcompanion.chats.section_requests").getString() + " · " + incoming.size(),
                        sx + 2, curY + 2, accent, false);
                curY += 14;

                for (CompanionState.FriendInfo req : incoming) {
                    int rh = 30;
                    if (curY + rh >= listTop && curY <= listBottom) {
                        int bg = RiftUiTextures.blend(RiftUiTextures.BG_PANEL, accent, 0.08F);
                        RiftUiTextures.drawPanel(g, sx, curY, rowW, rh, bg, RiftUiTextures.withAlpha(accent, 0x45));
                        if (this.minecraft != null) {
                            RiftUiTextures.drawPlayerHead(g, this.minecraft, req.parsedUuid(), req.username(),
                                    sx + 6, curY + 6, 18, req.presence(), bg);
                        }
                        g.text(this.font, this.font.plainSubstrByWidth(req.username(), Math.max(20, rowW - 68)),
                                sx + 29, curY + 11, RiftUiTextures.TEXT_PRIMARY, false);

                        int accX = sx + rowW - 38;
                        int decX = sx + rowW - 19;
                        int actY = curY + 7;
                        boolean accHov = isInRect(mx, my, accX, actY, 16, 16);
                        boolean decHov = isInRect(mx, my, decX, actY, 16, 16);
                        RiftUiTextures.drawRect(g, accX, actY, 16, 16,
                                accHov ? RiftUiTextures.brighten(accent, 0.1F) : accent);
                        RiftIcons.draw(g, RiftIcons.Icon.CHECK, accX + 3, actY + 3, 10, RiftUiTextures.contrastText(accent));

                        RiftUiTextures.drawPanel(g, decX, actY, 16, 16,
                                decHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE);
                        RiftIcons.draw(g, RiftIcons.Icon.CLOSE, decX + 4, actY + 4, 8, RiftUiTextures.TEXT_SECONDARY);

                        dynamicHitRects.add(new HitRect(accX, actY, 16, 16, () -> {
                            playClick();
                            ipc.friendAction(req.id(), "accept");
                        }));
                        dynamicHitRects.add(new HitRect(decX, actY, 16, 16, () -> {
                            playClick();
                            ipc.friendAction(req.id(), "decline");
                        }));
                    }
                    curY += 34;
                }
                curY += 6;
            }

            if (!friends.isEmpty()) {
                g.text(this.font,
                        Component.translatable("riftcompanion.chats.section_friends").getString() + " · " + friends.size(),
                        sx + 2, curY + 2, RiftUiTextures.TEXT_MUTED, false);
                curY += 14;

                for (CompanionState.FriendInfo friend : friends) {
                    int rh = FRIEND_ROW_H - 4;
                    if (curY + rh >= listTop && curY <= listBottom) {
                        boolean isSelected = (socialMode == SocialMode.CHAT || socialMode == SocialMode.FRIEND_PROFILE)
                                && friend.id().equals(selectedPeerId);
                        boolean isHovered = !statusPopoverOpen && !shareFriendPickerOpen
                                && isInRect(mx, my, sx, Math.max(curY, listTop), rowW, Math.min(curY + rh, listBottom) - Math.max(curY, listTop));

                        int rowBg = isSelected
                                ? RiftUiTextures.BG_SELECTED
                                : (isHovered ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
                        int rowBorder = isSelected
                                ? RiftUiTextures.BORDER_DEFAULT
                                : (isHovered ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawPanel(g, sx, curY, rowW, rh, rowBg, rowBorder);

                        if (this.minecraft != null) {
                            RiftUiTextures.drawPlayerHead(g, this.minecraft, friend.parsedUuid(), friend.username(),
                                    sx + 6, curY + 6, 22, friend.presence(), rowBg);
                        }

                        int tx = sx + 34;
                        int badgeW = friend.unreadCount() > 0 ? 20 : 0;
                        int availW = Math.max(20, rowW - 38 - badgeW);
                        String name = this.font.plainSubstrByWidth(friend.username(), availW - (friend.isFavorite() ? 10 : 0));
                        g.text(this.font, name, tx, curY + 6, RiftUiTextures.TEXT_PRIMARY, false);
                        if (friend.isFavorite()) {
                            RiftIcons.draw(g, RiftIcons.Icon.STAR, tx + this.font.width(name) + 3, curY + 6, 8, RiftUiTextures.COLOR_WARN);
                        }

                        String subtitle;
                        int subColor = RiftUiTextures.TEXT_MUTED;
                        if (friend.typing()) {
                            subtitle = Component.translatable("riftcompanion.chats.typing").getString();
                            subColor = accent;
                        } else if (friend.lastMessagePreview() != null && !friend.lastMessagePreview().isBlank()) {
                            subtitle = friend.lastMessagePreview();
                            subColor = friend.unreadCount() > 0 ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY;
                        } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank()) {
                            subtitle = friend.playingLabel();
                            subColor = accent;
                        } else {
                            subtitle = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
                        }
                        g.text(this.font, this.font.plainSubstrByWidth(subtitle, availW), tx, curY + 18, subColor, false);

                        if (friend.unreadCount() > 0) {
                            String countStr = friend.unreadCount() > 99 ? "99+" : String.valueOf(friend.unreadCount());
                            int bw = Math.max(14, this.font.width(countStr) + 6);
                            int bx = sx + rowW - bw - 6;
                            int by = curY + 11;
                            RiftUiTextures.drawRect(g, bx, by, bw, 13, friend.isMuted() ? RiftUiTextures.BG_CONTROL : accent);
                            g.centeredText(this.font, countStr, bx + bw / 2, by + 3,
                                    friend.isMuted() ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.contrastText(accent));
                        }

                        int cTop = Math.max(curY, listTop);
                        int cH = Math.min(curY + rh, listBottom) - cTop;
                        if (cH > 0) {
                            dynamicHitRects.add(new HitRect(sx, cTop, rowW, cH, () -> {
                                playClick();
                                selectFriend(friend.id(), SocialMode.CHAT);
                            }));
                        }
                    }
                    curY += FRIEND_ROW_H;
                }
            }

            g.disableScissor();
            RiftUiTextures.drawScrollbar(g, sidebarX + sidebarW - 5, listTop, listH, friendsScroll, maxScroll, totalContentH);
        }

        // --- Main Island Content ---
        switch (socialMode) {
            case DISCOVER -> renderDiscoverMain(g, mx, my);
            case MY_PROFILE -> renderMyProfileMain(g, mx, my);
            case FRIEND_PROFILE -> {
                CompanionState.FriendInfo selected = state.findFriend(selectedPeerId);
                if (selected != null) renderFriendProfileMain(g, selected, mx, my);
                else renderEmptyChatMain(g);
            }
            case CHAT -> {
                CompanionState.FriendInfo selected = state.findFriend(selectedPeerId);
                if (selected != null) renderChatMain(g, selected, mx, my);
                else renderEmptyChatMain(g);
            }
        }
    }

    private void renderEmptyChatMain(GuiGraphicsExtractor g) {
        int cx = mainX + mainW / 2;
        int cy = islandY + islandH / 2 - 12;
        RiftIcons.draw(g, RiftIcons.Icon.PLAYERS, cx - 9, cy - 16, 18, RiftUiTextures.TEXT_SUBTLE);
        g.centeredText(this.font, Component.translatable("riftcompanion.chats.select_friend"), cx, cy + 8, RiftUiTextures.TEXT_MUTED);
    }

    private void renderChatMain(GuiGraphicsExtractor g, CompanionState.FriendInfo friend, int mx, int my) {
        int accent = state.getAccentArgb();

        // Header bar inside Main Island (click identity -> Profile)
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        int idHitW = Math.max(90, mainW - (friend.hasJoinableServer() ? 168 : 88));
        boolean idHover = isInRect(mx, my, mainX + 8, islandY + 4, idHitW, HEADER_H - 8);
        if (idHover) {
            RiftUiTextures.drawRect(g, mainX + 8, islandY + 4, idHitW, HEADER_H - 8, 0x0CFFFFFF);
        }
        if (this.minecraft != null) {
            RiftUiTextures.drawPlayerHead(g, this.minecraft, friend.parsedUuid(), friend.username(),
                    mainX + 12, islandY + 7, 22, friend.presence(), RiftUiTextures.BG_PANEL);
        }
        g.text(this.font, friend.username(), mainX + 41, islandY + 8, RiftUiTextures.TEXT_PRIMARY, false);

        String headerSub;
        int headerSubColor;
        if (friend.typing()) {
            headerSub = Component.translatable("riftcompanion.chats.typing").getString();
            headerSubColor = accent;
        } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank()) {
            headerSub = friend.playingLabel();
            headerSubColor = accent;
        } else {
            headerSub = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
            headerSubColor = RiftUiTextures.presenceColor(friend.presence());
        }
        g.text(this.font, this.font.plainSubstrByWidth(headerSub, Math.max(40, idHitW - 44)),
                mainX + 41, islandY + 20, headerSubColor, false);

        dynamicHitRects.add(new HitRect(mainX + 8, islandY + 4, idHitW, HEADER_H - 8, () -> {
            playClick();
            selectFriend(friend.id(), SocialMode.FRIEND_PROFILE);
        }));

        // Header Right Actions: [Join Server] (if on server) + [Profile]
        int rightCursor = mainX + mainW - 10;
        String profLabel = Component.translatable("riftcompanion.chats.profile").getString();
        int profW = Math.max(52, this.font.width(profLabel) + 16);
        int profX = rightCursor - profW;
        int btnY = islandY + (HEADER_H - 20) / 2;
        boolean profHov = isInRect(mx, my, profX, btnY, profW, 20);
        RiftUiTextures.drawButtonBox(g, profX, btnY, profW, 20, false, true, profHov, accent);
        g.centeredText(this.font, profLabel, profX + profW / 2, btnY + 6,
                profHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(profX, btnY, profW, 20, () -> {
            playClick();
            selectFriend(friend.id(), SocialMode.FRIEND_PROFILE);
        }));
        rightCursor = profX - 6;

        if (friend.hasJoinableServer()) {
            String joinLabel = Component.translatable("riftcompanion.chats.join_server").getString();
            int joinW = this.font.width(joinLabel) + 24;
            int joinX = rightCursor - joinW;
            boolean joinHov = isInRect(mx, my, joinX, btnY, joinW, 20);
            RiftUiTextures.drawButtonBox(g, joinX, btnY, joinW, 20, true, true, joinHov, accent);
            int fg = RiftUiTextures.contrastText(accent);
            RiftIcons.draw(g, RiftIcons.Icon.PLAY, joinX + 6, btnY + 5, 9, fg);
            g.text(this.font, joinLabel, joinX + 18, btnY + 6, fg, false);
            if (joinHov) {
                pendingTooltip = Component.literal(friend.serverAddress());
            }
            dynamicHitRects.add(new HitRect(joinX, btnY, joinW, 20, () -> {
                playClick();
                joinFriendServer(friend);
            }));
        }

        // Composer Footer
        int feedTop = islandY + HEADER_H + 1;
        int feedBottom = islandY + islandH - FOOTER_H;
        int feedH = Math.max(20, feedBottom - feedTop);
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, feedBottom, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        // Quick-attach latest screenshot button
        int attX = mainX + 10;
        int attY = chatBoxY;
        boolean attHov = isInRect(mx, my, attX, attY, 24, chatBoxH);
        RiftUiTextures.drawButtonBox(g, attX, attY, 24, chatBoxH, false, true, attHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.SCREENSHOTS, attX + 6, attY + 6, 12,
                attHov ? accent : RiftUiTextures.TEXT_SECONDARY);
        if (attHov) {
            pendingTooltip = Component.translatable("riftcompanion.chats.send_latest_shot");
        }
        dynamicHitRects.add(new HitRect(attX, attY, 24, chatBoxH, () -> {
            playClick();
            ScreenshotGalleryManager.ShotItem latest = gallery.getLatest();
            if (latest == null) {
                showNotice(Component.translatable("riftcompanion.shots.none").getString());
            } else {
                String peerId = friend.id();
                gallery.encodeDataUrlAsync(latest.path(), dataUrl -> {
                    if (this.minecraft != null) {
                        this.minecraft.execute(() -> {
                            ipc.sendRichMessage(peerId, "", null, null, dataUrl);
                            showNotice(Component.translatable("riftcompanion.shots.sent_notice", friend.username()).getString());
                        });
                    }
                });
            }
        }));

        // Recessed Chat Input Box
        boolean chatFocused = chatInputBox != null && chatInputBox.isFocused();
        RiftUiTextures.drawInputBox(g, chatBoxX, chatBoxY, chatBoxW, chatBoxH, chatFocused, accent);

        // Messages Feed (compact, fitted crisp square bubbles)
        List<CompanionState.ChatMessage> msgs = state.getMessagesForPeer(friend.id());
        if (msgs.isEmpty()) {
            g.centeredText(this.font, Component.translatable("riftcompanion.chats.no_messages"),
                    mainX + mainW / 2, feedTop + feedH / 2 - 4, RiftUiTextures.TEXT_MUTED);
            return;
        }

        int maxBubbleTextW = Math.max(90, (int) (mainW * 0.68));
        record MeasuredMsg(
                CompanionState.ChatMessage msg,
                List<FormattedCharSequence> lines,
                int bubbleW,
                int bubbleH,
                boolean hasPack,
                boolean hasMediaTag
        ) {}

        List<MeasuredMsg> measured = new ArrayList<>(msgs.size());
        int totalH = 12;
        for (CompanionState.ChatMessage m : msgs) {
            String body = m.text() != null ? m.text() : "";
            boolean hasPack = m.sharedPackId() != null && !m.sharedPackId().isBlank();
            boolean hasMediaTag = (m.hasImage() || m.hasVideo()) && body.isBlank() && !hasPack;
            String effectiveBody = hasMediaTag
                    ? Component.translatable(m.hasVideo() ? "riftcompanion.chats.media_video" : "riftcompanion.chats.media_image").getString()
                    : body;

            List<FormattedCharSequence> lines = effectiveBody.isBlank()
                    ? List.of()
                    : this.font.split(Component.literal(effectiveBody), maxBubbleTextW);
            int widest = 14;
            for (FormattedCharSequence line : lines) {
                widest = Math.max(widest, this.font.width(line));
            }
            if (hasPack) {
                String pLabel = m.sharedPackName() != null && !m.sharedPackName().isBlank()
                        ? m.sharedPackName()
                        : Component.translatable("riftcompanion.chats.shared_pack").getString();
                widest = Math.max(widest, Math.min(maxBubbleTextW, this.font.width(pLabel) + 74));
            }
            int bw = Math.min(maxBubbleTextW + 18, Math.max(28, widest + 18));
            int bh = 10 + lines.size() * 11 + (hasPack ? 30 : 0);
            measured.add(new MeasuredMsg(m, lines, bw, bh, hasPack, hasMediaTag));
            totalH += bh + 5;
        }

        int maxScroll = Math.max(0, totalH - feedH);
        if (chatPinnedToBottom) {
            chatScroll = maxScroll;
        } else {
            chatScroll = Math.clamp(chatScroll, 0, maxScroll);
        }

        int rightEdge = maxScroll > 0 ? mainX + mainW - 14 : mainX + mainW - 10;
        g.enableScissor(mainX + 4, feedTop, mainX + mainW - 4, feedBottom);

        int ownBubbleBg = RiftUiTextures.blend(RiftUiTextures.BG_ELEVATED, accent, 0.16F);
        int ownBubbleBorder = RiftUiTextures.withAlpha(accent, 0x4C);

        int cursorY = feedTop + 8 - chatScroll;
        Boolean prevMine = null;
        for (MeasuredMsg item : measured) {
            int bh = item.bubbleH();
            boolean mine = item.msg().isMine();
            boolean showAvatar = !mine && (prevMine == null || prevMine);

            if (cursorY + bh >= feedTop && cursorY <= feedBottom) {
                int bx = mine ? (rightEdge - item.bubbleW()) : (mainX + 32);

                if (showAvatar && this.minecraft != null) {
                    RiftUiTextures.drawPlayerHead(g, this.minecraft, friend.parsedUuid(), friend.username(),
                            mainX + 10, cursorY + 2, 16, null, RiftUiTextures.BG_PANEL);
                }

                int bg = mine ? ownBubbleBg : RiftUiTextures.BG_CONTROL;
                int border = mine ? ownBubbleBorder : RiftUiTextures.BORDER_SUBTLE;
                RiftUiTextures.drawPanel(g, bx, cursorY, item.bubbleW(), bh, bg, border);

                int ly = cursorY + 6;
                int textCol = item.hasMediaTag() ? accent : RiftUiTextures.TEXT_PRIMARY;
                for (FormattedCharSequence line : item.lines()) {
                    g.text(this.font, line, bx + 9, ly, textCol, false);
                    ly += 11;
                }

                if (item.hasPack()) {
                    int cardX = bx + 6;
                    int cardY = ly + 1;
                    int cardW = item.bubbleW() - 12;
                    int cardH = 26;
                    boolean cardHov = isInRect(mx, my, cardX, Math.max(cardY, feedTop), cardW,
                            Math.min(cardY + cardH, feedBottom) - Math.max(cardY, feedTop));

                    RiftUiTextures.drawPanel(g, cardX, cardY, cardW, cardH,
                            cardHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED,
                            cardHov ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                    RiftIcons.draw(g, RiftIcons.Icon.MODPACK, cardX + 6, cardY + 7, 12, accent);

                    String packName = item.msg().sharedPackName() != null && !item.msg().sharedPackName().isBlank()
                            ? item.msg().sharedPackName()
                            : Component.translatable("riftcompanion.chats.shared_pack").getString();
                    String btnTxt = Component.translatable("riftcompanion.chats.install_pack").getString();
                    int pillW = this.font.width(btnTxt) + 10;
                    int nameMaxW = Math.max(24, cardW - 26 - pillW - 6);
                    g.text(this.font, this.font.plainSubstrByWidth(packName, nameMaxW),
                            cardX + 22, cardY + 9, RiftUiTextures.TEXT_PRIMARY, false);

                    int pillX = cardX + cardW - pillW - 4;
                    int pillY = cardY + 5;
                    RiftUiTextures.drawButtonBox(g, pillX, pillY, pillW, 16, true, true, cardHov, accent);
                    g.centeredText(this.font, btnTxt, pillX + pillW / 2, pillY + 4, RiftUiTextures.contrastText(accent));

                    String packId = item.msg().sharedPackId();
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    if (cH > 0) {
                        dynamicHitRects.add(new HitRect(cardX, cTop, cardW, cH, () -> {
                            playClick();
                            ipc.requestInstallPack(packId);
                            showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
                        }));
                    }
                }
            }
            prevMine = mine;
            cursorY += bh + 5;
        }

        g.disableScissor();
        RiftUiTextures.drawScrollbar(g, mainX + mainW - 6, feedTop + 4, feedH - 8, chatScroll, maxScroll, totalH);
    }

    private void renderFriendProfileMain(GuiGraphicsExtractor g, CompanionState.FriendInfo friend, int mx, int my) {
        int accent = state.getAccentArgb();
        int x = mainX + 12;
        int w = mainW - 24;

        // Top Bar: Back to Chat + Favorite + Open in Rift
        int topY = islandY + 8;
        String backTxt = Component.translatable("riftcompanion.chats.back_to_chat").getString();
        int backW = this.font.width(backTxt) + 22;
        boolean backHov = isInRect(mx, my, x, topY, backW, 20);
        RiftUiTextures.drawButtonBox(g, x, topY, backW, 20, false, true, backHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.BACK, x + 5, topY + 5, 10, RiftUiTextures.TEXT_PRIMARY);
        g.text(this.font, backTxt, x + 18, topY + 6, RiftUiTextures.TEXT_PRIMARY, false);
        dynamicHitRects.add(new HitRect(x, topY, backW, 20, () -> {
            playClick();
            selectFriend(friend.id(), SocialMode.CHAT);
        }));

        int rightEdge = x + w;
        String openRift = Component.translatable("riftcompanion.skin.open_profile").getString();
        int openW = this.font.width(openRift) + 14;
        int openX = rightEdge - openW;
        boolean openHov = isInRect(mx, my, openX, topY, openW, 20);
        RiftUiTextures.drawButtonBox(g, openX, topY, openW, 20, false, true, openHov, accent);
        g.centeredText(this.font, openRift, openX + openW / 2, topY + 6, RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(openX, topY, openW, 20, () -> {
            playClick();
            ipc.openLauncherPage("players", friend.id());
        }));
        rightEdge = openX - 5;

        int favX = rightEdge - 20;
        boolean favHov = isInRect(mx, my, favX, topY, 20, 20);
        RiftUiTextures.drawButtonBox(g, favX, topY, 20, 20, false, true, favHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.STAR, favX + 5, topY + 5, 10,
                friend.isFavorite() ? RiftUiTextures.COLOR_WARN : RiftUiTextures.TEXT_MUTED);
        dynamicHitRects.add(new HitRect(favX, topY, 20, 20, () -> {
            playClick();
            ipc.friendAction(friend.id(), "favorite");
        }));

        // Profile Banner Hero Card
        int cardY = islandY + HEADER_H + 4;
        int cardH = 82;
        RiftUiTextures.drawPanel(g, x, cardY, w, cardH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.fillGradient(x + 1, cardY + 1, x + w - 1, cardY + 28,
                RiftUiTextures.withAlpha(friend.bannerArgb(), 0xB8),
                RiftUiTextures.withAlpha(friend.bannerArgb(), 0x10));

        if (this.minecraft != null) {
            RiftUiTextures.drawPlayerHead(g, this.minecraft, friend.parsedUuid(), friend.username(),
                    x + 12, cardY + 18, 42, friend.presence(), RiftUiTextures.BG_CARD);
        }
        g.text(this.font, friend.username(), x + 64, cardY + 20, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawTag(g, this.font,
                Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString(),
                x + 64, cardY + 34, 15,
                RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE,
                RiftUiTextures.presenceColor(friend.presence()));
        g.text(this.font, Component.translatable("riftcompanion.skin.playtime", String.format(Locale.ROOT, "%.1f", friend.playtimeHours())),
                x + 64, cardY + 55, RiftUiTextures.TEXT_SECONDARY, false);

        int nextY = cardY + cardH + 8;
        if (friend.bio() != null && !friend.bio().isBlank()) {
            RiftUiTextures.drawPanel(g, x, nextY, w, 28, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
            g.textWithWordWrap(this.font, Component.literal(friend.bio()), x + 8, nextY + 6, w - 16, RiftUiTextures.TEXT_SECONDARY);
            nextY += 35;
        }

        List<CompanionState.PackInfo> theirPacks = new ArrayList<>();
        for (CompanionState.PackInfo p : state.getSnapshot().packs()) {
            if (friend.id().equals(p.ownerId())) theirPacks.add(p);
        }

        g.text(this.font,
                Component.translatable("riftcompanion.pack.tab_shared").getString().toUpperCase(Locale.ROOT) + " · " + theirPacks.size(),
                x + 2, nextY, RiftUiTextures.TEXT_MUTED, false);
        nextY += 14;

        renderPackListArea(g, theirPacks, x, nextY, w, islandY + islandH - 10, mx, my);
    }

    private void renderMyProfileMain(GuiGraphicsExtractor g, int mx, int my) {
        CompanionState.MeInfo me = state.getSnapshot().me();
        String myName = resolveOwnUsername(me);
        UUID myUuid = resolveOwnUuid(me, myName);

        int x = mainX + 12;
        int w = mainW - 24;
        int cardY = islandY + 12;
        int cardH = 92;

        RiftUiTextures.drawPanel(g, x, cardY, w, cardH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.fillGradient(x + 1, cardY + 1, x + w - 1, cardY + 32,
                RiftUiTextures.withAlpha(me.bannerArgb(), 0xCC),
                RiftUiTextures.withAlpha(me.bannerArgb(), 0x10));

        // Top-right Wardrobe 3D shortcut inside banner
        String wBtnTxt = Component.translatable("riftcompanion.nav.wardrobe").getString();
        int wBtnW = this.font.width(wBtnTxt) + 16;
        int wBtnX = x + w - wBtnW - 8;
        int wBtnY = cardY + 8;
        boolean wBtnHov = isInRect(mx, my, wBtnX, wBtnY, wBtnW, 18);
        RiftUiTextures.drawPanel(g, wBtnX, wBtnY, wBtnW, 18,
                wBtnHov ? RiftUiTextures.BG_SELECTED : 0xCC1C1C1C, RiftUiTextures.BORDER_DEFAULT);
        g.centeredText(this.font, wBtnTxt, wBtnX + wBtnW / 2, wBtnY + 5, RiftUiTextures.TEXT_PRIMARY);
        dynamicHitRects.add(new HitRect(wBtnX, wBtnY, wBtnW, 18, () -> {
            playClick();
            switchSection(Section.WARDROBE);
        }));

        if (this.minecraft != null) {
            RiftUiTextures.drawPlayerHead(g, this.minecraft, myUuid, myName, x + 12, cardY + 20, 44, me.presence(), RiftUiTextures.BG_CARD);
        }
        g.text(this.font, myName, x + 66, cardY + 24, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, Component.translatable(RiftUiTextures.presenceKey(me.presence())),
                x + 66, cardY + 37, RiftUiTextures.presenceColor(me.presence()), false);
        if (me.bio() != null && !me.bio().isBlank()) {
            g.text(this.font, this.font.plainSubstrByWidth(me.bio(), w - 76), x + 66, cardY + 52, RiftUiTextures.TEXT_SECONDARY, false);
        }

        // 3 stat tiles below hero card
        int statY = cardY + cardH + 8;
        int gap = 6;
        int tileW = (w - gap * 2) / 3;
        drawStatTile(g, x, statY, tileW, 34, String.valueOf(me.friendsCount()),
                Component.translatable("riftcompanion.skin.stat_friends").getString());
        drawStatTile(g, x + tileW + gap, statY, tileW, 34, String.format(Locale.ROOT, "%.1f", me.playtimeHours()),
                Component.translatable("riftcompanion.skin.stat_hours").getString());
        drawStatTile(g, x + (tileW + gap) * 2, statY, w - (tileW + gap) * 2, 34, String.valueOf(me.packsCount()),
                Component.translatable("riftcompanion.profile.stat_packs").getString());

        // Own published packs
        int nextY = statY + 44;
        List<CompanionState.PackInfo> myPacks = new ArrayList<>();
        for (CompanionState.PackInfo p : state.getSnapshot().packs()) {
            if ("me".equals(p.ownerId()) || me.id().equals(p.ownerId())) myPacks.add(p);
        }
        g.text(this.font,
                Component.translatable("riftcompanion.profile.my_packs").getString().toUpperCase(Locale.ROOT) + " · " + myPacks.size(),
                x + 2, nextY, RiftUiTextures.TEXT_MUTED, false);
        nextY += 14;

        renderPackListArea(g, myPacks, x, nextY, w, islandY + islandH - 10, mx, my);
    }

    private void renderDiscoverMain(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        int x = mainX + 12;
        int w = mainW - 24;

        // Header + Copy My Tag button
        g.text(this.font, Component.translatable("riftcompanion.discover.title"), x, islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        String myName = resolveOwnUsername(state.getSnapshot().me());
        String tagTxt = Component.translatable("riftcompanion.discover.my_tag", myName).getString();
        int tagW = this.font.width(tagTxt) + 14;
        int tagX = x + w - tagW;
        int tagY = islandY + 8;
        boolean tagHov = isInRect(mx, my, tagX, tagY, tagW, 20);
        RiftUiTextures.drawButtonBox(g, tagX, tagY, tagW, 20, false, true, tagHov, accent);
        g.centeredText(this.font, tagTxt, tagX + tagW / 2, tagY + 6, RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(tagX, tagY, tagW, 20, () -> {
            playClick();
            if (this.minecraft != null) {
                this.minecraft.keyboardHandler.setClipboard(myName);
                showNotice(Component.translatable("riftcompanion.discover.copied").getString());
            }
        }));

        // Recessed search input frame
        boolean focused = discoverBox != null && discoverBox.isFocused();
        RiftUiTextures.drawInputBox(g, discoverBoxX, discoverBoxY, discoverBoxW, discoverBoxH, focused, accent);
        RiftIcons.draw(g, RiftIcons.Icon.SEARCH, discoverBoxX + 7, discoverBoxY + 7, 10,
                focused ? accent : RiftUiTextures.TEXT_MUTED);

        int listTop = discoverBoxY + discoverBoxH + 10;
        int listBottom = islandY + islandH - 10;
        int listH = Math.max(20, listBottom - listTop);
        List<CompanionState.FriendInfo> results = state.getDiscoverResults(discoverSearchQuery);

        if (results.isEmpty()) {
            g.centeredText(this.font, Component.translatable("riftcompanion.discover.empty"),
                    mainX + mainW / 2, listTop + 36, RiftUiTextures.TEXT_MUTED);
            return;
        }

        int rowH = 44;
        int contentH = results.size() * rowH;
        int maxScroll = Math.max(0, contentH - listH);
        discoverScroll = Math.clamp(discoverScroll, 0, maxScroll);
        int rowW = w - (maxScroll > 0 ? 7 : 0);

        g.enableScissor(x - 2, listTop, x + w + 2, listBottom);
        for (int i = 0; i < results.size(); i++) {
            CompanionState.FriendInfo player = results.get(i);
            int ry = listTop + i * rowH - discoverScroll;
            if (ry + rowH < listTop || ry > listBottom) continue;

            int rh = rowH - 5;
            RiftUiTextures.drawPanel(g, x, ry, rowW, rh, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
            if (this.minecraft != null) {
                RiftUiTextures.drawPlayerHead(g, this.minecraft, player.parsedUuid(), player.username(),
                        x + 8, ry + 7, 24, player.presence(), RiftUiTextures.BG_CARD);
            }

            boolean outgoing = player.isOutgoingRequest();
            String actLabel = Component.translatable(outgoing
                    ? "riftcompanion.discover.cancel_req"
                    : "riftcompanion.discover.add_friend").getString();
            int btnW = Math.max(66, this.font.width(actLabel) + 16);
            int btnX = x + rowW - btnW - 8;
            int btnY = ry + (rh - 20) / 2;

            int textMax = Math.max(40, btnX - (x + 40) - 8);
            g.text(this.font, this.font.plainSubstrByWidth(player.username(), textMax), x + 40, ry + 8, RiftUiTextures.TEXT_PRIMARY, false);
            String sub = (player.bio() != null && !player.bio().isBlank())
                    ? player.bio()
                    : Component.translatable(RiftUiTextures.presenceKey(player.presence())).getString();
            g.text(this.font, this.font.plainSubstrByWidth(sub, textMax), x + 40, ry + 20, RiftUiTextures.TEXT_MUTED, false);

            boolean bHov = isInRect(mx, my, btnX, Math.max(btnY, listTop), btnW,
                    Math.min(btnY + 20, listBottom) - Math.max(btnY, listTop));
            RiftUiTextures.drawButtonBox(g, btnX, btnY, btnW, 20, !outgoing, true, bHov, accent);
            g.centeredText(this.font, actLabel, btnX + btnW / 2, btnY + 6,
                    !outgoing ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SECONDARY);

            int cTop = Math.max(btnY, listTop);
            int cH = Math.min(btnY + 20, listBottom) - cTop;
            if (cH > 0) {
                dynamicHitRects.add(new HitRect(btnX, cTop, btnW, cH, () -> {
                    playClick();
                    ipc.friendAction(player.id(), outgoing ? "cancel" : "send_request");
                }));
            }
        }
        g.disableScissor();
        RiftUiTextures.drawScrollbar(g, x + w - 4, listTop, listH, discoverScroll, maxScroll, contentH);
    }

    // ==================== SECTION 2: WARDROBE & 3D SKIN ====================

    private void renderWardrobeSection(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        CompanionState.MeInfo me = state.getSnapshot().me();
        String username = resolveOwnUsername(me);
        UUID uuid = resolveOwnUuid(me, username);

        int pad = 8;
        int sx = sidebarX + pad;
        int cardW = sidebarW - pad * 2;

        // Sidebar Header
        g.text(this.font, Component.translatable("riftcompanion.nav.wardrobe").getString().toUpperCase(Locale.ROOT),
                sx + 2, islandY + 11, RiftUiTextures.TEXT_MUTED, false);

        // 3-tab segmented switcher (square)
        int segY = islandY + 26;
        int segH = 22;
        RiftUiTextures.drawPanel(g, sx, segY, cardW, segH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        WardrobeTab[] tabs = WardrobeTab.values();
        int tabW = (cardW - 4) / tabs.length;
        for (int i = 0; i < tabs.length; i++) {
            WardrobeTab t = tabs[i];
            int tx = sx + 2 + i * tabW;
            int tw = (i == tabs.length - 1) ? (sx + cardW - 2 - tx) : tabW;
            boolean active = wardrobeTab == t;
            boolean hov = isInRect(mx, my, tx, segY + 2, tw, segH - 4);
            if (active) {
                RiftUiTextures.drawRect(g, tx, segY + 2, tw, segH - 4, RiftUiTextures.BG_SELECTED);
            }
            String key = switch (t) {
                case SKINS -> "riftcompanion.wardrobe.tab_skins";
                case ACCESSORIES -> "riftcompanion.wardrobe.tab_models";
                case CAPES -> "riftcompanion.wardrobe.tab_capes";
            };
            String lbl = this.font.plainSubstrByWidth(Component.translatable(key).getString(), tw - 4);
            g.centeredText(this.font, lbl, tx + tw / 2, segY + 7,
                    active ? RiftUiTextures.TEXT_PRIMARY : (hov ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.TEXT_MUTED));
            dynamicHitRects.add(new HitRect(tx, segY + 2, tw, segH - 4, () -> {
                playClick();
                this.wardrobeTab = t;
            }));
        }

        // Context info card for selected Wardrobe tab
        int infoY = segY + segH + 8;
        int infoH = 66;
        RiftUiTextures.drawPanel(g, sx, infoY, cardW, infoH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        if (wardrobeTab == WardrobeTab.SKINS) {
            if (this.minecraft != null) {
                RiftUiTextures.drawPlayerHead(g, this.minecraft, uuid, username, sx + 8, infoY + 12, 26, me.presence(), RiftUiTextures.BG_CARD);
            }
            g.text(this.font, this.font.plainSubstrByWidth(username, cardW - 46), sx + 42, infoY + 13, RiftUiTextures.TEXT_PRIMARY, false);
            g.text(this.font, Component.translatable("riftcompanion.wardrobe.active_skin"), sx + 42, infoY + 25, accent, false);
            g.text(this.font, this.font.plainSubstrByWidth(Component.translatable("riftcompanion.wardrobe.skins_hint").getString(), cardW - 16),
                    sx + 8, infoY + 46, RiftUiTextures.TEXT_MUTED, false);
        } else if (wardrobeTab == WardrobeTab.ACCESSORIES) {
            g.text(this.font, Component.translatable("riftcompanion.wardrobe.models_title"), sx + 10, infoY + 10, RiftUiTextures.TEXT_PRIMARY, false);
            g.textWithWordWrap(this.font, Component.translatable("riftcompanion.wardrobe.models_hint"),
                    sx + 10, infoY + 24, cardW - 20, RiftUiTextures.TEXT_SECONDARY);
        } else {
            boolean hasCape = this.minecraft != null && RiftUiTextures.createOwnSkinSupplier(this.minecraft).get().cape() != null;
            g.text(this.font, Component.translatable(hasCape ? "riftcompanion.skin.cape_active" : "riftcompanion.skin.cape_none"),
                    sx + 10, infoY + 10, hasCape ? accent : RiftUiTextures.TEXT_PRIMARY, false);
            g.textWithWordWrap(this.font, Component.translatable("riftcompanion.wardrobe.capes_hint"),
                    sx + 10, infoY + 24, cardW - 20, RiftUiTextures.TEXT_SECONDARY);
        }

        // Quick status selector below
        int statusHeaderY = infoY + infoH + 10;
        g.text(this.font, Component.translatable("riftcompanion.skin.status_header"), sx + 2, statusHeaderY, RiftUiTextures.TEXT_MUTED, false);
        int optY = statusHeaderY + 12;
        int optH = 18;
        int bottomButtonsTop = islandY + islandH - 54;
        String currentPresence = me.presence() != null ? me.presence() : "in_game";
        for (String status : STATUS_OPTIONS) {
            if (optY + optH > bottomButtonsTop) break;
            boolean active = status.equals(currentPresence);
            boolean hov = isInRect(mx, my, sx, optY, cardW, optH);
            if (active || hov) {
                RiftUiTextures.drawPanel(g, sx, optY, cardW, optH,
                        active ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD,
                        active ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
            }
            RiftUiTextures.drawDot(g, sx + 7, optY + 6, 5, RiftUiTextures.presenceColor(status));
            g.text(this.font, Component.translatable(RiftUiTextures.presenceKey(status)),
                    sx + 18, optY + 5, active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
            dynamicHitRects.add(new HitRect(sx, optY, cardW, optH, () -> {
                playClick();
                ipc.setPresenceStatus(status);
            }));
            optY += optH + 2;
        }

        // Bottom CTA buttons
        int btn1Y = islandY + islandH - 48;
        boolean b1Hov = isInRect(mx, my, sx, btn1Y, cardW, 20);
        RiftUiTextures.drawButtonBox(g, sx, btn1Y, cardW, 20, true, true, b1Hov, accent);
        g.centeredText(this.font, Component.translatable("riftcompanion.skin.open_studio"), sx + cardW / 2, btn1Y + 6, RiftUiTextures.contrastText(accent));
        dynamicHitRects.add(new HitRect(sx, btn1Y, cardW, 20, () -> {
            playClick();
            ipc.openLauncherPage("skins", null);
        }));

        int btn2Y = islandY + islandH - 24;
        boolean b2Hov = isInRect(mx, my, sx, btn2Y, cardW, 20);
        RiftUiTextures.drawButtonBox(g, sx, btn2Y, cardW, 20, false, true, b2Hov, accent);
        g.centeredText(this.font, Component.translatable("riftcompanion.skin.open_profile"), sx + cardW / 2, btn2Y + 6, RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(sx, btn2Y, cardW, 20, () -> {
            playClick();
            ipc.openLauncherPage("players", "me");
        }));

        // --- Main Island: Clean 3D Studio Stage ---
        g.text(this.font, Component.translatable("riftcompanion.wardrobe.stage_title"), mainX + 12, islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        if (this.minecraft != null) {
            PlayerSkin skin = RiftUiTextures.createOwnSkinSupplier(this.minecraft).get();
            boolean isSlim = skin != null && skin.model() == PlayerModelType.SLIM;
            boolean hasCape = skin != null && skin.cape() != null;

            String capeStr = Component.translatable(hasCape ? "riftcompanion.skin.cape_active" : "riftcompanion.skin.cape_none").getString();
            String modelStr = Component.translatable(isSlim ? "riftcompanion.skin.model_slim" : "riftcompanion.skin.model_classic").getString();
            int capeW = this.font.width(capeStr) + 10;
            int modelW = this.font.width(modelStr) + 10;
            int pillY = islandY + (HEADER_H - 16) / 2;

            RiftUiTextures.drawTag(g, this.font, capeStr, mainX + mainW - capeW - 10, pillY, 16,
                    hasCape ? RiftUiTextures.withAlpha(accent, 0x22) : RiftUiTextures.BG_CONTROL,
                    RiftUiTextures.BORDER_SUBTLE, hasCape ? accent : RiftUiTextures.TEXT_SECONDARY);
            RiftUiTextures.drawTag(g, this.font, modelStr, mainX + mainW - capeW - modelW - 16, pillY, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
        }

        int stageX = mainX + 12;
        int stageY = islandY + HEADER_H + 10;
        int stageW = mainW - 24;
        int stageH = islandH - HEADER_H - 22;

        RiftUiTextures.drawPanel(g, stageX, stageY, stageW, stageH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        // Crisp studio floor line under 3D model
        int pedW = Math.min(stageW - 60, 120);
        int pedX = stageX + (stageW - pedW) / 2;
        int pedY = stageY + stageH - 29;
        RiftUiTextures.drawRect(g, pedX, pedY, pedW, 4, 0x45000000);
        RiftUiTextures.drawRect(g, pedX + 18, pedY + 1, pedW - 36, 2, RiftUiTextures.withAlpha(accent, 0x4C));

        g.centeredText(this.font, Component.translatable("riftcompanion.skin.drag_hint"),
                stageX + stageW / 2, stageY + stageH - 15, RiftUiTextures.TEXT_MUTED);
    }

    // ==================== SECTION 3: IN-GAME SCREENSHOTS GALLERY ====================

    private void renderScreenshotsSection(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        int pad = 8;
        int sx = sidebarX + pad;
        int cardW = sidebarW - pad * 2;

        List<ScreenshotGalleryManager.ShotItem> allShots = gallery.getItems();
        List<ScreenshotGalleryManager.ShotItem> todayShots = allShots.stream().filter(ScreenshotGalleryManager.ShotItem::isToday).toList();
        List<ScreenshotGalleryManager.ShotItem> visible = shotFilter == ShotFilter.TODAY ? todayShots : allShots;

        // Sidebar Header + Refresh
        g.text(this.font, Component.translatable("riftcompanion.nav.screenshots").getString().toUpperCase(Locale.ROOT),
                sx + 2, islandY + 12, RiftUiTextures.TEXT_MUTED, false);

        int refX = sidebarX + sidebarW - pad - 18;
        int refY = islandY + 8;
        boolean refHov = isInRect(mx, my, refX, refY, 18, 18);
        RiftUiTextures.drawPanel(g, refX, refY, 18, 18,
                refHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.draw(g, RiftIcons.Icon.REFRESH, refX + 4, refY + 4, 10, RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(refX, refY, 18, 18, () -> {
            playClick();
            if (this.minecraft != null) gallery.refresh(this.minecraft);
        }));

        // Filter buttons
        int tabY = islandY + 34;
        drawSidebarSubTab(g, sx, tabY, cardW, 24,
                Component.translatable("riftcompanion.shots.filter_all").getString(),
                String.valueOf(allShots.size()),
                shotFilter == ShotFilter.ALL, mx, my, () -> {
                    shotFilter = ShotFilter.ALL;
                    selectedScreenshotPath = null;
                    shotsScroll = 0;
                });
        drawSidebarSubTab(g, sx, tabY + 28, cardW, 24,
                Component.translatable("riftcompanion.shots.filter_today").getString(),
                String.valueOf(todayShots.size()),
                shotFilter == ShotFilter.TODAY, mx, my, () -> {
                    shotFilter = ShotFilter.TODAY;
                    selectedScreenshotPath = null;
                    shotsScroll = 0;
                });

        // Bottom actions: Open Folder + Open in Rift
        int b1Y = islandY + islandH - 48;
        boolean b1Hov = isInRect(mx, my, sx, b1Y, cardW, 20);
        RiftUiTextures.drawButtonBox(g, sx, b1Y, cardW, 20, false, true, b1Hov, accent);
        g.centeredText(this.font, Component.translatable("riftcompanion.shots.open_folder"), sx + cardW / 2, b1Y + 6, RiftUiTextures.TEXT_PRIMARY);
        dynamicHitRects.add(new HitRect(sx, b1Y, cardW, 20, () -> {
            playClick();
            gallery.openScreenshotsFolder(this.minecraft);
        }));

        int b2Y = islandY + islandH - 24;
        boolean b2Hov = isInRect(mx, my, sx, b2Y, cardW, 20);
        RiftUiTextures.drawButtonBox(g, sx, b2Y, cardW, 20, false, true, b2Hov, accent);
        g.centeredText(this.font, Component.translatable("riftcompanion.shots.open_in_rift"), sx + cardW / 2, b2Y + 6, RiftUiTextures.TEXT_SECONDARY);
        dynamicHitRects.add(new HitRect(sx, b2Y, cardW, 20, () -> {
            playClick();
            ipc.openLauncherPage("screenshots", null);
        }));

        // --- Main Island: Lightbox or 3-Column Grid ---
        ScreenshotGalleryManager.ShotItem selected = null;
        if (selectedScreenshotPath != null) {
            for (ScreenshotGalleryManager.ShotItem it : allShots) {
                if (it.path().equals(selectedScreenshotPath)) {
                    selected = it;
                    break;
                }
            }
        }

        if (selected != null) {
            renderScreenshotLightbox(g, selected, mx, my);
            return;
        }

        g.text(this.font, Component.translatable("riftcompanion.shots.gallery_title"), mainX + 12, islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        int gridTop = islandY + HEADER_H + 10;
        int gridBottom = islandY + islandH - 10;
        int gridH = Math.max(20, gridBottom - gridTop);

        if (visible.isEmpty()) {
            RiftIcons.draw(g, RiftIcons.Icon.SCREENSHOTS, mainX + mainW / 2 - 9, gridTop + gridH / 2 - 20, 18, RiftUiTextures.TEXT_SUBTLE);
            g.centeredText(this.font, Component.translatable("riftcompanion.shots.empty"),
                    mainX + mainW / 2, gridTop + gridH / 2 + 4, RiftUiTextures.TEXT_MUTED);
            return;
        }

        int cols = mainW >= 380 ? 3 : 2;
        int gap = 8;
        int gx = mainX + 12;
        int gw = mainW - 24 - 6;
        int cellW = (gw - gap * (cols - 1)) / cols;
        int thumbH = Math.max(46, (cellW * 9) / 16);
        int cellH = thumbH + 22;
        int rows = (visible.size() + cols - 1) / cols;
        int contentH = rows * (cellH + gap);
        int maxScroll = Math.max(0, contentH - gridH);
        shotsScroll = Math.clamp(shotsScroll, 0, maxScroll);

        g.enableScissor(mainX + 6, gridTop, mainX + mainW - 6, gridBottom);
        for (int i = 0; i < visible.size(); i++) {
            ScreenshotGalleryManager.ShotItem item = visible.get(i);
            int row = i / cols;
            int col = i % cols;
            int cx = gx + col * (cellW + gap);
            int cy = gridTop + row * (cellH + gap) - shotsScroll;
            if (cy + cellH < gridTop || cy > gridBottom) continue;

            boolean hov = isInRect(mx, my, cx, Math.max(cy, gridTop), cellW,
                    Math.min(cy + cellH, gridBottom) - Math.max(cy, gridTop));
            RiftUiTextures.drawPanel(g, cx, cy, cellW, cellH,
                    hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD,
                    hov ? RiftUiTextures.withAlpha(accent, 0x80) : RiftUiTextures.BORDER_SUBTLE);

            RiftUiTextures.drawRect(g, cx + 3, cy + 3, cellW - 6, thumbH, RiftUiTextures.BG_RECESSED);
            ScreenshotGalleryManager.LoadedTex tex = gallery.getOrRequestThumbnail(this.minecraft, item);
            if (tex != null) {
                g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                        cx + 3, cy + 3, 0, 0,
                        cellW - 6, thumbH, tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
            }
            g.text(this.font, this.font.plainSubstrByWidth(item.formattedTime(), cellW - 10),
                    cx + 5, cy + thumbH + 7, RiftUiTextures.TEXT_SECONDARY, false);

            int cTop = Math.max(cy, gridTop);
            int cH = Math.min(cy + cellH, gridBottom) - cTop;
            if (cH > 0) {
                dynamicHitRects.add(new HitRect(cx, cTop, cellW, cH, () -> {
                    playClick();
                    selectedScreenshotPath = item.path();
                }));
            }
        }
        g.disableScissor();
        RiftUiTextures.drawScrollbar(g, mainX + mainW - 6, gridTop, gridH, shotsScroll, maxScroll, contentH);
    }

    private void renderScreenshotLightbox(GuiGraphicsExtractor g, ScreenshotGalleryManager.ShotItem item, int mx, int my) {
        int accent = state.getAccentArgb();
        int x = mainX + 12;
        int w = mainW - 24;
        int topY = islandY + 8;

        // Back button
        String backTxt = Component.translatable("riftcompanion.shots.back").getString();
        int backW = this.font.width(backTxt) + 22;
        boolean backHov = isInRect(mx, my, x, topY, backW, 20);
        RiftUiTextures.drawButtonBox(g, x, topY, backW, 20, false, true, backHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.BACK, x + 5, topY + 5, 10, RiftUiTextures.TEXT_PRIMARY);
        g.text(this.font, backTxt, x + 18, topY + 6, RiftUiTextures.TEXT_PRIMARY, false);
        dynamicHitRects.add(new HitRect(x, topY, backW, 20, () -> {
            playClick();
            selectedScreenshotPath = null;
            shareFriendPickerOpen = false;
        }));

        // Right actions: Delete + Post to Wall + Send to Friend
        int right = x + w;
        int delX = right - 20;
        boolean delHov = isInRect(mx, my, delX, topY, 20, 20);
        RiftUiTextures.drawPanel(g, delX, topY, 20, 20,
                delHov ? RiftUiTextures.COLOR_DANGER : RiftUiTextures.BG_CONTROL,
                delHov ? 0 : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.draw(g, RiftIcons.Icon.TRASH, delX + 5, topY + 5, 10,
                delHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.COLOR_DND);
        dynamicHitRects.add(new HitRect(delX, topY, 20, 20, () -> {
            playClick();
            if (gallery.deleteScreenshot(this.minecraft, item)) {
                selectedScreenshotPath = null;
                showNotice(Component.translatable("riftcompanion.shots.deleted").getString());
            }
        }));
        right = delX - 5;

        String wallTxt = Component.translatable("riftcompanion.shots.post_wall").getString();
        int wallW = this.font.width(wallTxt) + 14;
        int wallX = right - wallW;
        boolean wallHov = isInRect(mx, my, wallX, topY, wallW, 20);
        RiftUiTextures.drawButtonBox(g, wallX, topY, wallW, 20, false, true, wallHov, accent);
        g.centeredText(this.font, wallTxt, wallX + wallW / 2, topY + 6, RiftUiTextures.TEXT_PRIMARY);
        dynamicHitRects.add(new HitRect(wallX, topY, wallW, 20, () -> {
            playClick();
            gallery.encodeDataUrlAsync(item.path(), dataUrl -> {
                if (this.minecraft != null) {
                    this.minecraft.execute(() -> {
                        ipc.createWallPost("", dataUrl);
                        showNotice(Component.translatable("riftcompanion.shots.posted_wall").getString());
                    });
                }
            });
        }));
        right = wallX - 5;

        String sendTxt = Component.translatable("riftcompanion.shots.send_friend").getString();
        int sendW = this.font.width(sendTxt) + 14;
        int sendX = right - sendW;
        boolean sendHov = isInRect(mx, my, sendX, topY, sendW, 20);
        RiftUiTextures.drawButtonBox(g, sendX, topY, sendW, 20, true, true, sendHov, accent);
        g.centeredText(this.font, sendTxt, sendX + sendW / 2, topY + 6, RiftUiTextures.contrastText(accent));
        dynamicHitRects.add(new HitRect(sendX, topY, sendW, 20, () -> {
            playClick();
            this.sharePackIdPending = null;
            this.shareFriendPickerOpen = !this.shareFriendPickerOpen;
        }));

        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        int stageY = islandY + HEADER_H + 10;
        int stageH = islandH - HEADER_H - 36;
        RiftUiTextures.drawPanel(g, x, stageY, w, stageH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        ScreenshotGalleryManager.LoadedTex tex = gallery.getOrRequestFullPreview(this.minecraft, item);
        if (tex != null && tex.width() > 0 && tex.height() > 0) {
            int pad = 6;
            int availW = w - pad * 2;
            int availH = stageH - pad * 2;
            double ratio = Math.min((double) availW / tex.width(), (double) availH / tex.height());
            int dw = Math.max(10, (int) Math.round(tex.width() * ratio));
            int dh = Math.max(10, (int) Math.round(tex.height() * ratio));
            int dx = x + (w - dw) / 2;
            int dy = stageY + (stageH - dh) / 2;
            g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                    dx, dy, 0, 0, dw, dh, tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
        } else {
            g.centeredText(this.font, "...", x + w / 2, stageY + stageH / 2 - 4, RiftUiTextures.TEXT_MUTED);
        }

        g.text(this.font, item.fileName() + " · " + item.formattedTime(),
                x + 2, stageY + stageH + 8, RiftUiTextures.TEXT_MUTED, false);
    }

    // ==================== SECTION 4: CURRENT MODPACK ====================

    private void renderModpackSection(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        CompanionState.InstanceInfo inst = state.getSnapshot().instance();
        int pad = 8;
        int sx = sidebarX + pad;
        int cardW = sidebarW - pad * 2;

        // 1. Instance card
        int heroY = islandY + 8;
        int heroH = 62;
        RiftUiTextures.drawPanel(g, sx, heroY, cardW, heroH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);

        RiftUiTextures.drawPanel(g, sx + 8, heroY + 10, 24, 24, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.draw(g, RiftIcons.Icon.MODPACK, sx + 14, heroY + 16, 12, accent);

        String instName = inst != null && !inst.name().isBlank()
                ? inst.name()
                : (!state.getInstanceName().isBlank() ? state.getInstanceName() : "Minecraft 26.3");
        g.text(this.font, this.font.plainSubstrByWidth(instName, cardW - 44), sx + 38, heroY + 11, RiftUiTextures.TEXT_PRIMARY, false);

        String verLine = inst != null ? inst.mcVersion() + " · " + capitalize(inst.loader()) : "26.3 · Fabric";
        RiftUiTextures.drawTag(g, this.font, this.font.plainSubstrByWidth(verLine, cardW - 50),
                sx + 38, heroY + 24, 14, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE, accent);

        g.text(this.font,
                inst != null
                        ? Component.translatable("riftcompanion.pack.mods_count", inst.modCount())
                        : Component.translatable("riftcompanion.status.standalone"),
                sx + 8, heroY + 46, RiftUiTextures.TEXT_MUTED, false);

        // 2. Stat tiles
        int statY = heroY + heroH + 6;
        int statW = (cardW - 6) / 2;
        String modsStr = inst != null ? String.valueOf(inst.modCount()) : "—";
        String hrsStr = inst != null ? String.format(Locale.ROOT, "%.1f", Math.round((inst.playtimeSeconds() / 3600.0) * 10.0) / 10.0) : "—";
        drawStatTile(g, sx, statY, statW, 34, modsStr, Component.translatable("riftcompanion.pack.stat_mods").getString());
        drawStatTile(g, sx + statW + 6, statY, cardW - statW - 6, 34, hrsStr, Component.translatable("riftcompanion.pack.stat_hours").getString());

        // 3. Sub-tabs
        int tabY = statY + 42;
        drawSidebarSubTab(g, sx, tabY, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_mods").getString(),
                inst != null ? String.valueOf(inst.modCount()) : null,
                modpackSubTab == ModpackSubTab.INSTALLED_MODS, mx, my, () -> {
                    modpackSubTab = ModpackSubTab.INSTALLED_MODS;
                    modListScroll = 0;
                });
        drawSidebarSubTab(g, sx, tabY + 28, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_shared").getString(),
                String.valueOf(state.getSnapshot().packs().size()),
                modpackSubTab == ModpackSubTab.SHARED_PACKS, mx, my, () -> {
                    modpackSubTab = ModpackSubTab.SHARED_PACKS;
                    modListScroll = 0;
                });

        // Bottom CTA: Open in Rift
        int obY = islandY + islandH - 24;
        boolean obHov = isInRect(mx, my, sx, obY, cardW, 20);
        RiftUiTextures.drawButtonBox(g, sx, obY, cardW, 20, true, true, obHov, accent);
        g.centeredText(this.font, Component.translatable("riftcompanion.pack.open_instance"), sx + cardW / 2, obY + 6, RiftUiTextures.contrastText(accent));
        dynamicHitRects.add(new HitRect(sx, obY, cardW, 20, () -> {
            playClick();
            ipc.openLauncherPage("instance", state.getInstanceId());
        }));

        // --- Main Island: Search + Mods/Packs list ---
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);
        boolean focused = modFilterBox != null && modFilterBox.isFocused();
        RiftUiTextures.drawInputBox(g, modBoxX, modBoxY, modBoxW, modBoxH, focused, accent);
        RiftIcons.draw(g, RiftIcons.Icon.SEARCH, modBoxX + 6, modBoxY + 6, 10, focused ? accent : RiftUiTextures.TEXT_MUTED);

        int listTop = islandY + HEADER_H + 8;
        int listBottom = islandY + islandH - 8;
        int listH = Math.max(20, listBottom - listTop);
        String q = modFilterQuery == null ? "" : modFilterQuery.trim().toLowerCase(Locale.ROOT);

        if (modpackSubTab == ModpackSubTab.INSTALLED_MODS) {
            List<CompanionState.ModEntry> mods = new ArrayList<>();
            if (inst != null) {
                for (CompanionState.ModEntry m : inst.mods()) {
                    if (!q.isEmpty() && !m.name().toLowerCase(Locale.ROOT).contains(q) && !m.fileName().toLowerCase(Locale.ROOT).contains(q)) {
                        continue;
                    }
                    mods.add(m);
                }
            }
            String countChip = Component.translatable("riftcompanion.pack.mods_count", mods.size()).getString();
            int chipW = this.font.width(countChip) + 10;
            RiftUiTextures.drawTag(g, this.font, countChip, mainX + mainW - chipW - 10, islandY + 10, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);

            if (mods.isEmpty()) {
                g.centeredText(this.font, Component.translatable(inst == null ? "riftcompanion.pack.no_instance" : "riftcompanion.pack.no_mods"),
                        mainX + mainW / 2, listTop + 36, RiftUiTextures.TEXT_MUTED);
                return;
            }

            int contentH = mods.size() * MOD_ROW_H;
            int maxScroll = Math.max(0, contentH - listH);
            modListScroll = Math.clamp(modListScroll, 0, maxScroll);
            int rowW = mainW - 20 - (maxScroll > 0 ? 7 : 0);

            g.enableScissor(mainX + 4, listTop, mainX + mainW - 4, listBottom);
            for (int i = 0; i < mods.size(); i++) {
                CompanionState.ModEntry mod = mods.get(i);
                int ry = listTop + i * MOD_ROW_H - modListScroll;
                if (ry + MOD_ROW_H < listTop || ry > listBottom) continue;

                int rx = mainX + 10;
                int rh = MOD_ROW_H - 4;
                boolean hov = isInRect(mx, my, rx, Math.max(ry, listTop), rowW, Math.min(ry + rh, listBottom) - Math.max(ry, listTop));
                RiftUiTextures.drawPanel(g, rx, ry, rowW, rh,
                        hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
                RiftUiTextures.drawDot(g, rx + 9, ry + 9, 5, mod.enabled() ? RiftUiTextures.COLOR_IN_GAME : RiftUiTextures.COLOR_OFFLINE);

                String ver = mod.version() != null ? mod.version() : "";
                int verPillW = ver.isBlank() ? 0 : Math.min(82, this.font.width(ver) + 12);
                g.text(this.font, this.font.plainSubstrByWidth(mod.name(), Math.max(40, rowW - 32 - verPillW)),
                        rx + 21, ry + 8, mod.enabled() ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);

                if (!ver.isBlank()) {
                    String clipped = this.font.plainSubstrByWidth(ver, 68);
                    int pw = this.font.width(clipped) + 10;
                    RiftUiTextures.drawTag(g, this.font, clipped, rx + rowW - pw - 6, ry + 4, 16,
                            RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
                }
            }
            g.disableScissor();
            RiftUiTextures.drawScrollbar(g, mainX + mainW - 6, listTop, listH, modListScroll, maxScroll, contentH);
        } else {
            List<CompanionState.PackInfo> packs = new ArrayList<>();
            for (CompanionState.PackInfo p : state.getSnapshot().packs()) {
                if (!q.isEmpty() && !p.name().toLowerCase(Locale.ROOT).contains(q) && !p.ownerName().toLowerCase(Locale.ROOT).contains(q)) {
                    continue;
                }
                packs.add(p);
            }
            String countChip = String.valueOf(packs.size());
            int chipW = Math.max(20, this.font.width(countChip) + 10);
            RiftUiTextures.drawTag(g, this.font, countChip, mainX + mainW - chipW - 10, islandY + 10, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
            renderPackListArea(g, packs, mainX + 10, listTop, mainW - 20, listBottom, mx, my);
        }
    }

    // ==================== SECTION 5: COMPANION SETTINGS ====================

    private void renderSettingsSection(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        int pad = 8;
        int sx = sidebarX + pad;
        int cardW = sidebarW - pad * 2;

        g.text(this.font, Component.translatable("riftcompanion.nav.settings").getString().toUpperCase(Locale.ROOT),
                sx + 2, islandY + 12, RiftUiTextures.TEXT_MUTED, false);

        drawSidebarSubTab(g, sx, islandY + 30, cardW, 24,
                Component.translatable("riftcompanion.settings.overlay_tab").getString(),
                null, true, mx, my, () -> {});

        // Shortcut cheatsheet card in sidebar
        int cardY = islandY + islandH - 76;
        RiftUiTextures.drawPanel(g, sx, cardY, cardW, 68, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(this.font, Component.translatable("riftcompanion.settings.shortcuts_title"), sx + 8, cardY + 8, RiftUiTextures.TEXT_MUTED, false);
        g.text(this.font, "⌘+ / ⌘−  " + Component.translatable("riftcompanion.settings.scale_short").getString(), sx + 8, cardY + 23, RiftUiTextures.TEXT_SECONDARY, false);
        g.text(this.font, "⌘0       " + Component.translatable("riftcompanion.settings.reset_short").getString(), sx + 8, cardY + 36, RiftUiTextures.TEXT_SECONDARY, false);
        g.text(this.font, "Esc / R  " + Component.translatable("riftcompanion.nav.close").getString(), sx + 8, cardY + 49, RiftUiTextures.TEXT_SECONDARY, false);

        // --- Main Island: Settings rows ---
        int x = mainX + 12;
        int w = mainW - 24;
        g.text(this.font, Component.translatable("riftcompanion.settings.overlay_tab"), x, islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, mainX + 10, islandY + HEADER_H, mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        int y = islandY + HEADER_H + 10;

        // 1. Independent Integer Pixel-Perfect UI Scale Row
        int rowH = 44;
        RiftUiTextures.drawPanel(g, x, y, w, rowH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.text(this.font, Component.translatable("riftcompanion.settings.scale_title"), x + 10, y + 10, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, this.font.plainSubstrByWidth(Component.translatable("riftcompanion.settings.scale_desc").getString(), w - 130),
                x + 10, y + 23, RiftUiTextures.TEXT_MUTED, false);

        int ctrlY = y + 12;
        int plusX = x + w - 28;
        int valW = 40;
        int valX = plusX - valW - 4;
        int minusX = valX - 24;

        boolean canOut = currentPhysicalScale > minPhysicalScale;
        boolean mHov = canOut && isInRect(mx, my, minusX, ctrlY, 20, 20);
        RiftUiTextures.drawButtonBox(g, minusX, ctrlY, 20, 20, false, canOut, mHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.MINUS, minusX + 5, ctrlY + 5, 10, canOut ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE);
        dynamicHitRects.add(new HitRect(minusX, ctrlY, 20, 20, () -> {
            playClick();
            stepScale(-1);
        }));

        String scaleStr = formatScaleLabel();
        boolean rHov = isInRect(mx, my, valX, ctrlY, valW, 20);
        RiftUiTextures.drawButtonBox(g, valX, ctrlY, valW, 20, false, true, rHov, accent);
        g.centeredText(this.font, scaleStr, valX + valW / 2, ctrlY + 6,
                currentPhysicalScale == defaultPhysicalScale ? accent : RiftUiTextures.TEXT_PRIMARY);
        if (rHov) {
            pendingTooltip = Component.translatable("riftcompanion.settings.reset_short");
        }
        dynamicHitRects.add(new HitRect(valX, ctrlY, valW, 20, () -> {
            playClick();
            resetScale();
        }));

        boolean canIn = currentPhysicalScale < maxPhysicalScale;
        boolean pHov = canIn && isInRect(mx, my, plusX, ctrlY, 20, 20);
        RiftUiTextures.drawButtonBox(g, plusX, ctrlY, 20, 20, false, canIn, pHov, accent);
        RiftIcons.draw(g, RiftIcons.Icon.PLUS, plusX + 5, ctrlY + 5, 10, canIn ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE);
        dynamicHitRects.add(new HitRect(plusX, ctrlY, 20, 20, () -> {
            playClick();
            stepScale(1);
        }));
        y += rowH + 8;

        // 2. Toasts toggle
        y = drawToggleSettingRow(g, x, y, w,
                Component.translatable("riftcompanion.settings.toasts_title").getString(),
                Component.translatable("riftcompanion.settings.toasts_desc").getString(),
                config.isToastsEnabled(), accent, () -> config.setToastsEnabled(!config.isToastsEnabled()));

        // 3. Server Presence Privacy toggle
        y = drawToggleSettingRow(g, x, y, w,
                Component.translatable("riftcompanion.settings.presence_title").getString(),
                Component.translatable("riftcompanion.settings.presence_desc").getString(),
                config.isShowServerPresence(), accent, () -> {
                    config.setShowServerPresence(!config.isShowServerPresence());
                    if (this.minecraft != null && RiftCompanionClient.getPresenceTracker() != null) {
                        RiftCompanionClient.getPresenceTracker().forcePush(this.minecraft);
                    }
                });

        // 4. Pause Menu Button toggle
        drawToggleSettingRow(g, x, y, w,
                Component.translatable("riftcompanion.settings.pause_btn_title").getString(),
                Component.translatable("riftcompanion.settings.pause_btn_desc").getString(),
                config.isShowPauseMenuButton(), accent, () -> config.setShowPauseMenuButton(!config.isShowPauseMenuButton()));
    }

    private int drawToggleSettingRow(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            String title,
            String desc,
            boolean checked,
            int accent,
            Runnable onToggle
    ) {
        int rowH = 42;
        RiftUiTextures.drawPanel(g, x, y, w, rowH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.text(this.font, title, x + 10, y + 9, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, this.font.plainSubstrByWidth(desc, w - 62), x + 10, y + 22, RiftUiTextures.TEXT_MUTED, false);

        int swW = 28;
        int swH = 14;
        int swX = x + w - swW - 10;
        int swY = y + (rowH - swH) / 2;
        RiftUiTextures.drawSwitch(g, swX, swY, swW, swH, checked, accent);
        dynamicHitRects.add(new HitRect(x, y, w, rowH, () -> {
            playClick();
            onToggle.run();
        }));
        return y + rowH + 8;
    }

    // ==================== FLOATING POPOVERS ====================

    private void renderStatusPopover(GuiGraphicsExtractor g, int mx, int my) {
        int accent = state.getAccentArgb();
        CompanionState.MeInfo me = state.getSnapshot().me();
        String myName = resolveOwnUsername(me);
        UUID myUuid = resolveOwnUuid(me, myName);

        popoverW = 164;
        popoverH = 148;
        popoverX = railX + RAIL_W + 6;
        popoverY = islandY + islandH - popoverH - 4;

        RiftUiTextures.drawWindowShadow(g, popoverX, popoverY, popoverW, popoverH);
        RiftUiTextures.drawPanel(g, popoverX, popoverY, popoverW, popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        // Header
        if (this.minecraft != null) {
            RiftUiTextures.drawPlayerHead(g, this.minecraft, myUuid, myName, popoverX + 10, popoverY + 9, 20, me.presence(), RiftUiTextures.BG_ELEVATED);
        }
        g.text(this.font, this.font.plainSubstrByWidth(myName, popoverW - 44), popoverX + 36, popoverY + 10, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, Component.translatable(RiftUiTextures.presenceKey(me.presence())),
                popoverX + 36, popoverY + 21, RiftUiTextures.presenceColor(me.presence()), false);
        RiftUiTextures.drawHorizontalLine(g, popoverX + 8, popoverY + 35, popoverW - 16, RiftUiTextures.BORDER_SUBTLE);

        // Status options
        int y = popoverY + 40;
        String current = me.presence() != null ? me.presence() : "in_game";
        for (String status : STATUS_OPTIONS) {
            boolean active = status.equals(current);
            boolean hov = isInRect(mx, my, popoverX + 6, y, popoverW - 12, 19);
            if (active || hov) {
                RiftUiTextures.drawRect(g, popoverX + 6, y, popoverW - 12, 19,
                        active ? RiftUiTextures.BG_SELECTED : 0x10FFFFFF);
            }
            RiftUiTextures.drawDot(g, popoverX + 13, y + 7, 5, RiftUiTextures.presenceColor(status));
            g.text(this.font, Component.translatable(RiftUiTextures.presenceKey(status)),
                    popoverX + 24, y + 6, active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
            popoverHitRects.add(new HitRect(popoverX + 6, y, popoverW - 12, 19, () -> {
                playClick();
                ipc.setPresenceStatus(status);
                statusPopoverOpen = false;
            }));
            y += 20;
        }

        RiftUiTextures.drawHorizontalLine(g, popoverX + 8, y + 2, popoverW - 16, RiftUiTextures.BORDER_SUBTLE);
        int profY = y + 6;
        boolean pHov = isInRect(mx, my, popoverX + 6, profY, popoverW - 12, 19);
        if (pHov) RiftUiTextures.drawRect(g, popoverX + 6, profY, popoverW - 12, 19, 0x10FFFFFF);
        g.text(this.font, Component.translatable("riftcompanion.profile.open_mine"), popoverX + 12, profY + 6, accent, false);
        popoverHitRects.add(new HitRect(popoverX + 6, profY, popoverW - 12, 19, () -> {
            playClick();
            openMyProfile();
        }));
    }

    private void renderShareFriendPicker(GuiGraphicsExtractor g, int mx, int my) {
        List<CompanionState.FriendInfo> friends = state.getSortedFriends("");
        int maxVisible = Math.min(6, Math.max(1, friends.size()));
        popoverW = 176;
        popoverH = 30 + maxVisible * 24 + 8;
        popoverX = mainX + mainW - popoverW - 12;
        popoverY = islandY + HEADER_H + 4;

        RiftUiTextures.drawWindowShadow(g, popoverX, popoverY, popoverW, popoverH);
        RiftUiTextures.drawPanel(g, popoverX, popoverY, popoverW, popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        g.text(this.font, Component.translatable("riftcompanion.shots.pick_friend"), popoverX + 10, popoverY + 10, RiftUiTextures.TEXT_MUTED, false);
        RiftUiTextures.drawHorizontalLine(g, popoverX + 8, popoverY + 23, popoverW - 16, RiftUiTextures.BORDER_SUBTLE);

        int y = popoverY + 28;
        if (friends.isEmpty()) {
            g.text(this.font, Component.translatable("riftcompanion.chats.empty_friends"), popoverX + 10, y + 4, RiftUiTextures.TEXT_MUTED, false);
            return;
        }
        for (int i = 0; i < Math.min(6, friends.size()); i++) {
            CompanionState.FriendInfo f = friends.get(i);
            boolean hov = isInRect(mx, my, popoverX + 6, y, popoverW - 12, 22);
            if (hov) {
                RiftUiTextures.drawRect(g, popoverX + 6, y, popoverW - 12, 22, RiftUiTextures.BG_SELECTED);
            }
            if (this.minecraft != null) {
                RiftUiTextures.drawPlayerHead(g, this.minecraft, f.parsedUuid(), f.username(), popoverX + 10, y + 3, 16, f.presence(),
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_ELEVATED);
            }
            g.text(this.font, this.font.plainSubstrByWidth(f.username(), popoverW - 44), popoverX + 32, y + 7, RiftUiTextures.TEXT_PRIMARY, false);
            popoverHitRects.add(new HitRect(popoverX + 6, y, popoverW - 12, 22, () -> {
                playClick();
                shareFriendPickerOpen = false;
                if (selectedScreenshotPath != null) {
                    Path shotPath = selectedScreenshotPath;
                    gallery.encodeDataUrlAsync(shotPath, dataUrl -> {
                        if (this.minecraft != null) {
                            this.minecraft.execute(() -> {
                                ipc.sendRichMessage(f.id(), "", null, null, dataUrl);
                                showNotice(Component.translatable("riftcompanion.shots.sent_notice", f.username()).getString());
                            });
                        }
                    });
                } else if (sharePackIdPending != null) {
                    ipc.sendRichMessage(f.id(), "", sharePackIdPending, null, null);
                    showNotice(Component.translatable("riftcompanion.shots.sent_notice", f.username()).getString());
                }
            }));
            y += 24;
        }
    }

    // ==================== SHARED HELPERS ====================

    private void drawStatTile(GuiGraphicsExtractor g, int x, int y, int w, int h, String value, String label) {
        RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(this.font, value, x + 8, y + 7, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(this.font, this.font.plainSubstrByWidth(label, w - 12), x + 8, y + 19, RiftUiTextures.TEXT_MUTED, false);
    }

    private void drawSidebarSubTab(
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
        boolean hov = isInRect(mx, my, x, y, w, h);
        int accent = state.getAccentArgb();
        int bg = active ? RiftUiTextures.BG_SELECTED : (hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
        int border = active ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE;
        RiftUiTextures.drawPanel(g, x, y, w, h, bg, border);

        int badgeReserve = countBadge != null ? 24 : 0;
        g.text(this.font, this.font.plainSubstrByWidth(label, w - 16 - badgeReserve),
                x + 9, y + (h - 7) / 2, active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);

        if (countBadge != null) {
            int bw = Math.max(16, this.font.width(countBadge) + 10);
            RiftUiTextures.drawTag(g, this.font, countBadge, x + w - bw - 5, y + (h - 14) / 2, 14,
                    RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE, active ? accent : RiftUiTextures.TEXT_MUTED);
        }

        dynamicHitRects.add(new HitRect(x, y, w, h, () -> {
            playClick();
            onClick.run();
        }));
    }

    private void renderPackListArea(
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
            g.text(this.font, Component.translatable("riftcompanion.pack.no_shared"), x + 2, listTop + 6, RiftUiTextures.TEXT_MUTED, false);
            return;
        }
        int contentH = packs.size() * PACK_ROW_H;
        int maxScroll = Math.max(0, contentH - listH);
        int scroll = activeSection == Section.MODPACK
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
        RiftUiTextures.drawScrollbar(g, x + w - 4, listTop, listH, scroll, maxScroll, contentH);
    }

    private void renderPackCardRow(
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
        int h = PACK_ROW_H - 4;
        int accent = state.getAccentArgb();
        RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, x + 8, y + 8, 24, 24, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.draw(g, RiftIcons.Icon.MODPACK, x + 14, y + 14, 12, accent);

        Component btnText = pack.updateAvailable()
                ? Component.translatable("riftcompanion.pack.update_available")
                : (pack.installed()
                        ? Component.translatable("riftcompanion.pack.installed")
                        : Component.translatable("riftcompanion.chats.install_pack"));
        int btnW = Math.max(62, this.font.width(btnText) + 16);
        int btnX = x + w - btnW - 8;
        int btnY = y + (h - 20) / 2;
        int textMaxW = Math.max(40, btnX - (x + 40) - 8);

        g.text(this.font, this.font.plainSubstrByWidth(pack.name(), textMaxW), x + 40, y + 8, RiftUiTextures.TEXT_PRIMARY, false);
        String meta = pack.ownerName() + " · " + pack.mcVersion() + " " + capitalize(pack.loader()) + " · " + pack.modCount();
        g.text(this.font, this.font.plainSubstrByWidth(meta, textMaxW), x + 40, y + 21, RiftUiTextures.TEXT_MUTED, false);

        boolean btnHov = isInRect(mx, my, btnX, Math.max(btnY, clipTop), btnW, Math.min(btnY + 20, clipBottom) - Math.max(btnY, clipTop));
        boolean isPrimary = pack.updateAvailable() || !pack.installed();
        RiftUiTextures.drawButtonBox(g, btnX, btnY, btnW, 20, isPrimary, true, btnHov, accent);
        g.centeredText(this.font, this.font.plainSubstrByWidth(btnText.getString(), btnW - 8),
                btnX + btnW / 2, btnY + 6, isPrimary ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_PRIMARY);

        int cTop = Math.max(btnY, clipTop);
        int cH = Math.min(btnY + 20, clipBottom) - cTop;
        if (cH > 0) {
            dynamicHitRects.add(new HitRect(btnX, cTop, btnW, cH, () -> {
                playClick();
                ipc.requestInstallPack(pack.id());
                showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }));
        }
    }

    // ==================== INPUT HANDLING (MC 26.3 MOUSE_BUTTON_LEFT + SCALED COORDS) ====================

    private MouseButtonEvent toVirtualEvent(MouseButtonEvent event) {
        return new MouseButtonEvent(event.x() / uiScaleFactor, event.y() / uiScaleFactor, event.buttonInfo());
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent event, boolean isDoubleClick) {
        boolean isLeft = event.button() == InputConstants.MOUSE_BUTTON_LEFT;

        // 1. 3D Skin Widget receives RAW coordinates
        if (activeSection == Section.WARDROBE && skinWidget != null && !statusPopoverOpen && !shareFriendPickerOpen) {
            if (skinWidget.mouseClicked(event, isDoubleClick)) {
                skinDragging = true;
                return true;
            }
        }

        MouseButtonEvent vEvent = toVirtualEvent(event);
        double vx = vEvent.x();
        double vy = vEvent.y();

        // 2. Open Popovers intercept clicks first
        if ((statusPopoverOpen || shareFriendPickerOpen) && isLeft) {
            if (vx >= popoverX && vx < popoverX + popoverW && vy >= popoverY && vy < popoverY + popoverH) {
                for (int i = popoverHitRects.size() - 1; i >= 0; i--) {
                    HitRect hit = popoverHitRects.get(i);
                    if (hit.contains(vx, vy)) {
                        hit.action().run();
                        return true;
                    }
                }
                return true;
            } else {
                statusPopoverOpen = false;
                shareFriendPickerOpen = false;
                return true;
            }
        }

        // 3. Recessed input box hit containers -> focus borderless EditBox
        if (isLeft) {
            if (activeSection == Section.SOCIAL && searchBox != null
                    && vx >= searchBoxX && vx < searchBoxX + searchBoxW
                    && vy >= searchBoxY && vy < searchBoxY + searchBoxH) {
                this.setFocused(searchBox);
                searchBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (activeSection == Section.SOCIAL && socialMode == SocialMode.DISCOVER && discoverBox != null
                    && vx >= discoverBoxX && vx < discoverBoxX + discoverBoxW
                    && vy >= discoverBoxY && vy < discoverBoxY + discoverBoxH) {
                this.setFocused(discoverBox);
                discoverBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (activeSection == Section.SOCIAL && socialMode == SocialMode.CHAT
                    && chatInputBox != null && chatInputBox.visible
                    && vx >= chatBoxX && vx < chatBoxX + chatBoxW
                    && vy >= chatBoxY && vy < chatBoxY + chatBoxH) {
                this.setFocused(chatInputBox);
                chatInputBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (activeSection == Section.MODPACK && modFilterBox != null
                    && vx >= modBoxX && vx < modBoxX + modBoxW
                    && vy >= modBoxY && vy < modBoxY + modBoxH) {
                this.setFocused(modFilterBox);
                modFilterBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
        }

        // 4. Native scaled widgets (EditBoxes, RiftFlatButton)
        if (super.mouseClicked(vEvent, isDoubleClick)) {
            return true;
        }

        // 5. Dynamic Rift hit regions (NavRail, Avatar, Friends, Profile, Settings, Screenshots, Zoom HUD)
        if (isLeft) {
            for (int i = dynamicHitRects.size() - 1; i >= 0; i--) {
                HitRect hit = dynamicHitRects.get(i);
                if (hit.contains(vx, vy)) {
                    this.setFocused(null);
                    hit.action().run();
                    return true;
                }
            }
            // Clicking dimmed backdrop strictly outside the window closes the overlay naturally
            if (vx < winX || vx >= winX + winW || vy < winY || vy >= winY + winH) {
                onClose();
                return true;
            }
            this.setFocused(null);
        }
        return false;
    }

    @Override
    public boolean mouseDragged(MouseButtonEvent event, double dragX, double dragY) {
        if (skinDragging && skinWidget != null) {
            return skinWidget.mouseDragged(event, dragX, dragY);
        }
        return super.mouseDragged(toVirtualEvent(event), dragX / uiScaleFactor, dragY / uiScaleFactor);
    }

    @Override
    public boolean mouseReleased(MouseButtonEvent event) {
        if (skinDragging) {
            skinDragging = false;
            if (skinWidget != null) {
                skinWidget.mouseReleased(event);
            }
            return true;
        }
        return super.mouseReleased(toVirtualEvent(event));
    }

    @Override
    public boolean mouseScrolled(double rawMouseX, double rawMouseY, double scrollX, double scrollY) {
        double vx = rawMouseX / uiScaleFactor;
        double vy = rawMouseY / uiScaleFactor;
        int delta = (int) (-scrollY * 18);

        if (activeSection == Section.SOCIAL) {
            if (vx >= sidebarX && vx < sidebarX + sidebarW) {
                friendsScroll = Math.max(0, friendsScroll + delta);
                return true;
            }
            if (vx >= mainX && vx < mainX + mainW) {
                if (socialMode == SocialMode.CHAT) {
                    chatScroll = Math.max(0, chatScroll + delta);
                    chatPinnedToBottom = delta > 0;
                } else if (socialMode == SocialMode.DISCOVER) {
                    discoverScroll = Math.max(0, discoverScroll + delta);
                } else {
                    profileScroll = Math.max(0, profileScroll + delta);
                }
                return true;
            }
        } else if (activeSection == Section.MODPACK && vx >= mainX && vx < mainX + mainW) {
            modListScroll = Math.max(0, modListScroll + delta);
            return true;
        } else if (activeSection == Section.SCREENSHOTS && vx >= mainX && vx < mainX + mainW) {
            shotsScroll = Math.max(0, shotsScroll + delta);
            return true;
        }
        return super.mouseScrolled(vx, vy, scrollX, scrollY);
    }

    @Override
    public boolean keyPressed(KeyEvent event) {
        int key = event.key();

        // Independent Rift UI Zoom shortcuts: Cmd/Ctrl +, Cmd/Ctrl -, Cmd/Ctrl 0
        if ((event.hasControlDownWithQuirk() || event.hasControlDown()) && !event.hasAltDown()) {
            if (key == InputConstants.KEY_EQUALS || key == InputConstants.KEY_ADD) {
                stepScale(1);
                return true;
            }
            if (key == InputConstants.KEY_MINUS || key == 86 /* SDL_SCANCODE_KP_MINUS */) {
                stepScale(-1);
                return true;
            }
            if (!event.hasShiftDown() && (key == InputConstants.KEY_0 || key == InputConstants.KEY_NUMPAD0)) {
                resetScale();
                return true;
            }
        }

        if (event.isEscape()) {
            if (statusPopoverOpen || shareFriendPickerOpen) {
                statusPopoverOpen = false;
                shareFriendPickerOpen = false;
                return true;
            }
            if (activeSection == Section.SCREENSHOTS && selectedScreenshotPath != null) {
                selectedScreenshotPath = null;
                return true;
            }
            if (activeSection == Section.SOCIAL && socialMode == SocialMode.FRIEND_PROFILE) {
                socialMode = SocialMode.CHAT;
                rebuildSectionWidgets();
                return true;
            }
        }

        if (activeSection == Section.SOCIAL
                && socialMode == SocialMode.CHAT
                && chatInputBox != null
                && chatInputBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)) {
            submitChatMessage();
            return true;
        }

        boolean editingText = (searchBox != null && searchBox.isFocused())
                || (discoverBox != null && discoverBox.isFocused())
                || (chatInputBox != null && chatInputBox.isFocused())
                || (modFilterBox != null && modFilterBox.isFocused());
        if (!editingText && RiftCompanionClient.isOpenHubKey(event)) {
            this.onClose();
            return true;
        }

        return super.keyPressed(event);
    }

    private String resolveOwnUsername(CompanionState.MeInfo me) {
        if (me.username() != null && !me.username().isBlank() && !"Player".equals(me.username())) {
            return me.username();
        }
        if (this.minecraft != null && this.minecraft.getUser() != null) {
            return this.minecraft.getUser().getName();
        }
        return "Player";
    }

    private UUID resolveOwnUuid(CompanionState.MeInfo me, String username) {
        if (this.minecraft != null && this.minecraft.getUser() != null && this.minecraft.getUser().getProfileId() != null) {
            return this.minecraft.getUser().getProfileId();
        }
        return CompanionState.tryParseUuid(me.uuid(), username);
    }

    private static String capitalize(String s) {
        if (s == null || s.isBlank()) return "";
        return Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }
}
