package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Social section matching Rift Launcher:
 * - Compact single-row sidebar header (own profile + morphing search + friends button with badge)
 * - Borderless chat list with right-click context menu targets
 * - Unified Friends & Discover directory with pill filters and dissolving-banner player cards
 */
final class SocialPanel {
    private SocialPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();
        int pad = 7;
        int innerW = ctx.sidebarW - pad * 2;
        int sx = ctx.sidebarX + pad;

        // Smooth morphing animation for sidebar search capsule
        long nowMs = System.currentTimeMillis();
        float dtSec = ctx.sidebarSearchLastFrameMs == 0L
                ? 0.016F
                : Math.min(0.05F, Math.max(0.001F, (nowMs - ctx.sidebarSearchLastFrameMs) / 1000.0F));
        ctx.sidebarSearchLastFrameMs = nowMs;
        float targetAnim = ctx.sidebarSearchOpen ? 1.0F : 0.0F;
        if (ctx.sidebarSearchAnim < targetAnim) {
            ctx.sidebarSearchAnim = Math.min(1.0F, ctx.sidebarSearchAnim + dtSec * 6.5F);
        } else if (ctx.sidebarSearchAnim > targetAnim) {
            ctx.sidebarSearchAnim = Math.max(0.0F, ctx.sidebarSearchAnim - dtSec * 7.2F);
        }
        float easedSearch = 1.0F - (float) Math.pow(1.0F - ctx.sidebarSearchAnim, 3.0);

        // 1. Compact single-row sidebar header (y = islandY + 6, h = 26)
        int headerY = ctx.islandY + 6;
        int headerH = 26;
        int actSize = 20;
        int actY = headerY + (headerH - actSize) / 2;
        int friendsBtnX = sx + innerW - actSize;
        int searchBtnX = friendsBtnX - actSize - 2;

        List<CompanionState.FriendInfo> incoming = ctx.state.getIncomingRequests();
        List<CompanionState.FriendInfo> friends = ctx.state.getSortedFriends(ctx.friendSearchQuery);

