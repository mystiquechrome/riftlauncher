package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;
import net.minecraft.util.FormattedCharSequence;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Full Rift Launcher parity profile view for both Own Profile and Remote Player Profile:
 * - Clean top Back navigation bar ABOVE the hero banner card (never overlapping the avatar head)
 * - Cinematic banner, overlapping avatar, inline status/last-seen, crisp non-shadow Message + [UserCheck v] dropdown
 * - Invariant 2-column Wall layout matching Rift Launcher:
 *     Left rail: Compact Stats card (hours / modpacks / friends) + Always-visible Mutual Friends / Friends card
 *     Right column: Wall Composer (with own avatar) + Wall Posts (avatar, guest badge, inline Edit, morph-Delete)
 * - TikTok-style collapsible threaded comments (root comments + flat 1-level reply sub-groups,
 *   "View N replies" / "Hide", Author ▸ Target, Reply button, reply context pill, like & morph-delete)
 */
final class ProfileView {
    private static final int COMMENTS_PREVIEW_LIMIT = 4;

    private ProfileView() {}

    static void renderMyProfile(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String myName = ctx.resolveOwnUsername(me);
        UUID myUuid = ctx.resolveOwnUuid(me, myName);
        renderUnifiedProfile(
                ctx, g, mx, my,
                true, "me", myName, myUuid,
                me.bio(), me.bannerArgb(), me.bannerUrl(), me.customAvatarUrl(),
                me.presence(), "", "", "", me.playtimeHours(), me.friendsCount(),
                List.of(), null
        );
    }

    static void renderFriendProfile(HubContext ctx, GuiGraphicsExtractor g, CompanionState.FriendInfo friend, int mx, int my) {
        renderUnifiedProfile(
                ctx, g, mx, my,
                false, friend.id(), friend.username(), friend.parsedUuid(),
                friend.bio(), friend.bannerArgb(), friend.bannerUrl(), friend.customAvatarUrl(),
                friend.presence(), friend.playingLabel(), friend.serverAddress(), friend.lastSeenAt(),
                friend.playtimeHours(), friend.friendsCount(),
                friend.mutualFriendIds(), friend
        );
    }

    private static void renderUnifiedProfile(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int mx,
            int my,
            boolean isMe,
            String ownerId,
            String displayName,
            UUID uuid,
            String bio,
            int bannerArgb,
            String bannerUrl,
            String customAvatarUrl,
            String presence,
            String playingLabel,
            String serverAddress,
            String lastSeenAt,
            double playtimeHours,
            int friendsCount,
            List<String> mutualFriendIds,
            CompanionState.FriendInfo remote
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();

        CompanionState.Snapshot snap = ctx.state.getSnapshot();
        List<CompanionState.WallPostInfo> wallPosts = ctx.state.getWallPostsFor(ownerId);
        List<CompanionState.WallPostInfo> guestPosts = ctx.state.getGuestWallPostsFor(ownerId);

        List<CompanionState.PackInfo> profilePacks = new ArrayList<>();
        for (CompanionState.PackInfo p : snap.packs()) {
            boolean mine = "me".equals(p.ownerId()) || (snap.me().id() != null && snap.me().id().equals(p.ownerId()));
            if (isMe ? (mine && !"private".equals(p.visibility())) : ownerId.equals(p.ownerId())) {
                profilePacks.add(p);
            }
        }

        List<String> mediaImages = new ArrayList<>();
        for (CompanionState.WallPostInfo post : wallPosts) {
            mediaImages.addAll(post.images());
        }

        List<CompanionState.FriendInfo> railFriends = new ArrayList<>();
        if (isMe) {
            for (CompanionState.FriendInfo f : snap.friends()) {
                if (f.isFriend()) railFriends.add(f);
            }
        } else if (mutualFriendIds != null && !mutualFriendIds.isEmpty()) {
            Set<String> allowed = new HashSet<>(mutualFriendIds);
            for (CompanionState.FriendInfo f : snap.friends()) {
                if (allowed.contains(f.id())) railFriends.add(f);
            }
        }

        boolean canPostOnWall = isMe || (remote != null && remote.isFriend());
        boolean showWallComposer = canPostOnWall
                && (ctx.profileTab == HubContext.ProfileTab.WALL
                    || (!isMe && ctx.profileTab == HubContext.ProfileTab.GUESTBOOK));

        int viewX = ctx.mainX + 10;
        int panelTop = ctx.islandY + 8;
        int viewBottom = ctx.islandY + ctx.islandH - 8;
        int viewW = ctx.mainW - 25; // reserve 5px for scrollbar

        // Clean top navigation strip ABOVE the banner for remote profiles (never sits on top of the avatar head!)
        int viewTop = panelTop;
        if (!isMe && remote != null) {
            String backTxt = Component.translatable(remote.isFriend()
                    ? "riftcompanion.profile.back_to_chat_full"
                    : "riftcompanion.discover.title").getString();
            int btnH = 19;
            int bw = font.width(backTxt) + 24;
            boolean bHov = !overlayOpen && ctx.isInRect(mx, my, viewX, panelTop, bw, btnH);
            RiftUiTextures.drawButtonBox(g, viewX, panelTop, bw, btnH, false, true, bHov, accent);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.BACK, backTxt, 3,
                    viewX, panelTop, bw, btnH,
                    bHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY,
                    bHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            ctx.dynamicHitRects.add(new HubContext.HitRect(viewX, panelTop, bw, btnH, () -> {
                ctx.playClick();
                if (remote.isFriend()) {
                    ctx.screen.selectFriend(remote.id(), HubContext.SocialMode.CHAT);
                } else {
                    ctx.screen.openDiscoverMode();
                }
            }));
            viewTop = panelTop + btnH + 6;
        }

        int viewH = Math.max(40, viewBottom - viewTop);

        // Hide wall/edit/comment EditBoxes by default; visible only when positioned inside scissor
        if (ctx.wallPostBox != null) ctx.wallPostBox.visible = false;
        if (ctx.wallEditPostBox != null) ctx.wallEditPostBox.visible = false;
        if (ctx.wallCommentBox != null) ctx.wallCommentBox.visible = false;

        int scroll = Math.max(0, ctx.profileScroll);
        int y = viewTop - scroll;
        int startY = y;

        g.enableScissor(ctx.mainX + 4, viewTop, ctx.mainX + ctx.mainW - 4, viewBottom);

        // ==================== 1. HERO BANNER CARD ====================
        int bannerH = 50;
        boolean hasBio = bio != null && !bio.isBlank();
        boolean hasPlaying = !isMe && "in_game".equalsIgnoreCase(presence) && playingLabel != null && !playingLabel.isBlank();
        List<FormattedCharSequence> bioLines = hasBio ? font.split(Component.literal(bio), Math.max(90, viewW - 76)) : List.of();
        int bioH = Math.min(2, bioLines.size()) * 10;
        int heroBodyH = 34 + bioH + (hasPlaying ? 17 : 0);
        int tabBarH = 22;
        int heroH = bannerH + heroBodyH + tabBarH;

        if (y + heroH >= viewTop && y <= viewBottom) {
            RiftUiTextures.drawPanel(g, viewX, y, viewW, heroH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);

            // Clean unobstructed banner fill or uploaded banner image
            ChatImageCache.LoadedTex bannerTex = (bannerUrl != null && !bannerUrl.isBlank())
                    ? ctx.chatImages.getOrRequestThumb(ctx.mc(), bannerUrl)
                    : null;
            if (bannerTex != null) {
                g.blit(RenderPipelines.GUI_TEXTURED, bannerTex.id(),
                        viewX + 1, y + 1, 0, 0, viewW - 2, bannerH,
                        bannerTex.width(), bannerTex.height(),
                        bannerTex.width(), bannerTex.height(), 0xFFFFFFFF);
                g.fillGradient(viewX + 1, y + 1, viewX + viewW - 1, y + bannerH + 1, 0x18141414, 0xE6262626);
            } else {
                g.fillGradient(viewX + 1, y + 1, viewX + viewW - 1, y + bannerH + 1,
                        RiftUiTextures.withAlpha(bannerArgb, 0xDC),
                        RiftUiTextures.withAlpha(bannerArgb, 0x18));
            }

            // Overlapping Avatar
            int avSize = 38;
            int avX = viewX + 10;
            int avY = y + bannerH - 20;
            RiftUiTextures.drawRect(g, avX - 2, avY - 2, avSize + 4, avSize + 4, RiftUiTextures.BG_CARD);
            ctx.drawAvatar(g, uuid, displayName, customAvatarUrl, avX, avY, avSize, presence, RiftUiTextures.BG_CARD);

            // Right-side action buttons in hero header (odd height 19px for 100% exact text/icon centering!)
            int actRight = viewX + viewW - 8;
            int btnH = 19;
            int actY = y + bannerH + 4;
            int actClipTop = Math.max(actY, viewTop);
            int actClipH = Math.min(actY + btnH, viewBottom) - actClipTop;

            if (isMe) {
                // Wardrobe 3D shortcut
                String wLbl = Component.translatable("riftcompanion.nav.wardrobe").getString();
                int wW = font.width(wLbl) + 22;
                int wX = actRight - wW;
                boolean wHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, wX, actClipTop, wW, actClipH);
                RiftUiTextures.drawButtonBox(g, wX, actY, wW, btnH, false, true, wHov, accent);
                RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.WARDROBE, wLbl, 3,
                        wX, actY, wW, btnH,
                        wHov ? accent : RiftUiTextures.TEXT_SECONDARY,
                        wHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
                if (actClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(wX, actClipTop, wW, actClipH, () -> {
                        ctx.playClick();
                        ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE);
                    }));
                }
                actRight = wX - 4;

