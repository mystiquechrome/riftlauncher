package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Rift Launcher-style top titlebar inside {@link RiftHubScreen}:
 * - Left: Back / Forward navigation history buttons (`TitlebarHistory`)
 * - Center: Animated flowing rainbow pill that morphs smoothly into Quick Search (`TitlebarSearch`),
 *   interactive Zoom slider when scaling, or centered inline notice pill
 * - Right: Notification Bell with status/unread dot & Notification Center popover (`TitlebarNotificationCenter`)
 */
final class HubTitlebar {
    private HubTitlebar() {}

    record SearchResult(
            String id,
            String group,
            String title,
            String hint,
            RiftIcons.Icon icon,
            CompanionState.FriendInfo friend,
            Runnable run,
            Runnable quickPlay
    ) {}

    private static int maxBarWidth(HubContext ctx) {
        return Math.min(276, Math.max(150, ctx.winW - 140));
    }

    private static boolean isNoticeVisible(HubContext ctx, long now) {
        return !ctx.titlebarSearchOpen && ctx.inlineNotice != null && now < ctx.inlineNoticeUntilMs;
    }

    private static boolean isZoomVisible(HubContext ctx, long now) {
        return !ctx.titlebarSearchOpen
                && !isNoticeVisible(ctx, now)
                && (now < ctx.zoomHudUntilMs || ctx.zoomHudHovered || ctx.zoomSliderDragging);
    }

    static void openSearch(HubContext ctx) {
        ctx.closePopovers();
        ctx.confirmDialog = null;
        ctx.chatLightboxImageUrl = null;
        if (ctx.profileEditorOpen) {
            ctx.profileEditorOpen = false;
            ctx.screen.syncProfileEditorWidget();
        }
        ctx.titlebarSearchOpen = true;
        ctx.titlebarSearchQuery = "";
        ctx.titlebarSearchSelectedIdx = 0;
        ctx.titlebarSearchScroll = 0;
        if (ctx.titlebarSearchBox != null) {
            ctx.titlebarSearchBox.setValue("");
            ctx.titlebarSearchBox.visible = true;
            ctx.screen.setFocused(ctx.titlebarSearchBox);
        }
    }

    static void closeSearch(HubContext ctx) {
        if (!ctx.titlebarSearchOpen) return;
        ctx.titlebarSearchOpen = false;
        ctx.titlebarSearchQuery = "";
        ctx.titlebarSearchSelectedIdx = 0;
        ctx.titlebarSearchScroll = 0;
        if (ctx.titlebarSearchBox != null) {
            ctx.titlebarSearchBox.setValue("");
            ctx.titlebarSearchBox.visible = false;
            if (ctx.screen.getFocused() == ctx.titlebarSearchBox) {
                ctx.screen.setFocused(null);
            }
        }
    }

    static void toggleNotifications(HubContext ctx) {
        boolean next = !ctx.notificationsPopoverOpen;
        ctx.closePopovers();
        ctx.notificationsPopoverOpen = next;
        ctx.notificationsScroll = 0;
    }

