package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.platform.Window;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * Rift Companion Hub — orchestrates the 3-island square graphite UI, exact integer
 * physical pixel scaling, NavRail, input routing, draggable scrollbars, and modular panels.
 */
public final class RiftHubScreen extends Screen {
    public enum Section {
        SOCIAL,
        WARDROBE,
        SCREENSHOTS,
        MODPACK,
        SETTINGS
    }

    private final Screen parent;
    private final HubContext ctx;
    private final boolean autoFocusChatOnOpen;

    private boolean wardrobeStageDragging = false;
    private boolean wardrobeStagePanning = false;
    private double wardrobeDragLastX = 0.0;
    private double wardrobeDragLastY = 0.0;
    private Boolean lastAppliedLightTheme = null;
    private record StyledBox(EditBox box, String hintKey) {}
    private final List<StyledBox> styledBoxes = new ArrayList<>();

    private final Consumer<String> wardrobeReloadListener = this::onWardrobeReloaded;

    private void onWardrobeReloaded(String changedFile) {
        Minecraft mc = this.minecraft;
        if (mc != null) {
            mc.execute(() -> {
                String msg = (changedFile != null && !changedFile.isBlank())
                        ? Component.translatable("riftcompanion.wardrobe.hot_reloaded", changedFile).getString()
                        : Component.translatable("riftcompanion.wardrobe.reloaded").getString();
                this.ctx.showNotice(msg);
            });
        }
    }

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
        CompanionConfig cfg = RiftCompanionClient.getConfig() != null
                ? RiftCompanionClient.getConfig()
                : new CompanionConfig();
        this.ctx = new HubContext(this, state, ipc, cfg);
        this.ctx.activeSection = initialSection != null ? initialSection : Section.SOCIAL;
        this.ctx.selectedPeerId = initialPeerId;
        this.autoFocusChatOnOpen = initialPeerId != null && !initialPeerId.isBlank();
    }

    Minecraft getMinecraftInstance() {
        return this.minecraft;
    }

    Font getFontInstance() {
        return this.font;
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    @Override
    public void added() {
        super.added();
        ctx.state.addListener(stateListener);
        if (RiftCompanionClient.getWardrobe() != null) {
            RiftCompanionClient.getWardrobe().addReloadListener(wardrobeReloadListener);
        }
        if (this.minecraft != null) {
            ctx.gallery.refresh(this.minecraft);
        }
    }

    @Override
    public void removed() {
        ctx.state.removeListener(stateListener);
        if (RiftCompanionClient.getWardrobe() != null) {
            RiftCompanionClient.getWardrobe().removeReloadListener(wardrobeReloadListener);
        }
        clearTypingIfNeeded();
        if (this.minecraft != null) {
            ctx.gallery.dispose(this.minecraft);
            ctx.chatImages.dispose(this.minecraft);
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

    private void onStateUpdated() {
        if (ctx.activeSection == Section.SOCIAL) {
            ensureValidSelectedPeer();
            if (ctx.selectedPeerId != null && ctx.socialMode == HubContext.SocialMode.CHAT) {
                CompanionState.FriendInfo friend = ctx.state.findFriend(ctx.selectedPeerId);
                if (friend != null && friend.unreadCount() > 0) {
                    ctx.ipc.markRead(ctx.selectedPeerId);
                }
            }
            updateChatWidgetVisibility();
        }
    }

    private void ensureValidSelectedPeer() {
        List<CompanionState.FriendInfo> friends = ctx.state.getSortedFriends(ctx.friendSearchQuery);
        if (ctx.selectedPeerId != null) {
            CompanionState.FriendInfo found = ctx.state.findFriend(ctx.selectedPeerId);
            if (found != null && (found.isFriend() || ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE)) {
                return;
            }
        }
        if (!friends.isEmpty()) {
            ctx.selectedPeerId = friends.get(0).id();
            ctx.chatPinnedToBottom = true;
        } else {
            ctx.selectedPeerId = null;
        }
    }

    private void updateChatWidgetVisibility() {
        if (ctx.chatInputBox != null) {
            boolean canChat = ctx.activeSection == Section.SOCIAL
                    && ctx.socialMode == HubContext.SocialMode.CHAT
                    && ctx.selectedPeerId != null;
            ctx.chatInputBox.visible = canChat;
        }
    }

    void updateCaptionWidgetVisibility() {
        if (ctx.shotCaptionBox != null) {
            ctx.shotCaptionBox.visible = ctx.activeSection == Section.SCREENSHOTS
                    && ctx.selectedScreenshotPath != null;
            if (!ctx.shotCaptionBox.visible && this.getFocused() == ctx.shotCaptionBox) {
                this.setFocused(null);
            }
        }
    }

    void syncPickerSearchWidget() {
        if (ctx.pickerSearchBox != null) {
            ctx.pickerSearchBox.setValue(ctx.shareFriendQuery);
            ctx.pickerSearchBox.visible = ctx.shareFriendPickerOpen;
            if (ctx.shareFriendPickerOpen) {
                this.setFocused(ctx.pickerSearchBox);
            }
        }
    }

    void syncChatSearchWidget() {
        if (ctx.chatSearchBox != null) {
            ctx.chatSearchBox.setValue(ctx.chatSearchQuery);
            ctx.chatSearchBox.visible = ctx.chatSearchOpen && !ctx.chatAttachmentsOpen;
            if (ctx.chatSearchBox.visible) {
                this.setFocused(ctx.chatSearchBox);
            } else if (this.getFocused() == ctx.chatSearchBox) {
                this.setFocused(null);
            }
        }
    }

    void syncWallEditWidget() {
        if (ctx.wallEditPostBox != null) {
            ctx.wallEditPostBox.setValue(ctx.editPostDraft);
            ctx.wallEditPostBox.visible = ctx.editingPostId != null;
            if (ctx.editingPostId != null) {
                this.setFocused(ctx.wallEditPostBox);
            } else if (this.getFocused() == ctx.wallEditPostBox) {
                this.setFocused(null);
            }
        }
    }

    void syncProfileEditorWidget() {
        if (ctx.profileBioBox != null) {
            ctx.profileBioBox.setValue(ctx.editBioDraft);
            ctx.profileBioBox.visible = ctx.profileEditorOpen;
            if (ctx.profileEditorOpen) {
                this.setFocused(ctx.profileBioBox);
            } else if (this.getFocused() == ctx.profileBioBox) {
                this.setFocused(null);
            }
        }
    }

    // ==================== INTEGER PHYSICAL SCALING & FIXED DESIGN LAYOUT ====================

    private void computeVirtualGeometry() {
        int mcGuiScale = 2;
        int fbW = Math.max(640, this.width * 2);
        int fbH = Math.max(360, this.height * 2);

        if (this.minecraft != null && this.minecraft.getWindow() != null) {
            Window window = this.minecraft.getWindow();
            fbW = Math.max(640, window.getWidth());
            fbH = Math.max(360, window.getHeight());
            mcGuiScale = Math.max(1, window.getGuiScale());
        }

        // Fixed logical design window (620x352): scaling changes the crisp integer physical
        // pixel multiplier ONLY, so internal layouts (2-col profile, chat, grids) never reflow or break.
        int maxP = 1;
        while (maxP < 10
                && HubContext.DESIGN_WIN_W * (maxP + 1) <= fbW - 12
                && HubContext.DESIGN_WIN_H * (maxP + 1) <= fbH - 12) {
            maxP++;
        }

        int defP = 1;
        while (defP < maxP
                && HubContext.DESIGN_WIN_W * (defP + 1) <= (int) (fbW * 0.86F)
                && HubContext.DESIGN_WIN_H * (defP + 1) <= (int) (fbH * 0.86F)) {
            defP++;
        }

        int minP = 1;
        ctx.defaultPhysicalScale = defP;
        ctx.minPhysicalScale = minP;
        ctx.maxPhysicalScale = maxP;
        ctx.currentPhysicalScale = Math.clamp(defP + ctx.config.getScaleOffset(), minP, maxP);
        ctx.uiScaleFactor = (float) ctx.currentPhysicalScale / (float) mcGuiScale;

        ctx.vWidth = Math.max(320, fbW / ctx.currentPhysicalScale);
        ctx.vHeight = Math.max(200, fbH / ctx.currentPhysicalScale);

        ctx.winW = Math.min(HubContext.DESIGN_WIN_W, Math.max(312, ctx.vWidth - 8));
        ctx.winH = Math.min(HubContext.DESIGN_WIN_H, Math.max(192, ctx.vHeight - 8));
        ctx.winX = (ctx.vWidth - ctx.winW) / 2;
        ctx.winY = (ctx.vHeight - ctx.winH) / 2;

        ctx.islandY = ctx.winY + HubContext.TITLEBAR_H;
        ctx.islandH = ctx.winH - HubContext.TITLEBAR_H - HubContext.OUTER_PAD;

        ctx.railX = ctx.winX + HubContext.OUTER_PAD;
        ctx.sidebarX = ctx.railX + HubContext.RAIL_W + HubContext.ISLAND_GAP;
        ctx.sidebarW = Math.min(HubContext.SIDEBAR_W, Math.max(124, ctx.winW / 4));
        ctx.mainX = ctx.sidebarX + ctx.sidebarW + HubContext.ISLAND_GAP;
        ctx.mainW = (ctx.winX + ctx.winW - HubContext.OUTER_PAD) - ctx.mainX;
        ctx.settingsMainX = ctx.sidebarX;
        ctx.settingsMainW = (ctx.winX + ctx.winW - HubContext.OUTER_PAD) - ctx.sidebarX;

        // Variant 3 Wardrobe two-island geometry right of the 36px Rail (324px Catalog + 236px Stage at 620w)
        int wardrobeTotalW = (ctx.winX + ctx.winW - HubContext.OUTER_PAD) - ctx.sidebarX;
        ctx.wardrobeCatalogX = ctx.sidebarX;
        ctx.wardrobeCatalogW = Math.min(324, Math.max(176, (int) Math.round((wardrobeTotalW - HubContext.ISLAND_GAP) * 0.5785)));
        ctx.wardrobeRightX = ctx.wardrobeCatalogX + ctx.wardrobeCatalogW + HubContext.ISLAND_GAP;
        ctx.wardrobeRightW = (ctx.winX + ctx.winW - HubContext.OUTER_PAD) - ctx.wardrobeRightX;
    }

    @Override
    protected void init() {
        super.init();
        computeVirtualGeometry();
        rebuildCurrentSection();
        if (autoFocusChatOnOpen && ctx.chatInputBox != null && ctx.chatInputBox.visible) {
            this.setFocused(ctx.chatInputBox);
        }
    }

    void stepScale(int delta) {
        setPhysicalScale(ctx.currentPhysicalScale + delta);
    }

    void setPhysicalScale(int targetScale) {
        int nextP = Math.clamp(targetScale, ctx.minPhysicalScale, ctx.maxPhysicalScale);
        if (ctx.config.setScaleOffset(nextP - ctx.defaultPhysicalScale)) {
            computeVirtualGeometry();
            rebuildCurrentSection();
        }
        ctx.flashZoomHud();
    }

    void resetScale() {
        if (ctx.config.resetScaleOffset()) {
            computeVirtualGeometry();
            rebuildCurrentSection();
        }
        ctx.flashZoomHud();
    }

    String formatScaleLabel() {
        return ctx.currentPhysicalScale + "×";
    }

    // ==================== WIDGET LIFECYCLE ====================

    void rebuildCurrentSection() {
        this.clearWidgets();
        ctx.searchBox = null;
        ctx.discoverBox = null;
        ctx.chatInputBox = null;
        ctx.chatSearchBox = null;
        ctx.modFilterBox = null;
        ctx.wardrobeSearchBox = null;
        ctx.shotCaptionBox = null;
        ctx.pickerSearchBox = null;
        ctx.wallPostBox = null;
        ctx.wallEditPostBox = null;
        ctx.wallCommentBox = null;
        ctx.profileBioBox = null;
        ctx.titlebarSearchBox = null;
        this.styledBoxes.clear();
        this.lastAppliedLightTheme = null;
        this.wardrobeStageDragging = false;
        this.wardrobeStagePanning = false;
        ctx.wardrobeStageInteracting = false;

        boolean light = ctx.isLightTheme();
        RiftUiTextures.setThemeState(light, ctx.isWindowTransparent());

        // Shared Titlebar Quick Search box (rendered ABOVE search dim overlay)
        ctx.titlebarSearchBox = createBorderlessInput(
                0, 0, 180,
                "riftcompanion.titlebar.search_placeholder",
                ctx.titlebarSearchQuery,
                64
        );
        ctx.titlebarSearchBox.visible = ctx.titlebarSearchOpen;
        ctx.titlebarSearchBox.setResponder(val -> {
            ctx.titlebarSearchQuery = val;
            ctx.titlebarSearchSelectedIdx = 0;
            ctx.titlebarSearchScroll = 0;
        });
        this.addWidget(ctx.titlebarSearchBox);

        // Shared popover friend-picker search box (added as non-renderable widget so it draws ABOVE the popover)
        ctx.pickerSearchBox = createBorderlessInput(
                0, 0, 140,
                "riftcompanion.shots.filter_friends",
                ctx.shareFriendQuery,
                32
        );
        ctx.pickerSearchBox.visible = ctx.shareFriendPickerOpen;
        ctx.pickerSearchBox.setResponder(val -> {
            ctx.shareFriendQuery = val;
            ctx.sharePickerScroll = 0;
        });
        this.addWidget(ctx.pickerSearchBox);

        // Shared Profile Editor bio input (drawn ABOVE modal)
        ctx.profileBioBox = createBorderlessInput(
                0, 0, 200,
                "riftcompanion.profile.bio_hint",
                ctx.editBioDraft,
                180
        );
        ctx.profileBioBox.visible = ctx.profileEditorOpen;
        ctx.profileBioBox.setResponder(val -> ctx.editBioDraft = val);
        this.addWidget(ctx.profileBioBox);

        switch (ctx.activeSection) {
            case SOCIAL -> initSocialWidgets();
            case WARDROBE -> initWardrobeWidgets();
            case SCREENSHOTS -> initScreenshotWidgets();
            case MODPACK -> initModpackWidgets();
            case SETTINGS -> {}
        }
        applyThemeToEditBoxes(RiftUiTextures.theme());
        this.lastAppliedLightTheme = light;
    }

    private static final class FlatEditBox extends EditBox {
        private final Font boxFont;
        private Component flatHint;
        private boolean editable = true;

        FlatEditBox(Font font, int x, int y, int width, int height, Component message) {
            super(font, x, y, width, height, message);
            this.boxFont = font;
            setBordered(false);
            setTextShadow(false);
        }

        @Override
        public void setEditable(boolean editable) {
            this.editable = editable;
            super.setEditable(editable);
        }

        @Override
        public void setHint(Component hint) {
            // Vanilla EditBox renders hints via the 5-arg text() overload, which forces shadow=true.
            this.flatHint = hint;
        }

        @Override
        public void extractWidgetRenderState(GuiGraphicsExtractor g, int mx, int my, float delta) {
            if (!this.isVisible()) return;
            super.extractWidgetRenderState(g, mx, my, delta);
            if (this.flatHint != null && this.getValue().isEmpty() && !this.isFocused()) {
                RiftTheme t = RiftUiTextures.theme();
                int color = this.editable ? t.textMuted() : t.textSubtle();
                g.text(this.boxFont, this.flatHint, this.getX(), this.getY(), color, false);
            }
        }
    }

    private EditBox createBorderlessInput(int x, int y, int w, String hintKey, String initialValue, int maxLength) {
        Component hint = Component.translatable(hintKey);
        EditBox box = new FlatEditBox(this.font, x, y, w, 12, hint);
        box.setBordered(false);
        box.setTextShadow(false);
        box.setMaxLength(maxLength);
        box.setValue(initialValue);
        styledBoxes.add(new StyledBox(box, hintKey));
        return box;
    }

    void setInputHintKey(EditBox box, String hintKey) {
        if (box == null || hintKey == null) return;
        RiftTheme t = RiftUiTextures.theme();
        box.setHint(Component.translatable(hintKey).withStyle(Style.EMPTY.withColor(t.textMuted() & 0xFFFFFF)));
        for (int i = 0; i < styledBoxes.size(); i++) {
            if (styledBoxes.get(i).box() == box) {
                styledBoxes.set(i, new StyledBox(box, hintKey));
                return;
            }
        }
    }

    private void applyThemeToEditBoxes(RiftTheme t) {
        int textCol = t.textPrimary();
        int mutedCol = t.textMuted();
        int hintRgb = mutedCol & 0xFFFFFF;
        for (StyledBox sb : styledBoxes) {
            EditBox box = sb.box();
            box.setTextColor(textCol);
            box.setTextColorUneditable(mutedCol);
            box.setHint(Component.translatable(sb.hintKey()).withStyle(Style.EMPTY.withColor(hintRgb)));
        }
    }

    private void initSocialWidgets() {
        ensureValidSelectedPeer();

        int pad = 7;
        ctx.searchBoxX = ctx.sidebarX + pad;
        ctx.searchBoxY = ctx.islandY + 8;
        ctx.searchBoxW = ctx.sidebarW - pad * 2;
        ctx.searchBoxH = 22;

        ctx.searchBox = createBorderlessInput(
                ctx.searchBoxX + 18,
                RiftUiTextures.centerTextY(ctx.searchBoxY, ctx.searchBoxH),
                Math.max(24, ctx.searchBoxW - 38),
                "riftcompanion.chats.search",
                ctx.friendSearchQuery,
                48
        );
        ctx.searchBox.visible = ctx.sidebarSearchOpen;
        ctx.searchBox.setResponder(val -> {
            ctx.friendSearchQuery = val;
            ctx.friendsScroll = 0;
        });
        this.addRenderableWidget(ctx.searchBox);

        if (ctx.socialMode == HubContext.SocialMode.FRIENDS || ctx.socialMode == HubContext.SocialMode.DISCOVER) {
            ctx.discoverBoxX = ctx.mainX + 12;
            ctx.discoverBoxY = ctx.islandY + HubContext.HEADER_H + 6;
            ctx.discoverBoxW = ctx.mainW - 24;
            ctx.discoverBoxH = 23;

            boolean isDiscover = ctx.socialMode == HubContext.SocialMode.DISCOVER;
            ctx.discoverBox = createBorderlessInput(
                    ctx.discoverBoxX + 20,
                    RiftUiTextures.centerTextY(ctx.discoverBoxY, ctx.discoverBoxH),
                    ctx.discoverBoxW - 28,
                    isDiscover ? "riftcompanion.discover.placeholder" : "riftcompanion.friends.search_placeholder",
                    ctx.discoverSearchQuery,
                    48
            );
            ctx.discoverBox.setResponder(val -> {
                ctx.discoverSearchQuery = val;
                ctx.discoverScroll = 0;
                if (ctx.socialMode == HubContext.SocialMode.DISCOVER) {
                    long now = System.currentTimeMillis();
                    if (now - ctx.lastDiscoverSearchMs > 180L) {
                        ctx.lastDiscoverSearchMs = now;
                        ctx.ipc.searchPlayers(val);
                    }
                }
            });
            this.addRenderableWidget(ctx.discoverBox);
            if (isDiscover) {
                this.setFocused(ctx.discoverBox);
            }
            return;
        }

        int pillX = ctx.mainX + 10;
        int pillW = ctx.mainW - 20;
        int pillH = 25;
        int pillY = ctx.islandY + ctx.islandH - 9 - pillH;
        // Inside unified capsule: [19px clip] [input] [19px smile] [19px send]
        ctx.chatBoxX = pillX;
        ctx.chatBoxY = pillY;
        ctx.chatBoxW = pillW;
        ctx.chatBoxH = pillH;

        String initialDraft = ctx.editingMessageId != null
                ? ctx.chatDraft
                : (ctx.selectedPeerId != null ? ctx.chatDraftsByPeer.getOrDefault(ctx.selectedPeerId, "") : "");
        ctx.chatDraft = initialDraft;

        ctx.chatInputBox = createBorderlessInput(
                pillX + 26,
                RiftUiTextures.centerTextY(pillY, pillH),
                Math.max(48, pillW - 76),
                "riftcompanion.chats.input_hint",
                initialDraft,
                500
        );
        ctx.chatInputBox.setResponder(val -> {
            ctx.chatDraft = val;
            if (ctx.editingMessageId == null && ctx.selectedPeerId != null) {
                if (val.isEmpty()) ctx.chatDraftsByPeer.remove(ctx.selectedPeerId);
                else ctx.chatDraftsByPeer.put(ctx.selectedPeerId, val);
                notifyTypingChanged(!val.isBlank());
            }
        });

        ctx.chatSearchBox = createBorderlessInput(
                ctx.mainX + 28,
                ctx.islandY + 13,
                110,
                "riftcompanion.chats.search_in_chat",
                ctx.chatSearchQuery,
                64
        );
        ctx.chatSearchBox.visible = ctx.chatSearchOpen && !ctx.chatAttachmentsOpen;
        ctx.chatSearchBox.setResponder(val -> {
            ctx.chatSearchQuery = val;
            ctx.chatSearchIdx = 0;
            if (ctx.selectedPeerId != null && !val.isBlank()) {
                List<String> matches = ChatView.findSearchMatches(ctx.state.getMessagesForPeer(ctx.selectedPeerId), val);
                if (!matches.isEmpty()) {
                    ChatView.jumpAndHighlight(ctx, matches.get(0));
                }
            }
        });

        ctx.wallPostBox = createBorderlessInput(
                ctx.mainX + 16,
                ctx.islandY + 120,
                Math.max(80, ctx.mainW - 40),
                "riftcompanion.profile.wall_hint",
                ctx.wallPostDraft,
                400
        );
        ctx.wallPostBox.visible = false;
        ctx.wallPostBox.setResponder(val -> ctx.wallPostDraft = val);

        ctx.wallEditPostBox = createBorderlessInput(
                ctx.mainX + 16,
                ctx.islandY + 160,
                Math.max(80, ctx.mainW - 40),
                "riftcompanion.chats.edit",
                ctx.editPostDraft,
                400
        );
        ctx.wallEditPostBox.visible = false;
        ctx.wallEditPostBox.setResponder(val -> ctx.editPostDraft = val);

        ctx.wallCommentBox = createBorderlessInput(
                ctx.mainX + 18,
                ctx.islandY + 200,
                Math.max(80, ctx.mainW - 60),
                "riftcompanion.profile.comment_hint",
                ctx.commentDraft,
                260
        );
        ctx.wallCommentBox.visible = false;
        ctx.wallCommentBox.setResponder(val -> ctx.commentDraft = val);

        this.addRenderableWidget(ctx.chatInputBox);
        this.addRenderableWidget(ctx.chatSearchBox);
        this.addRenderableWidget(ctx.wallPostBox);
        this.addRenderableWidget(ctx.wallEditPostBox);
        this.addRenderableWidget(ctx.wallCommentBox);
        updateChatWidgetVisibility();

        if (ctx.selectedPeerId != null && ctx.socialMode == HubContext.SocialMode.CHAT) {
            CompanionState.FriendInfo friend = ctx.state.findFriend(ctx.selectedPeerId);
            if (friend != null && friend.unreadCount() > 0) {
                ctx.ipc.markRead(ctx.selectedPeerId);
            }
        }
    }

    private void initWardrobeWidgets() {
        ctx.wardrobeSearchBox = createBorderlessInput(
                0, 0, 0,
                "riftcompanion.wardrobe.search_hint",
                ctx.wardrobeSearchQuery,
                48
        );
        ctx.wardrobeSearchBox.visible = false;
        ctx.wardrobeSearchBox.setResponder(val -> {
            ctx.wardrobeSearchQuery = val;
            ctx.wardrobeScroll = 0;
        });
        this.addRenderableWidget(ctx.wardrobeSearchBox);
    }

    private void initScreenshotWidgets() {
        ctx.captionBoxX = ctx.mainX + 12;
        ctx.captionBoxW = ctx.mainW - 24;
        ctx.captionBoxH = 21;
        ctx.captionBoxY = ctx.islandY + ctx.islandH - 38;

        ctx.shotCaptionBox = createBorderlessInput(
                ctx.captionBoxX + 7,
                RiftUiTextures.centerTextY(ctx.captionBoxY, ctx.captionBoxH),
                ctx.captionBoxW - 14,
                "riftcompanion.shots.caption_hint",
                ctx.shotCaptionDraft,
                200
        );
        ctx.shotCaptionBox.setResponder(val -> ctx.shotCaptionDraft = val);
        this.addRenderableWidget(ctx.shotCaptionBox);
        updateCaptionWidgetVisibility();
    }

    private void initModpackWidgets() {
        ctx.modBoxX = ctx.mainX + 10;
        ctx.modBoxY = ctx.islandY + 7;
        ctx.modBoxW = Math.max(80, ctx.mainW - 86);
        ctx.modBoxH = 21;

        ctx.modFilterBox = createBorderlessInput(
                ctx.modBoxX + 20,
                RiftUiTextures.centerTextY(ctx.modBoxY, ctx.modBoxH),
                ctx.modBoxW - 26,
                "riftcompanion.pack.search_mods",
                ctx.modFilterQuery,
                64
        );
        ctx.modFilterBox.setResponder(val -> {
            ctx.modFilterQuery = val;
            ctx.modListScroll = 0;
        });
        this.addRenderableWidget(ctx.modFilterBox);
    }

    // ==================== NAVIGATION ACTIONS ====================

    void switchSection(Section next) {
        ctx.closePopovers();
        ctx.confirmDialog = null;
        ctx.chatLightboxImageUrl = null;
        if (ctx.activeSection == next) return;
        clearTypingIfNeeded();
        ctx.activeSection = next;
        if (next == Section.SCREENSHOTS && this.minecraft != null) {
            ctx.gallery.refresh(this.minecraft);
        }
        rebuildCurrentSection();
    }

    void selectFriend(String peerId, HubContext.SocialMode targetMode) {
        if (peerId == null) return;
        clearTypingIfNeeded();
        ctx.closePopovers();
        ctx.selectedPeerId = peerId;
        ctx.socialMode = targetMode;
        ctx.replyToMessageId = null;
        ctx.editingMessageId = null;
        ctx.chatSearchOpen = false;
        ctx.chatSearchAnim = 0.0F;
        ctx.chatSearchQuery = "";
        ctx.chatSearchIdx = 0;
        ctx.chatAttachmentsOpen = false;
        ctx.editingPostId = null;
        ctx.editPostDraft = "";
        ctx.activeCommentPostId = null;
        ctx.activeCommentParentId = null;
        ctx.activeCommentReplyToId = null;
        ctx.activeCommentReplyAuthor = null;
        ctx.wallPostComposerOpen = false;
        ctx.chatScroll = 0;
        ctx.profileScroll = 0;
        ctx.chatPinnedToBottom = true;
        ctx.chatDraft = ctx.chatDraftsByPeer.getOrDefault(peerId, "");
        if (targetMode == HubContext.SocialMode.CHAT) {
            ctx.ipc.markRead(peerId);
        }
        rebuildCurrentSection();
        if (targetMode == HubContext.SocialMode.CHAT && ctx.chatInputBox != null) {
            this.setFocused(ctx.chatInputBox);
        }
    }

    void openFriendsMode() {
        clearTypingIfNeeded();
        ctx.closePopovers();
        ctx.activeSection = Section.SOCIAL;
        ctx.socialMode = HubContext.SocialMode.FRIENDS;
        ctx.discoverSearchQuery = "";
        ctx.discoverScroll = 0;
        rebuildCurrentSection();
    }

    void openDiscoverMode() {
        clearTypingIfNeeded();
        ctx.closePopovers();
        ctx.activeSection = Section.SOCIAL;
        ctx.socialMode = HubContext.SocialMode.DISCOVER;
        ctx.discoverSearchQuery = "";
        ctx.discoverScroll = 0;
        ctx.ipc.searchPlayers("");
        rebuildCurrentSection();
    }

    void openMyProfile() {
        clearTypingIfNeeded();
        ctx.closePopovers();
        ctx.activeSection = Section.SOCIAL;
        ctx.socialMode = HubContext.SocialMode.MY_PROFILE;
        ctx.profileTab = HubContext.ProfileTab.WALL;
        ctx.profileFriendsExpanded = false;
        ctx.wallPostComposerOpen = false;
        ctx.editingPostId = null;
        ctx.editPostDraft = "";
        ctx.activeCommentPostId = null;
        ctx.activeCommentParentId = null;
        ctx.activeCommentReplyToId = null;
        ctx.activeCommentReplyAuthor = null;
        ctx.profileScroll = 0;
        rebuildCurrentSection();
    }

    void submitChatMessage() {
        if (ctx.selectedPeerId == null || ctx.chatInputBox == null) return;
        String text = ctx.chatInputBox.getValue().trim();
        if (text.isEmpty()) return;
        if (!ctx.requireConnected()) return;

        if (ctx.editingMessageId != null) {
            ctx.ipc.editMessage(ctx.editingMessageId, text);
            ctx.editingMessageId = null;
            String savedDraft = ctx.chatDraftsByPeer.getOrDefault(ctx.selectedPeerId, "");
            ctx.chatDraft = savedDraft;
            ctx.chatInputBox.setValue(savedDraft);
            return;
        }

        ctx.ipc.sendRichMessage(ctx.selectedPeerId, text, ctx.replyToMessageId, null, null, null);
        ctx.chatDraft = "";
        ctx.chatDraftsByPeer.remove(ctx.selectedPeerId);
        ctx.replyToMessageId = null;
        ctx.chatInputBox.setValue("");
        ctx.chatPinnedToBottom = true;
        clearTypingIfNeeded();
    }

    private void notifyTypingChanged(boolean hasText) {
        if (ctx.selectedPeerId == null) return;
        long now = System.currentTimeMillis();
        if (hasText) {
            if (!ctx.typingActive || now - ctx.lastTypingSentMs > 2500L) {
                ctx.typingActive = true;
                ctx.lastTypingSentMs = now;
                ctx.ipc.setTyping(ctx.selectedPeerId, true);
            }
        } else if (ctx.typingActive) {
            ctx.typingActive = false;
            ctx.ipc.setTyping(ctx.selectedPeerId, false);
        }
    }

    void clearTypingIfNeeded() {
        if (ctx.typingActive && ctx.selectedPeerId != null) {
            ctx.typingActive = false;
            ctx.ipc.setTyping(ctx.selectedPeerId, false);
        }
    }

    // ==================== MAIN RENDER PASS ====================

    public boolean isTransparentBlurActive() {
        return ctx.isWindowTransparent();
    }

    @Override
    public void extractBackground(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        boolean light = ctx.isLightTheme();
        boolean transparent = ctx.isWindowTransparent();
        RiftUiTextures.setThemeState(light, transparent);
        if (this.minecraft != null && this.minecraft.level != null) {
            if (transparent) {
                g.blurBeforeThisStratum();
            } else {
                this.extractBlurredBackground(g);
            }
        } else {
            this.extractPanorama(g, partialTick);
            if (transparent) {
                g.blurBeforeThisStratum();
            } else {
                this.extractBlurredBackground(g);
            }
        }
        int dim = RiftUiTextures.theme().backdropDim();
        if (!transparent) {
            g.fill(0, 0, this.width, this.height, dim);
            return;
        }
        // When window transparency is enabled, dim only outside the Hub window so
        // Minecraft's live blurred world shines cleanly through the translucent frosted canvas.
        g.pose().pushMatrix();
        g.pose().scale(ctx.uiScaleFactor, ctx.uiScaleFactor);
        int vw = ctx.vWidth + 4;
        int vh = ctx.vHeight + 4;
        int x1 = ctx.winX;
        int y1 = ctx.winY;
        int x2 = ctx.winX + ctx.winW;
        int y2 = ctx.winY + ctx.winH;
        g.fill(0, 0, vw, y1, dim);
        g.fill(0, y2, vw, vh, dim);
        g.fill(0, y1, x1, y2, dim);
        g.fill(x2, y1, vw, y2, dim);
        // Match the 2px rounded window corners cleanly
        RiftUiTextures.drawCornerNotches(g, x1, y1, ctx.winW, ctx.winH, 2, dim);
        g.pose().popMatrix();
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int rawMouseX, int rawMouseY, float partialTick) {
        boolean light = ctx.isLightTheme();
        boolean transparent = ctx.isWindowTransparent();
        RiftUiTextures.setThemeState(light, transparent);
        RiftTheme t = RiftUiTextures.theme();
        if (this.lastAppliedLightTheme == null || this.lastAppliedLightTheme != light) {
            this.lastAppliedLightTheme = light;
            applyThemeToEditBoxes(t);
        }
        ctx.syncNavHistory();

        ctx.dynamicHitRects.clear();
        ctx.sidebarFriendTargets.clear();
        ctx.chatMessageTargets.clear();
        ctx.popoverHitRects.clear();
        ctx.modalHitRects.clear();
        ctx.scrollTracks.clear();
        ctx.pendingTooltip = null;

        int mx = Math.round(rawMouseX / ctx.uiScaleFactor);
        int my = Math.round(rawMouseY / ctx.uiScaleFactor);

        g.pose().pushMatrix();
        g.pose().scale(ctx.uiScaleFactor, ctx.uiScaleFactor);

        // 1. Outer graphite/frosted-glass canvas & floating pixel-rounded islands (borderless like Rift Launcher)
        RiftUiTextures.drawOuterWindowShadow(g, ctx.winX, ctx.winY, ctx.winW, ctx.winH);
        RiftUiTextures.drawRoundedRect(g, ctx.winX, ctx.winY, ctx.winW, ctx.winH, 2, RiftUiTextures.canvasBg());

        if (ctx.activeSection == Section.WARDROBE) {
            RiftUiTextures.drawIsland(g, ctx.wardrobeRightX, ctx.islandY, ctx.wardrobeRightW, ctx.islandH);
        } else if (ctx.activeSection == Section.SETTINGS) {
            RiftUiTextures.drawIsland(g, ctx.settingsMainX, ctx.islandY, ctx.settingsMainW, ctx.islandH);
        } else {
            RiftUiTextures.drawIsland(g, ctx.sidebarX, ctx.islandY, ctx.sidebarW, ctx.islandH);
            RiftUiTextures.drawIsland(g, ctx.mainX, ctx.islandY, ctx.mainW, ctx.islandH);
        }

        // 2. Left NavRail & Top Titlebar (both directly on canvas)
        renderNavRail(g, mx, my);
        HubTitlebar.renderBar(ctx, g, mx, my);

        // 3. Active Section Panel
        switch (ctx.activeSection) {
            case SOCIAL -> SocialPanel.render(ctx, g, mx, my);
            case WARDROBE -> {
                WardrobePanel.renderBaseLayer(ctx, g, mx, my);
                g.pose().popMatrix();
                WardrobePanel.submitGallery3D(ctx, g);
                WardrobePanel.submitStage3D(ctx, g);
                g.nextStratum();
                g.pose().pushMatrix();
                g.pose().scale(ctx.uiScaleFactor, ctx.uiScaleFactor);
                WardrobePanel.renderForegroundLayer(ctx, g, mx, my);
            }
            case SCREENSHOTS -> ScreenshotsPanel.render(ctx, g, mx, my);
            case MODPACK -> ModpackPanel.render(ctx, g, mx, my);
            case SETTINGS -> SettingsPanel.render(ctx, g, mx, my);
        }
        if (ctx.chatMessageTargets.isEmpty()) ctx.chatMessageHover = null;

        // 4. Native scaled widgets (EditBoxes)
        super.extractRenderState(g, mx, my, partialTick);

        // 5. Titlebar overlays (Quick Search palette / Notification Center) & other Popovers/Modals
        HubTitlebar.renderPopovers(ctx, g, mx, my);
        HubOverlays.renderPopoversAndModals(ctx, g, mx, my);

        // 6. Overlay EditBoxes rendered ABOVE popovers/modals
        if (ctx.titlebarSearchOpen && ctx.titlebarSearchBox != null && ctx.titlebarSearchBox.visible) {
            ctx.titlebarSearchBox.extractRenderState(g, mx, my, partialTick);
        }
        if (ctx.shareFriendPickerOpen && ctx.pickerSearchBox != null && ctx.pickerSearchBox.visible) {
            ctx.pickerSearchBox.extractRenderState(g, mx, my, partialTick);
        }
        if (ctx.profileEditorOpen && ctx.profileBioBox != null && ctx.profileBioBox.visible) {
            ctx.profileBioBox.extractRenderState(g, mx, my, partialTick);
        }

        g.pose().popMatrix();

        // 7. Tooltip in raw screen coords
        if (ctx.pendingTooltip != null) {
            g.setTooltipForNextFrame(this.font, ctx.pendingTooltip, rawMouseX, rawMouseY);
        }
    }

    private void renderNavRail(GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        int btnSize = 27;
        int bx = ctx.railX + (HubContext.RAIL_W - btnSize) / 2;
        int by = ctx.islandY + 6;
        int gap = 5;
        int unreadTotal = ctx.state.getTotalUnreadCount() + ctx.state.getIncomingRequestsCount();

        drawRailButton(g, bx, by, btnSize, Section.SOCIAL, RiftIcons.Icon.PLAYERS,
                ctx.activeSection == Section.SOCIAL ? 0 : unreadTotal,
                Component.translatable("riftcompanion.nav.chats"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap), btnSize, Section.WARDROBE, RiftIcons.Icon.WARDROBE, 0,
                Component.translatable("riftcompanion.nav.wardrobe"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap) * 2, btnSize, Section.SCREENSHOTS, RiftIcons.Icon.SCREENSHOTS, 0,
                Component.translatable("riftcompanion.nav.screenshots"), mx, my);

        drawRailButton(g, bx, by + (btnSize + gap) * 3, btnSize, Section.MODPACK, RiftIcons.Icon.MODPACK, 0,
                Component.translatable("riftcompanion.nav.modpack"), mx, my);

        int avY = ctx.islandY + ctx.islandH - btnSize - 6;
        int setY = avY - btnSize - gap;

        drawRailButton(g, bx, setY, btnSize, Section.SETTINGS, RiftIcons.Icon.SETTINGS, 0,
                Component.translatable("riftcompanion.nav.settings"), mx, my);

        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String username = ctx.resolveOwnUsername(me);
        UUID uuid = ctx.resolveOwnUuid(me, username);
        boolean avHover = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, bx, avY, btnSize, btnSize);
        int avBg = ctx.statusPopoverOpen ? t.bgRailActive() : (avHover ? t.bgRailHover() : 0);
        if (avBg != 0) {
            RiftUiTextures.drawRoundedRect(g, bx, avY, btnSize, btnSize, 1, avBg);
        }

        if (this.minecraft != null) {
            int headSize = 21;
            int cutout = RiftUiTextures.canvasBg();
            RiftUiTextures.drawPlayerHead(g, this.minecraft, uuid, username,
                    bx + (btnSize - headSize) / 2, avY + (btnSize - headSize) / 2, headSize, me.presence(), cutout);
        }
        if (avHover && !ctx.statusPopoverOpen) {
            ctx.pendingTooltip = Component.literal(username + " · " + Component.translatable(RiftUiTextures.presenceKey(me.presence())).getString());
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(bx, avY, btnSize, btnSize, () -> {
            ctx.playClick();
            boolean next = !ctx.statusPopoverOpen;
            ctx.closePopovers();
            ctx.statusPopoverOpen = next;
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
        RiftTheme t = ctx.theme();
        boolean selected = ctx.activeSection == section;
        boolean hovered = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, size, size);

        if (selected) {
            RiftUiTextures.drawRoundedRect(g, x, y, size, size, 1, t.bgRailActive());
        } else if (hovered) {
            RiftUiTextures.drawRoundedRect(g, x, y, size, size, 1, t.bgRailHover());
        }

        int iconColor = (selected || hovered) ? t.textPrimary() : t.textSecondary();
        int iconSize = 14;
        int iconOffset = (size - iconSize) / 2;
        RiftIcons.draw(g, icon, x + iconOffset, y + iconOffset, iconSize, iconColor);

        if (badgeCount > 0) {
            String countStr = badgeCount > 9 ? "9+" : String.valueOf(badgeCount);
            int bw = Math.max(12, this.font.width(countStr) + 4);
            int bh = 11;
            int bx = x + size - bw + 3;
            int by = y - 2;
            RiftUiTextures.drawRoundedRect(g, bx - 1, by - 1, bw + 2, bh + 2, 1, RiftUiTextures.canvasBg());
            RiftUiTextures.drawRoundedRect(g, bx, by, bw, bh, 1, t.toneInfo());
            RiftUiTextures.drawTextCentered(g, this.font, countStr, bx, by, bw, bh, t.onInfo());
        }

        if (hovered) ctx.pendingTooltip = tooltip;

        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, size, size, () -> {
            ctx.playClick();
            switchSection(section);
        }));
    }

    // ==================== INPUT ROUTING ====================

    private MouseButtonEvent toVirtualEvent(MouseButtonEvent event) {
        return new MouseButtonEvent(event.x() / ctx.uiScaleFactor, event.y() / ctx.uiScaleFactor, event.buttonInfo());
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent event, boolean isDoubleClick) {
        boolean isLeft = event.button() == InputConstants.MOUSE_BUTTON_LEFT;
        MouseButtonEvent vEvent = toVirtualEvent(event);
        double vx = vEvent.x();
        double vy = vEvent.y();

        // 1. Centered Modals (Confirm Dialog, Chat Image Lightbox & Profile Editor) intercept everything
        if ((ctx.confirmDialog != null || ctx.chatLightboxImageUrl != null || ctx.profileEditorOpen) && isLeft) {
            if (vx >= ctx.modalX && vx < ctx.modalX + ctx.modalW && vy >= ctx.modalY && vy < ctx.modalY + ctx.modalH) {
                if (ctx.profileEditorOpen && ctx.profileBioBox != null
                        && vx >= ctx.profileBioBoxX && vx < ctx.profileBioBoxX + ctx.profileBioBoxW
                        && vy >= ctx.profileBioBoxY && vy < ctx.profileBioBoxY + ctx.profileBioBoxH) {
                    this.setFocused(ctx.profileBioBox);
                    ctx.profileBioBox.mouseClicked(vEvent, isDoubleClick);
                    return true;
                }
                for (int i = ctx.modalHitRects.size() - 1; i >= 0; i--) {
                    HubContext.HitRect hit = ctx.modalHitRects.get(i);
                    if (hit.contains(vx, vy)) {
                        hit.action().run();
                        return true;
                    }
                }
                return true;
            } else {
                ctx.confirmDialog = null;
                ctx.chatLightboxImageUrl = null;
                if (ctx.profileEditorOpen) {
                    ctx.profileEditorOpen = false;
                    syncProfileEditorWidget();
                }
                return true;
            }
        }

        if (event.button() == InputConstants.MOUSE_BUTTON_RIGHT) {
            if (ChatMessageActions.rightClick(ctx, vx, vy)) {
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL && !ctx.hasOpenOverlay()) {
                for (int i = ctx.sidebarFriendTargets.size() - 1; i >= 0; i--) {
                    HubContext.SidebarFriendTarget target = ctx.sidebarFriendTargets.get(i);
                    if (target.contains(vx, vy)) {
                        ctx.openFriendMenu(target.peerId(), (int) vx + 148, (int) vy, true);
                        return true;
                    }
                }
            }
        }

        // 2. Draggable Scrollbar hit check (works both inside popovers and main panels)
        if (isLeft && ctx.chatMessageMenu == null) {
            for (int i = ctx.scrollTracks.size() - 1; i >= 0; i--) {
                HubContext.ScrollBarTrack track = ctx.scrollTracks.get(i);
                if (track.hitTrack(vx, vy)) {
                    ctx.draggingScrollbarId = track.id();
                    int thumbH = track.thumbHeight();
                    int thumbY = track.thumbY();
                    if (vy < thumbY || vy > thumbY + thumbH) {
                        double frac = Math.clamp((vy - track.y() - thumbH / 2.0) / Math.max(1.0, track.height() - thumbH), 0.0, 1.0);
                        int next = (int) Math.round(frac * track.maxScroll());
                        track.setter().accept(next);
                        ctx.dragStartScroll = next;
                    } else {
                        ctx.dragStartScroll = track.scrollOffset();
                    }
                    ctx.dragStartY = vy;
                    return true;
                }
            }
        }

        // 3. Open Popovers intercept clicks
        if (ctx.hasOpenPopover() && isLeft) {
            if (ctx.titlebarSearchOpen
                    && vx >= ctx.titlebarSearchBoxX && vx < ctx.titlebarSearchBoxX + ctx.titlebarSearchBoxW
                    && vy >= ctx.titlebarSearchBoxY && vy < ctx.titlebarSearchBoxY + ctx.titlebarSearchBoxH) {
                if (vx >= ctx.titlebarSearchCloseX && vx < ctx.titlebarSearchCloseX + ctx.titlebarSearchCloseW
                        && vy >= ctx.titlebarSearchCloseY && vy < ctx.titlebarSearchCloseY + ctx.titlebarSearchCloseH) {
                    ctx.playClick();
                    HubTitlebar.closeSearch(ctx);
                    return true;
                }
                if (ctx.titlebarSearchBox != null) {
                    this.setFocused(ctx.titlebarSearchBox);
                    ctx.titlebarSearchBox.mouseClicked(vEvent, isDoubleClick);
                }
                return true;
            }
            if (ctx.notificationsPopoverOpen
                    && vx >= ctx.bellBtnX && vx < ctx.bellBtnX + ctx.bellBtnW
                    && vy >= ctx.bellBtnY && vy < ctx.bellBtnY + ctx.bellBtnH) {
                ctx.playClick();
                ctx.notificationsPopoverOpen = false;
                return true;
            }
            if (vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
                if (ctx.shareFriendPickerOpen && ctx.pickerSearchBox != null
                        && vx >= ctx.pickerSearchBoxX && vx < ctx.pickerSearchBoxX + ctx.pickerSearchBoxW
                        && vy >= ctx.pickerSearchBoxY && vy < ctx.pickerSearchBoxY + ctx.pickerSearchBoxH) {
                    this.setFocused(ctx.pickerSearchBox);
                    ctx.pickerSearchBox.mouseClicked(vEvent, isDoubleClick);
                    return true;
                }
                for (int i = ctx.popoverHitRects.size() - 1; i >= 0; i--) {
                    HubContext.HitRect hit = ctx.popoverHitRects.get(i);
                    if (hit.contains(vx, vy)) {
                        hit.action().run();
                        return true;
                    }
                }
                return true;
            } else {
                ctx.closePopovers();
                return true;
            }
        }

        // 3b. Titlebar Zoom Slider drag start
        if (isLeft && ctx.zoomTrackW > 0 && !ctx.hasOpenOverlay()
                && vx >= ctx.zoomTrackX - 4 && vx <= ctx.zoomTrackX + ctx.zoomTrackW + 4
                && vy >= ctx.zoomTrackY && vy <= ctx.zoomTrackY + ctx.zoomTrackH) {
            double clickRatio = Math.clamp((vx - ctx.zoomTrackX) / Math.max(1.0, ctx.zoomTrackW), 0.0, 1.0);
            ctx.zoomSliderDragging = true;
            ctx.zoomDragStartRawX = event.x();
            ctx.zoomDragStartRatio = clickRatio;
            ctx.zoomDragRawTrackW = Math.max(20.0, ctx.zoomTrackW * ctx.uiScaleFactor);
            int span = Math.max(1, ctx.maxPhysicalScale - ctx.minPhysicalScale);
            int targetScale = ctx.minPhysicalScale + (int) Math.round(clickRatio * span);
            setPhysicalScale(targetScale);
            return true;
        }

        // 4. Recessed input box hit containers -> focus borderless EditBox
        if (isLeft) {
            if (ctx.activeSection == Section.SOCIAL && ctx.sidebarSearchOpen && ctx.searchBox != null && ctx.searchBox.visible
                    && vx >= ctx.searchBoxX && vx < ctx.searchBoxX + ctx.searchBoxW - 18
                    && vy >= ctx.searchBoxY && vy < ctx.searchBoxY + ctx.searchBoxH) {
                this.setFocused(ctx.searchBox);
                ctx.searchBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL
                    && (ctx.socialMode == HubContext.SocialMode.FRIENDS || ctx.socialMode == HubContext.SocialMode.DISCOVER)
                    && ctx.discoverBox != null
                    && vx >= ctx.discoverBoxX && vx < ctx.discoverBoxX + ctx.discoverBoxW
                    && vy >= ctx.discoverBoxY && vy < ctx.discoverBoxY + ctx.discoverBoxH) {
                this.setFocused(ctx.discoverBox);
                ctx.discoverBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL && ctx.socialMode == HubContext.SocialMode.CHAT
                    && ctx.chatSearchOpen && ctx.chatSearchBox != null && ctx.chatSearchBox.visible
                    && vx >= ctx.chatSearchBoxX && vx < ctx.chatSearchBoxX + ctx.chatSearchBoxW
                    && vy >= ctx.chatSearchBoxY && vy < ctx.chatSearchBoxY + ctx.chatSearchBoxH) {
                this.setFocused(ctx.chatSearchBox);
                ctx.chatSearchBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL
                    && (ctx.socialMode == HubContext.SocialMode.MY_PROFILE || ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE)) {
                if (ctx.wallPostBox != null && ctx.wallPostBox.visible
                        && vx >= ctx.wallPostBoxX && vx < ctx.wallPostBoxX + ctx.wallPostBoxW
                        && vy >= ctx.wallPostBoxY && vy < ctx.wallPostBoxY + ctx.wallPostBoxH) {
                    this.setFocused(ctx.wallPostBox);
                    ctx.wallPostBox.mouseClicked(vEvent, isDoubleClick);
                    return true;
                }
                if (ctx.wallEditPostBox != null && ctx.wallEditPostBox.visible
                        && vx >= ctx.wallEditPostBoxX && vx < ctx.wallEditPostBoxX + ctx.wallEditPostBoxW
                        && vy >= ctx.wallEditPostBoxY && vy < ctx.wallEditPostBoxY + ctx.wallEditPostBoxH) {
                    this.setFocused(ctx.wallEditPostBox);
                    ctx.wallEditPostBox.mouseClicked(vEvent, isDoubleClick);
                    return true;
                }
                if (ctx.wallCommentBox != null && ctx.wallCommentBox.visible
                        && vx >= ctx.wallCommentBoxX && vx < ctx.wallCommentBoxX + ctx.wallCommentBoxW
                        && vy >= ctx.wallCommentBoxY && vy < ctx.wallCommentBoxY + ctx.wallCommentBoxH) {
                    this.setFocused(ctx.wallCommentBox);
                    ctx.wallCommentBox.mouseClicked(vEvent, isDoubleClick);
                    return true;
                }
            }
            if (ctx.activeSection == Section.SOCIAL && ctx.socialMode == HubContext.SocialMode.CHAT
                    && ctx.chatInputBox != null && ctx.chatInputBox.visible
                    && vx >= ctx.chatBoxX && vx < ctx.chatBoxX + ctx.chatBoxW
                    && vy >= ctx.chatBoxY && vy < ctx.chatBoxY + ctx.chatBoxH) {
                this.setFocused(ctx.chatInputBox);
                ctx.chatInputBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.SCREENSHOTS && ctx.shotCaptionBox != null && ctx.shotCaptionBox.visible
                    && vx >= ctx.captionBoxX && vx < ctx.captionBoxX + ctx.captionBoxW
                    && vy >= ctx.captionBoxY && vy < ctx.captionBoxY + ctx.captionBoxH) {
                this.setFocused(ctx.shotCaptionBox);
                ctx.shotCaptionBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.MODPACK && ctx.modFilterBox != null
                    && vx >= ctx.modBoxX && vx < ctx.modBoxX + ctx.modBoxW
                    && vy >= ctx.modBoxY && vy < ctx.modBoxY + ctx.modBoxH) {
                this.setFocused(ctx.modFilterBox);
                ctx.modFilterBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
            if (ctx.activeSection == Section.WARDROBE && ctx.wardrobeSearchBox != null && ctx.wardrobeSearchBox.visible
                    && vx >= ctx.wardrobeSearchBoxX && vx < ctx.wardrobeSearchBoxX + ctx.wardrobeSearchBoxW
                    && vy >= ctx.wardrobeSearchBoxY && vy < ctx.wardrobeSearchBoxY + ctx.wardrobeSearchBoxH) {
                this.setFocused(ctx.wardrobeSearchBox);
                ctx.wardrobeSearchBox.mouseClicked(vEvent, isDoubleClick);
                return true;
            }
        }

        // 6. Native scaled widgets (EditBoxes, Send button)
        if (super.mouseClicked(vEvent, isDoubleClick)) {
            return true;
        }

        // 7. Dynamic Rift hit regions
        if (isLeft) {
            for (int i = ctx.dynamicHitRects.size() - 1; i >= 0; i--) {
                HubContext.HitRect hit = ctx.dynamicHitRects.get(i);
                if (hit.contains(vx, vy)) {
                    this.setFocused(null);
                    hit.action().run();
                    return true;
                }
            }
            // Start 3D Wardrobe stage orbit or Shift+LMB pan (double-click smoothly resets camera)
            if (ctx.activeSection == Section.WARDROBE
                    && !ctx.hasOpenOverlay()
                    && vx >= ctx.wardrobeStageX && vx < ctx.wardrobeStageX + ctx.wardrobeStageW
                    && vy >= ctx.wardrobeStageY && vy < ctx.wardrobeStageY + ctx.wardrobeStageH) {
                if (isDoubleClick) {
                    WardrobePanel.resetWardrobeCamera(ctx);
                    return true;
                }
                this.wardrobeStageDragging = true;
                this.wardrobeStagePanning = event.hasShiftDown();
                ctx.wardrobeStageInteracting = true;
                this.wardrobeDragLastX = vx;
                this.wardrobeDragLastY = vy;
                return true;
            }
            if (vx < ctx.winX || vx >= ctx.winX + ctx.winW || vy < ctx.winY || vy >= ctx.winY + ctx.winH) {
                onClose();
                return true;
            }
            this.setFocused(null);
        } else if ((event.button() == InputConstants.MOUSE_BUTTON_RIGHT || event.button() == InputConstants.MOUSE_BUTTON_MIDDLE)
                && ctx.activeSection == Section.WARDROBE
                && !ctx.hasOpenOverlay()
                && vx >= ctx.wardrobeStageX && vx < ctx.wardrobeStageX + ctx.wardrobeStageW
                && vy >= ctx.wardrobeStageY && vy < ctx.wardrobeStageY + ctx.wardrobeStageH) {
            // Right-drag or middle-drag pans the 3D preview just like the launcher
            this.wardrobeStageDragging = true;
            this.wardrobeStagePanning = true;
            ctx.wardrobeStageInteracting = true;
            this.wardrobeDragLastX = vx;
            this.wardrobeDragLastY = vy;
            return true;
        }
        return false;
    }

    @Override
    public boolean mouseDragged(MouseButtonEvent event, double dragX, double dragY) {
        if (ctx.zoomSliderDragging) {
            double ratio = Math.clamp(
                    ctx.zoomDragStartRatio + (event.x() - ctx.zoomDragStartRawX) / Math.max(1.0, ctx.zoomDragRawTrackW),
                    0.0, 1.0);
            int span = Math.max(1, ctx.maxPhysicalScale - ctx.minPhysicalScale);
            int targetScale = ctx.minPhysicalScale + (int) Math.round(ratio * span);
            setPhysicalScale(targetScale);
            return true;
        }
        if (ctx.draggingScrollbarId != null) {
            double vy = event.y() / ctx.uiScaleFactor;
            for (HubContext.ScrollBarTrack track : ctx.scrollTracks) {
                if (ctx.draggingScrollbarId.equals(track.id())) {
                    int usable = Math.max(1, track.height() - track.thumbHeight());
                    double dy = vy - ctx.dragStartY;
                    int next = Math.clamp((int) Math.round(ctx.dragStartScroll + (dy / usable) * track.maxScroll()), 0, track.maxScroll());
                    track.setter().accept(next);
                    return true;
                }
            }
        }
        if (wardrobeStageDragging) {
            double vx = event.x() / ctx.uiScaleFactor;
            double vy = event.y() / ctx.uiScaleFactor;
            double dx = vx - wardrobeDragLastX;
            double dy = vy - wardrobeDragLastY;
            wardrobeDragLastX = vx;
            wardrobeDragLastY = vy;
            if (wardrobeStagePanning) {
                float stageW = Math.max(1.0F, ctx.wardrobeStageW);
                float stageH = Math.max(1.0F, ctx.wardrobeStageH);
                WardrobePanel.panWardrobeBy(ctx, (float) (dx / stageW), (float) (dy / stageH));
            } else {
                ctx.wardrobeTargetYaw += (float) (dx * 0.90);
                ctx.wardrobeTargetPitch = Math.clamp(ctx.wardrobeTargetPitch + (float) (dy * 0.55), -42.0F, 42.0F);
            }
            return true;
        }
        return super.mouseDragged(toVirtualEvent(event), dragX / ctx.uiScaleFactor, dragY / ctx.uiScaleFactor);
    }

    @Override
    public boolean mouseReleased(MouseButtonEvent event) {
        if (ctx.zoomSliderDragging) {
            ctx.zoomSliderDragging = false;
            ctx.flashZoomHud();
            return true;
        }
        if (ctx.draggingScrollbarId != null) {
            ctx.draggingScrollbarId = null;
            return true;
        }
        if (wardrobeStageDragging) {
            wardrobeStageDragging = false;
            wardrobeStagePanning = false;
            ctx.wardrobeStageInteracting = false;
            return true;
        }
        return super.mouseReleased(toVirtualEvent(event));
    }

    @Override
    public boolean mouseScrolled(double rawMouseX, double rawMouseY, double scrollX, double scrollY) {
        double vx = rawMouseX / ctx.uiScaleFactor;
        double vy = rawMouseY / ctx.uiScaleFactor;
        int delta = (int) (-scrollY * 18);

        if (ctx.confirmDialog != null || ctx.chatLightboxImageUrl != null || ctx.profileEditorOpen) {
            return true;
        }

        ctx.chatMessageHover = null;
        if (ctx.chatMessageMenu != null) ctx.closePopovers();

        // Scroll inside open popovers first
        if (ctx.titlebarSearchOpen
                && vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW
                && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
            ctx.titlebarSearchScroll = Math.max(0, ctx.titlebarSearchScroll + delta);
            return true;
        }
        if (ctx.notificationsPopoverOpen
                && vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW
                && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
            ctx.notificationsScroll = Math.max(0, ctx.notificationsScroll + delta);
            return true;
        }
        if (ctx.shareFriendPickerOpen
                && vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW
                && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
            ctx.sharePickerScroll = Math.max(0, ctx.sharePickerScroll + delta);
            return true;
        }
        if (ctx.attachPopoverOpen
                && vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW
                && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
            ctx.attachScroll = Math.max(0, ctx.attachScroll + delta);
            return true;
        }
        if (ctx.wallAttachPopoverOpen
                && vx >= ctx.popoverX && vx < ctx.popoverX + ctx.popoverW
                && vy >= ctx.popoverY && vy < ctx.popoverY + ctx.popoverH) {
            ctx.wallAttachScroll = Math.max(0, ctx.wallAttachScroll + delta);
            return true;
        }

        if (ctx.activeSection == Section.SOCIAL) {
            if (vx >= ctx.sidebarX && vx < ctx.sidebarX + ctx.sidebarW) {
                ctx.friendsScroll = Math.max(0, ctx.friendsScroll + delta);
                return true;
            }
            if (vx >= ctx.mainX && vx < ctx.mainX + ctx.mainW) {
                if (ctx.socialMode == HubContext.SocialMode.CHAT) {
                    if (ctx.chatAttachmentsOpen) {
                        ctx.chatAttachmentsScroll = Math.max(0, ctx.chatAttachmentsScroll + delta);
                    } else {
                        ctx.chatScroll = Math.clamp(ctx.chatScroll + delta, 0, ctx.chatMaxScroll);
                        ctx.chatPinnedToBottom = (ctx.chatMaxScroll - ctx.chatScroll) <= 6;
                    }
                } else if (ctx.socialMode == HubContext.SocialMode.FRIENDS || ctx.socialMode == HubContext.SocialMode.DISCOVER) {
                    ctx.discoverScroll = Math.max(0, ctx.discoverScroll + delta);
                } else {
                    ctx.profileScroll = Math.clamp(ctx.profileScroll + delta, 0, ctx.profileMaxScroll);
                }
                return true;
            }
        } else if (ctx.activeSection == Section.WARDROBE) {
            if (vx >= ctx.wardrobeCatalogX && vx < ctx.wardrobeCatalogX + ctx.wardrobeCatalogW) {
                if (ctx.wardrobeStudioOpen) {
                    ctx.wardrobeStudioScroll = Math.max(0, ctx.wardrobeStudioScroll + delta);
                } else {
                    ctx.wardrobeScroll = Math.max(0, ctx.wardrobeScroll + delta);
                }
                return true;
            }
            if (vx >= ctx.wardrobeStageX && vx < ctx.wardrobeStageX + ctx.wardrobeStageW
                    && vy >= ctx.wardrobeStageY && vy < ctx.wardrobeStageY + ctx.wardrobeStageH) {
                WardrobePanel.zoomWardrobeBy(ctx, (float) Math.exp(scrollY * 0.14));
                return true;
            }
        } else if (ctx.activeSection == Section.MODPACK && vx >= ctx.mainX && vx < ctx.mainX + ctx.mainW) {
            ctx.modListScroll = Math.max(0, ctx.modListScroll + delta);
            return true;
        } else if (ctx.activeSection == Section.SCREENSHOTS && vx >= ctx.mainX && vx < ctx.mainX + ctx.mainW) {
            ctx.shotsScroll = Math.max(0, ctx.shotsScroll + delta);
            return true;
        } else if (ctx.activeSection == Section.SETTINGS && vx >= ctx.settingsMainX && vx < ctx.settingsMainX + ctx.settingsMainW) {
            ctx.settingsScroll = Math.max(0, ctx.settingsScroll + delta);
            return true;
        }
        return super.mouseScrolled(vx, vy, scrollX, scrollY);
    }

    @Override
    public boolean keyPressed(KeyEvent event) {
        int key = event.key();

        // Titlebar shortcuts: Cmd/Ctrl+K quick search, Cmd+[/] or Alt+Left/Right history, Zoom & Cmd/Ctrl+F
        if (event.hasAltDown() && !event.hasControlDown() && !event.hasControlDownWithQuirk()) {
            if (key == InputConstants.KEY_LEFT && ctx.goHistory(-1)) {
                ctx.playClick();
                return true;
            }
            if (key == InputConstants.KEY_RIGHT && ctx.goHistory(1)) {
                ctx.playClick();
                return true;
            }
        }
        if ((event.hasControlDownWithQuirk() || event.hasControlDown()) && !event.hasAltDown()) {
            if (key == InputConstants.KEY_K) {
                if (ctx.titlebarSearchOpen) {
                    HubTitlebar.closeSearch(ctx);
                } else {
                    HubTitlebar.openSearch(ctx);
                }
                return true;
            }
            if (key == InputConstants.KEY_LBRACKET && ctx.goHistory(-1)) {
                ctx.playClick();
                return true;
            }
            if (key == InputConstants.KEY_RBRACKET && ctx.goHistory(1)) {
                ctx.playClick();
                return true;
            }
            if (key == InputConstants.KEY_F
                    && ctx.activeSection == Section.SOCIAL
                    && ctx.socialMode == HubContext.SocialMode.CHAT
                    && ctx.selectedPeerId != null) {
                ctx.chatAttachmentsOpen = false;
                ctx.chatSearchOpen = true;
                syncChatSearchWidget();
                return true;
            }
            if (key == InputConstants.KEY_EQUALS || key == InputConstants.KEY_ADD) {
                stepScale(1);
                return true;
            }
            if (key == InputConstants.KEY_MINUS || key == 86) {
                stepScale(-1);
                return true;
            }
            if (!event.hasShiftDown() && (key == InputConstants.KEY_0 || key == InputConstants.KEY_NUMPAD0)) {
                resetScale();
                return true;
            }
        }

        // Confirm dialog keyboard support (Esc / Enter)
        if (ctx.confirmDialog != null) {
            // Titlebar Quick Search keyboard navigation
        if (ctx.titlebarSearchOpen) {
            if (event.isEscape()) {
                HubTitlebar.closeSearch(ctx);
                return true;
            }
            if (key == InputConstants.KEY_UP) {
                HubTitlebar.moveSearchSelection(ctx, -1);
                return true;
            }
            if (key == InputConstants.KEY_DOWN) {
                HubTitlebar.moveSearchSelection(ctx, 1);
                return true;
            }
            if (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER) {
                ctx.playClick();
                HubTitlebar.executeSelectedSearch(ctx);
                return true;
            }
            return super.keyPressed(event);
        }

        if (event.isEscape()) {
                ctx.confirmDialog = null;
                return true;
            }
            if (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER) {
                Runnable action = ctx.confirmDialog.onConfirm();
                ctx.confirmDialog = null;
                if (action != null) action.run();
                return true;
            }
            return true;
        }

        // Profile Editor modal shortcuts (Esc / Enter)
        if (ctx.profileEditorOpen) {
            // Titlebar Quick Search keyboard navigation
        if (ctx.titlebarSearchOpen) {
            if (event.isEscape()) {
                HubTitlebar.closeSearch(ctx);
                return true;
            }
            if (key == InputConstants.KEY_UP) {
                HubTitlebar.moveSearchSelection(ctx, -1);
                return true;
            }
            if (key == InputConstants.KEY_DOWN) {
                HubTitlebar.moveSearchSelection(ctx, 1);
                return true;
            }
            if (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER) {
                ctx.playClick();
                HubTitlebar.executeSelectedSearch(ctx);
                return true;
            }
            return super.keyPressed(event);
        }

        if (event.isEscape()) {
                ctx.profileEditorOpen = false;
                syncProfileEditorWidget();
                return true;
            }
            if (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER) {
                ctx.profileEditorOpen = false;
                syncProfileEditorWidget();
                if (ctx.requireConnected()) {
                    ctx.ipc.updateMyProfile(ctx.editBioDraft.trim(), ctx.editBannerPreset, ctx.editPresenceDraft);
                    ctx.showNotice(Component.translatable("riftcompanion.profile.saved_notice").getString());
                }
                return true;
            }
            return super.keyPressed(event);
        }

        // Titlebar Quick Search keyboard navigation
        if (ctx.titlebarSearchOpen) {
            if (event.isEscape()) {
                HubTitlebar.closeSearch(ctx);
                return true;
            }
            if (key == InputConstants.KEY_UP) {
                HubTitlebar.moveSearchSelection(ctx, -1);
                return true;
            }
            if (key == InputConstants.KEY_DOWN) {
                HubTitlebar.moveSearchSelection(ctx, 1);
                return true;
            }
            if (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER) {
                ctx.playClick();
                HubTitlebar.executeSelectedSearch(ctx);
                return true;
            }
            return super.keyPressed(event);
        }

        if (event.isEscape()) {
            if (ctx.chatLightboxImageUrl != null) {
                ctx.chatLightboxImageUrl = null;
                return true;
            }
            if (ctx.hasOpenPopover()) {
                ctx.closePopovers();
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL && ctx.socialMode == HubContext.SocialMode.CHAT) {
                if (ctx.chatSearchOpen) {
                    ctx.chatSearchOpen = false;
                    ctx.chatSearchQuery = "";
                    ctx.chatSearchIdx = 0;
                    syncChatSearchWidget();
                    return true;
                }
                if (ctx.editingMessageId != null || ctx.replyToMessageId != null) {
                    ChatView.cancelReplyOrEdit(ctx);
                    return true;
                }
                if (ctx.chatAttachmentsOpen) {
                    ctx.chatAttachmentsOpen = false;
                    return true;
                }
            }
            if (ctx.activeSection == Section.SCREENSHOTS && ctx.selectedScreenshotPath != null) {
                ctx.selectedScreenshotPath = null;
                updateCaptionWidgetVisibility();
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL && ctx.sidebarSearchOpen) {
                ctx.sidebarSearchOpen = false;
                ctx.friendSearchQuery = "";
                ctx.friendsScroll = 0;
                if (ctx.searchBox != null) {
                    ctx.searchBox.setValue("");
                    ctx.searchBox.visible = false;
                    if (this.getFocused() == ctx.searchBox) this.setFocused(null);
                }
                return true;
            }
            if (ctx.activeSection == Section.SOCIAL
                    && (ctx.socialMode == HubContext.SocialMode.MY_PROFILE || ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE)) {
                if (ctx.wallPostComposerOpen) {
                    ctx.wallPostComposerOpen = false;
                    if (ctx.wallPostBox != null) {
                        ctx.wallPostBox.visible = false;
                        if (this.getFocused() == ctx.wallPostBox) this.setFocused(null);
                    }
                    return true;
                }
                if (ctx.editingPostId != null) {
                    ctx.editingPostId = null;
                    ctx.editPostDraft = "";
                    syncWallEditWidget();
                    return true;
                }
                if (ctx.activeCommentReplyAuthor != null) {
                    ctx.activeCommentParentId = null;
                    ctx.activeCommentReplyToId = null;
                    ctx.activeCommentReplyAuthor = null;
                    return true;
                }
                if (ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE) {
                    ctx.socialMode = HubContext.SocialMode.CHAT;
                    rebuildCurrentSection();
                    return true;
                }
            }
        }

        boolean editingText = (ctx.titlebarSearchBox != null && ctx.titlebarSearchBox.isFocused())
                || (ctx.searchBox != null && ctx.searchBox.isFocused())
                || (ctx.discoverBox != null && ctx.discoverBox.isFocused())
                || (ctx.chatInputBox != null && ctx.chatInputBox.isFocused())
                || (ctx.chatSearchBox != null && ctx.chatSearchBox.isFocused())
                || (ctx.wallPostBox != null && ctx.wallPostBox.isFocused())
                || (ctx.wallEditPostBox != null && ctx.wallEditPostBox.isFocused())
                || (ctx.wallCommentBox != null && ctx.wallCommentBox.isFocused())
                || (ctx.profileBioBox != null && ctx.profileBioBox.isFocused())
                || (ctx.modFilterBox != null && ctx.modFilterBox.isFocused())
                || (ctx.shotCaptionBox != null && ctx.shotCaptionBox.isFocused())
                || (ctx.pickerSearchBox != null && ctx.pickerSearchBox.isFocused());

        // Left / Right navigation inside Screenshot Lightbox
        if (!editingText && ctx.activeSection == Section.SCREENSHOTS && ctx.selectedScreenshotPath != null && !ctx.hasOpenOverlay()) {
            if (key == InputConstants.KEY_LEFT) {
                ctx.playClick();
                ScreenshotsPanel.stepLightbox(ctx, -1);
                return true;
            }
            if (key == InputConstants.KEY_RIGHT) {
                ctx.playClick();
                ScreenshotsPanel.stepLightbox(ctx, 1);
                return true;
            }
        }

        // Chat search Enter cycles matches
        if (ctx.chatSearchBox != null && ctx.chatSearchBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)
                && ctx.selectedPeerId != null) {
            List<String> matches = ChatView.findSearchMatches(ctx.state.getMessagesForPeer(ctx.selectedPeerId), ctx.chatSearchQuery);
            if (!matches.isEmpty()) {
                ctx.chatSearchIdx = event.hasShiftDown()
                        ? (ctx.chatSearchIdx - 1 + matches.size()) % matches.size()
                        : (ctx.chatSearchIdx + 1) % matches.size();
                ChatView.jumpAndHighlight(ctx, matches.get(ctx.chatSearchIdx));
            }
            return true;
        }

        // Wall composer / Post edit / Comment box Enter submits
        if (ctx.wallPostBox != null && ctx.wallPostBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)) {
            String owner = ctx.socialMode == HubContext.SocialMode.MY_PROFILE ? "me" : ctx.selectedPeerId;
            if (owner != null) ProfileView.submitWallPost(ctx, owner);
            return true;
        }
        if (ctx.wallEditPostBox != null && ctx.wallEditPostBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)) {
            ProfileView.submitEditWallPost(ctx);
            return true;
        }
        if (ctx.wallCommentBox != null && ctx.wallCommentBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)) {
            ProfileView.submitWallComment(ctx);
            return true;
        }

        // Telegram shortcut: Up arrow in empty chat input edits last own message
        if (ctx.activeSection == Section.SOCIAL
                && ctx.socialMode == HubContext.SocialMode.CHAT
                && ctx.chatInputBox != null
                && ctx.chatInputBox.isFocused()
                && ctx.editingMessageId == null
                && ctx.chatInputBox.getValue().isEmpty()
                && key == InputConstants.KEY_UP
                && ctx.selectedPeerId != null) {
            List<CompanionState.ChatMessage> peerMsgs = ctx.state.getMessagesForPeer(ctx.selectedPeerId);
            for (int i = peerMsgs.size() - 1; i >= 0; i--) {
                CompanionState.ChatMessage m = peerMsgs.get(i);
                if (m.isMine() && m.text() != null && !m.text().isBlank() && !m.id().startsWith("local-")) {
                    ChatView.startEditingMessage(ctx, m);
                    return true;
                }
            }
        }

        if (ctx.activeSection == Section.SOCIAL
                && ctx.socialMode == HubContext.SocialMode.CHAT
                && ctx.chatInputBox != null
                && ctx.chatInputBox.isFocused()
                && (key == InputConstants.KEY_RETURN || key == InputConstants.KEY_NUMPADENTER)) {
            submitChatMessage();
            return true;
        }

        if (!editingText && RiftCompanionClient.isOpenHubKey(event)) {
            this.onClose();
            return true;
        }

        return super.keyPressed(event);
    }
}
