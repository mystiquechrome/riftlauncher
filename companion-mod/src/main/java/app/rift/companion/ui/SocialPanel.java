package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Social section: Players & Chats sidebar (with last-message time, read checkmarks, clickable requests),
 * 2-column Discover players directory (with incoming requests + clickable cards -> Profile),
 * and dispatch to ChatView / ProfileView.
 */
final class SocialPanel {
    private SocialPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();
        int pad = 8;
        int innerW = ctx.sidebarW - pad * 2;
        int sx = ctx.sidebarX + pad;

        // 1. Sidebar Header: PLAYERS + online count + '+' Find Player icon button
        int headerY = ctx.islandY + 8;
        int plusSize = 19;
        String heading = Component.translatable("riftcompanion.chats.heading").getString().toUpperCase(Locale.ROOT);
        RiftUiTextures.drawTextCenteredY(g, font, heading, sx + 2, headerY, plusSize, RiftUiTextures.TEXT_MUTED);

        int onlineCount = ctx.state.getOnlineFriendsCount();
        if (onlineCount > 0) {
            RiftUiTextures.drawTextCenteredY(g, font, String.valueOf(onlineCount), sx + 6 + font.width(heading), headerY, plusSize, accent);
        }

        int plusX = ctx.sidebarX + ctx.sidebarW - pad - plusSize;
        int plusY = headerY;
        boolean discoverActive = ctx.socialMode == HubContext.SocialMode.DISCOVER;
        boolean plusHov = !overlayOpen && ctx.isInRect(mx, my, plusX, plusY, plusSize, plusSize);
        int plusBg = discoverActive ? RiftUiTextures.withAlpha(accent, 0x26) : (plusHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL);
        int plusBorder = discoverActive ? RiftUiTextures.withAlpha(accent, 0x80) : (plusHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, plusX, plusY, plusSize, plusSize, plusBg, plusBorder);
        RiftIcons.drawCentered(g, RiftIcons.Icon.PLUS, plusX, plusY, plusSize, plusSize,
                discoverActive ? accent : (plusHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        if (plusHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.discover.title");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(plusX, plusY, plusSize, plusSize, () -> {
            ctx.playClick();
            ctx.screen.openDiscoverMode();
        }));

