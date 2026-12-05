package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;
import net.minecraft.util.FormattedCharSequence;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Full-featured Telegram-style direct-message chat view inside {@link RiftHubScreen}:
 * - Search bar (Ctrl/Cmd+F) + Shared Attachments drawer (Modpacks / Media) + Pinned message strip
 * - Date separators, HH:mm timestamps, edited tag, crisp pixel-art read checkmarks (no unicode glyphs)
 * - Forwarded header, clickable Reply quote (jumps & highlights), Shared Wall Post card, Server Invite card, Modpack card
 * - Inline screenshot thumbnails with click-to-zoom lightbox
 * - Emoji reaction pills + quick reaction bar + hover actions (React, Reply, Pin, Forward, Edit, Morph-Delete)
 */
final class ChatView {
    private static final int REPLY_BAR_H = 21;
    private static final int PIN_BAR_H = 21;
    private static final int SEARCH_CLOSED_W = 19;
    private static final int SEARCH_OPEN_W = 178;

    private ChatView() {}

    static void renderEmpty(HubContext ctx, GuiGraphicsExtractor g) {
        if (ctx.chatSearchBox != null) ctx.chatSearchBox.visible = false;
        int cx = ctx.mainX + ctx.mainW / 2;
        int cy = ctx.islandY + ctx.islandH / 2 - 12;
        RiftIcons.draw(g, RiftIcons.Icon.PLAYERS, cx - 11, cy - 18, 22, RiftUiTextures.TEXT_SUBTLE);
        RiftUiTextures.drawCenteredText(g, ctx.font(), Component.translatable("riftcompanion.chats.select_friend"), cx, cy + 10, RiftUiTextures.TEXT_MUTED);
    }

    static void render(HubContext ctx, GuiGraphicsExtractor g, CompanionState.FriendInfo friend, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();

        // Advance smooth morph animation for inline header search capsule (0 = icon, 1 = expanded search)
        long nowMs = System.currentTimeMillis();
        float dtSec = ctx.chatSearchLastFrameMs == 0L
                ? 0.016F
                : Math.min(0.05F, Math.max(0.001F, (nowMs - ctx.chatSearchLastFrameMs) / 1000.0F));
        ctx.chatSearchLastFrameMs = nowMs;
        float targetAnim = (ctx.chatSearchOpen && !ctx.chatAttachmentsOpen) ? 1.0F : 0.0F;
        if (ctx.chatSearchAnim < targetAnim) {
            ctx.chatSearchAnim = Math.min(1.0F, ctx.chatSearchAnim + dtSec * 6.0F);
        } else if (ctx.chatSearchAnim > targetAnim) {
            ctx.chatSearchAnim = Math.max(0.0F, ctx.chatSearchAnim - dtSec * 6.8F);
        }
        float easedSearch = 1.0F - (float) Math.pow(1.0F - ctx.chatSearchAnim, 3.0);

        List<CompanionState.ChatMessage> msgs = ctx.state.getMessagesForPeer(friend.id());

        // 1. Header bar (fixed height — search morphs inline horizontally, NEVER shifts chat feed!)
        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ctx.islandY + HubContext.HEADER_H, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        String myServer = ctx.getCurrentServerAddress();
        int rightCursor = ctx.mainX + ctx.mainW - 10;
        int btnH = 19;
        int btnY = ctx.islandY + (HubContext.HEADER_H - btnH) / 2;

        // [More (...) friend menu toggle]
        int moreX = rightCursor - 19;
        boolean moreOpen = friend.id().equals(ctx.friendMenuPeerId);
        boolean moreHov = !overlayOpen && ctx.isInRect(mx, my, moreX, btnY, 19, btnH);
        RiftUiTextures.drawPanel(g, moreX, btnY, 19, btnH,
                moreOpen ? RiftUiTextures.BG_SELECTED : (moreHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL),
                moreOpen ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MORE, moreX, btnY, 19, btnH,
                moreOpen || moreHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        if (moreHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.chats.more");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(moreX, btnY, 19, btnH, () -> {
            ctx.playClick();
            ctx.openFriendMenu(friend.id(), moreX + 19, btnY + btnH, true);
        }));
        rightCursor = moreX - 4;

