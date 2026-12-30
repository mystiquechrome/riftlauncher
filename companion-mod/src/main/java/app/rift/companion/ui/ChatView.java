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
import java.util.UUID;

/**
 * Bubble-free direct-message chat view matching Rift Launcher (`PlayerChatPanel` + `ChatMessageList`):
 * - Floating transparent header with soft top feed fade (no hard divider)
 * - Both-sides 18x18 avatars, grouped messages, plain text directly on panel background
 * - Borderless recessed unified composer capsule (`[clip] [input] [smile] [send]`)
 * - Rich attachment cards (server invite with pistachio Join, modpack, shared wall post, screenshots)
 */
final class ChatView {
    private static final int REPLY_BAR_H = 20;
    private static final int PIN_BAR_H = 20;
    private static final int SEARCH_CLOSED_W = 19;
    private static final int SEARCH_OPEN_W = 172;
    private static final int AVATAR_SIZE = 18;
    private static final int AVATAR_COL_W = 24;

    private ChatView() {}

    static void renderEmpty(HubContext ctx, GuiGraphicsExtractor g) {
        if (ctx.chatSearchBox != null) ctx.chatSearchBox.visible = false;
        RiftTheme t = ctx.theme();
        int cx = ctx.mainX + ctx.mainW / 2;
        int cy = ctx.islandY + ctx.islandH / 2 - 12;
        RiftIcons.draw(g, RiftIcons.Icon.PLAYERS, cx - RiftIcons.LARGE_SIZE / 2, cy - 7 - RiftIcons.LARGE_SIZE / 2,
                RiftIcons.LARGE_SIZE, t.textSubtle());
        RiftUiTextures.drawCenteredText(g, ctx.font(), Component.translatable("riftcompanion.chats.select_friend"),
                cx, cy + 10, t.textMuted());
    }

    static void render(HubContext ctx, GuiGraphicsExtractor g, CompanionState.FriendInfo friend, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();

        // Advance smooth morph animation for inline header search capsule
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

        // 1. Floating transparent header bar (no hard bottom divider)
        String myServer = ctx.getCurrentServerAddress();
        int rightCursor = ctx.mainX + ctx.mainW - 10;
        int btnH = 19;
        int btnY = ctx.islandY + (HubContext.HEADER_H - btnH) / 2;

        // [More (...)] ghost button
        int moreX = rightCursor - 19;
        boolean moreOpen = !ctx.friendMenuIsProfileMenu && friend.id().equals(ctx.friendMenuPeerId);
        boolean moreHov = !overlayOpen && ctx.isInRect(mx, my, moreX, btnY, 19, btnH);
        int moreBg = moreOpen ? t.inkHover() : (moreHov ? t.inkHover() : 0);
        if (moreBg != 0) RiftUiTextures.drawRoundedRect(g, moreX, btnY, 19, btnH, 1, moreBg);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.MORE, moreX, btnY, 19, btnH,
                (moreOpen || moreHov) ? t.textPrimary() : t.textMuted());
        if (moreHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.more");
        ctx.dynamicHitRects.add(new HubContext.HitRect(moreX, btnY, 19, btnH, () -> {
            ctx.playClick();
            ctx.openFriendMenu(friend.id(), moreX + 19, btnY + btnH, true);
        }));
        rightCursor = moreX - 3;

        // [Attachments drawer] ghost button
        int attBtnX = rightCursor - 19;
        boolean attBtnHov = !overlayOpen && ctx.isInRect(mx, my, attBtnX, btnY, 19, btnH);
        int attBg = ctx.chatAttachmentsOpen ? t.bgSelected() : (attBtnHov ? t.inkHover() : 0);
        if (attBg != 0) RiftUiTextures.drawRoundedRect(g, attBtnX, btnY, 19, btnH, 1, attBg);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, attBtnX, btnY, 19, btnH,
                (ctx.chatAttachmentsOpen || attBtnHov) ? t.textPrimary() : t.textMuted());
        if (attBtnHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.attachments");
        ctx.dynamicHitRects.add(new HubContext.HitRect(attBtnX, btnY, 19, btnH, () -> {
            ctx.playClick();
            ctx.chatAttachmentsOpen = !ctx.chatAttachmentsOpen;
            if (ctx.chatAttachmentsOpen) {
                ctx.chatSearchOpen = false;
                ctx.chatAttachmentsScroll = 0;
            }
            ctx.screen.syncChatSearchWidget();
        }));
        rightCursor = attBtnX - 3;

        // [Inline Morphing Search Capsule]
        int maxSearchW = Math.min(SEARCH_OPEN_W, Math.max(120, ctx.mainW - 190));
        int curSearchW = SEARCH_CLOSED_W + Math.round((maxSearchW - SEARCH_CLOSED_W) * easedSearch);
        int srchX = rightCursor - curSearchW;
        boolean srchActive = ctx.chatSearchOpen && !ctx.chatAttachmentsOpen;
        boolean srchHov = !overlayOpen && ctx.isInRect(mx, my, srchX, btnY, curSearchW, btnH);
        if (srchActive || easedSearch > 0.1F) {
            RiftUiTextures.drawInputBox(g, srchX, btnY, curSearchW, btnH, srchActive);
        } else if (srchHov) {
            RiftUiTextures.drawRoundedRect(g, srchX, btnY, curSearchW, btnH, 1, t.inkHover());
        }
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, srchX, btnY, 19, btnH,
                (srchActive || srchHov) ? t.textPrimary() : t.textMuted());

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
                RiftUiTextures.drawTextCenteredY(g, font, countStr, ctrlX, btnY, btnH, t.textMuted());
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
            if (ctx.chatSearchBox != null) ctx.chatSearchBox.visible = false;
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
        rightCursor = srchX - 3;