                // Icon-only Edit Profile button
                int edX = actRight - 19;
                boolean edHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, edX, actClipTop, 19, actClipH);
                RiftUiTextures.drawButtonBox(g, edX, actY, 19, btnH, false, true, edHov, accent);
                RiftIcons.drawCentered(g, RiftIcons.Icon.PENCIL, edX, actY, 19, btnH, edHov ? accent : RiftUiTextures.TEXT_SECONDARY);
                if (edHov) {
                    ctx.pendingTooltip = Component.translatable("riftcompanion.profile.edit_tooltip");
                }
                if (actClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(edX, actClipTop, 19, actClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) {
                            ctx.openProfileEditor();
                        }
                    }));
                }
                actRight = edX - 4;
            } else if (remote != null) {
                if (remote.isFriend()) {
                    // Clean Friend Dropdown button [UserCheck v] matching Rift Launcher screenshot 2!
                    int ddW = 29;
                    int ddX = actRight - ddW;
                    boolean ddOpen = remote.id().equals(ctx.friendMenuPeerId);
                    boolean ddHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, ddX, actClipTop, ddW, actClipH);
                    RiftUiTextures.drawPanel(g, ddX, actY, ddW, btnH,
                            ddOpen ? RiftUiTextures.BG_SELECTED : (ddHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL),
                            ddOpen ? RiftUiTextures.BORDER_DEFAULT : (ddHov ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE));
                    RiftIcons.draw(g, RiftIcons.Icon.USER_CHECK, ddX + 4, actY + (btnH - RiftIcons.SMALL_SIZE) / 2, accent);
                    RiftIcons.draw(g, ddOpen ? RiftIcons.Icon.CHEVRON_UP : RiftIcons.Icon.CHEVRON_DOWN,
                            ddX + 4 + RiftIcons.SMALL_SIZE, actY + (btnH - RiftIcons.SMALL_SIZE) / 2,
                            ddOpen || ddHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(ddX, actClipTop, ddW, actClipH, () -> {
                            ctx.playClick();
                            ctx.openFriendMenu(remote.id(), ddX + ddW, actY + btnH, false);
                        }));
                    }
                    actRight = ddX - 4;

                    // Join / Invite buttons if applicable
                    if (remote.hasJoinableServer()) {
                        String joinLbl = Component.translatable("riftcompanion.chats.join_server").getString();
                        int jW = font.width(joinLbl) + 22;
                        int jX = actRight - jW;
                        boolean jHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, jX, actClipTop, jW, actClipH);
                        RiftUiTextures.drawButtonBox(g, jX, actY, jW, btnH, true, true, jHov, accent);
                        int fg = RiftUiTextures.contrastText(accent);
                        RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.PLAY, joinLbl, 2, jX, actY, jW, btnH, fg, fg);
                        if (actClipH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(jX, actClipTop, jW, actClipH, () -> {
                                ctx.playClick();
                                ctx.joinServerAddress(remote.serverAddress(), remote.username() + "'s Server");
                            }));
                        }
                        actRight = jX - 4;
                    } else if (ctx.getCurrentServerAddress() != null) {
                        int iX = actRight - 19;
                        boolean iHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, iX, actClipTop, 19, actClipH);
                        RiftUiTextures.drawButtonBox(g, iX, actY, 19, btnH, false, true, iHov, accent);
                        RiftIcons.drawCentered(g, RiftIcons.Icon.GLOBE, iX, actY, 19, btnH, iHov ? accent : RiftUiTextures.TEXT_SECONDARY);
                        if (iHov) {
                            ctx.pendingTooltip = Component.translatable("riftcompanion.profile.invite_server");
                        }
                        if (actClipH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(iX, actClipTop, 19, actClipH, () -> {
                                ctx.playClick();
                                ctx.sendServerInvite(remote.id(), remote.username());
                            }));
                        }
                        actRight = iX - 4;
                    }

                    // Primary "[💬 Message]" accent button — crisp NO-SHADOW dark text + pixel comment icon!
                    String msgLbl = Component.translatable("riftcompanion.profile.message").getString();
                    int mW = font.width(msgLbl) + 24;
                    int mX = actRight - mW;
                    boolean mHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, mX, actClipTop, mW, actClipH);
                    boolean msgPrimary = !remote.hasJoinableServer();
                    RiftUiTextures.drawButtonBox(g, mX, actY, mW, btnH, msgPrimary, true, mHov, accent);
                    int msgFg = msgPrimary ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_PRIMARY;
                    RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.COMMENT, msgLbl, 3, mX, actY, mW, btnH, msgFg, msgFg);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(mX, actClipTop, mW, actClipH, () -> {
                            ctx.playClick();
                            ctx.screen.selectFriend(remote.id(), HubContext.SocialMode.CHAT);
                        }));
                    }
                    actRight = mX - 4;
                } else if (remote.isIncomingRequest()) {
                    String decLbl = Component.translatable("riftcompanion.requests.decline").getString();
                    int dW = font.width(decLbl) + 12;
                    int dX = actRight - dW;
                    boolean dHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, dX, actClipTop, dW, actClipH);
                    RiftUiTextures.drawButtonBox(g, dX, actY, dW, btnH, false, true, dHov, accent);
                    RiftUiTextures.drawTextCentered(g, font, decLbl, dX, actY, dW, btnH,
                            dHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(dX, actClipTop, dW, actClipH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "decline");
                        }));
                    }
                    actRight = dX - 4;

                    String accLbl = Component.translatable("riftcompanion.requests.accept").getString();
                    int aW = font.width(accLbl) + 22;
                    int aX = actRight - aW;
                    boolean aHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, aX, actClipTop, aW, actClipH);
                    RiftUiTextures.drawButtonBox(g, aX, actY, aW, btnH, true, true, aHov, accent);
                    int fg = RiftUiTextures.contrastText(accent);
                    RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.CHECK, accLbl, 2, aX, actY, aW, btnH, fg, fg);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(aX, actClipTop, aW, actClipH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "accept");
                        }));
                    }
                    actRight = aX - 4;
                } else if (remote.isOutgoingRequest()) {
                    String canLbl = Component.translatable("riftcompanion.discover.cancel").getString();
                    int cW = font.width(canLbl) + 20;
                    int cX = actRight - cW;
                    boolean cHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, cX, actClipTop, cW, actClipH);
                    RiftUiTextures.drawButtonBox(g, cX, actY, cW, btnH, false, true, cHov, accent);
                    RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.CLOSE, canLbl, 2, cX, actY, cW, btnH,
                            RiftUiTextures.TEXT_MUTED, cHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cX, actClipTop, cW, actClipH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "cancel");
                        }));
                    }
                    actRight = cX - 4;
                } else {
                    String addLbl = Component.translatable("riftcompanion.discover.add").getString();
                    int aW = font.width(addLbl) + 22;
                    int aX = actRight - aW;
                    boolean aHov = !overlayOpen && actClipH > 0 && ctx.isInRect(mx, my, aX, actClipTop, aW, actClipH);
                    RiftUiTextures.drawButtonBox(g, aX, actY, aW, btnH, true, true, aHov, accent);
                    int fg = RiftUiTextures.contrastText(accent);
                    RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.USER_PLUS, addLbl, 3, aX, actY, aW, btnH, fg, fg);
                    if (actClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(aX, actClipTop, aW, actClipH, () -> {
                            ctx.playClick();
                            if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "send_request");
                        }));
                    }
                    actRight = aX - 4;
                }
            }

            // Click-to-copy Username + Inline Presence / "last seen X ago" matching Screenshot 2!
            int nameX = avX + avSize + 8;
            int nameY = RiftUiTextures.centerTextY(actY, btnH);
            int availNameArea = Math.max(48, actRight - nameX - 4);
            String statusStr;
            int statusColor;
            if (!isMe && "offline".equalsIgnoreCase(presence) && lastSeenAt != null && !lastSeenAt.isBlank()) {
                statusStr = Component.translatable("riftcompanion.profile.last_seen",
                        HubContext.formatShortRelativeTime(lastSeenAt, ru)).getString();
                statusColor = RiftUiTextures.TEXT_MUTED;
            } else {
                statusStr = Component.translatable(RiftUiTextures.presenceKey(presence)).getString();
                statusColor = RiftUiTextures.presenceColor(presence);
            }

            int fullNameW = font.width(displayName);
            int statusW = font.width(statusStr);
            boolean inlineStatus = (fullNameW + 7 + statusW) <= availNameArea;
            String clippedName = inlineStatus ? displayName : font.plainSubstrByWidth(displayName, availNameArea);
            int clippedNameW = font.width(clippedName);

            int nClipTop = Math.max(nameY - 1, viewTop);
            int nClipH = Math.min(nameY + 10, viewBottom) - nClipTop;
            boolean nameHov = !overlayOpen && nClipH > 0 && ctx.isInRect(mx, my, nameX - 1, nClipTop, clippedNameW + 2, nClipH);
            g.text(font, clippedName, nameX, nameY, nameHov ? accent : RiftUiTextures.TEXT_PRIMARY, false);
            if (nameHov) {
                ctx.pendingTooltip = Component.translatable("riftcompanion.profile.click_copy_name");
            }
            if (nClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(nameX - 1, nClipTop, clippedNameW + 2, nClipH, () -> {
                    ctx.playClick();
                    ctx.copyToClipboard(displayName, "riftcompanion.profile.name_copied");
                }));
            }

            int infoY;
            if (inlineStatus) {
                g.text(font, statusStr, nameX + clippedNameW + 7, nameY, statusColor, false);
                infoY = nameY + 13;
            } else {
                g.text(font, font.plainSubstrByWidth(statusStr, availNameArea), nameX, nameY + 11, statusColor, false);
                infoY = nameY + 22;
            }

            for (int i = 0; i < Math.min(2, bioLines.size()); i++) {
                g.text(font, bioLines.get(i), nameX, infoY, RiftUiTextures.TEXT_SECONDARY, false);
                infoY += 10;
            }

            if (hasPlaying) {
                String playTxt = font.plainSubstrByWidth(playingLabel, Math.max(60, viewW - 96));
                int pillW = font.width(playTxt) + 10;
                RiftUiTextures.drawTag(g, font, playTxt, nameX, infoY + 1, 15,
                        RiftUiTextures.withAlpha(accent, 0x20), RiftUiTextures.withAlpha(accent, 0x55), accent);
                if (serverAddress != null && !serverAddress.isBlank()) {
                    int ipX = nameX + pillW + 4;
                    String ipShort = font.plainSubstrByWidth(serverAddress, Math.max(36, (viewX + viewW - 10) - ipX - 20));
                    int ipW = font.width(ipShort) + 20;
                    int icTop = Math.max(infoY + 1, viewTop);
                    int icH = Math.min(infoY + 16, viewBottom) - icTop;
                    boolean ipHov = !overlayOpen && icH > 0 && ctx.isInRect(mx, my, ipX, icTop, ipW, icH);
                    RiftUiTextures.drawPanel(g, ipX, infoY + 1, ipW, 15,
                            ipHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.COPY, ipShort, 2, ipX, infoY + 1, ipW, 15,
                            ipHov ? accent : RiftUiTextures.TEXT_MUTED,
                            ipHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
                    if (icH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(ipX, icTop, ipW, icH, () -> {
                            ctx.playClick();
                            ctx.copyToClipboard(serverAddress, "riftcompanion.profile.ip_copied");
                        }));
                    }
                }
            }

            // 4 Social Navigation Tabs at bottom of Hero Card (no drop shadow, exact centered Y!)
            int tabY = y + heroH - tabBarH;
            RiftUiTextures.drawHorizontalLine(g, viewX + 8, tabY, viewW - 16, RiftUiTextures.BORDER_SUBTLE);
            HubContext.ProfileTab[] tabs = HubContext.ProfileTab.values();
            String[] tabLabels = {
                    Component.translatable("riftcompanion.profile.tab_wall").getString() + " " + wallPosts.size(),
                    Component.translatable("riftcompanion.profile.tab_media_full").getString() + " " + mediaImages.size(),
                    Component.translatable("riftcompanion.profile.tab_packs_full").getString() + " " + profilePacks.size(),
                    Component.translatable("riftcompanion.profile.tab_guestbook_full").getString() + " " + guestPosts.size()
            };
            int tx = viewX + 8;
            int tClipTop = Math.max(tabY, viewTop);
            int tClipH = Math.min(tabY + tabBarH, viewBottom) - tClipTop;
            for (int i = 0; i < tabs.length; i++) {
                HubContext.ProfileTab tab = tabs[i];
                String lbl = tabLabels[i];
                int tw = font.width(lbl) + 10;
                boolean active = ctx.profileTab == tab;
                boolean hov = !overlayOpen && tClipH > 0 && ctx.isInRect(mx, my, tx, tClipTop, tw, tClipH);
                RiftUiTextures.drawTextCentered(g, font, lbl, tx, tabY, tw, tabBarH - 2,
                        active ? RiftUiTextures.TEXT_PRIMARY : (hov ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.TEXT_MUTED));
                if (active) {
                    RiftUiTextures.drawRect(g, tx + 2, tabY + tabBarH - 2, tw - 4, 2, accent);
                }
                if (tClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(tx, tClipTop, tw, tClipH, () -> {
                        ctx.playClick();
                        ctx.profileTab = tab;
                        ctx.profileScroll = 0;
                    }));
                }
                tx += tw + 4;
            }
        }
        y += heroH + 7;

        // ==================== 2. TAB CONTENT ====================
        switch (ctx.profileTab) {
            case WALL -> {
                // INVARIANT 2-COLUMN LAYOUT MATCHING SCREENSHOT 2 (Left Stats+Mutuals Rail | Right Composer+Wall Feed)
                int colGap = 8;
                int leftW = Math.min(132, Math.max(112, (viewW * 33) / 100));
                int leftX = viewX;
                int rightX = viewX + leftW + colGap;
                int rightW = viewW - leftW - colGap;

                int leftY = y;
                int rightY = y;

                // ---- LEFT RAIL CARD 1: Compact Vertical Stats Card (hours played / modpacks / friends) ----
                int statsH = 54;
                if (leftY + statsH >= viewTop && leftY <= viewBottom) {
                    RiftUiTextures.drawPanel(g, leftX, leftY, leftW, statsH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    String hrsVal = String.valueOf(Math.max(0, Math.round(playtimeHours)));
                    drawStatRow(g, font, leftX, leftY + 5, leftW, 14, RiftIcons.Icon.CLOCK,
                            Component.translatable("riftcompanion.profile.stat_hours_full").getString(), hrsVal);
                    drawStatRow(g, font, leftX, leftY + 20, leftW, 14, RiftIcons.Icon.MODPACK,
                            Component.translatable("riftcompanion.profile.stat_packs_full").getString(), String.valueOf(profilePacks.size()));
                    drawStatRow(g, font, leftX, leftY + 35, leftW, 14, RiftIcons.Icon.PLAYERS,
                            Component.translatable("riftcompanion.profile.stat_friends_full").getString(), String.valueOf(friendsCount));
                }
                leftY += statsH + 6;

                // ---- LEFT RAIL CARD 2: Mutual Friends / Friends Card (ALWAYS visible, matching Screenshot 2!) ----
                if (railFriends.isEmpty()) {
                    String emptyMsg = Component.translatable(isMe
                            ? "riftcompanion.chats.empty_friends"
                            : "riftcompanion.profile.no_mutuals").getString();
                    List<FormattedCharSequence> emptyLines = font.split(Component.literal(emptyMsg), Math.max(60, leftW - 16));
                    int boxH = 22 + emptyLines.size() * 10 + 6;
                    if (leftY + boxH >= viewTop && leftY <= viewBottom) {
                        RiftUiTextures.drawPanel(g, leftX, leftY, leftW, boxH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        String title = Component.translatable(isMe
                                ? "riftcompanion.profile.stat_friends_full"
                                : "riftcompanion.profile.mutual_friends").getString();
                        g.text(font, font.plainSubstrByWidth(title, leftW - 26), leftX + 8, leftY + 7, RiftUiTextures.TEXT_PRIMARY, false);
                        g.text(font, "0", leftX + leftW - 8 - font.width("0"), leftY + 7, RiftUiTextures.TEXT_MUTED, false);
                        int ey = leftY + 21;
                        for (FormattedCharSequence line : emptyLines) {
                            g.text(font, line, leftX + 8, ey, RiftUiTextures.TEXT_MUTED, false);
                            ey += 10;
                        }
                    }
                    leftY += boxH + 6;
                } else {
                    int visibleCount = ctx.profileFriendsExpanded ? railFriends.size() : Math.min(6, railFriends.size());
                    int cols = 3;
                    int rows = (visibleCount + cols - 1) / cols;
                    int cellH = 31;
                    boolean hasMore = railFriends.size() > 6;
                    int boxH = 22 + rows * cellH + (hasMore ? 19 : 5);

                    if (leftY + boxH >= viewTop && leftY <= viewBottom) {
                        RiftUiTextures.drawPanel(g, leftX, leftY, leftW, boxH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        String title = Component.translatable(isMe
                                ? "riftcompanion.profile.stat_friends_full"
                                : "riftcompanion.profile.mutual_friends").getString();
                        String cntStr = String.valueOf(railFriends.size());
                        g.text(font, font.plainSubstrByWidth(title, leftW - 22 - font.width(cntStr)), leftX + 8, leftY + 7, RiftUiTextures.TEXT_PRIMARY, false);
                        g.text(font, cntStr, leftX + leftW - 8 - font.width(cntStr), leftY + 7, RiftUiTextures.TEXT_MUTED, false);

                        int cellW = (leftW - 12) / cols;
                        for (int i = 0; i < visibleCount; i++) {
                            CompanionState.FriendInfo f = railFriends.get(i);
                            int r = i / cols;
                            int c = i % cols;
                            int cx = leftX + 6 + c * cellW;
                            int cy = leftY + 20 + r * cellH;
                            int fcTop = Math.max(cy, viewTop);
                            int fcH = Math.min(cy + cellH - 2, viewBottom) - fcTop;
                            boolean hov = !overlayOpen && fcH > 0 && ctx.isInRect(mx, my, cx, fcTop, cellW - 1, fcH);
                            if (hov) RiftUiTextures.drawRect(g, cx, cy, cellW - 1, cellH - 2, RiftUiTextures.BG_SELECTED);
                            ctx.drawAvatar(g, f.parsedUuid(), f.username(), f.customAvatarUrl(),
                                    cx + (cellW - 17) / 2, cy + 2, 16, f.presence(),
                                    hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED);
                            String fn = font.plainSubstrByWidth(f.username(), cellW - 4);
                            RiftUiTextures.drawCenteredText(g, font, fn, cx + (cellW - 1) / 2, cy + 20,
                                    hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                            if (fcH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(cx, fcTop, cellW - 1, fcH, () -> {
                                    ctx.playClick();
                                    ctx.profileTab = HubContext.ProfileTab.WALL;
                                    ctx.profileFriendsExpanded = false;
                                    ctx.screen.selectFriend(f.id(), HubContext.SocialMode.FRIEND_PROFILE);
                                }));
                            }
                        }

                        if (hasMore) {
                            int btnY = leftY + boxH - 17;
                            int bcTop = Math.max(btnY, viewTop);
                            int bcH = Math.min(btnY + 13, viewBottom) - bcTop;
                            boolean bHov = !overlayOpen && bcH > 0 && ctx.isInRect(mx, my, leftX + 6, bcTop, leftW - 12, bcH);
                            RiftUiTextures.drawRect(g, leftX + 6, btnY, leftW - 12, 13,
                                    bHov ? RiftUiTextures.BG_SELECTED : 0x10FFFFFF);
                            String moreTxt = ctx.profileFriendsExpanded
                                    ? Component.translatable("riftcompanion.profile.show_less").getString()
                                    : Component.translatable("riftcompanion.profile.show_all", railFriends.size()).getString();
                            RiftUiTextures.drawTextCentered(g, font, font.plainSubstrByWidth(moreTxt, leftW - 16),
                                    leftX + 6, btnY, leftW - 12, 13, RiftUiTextures.TEXT_SECONDARY);
                            if (bcH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(leftX + 6, bcTop, leftW - 12, bcH, () -> {
                                    ctx.playClick();
                                    ctx.profileFriendsExpanded = !ctx.profileFriendsExpanded;
                                }));
                            }
                        }
                    }
                    leftY += boxH + 6;
                }

                // ---- RIGHT COLUMN: Wall Composer + Posts Feed ----
                if (showWallComposer) {
                    rightY = renderWallComposer(ctx, g, rightX, rightY, rightW, viewTop, viewBottom, isMe, ownerId, displayName, mx, my);
                }

                if (wallPosts.isEmpty()) {
                    if (rightY + 34 >= viewTop && rightY <= viewBottom) {
                        RiftUiTextures.drawPanel(g, rightX, rightY, rightW, 34, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.wall_empty"),
                                rightX, rightY, rightW, 34, RiftUiTextures.TEXT_MUTED);
                    }
                    rightY += 40;
                } else {
                    for (CompanionState.WallPostInfo post : wallPosts) {
                        rightY = renderWallPostCard(ctx, g, post, isMe, rightX, rightY, rightW, viewTop, viewBottom, mx, my);
                    }
                }

                y = Math.max(leftY, rightY);
            }

            case MEDIA -> {
                if (mediaImages.isEmpty()) {
                    if (y + 34 >= viewTop && y <= viewBottom) {
                        RiftUiTextures.drawPanel(g, viewX, y, viewW, 34, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.media_empty"),
                                viewX, y, viewW, 34, RiftUiTextures.TEXT_MUTED);
                    }
                    y += 40;
                } else {
                    int cols = 3;
                    int gap = 6;
                    int cellW = (viewW - gap * (cols - 1)) / cols;
                    int cellH = Math.max(54, (cellW * 10) / 16);
                    int rows = (mediaImages.size() + cols - 1) / cols;
                    for (int i = 0; i < mediaImages.size(); i++) {
                        int r = i / cols;
                        int c = i % cols;
                        int cx = viewX + c * (cellW + gap);
                        int cy = y + r * (cellH + gap);
                        if (cy + cellH < viewTop || cy > viewBottom) continue;
                        int cTop = Math.max(cy, viewTop);
                        int cH = Math.min(cy + cellH, viewBottom) - cTop;
                        boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cx, cTop, cellW, cH);
                        RiftUiTextures.drawPanel(g, cx, cy, cellW, cellH, RiftUiTextures.BG_RECESSED,
                                hov ? RiftUiTextures.withAlpha(accent, 0xAA) : RiftUiTextures.BORDER_SUBTLE);
                        String imgUrl = mediaImages.get(i);
                        ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), imgUrl);
                        if (tex != null) {
                            g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                                    cx + 1, cy + 1, 0, 0, cellW - 2, cellH - 2,
                                    tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                        } else {
                            RiftIcons.drawCentered(g, RiftIcons.Icon.IMAGE, cx, cy, cellW, cellH, RiftUiTextures.TEXT_SUBTLE);
                        }
                        if (cH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                                ctx.playClick();
                                ctx.closePopovers();
                                ctx.chatLightboxImageUrl = imgUrl;
                            }));
                        }
                    }
                    y += rows * (cellH + gap);
                }
            }

            case PACKS -> {
                if (profilePacks.isEmpty()) {
                    if (y + 34 >= viewTop && y <= viewBottom) {
                        RiftUiTextures.drawPanel(g, viewX, y, viewW, 34, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.no_shared"),
                                viewX, y, viewW, 34, RiftUiTextures.TEXT_MUTED);
                    }
                    y += 40;
                } else {
                    for (CompanionState.PackInfo pack : profilePacks) {
                        if (y + HubContext.PACK_ROW_H >= viewTop && y <= viewBottom) {
                            ctx.renderPackCardRow(g, pack, viewX, y, viewW, viewTop, viewBottom, mx, my);
                        }
                        y += HubContext.PACK_ROW_H;
                    }
                }
            }

            case GUESTBOOK -> {
                if (showWallComposer) {
                    y = renderWallComposer(ctx, g, viewX, y, viewW, viewTop, viewBottom, isMe, ownerId, displayName, mx, my);
                }
                if (guestPosts.isEmpty()) {
                    if (y + 34 >= viewTop && y <= viewBottom) {
                        RiftUiTextures.drawPanel(g, viewX, y, viewW, 34, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.guestbook_empty"),
                                viewX, y, viewW, 34, RiftUiTextures.TEXT_MUTED);
                    }
                    y += 40;
                } else {
                    for (CompanionState.WallPostInfo post : guestPosts) {
                        y = renderWallPostCard(ctx, g, post, isMe, viewX, y, viewW, viewTop, viewBottom, mx, my);
                    }
                }
            }
        }

        g.disableScissor();

        int contentH = Math.max(0, y - startY + 6);
        int maxScroll = Math.max(0, contentH - viewH);
        ctx.profileScroll = Math.clamp(ctx.profileScroll, 0, maxScroll);
        ctx.drawDraggableScrollbar(g, "profile_main", ctx.mainX + ctx.mainW - 7, viewTop, viewH,
                ctx.profileScroll, maxScroll, contentH, mx, my, val -> ctx.profileScroll = val);
    }

    private static void drawStatRow(
            GuiGraphicsExtractor g,
            Font font,
            int cardX,
            int rowY,
            int cardW,
            int rowH,
            RiftIcons.Icon icon,
            String label,
            String value
    ) {
        RiftIcons.draw(g, icon, cardX + 7, rowY + (rowH - RiftIcons.SMALL_SIZE) / 2, RiftUiTextures.TEXT_SUBTLE);
        int valW = font.width(value);
        int maxLblW = Math.max(24, cardW - 30 - valW);
        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(label, maxLblW),
                cardX + 21, rowY, rowH, RiftUiTextures.TEXT_MUTED);
        RiftUiTextures.drawTextCenteredY(g, font, value, cardX + cardW - 8 - valW, rowY, rowH, RiftUiTextures.TEXT_PRIMARY);
    }

    private static int renderWallComposer(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int viewTop,
            int viewBottom,
            boolean isMe,
            String wallOwnerId,
            String wallOwnerName,
            int mx,
            int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean hasChip = ctx.wallPostAttachedPackId != null || ctx.wallPostAttachedShot != null;
        int boxH = hasChip ? 70 : 52;

        if (y + boxH >= viewTop && y <= viewBottom) {
            RiftUiTextures.drawPanel(g, x, y, w, boxH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

            // Own avatar + text input row (matching Screenshot 2!)
            CompanionState.MeInfo me = ctx.state.getSnapshot().me();
            String myName = ctx.resolveOwnUsername(me);
            UUID myUuid = ctx.resolveOwnUuid(me, myName);
            ctx.drawAvatar(g, myUuid, myName, me.customAvatarUrl(), x + 7, y + 6, 17, null, RiftUiTextures.BG_RECESSED);

            ctx.wallPostBoxX = x + 28;
            ctx.wallPostBoxY = y + 5;
            ctx.wallPostBoxW = w - 34;
            ctx.wallPostBoxH = 19;
            boolean focused = ctx.wallPostBox != null && ctx.wallPostBox.isFocused();
            RiftUiTextures.drawInputBox(g, ctx.wallPostBoxX, ctx.wallPostBoxY, ctx.wallPostBoxW, ctx.wallPostBoxH, focused, accent);
            if (ctx.wallPostBox != null) {
                Component hint = isMe
                        ? Component.translatable("riftcompanion.profile.wall_hint")
                        : Component.translatable("riftcompanion.profile.wall_guest_hint", wallOwnerName);
                ctx.wallPostBox.setHint(hint);
                boolean fits = ctx.wallPostBoxY >= viewTop - 2 && ctx.wallPostBoxY + ctx.wallPostBoxH <= viewBottom + 2;
                ctx.wallPostBox.setX(ctx.wallPostBoxX + 5);
                ctx.wallPostBox.setY(RiftUiTextures.centerTextY(ctx.wallPostBoxY, ctx.wallPostBoxH));
                ctx.wallPostBox.setWidth(ctx.wallPostBoxW - 10);
                ctx.wallPostBox.visible = fits;
            }

            int rowY = y + 27;
            if (hasChip) {
                String chipTxt = ctx.wallPostAttachedShot != null
                        ? ctx.wallPostAttachedShot.getFileName().toString()
                        : (ctx.state.findPackById(ctx.wallPostAttachedPackId) != null
                                ? ctx.state.findPackById(ctx.wallPostAttachedPackId).name()
                                : "Modpack");
                String clipped = font.plainSubstrByWidth(chipTxt, w - 42);
                int cw = font.width(clipped) + 20;
                RiftUiTextures.drawPanel(g, x + 6, rowY, cw, 15, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_DEFAULT);
                RiftUiTextures.drawTextCenteredY(g, font, clipped, x + 10, rowY, 15, accent);
                int cx = x + 6 + cw - 14;
                int cTop = Math.max(rowY, viewTop);
                int cH = Math.min(rowY + 15, viewBottom) - cTop;
                RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, cx, rowY, 13, 15, RiftUiTextures.TEXT_MUTED);
                if (cH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, 13, cH, () -> {
                        ctx.playClick();
                        ctx.wallPostAttachedShot = null;
                        ctx.wallPostAttachedPackId = null;
                    }));
                }
                rowY += 18;
            }

            RiftUiTextures.drawHorizontalLine(g, x + 6, rowY - 1, w - 12, RiftUiTextures.BORDER_SUBTLE);
            rowY += 3;

            int btnH = 17;
            int bClipTop = Math.max(rowY, viewTop);
            int bClipH = Math.min(rowY + btnH, viewBottom) - bClipTop;

            // Attach Image/Screenshot button
            int shotBtnX = x + 6;
            String shotLbl = Component.translatable("riftcompanion.profile.image_btn").getString();
            int shotW = font.width(shotLbl) + 20;
            boolean shotHov = !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, shotBtnX, bClipTop, shotW, bClipH);
            RiftUiTextures.drawButtonBox(g, shotBtnX, rowY, shotW, btnH, false, true, shotHov, accent);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.IMAGE, shotLbl, 3, shotBtnX, rowY, shotW, btnH,
                    shotHov ? accent : RiftUiTextures.TEXT_SECONDARY,
                    shotHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            if (bClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(shotBtnX, bClipTop, shotW, bClipH, () -> {
                    ctx.playClick();
                    ctx.closePopovers();
                    if (ctx.mc() != null) ctx.gallery.refresh(ctx.mc());
                    ctx.wallAttachPopoverOpen = true;
                    ctx.wallAttachSubMode = HubContext.AttachSubMode.SCREENSHOTS;
                    ctx.wallAttachScroll = 0;
                }));
            }

            // Attach Modpack button
            int packBtnX = shotBtnX + shotW + 4;
            String packLbl = Component.translatable("riftcompanion.profile.attach_pack").getString();
            int packW = font.width(packLbl) + 20;
            boolean packHov = !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, packBtnX, bClipTop, packW, bClipH);
            RiftUiTextures.drawButtonBox(g, packBtnX, rowY, packW, btnH, false, true, packHov, accent);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.MODPACK, packLbl, 3, packBtnX, rowY, packW, btnH,
                    packHov ? accent : RiftUiTextures.TEXT_SECONDARY,
                    packHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            if (bClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(packBtnX, bClipTop, packW, bClipH, () -> {
                    ctx.playClick();
                    ctx.closePopovers();
                    ctx.wallAttachPopoverOpen = true;
                    ctx.wallAttachSubMode = HubContext.AttachSubMode.MODPACKS;
                    ctx.wallAttachScroll = 0;
                }));
            }

            // Publish Post accent button (crisp shadow=false centered text!)
            String pubLbl = Component.translatable("riftcompanion.profile.post_btn").getString();
            int pubW = Math.max(36, font.width(pubLbl) + 12);
            int pubX = x + w - pubW - 6;
            boolean canSend = (ctx.wallPostDraft != null && !ctx.wallPostDraft.isBlank()) || hasChip;
            boolean pubHov = canSend && !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, pubX, bClipTop, pubW, bClipH);
            RiftUiTextures.drawButtonBox(g, pubX, rowY, pubW, btnH, true, canSend, pubHov, accent);
            RiftUiTextures.drawTextCentered(g, font, pubLbl, pubX, rowY, pubW, btnH,
                    canSend ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SUBTLE);
            if (canSend && bClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(pubX, bClipTop, pubW, bClipH, () -> {
                    ctx.playClick();
                    submitWallPost(ctx, wallOwnerId);
                }));
            }
        }
        return y + boxH + 6;
    }

    static void submitWallPost(HubContext ctx, String wallOwnerId) {
        if (!ctx.requireConnected()) return;
        String txt = ctx.wallPostDraft != null ? ctx.wallPostDraft.trim() : "";
        String packId = ctx.wallPostAttachedPackId;
        var shotPath = ctx.wallPostAttachedShot;
        if (txt.isEmpty() && packId == null && shotPath == null) return;

        ctx.wallPostDraft = "";
        ctx.wallPostAttachedPackId = null;
        ctx.wallPostAttachedShot = null;
        if (ctx.wallPostBox != null) ctx.wallPostBox.setValue("");

        if (shotPath != null) {
            ctx.gallery.encodeDataUrlAsync(shotPath, dataUrl -> {
                if (ctx.mc() != null) {
                    ctx.mc().execute(() -> {
                        ctx.ipc.createWallPost(txt, dataUrl, packId, wallOwnerId);
                        ctx.showNotice(Component.translatable("riftcompanion.profile.posted_notice").getString());
                    });
                }
            });
        } else {
            ctx.ipc.createWallPost(txt, null, packId, wallOwnerId);
            ctx.showNotice(Component.translatable("riftcompanion.profile.posted_notice").getString());
        }
    }

    static void submitEditWallPost(HubContext ctx) {
        if (ctx.editingPostId == null || ctx.editPostDraft == null || ctx.editPostDraft.isBlank()) return;
        if (!ctx.requireConnected()) return;
        ctx.ipc.editWallPost(ctx.editingPostId, ctx.editPostDraft.trim());
        ctx.editingPostId = null;
        ctx.editPostDraft = "";
        ctx.screen.syncWallEditWidget();
    }

    private static void openAuthorProfile(HubContext ctx, String authorId) {
        if (authorId == null || authorId.isBlank()) return;
        String myId = ctx.state.getSnapshot().me().id();
        if ("me".equals(authorId) || (myId != null && myId.equals(authorId))) {
            ctx.screen.openMyProfile();
            return;
        }
        if (ctx.state.findFriend(authorId) != null) {
            ctx.profileTab = HubContext.ProfileTab.WALL;
            ctx.profileFriendsExpanded = false;
            ctx.screen.selectFriend(authorId, HubContext.SocialMode.FRIEND_PROFILE);
        }
    }

    private static String formatRepliesToggleLabel(int count, boolean ru) {
        if (ru) {
            int mod10 = count % 10;
            int mod100 = count % 100;
            String word = "ответов";
            if (mod10 == 1 && mod100 != 11) word = "ответ";
            else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) word = "ответа";
            return "Показать " + count + " " + word;
        }
        return count == 1
                ? Component.translatable("riftcompanion.profile.view_reply_one").getString()
                : Component.translatable("riftcompanion.profile.view_replies", count).getString();
    }

    private static int renderWallPostCard(
            HubContext ctx,
            GuiGraphicsExtractor g,
            CompanionState.WallPostInfo post,
            boolean isOwnWall,
            int x,
            int y,
            int w,
            int viewTop,
            int viewBottom,
            int mx,
            int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();

        String myId = ctx.state.getSnapshot().me().id();
        boolean isMyPost = "me".equals(post.authorId()) || (myId != null && myId.equals(post.authorId()));
        boolean canDelete = isOwnWall || isMyPost;
        boolean isEditingThis = post.id().equals(ctx.editingPostId);

        List<FormattedCharSequence> textLines = (!isEditingThis && post.text() != null && !post.text().isBlank())
                ? font.split(Component.literal(post.text()), Math.max(80, w - 16))
                : List.of();
        CompanionState.PackInfo attachedPack = (post.attachedPackId() != null && !post.attachedPackId().isBlank())
                ? ctx.state.findPackById(post.attachedPackId())
                : null;

        boolean hasImages = !post.images().isEmpty();
        int imgH = hasImages ? 70 : 0;
        boolean hasVideos = post.videoCount() > 0;

        // ---- Group comments into TikTok-style root comments + flat 1-level reply sub-groups ----
        Map<String, CompanionState.WallCommentInfo> commentById = new HashMap<>();
        for (CompanionState.WallCommentInfo c : post.comments()) {
            commentById.put(c.id(), c);
        }
        List<CompanionState.WallCommentInfo> rootComments = new ArrayList<>();
        Map<String, List<CompanionState.WallCommentInfo>> repliesByRoot = new HashMap<>();
        for (CompanionState.WallCommentInfo c : post.comments()) {
            if (c.parentId() != null && !c.parentId().isBlank() && commentById.containsKey(c.parentId())) {
                repliesByRoot.computeIfAbsent(c.parentId(), k -> new ArrayList<>()).add(c);
            } else {
                rootComments.add(c);
            }
        }

        boolean commentsPanelOpen = post.id().equals(ctx.activeCommentPostId) || !post.comments().isEmpty();
        boolean showAllRoots = ctx.expandedCommentPosts.contains(post.id());
        boolean hasHiddenRoots = rootComments.size() > COMMENTS_PREVIEW_LIMIT;
        List<CompanionState.WallCommentInfo> visibleRoots = (hasHiddenRoots && !showAllRoots)
                ? rootComments.subList(rootComments.size() - COMMENTS_PREVIEW_LIMIT, rootComments.size())
                : rootComments;

        // Pre-measure TikTok comment band height accurately
        int commentsH = 0;
        Map<String, List<FormattedCharSequence>> cmtWrapped = new HashMap<>();
        if (commentsPanelOpen) {
            commentsH += 6; // top separator + padding
            if (hasHiddenRoots) {
                commentsH += 14;
            }
            for (CompanionState.WallCommentInfo root : visibleRoots) {
                List<FormattedCharSequence> rl = font.split(Component.literal(root.text()), Math.max(60, w - 42));
                cmtWrapped.put(root.id(), rl);
                commentsH += 10 + rl.size() * 9 + 11 + 4; // author + text + meta/reply + gap

                List<CompanionState.WallCommentInfo> replies = repliesByRoot.get(root.id());
                if (replies != null && !replies.isEmpty()) {
                    if (!ctx.expandedCommentThreads.contains(root.id())) {
                        commentsH += 13; // "── View N replies ▾"
                    } else {
                        for (CompanionState.WallCommentInfo rep : replies) {
                            List<FormattedCharSequence> repL = font.split(Component.literal(rep.text()), Math.max(54, w - 58));
                            cmtWrapped.put(rep.id(), repL);
                            commentsH += 10 + repL.size() * 9 + 11 + 3;
                        }
                        commentsH += 13; // "── Hide ▴"
                    }
                }
            }
            if (post.id().equals(ctx.activeCommentPostId)) {
                if (ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank()) {
                    commentsH += 15; // "Replying to @user [x]" pill
                }
                commentsH += 22; // comment input + send
            }
        }

        int bodyH = isEditingThis ? 44 : (textLines.isEmpty() ? 0 : textLines.size() * 10 + 4);
        int cardH = 30 // header with avatar + username + guest badge + relative time
                + bodyH
                + (hasImages ? imgH + 4 : 0)
                + (hasVideos ? 18 : 0)
                + (attachedPack != null ? 26 : 0)
                + 21 // action bar
                + (commentsH > 0 ? commentsH + 4 : 0)
                + 4;

        if (y + cardH >= viewTop && y <= viewBottom) {
            RiftUiTextures.drawPanel(g, x, y, w, cardH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
            int cy = y + 7;

            // ---- Post Header: Avatar + Author + [wrote on wall] + relative time + Edit / Delete ----
            int avX = x + 8;
            int avClipTop = Math.max(cy, viewTop);
            int avClipH = Math.min(cy + 18, viewBottom) - avClipTop;
            ctx.drawAvatar(g, post.parsedAuthorUuid(), post.authorName(), post.authorAvatarUrl(),
                    avX, cy, 18, null, RiftUiTextures.BG_CARD);
            if (avClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(avX, avClipTop, 18, avClipH, () -> {
                    ctx.playClick();
                    openAuthorProfile(ctx, post.authorId());
                }));
            }

            // Right header buttons: Edit (own post) + Morph-Delete
            int headRight = x + w - 7;
            if (canDelete) {
                String delKey = "del_post:" + post.id();
                boolean armed = ctx.isMorphArmed(delKey);
                int dx = headRight - 15;
                int dy = cy + 1;
                int dcTop = Math.max(dy, viewTop);
                int dcH = Math.min(dy + 15, viewBottom) - dcTop;
                boolean dHov = !overlayOpen && dcH > 0 && ctx.isInRect(mx, my, dx, dcTop, 15, dcH);
                if (armed || dHov) {
                    RiftUiTextures.drawRect(g, dx, dy, 15, 15,
                            armed ? RiftUiTextures.COLOR_DANGER : RiftUiTextures.withAlpha(RiftUiTextures.COLOR_DANGER, 0x45));
                }
                RiftIcons.drawCentered(g, armed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH, dx, dy, 15, 15,
                        armed || dHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                if (dHov && armed) {
                    ctx.pendingTooltip = Component.translatable("riftcompanion.confirm.click_again");
                }
                if (dcH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(dx, dcTop, 15, dcH, () -> {
                        ctx.playClick();
                        if (!ctx.requireConnected()) return;
                        ctx.triggerMorphOrRun(delKey, () -> ctx.ipc.deleteWallPost(post.id()));
                    }));
                }
                headRight = dx - 2;
            }
            if (isMyPost && !isEditingThis) {
                int ex = headRight - 15;
                int ey = cy + 1;
                int ecTop = Math.max(ey, viewTop);
                int ecH = Math.min(ey + 15, viewBottom) - ecTop;
                boolean eHov = !overlayOpen && ecH > 0 && ctx.isInRect(mx, my, ex, ecTop, 15, ecH);
                if (eHov) RiftUiTextures.drawRect(g, ex, ey, 15, 15, RiftUiTextures.BG_SELECTED);
                RiftIcons.drawCentered(g, RiftIcons.Icon.PENCIL, ex, ey, 15, 15,
                        eHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                if (eHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.edit");
                if (ecH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(ex, ecTop, 15, ecH, () -> {
                        ctx.playClick();
                        ctx.editingPostId = post.id();
                        ctx.editPostDraft = post.text() != null ? post.text() : "";
                        ctx.screen.syncWallEditWidget();
                    }));
                }
                headRight = ex - 4;
            }

            int nameX = avX + 23;
            String authorName = post.authorName() != null && !post.authorName().isBlank() ? post.authorName() : post.authorId();
            String guestTag = post.isGuestPost() ? Component.translatable("riftcompanion.profile.wrote_on_wall").getString() : null;
            int tagReserve = guestTag != null ? (font.width(guestTag) + 12) : 0;
            String clippedAuthor = font.plainSubstrByWidth(authorName, Math.max(30, headRight - nameX - tagReserve - 4));
            int authorW = font.width(clippedAuthor);
            boolean aNameHov = !overlayOpen && avClipH > 0 && ctx.isInRect(mx, my, nameX, avClipTop, authorW, Math.min(10, avClipH));
            g.text(font, clippedAuthor, nameX, cy + 1, aNameHov ? accent : RiftUiTextures.TEXT_PRIMARY, false);
            if (avClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(nameX, avClipTop, authorW, Math.min(10, avClipH), () -> {
                    ctx.playClick();
                    openAuthorProfile(ctx, post.authorId());
                }));
            }
            if (guestTag != null && nameX + authorW + 5 + font.width(guestTag) + 8 <= headRight) {
                RiftUiTextures.drawTag(g, font, guestTag, nameX + authorW + 5, cy - 1, 11,
                        0x14FFFFFF, 0, RiftUiTextures.TEXT_MUTED);
            }

            String relTime = HubContext.formatShortRelativeTime(post.createdAt(), ru);
            if (relTime.isEmpty()) relTime = HubContext.formatMessageTime(post.createdAt());
            String meta = relTime + (post.edited() ? " · " + Component.translatable("riftcompanion.chats.edited").getString() : "");
            g.text(font, meta, nameX, cy + 11, RiftUiTextures.TEXT_MUTED, false);
            cy += 23;

            // ---- Body Text OR Inline Post Editor ----
            if (isEditingThis) {
                ctx.wallEditPostBoxX = x + 8;
                ctx.wallEditPostBoxY = cy;
                ctx.wallEditPostBoxW = w - 16;
                ctx.wallEditPostBoxH = 19;
                boolean ef = ctx.wallEditPostBox != null && ctx.wallEditPostBox.isFocused();
                RiftUiTextures.drawInputBox(g, ctx.wallEditPostBoxX, ctx.wallEditPostBoxY, ctx.wallEditPostBoxW, ctx.wallEditPostBoxH, ef, accent);
                if (ctx.wallEditPostBox != null) {
                    boolean fits = ctx.wallEditPostBoxY >= viewTop - 2 && ctx.wallEditPostBoxY + ctx.wallEditPostBoxH <= viewBottom + 2;
                    ctx.wallEditPostBox.setX(ctx.wallEditPostBoxX + 5);
                    ctx.wallEditPostBox.setY(RiftUiTextures.centerTextY(ctx.wallEditPostBoxY, ctx.wallEditPostBoxH));
                    ctx.wallEditPostBox.setWidth(ctx.wallEditPostBoxW - 10);
                    ctx.wallEditPostBox.visible = fits;
                }
                int ebY = cy + 23;
                int ebTop = Math.max(ebY, viewTop);
                int ebH = Math.min(ebY + 17, viewBottom) - ebTop;
                String saveLbl = Component.translatable("riftcompanion.confirm.save").getString();
                String cancelLbl = Component.translatable("riftcompanion.confirm.cancel").getString();
                int saveW = Math.max(42, font.width(saveLbl) + 14);
                int cancelW = Math.max(42, font.width(cancelLbl) + 12);
                int saveX = x + w - 8 - saveW;
                int cancelX = saveX - cancelW - 4;

                boolean cHov = !overlayOpen && ebH > 0 && ctx.isInRect(mx, my, cancelX, ebTop, cancelW, ebH);
                RiftUiTextures.drawButtonBox(g, cancelX, ebY, cancelW, 17, false, true, cHov, accent);
                RiftUiTextures.drawTextCentered(g, font, cancelLbl, cancelX, ebY, cancelW, 17,
                        cHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
                if (ebH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cancelX, ebTop, cancelW, ebH, () -> {
                        ctx.playClick();
                        ctx.editingPostId = null;
                        ctx.editPostDraft = "";
                        ctx.screen.syncWallEditWidget();
                    }));
                }

                boolean canSave = ctx.editPostDraft != null && !ctx.editPostDraft.isBlank();
                boolean sHov = canSave && !overlayOpen && ebH > 0 && ctx.isInRect(mx, my, saveX, ebTop, saveW, ebH);
                RiftUiTextures.drawButtonBox(g, saveX, ebY, saveW, 17, true, canSave, sHov, accent);
                RiftUiTextures.drawTextCentered(g, font, saveLbl, saveX, ebY, saveW, 17,
                        canSave ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SUBTLE);
                if (canSave && ebH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(saveX, ebTop, saveW, ebH, () -> {
                        ctx.playClick();
                        submitEditWallPost(ctx);
                    }));
                }
                cy += 44;
            } else {
                for (FormattedCharSequence line : textLines) {
                    g.text(font, line, x + 8, cy, RiftUiTextures.TEXT_PRIMARY, false);
                    cy += 10;
                }
                if (!textLines.isEmpty()) cy += 4;
            }

            // ---- Images row (up to 2 side-by-side) ----
            if (hasImages) {
                int showCount = Math.min(2, post.images().size());
                int gap = 4;
                int iw = (w - 16 - gap * (showCount - 1)) / showCount;
                for (int i = 0; i < showCount; i++) {
                    String imgUrl = post.images().get(i);
                    int ix = x + 8 + i * (iw + gap);
                    int icTop = Math.max(cy, viewTop);
                    int icH = Math.min(cy + imgH, viewBottom) - icTop;
                    RiftUiTextures.drawPanel(g, ix, cy, iw, imgH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                    ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), imgUrl);
                    if (tex != null) {
                        g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                                ix + 1, cy + 1, 0, 0, iw - 2, imgH - 2,
                                tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                    } else {
                        RiftIcons.drawCentered(g, RiftIcons.Icon.IMAGE, ix, cy, iw, imgH, RiftUiTextures.TEXT_SUBTLE);
                    }
                    if (icH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(ix, icTop, iw, icH, () -> {
                            ctx.playClick();
                            ctx.closePopovers();
                            ctx.chatLightboxImageUrl = imgUrl;
                        }));
                    }
                }
                cy += imgH + 4;
            }

            // Video indicator chip
            if (hasVideos) {
                RiftUiTextures.drawPanel(g, x + 8, cy, Math.min(160, w - 16), 15, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                RiftIcons.draw(g, RiftIcons.Icon.VIDEO, x + 11, cy + 2, accent);
                RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.chats.media_video"), x + 25, cy, 15, RiftUiTextures.TEXT_SECONDARY);
                cy += 18;
            }

            // Attached Modpack mini-card
            if (attachedPack != null) {
                int pcTop = Math.max(cy, viewTop);
                int pcH = Math.min(cy + 21, viewBottom) - pcTop;
                boolean pHov = !overlayOpen && pcH > 0 && ctx.isInRect(mx, my, x + 8, pcTop, w - 16, pcH);
                RiftUiTextures.drawPanel(g, x + 8, cy, w - 16, 21,
                        pHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
                RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, x + 10, cy, 17, 21, accent);
                RiftUiTextures.drawTextCenteredY(g, font,
                        font.plainSubstrByWidth(attachedPack.name() + " · " + attachedPack.mcVersion(), w - 42),
                        x + 28, cy, 21, RiftUiTextures.TEXT_PRIMARY);
                if (pcH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(x + 8, pcTop, w - 16, pcH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) {
                            ctx.ipc.requestInstallPack(attachedPack.id());
                            ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
                        }
                    }));
                }
                cy += 26;
            }

            // ---- Action Bar: [♡ 0] [💬 0] ... [✈ send in chat] (matching Screenshot 2!) ----
            int barH = 17;
            int aTop = Math.max(cy, viewTop);
            int aH = Math.min(cy + barH, viewBottom) - aTop;

            String likeStr = String.valueOf(post.likes());
            int likeW = 20 + font.width(likeStr);
            boolean lHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, x + 8, aTop, likeW, aH);
            RiftUiTextures.drawPanel(g, x + 8, cy, likeW, barH,
                    post.likedByMe() ? RiftUiTextures.withAlpha(accent, 0x26) : (lHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED),
                    post.likedByMe() ? RiftUiTextures.withAlpha(accent, 0x66) : RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawIconTextCentered(g, font,
                    post.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                    likeStr, 2, x + 8, cy, likeW, barH,
                    post.likedByMe() ? accent : RiftUiTextures.TEXT_MUTED,
                    post.likedByMe() ? accent : RiftUiTextures.TEXT_SECONDARY);
            if (aH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(x + 8, aTop, likeW, aH, () -> {
                    ctx.playClick();
                    if (ctx.requireConnected()) ctx.ipc.togglePostLike(post.id());
                }));
            }

            int cmtX = x + 8 + likeW + 5;
            String cmtStr = String.valueOf(post.comments().size());
            int cmtW = 20 + font.width(cmtStr);
            boolean cmtActive = post.id().equals(ctx.activeCommentPostId);
            boolean cHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, cmtX, aTop, cmtW, aH);
            RiftUiTextures.drawPanel(g, cmtX, cy, cmtW, barH,
                    cmtActive || cHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_RECESSED,
                    RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.COMMENT, cmtStr, 2, cmtX, cy, cmtW, barH,
                    cmtActive ? accent : RiftUiTextures.TEXT_MUTED,
                    cmtActive ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            if (aH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(cmtX, aTop, cmtW, aH, () -> {
                    ctx.playClick();
                    if (post.id().equals(ctx.activeCommentPostId)) {
                        ctx.activeCommentPostId = null;
                        ctx.activeCommentParentId = null;
                        ctx.activeCommentReplyToId = null;
                        ctx.activeCommentReplyAuthor = null;
                    } else {
                        ctx.activeCommentPostId = post.id();
                        ctx.activeCommentParentId = null;
                        ctx.activeCommentReplyToId = null;
                        ctx.activeCommentReplyAuthor = null;
                        ctx.commentDraft = "";
                        if (ctx.wallCommentBox != null) {
                            ctx.wallCommentBox.setValue("");
                            ctx.screen.setFocused(ctx.wallCommentBox);
                        }
                    }
                }));
            }

            // Right: "[✈ send in chat]"
            String shLbl = Component.translatable("riftcompanion.profile.send_in_chat").getString();
            int shW = font.width(shLbl) + 20;
            boolean showShLbl = (cmtX + cmtW + 8 + shW) <= (x + w - 8);
            int actualShW = showShLbl ? shW : 17;
            int shX = x + w - 8 - actualShW;
            boolean shHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, shX, aTop, actualShW, aH);
            if (shHov) {
                RiftUiTextures.drawPanel(g, shX, cy, actualShW, barH, RiftUiTextures.BG_SELECTED, RiftUiTextures.BORDER_SUBTLE);
            }
            if (showShLbl) {
                RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.SEND, shLbl, 3, shX, cy, actualShW, barH,
                        shHov ? accent : RiftUiTextures.TEXT_MUTED,
                        shHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
            } else {
                RiftIcons.drawCentered(g, RiftIcons.Icon.SEND, shX, cy, actualShW, barH,
                        shHov ? accent : RiftUiTextures.TEXT_MUTED);
                if (shHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.send_in_chat");
            }
            if (aH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(shX, aTop, actualShW, aH, () -> {
                    ctx.playClick();
                    if (ctx.requireConnected()) ctx.openSharePostPicker(post.id());
                }));
            }
            cy += 21;

            // ---- TikTok-style Threaded Comments Band ----
            if (commentsPanelOpen) {
                int bandTop = cy;
                RiftUiTextures.drawRect(g, x + 1, bandTop, w - 2, (y + cardH - 1) - bandTop, 0x28000000);
                RiftUiTextures.drawHorizontalLine(g, x + 1, bandTop, w - 2, RiftUiTextures.BORDER_SUBTLE);
                cy += 6;

                if (hasHiddenRoots) {
                    String allLbl = showAllRoots
                            ? Component.translatable("riftcompanion.profile.hide_comments").getString()
                            : Component.translatable("riftcompanion.profile.show_all_comments", post.comments().size()).getString();
                    int alW = font.width(allLbl) + 14;
                    int alTop = Math.max(cy, viewTop);
                    int alH = Math.min(cy + 11, viewBottom) - alTop;
                    boolean alHov = !overlayOpen && alH > 0 && ctx.isInRect(mx, my, x + 8, alTop, alW, alH);
                    RiftIcons.draw(g, showAllRoots ? RiftIcons.Icon.CHEVRON_UP : RiftIcons.Icon.CHEVRON_DOWN,
                            x + 6, cy - 1, accent);
                    g.text(font, allLbl, x + 19, cy + 1, alHov ? RiftUiTextures.TEXT_PRIMARY : accent, false);
                    if (alH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(x + 8, alTop, alW, alH, () -> {
                            ctx.playClick();
                            if (ctx.expandedCommentPosts.contains(post.id())) {
                                ctx.expandedCommentPosts.remove(post.id());
                            } else {
                                ctx.expandedCommentPosts.add(post.id());
                            }
                        }));
                    }
                    cy += 14;
                }

                for (CompanionState.WallCommentInfo root : visibleRoots) {
                    cy = renderCommentRow(ctx, g, post, root, root.id(), false, null,
                            cmtWrapped.getOrDefault(root.id(), List.of()),
                            isOwnWall, canDelete, x + 8, cy, w - 16, viewTop, viewBottom, mx, my);
                    cy += 4;

                    List<CompanionState.WallCommentInfo> replies = repliesByRoot.get(root.id());
                    if (replies != null && !replies.isEmpty()) {
                        int subX = x + 22;
                        int subW = w - 30;
                        boolean threadOpen = ctx.expandedCommentThreads.contains(root.id());
                        if (!threadOpen) {
                            String toggleLbl = formatRepliesToggleLabel(replies.size(), ru);
                            int tgW = 14 + font.width(toggleLbl) + 14;
                            int tgTop = Math.max(cy, viewTop);
                            int tgH = Math.min(cy + 11, viewBottom) - tgTop;
                            boolean tgHov = !overlayOpen && tgH > 0 && ctx.isInRect(mx, my, subX, tgTop, tgW, tgH);
                            RiftUiTextures.drawHorizontalLine(g, subX, cy + 4, 10, 0x38FFFFFF);
                            g.text(font, toggleLbl, subX + 14, cy + 1,
                                    tgHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);
                            RiftIcons.draw(g, RiftIcons.Icon.CHEVRON_DOWN, subX + 15 + font.width(toggleLbl), cy - 1,
                                    tgHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                            if (tgH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(subX, tgTop, tgW, tgH, () -> {
                                    ctx.playClick();
                                    ctx.expandedCommentThreads.add(root.id());
                                }));
                            }
                            cy += 13;
                        } else {
                            int groupStartY = cy;
                            for (CompanionState.WallCommentInfo rep : replies) {
                                CompanionState.WallCommentInfo repliedTo =
                                        (rep.replyToId() != null && !rep.replyToId().isBlank() && !rep.replyToId().equals(root.id()))
                                                ? commentById.get(rep.replyToId())
                                                : null;
                                cy = renderCommentRow(ctx, g, post, rep, root.id(), true, repliedTo,
                                        cmtWrapped.getOrDefault(rep.id(), List.of()),
                                        isOwnWall, canDelete, subX + 4, cy, subW - 4, viewTop, viewBottom, mx, my);
                                cy += 3;
                            }
                            // Subtle vertical TikTok thread guide rail along the expanded sub-group
                            RiftUiTextures.drawRect(g, subX, groupStartY, 1, Math.max(4, cy - groupStartY - 3), 0x26FFFFFF);

                            String hideLbl = Component.translatable("riftcompanion.profile.hide_replies").getString();
                            int hW = 14 + font.width(hideLbl) + 14;
                            int hTop = Math.max(cy, viewTop);
                            int hH = Math.min(cy + 11, viewBottom) - hTop;
                            boolean hHov = !overlayOpen && hH > 0 && ctx.isInRect(mx, my, subX, hTop, hW, hH);
                            RiftUiTextures.drawHorizontalLine(g, subX, cy + 4, 10, 0x30FFFFFF);
                            g.text(font, hideLbl, subX + 14, cy + 1,
                                    hHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);
                            RiftIcons.draw(g, RiftIcons.Icon.CHEVRON_UP, subX + 15 + font.width(hideLbl), cy - 1,
                                    hHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                            if (hH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(subX, hTop, hW, hH, () -> {
                                    ctx.playClick();
                                    ctx.expandedCommentThreads.remove(root.id());
                                }));
                            }
                            cy += 13;
                        }
                    }
                }

                // Comment composer inside active post (with TikTok "Replying to @user [x]" context pill!)
                if (post.id().equals(ctx.activeCommentPostId)) {
                    if (ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank()) {
                        String pillTxt = Component.translatable("riftcompanion.profile.reply_to_user",
                                ctx.activeCommentReplyAuthor).getString();
                        RiftUiTextures.drawPanel(g, x + 8, cy, w - 16, 13, 0x10FFFFFF, 0);
                        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(pillTxt, w - 36),
                                x + 12, cy, 13, accent);
                        int clrX = x + w - 21;
                        int clrTop = Math.max(cy, viewTop);
                        int clrH = Math.min(cy + 13, viewBottom) - clrTop;
                        boolean clrHov = !overlayOpen && clrH > 0 && ctx.isInRect(mx, my, clrX, clrTop, 13, clrH);
                        RiftIcons.drawCentered(g, RiftIcons.Icon.CLOSE, clrX, cy, 13, 13,
                                clrHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
                        if (clrH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(clrX, clrTop, 13, clrH, () -> {
                                ctx.playClick();
                                ctx.activeCommentParentId = null;
                                ctx.activeCommentReplyToId = null;
                                ctx.activeCommentReplyAuthor = null;
                            }));
                        }
                        cy += 15;
                    }

                    int sendW = 19;
                    ctx.wallCommentBoxX = x + 8;
                    ctx.wallCommentBoxY = cy;
                    ctx.wallCommentBoxW = w - 20 - sendW;
                    ctx.wallCommentBoxH = 19;
                    boolean cFoc = ctx.wallCommentBox != null && ctx.wallCommentBox.isFocused();
                    RiftUiTextures.drawInputBox(g, ctx.wallCommentBoxX, ctx.wallCommentBoxY, ctx.wallCommentBoxW, ctx.wallCommentBoxH, cFoc, accent);
                    if (ctx.wallCommentBox != null) {
                        Component hint = (ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank())
                                ? Component.translatable("riftcompanion.profile.reply_to_user", ctx.activeCommentReplyAuthor)
                                : Component.translatable("riftcompanion.profile.comment_hint");
                        ctx.wallCommentBox.setHint(hint);
                        boolean fits = ctx.wallCommentBoxY >= viewTop - 2 && ctx.wallCommentBoxY + ctx.wallCommentBoxH <= viewBottom + 2;
                        ctx.wallCommentBox.setX(ctx.wallCommentBoxX + 5);
                        ctx.wallCommentBox.setY(RiftUiTextures.centerTextY(ctx.wallCommentBoxY, ctx.wallCommentBoxH));
                        ctx.wallCommentBox.setWidth(ctx.wallCommentBoxW - 10);
                        ctx.wallCommentBox.visible = fits;
                    }
                    int sx = ctx.wallCommentBoxX + ctx.wallCommentBoxW + 4;
                    int sTop = Math.max(cy, viewTop);
                    int sH = Math.min(cy + 19, viewBottom) - sTop;
                    boolean canCmt = ctx.commentDraft != null && !ctx.commentDraft.isBlank();
                    boolean sHov = canCmt && !overlayOpen && sH > 0 && ctx.isInRect(mx, my, sx, sTop, sendW, sH);
                    RiftUiTextures.drawButtonBox(g, sx, cy, sendW, 19, true, canCmt, sHov, accent);
                    RiftIcons.drawCentered(g, RiftIcons.Icon.SEND, sx, cy, sendW, 19,
                            canCmt ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SUBTLE);
                    if (canCmt && sH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, sTop, sendW, sH, () -> {
                            ctx.playClick();
                            submitWallComment(ctx);
                        }));
                    }
                }
            }
        }
        return y + cardH + 6;
    }

    private static int renderCommentRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            CompanionState.WallPostInfo post,
            CompanionState.WallCommentInfo cmt,
            String rootId,
            boolean isReply,
            CompanionState.WallCommentInfo repliedTo,
            List<FormattedCharSequence> lines,
            boolean isOwnWall,
            boolean canDeletePost,
            int x,
            int y,
            int w,
            int viewTop,
            int viewBottom,
            int mx,
            int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();

        int avSize = isReply ? 10 : 12;
        int avClipTop = Math.max(y, viewTop);
        int avClipH = Math.min(y + avSize, viewBottom) - avClipTop;
        ctx.drawAvatar(g, cmt.parsedAuthorUuid(), cmt.authorName(), cmt.authorAvatarUrl(),
                x, y + 1, avSize, null, RiftUiTextures.BG_CARD);
        if (avClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, avClipTop, avSize, avClipH, () -> {
                ctx.playClick();
                openAuthorProfile(ctx, cmt.authorId());
            }));
        }

        int tx = x + avSize + 5;
        int rightC = x + w;

        // Right-side Like button
        String clStr = cmt.likes() > 0 ? String.valueOf(cmt.likes()) : "";
        int clW = 13 + (clStr.isEmpty() ? 0 : font.width(clStr) + 3);
        int clX = rightC - clW;
        int clTop = Math.max(y - 1, viewTop);
        int clH = Math.min(y + 12, viewBottom) - clTop;
        boolean clHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, clX, clTop, clW, clH);
        RiftIcons.draw(g, cmt.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                clX + 1, y - 1, cmt.likedByMe() ? accent : (clHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE));
        if (!clStr.isEmpty()) {
            g.text(font, clStr, clX + 13, y + 1, cmt.likedByMe() ? accent : RiftUiTextures.TEXT_MUTED, false);
        }
        if (clH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(clX, clTop, clW, clH, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) ctx.ipc.toggleCommentLike(post.id(), cmt.id());
            }));
        }
        rightC = clX - 2;

        // Morph-delete comment if own / own wall / post author
        String myId = ctx.state.getSnapshot().me().id();
        boolean canDelCmt = isOwnWall || canDeletePost || "me".equals(cmt.authorId())
                || (myId != null && myId.equals(cmt.authorId()));
        if (canDelCmt) {
            String dck = "del_cmt:" + cmt.id();
            boolean cArmed = ctx.isMorphArmed(dck);
            int dcx = rightC - 13;
            boolean dcHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, dcx, clTop, 13, clH);
            if (cArmed) RiftUiTextures.drawRect(g, dcx, y - 1, 13, 13, RiftUiTextures.COLOR_DANGER);
            RiftIcons.drawCentered(g, cArmed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH, dcx, y - 1, 13, 13,
                    cArmed || dcHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE);
            if (clH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(dcx, clTop, 13, clH, () -> {
                    ctx.playClick();
                    if (!ctx.requireConnected()) return;
                    ctx.triggerMorphOrRun(dck, () -> ctx.ipc.deletePostComment(post.id(), cmt.id()));
                }));
            }
            rightC = dcx - 3;
        }

        // Author name + TikTok "▸ RepliedUser" target when replying inside a sub-group
        int maxHeaderW = Math.max(30, rightC - tx);
        String authorStr = font.plainSubstrByWidth(cmt.authorName(), maxHeaderW);
        int authorW = font.width(authorStr);
        boolean anHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, tx, clTop, authorW, Math.min(10, clH));
        g.text(font, authorStr, tx, y + 1, anHov ? accent : RiftUiTextures.TEXT_PRIMARY, false);
        if (clH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(tx, clTop, authorW, Math.min(10, clH), () -> {
                ctx.playClick();
                openAuthorProfile(ctx, cmt.authorId());
            }));
        }
        if (repliedTo != null) {
            int arrowX = tx + authorW + 1;
            int remW = rightC - arrowX - RiftIcons.SMALL_SIZE;
            if (remW > 18) {
                RiftIcons.draw(g, RiftIcons.Icon.CHEVRON_RIGHT, arrowX, y - 1, RiftUiTextures.TEXT_SUBTLE);
                String targetName = font.plainSubstrByWidth(repliedTo.authorName(), remW);
                g.text(font, targetName, arrowX + RiftIcons.SMALL_SIZE, y + 1, RiftUiTextures.TEXT_MUTED, false);
            }
        }

        int cy = y + 10;
        for (FormattedCharSequence line : lines) {
            g.text(font, line, tx, cy, RiftUiTextures.TEXT_SECONDARY, false);
            cy += 9;
        }

        // Comment footer: relative time + clickable [Reply] button
        String timeTxt = HubContext.formatShortRelativeTime(cmt.createdAt(), ru);
        if (timeTxt.isEmpty()) timeTxt = HubContext.formatMessageTime(cmt.createdAt());
        g.text(font, timeTxt, tx, cy + 1, RiftUiTextures.TEXT_SUBTLE, false);

        int repBtnX = tx + font.width(timeTxt) + 8;
        String repLbl = Component.translatable("riftcompanion.chats.reply").getString();
        int repW = font.width(repLbl) + 2;
        int repTop = Math.max(cy, viewTop);
        int repH = Math.min(cy + 10, viewBottom) - repTop;
        boolean repHov = !overlayOpen && repH > 0 && ctx.isInRect(mx, my, repBtnX, repTop, repW, repH);
        g.text(font, repLbl, repBtnX, cy + 1, repHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);
        if (repH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(repBtnX, repTop, repW, repH, () -> {
                ctx.playClick();
                ctx.activeCommentPostId = post.id();
                ctx.activeCommentParentId = rootId;
                ctx.activeCommentReplyToId = cmt.id();
                ctx.activeCommentReplyAuthor = cmt.authorName();
                ctx.expandedCommentThreads.add(rootId);
                if (ctx.wallCommentBox != null) {
                    ctx.screen.setFocused(ctx.wallCommentBox);
                }
            }));
        }

        return cy + 11;
    }

    static void submitWallComment(HubContext ctx) {
        if (ctx.activeCommentPostId == null || ctx.commentDraft == null || ctx.commentDraft.isBlank()) return;
        if (!ctx.requireConnected()) return;
        String parentId = ctx.activeCommentParentId;
        ctx.ipc.addPostComment(ctx.activeCommentPostId, ctx.commentDraft.trim(),
                parentId, ctx.activeCommentReplyToId);
        if (parentId != null && !parentId.isBlank()) {
            ctx.expandedCommentThreads.add(parentId);
        }
        ctx.commentDraft = "";
        ctx.activeCommentParentId = null;
        ctx.activeCommentReplyToId = null;
        ctx.activeCommentReplyAuthor = null;
        if (ctx.wallCommentBox != null) ctx.wallCommentBox.setValue("");
    }
}