        // [Attachments drawer toggle]
        int attBtnX = rightCursor - 19;
        boolean attBtnHov = !overlayOpen && ctx.isInRect(mx, my, attBtnX, btnY, 19, btnH);
        RiftUiTextures.drawPanel(g, attBtnX, btnY, 19, btnH,
                ctx.chatAttachmentsOpen ? RiftUiTextures.withAlpha(accent, 0x26) : (attBtnHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL),
                ctx.chatAttachmentsOpen ? RiftUiTextures.withAlpha(accent, 0x88) : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, attBtnX, btnY, 19, btnH,
                ctx.chatAttachmentsOpen || attBtnHov ? accent : RiftUiTextures.TEXT_SECONDARY);
        if (attBtnHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.chats.attachments");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(attBtnX, btnY, 19, btnH, () -> {
            ctx.playClick();
            ctx.chatAttachmentsOpen = !ctx.chatAttachmentsOpen;
            if (ctx.chatAttachmentsOpen) {
                ctx.chatSearchOpen = false;
                ctx.chatAttachmentsScroll = 0;
            }
            ctx.screen.syncChatSearchWidget();
        }));
        rightCursor = attBtnX - 4;

        // [Inline Morphing Search Capsule in Header — zero chat vertical shift!]
        int maxSearchW = Math.min(SEARCH_OPEN_W, Math.max(120, ctx.mainW - 190));
        int curSearchW = SEARCH_CLOSED_W + Math.round((maxSearchW - SEARCH_CLOSED_W) * easedSearch);
        int srchX = rightCursor - curSearchW;
        boolean srchActive = ctx.chatSearchOpen && !ctx.chatAttachmentsOpen;
        boolean srchHov = !overlayOpen && ctx.isInRect(mx, my, srchX, btnY, curSearchW, btnH);
        int srchBg = srchActive || easedSearch > 0.1F
                ? RiftUiTextures.BG_RECESSED
                : (srchHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL);
        int srchBorder = srchActive
                ? RiftUiTextures.withAlpha(accent, 0x99)
                : (srchHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, srchX, btnY, curSearchW, btnH, srchBg, srchBorder);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, srchX, btnY, 19, btnH,
                srchActive || srchHov ? accent : RiftUiTextures.TEXT_SECONDARY);

        if (srchActive && easedSearch > 0.72F) {
            List<String> matches = findSearchMatches(msgs, ctx.chatSearchQuery);
            boolean hasQuery = ctx.chatSearchQuery != null && !ctx.chatSearchQuery.isBlank();
            String countStr = !hasQuery
                    ? ""
                    : (matches.isEmpty() ? "0/0" : (Math.min(ctx.chatSearchIdx, matches.size() - 1) + 1) + "/" + matches.size());
            int countW = countStr.isEmpty() ? 0 : font.width(countStr) + 4;
            int navBtnsW = hasQuery ? (15 + 15 + 15 + 4) : (15 + 3);
            int inputX = srchX + 18;
            int inputW = Math.max(24, curSearchW - 18 - countW - navBtnsW - 2);

            ctx.chatSearchBoxX = srchX;
            ctx.chatSearchBoxY = btnY;
            ctx.chatSearchBoxW = 18 + inputW;
            ctx.chatSearchBoxH = btnH;
            if (ctx.chatSearchBox != null) {
                ctx.chatSearchBox.setX(inputX);
                ctx.chatSearchBox.setY(RiftUiTextures.centerTextY(btnY, btnH));
                ctx.chatSearchBox.setWidth(inputW);
                ctx.chatSearchBox.visible = true;
            }

            int ctrlX = inputX + inputW + 2;
            if (!countStr.isEmpty()) {
                RiftUiTextures.drawTextCenteredY(g, font, countStr, ctrlX, btnY, btnH, RiftUiTextures.TEXT_MUTED);
                ctrlX += countW;
            }
            if (hasQuery) {
                drawMiniHeaderIconBtn(ctx, g, ctrlX, btnY + 2, 15, 15, RiftIcons.Icon.CHEVRON_UP, !matches.isEmpty(), overlayOpen, mx, my, () -> {
                    if (!matches.isEmpty()) {
                        ctx.chatSearchIdx = (ctx.chatSearchIdx + 1) % matches.size();
                        jumpAndHighlight(ctx, matches.get(ctx.chatSearchIdx));
                    }
                });
                ctrlX += 15;
                drawMiniHeaderIconBtn(ctx, g, ctrlX, btnY + 2, 15, 15, RiftIcons.Icon.CHEVRON_DOWN, !matches.isEmpty(), overlayOpen, mx, my, () -> {
                    if (!matches.isEmpty()) {
                        ctx.chatSearchIdx = (ctx.chatSearchIdx - 1 + matches.size()) % matches.size();
                        jumpAndHighlight(ctx, matches.get(ctx.chatSearchIdx));
                    }
                });
                ctrlX += 15;
            }
            drawMiniHeaderIconBtn(ctx, g, srchX + curSearchW - 17, btnY + 2, 15, 15, RiftIcons.Icon.CLOSE, true, overlayOpen, mx, my, () -> {
                ctx.chatSearchOpen = false;
                ctx.chatSearchQuery = "";
                ctx.chatSearchIdx = 0;
                ctx.screen.syncChatSearchWidget();
            });
        } else {
            if (ctx.chatSearchBox != null) {
                ctx.chatSearchBox.visible = false;
            }
            if (srchHov && !srchActive) {
                ctx.pendingTooltip = Component.translatable("riftcompanion.chats.search_in_chat");
            }
            ctx.dynamicHitRects.add(new HubContext.HitRect(srchX, btnY, curSearchW, btnH, () -> {
                ctx.playClick();
                ctx.chatSearchOpen = true;
                ctx.chatAttachmentsOpen = false;
                ctx.screen.syncChatSearchWidget();
            }));
        }
        rightCursor = srchX - 4;

        // [Invite to my server] (hidden while search is expanded to keep header clean)
        if (myServer != null && easedSearch < 0.2F) {
            int invX = rightCursor - 19;
            boolean invHov = !overlayOpen && ctx.isInRect(mx, my, invX, btnY, 19, btnH);
            RiftUiTextures.drawButtonBox(g, invX, btnY, 19, btnH, false, true, invHov, accent);
            RiftIcons.drawCentered(g, RiftIcons.Icon.GLOBE, invX, btnY, 19, btnH, invHov ? accent : RiftUiTextures.TEXT_SECONDARY);
            if (invHov) {
                ctx.pendingTooltip = Component.literal(Component.translatable("riftcompanion.profile.invite_server").getString() + " (" + myServer + ")");
            }
            ctx.dynamicHitRects.add(new HubContext.HitRect(invX, btnY, 19, btnH, () -> {
                ctx.playClick();
                ctx.sendServerInvite(friend.id(), friend.username());
            }));
            rightCursor = invX - 4;
        }

        // [Join friend's server] (when friend is on a joinable server & search closed)
        if (friend.hasJoinableServer() && easedSearch < 0.2F) {
            String joinLabel = Component.translatable("riftcompanion.chats.join_server").getString();
            int joinW = font.width(joinLabel) + 22;
            int joinX = rightCursor - joinW;
            boolean joinHov = !overlayOpen && ctx.isInRect(mx, my, joinX, btnY, joinW, btnH);
            RiftUiTextures.drawButtonBox(g, joinX, btnY, joinW, btnH, true, true, joinHov, accent);
            int fg = RiftUiTextures.contrastText(accent);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.PLAY, joinLabel, 2, joinX, btnY, joinW, btnH, fg, fg);
            if (joinHov) {
                ctx.pendingTooltip = Component.literal(friend.serverAddress());
            }
            ctx.dynamicHitRects.add(new HubContext.HitRect(joinX, btnY, joinW, btnH, () -> {
                ctx.playClick();
                ctx.joinServerAddress(friend.serverAddress(), friend.username() + "'s Server");
            }));
            rightCursor = joinX - 4;
        }

        // Left identity block (clicks -> Friend Profile)
        int idHitW = Math.max(54, rightCursor - (ctx.mainX + 8) - 4);
        boolean idHover = !overlayOpen && ctx.isInRect(mx, my, ctx.mainX + 8, ctx.islandY + 4, idHitW, HubContext.HEADER_H - 8);
        if (idHover) {
            RiftUiTextures.drawRect(g, ctx.mainX + 8, ctx.islandY + 4, idHitW, HubContext.HEADER_H - 8, 0x0CFFFFFF);
        }
        ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                ctx.mainX + 12, ctx.islandY + 6, 22, friend.presence(), RiftUiTextures.BG_PANEL);
        g.text(font, font.plainSubstrByWidth(friend.username(), Math.max(24, idHitW - 36)),
                ctx.mainX + 40, ctx.islandY + 7, RiftUiTextures.TEXT_PRIMARY, false);

        String headerSub;
        int headerSubColor;
        if (friend.typing()) {
            headerSub = Component.translatable("riftcompanion.chats.typing").getString();
            headerSubColor = accent;
        } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank()) {
            headerSub = friend.playingLabel();
            headerSubColor = accent;
        } else if ("offline".equalsIgnoreCase(friend.presence()) && friend.lastSeenAt() != null && !friend.lastSeenAt().isBlank()) {
            headerSub = Component.translatable("riftcompanion.profile.last_seen",
                    HubContext.formatShortRelativeTime(friend.lastSeenAt(), ctx.isRussian())).getString();
            headerSubColor = RiftUiTextures.TEXT_MUTED;
        } else {
            headerSub = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
            headerSubColor = RiftUiTextures.presenceColor(friend.presence());
        }
        g.text(font, font.plainSubstrByWidth(headerSub, Math.max(24, idHitW - 36)),
                ctx.mainX + 40, ctx.islandY + 19, headerSubColor, false);

        ctx.dynamicHitRects.add(new HubContext.HitRect(ctx.mainX + 8, ctx.islandY + 4, idHitW, HubContext.HEADER_H - 8, () -> {
            ctx.playClick();
            ctx.profileTab = HubContext.ProfileTab.WALL;
            ctx.profileFriendsExpanded = false;
            ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.FRIEND_PROFILE);
        }));

        // 2. Pinned Strip below header (search NEVER affects feedTop!)
        int feedTop = ctx.islandY + HubContext.HEADER_H + 1;
        int composerTop = ctx.islandY + ctx.islandH - HubContext.FOOTER_H;

        // Pinned message strip
        String pinnedId = ctx.state.getPinnedMessageId(friend.id());
        CompanionState.ChatMessage pinnedMsg = (!ctx.chatAttachmentsOpen && pinnedId != null)
                ? ctx.state.findMessageById(friend.id(), pinnedId)
                : null;
        if (pinnedMsg != null) {
            int py = feedTop + 2;
            int px = ctx.mainX + 10;
            int pw = ctx.mainW - 20;
            int ph = 17;
            boolean pHov = !overlayOpen && ctx.isInRect(mx, my, px, py, pw - 18, ph);
            RiftUiTextures.drawPanel(g, px, py, pw, ph,
                    pHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
            RiftIcons.drawCentered(g, RiftIcons.Icon.PIN, px + 2, py, 15, ph, accent);
            String pSummary = summarizeMessage(pinnedMsg);
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(pSummary, pw - 38), px + 18, py, ph, RiftUiTextures.TEXT_PRIMARY);
            ctx.dynamicHitRects.add(new HubContext.HitRect(px, py, pw - 18, ph, () -> {
                ctx.playClick();
                jumpAndHighlight(ctx, pinnedMsg.id());
            }));

            int unpinX = px + pw - 16;
            boolean uHov = !overlayOpen && ctx.isInRect(mx, my, unpinX, py, 15, ph);
            RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, unpinX, py, 15, ph,
                    uHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
            ctx.dynamicHitRects.add(new HubContext.HitRect(unpinX, py, 15, ph, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) {
                    ctx.ipc.togglePinMessage(friend.id(), pinnedMsg.id());
                }
            }));
            feedTop += PIN_BAR_H;
        }

        // 3. Composer Footer & Optional Reply / Edit Banner
        CompanionState.ChatMessage replyingMsg = ctx.replyToMessageId != null
                ? ctx.state.findMessageById(friend.id(), ctx.replyToMessageId)
                : null;
        if (ctx.replyToMessageId != null && replyingMsg == null) {
            ctx.replyToMessageId = null;
        }
        CompanionState.ChatMessage editingMsg = ctx.editingMessageId != null
                ? ctx.state.findMessageById(friend.id(), ctx.editingMessageId)
                : null;
        if (ctx.editingMessageId != null && editingMsg == null) {
            ctx.editingMessageId = null;
        }

        boolean hasBanner = replyingMsg != null || editingMsg != null;
        int feedBottom = hasBanner ? (composerTop - REPLY_BAR_H) : composerTop;
        int feedH = Math.max(20, feedBottom - feedTop);

        if (hasBanner) {
            int ry = feedBottom;
            RiftUiTextures.drawRect(g, ctx.mainX + 1, ry, ctx.mainW - 2, REPLY_BAR_H, RiftUiTextures.BG_RECESSED);
            RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ry, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawRect(g, ctx.mainX + 10, ry + 4, 2, REPLY_BAR_H - 8, accent);

            String label;
            if (editingMsg != null) {
                RiftIcons.drawCentered(g, RiftIcons.Icon.PENCIL, ctx.mainX + 14, ry, 13, REPLY_BAR_H, accent);
                label = Component.translatable("riftcompanion.chats.editing").getString() + " · " + summarizeMessage(editingMsg);
            } else {
                String author = replyingMsg.isMine()
                        ? ctx.resolveOwnUsername(ctx.state.getSnapshot().me())
                        : friend.username();
                label = Component.translatable("riftcompanion.chats.replying_to", author).getString() + " · " + summarizeMessage(replyingMsg);
            }
            int txtX = editingMsg != null ? ctx.mainX + 29 : ctx.mainX + 18;
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(label, ctx.mainW - (txtX - ctx.mainX) - 28), txtX, ry, REPLY_BAR_H, RiftUiTextures.TEXT_SECONDARY);

            int closeX = ctx.mainX + ctx.mainW - 25;
            int closeY = ry + (REPLY_BAR_H - 15) / 2;
            boolean closeHov = !overlayOpen && ctx.isInRect(mx, my, closeX, closeY, 15, 15);
            if (closeHov) RiftUiTextures.drawRect(g, closeX, closeY, 15, 15, RiftUiTextures.BG_SELECTED);
            RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, closeX, closeY, 15, 15,
                    closeHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
            ctx.dynamicHitRects.add(new HubContext.HitRect(closeX, closeY, 15, 15, () -> {
                ctx.playClick();
                cancelReplyOrEdit(ctx);
            }));
        }

        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, composerTop, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        // Attachment menu button [Paperclip]
        int attX = ctx.mainX + 10;
        int attY = ctx.chatBoxY;
        boolean attActive = ctx.attachPopoverOpen;
        boolean attHov = !overlayOpen && ctx.isInRect(mx, my, attX, attY, 23, ctx.chatBoxH);
        int attBg = attActive
                ? RiftUiTextures.withAlpha(accent, 0x26)
                : (attHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL);
        int attBorder = attActive
                ? RiftUiTextures.withAlpha(accent, 0x99)
                : (attHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawPanel(g, attX, attY, 23, ctx.chatBoxH, attBg, attBorder);
        RiftIcons.drawCentered(g, RiftIcons.Icon.PAPERCLIP, attX, attY, 23, ctx.chatBoxH,
                (attActive || attHov) ? accent : RiftUiTextures.TEXT_SECONDARY);
        if (attHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.chats.attach_title");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(attX, attY, 23, ctx.chatBoxH, () -> {
            ctx.playClick();
            boolean next = !ctx.attachPopoverOpen;
            ctx.closePopovers();
            ctx.attachPopoverOpen = next;
            ctx.attachSubMode = HubContext.AttachSubMode.MENU;
            ctx.attachScroll = 0;
            if (next && ctx.mc() != null) {
                ctx.gallery.refresh(ctx.mc());
            }
        }));

        // Recessed Chat Input Box
        boolean chatFocused = ctx.chatInputBox != null && ctx.chatInputBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.chatBoxX, ctx.chatBoxY, ctx.chatBoxW, ctx.chatBoxH, chatFocused, accent);

        // Emoji picker button [Smile] between input box and Send button
        int emBtnX = ctx.chatBoxX + ctx.chatBoxW + 5;
        boolean emActive = ctx.chatEmojiPickerOpen;
        boolean emHov = !overlayOpen && ctx.isInRect(mx, my, emBtnX, attY, 23, ctx.chatBoxH);
        RiftUiTextures.drawPanel(g, emBtnX, attY, 23, ctx.chatBoxH,
                emActive ? RiftUiTextures.withAlpha(accent, 0x26) : (emHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL),
                emActive ? RiftUiTextures.withAlpha(accent, 0x99) : (emHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE));
        RiftIcons.drawCentered(g, RiftIcons.Icon.SMILE, emBtnX, attY, 23, ctx.chatBoxH,
                (emActive || emHov) ? accent : RiftUiTextures.TEXT_SECONDARY);
        if (emHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.chats.emoji");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(emBtnX, attY, 23, ctx.chatBoxH, () -> {
            ctx.playClick();
            boolean next = !ctx.chatEmojiPickerOpen;
            ctx.closePopovers();
            ctx.chatEmojiPickerOpen = next;
        }));

        // 4. Shared Attachments Drawer Mode
        if (ctx.chatAttachmentsOpen) {
            renderAttachmentsDrawer(ctx, g, msgs, feedTop, feedBottom, mx, my);
            return;
        }

        // 5. Messages Feed
        if (msgs.isEmpty()) {
            ctx.chatMaxScroll = 0;
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.chats.no_messages"),
                    ctx.mainX, feedTop, ctx.mainW, feedH, RiftUiTextures.TEXT_MUTED);
            return;
        }

        int maxBubbleTextW = Math.max(96, (int) (ctx.mainW * 0.64));
        int maxImgW = Math.min(maxBubbleTextW, 184);
        int maxImgH = 112;
        String activeSearchQ = (ctx.chatSearchOpen && ctx.chatSearchQuery != null && !ctx.chatSearchQuery.isBlank())
                ? ctx.chatSearchQuery.trim().toLowerCase(Locale.ROOT)
                : "";

        record MeasuredItem(
                CompanionState.ChatMessage msg,
                String dateHeader,
                CompanionState.ChatMessage replyTarget,
                CompanionState.WallPostInfo sharedPost,
                List<FormattedCharSequence> lines,
                String timeText,
                boolean showChecks,
                boolean inlineMeta,
                boolean searchMatch,
                boolean groupedWithPrev,
                String inviteAddress,
                boolean hasPack,
                boolean hasImageSlot,
                ChatImageCache.LoadedTex imgTex,
                int imgDrawW,
                int imgDrawH,
                int reactionsH,
                int bubbleW,
                int bubbleH,
                int yOffsetInContent
        ) {}

        List<MeasuredItem> measured = new ArrayList<>(msgs.size());
        LocalDate prevDate = null;
        Boolean prevMeasureMine = null;
        int totalH = 8;
        int jumpTargetOffset = -1;

        for (CompanionState.ChatMessage m : msgs) {
            LocalDate msgDate = HubContext.parseLocalDate(m.createdAt());
            String dateHeader = null;
            if (msgDate != null && !msgDate.equals(prevDate)) {
                dateHeader = HubContext.formatDateSeparator(msgDate);
                prevDate = msgDate;
                prevMeasureMine = null;
                totalH += 20;
            }
            boolean grouped = prevMeasureMine != null && prevMeasureMine == m.isMine();
            if (prevMeasureMine != null) {
                totalH += grouped ? 2 : 6;
            }
            int itemYOffset = totalH;

            CompanionState.ChatMessage replyTarget = (m.replyToId() != null && !m.replyToId().isBlank())
                    ? ctx.state.findMessageById(friend.id(), m.replyToId())
                    : null;
            CompanionState.WallPostInfo sharedPost = (m.sharedPostId() != null && !m.sharedPostId().isBlank())
                    ? ctx.state.findPostById(m.sharedPostId())
                    : null;

            String inviteAddr = m.parseServerInviteAddress();
            boolean hasPack = m.sharedPackId() != null && !m.sharedPackId().isBlank();
            boolean hasImgUrl = m.imageUrl() != null && !m.imageUrl().isBlank();
            boolean hasImgSlot = m.hasImage() || hasImgUrl;
            boolean hasFwd = m.forwardedFromUsername() != null && !m.forwardedFromUsername().isBlank();

            ChatImageCache.LoadedTex imgTex = hasImgUrl ? ctx.chatImages.getOrRequestThumb(ctx.mc(), m.imageUrl()) : null;
            int imgDrawW = 0;
            int imgDrawH = 0;
            if (hasImgSlot) {
                if (imgTex != null && imgTex.width() > 0 && imgTex.height() > 0) {
                    double ratio = Math.min((double) maxImgW / imgTex.width(), (double) maxImgH / imgTex.height());
                    imgDrawW = Math.max(48, (int) Math.round(imgTex.width() * ratio));
                    imgDrawH = Math.max(32, (int) Math.round(imgTex.height() * ratio));
                } else {
                    imgDrawW = Math.min(maxImgW, 148);
                    imgDrawH = hasImgUrl && !ctx.chatImages.hasFailed(m.imageUrl()) ? 64 : 22;
                }
            }

            String rawBody = m.text() != null ? m.text() : "";
            String effectiveBody = (inviteAddr != null) ? "" : rawBody;
            if (effectiveBody.isBlank() && m.hasVideo() && !hasPack && !hasImgSlot && sharedPost == null) {
                effectiveBody = Component.translatable("riftcompanion.chats.media_video").getString();
            }

            List<FormattedCharSequence> lines = effectiveBody.isBlank()
                    ? List.of()
                    : font.split(Component.literal(effectiveBody), maxBubbleTextW);

            String timeBase = HubContext.formatMessageTime(m.createdAt());
            String timeStr = m.edited() && !timeBase.isEmpty()
                    ? (Component.translatable("riftcompanion.chats.edited").getString() + " " + timeBase)
                    : timeBase;
            boolean showChecks = m.isMine() && !timeBase.isEmpty();
            int metaW = (timeStr.isEmpty() ? 0 : font.width(timeStr)) + (showChecks ? 13 : 0);

            int reactionsH = (m.reactions() != null && !m.reactions().isEmpty()) ? 16 : 0;
            int lastLineW = lines.isEmpty() ? 0 : font.width(lines.get(lines.size() - 1));
            boolean canInlineMeta = !lines.isEmpty()
                    && inviteAddr == null && !hasPack && !hasImgSlot && sharedPost == null && reactionsH == 0
                    && (!timeStr.isEmpty() || showChecks)
                    && (lastLineW + 8 + metaW <= maxBubbleTextW);

            int contentW = Math.max(28, metaW + 4);
            if (hasFwd) {
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, font.width("Fwd: " + m.forwardedFromUsername()) + 14));
            }
            for (FormattedCharSequence line : lines) {
                contentW = Math.max(contentW, font.width(line));
            }
            if (canInlineMeta) {
                contentW = Math.max(contentW, lastLineW + 8 + metaW);
            }
            if (replyTarget != null) {
                String qStr = summarizeMessage(replyTarget);
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, font.width(qStr) + 18));
            }
            if (hasImgSlot) contentW = Math.max(contentW, imgDrawW);
            if (hasPack) {
                String pLabel = m.sharedPackName() != null && !m.sharedPackName().isBlank()
                        ? m.sharedPackName()
                        : Component.translatable("riftcompanion.chats.shared_pack").getString();
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, font.width(pLabel) + 76));
            }
            if (sharedPost != null) {
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, 150));
            }
            if (inviteAddr != null) {
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, Math.max(font.width(inviteAddr), 90) + 74));
            }
            if (reactionsH > 0) {
                int rw = 0;
                for (CompanionState.ReactionInfo r : m.reactions()) {
                    rw += font.width(r.emoji() + (r.count() > 1 ? " " + r.count() : "")) + 12;
                }
                contentW = Math.max(contentW, Math.min(maxBubbleTextW, rw));
            }

            int bw = Math.min(maxBubbleTextW + 16, Math.max(46, contentW + 16));
            int bh = canInlineMeta && lines.size() == 1 && !hasFwd && replyTarget == null ? 19 : 9;
            if (!(canInlineMeta && lines.size() == 1 && !hasFwd && replyTarget == null)) {
                if (hasFwd) bh += 11;
                if (replyTarget != null) bh += 20;
                if (hasImgSlot) bh += imgDrawH + 4;
                if (!lines.isEmpty()) bh += lines.size() * 11;
                if (inviteAddr != null) bh += 30;
                if (hasPack) bh += 30;
                if (sharedPost != null) bh += 28;
                if (reactionsH > 0) bh += reactionsH + 2;
                if (!canInlineMeta && (!timeStr.isEmpty() || showChecks)) bh += 11;
                bh += 1;
            }

            if (ctx.jumpToMessageId != null && ctx.jumpToMessageId.equals(m.id())) {
                jumpTargetOffset = itemYOffset - feedH / 3;
            }

            boolean searchMatch = !activeSearchQ.isEmpty()
                    && rawBody.toLowerCase(Locale.ROOT).contains(activeSearchQ);

            measured.add(new MeasuredItem(
                    m, dateHeader, replyTarget, sharedPost, lines, timeStr, showChecks, canInlineMeta, searchMatch, grouped,
                    inviteAddr, hasPack, hasImgSlot, imgTex, imgDrawW, imgDrawH, reactionsH, bw, bh, itemYOffset
            ));
            totalH += bh;
            prevMeasureMine = m.isMine();
        }
        totalH += 6;

        int maxScroll = Math.max(0, totalH - feedH);
        ctx.chatMaxScroll = maxScroll;
        if (ctx.jumpToMessageId != null) {
            if (jumpTargetOffset >= 0) {
                ctx.chatScroll = Math.clamp(jumpTargetOffset, 0, maxScroll);
                ctx.chatPinnedToBottom = (maxScroll - ctx.chatScroll) <= 6;
            }
            ctx.jumpToMessageId = null;
        } else if (ctx.chatPinnedToBottom) {
            ctx.chatScroll = maxScroll;
        } else {
            ctx.chatScroll = Math.clamp(ctx.chatScroll, 0, maxScroll);
        }

        boolean highlightActive = ctx.highlightedMessageId != null && System.currentTimeMillis() < ctx.highlightUntilMs;
        if (!highlightActive) ctx.highlightedMessageId = null;

        int rightEdge = maxScroll > 0 ? ctx.mainX + ctx.mainW - 14 : ctx.mainX + ctx.mainW - 10;
        g.enableScissor(ctx.mainX + 4, feedTop, ctx.mainX + ctx.mainW - 4, feedBottom);

        int ownBubbleBg = RiftUiTextures.blend(RiftUiTextures.BG_ELEVATED, accent, 0.15F);
        int ownBubbleBorder = RiftUiTextures.withAlpha(accent, 0x4C);

        int cursorY = feedTop + 8 - ctx.chatScroll;
        Boolean prevMine = null;

        for (MeasuredItem item : measured) {
            if (item.dateHeader() != null) {
                if (cursorY + 16 >= feedTop && cursorY <= feedBottom) {
                    int pillW = font.width(item.dateHeader()) + 14;
                    int pillX = ctx.mainX + (ctx.mainW - pillW) / 2;
                    RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 16, cursorY + 7, pillX - (ctx.mainX + 22), RiftUiTextures.BORDER_SUBTLE);
                    RiftUiTextures.drawHorizontalLine(g, pillX + pillW + 6, cursorY + 7, (ctx.mainX + ctx.mainW - 16) - (pillX + pillW + 6), RiftUiTextures.BORDER_SUBTLE);
                    RiftUiTextures.drawPanel(g, pillX, cursorY + 1, pillW, 13, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    RiftUiTextures.drawTextCentered(g, font, item.dateHeader(), pillX, cursorY + 1, pillW, 13, RiftUiTextures.TEXT_MUTED);
                }
                cursorY += 20;
                prevMine = null;
            }

            if (prevMine != null) {
                cursorY += item.groupedWithPrev() ? 2 : 6;
            }

            int bh = item.bubbleH();
            boolean mine = item.msg().isMine();
            boolean showAvatar = !mine && (prevMine == null || prevMine);

            if (cursorY + bh >= feedTop && cursorY <= feedBottom) {
                int bx = mine ? (rightEdge - item.bubbleW()) : (ctx.mainX + 32);

                if (showAvatar) {
                    ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                            ctx.mainX + 10, cursorY + 1, 16, null, RiftUiTextures.BG_PANEL);
                }

                // Hover toolbar space
                boolean isLocalPending = item.msg().id().startsWith("local-");
                boolean hasText = item.msg().text() != null && !item.msg().text().isBlank();
                int actBtnCount = mine ? (hasText ? 7 : 5) : (hasText ? 5 : 4);
                int toolbarW = actBtnCount * 16 + 2;
                int actionAreaX = mine ? (bx - toolbarW - 2) : (bx + item.bubbleW() + 4);
                int hoverLeft = mine ? Math.min(actionAreaX, bx) : bx;
                int hoverW = item.bubbleW() + toolbarW + 8;
                int clipTop = Math.max(cursorY, feedTop);
                int clipBottom = Math.min(cursorY + bh, feedBottom);
                boolean rowHovered = !overlayOpen && clipBottom > clipTop
                        && ctx.isInRect(mx, my, hoverLeft, clipTop, hoverW, clipBottom - clipTop);

                boolean isHighlighted = highlightActive && item.msg().id().equals(ctx.highlightedMessageId);
                int bg = isHighlighted
                        ? RiftUiTextures.blend(RiftUiTextures.BG_SELECTED, accent, 0.25F)
                        : (item.searchMatch()
                                ? RiftUiTextures.blend(mine ? ownBubbleBg : RiftUiTextures.BG_CONTROL, accent, 0.14F)
                                : (mine ? ownBubbleBg : RiftUiTextures.BG_CONTROL));
                int border = isHighlighted
                        ? accent
                        : (item.searchMatch()
                                ? RiftUiTextures.withAlpha(accent, 0xAA)
                                : (mine ? ownBubbleBorder : (rowHovered ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE)));
                RiftUiTextures.drawPanel(g, bx, cursorY, item.bubbleW(), bh, bg, border);

                boolean compactSingleLine = item.inlineMeta() && item.lines().size() == 1
                        && (item.msg().forwardedFromUsername() == null || item.msg().forwardedFromUsername().isBlank())
                        && item.replyTarget() == null;
                int ly = compactSingleLine ? RiftUiTextures.centerTextY(cursorY, bh) : (cursorY + 5);

                // Forwarded header
                if (item.msg().forwardedFromUsername() != null && !item.msg().forwardedFromUsername().isBlank()) {
                    RiftIcons.draw(g, RiftIcons.Icon.SHARE, bx + 7, ly, 8, accent);
                    String fwdTxt = Component.translatable("riftcompanion.chats.forwarded_from", item.msg().forwardedFromUsername()).getString();
                    g.text(font, font.plainSubstrByWidth(fwdTxt, item.bubbleW() - 24), bx + 18, ly, accent, false);
                    ly += 11;
                }

                // Clickable Reply Quote block (jumps to source message!)
                if (item.replyTarget() != null) {
                    int qw = item.bubbleW() - 12;
                    int qTop = Math.max(ly, feedTop);
                    int qH = Math.min(ly + 16, feedBottom) - qTop;
                    boolean qHov = !overlayOpen && qH > 0 && ctx.isInRect(mx, my, bx + 6, qTop, qw, qH);
                    RiftUiTextures.drawPanel(g, bx + 6, ly, qw, 16,
                            qHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    RiftUiTextures.drawRect(g, bx + 6, ly, 2, 16, accent);
                    String qText = summarizeMessage(item.replyTarget());
                    g.text(font, font.plainSubstrByWidth(qText, qw - 10), bx + 12, ly + 4,
                            qHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);
                    String targetId = item.replyTarget().id();
                    if (qH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(bx + 6, qTop, qw, qH, () -> {
                            ctx.playClick();
                            jumpAndHighlight(ctx, targetId);
                        }));
                    }
                    ly += 20;
                }

                // Inline Screenshot Thumbnail
                if (item.hasImageSlot()) {
                    int ix = bx + 6;
                    int iw = item.imgDrawW();
                    int ih = item.imgDrawH();
                    RiftUiTextures.drawPanel(g, ix, ly, iw, ih, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

                    if (item.imgTex() != null) {
                        g.blit(RenderPipelines.GUI_TEXTURED, item.imgTex().id(),
                                ix + 1, ly + 1, 0, 0,
                                iw - 2, ih - 2,
                                item.imgTex().width(), item.imgTex().height(),
                                item.imgTex().width(), item.imgTex().height(),
                                0xFFFFFFFF);
                        int iTop = Math.max(ly, feedTop);
                        int iH = Math.min(ly + ih, feedBottom) - iTop;
                        if (iH > 0) {
                            String imgUrl = item.msg().imageUrl();
                            ctx.dynamicHitRects.add(new HubContext.HitRect(ix, iTop, iw, iH, () -> {
                                ctx.playClick();
                                ctx.closePopovers();
                                ctx.chatLightboxImageUrl = imgUrl;
                            }));
                        }
                    } else {
                        String fallback = (item.msg().imageUrl() != null && !item.msg().imageUrl().isBlank() && !ctx.chatImages.hasFailed(item.msg().imageUrl()))
                                ? Component.translatable("riftcompanion.chats.loading_image").getString()
                                : Component.translatable("riftcompanion.chats.media_image").getString();
                        RiftUiTextures.drawTextCentered(g, font, fallback, ix, ly, iw, ih, RiftUiTextures.TEXT_MUTED);
                    }
                    ly += ih + 4;
                }

                // Message text lines
                int lastTextLineY = ly;
                for (FormattedCharSequence line : item.lines()) {
                    lastTextLineY = ly;
                    g.text(font, line, bx + 8, ly, RiftUiTextures.TEXT_PRIMARY, false);
                    ly += 11;
                }

                // Server Invite Card
                if (item.inviteAddress() != null) {
                    int cardX = bx + 6;
                    int cardY = ly;
                    int cardW = item.bubbleW() - 12;
                    int cardH = 26;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);

                    RiftUiTextures.drawPanel(g, cardX, cardY, cardW, cardH,
                            cardHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED,
                            cardHov ? RiftUiTextures.withAlpha(accent, 0xAA) : RiftUiTextures.withAlpha(accent, 0x55));
                    RiftIcons.draw(g, RiftIcons.Icon.GLOBE, cardX + 6, cardY + 7, 12, accent);

                    String joinTxt = Component.translatable("riftcompanion.chats.join_server").getString();
                    int pillW = font.width(joinTxt) + 12;
                    int addrMaxW = Math.max(24, cardW - 26 - pillW - 8);
                    g.text(font, font.plainSubstrByWidth(item.inviteAddress(), addrMaxW),
                            cardX + 22, cardY + 5, RiftUiTextures.TEXT_PRIMARY, false);
                    g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.invite_card_title").getString(), addrMaxW),
                            cardX + 22, cardY + 15, accent, false);

                    int pillX = cardX + cardW - pillW - 4;
                    int pillY = cardY + 5;
                    RiftUiTextures.drawButtonBox(g, pillX, pillY, pillW, 17, true, true, cardHov, accent);
                    RiftUiTextures.drawTextCentered(g, font, joinTxt, pillX, pillY, pillW, 17, RiftUiTextures.contrastText(accent));

                    String addr = item.inviteAddress();
                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cardX, cTop, cardW, cH, () -> {
                            ctx.playClick();
                            ctx.joinServerAddress(addr, friend.username() + "'s Server");
                        }));
                    }
                    ly += 30;
                }

                // Shared Modpack Card
                if (item.hasPack()) {
                    int cardX = bx + 6;
                    int cardY = ly;
                    int cardW = item.bubbleW() - 12;
                    int cardH = 26;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);

                    RiftUiTextures.drawPanel(g, cardX, cardY, cardW, cardH,
                            cardHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED,
                            cardHov ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                    RiftIcons.draw(g, RiftIcons.Icon.MODPACK, cardX + 6, cardY + 7, 12, accent);

                    String packName = item.msg().sharedPackName() != null && !item.msg().sharedPackName().isBlank()
                            ? item.msg().sharedPackName()
                            : Component.translatable("riftcompanion.chats.shared_pack").getString();
                    String btnTxt = Component.translatable("riftcompanion.chats.install_pack").getString();
                    int pillW = font.width(btnTxt) + 10;
                    int nameMaxW = Math.max(24, cardW - 26 - pillW - 6);
                    g.text(font, font.plainSubstrByWidth(packName, nameMaxW),
                            cardX + 22, cardY + 9, RiftUiTextures.TEXT_PRIMARY, false);

                    int pillX = cardX + cardW - pillW - 4;
                    int pillY = cardY + 5;
                    RiftUiTextures.drawButtonBox(g, pillX, pillY, pillW, 17, true, true, cardHov, accent);
                    RiftUiTextures.drawTextCentered(g, font, btnTxt, pillX, pillY, pillW, 17, RiftUiTextures.contrastText(accent));

                    String packId = item.msg().sharedPackId();
                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cardX, cTop, cardW, cH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) {
                                ctx.ipc.requestInstallPack(packId);
                                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
                            }
                        }));
                    }
                    ly += 30;
                }

                // Shared Wall Post Card
                if (item.sharedPost() != null) {
                    CompanionState.WallPostInfo sp = item.sharedPost();
                    int cardX = bx + 6;
                    int cardY = ly;
                    int cardW = item.bubbleW() - 12;
                    int cardH = 24;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);
                    RiftUiTextures.drawPanel(g, cardX, cardY, cardW, cardH,
                            cardHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.shared_post").getString() + " · " + sp.authorName(), cardW - 10),
                            cardX + 5, cardY + 3, accent, false);
                    g.text(font, font.plainSubstrByWidth(sp.text(), cardW - 10),
                            cardX + 5, cardY + 13, RiftUiTextures.TEXT_SECONDARY, false);
                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cardX, cTop, cardW, cH, () -> {
                            ctx.playClick();
                            if ("me".equals(sp.authorId())) {
                                ctx.screen.openMyProfile();
                            } else {
                                ctx.screen.selectFriend(sp.authorId(), HubContext.SocialMode.FRIEND_PROFILE);
                            }
                        }));
                    }
                    ly += 28;
                }

                // Reactions pills row
                if (item.reactionsH() > 0) {
                    int rx = bx + 6;
                    int rTop = Math.max(ly, feedTop);
                    int rH = Math.min(ly + 14, feedBottom) - rTop;
                    for (CompanionState.ReactionInfo r : item.msg().reactions()) {
                        String lbl = r.emoji() + (r.count() > 1 ? " " + r.count() : "");
                        int rw = font.width(lbl) + 8;
                        if (rx + rw > bx + item.bubbleW() - 6) break;
                        boolean rHov = !overlayOpen && rH > 0 && ctx.isInRect(mx, my, rx, rTop, rw, rH);
                        RiftUiTextures.drawPanel(g, rx, ly, rw, 15,
                                r.reactedByMe() ? RiftUiTextures.withAlpha(accent, 0x26) : (rHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED),
                                r.reactedByMe() ? RiftUiTextures.withAlpha(accent, 0x77) : RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawTextCentered(g, font, lbl, rx, ly, rw, 15, RiftUiTextures.TEXT_PRIMARY);
                        String msgId = item.msg().id();
                        String em = r.emoji();
                        if (rH > 0 && !isLocalPending) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(rx, rTop, rw, rH, () -> {
                                ctx.playClick();
                                if (ctx.requireConnected()) ctx.ipc.toggleMessageReaction(msgId, em);
                            }));
                        }
                        rx += rw + 3;
                    }
                    ly += item.reactionsH() + 2;
                }

                // Timestamp + crisp 1:1 pixel-art read checkmarks (aligned optically on text baseline when inline!)
                int metaRight = bx + item.bubbleW() - 6;
                int metaY = item.inlineMeta() ? lastTextLineY : (cursorY + bh - 11);
                if (item.showChecks()) {
                    RiftIcons.draw(g, item.msg().read() ? RiftIcons.Icon.CHECK_DOUBLE : RiftIcons.Icon.CHECK,
                            metaRight - 11, metaY - 2,
                            item.msg().read() ? accent : RiftUiTextures.TEXT_SUBTLE);
                    metaRight -= 13;
                }
                if (!item.timeText().isEmpty()) {
                    int tw = font.width(item.timeText());
                    g.text(font, item.timeText(), metaRight - tw, metaY,
                            mine ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.TEXT_SUBTLE, false);
                }

                // Hover Quick Actions (React, Reply, Pin, Forward, Copy, Edit, Morph-Delete)
                if (rowHovered && !isLocalPending) {
                    int actY = Math.max(feedTop + 2, Math.min(feedBottom - 16, cursorY + (bh - 15) / 2));
                    int curX = Math.max(ctx.mainX + 6, actionAreaX);
                    String msgId = item.msg().id();

                    int reactPopY = Math.max(feedTop + 2, actY - 23);
                    // 1. Reaction picker
                    drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.SMILE, false, accent, "riftcompanion.chats.react", mx, my, () -> {
                        ctx.closePopovers();
                        ctx.reactionPickerMsgId = msgId;
                        ctx.popoverX = Math.clamp(bx, ctx.mainX + 8, ctx.mainX + ctx.mainW - 124);
                        ctx.popoverY = reactPopY;
                    });
                    curX += 16;

                    // 2. Reply
                    drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.REPLY, false, accent, "riftcompanion.chats.reply", mx, my, () -> {
                        ctx.editingMessageId = null;
                        ctx.replyToMessageId = msgId;
                        if (ctx.chatInputBox != null) ctx.screen.setFocused(ctx.chatInputBox);
                    });
                    curX += 16;

                    // 3. Pin / Unpin
                    boolean isPinned = msgId.equals(pinnedId);
                    drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.PIN, isPinned, accent,
                            isPinned ? "riftcompanion.chats.unpin" : "riftcompanion.chats.pin", mx, my, () -> {
                                if (ctx.requireConnected()) ctx.ipc.togglePinMessage(friend.id(), msgId);
                            });
                    curX += 16;

                    // 4. Forward
                    CompanionState.ChatMessage msgRef = item.msg();
                    drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.SHARE, false, accent, "riftcompanion.chats.forward", mx, my, () -> {
                        if (ctx.requireConnected()) ctx.openForwardMessagePicker(msgRef);
                    });
                    curX += 16;

                    // 5. Copy (available on both own and peer text messages!)
                    String msgTxt = item.msg().text();
                    if (msgTxt != null && !msgTxt.isBlank()) {
                        drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.COPY, false, accent, "riftcompanion.chats.copy", mx, my, () -> {
                            ctx.copyToClipboard(msgTxt, "riftcompanion.chats.copied");
                        });
                        curX += 16;
                    }

                    // 6. Edit (own text)
                    if (mine && msgTxt != null && !msgTxt.isBlank()) {
                        drawBubbleActionBtn(ctx, g, curX, actY, RiftIcons.Icon.PENCIL, false, accent, "riftcompanion.chats.edit", mx, my, () -> {
                            startEditingMessage(ctx, msgRef);
                        });
                        curX += 16;
                    }

                    // 7. Morph-Delete (own message)
                    if (mine) {
                        String delKey = "del_msg:" + msgId;
                        boolean armed = ctx.isMorphArmed(delKey);
                        boolean dHov = ctx.isInRect(mx, my, curX, actY, 15, 15);
                        RiftUiTextures.drawPanel(g, curX, actY, 15, 15,
                                armed ? RiftUiTextures.COLOR_DANGER : (dHov ? RiftUiTextures.withAlpha(RiftUiTextures.COLOR_DANGER, 0x60) : RiftUiTextures.BG_ELEVATED),
                                armed ? RiftUiTextures.COLOR_DANGER_HOV : RiftUiTextures.BORDER_SUBTLE);
                        RiftIcons.drawCentered(g, armed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH, curX, actY, 15, 15,
                                armed || dHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.COLOR_DND);
                        if (dHov) {
                            ctx.pendingTooltip = Component.translatable(armed
                                    ? "riftcompanion.confirm.click_again"
                                    : "riftcompanion.chats.delete");
                        }
                        ctx.dynamicHitRects.add(new HubContext.HitRect(curX, actY, 15, 15, () -> {
                            ctx.playClick();
                            if (!ctx.requireConnected()) return;
                            ctx.triggerMorphOrRun(delKey, () -> ctx.ipc.deleteMessage(msgId));
                        }));
                    }
                }
            }
            prevMine = mine;
            cursorY += bh;
        }

        g.disableScissor();

        // Floating "Jump to bottom" button when scrolled up
        if (!ctx.chatPinnedToBottom && maxScroll - ctx.chatScroll > 28) {
            String jumpTxt = Component.translatable("riftcompanion.chats.jump_bottom").getString();
            int jw = font.width(jumpTxt) + 22;
            int jh = 19;
            int jx = ctx.mainX + ctx.mainW - jw - 14;
            int jy = feedBottom - jh - 8;
            boolean jHov = !overlayOpen && ctx.isInRect(mx, my, jx, jy, jw, jh);
            RiftUiTextures.drawWindowShadow(g, jx, jy, jw, jh);
            RiftUiTextures.drawPanel(g, jx, jy, jw, jh,
                    jHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_ELEVATED,
                    RiftUiTextures.withAlpha(accent, 0x99));
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.CHEVRON_DOWN, jumpTxt, 2, jx, jy, jw, jh, accent, accent);
            ctx.dynamicHitRects.add(new HubContext.HitRect(jx, jy, jw, jh, () -> {
                ctx.playClick();
                ctx.chatScroll = ctx.chatMaxScroll;
                ctx.chatPinnedToBottom = true;
            }));
        }

        ctx.drawDraggableScrollbar(g, "chat_feed", ctx.mainX + ctx.mainW - 6, feedTop + 4, feedH - 8,
                ctx.chatScroll, maxScroll, totalH, mx, my, val -> {
                    ctx.chatScroll = val;
                    ctx.chatPinnedToBottom = (maxScroll - val) <= 6;
                });
    }

    private static void renderAttachmentsDrawer(
            HubContext ctx,
            GuiGraphicsExtractor g,
            List<CompanionState.ChatMessage> msgs,
            int top,
            int bottom,
            int mx,
            int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();

        List<CompanionState.ChatMessage> packMsgs = new ArrayList<>();
        List<CompanionState.ChatMessage> mediaMsgs = new ArrayList<>();
        for (int i = msgs.size() - 1; i >= 0; i--) {
            CompanionState.ChatMessage m = msgs.get(i);
            if (m.sharedPackId() != null && !m.sharedPackId().isBlank()) packMsgs.add(m);
            if (m.imageUrl() != null && !m.imageUrl().isBlank()) mediaMsgs.add(m);
        }

        // Subtabs: [Modpacks] [Media]
        int tabY = top + 6;
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;
        String pTab = Component.translatable("riftcompanion.profile.tab_packs").getString() + " (" + packMsgs.size() + ")";
        String mTab = Component.translatable("riftcompanion.profile.tab_media").getString() + " (" + mediaMsgs.size() + ")";
        int pw = font.width(pTab) + 14;
        int mw = font.width(mTab) + 14;
        int startX = x + (w - (pw + mw + 6)) / 2;

        RiftUiTextures.drawButtonBox(g, startX, tabY, pw, 19, !ctx.chatAttachmentsMediaTab, true,
                !overlayOpen && ctx.isInRect(mx, my, startX, tabY, pw, 19), accent);
        RiftUiTextures.drawTextCentered(g, font, pTab, startX, tabY, pw, 19,
                !ctx.chatAttachmentsMediaTab ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SECONDARY);
        ctx.dynamicHitRects.add(new HubContext.HitRect(startX, tabY, pw, 19, () -> {
            ctx.playClick();
            ctx.chatAttachmentsMediaTab = false;
            ctx.chatAttachmentsScroll = 0;
        }));

        int mxBtn = startX + pw + 6;
        RiftUiTextures.drawButtonBox(g, mxBtn, tabY, mw, 19, ctx.chatAttachmentsMediaTab, true,
                !overlayOpen && ctx.isInRect(mx, my, mxBtn, tabY, mw, 19), accent);
        RiftUiTextures.drawTextCentered(g, font, mTab, mxBtn, tabY, mw, 19,
                ctx.chatAttachmentsMediaTab ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SECONDARY);
        ctx.dynamicHitRects.add(new HubContext.HitRect(mxBtn, tabY, mw, 19, () -> {
            ctx.playClick();
            ctx.chatAttachmentsMediaTab = true;
            ctx.chatAttachmentsScroll = 0;
        }));

        int listTop = tabY + 25;
        int listH = Math.max(20, bottom - listTop - 4);

        if (!ctx.chatAttachmentsMediaTab) {
            if (packMsgs.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.no_shared"),
                        x, listTop, w, listH, RiftUiTextures.TEXT_MUTED);
                return;
            }
            int rowH = 34;
            int contentH = packMsgs.size() * rowH;
            int maxScroll = Math.max(0, contentH - listH);
            ctx.chatAttachmentsScroll = Math.clamp(ctx.chatAttachmentsScroll, 0, maxScroll);
            g.enableScissor(x - 2, listTop, x + w + 2, bottom);
            for (int i = 0; i < packMsgs.size(); i++) {
                CompanionState.ChatMessage m = packMsgs.get(i);
                int y = listTop + i * rowH - ctx.chatAttachmentsScroll;
                if (y + rowH < listTop || y > bottom) continue;
                int cTop = Math.max(y, listTop);
                int cH = Math.min(y + 30, bottom) - cTop;
                boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, x, cTop, w - 6, cH);
                RiftUiTextures.drawPanel(g, x, y, w - 6, 30,
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
                RiftIcons.draw(g, RiftIcons.Icon.MODPACK, x + 7, y + 9, 12, accent);
                String name = m.sharedPackName() != null && !m.sharedPackName().isBlank() ? m.sharedPackName() : m.sharedPackId();
                g.text(font, font.plainSubstrByWidth(name, w - 50), x + 24, y + 6, RiftUiTextures.TEXT_PRIMARY, false);
                g.text(font, HubContext.formatMessageTime(m.createdAt()), x + 24, y + 17, RiftUiTextures.TEXT_MUTED, false);
                if (cH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(x, cTop, w - 6, cH, () -> {
                        ctx.playClick();
                        ctx.chatAttachmentsOpen = false;
                        jumpAndHighlight(ctx, m.id());
                    }));
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "chat_att", ctx.mainX + ctx.mainW - 6, listTop, listH,
                    ctx.chatAttachmentsScroll, maxScroll, contentH, mx, my, val -> ctx.chatAttachmentsScroll = val);
        } else {
            if (mediaMsgs.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.media_empty"),
                        x, listTop, w, listH, RiftUiTextures.TEXT_MUTED);
                return;
            }
            int cols = w >= 280 ? 3 : 2;
            int gap = 5;
            int cellW = (w - 8 - gap * (cols - 1)) / cols;
            int cellH = Math.max(46, (cellW * 10) / 16);
            int rows = (mediaMsgs.size() + cols - 1) / cols;
            int contentH = rows * (cellH + gap);
            int maxScroll = Math.max(0, contentH - listH);
            ctx.chatAttachmentsScroll = Math.clamp(ctx.chatAttachmentsScroll, 0, maxScroll);
            g.enableScissor(x - 2, listTop, x + w + 2, bottom);
            for (int i = 0; i < mediaMsgs.size(); i++) {
                CompanionState.ChatMessage m = mediaMsgs.get(i);
                int r = i / cols;
                int c = i % cols;
                int cx = x + c * (cellW + gap);
                int cy = listTop + r * (cellH + gap) - ctx.chatAttachmentsScroll;
                if (cy + cellH < listTop || cy > bottom) continue;
                int cTop = Math.max(cy, listTop);
                int cH = Math.min(cy + cellH, bottom) - cTop;
                RiftUiTextures.drawPanel(g, cx, cy, cellW, cellH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), m.imageUrl());
                if (tex != null) {
                    g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                            cx + 1, cy + 1, 0, 0, cellW - 2, cellH - 2,
                            tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                }
                if (cH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                        ctx.playClick();
                        ctx.chatLightboxImageUrl = m.imageUrl();
                    }));
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "chat_att_media", ctx.mainX + ctx.mainW - 6, listTop, listH,
                    ctx.chatAttachmentsScroll, maxScroll, contentH, mx, my, val -> ctx.chatAttachmentsScroll = val);
        }
    }

    static List<String> findSearchMatches(List<CompanionState.ChatMessage> msgs, String query) {
        if (query == null || query.isBlank()) return List.of();
        String q = query.trim().toLowerCase(Locale.ROOT);
        List<String> out = new ArrayList<>();
        for (int i = msgs.size() - 1; i >= 0; i--) {
            String t = msgs.get(i).text();
            if (t != null && t.toLowerCase(Locale.ROOT).contains(q)) {
                out.add(msgs.get(i).id());
            }
        }
        return out;
    }

    static void jumpAndHighlight(HubContext ctx, String msgId) {
        ctx.jumpToMessageId = msgId;
        ctx.highlightedMessageId = msgId;
        ctx.highlightUntilMs = System.currentTimeMillis() + 1800L;
    }

    static void startEditingMessage(HubContext ctx, CompanionState.ChatMessage msg) {
        if (msg == null || !msg.isMine() || msg.text() == null || msg.text().isBlank()) return;
        ctx.editingMessageId = msg.id();
        ctx.replyToMessageId = null;
        if (ctx.chatInputBox != null) {
            ctx.chatInputBox.setValue(msg.text());
            ctx.screen.setFocused(ctx.chatInputBox);
        }
        if (ctx.sendButton != null) {
            ctx.sendButton.active = true;
        }
    }

    static void cancelReplyOrEdit(HubContext ctx) {
        boolean wasEditing = ctx.editingMessageId != null;
        ctx.editingMessageId = null;
        ctx.replyToMessageId = null;
        if (wasEditing && ctx.chatInputBox != null) {
            String savedDraft = ctx.selectedPeerId != null
                    ? ctx.chatDraftsByPeer.getOrDefault(ctx.selectedPeerId, "")
                    : "";
            ctx.chatInputBox.setValue(savedDraft);
        }
    }

    private static void drawMiniHeaderIconBtn(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            RiftIcons.Icon icon,
            boolean enabled,
            boolean overlayOpen,
            int mx,
            int my,
            Runnable action
    ) {
        boolean hov = enabled && !overlayOpen && ctx.isInRect(mx, my, x, y, w, h);
        if (hov) {
            RiftUiTextures.drawRect(g, x, y, w, h, RiftUiTextures.BG_SELECTED);
        }
        RiftIcons.drawCentered(g, icon, x, y, w, h,
                enabled ? (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY) : RiftUiTextures.TEXT_SUBTLE);
        if (enabled) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
                ctx.playClick();
                action.run();
            }));
        }
    }

    private static void drawBubbleActionBtn(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            RiftIcons.Icon icon,
            boolean active,
            int accent,
            String tooltipKey,
            int mx,
            int my,
            Runnable action
    ) {
        boolean hov = ctx.isInRect(mx, my, x, y, 15, 15);
        RiftUiTextures.drawPanel(g, x, y, 15, 15,
                active ? RiftUiTextures.withAlpha(accent, 0x26) : (hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_ELEVATED),
                hov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, icon, x, y, 15, 15, active || hov ? accent : RiftUiTextures.TEXT_SECONDARY);
        if (hov) ctx.pendingTooltip = Component.translatable(tooltipKey);
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, 15, 15, () -> {
            ctx.playClick();
            action.run();
        }));
    }

    static String summarizeMessage(CompanionState.ChatMessage msg) {
        if (msg == null) return "";
        if (msg.text() != null && !msg.text().isBlank()) {
            return msg.text().replace('\n', ' ');
        }
        if (msg.sharedPackName() != null && !msg.sharedPackName().isBlank()) {
            return "[Modpack] " + msg.sharedPackName();
        }
        if (msg.sharedPostId() != null && !msg.sharedPostId().isBlank()) {
            return Component.translatable("riftcompanion.chats.shared_post").getString();
        }
        if (msg.hasImage() || (msg.imageUrl() != null && !msg.imageUrl().isBlank())) {
            return Component.translatable("riftcompanion.chats.media_image").getString();
        }
        if (msg.hasVideo()) {
            return Component.translatable("riftcompanion.chats.media_video").getString();
        }
        return "...";
    }
}