        // 2. Compact "My Profile" hero card
        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String myName = ctx.resolveOwnUsername(me);
        UUID myUuid = ctx.resolveOwnUuid(me, myName);
        int heroY = ctx.islandY + 32;
        int heroH = 31;
        boolean myProfActive = ctx.socialMode == HubContext.SocialMode.MY_PROFILE;
        boolean heroHov = !overlayOpen && ctx.isInRect(mx, my, sx, heroY, innerW, heroH);
        int heroBg = myProfActive
                ? RiftUiTextures.blend(RiftUiTextures.BG_PANEL, accent, 0.10F)
                : (heroHov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
        int heroBorder = myProfActive
                ? RiftUiTextures.withAlpha(accent, 0x80)
                : (heroHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, sx, heroY, innerW, heroH, heroBg, heroBorder);

        ctx.drawAvatar(g, myUuid, myName, me.customAvatarUrl(), sx + 6, heroY + 6, 19, me.presence(), heroBg);
        g.text(font, font.plainSubstrByWidth(myName, innerW - 44), sx + 31, heroY + 6, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.profile.my_profile").getString(), innerW - 44),
                sx + 31, heroY + 17, accent, false);
        RiftIcons.drawCentered(g, RiftIcons.Icon.CHEVRON_RIGHT, sx + innerW - 15, heroY, 13, heroH, RiftUiTextures.TEXT_MUTED);

        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, heroY, innerW, heroH, () -> {
            ctx.playClick();
            ctx.screen.openMyProfile();
        }));

        // 3. Recessed search bar
        boolean searchFocused = ctx.searchBox != null && ctx.searchBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.searchBoxX, ctx.searchBoxY, ctx.searchBoxW, ctx.searchBoxH, searchFocused, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, ctx.searchBoxX + 3, ctx.searchBoxY, 15, ctx.searchBoxH,
                searchFocused ? accent : RiftUiTextures.TEXT_MUTED);

        // 4. Optional offline/reconnecting footer
        boolean showOfflineFooter = ctx.state.getConnectionStatus() != CompanionState.ConnectionStatus.CONNECTED;
        int footerReserve = showOfflineFooter ? 20 : 6;
        int listTop = ctx.searchBoxY + ctx.searchBoxH + 8;
        int listBottom = ctx.islandY + ctx.islandH - footerReserve;

        if (showOfflineFooter) {
            int fy = listBottom + 3;
            RiftUiTextures.drawHorizontalLine(g, sx, listBottom, innerW, RiftUiTextures.BORDER_SUBTLE);
            String stKey = switch (ctx.state.getConnectionStatus()) {
                case CONNECTING -> "riftcompanion.status.connecting";
                case DISCONNECTED -> "riftcompanion.status.disconnected";
                default -> "riftcompanion.status.standalone";
            };
            int dotCol = ctx.state.getConnectionStatus() == CompanionState.ConnectionStatus.CONNECTING
                    ? RiftUiTextures.COLOR_WARN
                    : RiftUiTextures.COLOR_DND;
            RiftUiTextures.drawDot(g, sx + 2, fy + 4, 5, dotCol);
            g.text(font, Component.translatable(stKey), sx + 11, fy + 3, RiftUiTextures.TEXT_MUTED, false);
        }

        // 5. Friends & Incoming Requests List
        List<CompanionState.FriendInfo> incoming = ctx.friendSearchQuery.isBlank() ? ctx.state.getIncomingRequests() : List.of();
        List<CompanionState.FriendInfo> friends = ctx.state.getSortedFriends(ctx.friendSearchQuery);

        if (incoming.isEmpty() && friends.isEmpty()) {
            int cardY = listTop + 6;
            RiftUiTextures.drawPanel(g, sx, cardY, innerW, 86, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
            RiftIcons.drawCentered(g, RiftIcons.Icon.PLAYERS, sx, cardY + 8, innerW, 18, RiftUiTextures.TEXT_MUTED);
            RiftUiTextures.drawCenteredText(g, font, Component.translatable("riftcompanion.chats.empty_friends"),
                    sx + innerW / 2, cardY + 31, RiftUiTextures.TEXT_PRIMARY);
            int obW = innerW - 16;
            int obX = sx + 8;
            int obY = cardY + 56;
            boolean obHov = !overlayOpen && ctx.isInRect(mx, my, obX, obY, obW, 19);
            RiftUiTextures.drawButtonBox(g, obX, obY, obW, 19, true, true, obHov, accent);
            String findTxt = font.plainSubstrByWidth(Component.translatable("riftcompanion.discover.title").getString(), obW - 8);
            RiftUiTextures.drawTextCentered(g, font, findTxt, obX, obY, obW, 19, RiftUiTextures.contrastText(accent));
            ctx.dynamicHitRects.add(new HubContext.HitRect(obX, obY, obW, 19, () -> {
                ctx.playClick();
                ctx.screen.openDiscoverMode();
            }));
        } else {
            int totalContentH = 0;
            if (!incoming.isEmpty()) {
                totalContentH += 14 + incoming.size() * 34 + 6;
            }
            if (!friends.isEmpty()) {
                totalContentH += 14 + friends.size() * HubContext.FRIEND_ROW_H;
            }
            int listH = Math.max(10, listBottom - listTop);
            int maxScroll = Math.max(0, totalContentH - listH);
            ctx.friendsScroll = Math.clamp(ctx.friendsScroll, 0, maxScroll);
            int rowW = maxScroll > 0 ? innerW - 6 : innerW;

            g.enableScissor(ctx.sidebarX + 2, listTop, ctx.sidebarX + ctx.sidebarW - 2, listBottom);
            int curY = listTop - ctx.friendsScroll;

            if (!incoming.isEmpty()) {
                g.text(font,
                        Component.translatable("riftcompanion.chats.section_requests").getString() + " · " + incoming.size(),
                        sx + 2, curY + 2, accent, false);
                curY += 14;

                for (CompanionState.FriendInfo req : incoming) {
                    int rh = 30;
                    if (curY + rh >= listTop && curY <= listBottom) {
                        int cTop = Math.max(curY, listTop);
                        int cH = Math.min(curY + rh, listBottom) - cTop;
                        boolean rowHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, sx, cTop, rowW - 38, cH);
                        int bg = rowHov
                                ? RiftUiTextures.blend(RiftUiTextures.BG_SELECTED, accent, 0.12F)
                                : RiftUiTextures.blend(RiftUiTextures.BG_PANEL, accent, 0.08F);
                        RiftUiTextures.drawPanel(g, sx, curY, rowW, rh, bg, RiftUiTextures.withAlpha(accent, 0x45));
                        ctx.drawAvatar(g, req.parsedUuid(), req.username(), req.customAvatarUrl(),
                                sx + 6, curY + 6, 18, req.presence(), bg);
                        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(req.username(), Math.max(20, rowW - 68)),
                                sx + 29, curY, rh, RiftUiTextures.TEXT_PRIMARY);

                        // Clicking the request row opens their profile!
                        if (cH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(sx, cTop, rowW - 38, cH, () -> {
                                ctx.playClick();
                                ctx.profileTab = HubContext.ProfileTab.WALL;
                                ctx.screen.selectFriend(req.id(), HubContext.SocialMode.FRIEND_PROFILE);
                            }));
                        }

                        int accX = sx + rowW - 36;
                        int decX = sx + rowW - 19;
                        int actY = curY + 7;
                        boolean accHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, accX, actY, 15, 15);
                        boolean decHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, decX, actY, 15, 15);
                        RiftUiTextures.drawRect(g, accX, actY, 15, 15,
                                accHov ? RiftUiTextures.brighten(accent, 0.1F) : accent);
                        RiftIcons.drawCentered(g, RiftIcons.Icon.CHECK, accX, actY, 15, 15, RiftUiTextures.contrastText(accent));

                        RiftUiTextures.drawPanel(g, decX, actY, 15, 15,
                                decHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE);
                        RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, decX, actY, 15, 15, RiftUiTextures.TEXT_SECONDARY);

                        if (cH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(accX, actY, 15, 15, () -> {
                                ctx.playClick();
                                if (ctx.requireConnected()) {
                                    ctx.ipc.friendAction(req.id(), "accept");
                                }
                            }));
                            ctx.dynamicHitRects.add(new HubContext.HitRect(decX, actY, 15, 15, () -> {
                                ctx.playClick();
                                if (ctx.requireConnected()) {
                                    ctx.ipc.friendAction(req.id(), "decline");
                                }
                            }));
                        }
                    }
                    curY += 34;
                }
                curY += 6;
            }

            if (!friends.isEmpty()) {
                g.text(font,
                        Component.translatable("riftcompanion.chats.section_friends").getString() + " · " + friends.size(),
                        sx + 2, curY + 2, RiftUiTextures.TEXT_MUTED, false);
                curY += 14;

                for (CompanionState.FriendInfo friend : friends) {
                    int rh = HubContext.FRIEND_ROW_H - 4;
                    if (curY + rh >= listTop && curY <= listBottom) {
                        boolean isSelected = (ctx.socialMode == HubContext.SocialMode.CHAT || ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE)
                                && friend.id().equals(ctx.selectedPeerId);
                        int cTop = Math.max(curY, listTop);
                        int cH = Math.min(curY + rh, listBottom) - cTop;
                        boolean isHovered = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, sx, cTop, rowW, cH);

                        int rowBg = isSelected
                                ? RiftUiTextures.BG_SELECTED
                                : (isHovered ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
                        int rowBorder = isSelected
                                ? RiftUiTextures.BORDER_DEFAULT
                                : (isHovered ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawPanel(g, sx, curY, rowW, rh, rowBg, rowBorder);

                        ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                                sx + 6, curY + 6, 22, friend.presence(), rowBg);

                        int tx = sx + 34;

                        // Top-right last message time + read checkmark
                        String listTime = HubContext.formatChatListTime(friend.lastMessageAt(), ru);
                        int timeW = listTime.isEmpty() ? 0 : font.width(listTime) + 4;
                        int checkWidth = RiftIcons.SMALL_SIZE + 1;
                        int checkReserve = (!listTime.isEmpty() && friend.lastMessageMine()) ? checkWidth : 0;
                        int topAvailW = Math.max(20, rowW - 38 - timeW - checkReserve);
                        int iconsReserve = (friend.isFavorite() ? RiftIcons.SMALL_SIZE : 0)
                                + (friend.isMuted() ? RiftIcons.SMALL_SIZE : 0);
                        String name = font.plainSubstrByWidth(friend.username(), Math.max(16, topAvailW - iconsReserve));
                        g.text(font, name, tx, curY + 6, RiftUiTextures.TEXT_PRIMARY, false);

                        int iconCursorX = tx + font.width(name) + 2;
                        if (friend.isFavorite()) {
                            RiftIcons.draw(g, RiftIcons.Icon.STAR_FILLED, iconCursorX, curY + 4, RiftUiTextures.COLOR_WARN);
                            iconCursorX += RiftIcons.SMALL_SIZE;
                        }
                        if (friend.isMuted()) {
                            RiftIcons.draw(g, RiftIcons.Icon.BELL_OFF, iconCursorX, curY + 4, RiftUiTextures.TEXT_SUBTLE);
                        }

                        if (!listTime.isEmpty()) {
                            int tmX = sx + rowW - 5 - font.width(listTime);
                            g.text(font, listTime, tmX, curY + 6, RiftUiTextures.TEXT_SUBTLE, false);
                            if (friend.lastMessageMine()) {
                                RiftIcons.draw(g, friend.lastMessageRead() ? RiftIcons.Icon.CHECK_DOUBLE : RiftIcons.Icon.CHECK,
                                        tmX - checkWidth, curY + 4,
                                        friend.lastMessageRead() ? accent : RiftUiTextures.TEXT_SUBTLE);
                            }
                        }

                        // Bottom row: subtitle + unread badge
                        int badgeW = friend.unreadCount() > 0 ? 20 : 0;
                        int botAvailW = Math.max(20, rowW - 38 - badgeW);
                        String subtitle;
                        int subColor = RiftUiTextures.TEXT_MUTED;
                        String savedDraft = ctx.chatDraftsByPeer.get(friend.id());
                        if (friend.typing()) {
                            subtitle = Component.translatable("riftcompanion.chats.typing").getString();
                            subColor = accent;
                        } else if (savedDraft != null && !savedDraft.isBlank()) {
                            subtitle = Component.translatable("riftcompanion.chats.draft_prefix").getString() + savedDraft.trim();
                            subColor = RiftUiTextures.COLOR_DND;
                        } else if (friend.lastMessagePreview() != null && !friend.lastMessagePreview().isBlank()) {
                            String prefix = friend.lastMessageMine()
                                    ? Component.translatable("riftcompanion.chats.you_prefix").getString()
                                    : "";
                            subtitle = prefix + friend.lastMessagePreview();
                            subColor = friend.unreadCount() > 0 ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY;
                        } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank()) {
                            subtitle = friend.playingLabel();
                            subColor = accent;
                        } else if ("offline".equalsIgnoreCase(friend.presence()) && friend.lastSeenAt() != null && !friend.lastSeenAt().isBlank()) {
                            subtitle = HubContext.formatShortRelativeTime(friend.lastSeenAt(), ru);
                        } else {
                            subtitle = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
                        }
                        g.text(font, font.plainSubstrByWidth(subtitle, botAvailW), tx, curY + 18, subColor, false);

                        if (friend.unreadCount() > 0) {
                            String countStr = friend.unreadCount() > 99 ? "99+" : String.valueOf(friend.unreadCount());
                            int bw = Math.max(15, font.width(countStr) + 6);
                            int bx = sx + rowW - bw - 5;
                            int by = curY + 16;
                            RiftUiTextures.drawRect(g, bx, by, bw, 13, friend.isMuted() ? RiftUiTextures.BG_CONTROL : accent);
                            RiftUiTextures.drawTextCentered(g, font, countStr, bx, by, bw, 13,
                                    friend.isMuted() ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.contrastText(accent));
                        }

                        if (cH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(sx, cTop, rowW, cH, () -> {
                                ctx.playClick();
                                ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.CHAT);
                            }));
                        }
                    }
                    curY += HubContext.FRIEND_ROW_H;
                }
            }

            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "friends_list", ctx.sidebarX + ctx.sidebarW - 5, listTop, listH,
                    ctx.friendsScroll, maxScroll, totalContentH, mx, my, val -> ctx.friendsScroll = val);
        }

        // --- Main Island Content ---
        switch (ctx.socialMode) {
            case DISCOVER -> renderDiscoverMain(ctx, g, mx, my);
            case MY_PROFILE -> ProfileView.renderMyProfile(ctx, g, mx, my);
            case FRIEND_PROFILE -> {
                CompanionState.FriendInfo selected = ctx.state.findFriend(ctx.selectedPeerId);
                if (selected != null) ProfileView.renderFriendProfile(ctx, g, selected, mx, my);
                else ChatView.renderEmpty(ctx, g);
            }
            case CHAT -> {
                CompanionState.FriendInfo selected = ctx.state.findFriend(ctx.selectedPeerId);
                if (selected != null) ChatView.render(ctx, g, selected, mx, my);
                else ChatView.renderEmpty(ctx, g);
            }
        }
    }

    private static void renderDiscoverMain(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;

        // Header + Copy My Tag button
        RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.discover.title"),
                x, ctx.islandY, HubContext.HEADER_H, RiftUiTextures.TEXT_PRIMARY);
        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ctx.islandY + HubContext.HEADER_H, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        String myName = ctx.resolveOwnUsername(ctx.state.getSnapshot().me());
        String tagTxt = Component.translatable("riftcompanion.discover.my_tag", myName).getString();
        int tagW = font.width(tagTxt) + 22;
        int tagX = x + w - tagW;
        int tagY = ctx.islandY + (HubContext.HEADER_H - 19) / 2;
        boolean tagHov = !overlayOpen && ctx.isInRect(mx, my, tagX, tagY, tagW, 19);
        RiftUiTextures.drawButtonBox(g, tagX, tagY, tagW, 19, false, true, tagHov, accent);
        RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.COPY, tagTxt, 3, tagX, tagY, tagW, 19,
                tagHov ? accent : RiftUiTextures.TEXT_MUTED,
                tagHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.dynamicHitRects.add(new HubContext.HitRect(tagX, tagY, tagW, 19, () -> {
            ctx.playClick();
            ctx.copyToClipboard(myName, "riftcompanion.discover.copied");
        }));

        // Recessed search input frame
        boolean focused = ctx.discoverBox != null && ctx.discoverBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.discoverBoxX, ctx.discoverBoxY, ctx.discoverBoxW, ctx.discoverBoxH, focused, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, ctx.discoverBoxX + 4, ctx.discoverBoxY, 15, ctx.discoverBoxH,
                focused ? accent : RiftUiTextures.TEXT_MUTED);

        int listTop = ctx.discoverBoxY + ctx.discoverBoxH + 10;
        int listBottom = ctx.islandY + ctx.islandH - 10;
        int listH = Math.max(20, listBottom - listTop);
        List<CompanionState.FriendInfo> results = ctx.state.getDiscoverResults(ctx.discoverSearchQuery);
        List<CompanionState.FriendInfo> incoming = ctx.discoverSearchQuery.isBlank() ? ctx.state.getIncomingRequests() : List.of();

        if (results.isEmpty() && incoming.isEmpty()) {
            RiftUiTextures.drawCenteredText(g, font, Component.translatable("riftcompanion.discover.empty"),
                    ctx.mainX + ctx.mainW / 2, listTop + 36, RiftUiTextures.TEXT_MUTED);
            return;
        }

        int cols = 2;
        int gap = 7;
        int cardH = 74;
        int incomingH = incoming.isEmpty() ? 0 : (14 + incoming.size() * 34 + 8);
        int gridRows = (results.size() + cols - 1) / cols;
        int contentH = incomingH + (results.isEmpty() ? 0 : (14 + gridRows * (cardH + gap)));
        int maxScroll = Math.max(0, contentH - listH);
        ctx.discoverScroll = Math.clamp(ctx.discoverScroll, 0, maxScroll);
        int innerW = w - (maxScroll > 0 ? 7 : 0);
        int cardW = (innerW - gap) / cols;

        g.enableScissor(x - 2, listTop, x + w + 2, listBottom);
        int curY = listTop - ctx.discoverScroll;

        // Incoming requests section
        if (!incoming.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.chats.section_requests").getString() + " · " + incoming.size(),
                    x, curY + 2, accent, false);
            curY += 14;
            for (CompanionState.FriendInfo req : incoming) {
                int rh = 30;
                if (curY + rh >= listTop && curY <= listBottom) {
                    int cTop = Math.max(curY, listTop);
                    int cH = Math.min(curY + rh, listBottom) - cTop;
                    int bg = RiftUiTextures.blend(RiftUiTextures.BG_CARD, accent, 0.08F);
                    RiftUiTextures.drawPanel(g, x, curY, innerW, rh, bg, RiftUiTextures.withAlpha(accent, 0x45));
                    ctx.drawAvatar(g, req.parsedUuid(), req.username(), req.customAvatarUrl(), x + 6, curY + 6, 18, req.presence(), bg);
                    RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(req.username(), innerW - 110),
                            x + 30, curY, rh, RiftUiTextures.TEXT_PRIMARY);

                    int decX = x + innerW - 22;
                    int accW = font.width(Component.translatable("riftcompanion.requests.accept")) + 14;
                    int accX = decX - accW - 4;
                    int by = curY + 6;
                    boolean accHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, accX, cTop, accW, Math.min(17, cH));
                    RiftUiTextures.drawButtonBox(g, accX, by, accW, 17, true, true, accHov, accent);
                    RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.requests.accept"),
                            accX, by, accW, 17, RiftUiTextures.contrastText(accent));
                    boolean decHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, decX, cTop, 17, Math.min(17, cH));
                    RiftUiTextures.drawButtonBox(g, decX, by, 17, 17, false, true, decHov, accent);
                    RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, decX, by, 17, 17, RiftUiTextures.TEXT_SECONDARY);

                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(x, cTop, accX - x - 4, cH, () -> {
                            ctx.playClick();
                            ctx.profileTab = HubContext.ProfileTab.WALL;
                            ctx.screen.selectFriend(req.id(), HubContext.SocialMode.FRIEND_PROFILE);
                        }));
                        ctx.dynamicHitRects.add(new HubContext.HitRect(accX, cTop, accW, cH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(req.id(), "accept");
                        }));
                        ctx.dynamicHitRects.add(new HubContext.HitRect(decX, cTop, 17, cH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(req.id(), "decline");
                        }));
                    }
                }
                curY += 34;
            }
            curY += 8;
        }

        // 2-Column Banner Player Cards (clicking card opens player profile!)
        if (!results.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.chats.heading").getString().toUpperCase(Locale.ROOT) + " · " + results.size(),
                    x, curY + 2, RiftUiTextures.TEXT_MUTED, false);
            curY += 14;

            for (int i = 0; i < results.size(); i++) {
                CompanionState.FriendInfo player = results.get(i);
                int row = i / cols;
                int col = i % cols;
                int cx = x + col * (cardW + gap);
                int cy = curY + row * (cardH + gap);
                if (cy + cardH < listTop || cy > listBottom) continue;

                int cTop = Math.max(cy, listTop);
                int cH = Math.min(cy + cardH, listBottom) - cTop;
                boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cx, cTop, cardW, cH);
                RiftUiTextures.drawPanel(g, cx, cy, cardW, cardH,
                        cardHov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD,
                        cardHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);

                // Mini banner strip
                int bH = 22;
                g.fillGradient(cx + 1, cy + 1, cx + cardW - 1, cy + bH + 1,
                        RiftUiTextures.withAlpha(player.bannerArgb(), 0xCC),
                        RiftUiTextures.withAlpha(player.bannerArgb(), 0x18));

                // Overlapping avatar
                ctx.drawAvatar(g, player.parsedUuid(), player.username(), player.customAvatarUrl(),
                        cx + 8, cy + 12, 22, player.presence(),
                        cardHov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);

                // Action button top-right below banner
                boolean outgoing = player.isOutgoingRequest();
                String actLabel = Component.translatable(outgoing
                        ? "riftcompanion.discover.cancel_req"
                        : "riftcompanion.discover.add").getString();
                int btnH = 17;
                int btnW = Math.max(46, font.width(actLabel) + 14);
                int btnX = cx + cardW - btnW - 7;
                int btnY = cy + 16;
                int bcTop = Math.max(btnY, listTop);
                int bcH = Math.min(btnY + btnH, listBottom) - bcTop;
                boolean bHov = !overlayOpen && bcH > 0 && ctx.isInRect(mx, my, btnX, bcTop, btnW, bcH);
                RiftUiTextures.drawButtonBox(g, btnX, btnY, btnW, btnH, !outgoing, true, bHov, accent);
                RiftUiTextures.drawTextCentered(g, font, actLabel, btnX, btnY, btnW, btnH,
                        !outgoing ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SECONDARY);

                // Username + bio/status
                g.text(font, font.plainSubstrByWidth(player.username(), cardW - 16), cx + 8, cy + 39, RiftUiTextures.TEXT_PRIMARY, false);
                String sub = (player.bio() != null && !player.bio().isBlank())
                        ? player.bio()
                        : (player.playingLabel() != null && !player.playingLabel().isBlank()
                                ? player.playingLabel()
                                : Component.translatable(RiftUiTextures.presenceKey(player.presence())).getString());
                g.text(font, font.plainSubstrByWidth(sub, cardW - 16), cx + 8, cy + 51, RiftUiTextures.TEXT_MUTED, false);

                if (cH > 0) {
                    // Card click opens profile; button click added AFTER so it takes hit-test priority
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, cardW, cH, () -> {
                        ctx.playClick();
                        ctx.profileTab = HubContext.ProfileTab.WALL;
                        ctx.profileFriendsExpanded = false;
                        ctx.screen.selectFriend(player.id(), HubContext.SocialMode.FRIEND_PROFILE);
                    }));
                }
                if (bcH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(btnX, bcTop, btnW, bcH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) {
                            ctx.ipc.friendAction(player.id(), outgoing ? "cancel" : "send_request");
                        }
                    }));
                }
            }
        }
        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "discover_list", x + w - 4, listTop, listH,
                ctx.discoverScroll, maxScroll, contentH, mx, my, val -> ctx.discoverScroll = val);
    }
}