        if (easedSearch < 0.85F) {
            // Left: Own profile button (20x20 avatar + username)
            CompanionState.MeInfo me = ctx.state.getSnapshot().me();
            String myName = ctx.resolveOwnUsername(me);
            UUID myUuid = ctx.resolveOwnUuid(me, myName);
            int profW = Math.max(40, searchBtnX - sx - 4);
            boolean myProfActive = ctx.socialMode == HubContext.SocialMode.MY_PROFILE;
            boolean profHov = !overlayOpen && !ctx.sidebarSearchOpen && ctx.isInRect(mx, my, sx, headerY, profW, headerH);
            int profBg = myProfActive ? t.bgRowSelected() : (profHov ? t.bgRowHover() : 0);
            if (profBg != 0) {
                RiftUiTextures.drawRoundedRect(g, sx, headerY, profW, headerH, 1, profBg);
            }
            ctx.drawAvatar(g, myUuid, myName, me.customAvatarUrl(), sx + 3, headerY + 3, 20,
                    me.presence(), profBg != 0 ? profBg : t.bgPanel());
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(myName, Math.max(16, profW - 30)),
                    sx + 27, headerY, headerH, t.textPrimary());
            if (!ctx.sidebarSearchOpen) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(sx, headerY, profW, headerH, () -> {
                    ctx.playClick();
                    ctx.screen.openMyProfile();
                }));
            }

            // Right: Friends directory ghost button (+ incoming badge)
            boolean friendsActive = ctx.socialMode == HubContext.SocialMode.FRIENDS
                    || ctx.socialMode == HubContext.SocialMode.DISCOVER;
            boolean frHov = !overlayOpen && !ctx.sidebarSearchOpen && ctx.isInRect(mx, my, friendsBtnX, actY, actSize, actSize);
            int frBg = friendsActive ? t.bgRowSelected() : (frHov ? t.inkHover() : 0);
            if (frBg != 0) {
                RiftUiTextures.drawRoundedRect(g, friendsBtnX, actY, actSize, actSize, 1, frBg);
            }
            RiftIcons.drawCentered(g, RiftIcons.Icon.PLAYERS, friendsBtnX, actY, actSize, actSize,
                    (friendsActive || frHov) ? t.textPrimary() : t.textMuted());
            if (!incoming.isEmpty()) {
                String cnt = incoming.size() > 9 ? "9+" : String.valueOf(incoming.size());
                int bw = Math.max(11, font.width(cnt) + 4);
                int bh = 10;
                int bx = friendsBtnX + actSize - bw + 2;
                int by = actY - 2;
                RiftUiTextures.drawRoundedRect(g, bx - 1, by - 1, bw + 2, bh + 2, 1, t.bgPanel());
                RiftUiTextures.drawRoundedRect(g, bx, by, bw, bh, 1, t.toneInfo());
                RiftUiTextures.drawTextCentered(g, font, cnt, bx, by, bw, bh, t.onInfo());
            }
            if (frHov) {
                ctx.pendingTooltip = Component.translatable("riftcompanion.friends.title");
            }
            if (!ctx.sidebarSearchOpen) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(friendsBtnX, actY, actSize, actSize, () -> {
                    ctx.playClick();
                    ctx.screen.openFriendsMode();
                }));
            }
        }

        // Morphing search trigger / expanding capsule
        if (ctx.sidebarSearchOpen || easedSearch > 0.05F) {
            int closedW = actSize;
            int closedX = searchBtnX;
            int openX = sx;
            int openW = innerW;
            int curX = Math.round(closedX + (openX - closedX) * easedSearch);
            int curW = Math.round(closedW + (openW - closedW) * easedSearch);
            int capH = 22;
            int capY = headerY + (headerH - capH) / 2;

            ctx.searchBoxX = curX;
            ctx.searchBoxY = capY;
            ctx.searchBoxW = curW;
            ctx.searchBoxH = capH;

            boolean focused = ctx.searchBox != null && ctx.searchBox.isFocused();
            RiftUiTextures.drawInputBox(g, curX, capY, curW, capH, focused);
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, curX + 2, capY, 16, capH,
                    focused ? t.textPrimary() : t.textMuted());

            if (ctx.searchBox != null) {
                boolean showInput = ctx.sidebarSearchOpen && easedSearch > 0.65F;
                ctx.searchBox.visible = showInput;
                if (showInput) {
                    ctx.searchBox.setX(curX + 18);
                    ctx.searchBox.setY(RiftUiTextures.centerTextY(capY, capH));
                    ctx.searchBox.setWidth(Math.max(24, curW - 38));

                    int closeX = curX + curW - 18;
                    boolean cHov = !overlayOpen && ctx.isInRect(mx, my, closeX, capY + 2, 16, capH - 4);
                    if (cHov) RiftUiTextures.drawRoundedRect(g, closeX, capY + 2, 16, capH - 4, 1, t.inkHover());
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, closeX, capY, 16, capH,
                            cHov ? t.textPrimary() : t.textMuted());
                    ctx.dynamicHitRects.add(new HubContext.HitRect(closeX, capY, 18, capH, () -> {
                        ctx.playClick();
                        ctx.sidebarSearchOpen = false;
                        ctx.friendSearchQuery = "";
                        ctx.friendsScroll = 0;
                        ctx.searchBox.setValue("");
                        ctx.searchBox.visible = false;
                        ctx.screen.setFocused(null);
                    }));
                }
            }
        } else {
            if (ctx.searchBox != null) ctx.searchBox.visible = false;
            boolean srHov = !overlayOpen && ctx.isInRect(mx, my, searchBtnX, actY, actSize, actSize);
            if (srHov) {
                RiftUiTextures.drawRoundedRect(g, searchBtnX, actY, actSize, actSize, 1, t.inkHover());
            }
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, searchBtnX, actY, actSize, actSize,
                    srHov ? t.textPrimary() : t.textMuted());
            if (srHov) {
                ctx.pendingTooltip = Component.translatable("riftcompanion.chats.search");
            }
            ctx.dynamicHitRects.add(new HubContext.HitRect(searchBtnX, actY, actSize, actSize, () -> {
                ctx.playClick();
                ctx.sidebarSearchOpen = true;
                if (ctx.searchBox != null) {
                    ctx.searchBox.visible = true;
                    ctx.screen.setFocused(ctx.searchBox);
                }
            }));
        }

        // Subtle divider under sidebar header
        RiftUiTextures.drawHorizontalLine(g, sx, headerY + headerH + 3, innerW, t.borderSubtle());

        // Optional offline/reconnecting footer
        boolean showOfflineFooter = ctx.state.getConnectionStatus() != CompanionState.ConnectionStatus.CONNECTED;
        int footerReserve = showOfflineFooter ? 20 : 6;
        int listTop = ctx.islandY + 39;
        int listBottom = ctx.islandY + ctx.islandH - footerReserve;

        if (showOfflineFooter) {
            int fy = listBottom + 3;
            RiftUiTextures.drawHorizontalLine(g, sx, listBottom, innerW, t.borderSubtle());
            String stKey = switch (ctx.state.getConnectionStatus()) {
                case CONNECTING -> "riftcompanion.status.connecting";
                case DISCONNECTED -> "riftcompanion.status.disconnected";
                default -> "riftcompanion.status.standalone";
            };
            int dotCol = ctx.state.getConnectionStatus() == CompanionState.ConnectionStatus.CONNECTING
                    ? t.toneWarnIcon()
                    : t.toneDangerIcon();
            RiftUiTextures.drawDot(g, sx + 2, fy + 4, 5, dotCol);
            g.text(font, Component.translatable(stKey), sx + 11, fy + 3, t.textMuted(), false);
        }

        // 2. Borderless chats list
        if (friends.isEmpty()) {
            int cy = listTop + 28;
            RiftUiTextures.drawCenteredText(g, font,
                    Component.translatable(ctx.friendSearchQuery.isBlank()
                            ? "riftcompanion.chats.empty_friends"
                            : "riftcompanion.discover.empty"),
                    sx + innerW / 2, cy, t.textMuted());
            if (ctx.friendSearchQuery.isBlank()) {
                int obW = Math.min(innerW - 12, 118);
                int obX = sx + (innerW - obW) / 2;
                int obY = cy + 16;
                boolean obHov = !overlayOpen && ctx.isInRect(mx, my, obX, obY, obW, 19);
                RiftUiTextures.drawButtonBox(g, obX, obY, obW, 19, true, true, obHov);
                String findTxt = font.plainSubstrByWidth(Component.translatable("riftcompanion.discover.title").getString(), obW - 8);
                RiftUiTextures.drawTextCentered(g, font, findTxt, obX, obY, obW, 19, t.onAccent());
                ctx.dynamicHitRects.add(new HubContext.HitRect(obX, obY, obW, 19, () -> {
                    ctx.playClick();
                    ctx.screen.openDiscoverMode();
                }));
            }
        } else {
            int rowH = 34;
            int rowStep = 36;
            int totalContentH = friends.size() * rowStep;
            int listH = Math.max(10, listBottom - listTop);
            int maxScroll = Math.max(0, totalContentH - listH);
            ctx.friendsScroll = Math.clamp(ctx.friendsScroll, 0, maxScroll);
            int rowW = maxScroll > 0 ? innerW - 6 : innerW;

            g.enableScissor(ctx.sidebarX + 2, listTop, ctx.sidebarX + ctx.sidebarW - 2, listBottom);
            int curY = listTop - ctx.friendsScroll;

            for (CompanionState.FriendInfo friend : friends) {
                if (curY + rowH >= listTop && curY <= listBottom) {
                    boolean isSelected = (ctx.socialMode == HubContext.SocialMode.CHAT || ctx.socialMode == HubContext.SocialMode.FRIEND_PROFILE)
                            && friend.id().equals(ctx.selectedPeerId);
                    int cTop = Math.max(curY, listTop);
                    int cH = Math.min(curY + rowH, listBottom) - cTop;
                    boolean isHovered = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, sx, cTop, rowW, cH);

                    int rowBg = isSelected ? t.bgRowSelected() : (isHovered ? t.bgRowHover() : 0);
                    if (rowBg != 0) {
                        RiftUiTextures.drawRoundedRect(g, sx, curY, rowW, rowH, 1, rowBg);
                    }
                    int avatarCutout = rowBg != 0 ? rowBg : t.bgPanel();

                    ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                            sx + 5, curY + 6, 22, friend.presence(), avatarCutout);

                    int tx = sx + 32;

                    // Top row: username + fav/mute | message time
                    String listTime = HubContext.formatChatListTime(friend.lastMessageAt(), ru);
                    int timeW = listTime.isEmpty() ? 0 : font.width(listTime) + 4;
                    int iconsReserve = (friend.isFavorite() ? RiftIcons.Icon.STAR_FILLED.compactSize() + 1 : 0)
                            + (friend.isMuted() ? RiftIcons.Icon.BELL_OFF.compactSize() + 1 : 0);
                    int topAvailW = Math.max(20, rowW - 36 - timeW - iconsReserve);
                    String name = font.plainSubstrByWidth(friend.username(), Math.max(16, topAvailW));
                    g.text(font, name, tx, curY + 6, t.textPrimary(), false);

                    int iconCursorX = tx + font.width(name) + 3;
                    if (friend.isFavorite()) {
                        RiftIcons.drawCompact(g, RiftIcons.Icon.STAR_FILLED, iconCursorX, curY + 4, t.toneWarnIcon());
                        iconCursorX += RiftIcons.Icon.STAR_FILLED.compactSize() + 1;
                    }
                    if (friend.isMuted()) {
                        RiftIcons.drawCompact(g, RiftIcons.Icon.BELL_OFF, iconCursorX, curY + 5, t.textSubtle());
                    }

                    if (!listTime.isEmpty()) {
                        int tmX = sx + rowW - 5 - font.width(listTime);
                        g.text(font, listTime, tmX, curY + 6, t.textMuted(), false);
                    }

                    // Bottom row: subtitle + unread badge OR read receipt
                    String savedDraft = ctx.chatDraftsByPeer.get(friend.id());
                    boolean hasDraft = savedDraft != null && !savedDraft.isBlank();
                    boolean showReceipt = friend.unreadCount() == 0
                            && friend.lastMessageMine()
                            && friend.lastMessageAt() != null
                            && !friend.lastMessageAt().isBlank()
                            && !friend.typing()
                            && !hasDraft;
                    int rightReserve = friend.unreadCount() > 0 ? 20 : (showReceipt ? 15 : 4);
                    int botAvailW = Math.max(20, rowW - 36 - rightReserve);

                    if (friend.typing()) {
                        String typ = font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.typing").getString(), botAvailW);
                        g.text(font, typ, tx, curY + 18, t.toneInfo(), false);
                    } else if (hasDraft) {
                        String pref = Component.translatable("riftcompanion.chats.draft_prefix").getString();
                        int prefW = font.width(pref);
                        g.text(font, font.plainSubstrByWidth(pref, botAvailW), tx, curY + 18, t.toneDanger(), false);
                        if (botAvailW > prefW + 4) {
                            g.text(font, font.plainSubstrByWidth(savedDraft.trim(), botAvailW - prefW), tx + prefW, curY + 18, t.textSecondary(), false);
                        }
                    } else if (friend.lastMessagePreview() != null && !friend.lastMessagePreview().isBlank()) {
                        int subCol = friend.unreadCount() > 0 ? t.textPrimary() : t.textMuted();
                        g.text(font, font.plainSubstrByWidth(friend.lastMessagePreview(), botAvailW), tx, curY + 18, subCol, false);
                    } else if ("offline".equalsIgnoreCase(friend.presence()) && friend.lastSeenAt() != null && !friend.lastSeenAt().isBlank()) {
                        g.text(font, font.plainSubstrByWidth(HubContext.formatShortRelativeTime(friend.lastSeenAt(), ru), botAvailW),
                                tx, curY + 18, t.textMuted(), false);
                    } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank() && "in_game".equalsIgnoreCase(friend.presence())) {
                        String game = friend.playingLabel().split("·")[0].trim();
                        g.text(font, font.plainSubstrByWidth(game, botAvailW), tx, curY + 18, t.toneInfo(), false);
                    } else {
                        String statusTxt = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
                        g.text(font, font.plainSubstrByWidth(statusTxt, botAvailW),
                                tx, curY + 18, RiftUiTextures.presenceTextColor(friend.presence()), false);
                    }

                    if (friend.unreadCount() > 0) {
                        String countStr = friend.unreadCount() > 99 ? "99+" : String.valueOf(friend.unreadCount());
                        int bw = Math.max(14, font.width(countStr) + 6);
                        int bx = sx + rowW - bw - 5;
                        int by = curY + 16;
                        int bBg = friend.isMuted() ? t.bgSelected() : t.toneInfo();
                        int bFg = friend.isMuted() ? t.textSecondary() : t.onInfo();
                        RiftUiTextures.drawRoundedRect(g, bx, by, bw, 12, 1, bBg);
                        RiftUiTextures.drawTextCentered(g, font, countStr, bx, by, bw, 12, bFg);
                    } else if (showReceipt) {
                        RiftIcons.drawCompact(g, friend.lastMessageRead() ? RiftIcons.Icon.CHECK_DOUBLE : RiftIcons.Icon.CHECK,
                                sx + rowW - 14, curY + 17,
                                friend.lastMessageRead() ? t.receiptRead() : t.textMuted());
                    }

                    if (cH > 0) {
                        ctx.sidebarFriendTargets.add(new HubContext.SidebarFriendTarget(friend.id(), sx, cTop, rowW, cH));
                        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, cTop, rowW, cH, () -> {
                            ctx.playClick();
                            ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.CHAT);
                        }));
                    }
                }
                curY += rowStep;
            }

            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "friends_list", ctx.sidebarX + ctx.sidebarW - 5, listTop, listH,
                    ctx.friendsScroll, maxScroll, totalContentH, mx, my, val -> ctx.friendsScroll = val);
        }

        // --- Main Island Content ---
        switch (ctx.socialMode) {
            case FRIENDS -> renderDirectoryMain(ctx, g, false, mx, my);
            case DISCOVER -> renderDirectoryMain(ctx, g, true, mx, my);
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

    private static void renderDirectoryMain(HubContext ctx, GuiGraphicsExtractor g, boolean adding, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;

        // Header
        if (adding) {
            int backW = 19;
            int backY = ctx.islandY + (HubContext.HEADER_H - 19) / 2;
            boolean bHov = !overlayOpen && ctx.isInRect(mx, my, x, backY, backW, 19);
            RiftUiTextures.drawStyledButton(g, x, backY, backW, 19, RiftUiTextures.ButtonStyle.GHOST, true, bHov);
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.BACK, x, backY, backW, 19, bHov ? t.textPrimary() : t.textSecondary());
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, backY, backW, 19, () -> {
                ctx.playClick();
                ctx.screen.openFriendsMode();
            }));

            RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.discover.title"),
                    x + 23, ctx.islandY, HubContext.HEADER_H, t.textPrimary());

            String myName = ctx.resolveOwnUsername(ctx.state.getSnapshot().me());
            String tagTxt = Component.translatable("riftcompanion.discover.my_tag", myName).getString();
            int tagW = font.width(tagTxt) + 22;
            int tagX = x + w - tagW;
            boolean tagHov = !overlayOpen && ctx.isInRect(mx, my, tagX, backY, tagW, 19);
            RiftUiTextures.drawStyledButton(g, tagX, backY, tagW, 19, RiftUiTextures.ButtonStyle.SECONDARY, true, tagHov);
            RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.COPY, tagTxt, 3, tagX, backY, tagW, 19,
                    tagHov ? t.textPrimary() : t.textMuted(),
                    tagHov ? t.textPrimary() : t.textSecondary());
            ctx.dynamicHitRects.add(new HubContext.HitRect(tagX, backY, tagW, 19, () -> {
                ctx.playClick();
                ctx.copyToClipboard(myName, "riftcompanion.discover.copied");
            }));
        } else {
            RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.friends.title"),
                    x, ctx.islandY, HubContext.HEADER_H, t.textPrimary());

            String addLbl = Component.translatable("riftcompanion.friends.add_btn").getString();
            int addW = font.width(addLbl) + 22;
            int addX = x + w - addW;
            int addY = ctx.islandY + (HubContext.HEADER_H - 19) / 2;
            boolean addHov = !overlayOpen && ctx.isInRect(mx, my, addX, addY, addW, 19);
            RiftUiTextures.drawButtonBox(g, addX, addY, addW, 19, true, true, addHov);
            RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.USER_PLUS, addLbl, 3, addX, addY, addW, 19,
                    t.onAccent(), t.onAccent());
            ctx.dynamicHitRects.add(new HubContext.HitRect(addX, addY, addW, 19, () -> {
                ctx.playClick();
                ctx.screen.openDiscoverMode();
            }));
        }

        // Borderless recessed search box
        boolean focused = ctx.discoverBox != null && ctx.discoverBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.discoverBoxX, ctx.discoverBoxY, ctx.discoverBoxW, ctx.discoverBoxH, focused);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, ctx.discoverBoxX + 3, ctx.discoverBoxY, 15, ctx.discoverBoxH,
                focused ? t.textPrimary() : t.textMuted());

        int listTop = ctx.discoverBoxY + ctx.discoverBoxH + 8;

        // Filter segmented track for Friends directory
        if (!adding) {
            HubContext.FriendFilter[] filters = HubContext.FriendFilter.values();
            String[] keys = {
                    "riftcompanion.friends.filter_all",
                    "riftcompanion.friends.filter_online",
                    "riftcompanion.friends.filter_in_game",
                    "riftcompanion.friends.filter_favorite"
            };
            int trackH = 19;
            int trackPad = 2;
            int totalTrackW = trackPad * 2;
            int[] segWidths = new int[filters.length];
            String[] labels = new String[filters.length];
            for (int i = 0; i < filters.length; i++) {
                labels[i] = Component.translatable(keys[i]).getString();
                segWidths[i] = font.width(labels[i]) + 12;
                totalTrackW += segWidths[i];
            }
            RiftUiTextures.drawRoundedRect(g, x, listTop, Math.min(w, totalTrackW), trackH, 1, t.bgRecessed());
            int fx = x + trackPad;
            for (int i = 0; i < filters.length; i++) {
                HubContext.FriendFilter f = filters[i];
                int sw = segWidths[i];
                if (fx + sw > x + w - 2) break;
                boolean active = ctx.friendFilter == f;
                boolean hov = !overlayOpen && ctx.isInRect(mx, my, fx, listTop + 2, sw, trackH - 4);
                if (active) {
                    RiftUiTextures.drawRoundedRect(g, fx, listTop + 2, sw, trackH - 4, 1, t.bgSelected());
                } else if (hov) {
                    RiftUiTextures.drawRoundedRect(g, fx, listTop + 2, sw, trackH - 4, 1, t.inkSubtle());
                }
                RiftUiTextures.drawTextCentered(g, font, labels[i], fx, listTop + 2, sw, trackH - 4,
                        active ? t.textPrimary() : (hov ? t.textSecondary() : t.textMuted()));
                ctx.dynamicHitRects.add(new HubContext.HitRect(fx, listTop + 2, sw, trackH - 4, () -> {
                    ctx.playClick();
                    ctx.friendFilter = f;
                    ctx.discoverScroll = 0;
                }));
                fx += sw;
            }
            listTop += trackH + 8;
        }

        int listBottom = ctx.islandY + ctx.islandH - 10;
        int listH = Math.max(20, listBottom - listTop);
        String q = ctx.discoverSearchQuery == null ? "" : ctx.discoverSearchQuery.trim().toLowerCase(Locale.ROOT);

        List<CompanionState.FriendInfo> incoming = (!adding && ctx.friendFilter == HubContext.FriendFilter.ALL)
                ? ctx.state.getIncomingRequests().stream()
                        .filter(p -> q.isEmpty() || p.username().toLowerCase(Locale.ROOT).contains(q))
                        .toList()
                : List.of();

        List<CompanionState.FriendInfo> results;
        if (adding) {
            results = ctx.state.getDiscoverResults(ctx.discoverSearchQuery);
        } else {
            results = new ArrayList<>();
            for (CompanionState.FriendInfo f : ctx.state.getSortedFriends(ctx.discoverSearchQuery)) {
                boolean match = switch (ctx.friendFilter) {
                    case ALL -> true;
                    case ONLINE -> !"offline".equalsIgnoreCase(f.presence());
                    case IN_GAME -> "in_game".equalsIgnoreCase(f.presence());
                    case FAVORITE -> f.isFavorite();
                };
                if (match) results.add(f);
            }
        }

        if (results.isEmpty() && incoming.isEmpty()) {
            RiftUiTextures.drawCenteredText(g, font,
                    Component.translatable(adding ? "riftcompanion.discover.empty" : "riftcompanion.friends.empty"),
                    ctx.mainX + ctx.mainW / 2, listTop + 34, t.textMuted());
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
                    x + 2, curY + 2, t.textMuted(), false);
            curY += 14;
            for (CompanionState.FriendInfo req : incoming) {
                int rh = 30;
                if (curY + rh >= listTop && curY <= listBottom) {
                    int cTop = Math.max(curY, listTop);
                    int cH = Math.min(curY + rh, listBottom) - cTop;
                    boolean rowHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, x, cTop, innerW - 44, cH);
                    int bg = rowHov ? t.bgCardHover() : t.bgCard();
                    RiftUiTextures.drawRoundedRect(g, x, curY, innerW, rh, 2, bg);
                    ctx.drawAvatar(g, req.parsedUuid(), req.username(), req.customAvatarUrl(), x + 6, curY + 6, 18, req.presence(), bg);
                    RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(req.username(), innerW - 110),
                            x + 30, curY, rh, t.textPrimary());

                    int decX = x + innerW - 23;
                    int accX = decX - 21;
                    int by = curY + 6;
                    boolean accHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, accX, cTop, 17, Math.min(17, cH));
                    RiftUiTextures.drawButtonBox(g, accX, by, 17, 17, true, true, accHov);
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CHECK, accX, by, 17, 17, t.onAccent());
                    boolean decHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, decX, cTop, 17, Math.min(17, cH));
                    RiftUiTextures.drawStyledButton(g, decX, by, 17, 17, RiftUiTextures.ButtonStyle.GHOST, true, decHov);
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, decX, by, 17, 17, decHov ? t.textPrimary() : t.textMuted());

                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(x, cTop, accX - x - 4, cH, () -> {
                            ctx.playClick();
                            ctx.profileTab = HubContext.ProfileTab.WALL;
                            ctx.screen.selectFriend(req.id(), HubContext.SocialMode.FRIEND_PROFILE);
                        }));
                        ctx.dynamicHitRects.add(new HubContext.HitRect(accX, cTop, 17, cH, () -> {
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

        // 2-Column Borderless Dissolving-Banner Player Cards
        if (!results.isEmpty()) {
            String sectionTitle = Component.translatable(adding ? "riftcompanion.chats.heading" : "riftcompanion.friends.title").getString();
            g.text(font, sectionTitle + " · " + results.size(), x + 2, curY + 2, t.textMuted(), false);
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
                int cardBg = cardHov ? t.bgCardHover() : t.bgCard();
                RiftUiTextures.drawRoundedRect(g, cx, cy, cardW, cardH, 2, cardBg);

                // Softly dissolving banner inside card (zero hard bottom seam)
                RiftUiTextures.drawDissolvingBanner(g, cx, cy, cardW, 20, 14, player.bannerArgb(), cardBg, true);

                // Overlapping pixel-rounded avatar
                ctx.drawAvatar(g, player.parsedUuid(), player.username(), player.customAvatarUrl(),
                        cx + 8, cy + 12, 22, player.presence(), cardBg);

                // Action button top-right
                int btnH = 17;
                int btnY = cy + 16;
                int bcTop = Math.max(btnY, listTop);
                int bcH = Math.min(btnY + btnH, listBottom) - bcTop;

                if (!adding && player.isFriend()) {
                    String msgLbl = Component.translatable("riftcompanion.profile.message").getString();
                    int btnW = Math.max(44, font.width(msgLbl) + 12);
                    int btnX = cx + cardW - btnW - 7;
                    boolean bHov = !overlayOpen && bcH > 0 && ctx.isInRect(mx, my, btnX, bcTop, btnW, bcH);
                    RiftUiTextures.drawStyledButton(g, btnX, btnY, btnW, btnH, RiftUiTextures.ButtonStyle.SECONDARY, true, bHov);
                    RiftUiTextures.drawTextCentered(g, font, msgLbl, btnX, btnY, btnW, btnH,
                            bHov ? t.textPrimary() : t.textSecondary());
                    if (cH > 0) {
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
                            ctx.screen.selectFriend(player.id(), HubContext.SocialMode.CHAT);
                        }));
                    }
                } else {
                    boolean outgoing = player.isOutgoingRequest();
                    String actLabel = Component.translatable(outgoing
                            ? "riftcompanion.discover.cancel_req"
                            : "riftcompanion.discover.add").getString();
                    int btnW = Math.max(46, font.width(actLabel) + 12);
                    int btnX = cx + cardW - btnW - 7;
                    boolean bHov = !overlayOpen && bcH > 0 && ctx.isInRect(mx, my, btnX, bcTop, btnW, bcH);
                    RiftUiTextures.drawButtonBox(g, btnX, btnY, btnW, btnH, !outgoing, true, bHov);
                    RiftUiTextures.drawTextCentered(g, font, actLabel, btnX, btnY, btnW, btnH,
                            !outgoing ? t.onAccent() : t.textSecondary());
                    if (cH > 0) {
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

                // Username + presence/bio
                g.text(font, font.plainSubstrByWidth(player.username(), cardW - 16), cx + 8, cy + 40, t.textPrimary(), false);
                String sub;
                int subCol = t.textMuted();
                if (!adding && "in_game".equalsIgnoreCase(player.presence()) && player.playingLabel() != null && !player.playingLabel().isBlank()) {
                    sub = player.playingLabel().split("·")[0].trim();
                    subCol = t.toneInfo();
                } else if (!adding && "online".equalsIgnoreCase(player.presence())) {
                    sub = Component.translatable(RiftUiTextures.presenceKey(player.presence())).getString();
                    subCol = t.toneSuccess();
                } else if (player.bio() != null && !player.bio().isBlank()) {
                    sub = player.bio();
                } else if ("offline".equalsIgnoreCase(player.presence()) && player.lastSeenAt() != null && !player.lastSeenAt().isBlank()) {
                    sub = HubContext.formatShortRelativeTime(player.lastSeenAt(), ctx.isRussian());
                } else {
                    sub = Component.translatable(RiftUiTextures.presenceKey(player.presence())).getString();
                    subCol = RiftUiTextures.presenceTextColor(player.presence());
                }
                g.text(font, font.plainSubstrByWidth(sub, cardW - 16), cx + 8, cy + 52, subCol, false);
            }
        }
        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "discover_list", x + w - 4, listTop, listH,
                ctx.discoverScroll, maxScroll, contentH, mx, my, val -> ctx.discoverScroll = val);
    }
}