    /** Renders the top titlebar strip (history buttons, resting rainbow/zoom/notice, notification bell). */
    static void renderBar(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        boolean modalBlocked = ctx.confirmDialog != null || ctx.chatLightboxImageUrl != null || ctx.profileEditorOpen;
        boolean popoverBlocked = ctx.hasOpenPopover();

        int btnSize = 18;
        int btnY = ctx.winY + (HubContext.TITLEBAR_H - btnSize) / 2;

        // 1. Left: Back & Forward History Buttons
        int leftX = ctx.winX + HubContext.OUTER_PAD + 1;
        boolean canBack = ctx.findNextHistoryIndex(-1) >= 0;
        boolean canFwd = ctx.findNextHistoryIndex(1) >= 0;

        drawHistoryButton(ctx, g, leftX, btnY, btnSize, RiftIcons.Icon.CHEVRON_LEFT, canBack,
                !modalBlocked && !popoverBlocked, mx, my,
                Component.translatable("riftcompanion.titlebar.back"),
                () -> ctx.goHistory(-1));

        drawHistoryButton(ctx, g, leftX + btnSize + 2, btnY, btnSize, RiftIcons.Icon.CHEVRON_RIGHT, canFwd,
                !modalBlocked && !popoverBlocked, mx, my,
                Component.translatable("riftcompanion.titlebar.forward"),
                () -> ctx.goHistory(1));

        // 2. Right: Notification Bell Button
        int bellX = ctx.winX + ctx.winW - HubContext.OUTER_PAD - btnSize - 1;
        ctx.bellBtnX = bellX;
        ctx.bellBtnY = btnY;
        ctx.bellBtnW = btnSize;
        ctx.bellBtnH = btnSize;

        boolean bellExpanded = ctx.notificationsPopoverOpen;
        boolean bellHov = !modalBlocked && (!popoverBlocked || bellExpanded)
                && ctx.isInRect(mx, my, bellX, btnY, btnSize, btnSize);
        if (bellExpanded || bellHov) {
            RiftUiTextures.drawRoundedRect(g, bellX, btnY, btnSize, btnSize, 1, t.borderSubtle());
        }
        RiftIcons.drawCentered(g, RiftIcons.Icon.BELL, bellX, btnY, btnSize, btnSize,
                (bellExpanded || bellHov) ? t.textPrimary() : t.textSecondary());

        int unreadTotal = computeTotalUnreadCount(ctx);
        CompanionState.ConnectionStatus conn = ctx.state.getConnectionStatus();
        boolean offline = conn == CompanionState.ConnectionStatus.DISCONNECTED
                || conn == CompanionState.ConnectionStatus.STANDALONE;
        boolean connecting = conn == CompanionState.ConnectionStatus.CONNECTING;
        if (unreadTotal > 0 || offline || connecting) {
            int dotColor = offline ? t.toneDangerIcon() : (connecting ? t.toneWarnIcon() : t.toneInfo());
            if (connecting && ((System.currentTimeMillis() / 450L) % 2L == 1L)) {
                dotColor = RiftUiTextures.withAlpha(dotColor, 0x66);
            }
            int dx = bellX + btnSize - 5;
            int dy = btnY + 2;
            RiftUiTextures.drawDot(g, dx - 1, dy - 1, 6, (bellExpanded || bellHov) ? t.bgSelected() : t.bgCanvas());
            RiftUiTextures.drawDot(g, dx, dy, 4, dotColor);
        }
        if (bellHov) {
            String tip = offline
                    ? Component.translatable("riftcompanion.status.disconnected").getString()
                    : (connecting
                            ? Component.translatable("riftcompanion.status.connecting").getString()
                            : Component.translatable("riftcompanion.notifications.title").getString()
                                    + (unreadTotal > 0 ? " (" + unreadTotal + ")" : ""));
            ctx.pendingTooltip = Component.literal(tip);
        }
        if (!modalBlocked && !popoverBlocked) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(bellX, btnY, btnSize, btnSize, () -> {
                ctx.playClick();
                toggleNotifications(ctx);
            }));
        }

        // 3. Center slot: Notice OR Zoom slider OR Rainbow-to-Search bar (when Search isn't open as overlay)
        if (!ctx.titlebarSearchOpen) {
            renderCenterIdleOrZoomOrNotice(ctx, g, mx, my, modalBlocked, popoverBlocked);
        }
    }

    private static void drawHistoryButton(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int size,
            RiftIcons.Icon icon,
            boolean enabled,
            boolean interactive,
            int mx,
            int my,
            Component tooltip,
            Runnable action
    ) {
        RiftTheme t = ctx.theme();
        boolean hov = enabled && interactive && ctx.isInRect(mx, my, x, y, size, size);
        if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, size, size, 1, t.borderSubtle());
        }
        int col = !enabled
                ? RiftUiTextures.withAlpha(t.textSecondary(), 0x5C)
                : (hov ? t.textPrimary() : t.textSecondary());
        RiftIcons.drawCentered(g, icon, x, y, size, size, col);
        if (hov) {
            ctx.pendingTooltip = tooltip;
        }
        if (enabled && interactive) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, size, size, () -> {
                ctx.playClick();
                action.run();
            }));
        }
    }

    private static void renderCenterIdleOrZoomOrNotice(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int mx,
            int my,
            boolean modalBlocked,
            boolean popoverBlocked
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        long now = System.currentTimeMillis();
        int centerX = ctx.winX + ctx.winW / 2;
        int centerY = ctx.winY + HubContext.TITLEBAR_H / 2;
        int maxW = maxBarWidth(ctx);

        // Reset zoom track hit box unless zoom mode renders it
        ctx.zoomTrackW = 0;

        // Priority 1: Transient centered inline notice pill (matches TitlebarNotificationCenter toast)
        if (isNoticeVisible(ctx, now)) {
            ctx.zoomHudHovered = false;
            ctx.titlebarSearchHovered = false;
            String text = font.plainSubstrByWidth(ctx.inlineNotice, maxW - 22);
            int nw = Math.min(maxW, font.width(text) + 22);
            int nh = 18;
            int nx = centerX - nw / 2;
            int ny = ctx.winY + (HubContext.TITLEBAR_H - nh) / 2;
            boolean hov = !modalBlocked && !popoverBlocked && ctx.isInRect(mx, my, nx, ny, nw, nh);
            if (hov) {
                RiftUiTextures.drawRoundedRect(g, nx, ny, nw, nh, 2, t.inkSubtle());
            }
            RiftUiTextures.drawDot(g, nx + 6, ny + (nh - 4) / 2, 4, t.toneInfo());
            RiftUiTextures.drawTextCenteredY(g, font, text, nx + 14, ny, nh, t.textPrimary());
            if (!modalBlocked && !popoverBlocked) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(nx, ny, nw, nh, () -> {
                    ctx.playClick();
                    ctx.inlineNoticeUntilMs = 0L;
                    toggleNotifications(ctx);
                }));
            }
            return;
        }

        // Priority 2: Morphing Rainbow Zoom Slider (matches titlebar-search[data-zoom="true"])
        if (isZoomVisible(ctx, now)) {
            ctx.titlebarSearchHovered = false;
            renderTitlebarZoomSlider(ctx, g, mx, my, centerX, centerY, Math.min(242, maxW), modalBlocked, popoverBlocked);
            return;
        }
        ctx.zoomHudHovered = false;

        // Priority 3: Flowing Rainbow Bar -> Morphing Search Pill on hover
        int restW = Math.round(maxW * 0.88F);
        int hitW = ctx.titlebarSearchHovered ? maxW : restW;
        int hitX = centerX - hitW / 2;
        int hitY = ctx.winY + 2;
        int hitH = HubContext.TITLEBAR_H - 4;
        boolean hovered = !modalBlocked && !popoverBlocked && ctx.isInRect(mx, my, hitX, hitY, hitW, hitH);
        ctx.titlebarSearchHovered = hovered;

        float dt = ctx.titlebarSearchLastFrameMs == 0L
                ? 0.016F
                : Math.min(0.08F, Math.max(0.001F, (now - ctx.titlebarSearchLastFrameMs) / 1000.0F));
        ctx.titlebarSearchLastFrameMs = now;
        float target = hovered ? 1.0F : 0.0F;
        float speed = hovered ? 9.0F : 7.5F;
        if (ctx.titlebarSearchAnim < target) {
            ctx.titlebarSearchAnim = Math.min(target, ctx.titlebarSearchAnim + dt * speed);
        } else if (ctx.titlebarSearchAnim > target) {
            ctx.titlebarSearchAnim = Math.max(target, ctx.titlebarSearchAnim - dt * speed);
        }

        float anim = ctx.titlebarSearchAnim;
        float eased = anim * anim * (3.0F - 2.0F * anim);

        int barW = Math.round(restW + (maxW - restW) * eased);
        int barH = Math.max(4, Math.round(4.0F + 14.0F * eased));
        int barX = centerX - barW / 2;
        int barY = centerY - barH / 2;

        // Fade out rainbow + glow as the bar expands into the search pill
        float rbAlpha = Math.max(0.0F, 1.0F - eased * 1.15F);
        float glowAlpha = Math.max(0.0F, 1.0F - eased * 1.35F);
        if (rbAlpha > 0.02F) {
            RiftUiTextures.drawRainbowBar(g, barX, barY, barW, barH, 1.0F, rbAlpha, glowAlpha);
        }

        // Fade in search surface as it expands
        if (eased > 0.04F) {
            int surfAlpha = Math.clamp(Math.round(255.0F * eased), 0, 255);
            int surfBg = RiftUiTextures.withAlpha(t.bgTitlebarSearch(), surfAlpha);
            int borderAlpha = Math.clamp(Math.round(((t.borderSubtle() >>> 24) & 0xFF) * eased), 0, 255);
            int surfBorder = borderAlpha > 0 ? RiftUiTextures.withAlpha(t.borderSubtle(), borderAlpha) : 0;
            RiftUiTextures.drawRoundedPanel(g, barX, barY, barW, barH, 2, surfBg, surfBorder);
        }

        // Reveal placeholder + shortcut keycap once pill is tall enough
        if (eased > 0.55F) {
            float txtA = Math.clamp((eased - 0.55F) / 0.45F, 0.0F, 1.0F);
            int a = Math.clamp(Math.round(255.0F * txtA), 0, 255);
            RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, barX + 3, barY, 15, barH,
                    RiftUiTextures.withAlpha(t.textMuted(), a));
            String kbd = ctx.isMacOs() ? "⌘ K" : "Ctrl K";
            int kbdW = font.width(kbd) + 8;
            int kbdH = 12;
            int kbdX = barX + barW - kbdW - 4;
            int kbdY = barY + (barH - kbdH) / 2;
            RiftUiTextures.drawRoundedRect(g, kbdX, kbdY, kbdW, kbdH, 1,
                    RiftUiTextures.withAlpha(t.borderSubtle(), Math.round(((t.borderSubtle() >>> 24) & 0xFF) * txtA)));
            RiftUiTextures.drawTextCentered(g, font, kbd, kbdX, kbdY, kbdW, kbdH,
                    RiftUiTextures.withAlpha(t.textSecondary(), a));

            String ph = Component.translatable("riftcompanion.titlebar.search_placeholder").getString();
            int maxPhW = Math.max(20, kbdX - (barX + 20) - 4);
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(ph, maxPhW),
                    barX + 20, barY, barH, RiftUiTextures.withAlpha(t.textMuted(), a));
        }

        if (!modalBlocked && !popoverBlocked) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(hitX, hitY, hitW, hitH, () -> {
                ctx.playClick();
                openSearch(ctx);
            }));
        }
    }

    private static void renderTitlebarZoomSlider(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int mx,
            int my,
            int centerX,
            int centerY,
            int totalW,
            boolean modalBlocked,
            boolean popoverBlocked
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int btnSize = 16;
        String label = ctx.screen.formatScaleLabel();
        int readoutW = Math.max(22, font.width(label) + 8);
        int gap = 4;
        int trackW = Math.max(54, totalW - btnSize - gap - gap - readoutW - 2 - btnSize);
        int actualW = btnSize + gap + trackW + gap + readoutW + 2 + btnSize;
        int leftX = centerX - actualW / 2;
        int btnY = centerY - btnSize / 2;

        ctx.zoomHudHovered = !modalBlocked && !popoverBlocked
                && ctx.isInRect(mx, my, leftX - 4, ctx.winY + 1, actualW + 8, HubContext.TITLEBAR_H - 2);

        // Left [-] button
        boolean canOut = ctx.currentPhysicalScale > ctx.minPhysicalScale;
        boolean mHov = canOut && !modalBlocked && !popoverBlocked && ctx.isInRect(mx, my, leftX, btnY, btnSize, btnSize);
        if (mHov) RiftUiTextures.drawRoundedRect(g, leftX, btnY, btnSize, btnSize, 1, t.borderSubtle());
        RiftIcons.drawCentered(g, RiftIcons.Icon.MINUS, leftX, btnY, btnSize, btnSize,
                !canOut ? t.textSubtle() : (mHov ? t.textPrimary() : t.textMuted()));
        if (canOut && !modalBlocked && !popoverBlocked) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(leftX, btnY, btnSize, btnSize, () -> {
                ctx.playClick();
                ctx.screen.stepScale(-1);
            }));
        }

        // Center rainbow track + ticks + draggable knob
        int trackX = leftX + btnSize + gap;
        int trackH = 5;
        int trackY = centerY - trackH / 2;
        ctx.zoomTrackX = trackX;
        ctx.zoomTrackY = ctx.winY + 3;
        ctx.zoomTrackW = trackW;
        ctx.zoomTrackH = HubContext.TITLEBAR_H - 6;

        int span = Math.max(1, ctx.maxPhysicalScale - ctx.minPhysicalScale);
        float ratio = ctx.maxPhysicalScale <= ctx.minPhysicalScale
                ? 1.0F
                : (float) (ctx.currentPhysicalScale - ctx.minPhysicalScale) / (float) span;

        RiftUiTextures.drawRoundedRect(g, trackX, trackY, trackW, trackH, 1, t.borderStrong());
        if (ratio > 0.0F) {
            RiftUiTextures.drawRainbowBar(g, trackX, trackY, trackW, trackH, ratio, 1.0F, 0.85F);
        }

        // Integer stop ticks
        for (int s = ctx.minPhysicalScale + 1; s < ctx.maxPhysicalScale; s++) {
            float sr = (float) (s - ctx.minPhysicalScale) / (float) span;
            int tx = trackX + Math.round(sr * trackW);
            boolean isDef = s == ctx.defaultPhysicalScale;
            int th = isDef ? 9 : 2;
            int ty = centerY - th / 2;
            RiftUiTextures.drawRect(g, tx, ty, 1, th,
                    RiftUiTextures.withAlpha(t.textMuted(), isDef ? 0xB0 : 0x78));
        }

        // Knob
        int knobSize = ctx.zoomSliderDragging ? 9 : 7;
        int knobCx = trackX + Math.round(ratio * trackW);
        int kx = knobCx - knobSize / 2;
        int ky = centerY - knobSize / 2;
        RiftUiTextures.drawRoundedPanel(g, kx - 1, ky - 1, knobSize + 2, knobSize + 2, 2, t.bgCanvas(), t.borderStrong());
        RiftUiTextures.drawRoundedRect(g, kx, ky, knobSize, knobSize, 1, t.textPrimary());

        // Right [2x] reset readout
        int rX = trackX + trackW + gap;
        boolean isDefault = ctx.currentPhysicalScale == ctx.defaultPhysicalScale;
        boolean rHov = !isDefault && !modalBlocked && !popoverBlocked && ctx.isInRect(mx, my, rX, btnY, readoutW, btnSize);
        if (rHov) RiftUiTextures.drawRoundedRect(g, rX, btnY, readoutW, btnSize, 1, t.borderSubtle());
        RiftUiTextures.drawTextCentered(g, font, label, rX, btnY, readoutW, btnSize,
                isDefault ? t.textSecondary() : t.textPrimary());
        if (!isDefault && !modalBlocked && !popoverBlocked) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(rX, btnY, readoutW, btnSize, () -> {
                ctx.playClick();
                ctx.screen.resetScale();
            }));
        }

        // Right [+] button
        int pX = rX + readoutW + 2;
        boolean canIn = ctx.currentPhysicalScale < ctx.maxPhysicalScale;
        boolean pHov = canIn && !modalBlocked && !popoverBlocked && ctx.isInRect(mx, my, pX, btnY, btnSize, btnSize);
        if (pHov) RiftUiTextures.drawRoundedRect(g, pX, btnY, btnSize, btnSize, 1, t.borderSubtle());
        RiftIcons.drawCentered(g, RiftIcons.Icon.PLUS, pX, btnY, btnSize, btnSize,
                !canIn ? t.textSubtle() : (pHov ? t.textPrimary() : t.textMuted()));
        if (canIn && !modalBlocked && !popoverBlocked) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(pX, btnY, btnSize, btnSize, () -> {
                ctx.playClick();
                ctx.screen.stepScale(1);
            }));
        }
    }

    /** Renders Quick Search overlay (workspace dim + expanded search input + results popover) or Notifications Center popover. */
    static void renderPopovers(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        if (ctx.titlebarSearchOpen) {
            renderQuickSearchOverlay(ctx, g, mx, my);
        } else if (ctx.notificationsPopoverOpen) {
            renderNotificationsPopover(ctx, g, mx, my);
        }
    }

    // ==================== QUICK SEARCH COMMAND PALETTE ====================

    static List<SearchResult> buildSearchResults(HubContext ctx) {
        String q = ctx.titlebarSearchQuery == null ? "" : ctx.titlebarSearchQuery.trim().toLowerCase(Locale.ROOT);
        List<SearchResult> out = new ArrayList<>();

        String grpPlayers = Component.translatable("riftcompanion.titlebar.group_players").getString().toUpperCase(Locale.ROOT);
        String grpSections = Component.translatable("riftcompanion.titlebar.group_sections").getString().toUpperCase(Locale.ROOT);
        String grpModpack = Component.translatable("riftcompanion.titlebar.group_modpack").getString().toUpperCase(Locale.ROOT);
        String grpWardrobe = Component.translatable("riftcompanion.titlebar.group_wardrobe").getString().toUpperCase(Locale.ROOT);
        String grpSettings = Component.translatable("riftcompanion.titlebar.group_settings").getString().toUpperCase(Locale.ROOT);

        // 1. Friends (online / recent first)
        List<CompanionState.FriendInfo> friends = ctx.state.getSortedFriends("");
        int addedFriends = 0;
        for (CompanionState.FriendInfo f : friends) {
            String hay = (f.username() + " " + (f.playingLabel() != null ? f.playingLabel() : "")).toLowerCase(Locale.ROOT);
            if (!q.isEmpty() && !hay.contains(q)) continue;
            if (q.isEmpty() && addedFriends >= 5) break;
            String hint = f.hasJoinableServer()
                    ? f.serverAddress()
                    : Component.translatable(RiftUiTextures.presenceKey(f.presence())).getString();
            Runnable quickPlay = f.hasJoinableServer()
                    ? () -> ctx.joinServerAddress(f.serverAddress(), f.username())
                    : null;
            out.add(new SearchResult(
                    "friend:" + f.id(),
                    grpPlayers,
                    f.username(),
                    hint,
                    RiftIcons.Icon.PLAYERS,
                    f,
                    () -> {
                        ctx.activeSection = RiftHubScreen.Section.SOCIAL;
                        ctx.screen.selectFriend(f.id(), HubContext.SocialMode.CHAT);
                    },
                    quickPlay
            ));
            addedFriends++;
            if (addedFriends >= 10) break;
        }

        // 2. Navigation / Sections
        addSectionResult(out, q, grpSections, "sec:chats",
                Component.translatable("riftcompanion.nav.chats").getString(),
                RiftIcons.Icon.PLAYERS, () -> ctx.screen.switchSection(RiftHubScreen.Section.SOCIAL));
        addSectionResult(out, q, grpSections, "sec:friends",
                Component.translatable("riftcompanion.friends.title").getString(),
                RiftIcons.Icon.PLAYERS, () -> ctx.screen.openFriendsMode());
        addSectionResult(out, q, grpSections, "sec:discover",
                Component.translatable("riftcompanion.discover.title").getString(),
                RiftIcons.Icon.USER_PLUS, () -> ctx.screen.openDiscoverMode());
        addSectionResult(out, q, grpSections, "sec:my_profile",
                Component.translatable("riftcompanion.profile.my_profile").getString(),
                RiftIcons.Icon.PROFILE, () -> ctx.screen.openMyProfile());
        addSectionResult(out, q, grpSections, "sec:wardrobe",
                Component.translatable("riftcompanion.nav.wardrobe").getString(),
                RiftIcons.Icon.WARDROBE, () -> ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE));
        addSectionResult(out, q, grpSections, "sec:screenshots",
                Component.translatable("riftcompanion.nav.screenshots").getString(),
                RiftIcons.Icon.SCREENSHOTS, () -> ctx.screen.switchSection(RiftHubScreen.Section.SCREENSHOTS));
        addSectionResult(out, q, grpSections, "sec:modpack",
                Component.translatable("riftcompanion.nav.modpack").getString(),
                RiftIcons.Icon.MODPACK, () -> ctx.screen.switchSection(RiftHubScreen.Section.MODPACK));
        addSectionResult(out, q, grpSections, "sec:settings",
                Component.translatable("riftcompanion.nav.settings").getString(),
                RiftIcons.Icon.SETTINGS, () -> ctx.screen.switchSection(RiftHubScreen.Section.SETTINGS));

        // 3. Shared modpacks & installed mods (when query is non-empty)
        if (!q.isEmpty()) {
            int addedPacks = 0;
            for (CompanionState.PackInfo p : ctx.state.getSnapshot().packs()) {
                String hay = (p.name() + " " + p.ownerName() + " " + p.mcVersion() + " " + p.loader()).toLowerCase(Locale.ROOT);
                if (!hay.contains(q)) continue;
                out.add(new SearchResult(
                        "pack:" + p.id(),
                        grpModpack,
                        p.name(),
                        p.ownerName() + " · " + p.mcVersion(),
                        RiftIcons.Icon.MODPACK,
                        null,
                        () -> {
                            ctx.modpackSubTab = HubContext.ModpackSubTab.SHARED_PACKS;
                            ctx.modFilterQuery = p.name();
                            ctx.screen.switchSection(RiftHubScreen.Section.MODPACK);
                        },
                        null
                ));
                if (++addedPacks >= 5) break;
            }

            CompanionState.InstanceInfo inst = ctx.state.getSnapshot().instance();
            if (inst != null) {
                int addedMods = 0;
                for (CompanionState.ModEntry m : inst.mods()) {
                    String hay = (m.name() + " " + m.fileName()).toLowerCase(Locale.ROOT);
                    if (!hay.contains(q)) continue;
                    out.add(new SearchResult(
                            "mod:" + m.fileName(),
                            grpModpack,
                            m.name(),
                            m.version(),
                            RiftIcons.Icon.MODPACK,
                            null,
                            () -> {
                                ctx.modpackSubTab = HubContext.ModpackSubTab.INSTALLED_MODS;
                                ctx.modFilterQuery = m.name();
                                ctx.screen.switchSection(RiftHubScreen.Section.MODPACK);
                            },
                            null
                    ));
                    if (++addedMods >= 6) break;
                }
            }

            // 4. Wardrobe items
            WardrobeStorage ws = RiftCompanionClient.getWardrobe();
            if (ws != null) {
                int addedWard = 0;
                for (WardrobeAsset a : ws.getModels()) {
                    if (!a.displayName().toLowerCase(Locale.ROOT).contains(q)) continue;
                    out.add(new SearchResult(
                            "wmodel:" + a.id(),
                            grpWardrobe,
                            a.displayName(),
                            Component.translatable("riftcompanion.wardrobe.tab_models").getString(),
                            RiftIcons.Icon.WARDROBE,
                            null,
                            () -> {
                                ctx.wardrobeTab = HubContext.WardrobeTab.MODELS;
                                ctx.wardrobeStudioOpen = false;
                                ctx.wardrobeSearchQuery = a.displayName();
                                ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE);
                            },
                            null
                    ));
                    if (++addedWard >= 4) break;
                }
                for (WardrobeAsset c : ws.getCosmetics()) {
                    if (!c.displayName().toLowerCase(Locale.ROOT).contains(q)) continue;
                    out.add(new SearchResult(
                            "wcos:" + c.id(),
                            grpWardrobe,
                            c.displayName(),
                            Component.translatable("riftcompanion.wardrobe.tab_cosmetics").getString(),
                            RiftIcons.Icon.WARDROBE,
                            null,
                            () -> {
                                ctx.wardrobeTab = HubContext.WardrobeTab.COSMETICS;
                                ctx.wardrobeStudioOpen = false;
                                ctx.wardrobeSearchQuery = c.displayName();
                                ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE);
                            },
                            null
                    ));
                    if (++addedWard >= 8) break;
                }
                for (WardrobeStorage.SavedLook look : ws.getSavedLooks()) {
                    if (!look.name().toLowerCase(Locale.ROOT).contains(q)) continue;
                    out.add(new SearchResult(
                            "wlook:" + look.id(),
                            grpWardrobe,
                            look.name(),
                            Component.translatable("riftcompanion.wardrobe.tab_looks").getString(),
                            RiftIcons.Icon.WARDROBE,
                            null,
                            () -> {
                                ctx.wardrobeTab = HubContext.WardrobeTab.LOOKS;
                                ctx.wardrobeStudioOpen = false;
                                ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE);
                            },
                            null
                    ));
                    if (++addedWard >= 10) break;
                }
            }

            // 5. Settings keywords
            String[] settingKeys = {
                    "riftcompanion.settings.theme_title",
                    "riftcompanion.settings.transparency_title",
                    "riftcompanion.settings.scale_title",
                    "riftcompanion.settings.toasts_title",
                    "riftcompanion.settings.presence_title",
                    "riftcompanion.settings.pause_btn_title"
            };
            for (String key : settingKeys) {
                String label = Component.translatable(key).getString();
                if (!label.toLowerCase(Locale.ROOT).contains(q)) continue;
                out.add(new SearchResult(
                        "set:" + key,
                        grpSettings,
                        label,
                        Component.translatable("riftcompanion.nav.settings").getString(),
                        RiftIcons.Icon.SETTINGS,
                        null,
                        () -> ctx.screen.switchSection(RiftHubScreen.Section.SETTINGS),
                        null
                ));
            }
        }
        return out;
    }

    private static void addSectionResult(
            List<SearchResult> out,
            String q,
            String group,
            String id,
            String title,
            RiftIcons.Icon icon,
            Runnable run
    ) {
        if (!q.isEmpty() && !title.toLowerCase(Locale.ROOT).contains(q)) return;
        out.add(new SearchResult(id, group, title, "", icon, null, run, null));
    }

    static void executeSelectedSearch(HubContext ctx) {
        List<SearchResult> results = buildSearchResults(ctx);
        if (results.isEmpty()) return;
        int idx = Math.clamp(ctx.titlebarSearchSelectedIdx, 0, results.size() - 1);
        SearchResult chosen = results.get(idx);
        closeSearch(ctx);
        chosen.run().run();
    }

    static void moveSearchSelection(HubContext ctx, int delta) {
        List<SearchResult> results = buildSearchResults(ctx);
        if (results.isEmpty()) return;
        int size = results.size();
        ctx.titlebarSearchSelectedIdx = (ctx.titlebarSearchSelectedIdx + delta + size) % size;
    }

    private static void renderQuickSearchOverlay(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        // 1. Subtle dim over the whole window matching titlebar.css `.rift-titlebar::after` + `.workspace::after`
        RiftUiTextures.drawRoundedRect(g, ctx.winX + 1, ctx.winY + 1, ctx.winW - 2, ctx.winH - 2, 2, t.titlebarDim());

        int maxW = maxBarWidth(ctx);
        int centerX = ctx.winX + ctx.winW / 2;
        int barW = maxW;
        int barH = 18;
        int barX = centerX - barW / 2;
        int barY = ctx.winY + (HubContext.TITLEBAR_H - barH) / 2;

        // 2. Expanded Search Field in Titlebar (sits cleanly ABOVE dim)
        RiftUiTextures.drawRoundedPanel(g, barX, barY, barW, barH, 2, t.bgTitlebarSearch(), t.borderDefault());
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, barX + 3, barY, 15, barH, t.textPrimary());

        String escLbl = "Esc";
        int escW = font.width(escLbl) + 8;
        int escH = 12;
        int escX = barX + barW - escW - 4;
        int escY = barY + (barH - escH) / 2;
        boolean escHov = ctx.isInRect(mx, my, escX, escY, escW, escH);
        RiftUiTextures.drawRoundedRect(g, escX, escY, escW, escH, 1, escHov ? t.bgSelected() : t.borderSubtle());
        RiftUiTextures.drawTextCentered(g, font, escLbl, escX, escY, escW, escH, escHov ? t.textPrimary() : t.textSecondary());

        ctx.titlebarSearchBoxX = barX;
        ctx.titlebarSearchBoxY = barY;
        ctx.titlebarSearchBoxW = barW;
        ctx.titlebarSearchBoxH = barH;
        ctx.titlebarSearchCloseX = escX;
        ctx.titlebarSearchCloseY = escY;
        ctx.titlebarSearchCloseW = escW;
        ctx.titlebarSearchCloseH = escH;

        if (ctx.titlebarSearchBox != null) {
            ctx.titlebarSearchBox.setX(barX + 20);
            ctx.titlebarSearchBox.setY(RiftUiTextures.centerTextY(barY, barH));
            ctx.titlebarSearchBox.setWidth(Math.max(40, escX - (barX + 20) - 4));
            ctx.titlebarSearchBox.visible = true;
        }

        // 3. Dropdown Results Popover (matches `.titlebar-popover`)
        List<SearchResult> results = buildSearchResults(ctx);
        if (!results.isEmpty()) {
            ctx.titlebarSearchSelectedIdx = Math.clamp(ctx.titlebarSearchSelectedIdx, 0, results.size() - 1);
        } else {
            ctx.titlebarSearchSelectedIdx = 0;
        }

        int rowH = 22;
        int grpH = 14;
        int contentH = 0;
        String prevGroup = null;
        for (SearchResult r : results) {
            if (!r.group().equals(prevGroup)) {
                contentH += grpH;
                prevGroup = r.group();
            }
            contentH += rowH;
        }
        if (results.isEmpty()) contentH = 26;

        int footerH = 18;
        int maxListH = Math.min(186, ctx.winH - HubContext.TITLEBAR_H - 36);
        int listH = Math.min(maxListH, contentH);
        int popW = barW;
        int popH = listH + footerH + 10;
        int popX = barX;
        int popY = ctx.winY + HubContext.TITLEBAR_H + 2;

        ctx.popoverX = popX;
        ctx.popoverY = popY;
        ctx.popoverW = popW;
        ctx.popoverH = popH;

        RiftUiTextures.drawModalPanel(g, popX, popY, popW, popH);

        int listTop = popY + 5;
        int listBottom = listTop + listH;
        int maxScroll = Math.max(0, contentH - listH);
        ctx.titlebarSearchScroll = Math.clamp(ctx.titlebarSearchScroll, 0, maxScroll);
        int itemW = popW - 10 - (maxScroll > 0 ? 6 : 0);

        g.enableScissor(popX + 3, listTop, popX + popW - 3, listBottom);
        if (results.isEmpty()) {
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.titlebar.nothing_found"),
                    popX, listTop, popW, listH, t.textMuted());
        } else {
            int y = listTop - ctx.titlebarSearchScroll;
            String lastGrp = null;
            for (int i = 0; i < results.size(); i++) {
                SearchResult r = results.get(i);
                if (!r.group().equals(lastGrp)) {
                    if (y + grpH >= listTop && y <= listBottom) {
                        g.text(font, r.group(), popX + 9, y + 4, t.textMuted(), false);
                    }
                    y += grpH;
                    lastGrp = r.group();
                }
                if (y + rowH >= listTop && y <= listBottom) {
                    int rx = popX + 5;
                    int cTop = Math.max(y, listTop);
                    int cH = Math.min(y + rowH - 2, listBottom) - cTop;
                    boolean selected = i == ctx.titlebarSearchSelectedIdx;
                    boolean hov = cH > 0 && ctx.isInRect(mx, my, rx, cTop, itemW, cH);
                    if (hov && !selected) {
                        ctx.titlebarSearchSelectedIdx = i;
                        selected = true;
                    }
                    int rowBg = selected ? t.bgSelected() : 0;
                    if (rowBg != 0) {
                        RiftUiTextures.drawRoundedRect(g, rx, y, itemW, rowH - 2, 1, rowBg);
                    }

                    // Glyph or player avatar
                    int gx = rx + 4;
                    int gy = y + 2;
                    if (r.friend() != null) {
                        ctx.drawAvatar(g, r.friend().parsedUuid(), r.friend().username(),
                                r.friend().customAvatarUrl(), gx, gy, 16, r.friend().presence(),
                                rowBg != 0 ? rowBg : t.bgElevated());
                    } else {
                        RiftUiTextures.drawRoundedRect(g, gx, gy, 16, 16, 1, t.borderSubtle());
                        RiftIcons.drawCentered(g, r.icon(), gx, gy, 16, 16, selected ? t.textPrimary() : t.textSecondary());
                    }

                    int rightReserve = r.quickPlay() != null ? 22 : 6;
                    String hint = r.hint() != null ? r.hint() : "";
                    int hintW = hint.isEmpty() ? 0 : Math.min(92, font.width(hint) + 6);
                    int titleMaxW = Math.max(36, itemW - 26 - rightReserve - hintW);
                    RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(r.title(), titleMaxW),
                            rx + 25, y, rowH - 2, t.textPrimary());

                    if (!hint.isEmpty()) {
                        String trimmedHint = font.plainSubstrByWidth(hint, 88);
                        int hx = rx + itemW - rightReserve - font.width(trimmedHint) - 2;
                        RiftUiTextures.drawTextCenteredY(g, font, trimmedHint, hx, y, rowH - 2, t.textMuted());
                    }

                    if (r.quickPlay() != null && cH > 0) {
                        int px = rx + itemW - 18;
                        int py = y + 2;
                        boolean pHov = ctx.isInRect(mx, my, px, cTop, 16, cH);
                        RiftUiTextures.drawPlayButton(g, px, py, 16, 16, pHov);
                        RiftIcons.drawCentered(g, RiftIcons.Icon.PLAY, px, py, 16, 16, t.onPlay());
                        if (pHov) {
                            ctx.pendingTooltip = Component.translatable("riftcompanion.chats.join_server");
                        }
                        ctx.popoverHitRects.add(new HubContext.HitRect(px, cTop, 16, cH, () -> {
                            ctx.playClick();
                            closeSearch(ctx);
                            r.quickPlay().run();
                        }));
                    }

                    if (cH > 0) {
                        int clickW = r.quickPlay() != null ? itemW - 20 : itemW;
                        ctx.popoverHitRects.add(new HubContext.HitRect(rx, cTop, clickW, cH, () -> {
                            ctx.playClick();
                            closeSearch(ctx);
                            r.run().run();
                        }));
                    }
                }
                y += rowH;
            }
        }
        g.disableScissor();

        ctx.drawDraggableScrollbar(g, "titlebar_search", popX + popW - 6, listTop, listH,
                ctx.titlebarSearchScroll, maxScroll, contentH, mx, my, val -> ctx.titlebarSearchScroll = val);

        // Footer key hints
        int footY = popY + popH - footerH - 2;
        RiftUiTextures.drawHorizontalLine(g, popX + 6, footY, popW - 12, t.borderSubtle());
        String footText = "↑↓ " + Component.translatable("riftcompanion.titlebar.hint_select").getString()
                + "   ·   ↵ " + Component.translatable("riftcompanion.titlebar.hint_open").getString();
        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(footText, popW - 16),
                popX + 8, footY + 2, footerH - 2, t.textMuted());
    }

    // ==================== NOTIFICATION CENTER POPOVER ====================

    static int computeTotalUnreadCount(HubContext ctx) {
        return ctx.state.getTotalUnreadCount()
                + ctx.state.getIncomingRequestsCount()
                + ctx.state.getUnreadSocialNotificationsCount();
    }

    private static void renderNotificationsPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean ru = ctx.isRussian();

        List<CompanionState.FriendInfo> incoming = ctx.state.getIncomingRequests();
        List<CompanionState.FriendInfo> unreadConvs = new ArrayList<>();
        for (CompanionState.FriendInfo f : ctx.state.getSnapshot().friends()) {
            if (f.isFriend() && !f.isMuted() && f.unreadCount() > 0) {
                unreadConvs.add(f);
            }
        }
        unreadConvs.sort(Comparator.comparing(
                (CompanionState.FriendInfo f) -> f.lastMessageAt() != null ? f.lastMessageAt() : "",
                Comparator.reverseOrder()
        ));

        List<CompanionState.SocialNotificationInfo> socialNotifs = ctx.state.getSnapshot().socialNotifications();
        List<CompanionState.ActivityNotification> activity = ctx.state.getActivityLog();

        CompanionState.ConnectionStatus conn = ctx.state.getConnectionStatus();
        boolean showConn = conn != CompanionState.ConnectionStatus.CONNECTED;
        boolean hasAny = showConn || !incoming.isEmpty() || !unreadConvs.isEmpty()
                || !socialNotifs.isEmpty() || !activity.isEmpty();

        // Measure dynamic content height
        int contentH = 0;
        if (showConn) contentH += 34;
        if (!incoming.isEmpty() || !unreadConvs.isEmpty()) {
            contentH += 14 + incoming.size() * 30 + unreadConvs.size() * 30 + 4;
        }
        if (!socialNotifs.isEmpty()) {
            contentH += 14 + Math.min(12, socialNotifs.size()) * 28 + 4;
        }
        if (!activity.isEmpty()) {
            contentH += 14 + Math.min(12, activity.size()) * 24 + 4;
        }
        if (!hasAny) contentH = 40;

        int headerH = 22;
        int popW = 232;
        int maxListH = Math.min(208, ctx.winH - HubContext.TITLEBAR_H - 42);
        int listH = Math.min(maxListH, Math.max(40, contentH));
        int popH = headerH + listH + 8;
        int popX = ctx.winX + ctx.winW - HubContext.OUTER_PAD - popW;
        int popY = ctx.winY + HubContext.TITLEBAR_H + 2;

        ctx.popoverX = popX;
        ctx.popoverY = popY;
        ctx.popoverW = popW;
        ctx.popoverH = popH;

        RiftUiTextures.drawModalPanel(g, popX, popY, popW, popH);

        // Header
        g.text(font, Component.translatable("riftcompanion.notifications.title"),
                popX + 9, popY + 7, t.textPrimary(), false);

        if (!activity.isEmpty()) {
            String clrLbl = Component.translatable("riftcompanion.notifications.clear").getString();
            int cw = font.width(clrLbl) + 6;
            int cx = popX + popW - cw - 6;
            boolean cHov = ctx.isInRect(mx, my, cx, popY + 4, cw, 14);
            RiftUiTextures.drawTextCentered(g, font, clrLbl, cx, popY + 4, cw, 14,
                    cHov ? t.textPrimary() : t.textMuted());
            ctx.popoverHitRects.add(new HubContext.HitRect(cx, popY + 4, cw, 14, () -> {
                ctx.playClick();
                ctx.state.clearActivityLog();
            }));
        }

        RiftUiTextures.drawHorizontalLine(g, popX + 7, popY + headerH, popW - 14, t.borderSubtle());

        int listTop = popY + headerH + 4;
        int listBottom = listTop + listH;
        int maxScroll = Math.max(0, contentH - listH);
        ctx.notificationsScroll = Math.clamp(ctx.notificationsScroll, 0, maxScroll);
        int rowW = popW - 12 - (maxScroll > 0 ? 6 : 0);
        int rx = popX + 6;

        g.enableScissor(popX + 3, listTop, popX + popW - 3, listBottom);
        if (!hasAny) {
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.notifications.empty"),
                    popX, listTop, popW, listH, t.textMuted());
        } else {
            int y = listTop - ctx.notificationsScroll;

            // 1. Live connection status banner (when offline / connecting / standalone)
            if (showConn) {
                boolean offline = conn != CompanionState.ConnectionStatus.CONNECTING;
                int cardH = 30;
                if (y + cardH >= listTop && y <= listBottom) {
                    int tint = offline
                            ? RiftUiTextures.withAlpha(t.toneDangerIcon(), 0x18)
                            : RiftUiTextures.withAlpha(t.toneWarnIcon(), 0x18);
                    int brd = offline
                            ? RiftUiTextures.withAlpha(t.toneDangerIcon(), 0x44)
                            : RiftUiTextures.withAlpha(t.toneWarnIcon(), 0x44);
                    RiftUiTextures.drawRoundedPanel(g, rx, y, rowW, cardH, 2, tint, brd);
                    RiftUiTextures.drawDot(g, rx + 8, y + 12, 5, offline ? t.toneDangerIcon() : t.toneWarnIcon());
                    String titleKey = switch (conn) {
                        case CONNECTING -> "riftcompanion.status.connecting";
                        case DISCONNECTED -> "riftcompanion.status.disconnected";
                        default -> "riftcompanion.status.standalone";
                    };
                    g.text(font, Component.translatable(titleKey), rx + 18, y + 6, t.textPrimary(), false);
                    String sub = Component.translatable("riftcompanion.offline.action_blocked").getString();
                    g.text(font, font.plainSubstrByWidth(sub, rowW - 24), rx + 18, y + 17, t.textSecondary(), false);
                }
                y += cardH + 4;
            }

            // 2. From players (Incoming friend requests + Unread messages)
            if (!incoming.isEmpty() || !unreadConvs.isEmpty()) {
                if (y + 12 >= listTop && y <= listBottom) {
                    g.text(font, Component.translatable("riftcompanion.notifications.from_players").getString().toUpperCase(Locale.ROOT),
                            rx + 2, y + 2, t.textMuted(), false);
                }
                y += 14;

                for (CompanionState.FriendInfo req : incoming) {
                    int cardH = 28;
                    if (y + cardH >= listTop && y <= listBottom) {
                        int cTop = Math.max(y, listTop);
                        int cH = Math.min(y + cardH, listBottom) - cTop;
                        boolean hov = cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                        int bg = hov ? t.bgCardHover() : t.bgCard();
                        RiftUiTextures.drawRoundedRect(g, rx, y, rowW, cardH, 2, bg);
                        ctx.drawAvatar(g, req.parsedUuid(), req.username(), req.customAvatarUrl(),
                                rx + 6, y + 5, 18, req.presence(), bg);

                        int declX = rx + rowW - 22;
                        int accX = declX - 20;
                        int actY = y + 5;
                        int nameMaxW = Math.max(30, accX - (rx + 29) - 4);
                        g.text(font, font.plainSubstrByWidth(req.username(), nameMaxW), rx + 29, y + 5, t.textPrimary(), false);
                        g.text(font, font.plainSubstrByWidth(
                                        Component.translatable("riftcompanion.notifications.friend_request").getString(), nameMaxW),
                                rx + 29, y + 16, t.textMuted(), false);

                        if (cH > 0) {
                            boolean accHov = ctx.isInRect(mx, my, accX, cTop, 18, cH);
                            RiftUiTextures.drawButtonBox(g, accX, actY, 18, 18, true, true, accHov);
                            RiftIcons.drawCentered(g, RiftIcons.Icon.CHECK, accX, actY, 18, 18, t.onAccent());
                            ctx.popoverHitRects.add(new HubContext.HitRect(accX, cTop, 18, cH, () -> {
                                ctx.playClick();
                                if (ctx.requireConnected()) ctx.ipc.friendAction(req.id(), "accept");
                            }));

                            boolean decHov = ctx.isInRect(mx, my, declX, cTop, 18, cH);
                            RiftUiTextures.drawStyledButton(g, declX, actY, 18, 18, RiftUiTextures.ButtonStyle.SECONDARY, true, decHov);
                            RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, declX, actY, 18, 18, decHov ? t.textPrimary() : t.textMuted());
                            ctx.popoverHitRects.add(new HubContext.HitRect(declX, cTop, 18, cH, () -> {
                                ctx.playClick();
                                if (ctx.requireConnected()) ctx.ipc.friendAction(req.id(), "decline");
                            }));

                            ctx.popoverHitRects.add(new HubContext.HitRect(rx, cTop, accX - rx - 2, cH, () -> {
                                ctx.playClick();
                                ctx.closePopovers();
                                ctx.activeSection = RiftHubScreen.Section.SOCIAL;
                                ctx.screen.selectFriend(req.id(), HubContext.SocialMode.FRIEND_PROFILE);
                            }));
                        }
                    }
                    y += cardH + 2;
                }

                for (CompanionState.FriendInfo f : unreadConvs) {
                    int cardH = 28;
                    if (y + cardH >= listTop && y <= listBottom) {
                        int cTop = Math.max(y, listTop);
                        int cH = Math.min(y + cardH, listBottom) - cTop;
                        boolean hov = cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                        int bg = hov ? t.bgCardHover() : t.bgCard();
                        RiftUiTextures.drawRoundedRect(g, rx, y, rowW, cardH, 2, bg);
                        ctx.drawAvatar(g, f.parsedUuid(), f.username(), f.customAvatarUrl(),
                                rx + 6, y + 5, 18, f.presence(), bg);

                        String timeStr = HubContext.formatShortRelativeTime(f.lastMessageAt(), ru);
                        int tw = timeStr.isEmpty() ? 0 : font.width(timeStr) + 4;
                        int nameMaxW = Math.max(30, rowW - 34 - tw);
                        g.text(font, font.plainSubstrByWidth(f.username(), nameMaxW), rx + 29, y + 5, t.textPrimary(), false);
                        if (!timeStr.isEmpty()) {
                            g.text(font, timeStr, rx + rowW - font.width(timeStr) - 6, y + 5, t.textMuted(), false);
                        }

                        String countStr = f.unreadCount() > 9 ? "9+" : String.valueOf(f.unreadCount());
                        int bw = Math.max(13, font.width(countStr) + 5);
                        int bx = rx + rowW - bw - 6;
                        RiftUiTextures.drawRoundedRect(g, bx, y + 15, bw, 10, 1, t.toneInfo());
                        RiftUiTextures.drawTextCentered(g, font, countStr, bx, y + 15, bw, 10, t.onInfo());

                        String preview = (f.lastMessagePreview() != null && !f.lastMessagePreview().isBlank())
                                ? f.lastMessagePreview()
                                : "...";
                        g.text(font, font.plainSubstrByWidth(preview, Math.max(24, bx - (rx + 29) - 4)),
                                rx + 29, y + 16, t.textSecondary(), false);

                        if (cH > 0) {
                            ctx.popoverHitRects.add(new HubContext.HitRect(rx, cTop, rowW, cH, () -> {
                                ctx.playClick();
                                ctx.closePopovers();
                                ctx.activeSection = RiftHubScreen.Section.SOCIAL;
                                ctx.screen.selectFriend(f.id(), HubContext.SocialMode.CHAT);
                            }));
                        }
                    }
                    y += cardH + 2;
                }
                y += 4;
            }

            // 3. Social activity events (likes, comments, mentions, follows)
            if (!socialNotifs.isEmpty()) {
                if (y + 12 >= listTop && y <= listBottom) {
                    g.text(font, Component.translatable("riftcompanion.notifications.events").getString().toUpperCase(Locale.ROOT),
                            rx + 2, y + 2, t.textMuted(), false);
                    if (ctx.state.getUnreadSocialNotificationsCount() > 0) {
                        String markLbl = Component.translatable("riftcompanion.notifications.mark_all_read").getString();
                        int mw = font.width(markLbl) + 4;
                        int mxBtn = rx + rowW - mw;
                        int cTop = Math.max(y, listTop);
                        int cH = Math.min(y + 12, listBottom) - cTop;
                        boolean mHov = cH > 0 && ctx.isInRect(mx, my, mxBtn, cTop, mw, cH);
                        g.text(font, markLbl, mxBtn, y + 2, mHov ? t.textPrimary() : t.textSecondary(), false);
                        if (cH > 0) {
                            ctx.popoverHitRects.add(new HubContext.HitRect(mxBtn, cTop, mw, cH, () -> {
                                ctx.playClick();
                                ctx.ipc.markSocialNotificationsRead(null);
                            }));
                        }
                    }
                }
                y += 14;

                int limit = Math.min(12, socialNotifs.size());
                for (int i = 0; i < limit; i++) {
                    CompanionState.SocialNotificationInfo sn = socialNotifs.get(i);
                    boolean read = ctx.state.isSocialNotificationRead(sn);
                    int cardH = 26;
                    if (y + cardH >= listTop && y <= listBottom) {
                        int cTop = Math.max(y, listTop);
                        int cH = Math.min(y + cardH, listBottom) - cTop;
                        boolean hov = cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                        int bg = !read
                                ? (hov ? t.bgSelected() : t.bgCard())
                                : (hov ? t.inkSubtle() : 0);
                        if (bg != 0) {
                            RiftUiTextures.drawRoundedRect(g, rx, y, rowW, cardH, 2, bg);
                        }
                        ctx.drawAvatar(g, sn.parsedActorUuid(), sn.actorName(), sn.actorAvatarUrl(),
                                rx + 5, y + 5, 16, "offline", bg != 0 ? bg : t.bgElevated());

                        String actionStr = socialNotifLabel(sn.kind());
                        String line1 = sn.actorName() + " " + actionStr;
                        String relTime = HubContext.formatShortRelativeTime(sn.createdAt(), ru);
                        int tw = relTime.isEmpty() ? 0 : font.width(relTime) + 4;
                        int dotReserve = !read ? 10 : 4;
                        g.text(font, font.plainSubstrByWidth(line1, Math.max(24, rowW - 28 - tw - dotReserve)),
                                rx + 26, y + 4, t.textPrimary(), false);
                        if (!relTime.isEmpty()) {
                            g.text(font, relTime, rx + rowW - font.width(relTime) - dotReserve - 2, y + 4, t.textMuted(), false);
                        }
                        if (sn.excerpt() != null && !sn.excerpt().isBlank()) {
                            g.text(font, font.plainSubstrByWidth(sn.excerpt(), rowW - 34),
                                    rx + 26, y + 15, t.textMuted(), false);
                        }
                        if (!read) {
                            RiftUiTextures.drawDot(g, rx + rowW - 8, y + 11, 4, t.toneInfo());
                        }
                        if (cH > 0) {
                            ctx.popoverHitRects.add(new HubContext.HitRect(rx, cTop, rowW, cH, () -> {
                                ctx.playClick();
                                if (!read) ctx.ipc.markSocialNotificationsRead(sn.id());
                                ctx.closePopovers();
                                if (sn.actorId() != null && !sn.actorId().isBlank() && ctx.state.findFriend(sn.actorId()) != null) {
                                    ctx.activeSection = RiftHubScreen.Section.SOCIAL;
                                    ctx.screen.selectFriend(sn.actorId(), HubContext.SocialMode.FRIEND_PROFILE);
                                }
                            }));
                        }
                    }
                    y += cardH + 2;
                }
                y += 4;
            }

            // 4. Recent session activity / notices
            if (!activity.isEmpty()) {
                if (y + 12 >= listTop && y <= listBottom) {
                    g.text(font, Component.translatable("riftcompanion.notifications.recent").getString().toUpperCase(Locale.ROOT),
                            rx + 2, y + 2, t.textMuted(), false);
                }
                y += 14;

                int limit = Math.min(12, activity.size());
                for (int i = 0; i < limit; i++) {
                    CompanionState.ActivityNotification item = activity.get(i);
                    int cardH = 22;
                    if (y + cardH >= listTop && y <= listBottom) {
                        int cTop = Math.max(y, listTop);
                        int cH = Math.min(y + cardH, listBottom) - cTop;
                        boolean hov = cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                        if (hov) {
                            RiftUiTextures.drawRoundedRect(g, rx, y, rowW, cardH, 1, t.inkSubtle());
                        }
                        int dotColor = "server_invite".equals(item.kind()) ? t.play() : t.toneInfo();
                        RiftUiTextures.drawDot(g, rx + 6, y + 9, 4, dotColor);

                        String line = item.title().isEmpty()
                                ? item.body()
                                : (item.body().isEmpty() ? item.title() : item.title() + ": " + item.body());
                        String rel = HubContext.formatShortRelativeTime(item.createdAt(), ru);
                        int rightW = hov ? 16 : (rel.isEmpty() ? 4 : font.width(rel) + 6);
                        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(line, Math.max(24, rowW - 18 - rightW)),
                                rx + 14, y, cardH, t.textPrimary());

                        if (hov && cH > 0) {
                            int dx = rx + rowW - 16;
                            boolean dHov = ctx.isInRect(mx, my, dx, cTop, 14, cH);
                            RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, dx, y + 4, 14, 14,
                                    dHov ? t.textPrimary() : t.textMuted());
                            ctx.popoverHitRects.add(new HubContext.HitRect(dx, cTop, 14, cH, () -> {
                                ctx.playClick();
                                ctx.state.removeActivity(item.id());
                            }));
                        } else if (!rel.isEmpty()) {
                            RiftUiTextures.drawTextCenteredY(g, font, rel, rx + rowW - font.width(rel) - 4, y, cardH, t.textMuted());
                        }

                        if (cH > 0 && item.peerId() != null && !item.peerId().isBlank() && ctx.state.findFriend(item.peerId()) != null) {
                            ctx.popoverHitRects.add(new HubContext.HitRect(rx, cTop, rowW - 18, cH, () -> {
                                ctx.playClick();
                                ctx.closePopovers();
                                ctx.activeSection = RiftHubScreen.Section.SOCIAL;
                                ctx.screen.selectFriend(item.peerId(), HubContext.SocialMode.CHAT);
                            }));
                        }
                    }
                    y += cardH + 2;
                }
            }
        }
        g.disableScissor();

        ctx.drawDraggableScrollbar(g, "notifications_popover", popX + popW - 6, listTop, listH,
                ctx.notificationsScroll, maxScroll, contentH, mx, my, val -> ctx.notificationsScroll = val);
    }

    private static String socialNotifLabel(String kind) {
        if (kind == null) return "";
        return switch (kind) {
            case "post_like" -> Component.translatable("riftcompanion.notifications.kind_post_like").getString();
            case "comment" -> Component.translatable("riftcompanion.notifications.kind_comment").getString();
            case "comment_reply" -> Component.translatable("riftcompanion.notifications.kind_comment_reply").getString();
            case "comment_like" -> Component.translatable("riftcompanion.notifications.kind_comment_like").getString();
            case "mention" -> Component.translatable("riftcompanion.notifications.kind_mention").getString();
            case "repost" -> Component.translatable("riftcompanion.notifications.kind_repost").getString();
            case "quote" -> Component.translatable("riftcompanion.notifications.kind_quote").getString();
            case "follow" -> Component.translatable("riftcompanion.notifications.kind_follow").getString();
            default -> kind;
        };
    }
}