        // [Invite to my server] ghost icon
        if (myServer != null && easedSearch < 0.2F) {
            int invX = rightCursor - 19;
            boolean invHov = !overlayOpen && ctx.isInRect(mx, my, invX, btnY, 19, btnH);
            if (invHov) RiftUiTextures.drawRoundedRect(g, invX, btnY, 19, btnH, 1, t.inkHover());
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.GLOBE, invX, btnY, 19, btnH, invHov ? t.textPrimary() : t.textMuted());
            if (invHov) {
                ctx.pendingTooltip = Component.literal(Component.translatable("riftcompanion.profile.invite_server").getString() + " (" + myServer + ")");
            }
            ctx.dynamicHitRects.add(new HubContext.HitRect(invX, btnY, 19, btnH, () -> {
                ctx.playClick();
                ctx.sendServerInvite(friend.id(), friend.username());
            }));
            rightCursor = invX - 3;
        }

        // [Join friend's server] — pistachio Play button!
        if (friend.hasJoinableServer() && easedSearch < 0.2F) {
            String joinLabel = Component.translatable("riftcompanion.chats.join_server").getString();
            int joinW = font.width(joinLabel) + 22;
            int joinX = rightCursor - joinW;
            boolean joinHov = !overlayOpen && ctx.isInRect(mx, my, joinX, btnY, joinW, btnH);
            RiftUiTextures.drawPlayButton(g, joinX, btnY, joinW, btnH, joinHov);
            RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.PLAY, joinLabel, 2, joinX, btnY, joinW, btnH,
                    t.onPlay(), t.onPlay());
            if (joinHov) ctx.pendingTooltip = Component.literal(friend.serverAddress());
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
            RiftUiTextures.drawRoundedRect(g, ctx.mainX + 8, ctx.islandY + 4, idHitW, HubContext.HEADER_H - 8, 1, t.inkSubtle());
        }
        ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                ctx.mainX + 12, ctx.islandY + 6, 22, friend.presence(), idHover ? t.bgRowHover() : t.bgPanel());
        g.text(font, font.plainSubstrByWidth(friend.username(), Math.max(24, idHitW - 36)),
                ctx.mainX + 40, ctx.islandY + 7, t.textPrimary(), false);

        String headerSub;
        int headerSubColor;
        if (friend.typing()) {
            headerSub = Component.translatable("riftcompanion.chats.typing").getString();
            headerSubColor = t.toneInfo();
        } else if (friend.playingLabel() != null && !friend.playingLabel().isBlank() && "in_game".equalsIgnoreCase(friend.presence())) {
            headerSub = friend.playingLabel();
            headerSubColor = t.toneInfo();
        } else if ("offline".equalsIgnoreCase(friend.presence()) && friend.lastSeenAt() != null && !friend.lastSeenAt().isBlank()) {
            headerSub = Component.translatable("riftcompanion.profile.last_seen",
                    HubContext.formatShortRelativeTime(friend.lastSeenAt(), ctx.isRussian())).getString();
            headerSubColor = t.textMuted();
        } else {
            headerSub = Component.translatable(RiftUiTextures.presenceKey(friend.presence())).getString();
            headerSubColor = RiftUiTextures.presenceTextColor(friend.presence());
        }
        g.text(font, font.plainSubstrByWidth(headerSub, Math.max(24, idHitW - 36)),
                ctx.mainX + 40, ctx.islandY + 19, headerSubColor, false);

        ctx.dynamicHitRects.add(new HubContext.HitRect(ctx.mainX + 8, ctx.islandY + 4, idHitW, HubContext.HEADER_H - 8, () -> {
            ctx.playClick();
            ctx.profileTab = HubContext.ProfileTab.WALL;
            ctx.profileFriendsExpanded = false;
            ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.FRIEND_PROFILE);
        }));

        // 2. Feed bounds & optional pinned strip
        int feedTop = ctx.islandY + HubContext.HEADER_H;
        int pillY = ctx.chatBoxY;
        int pillX = ctx.chatBoxX;
        int pillW = ctx.chatBoxW;
        int pillH = ctx.chatBoxH;

        String pinnedId = ctx.state.getPinnedMessageId(friend.id());
        CompanionState.ChatMessage pinnedMsg = (!ctx.chatAttachmentsOpen && pinnedId != null)
                ? ctx.state.findMessageById(friend.id(), pinnedId)
                : null;
        if (pinnedMsg != null) {
            int py = feedTop + 1;
            int px = ctx.mainX + 10;
            int pw = ctx.mainW - 20;
            int ph = 17;
            boolean pHov = !overlayOpen && ctx.isInRect(mx, my, px, py, pw - 18, ph);
            RiftUiTextures.drawRoundedRect(g, px, py, pw, ph, 1, pHov ? t.bgCardHover() : t.bgCard());
            RiftUiTextures.drawRect(g, px + 3, py + 3, 2, ph - 6, t.toneInfo());
            String pSummary = summarizeMessage(pinnedMsg);
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(pSummary, pw - 36), px + 10, py, ph, t.textPrimary());
            ctx.dynamicHitRects.add(new HubContext.HitRect(px, py, pw - 18, ph, () -> {
                ctx.playClick();
                jumpAndHighlight(ctx, pinnedMsg.id());
            }));

            int unpinX = px + pw - 16;
            boolean uHov = !overlayOpen && ctx.isInRect(mx, my, unpinX, py, 15, ph);
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, unpinX, py, 15, ph, uHov ? t.textPrimary() : t.textMuted());
            ctx.dynamicHitRects.add(new HubContext.HitRect(unpinX, py, 15, ph, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) {
                    ctx.ipc.togglePinMessage(friend.id(), pinnedMsg.id());
                }
            }));
            feedTop += PIN_BAR_H;
        }

        // 3. Unified Recessed Composer Capsule & Optional Reply / Edit Banner
        CompanionState.ChatMessage replyingMsg = ctx.replyToMessageId != null
                ? ctx.state.findMessageById(friend.id(), ctx.replyToMessageId)
                : null;
        if (ctx.replyToMessageId != null && replyingMsg == null) ctx.replyToMessageId = null;
        CompanionState.ChatMessage editingMsg = ctx.editingMessageId != null
                ? ctx.state.findMessageById(friend.id(), ctx.editingMessageId)
                : null;
        if (ctx.editingMessageId != null && editingMsg == null) ctx.editingMessageId = null;

        boolean hasBanner = replyingMsg != null || editingMsg != null;
        int composerTop = pillY - 6;
        int feedBottom = hasBanner ? (composerTop - REPLY_BAR_H) : composerTop;
        int feedH = Math.max(20, feedBottom - feedTop);

        if (hasBanner) {
            int ry = feedBottom;
            RiftUiTextures.drawRoundedRect(g, pillX, ry, pillW, REPLY_BAR_H - 2, 1, t.bgCard());
            RiftUiTextures.drawRect(g, pillX + 3, ry + 3, 2, REPLY_BAR_H - 8, t.toneInfo());

            String label;
            if (editingMsg != null) {
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.PENCIL, pillX + 7, ry, 13, REPLY_BAR_H - 2, t.toneInfo());
                label = Component.translatable("riftcompanion.chats.editing").getString() + " · " + summarizeMessage(editingMsg);
            } else {
                String author = replyingMsg.isMine()
                        ? ctx.resolveOwnUsername(ctx.state.getSnapshot().me())
                        : friend.username();
                label = Component.translatable("riftcompanion.chats.replying_to", author).getString() + " · " + summarizeMessage(replyingMsg);
            }
            int txtX = editingMsg != null ? pillX + 22 : pillX + 10;
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(label, pillW - (txtX - pillX) - 22),
                    txtX, ry, REPLY_BAR_H - 2, t.textSecondary());

            int closeX = pillX + pillW - 18;
            int closeY = ry + (REPLY_BAR_H - 2 - 14) / 2;
            boolean closeHov = !overlayOpen && ctx.isInRect(mx, my, closeX, closeY, 14, 14);
            if (closeHov) RiftUiTextures.drawRoundedRect(g, closeX, closeY, 14, 14, 1, t.inkHover());
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, closeX, closeY, 14, 14, closeHov ? t.textPrimary() : t.textMuted());
            ctx.dynamicHitRects.add(new HubContext.HitRect(closeX, closeY, 14, 14, () -> {
                ctx.playClick();
                cancelReplyOrEdit(ctx);
            }));
        }

        // Single unified borderless recessed capsule: [clip] [input] [smile] [send]
        boolean chatFocused = ctx.chatInputBox != null && ctx.chatInputBox.isFocused();
        RiftUiTextures.drawInputBox(g, pillX, pillY, pillW, pillH, chatFocused);

        int innerBtnSize = 19;
        int innerBtnY = pillY + (pillH - innerBtnSize) / 2;

        // Left inside capsule: [Paperclip]
        int attX = pillX + 3;
        boolean attHov = !overlayOpen && ctx.isInRect(mx, my, attX, innerBtnY, innerBtnSize, innerBtnSize);
        if (ctx.attachPopoverOpen || attHov) {
            RiftUiTextures.drawRoundedRect(g, attX, innerBtnY, innerBtnSize, innerBtnSize, 1, t.inkHover());
        }
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.PAPERCLIP, attX, innerBtnY, innerBtnSize, innerBtnSize,
                (ctx.attachPopoverOpen || attHov) ? t.textPrimary() : t.textMuted());
        if (attHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.attach_title");
        ctx.dynamicHitRects.add(new HubContext.HitRect(attX, innerBtnY, innerBtnSize, innerBtnSize, () -> {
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

        // Right inside capsule: [Send] and [Smile]
        int sendX = pillX + pillW - innerBtnSize - 3;
        int smileX = sendX - innerBtnSize - 2;
        boolean canSend = ctx.chatDraft != null && !ctx.chatDraft.isBlank();
        boolean sendHov = canSend && !overlayOpen && ctx.isInRect(mx, my, sendX, innerBtnY, innerBtnSize, innerBtnSize);
        if (canSend) {
            RiftUiTextures.drawRoundedRect(g, sendX, innerBtnY, innerBtnSize, innerBtnSize, 1,
                    sendHov ? t.accentHover() : t.accent());
        }
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEND, sendX, innerBtnY, innerBtnSize, innerBtnSize,
                canSend ? t.onAccent() : t.textSubtle());
        if (canSend) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(sendX, innerBtnY, innerBtnSize, innerBtnSize, () -> {
                ctx.playClick();
                ctx.screen.submitChatMessage();
            }));
        }

        boolean emHov = !overlayOpen && ctx.isInRect(mx, my, smileX, innerBtnY, innerBtnSize, innerBtnSize);
        if (ctx.chatEmojiPickerOpen || emHov) {
            RiftUiTextures.drawRoundedRect(g, smileX, innerBtnY, innerBtnSize, innerBtnSize, 1, t.inkHover());
        }
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SMILE, smileX, innerBtnY, innerBtnSize, innerBtnSize,
                (ctx.chatEmojiPickerOpen || emHov) ? t.textPrimary() : t.textMuted());
        if (emHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.emoji");
        ctx.dynamicHitRects.add(new HubContext.HitRect(smileX, innerBtnY, innerBtnSize, innerBtnSize, () -> {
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

        // 5. Bubble-free Messages Feed
        if (msgs.isEmpty()) {
            ctx.chatMaxScroll = 0;
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.chats.no_messages"),
                    ctx.mainX, feedTop, ctx.mainW, feedH, t.textMuted());
            return;
        }

        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String myName = ctx.resolveOwnUsername(me);
        UUID myUuid = ctx.resolveOwnUuid(me, myName);

        int leftMargin = ctx.mainX + 10;
        int rightEdge = ctx.mainX + ctx.mainW - 10;
        int maxContentW = Math.max(96, Math.min(272, ctx.mainW - 76));
        int maxImgW = Math.min(maxContentW, 184);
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
                boolean searchMatch,
                boolean groupedWithPrev,
                boolean endsGroup,
                String inviteAddress,
                boolean hasPack,
                boolean hasImageSlot,
                ChatImageCache.LoadedTex imgTex,
                int imgDrawW,
                int imgDrawH,
                int blockW,
                int blockH,
                int yOffsetInContent
        ) {}

        List<MeasuredItem> measured = new ArrayList<>(msgs.size());
        LocalDate prevDate = null;
        Boolean prevMeasureMine = null;
        int totalH = 10;
        int jumpTargetOffset = -1;

        for (int i = 0; i < msgs.size(); i++) {
            CompanionState.ChatMessage m = msgs.get(i);
            LocalDate msgDate = HubContext.parseLocalDate(m.createdAt());
            String dateHeader = null;
            if (msgDate != null && !msgDate.equals(prevDate)) {
                dateHeader = HubContext.formatDateSeparator(msgDate);
                prevDate = msgDate;
                prevMeasureMine = null;
                totalH += 22;
            }
            boolean grouped = prevMeasureMine != null && prevMeasureMine == m.isMine();
            if (prevMeasureMine != null) {
                totalH += grouped ? 3 : 10;
            }

            // Determine whether next message continues the same sender group on the same date
            boolean endsGroup = true;
            if (i + 1 < msgs.size()) {
                CompanionState.ChatMessage next = msgs.get(i + 1);
                LocalDate nextDate = HubContext.parseLocalDate(next.createdAt());
                boolean sameDate = msgDate == null || msgDate.equals(nextDate);
                if (sameDate && next.isMine() == m.isMine()) {
                    endsGroup = false;
                }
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
                    : font.split(Component.literal(effectiveBody), maxContentW);

            String timeBase = HubContext.formatMessageTime(m.createdAt());
            String timeStr = m.edited() && !timeBase.isEmpty()
                    ? (Component.translatable("riftcompanion.chats.edited").getString() + " · " + timeBase)
                    : (endsGroup ? timeBase : "");
            boolean showChecks = m.isMine() && (endsGroup || m.id().startsWith("local-"));
            boolean showMetaRow = !timeStr.isEmpty() || showChecks;

            int blockW = 0;
            if (hasFwd) {
                blockW = Math.max(blockW, Math.min(maxContentW, font.width("Fwd: " + m.forwardedFromUsername()) + 16));
            }
            for (FormattedCharSequence line : lines) {
                blockW = Math.max(blockW, font.width(line));
            }
            if (replyTarget != null) {
                blockW = Math.max(blockW, Math.min(maxContentW, Math.max(68, font.width(summarizeMessage(replyTarget)) + 16)));
            }
            if (hasImgSlot) blockW = Math.max(blockW, imgDrawW);
            if (hasPack) blockW = Math.max(blockW, Math.min(maxContentW, 196));
            if (sharedPost != null) blockW = Math.max(blockW, Math.min(maxContentW, 180));
            if (inviteAddr != null) blockW = Math.max(blockW, Math.min(maxContentW, 196));
            if (showMetaRow) {
                int metaW = (timeStr.isEmpty() ? 0 : font.width(timeStr)) + (showChecks ? RiftIcons.SMALL_SIZE + 2 : 0);
                blockW = Math.max(blockW, metaW);
            }
            blockW = Math.max(24, Math.min(maxContentW, blockW));

            int blockH = 0;
            if (hasFwd) blockH += 11;
            if (replyTarget != null) blockH += 21;
            if (hasImgSlot) blockH += imgDrawH + 3;
            if (!lines.isEmpty()) blockH += lines.size() * 11;
            if (inviteAddr != null) blockH += 30;
            if (hasPack) blockH += 30;
            if (sharedPost != null) blockH += 28;
            if (showMetaRow) blockH += 11;
            blockH = Math.max(12, blockH);

            if (ctx.jumpToMessageId != null && ctx.jumpToMessageId.equals(m.id())) {
                jumpTargetOffset = itemYOffset - feedH / 3;
            }

            boolean searchMatch = !activeSearchQ.isEmpty()
                    && rawBody.toLowerCase(Locale.ROOT).contains(activeSearchQ);

            measured.add(new MeasuredItem(
                    m, dateHeader, replyTarget, sharedPost, lines, timeStr, showChecks,
                    searchMatch, grouped, endsGroup, inviteAddr, hasPack, hasImgSlot,
                    imgTex, imgDrawW, imgDrawH, blockW, blockH, itemYOffset
            ));
            totalH += blockH;
            prevMeasureMine = m.isMine();
        }
        totalH += 8;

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

        int contentRightEdge = maxScroll > 0 ? rightEdge - 6 : rightEdge;
        int peerContentLeft = leftMargin + AVATAR_COL_W;
        int ownAvatarX = contentRightEdge - AVATAR_SIZE;
        int ownContentRight = ownAvatarX - 6;

        g.enableScissor(ctx.mainX + 4, feedTop, ctx.mainX + ctx.mainW - 4, feedBottom);

        int cursorY = feedTop + 10 - ctx.chatScroll;
        Boolean prevMine = null;

        for (MeasuredItem item : measured) {
            if (item.dateHeader() != null) {
                if (cursorY + 18 >= feedTop && cursorY <= feedBottom) {
                    // Clean centered text date divider (no lines, no pill border)
                    RiftUiTextures.drawCenteredText(g, font, item.dateHeader(),
                            ctx.mainX + ctx.mainW / 2, cursorY + 4, t.textMuted());
                }
                cursorY += 22;
                prevMine = null;
            }

            if (prevMine != null) {
                cursorY += item.groupedWithPrev() ? 3 : 10;
            }

            int bh = item.blockH();
            boolean mine = item.msg().isMine();
            boolean showAvatar = prevMine == null || prevMine != mine;

            if (cursorY + bh >= feedTop && cursorY <= feedBottom) {
                int bx = mine ? (ownContentRight - item.blockW()) : peerContentLeft;

                // Both-sides avatars on first message of each group
                if (showAvatar) {
                    int avX = mine ? ownAvatarX : leftMargin;
                    int avY = cursorY;
                    int avTop = Math.max(avY, feedTop);
                    int avH = Math.min(avY + AVATAR_SIZE, feedBottom) - avTop;
                    if (mine) {
                        ctx.drawAvatar(g, myUuid, myName, me.customAvatarUrl(),
                                avX, avY, AVATAR_SIZE, null, t.bgPanel());
                        if (avH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(avX, avTop, AVATAR_SIZE, avH, () -> {
                                ctx.playClick();
                                ctx.screen.openMyProfile();
                            }));
                        }
                    } else {
                        ctx.drawAvatar(g, friend.parsedUuid(), friend.username(), friend.customAvatarUrl(),
                                avX, avY, AVATAR_SIZE, null, t.bgPanel());
                        if (avH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(avX, avTop, AVATAR_SIZE, avH, () -> {
                                ctx.playClick();
                                ctx.profileTab = HubContext.ProfileTab.WALL;
                                ctx.profileFriendsExpanded = false;
                                ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.FRIEND_PROFILE);
                            }));
                        }
                    }
                }

                boolean isLocalPending = item.msg().id().startsWith("local-");
                int clipTop = Math.max(cursorY, feedTop);
                int clipBottom = Math.min(cursorY + bh, feedBottom);
                if (!isLocalPending && clipBottom > clipTop) {
                    ctx.chatMessageTargets.add(new ChatMessageActions.Target(
                            friend.id(), item.msg(), bx, clipTop, item.blockW(), clipBottom - clipTop));
                }

                // Soft highlight for jump/search (no bubble in normal state!)
                boolean isHighlighted = highlightActive && item.msg().id().equals(ctx.highlightedMessageId);
                if (isHighlighted || item.searchMatch()) {
                    RiftUiTextures.drawRoundedRect(g, bx - 4, cursorY - 2, item.blockW() + 8, bh + 2, 1,
                            RiftUiTextures.withAlpha(t.toneInfo(), isHighlighted ? 0x28 : 0x16));
                }

                int ly = cursorY;

                // Forwarded header
                if (item.msg().forwardedFromUsername() != null && !item.msg().forwardedFromUsername().isBlank()) {
                    int fx = mine ? (ownContentRight - Math.min(item.blockW(), font.width("Fwd: " + item.msg().forwardedFromUsername()) + 16)) : bx;
                    RiftIcons.drawCompact(g, RiftIcons.Icon.SHARE, fx, ly - 1, t.textMuted());
                    String fwdTxt = Component.translatable("riftcompanion.chats.forwarded_from", item.msg().forwardedFromUsername()).getString();
                    g.text(font, font.plainSubstrByWidth(fwdTxt, item.blockW() - 12), fx + 12, ly, t.textMuted(), false);
                    ly += 11;
                }

                // Clickable Reply Quote
                if (item.replyTarget() != null) {
                    String qText = summarizeMessage(item.replyTarget());
                    int qw = Math.min(item.blockW(), Math.max(68, font.width(qText) + 16));
                    int qx = mine ? (ownContentRight - qw) : bx;
                    int qTop = Math.max(ly, feedTop);
                    int qH = Math.min(ly + 17, feedBottom) - qTop;
                    boolean qHov = !overlayOpen && qH > 0 && ctx.isInRect(mx, my, qx, qTop, qw, qH);
                    RiftUiTextures.drawRoundedRect(g, qx, ly, qw, 17, 1, qHov ? t.inkHover() : t.inkSubtle());
                    RiftUiTextures.drawRect(g, qx + 2, ly + 3, 2, 11, t.borderStrong());
                    g.text(font, font.plainSubstrByWidth(qText, qw - 12), qx + 8, ly + 5,
                            qHov ? t.textPrimary() : t.textSecondary(), false);
                    String targetId = item.replyTarget().id();
                    if (qH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(qx, qTop, qw, qH, () -> {
                            ctx.playClick();
                            jumpAndHighlight(ctx, targetId);
                        }));
                    }
                    ly += 21;
                }

                // Screenshot Thumbnail (1px pixel-rounded corners)
                if (item.hasImageSlot()) {
                    int iw = item.imgDrawW();
                    int ih = item.imgDrawH();
                    int ix = mine ? (ownContentRight - iw) : bx;
                    RiftUiTextures.drawRoundedRect(g, ix, ly, iw, ih, 1, t.bgRecessed());

                    if (item.imgTex() != null) {
                        g.blit(RenderPipelines.GUI_TEXTURED, item.imgTex().id(),
                                ix, ly, 0, 0, iw, ih,
                                item.imgTex().width(), item.imgTex().height(),
                                item.imgTex().width(), item.imgTex().height(), 0xFFFFFFFF);
                        RiftUiTextures.drawCornerNotches(g, ix, ly, iw, ih, 1, t.bgPanel());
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
                        RiftUiTextures.drawTextCentered(g, font, fallback, ix, ly, iw, ih, t.textMuted());
                    }
                    ly += ih + 3;
                }

                // Plain text directly on panel background (no bubble!)
                for (FormattedCharSequence line : item.lines()) {
                    int lx = (mine && item.lines().size() == 1) ? (ownContentRight - font.width(line)) : bx;
                    g.text(font, line, lx, ly, t.textPrimary(), false);
                    ly += 11;
                }

                // Server Invite Card (elevated borderless card + pistachio Join button)
                if (item.inviteAddress() != null) {
                    int cardW = Math.min(item.blockW(), 196);
                    int cardX = mine ? (ownContentRight - cardW) : bx;
                    int cardY = ly;
                    int cardH = 26;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);

                    RiftUiTextures.drawRoundedRect(g, cardX, cardY, cardW, cardH, 2, cardHov ? t.bgSelected() : t.bgElevated());
                    RiftUiTextures.drawRoundedRect(g, cardX + 4, cardY + 4, 18, 18, 1, t.bgControl());
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.GLOBE, cardX + 4, cardY + 4, 18, 18, t.toneInfo());

                    String joinTxt = Component.translatable("riftcompanion.chats.join_server").getString();
                    int joinPillW = font.width(joinTxt) + 12;
                    int addrMaxW = Math.max(24, cardW - 28 - joinPillW - 6);
                    g.text(font, font.plainSubstrByWidth(item.inviteAddress(), addrMaxW),
                            cardX + 26, cardY + 5, t.textPrimary(), false);
                    g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.invite_card_title").getString(), addrMaxW),
                            cardX + 26, cardY + 15, t.toneInfo(), false);

                    int jpx = cardX + cardW - joinPillW - 4;
                    int jpy = cardY + 5;
                    RiftUiTextures.drawPlayButton(g, jpx, jpy, joinPillW, 16, cardHov);
                    RiftUiTextures.drawTextCentered(g, font, joinTxt, jpx, jpy, joinPillW, 16, t.onPlay());

                    String addr = item.inviteAddress();
                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cardX, cTop, cardW, cH, () -> {
                            ctx.playClick();
                            ctx.joinServerAddress(addr, friend.username() + "'s Server");
                        }));
                    }
                    ly += 30;
                }

                // Shared Modpack Card (elevated borderless card + neutral primary button)
                if (item.hasPack()) {
                    int cardW = Math.min(item.blockW(), 196);
                    int cardX = mine ? (ownContentRight - cardW) : bx;
                    int cardY = ly;
                    int cardH = 26;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);

                    RiftUiTextures.drawRoundedRect(g, cardX, cardY, cardW, cardH, 2, cardHov ? t.bgSelected() : t.bgElevated());
                    RiftUiTextures.drawRoundedRect(g, cardX + 4, cardY + 4, 18, 18, 1, t.bgControl());
                    RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, cardX + 4, cardY + 4, 18, 18, t.textSecondary());

                    String packName = item.msg().sharedPackName() != null && !item.msg().sharedPackName().isBlank()
                            ? item.msg().sharedPackName()
                            : Component.translatable("riftcompanion.chats.shared_pack").getString();
                    String btnTxt = Component.translatable("riftcompanion.chats.install_pack").getString();
                    int pBtnW = font.width(btnTxt) + 10;
                    int nameMaxW = Math.max(24, cardW - 28 - pBtnW - 6);
                    RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(packName, nameMaxW),
                            cardX + 26, cardY, cardH, t.textPrimary());

                    int pbx = cardX + cardW - pBtnW - 4;
                    int pby = cardY + 5;
                    RiftUiTextures.drawButtonBox(g, pbx, pby, pBtnW, 16, true, true, cardHov);
                    RiftUiTextures.drawTextCentered(g, font, btnTxt, pbx, pby, pBtnW, 16, t.onAccent());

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
                    int cardW = Math.min(item.blockW(), 180);
                    int cardX = mine ? (ownContentRight - cardW) : bx;
                    int cardY = ly;
                    int cardH = 24;
                    int cTop = Math.max(cardY, feedTop);
                    int cH = Math.min(cardY + cardH, feedBottom) - cTop;
                    boolean cardHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cardX, cTop, cardW, cH);
                    RiftUiTextures.drawRoundedRect(g, cardX, cardY, cardW, cardH, 2, cardHov ? t.bgSelected() : t.bgElevated());
                    g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.shared_post").getString() + " · " + sp.authorName(), cardW - 10),
                            cardX + 5, cardY + 3, t.textPrimary(), false);
                    g.text(font, font.plainSubstrByWidth(sp.text(), cardW - 10),
                            cardX + 5, cardY + 13, t.textSecondary(), false);
                    if (cH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cardX, cTop, cardW, cH, () -> {
                            ctx.playClick();
                            if ("me".equals(sp.authorId())) ctx.screen.openMyProfile();
                            else ctx.screen.selectFriend(sp.authorId(), HubContext.SocialMode.FRIEND_PROFILE);
                        }));
                    }
                    ly += 28;
                }

                // Quiet meta row at end of group (timestamp + neutral receipt check)
                if (!item.timeText().isEmpty() || item.showChecks()) {
                    if (mine) {
                        int mxRight = ownContentRight;
                        if (item.showChecks()) {
                            RiftIcons.drawCompact(g, item.msg().read() ? RiftIcons.Icon.CHECK_DOUBLE : RiftIcons.Icon.CHECK,
                                    mxRight - RiftIcons.COMPACT_SIZE, ly,
                                    item.msg().read() ? t.receiptRead() : t.textMuted());
                            mxRight -= RiftIcons.COMPACT_SIZE + 3;
                        }
                        if (!item.timeText().isEmpty()) {
                            g.text(font, item.timeText(), mxRight - font.width(item.timeText()), ly + 1, t.textMuted(), false);
                        }
                    } else if (!item.timeText().isEmpty()) {
                        g.text(font, item.timeText(), bx, ly + 1, t.textMuted(), false);
                    }
                }
            }
            prevMine = mine;
            cursorY += bh;
        }

        // Soft top fade dissolving scrolled messages under the floating transparent header
        if (pinnedMsg == null && ctx.chatScroll > 2) {
            int bgRgb = t.bgPanel() & 0x00FFFFFF;
            g.fillGradient(ctx.mainX + 2, feedTop, ctx.mainX + ctx.mainW - 2, feedTop + 10,
                    (0xE6 << 24) | bgRgb, bgRgb);
        }

        ChatMessageActions.renderHover(ctx, g, mx, my, peerContentLeft - 4, feedTop, contentRightEdge, feedBottom);
        g.disableScissor();

        // Floating "Jump to bottom" button when scrolled up
        if (!ctx.chatPinnedToBottom && maxScroll - ctx.chatScroll > 28) {
            String jumpTxt = Component.translatable("riftcompanion.chats.jump_bottom").getString();
            int jw = font.width(jumpTxt) + 22;
            int jh = 19;
            int jx = ctx.mainX + ctx.mainW - jw - 14;
            int jy = feedBottom - jh - 6;
            boolean jHov = !overlayOpen && ctx.isInRect(mx, my, jx, jy, jw, jh);
            RiftUiTextures.drawWindowShadow(g, jx, jy, jw, jh);
            RiftUiTextures.drawRoundedPanel(g, jx, jy, jw, jh, 2,
                    jHov ? t.bgSelected() : t.bgElevated(), t.borderDefault());
            RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.CHEVRON_DOWN, jumpTxt, 2, jx, jy, jw, jh,
                    t.textPrimary(), t.textPrimary());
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();

        List<CompanionState.ChatMessage> packMsgs = new ArrayList<>();
        List<CompanionState.ChatMessage> mediaMsgs = new ArrayList<>();
        for (int i = msgs.size() - 1; i >= 0; i--) {
            CompanionState.ChatMessage m = msgs.get(i);
            if (m.sharedPackId() != null && !m.sharedPackId().isBlank()) packMsgs.add(m);
            if (m.imageUrl() != null && !m.imageUrl().isBlank()) mediaMsgs.add(m);
        }

        // Recessed segmented track: [modpacks] [media]
        int tabY = top + 6;
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;
        String pTab = Component.translatable("riftcompanion.profile.tab_packs").getString() + " (" + packMsgs.size() + ")";
        String mTab = Component.translatable("riftcompanion.profile.tab_media").getString() + " (" + mediaMsgs.size() + ")";
        int pw = font.width(pTab) + 14;
        int mw = font.width(mTab) + 14;
        int trackW = pw + mw + 4;
        int startX = x + (w - trackW) / 2;

        RiftUiTextures.drawRoundedRect(g, startX, tabY, trackW, 20, 1, t.bgRecessed());
        if (!ctx.chatAttachmentsMediaTab) {
            RiftUiTextures.drawRoundedRect(g, startX + 2, tabY + 2, pw, 16, 1, t.bgSelected());
        }
        RiftUiTextures.drawTextCentered(g, font, pTab, startX + 2, tabY + 2, pw, 16,
                !ctx.chatAttachmentsMediaTab ? t.textPrimary() : t.textMuted());
        ctx.dynamicHitRects.add(new HubContext.HitRect(startX + 2, tabY + 2, pw, 16, () -> {
            ctx.playClick();
            ctx.chatAttachmentsMediaTab = false;
            ctx.chatAttachmentsScroll = 0;
        }));

        int mxBtn = startX + 2 + pw;
        if (ctx.chatAttachmentsMediaTab) {
            RiftUiTextures.drawRoundedRect(g, mxBtn, tabY + 2, mw, 16, 1, t.bgSelected());
        }
        RiftUiTextures.drawTextCentered(g, font, mTab, mxBtn, tabY + 2, mw, 16,
                ctx.chatAttachmentsMediaTab ? t.textPrimary() : t.textMuted());
        ctx.dynamicHitRects.add(new HubContext.HitRect(mxBtn, tabY + 2, mw, 16, () -> {
            ctx.playClick();
            ctx.chatAttachmentsMediaTab = true;
            ctx.chatAttachmentsScroll = 0;
        }));

        int listTop = tabY + 26;
        int listH = Math.max(20, bottom - listTop - 4);

        if (!ctx.chatAttachmentsMediaTab) {
            if (packMsgs.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.no_shared"),
                        x, listTop, w, listH, t.textMuted());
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
                RiftUiTextures.drawRoundedRect(g, x, y, w - 6, 30, 2, hov ? t.bgCardHover() : t.bgCard());
                RiftIcons.draw(g, RiftIcons.Icon.MODPACK, x + 7, y + 9, 12, t.textSecondary());
                String name = m.sharedPackName() != null && !m.sharedPackName().isBlank() ? m.sharedPackName() : m.sharedPackId();
                g.text(font, font.plainSubstrByWidth(name, w - 50), x + 24, y + 6, t.textPrimary(), false);
                g.text(font, HubContext.formatMessageTime(m.createdAt()), x + 24, y + 17, t.textMuted(), false);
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
                        x, listTop, w, listH, t.textMuted());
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
                RiftUiTextures.drawRoundedRect(g, cx, cy, cellW, cellH, 1, t.bgRecessed());
                ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), m.imageUrl());
                if (tex != null) {
                    g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                            cx, cy, 0, 0, cellW, cellH,
                            tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                    RiftUiTextures.drawCornerNotches(g, cx, cy, cellW, cellH, 1, t.bgPanel());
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
        RiftTheme t = ctx.theme();
        boolean hov = enabled && !overlayOpen && ctx.isInRect(mx, my, x, y, w, h);
        if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.inkHover());
        }
        RiftIcons.drawCompactCentered(g, icon, x, y, w, h,
                enabled ? (hov ? t.textPrimary() : t.textSecondary()) : t.textSubtle());
        if (enabled) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
                ctx.playClick();
                action.run();
            }));
        }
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
