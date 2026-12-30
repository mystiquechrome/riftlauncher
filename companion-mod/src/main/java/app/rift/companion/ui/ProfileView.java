package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;
import net.minecraft.util.FormattedCharSequence;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Seamless single-column profile view matching Rift Launcher (`PlayerProfilePanel`):
 * - Full-bleed top cover dissolving smoothly into the island background
 * - Overlapping 42x42 pixel-rounded avatar, click-to-copy username, bio & live in-game pill
 * - Compact row of borderless ghost actions (Back / Write / Edit / Wardrobe / Message / Menu)
 * - No permanent tab bar or left stats rail — sections live in the profile menu popover
 * - Centered single-column wall, friends grid, media grid, modpacks, and guestbook
 */
final class ProfileView {
    private static final int COMMENTS_PREVIEW_LIMIT = 2;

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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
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
        boolean showWallComposer = canPostOnWall && ctx.wallPostComposerOpen
                && (ctx.profileTab == HubContext.ProfileTab.WALL || ctx.profileTab == HubContext.ProfileTab.GUESTBOOK);

        // Hide wall/edit/comment EditBoxes by default; shown only when positioned inside scissor
        if (ctx.wallPostBox != null) ctx.wallPostBox.visible = false;
        if (ctx.wallEditPostBox != null) ctx.wallEditPostBox.visible = false;
        if (ctx.wallCommentBox != null) ctx.wallCommentBox.visible = false;

        int islandX = ctx.mainX;
        int islandY = ctx.islandY;
        int islandW = ctx.mainW;
        int islandBottom = ctx.islandY + ctx.islandH;

        int padX = 14;
        int viewW = islandW - padX * 2 - 4;
        int colW = Math.min(viewW, 344);
        int colX = islandX + (islandW - colW) / 2;

        int scroll = Math.max(0, ctx.profileScroll);
        int y = islandY - scroll;
        int startY = y;

        // Clip strictly to the main island bounds so full-bleed banner scrolls smoothly
        int scissorTop = (scroll > 0 && RiftUiTextures.isWindowTransparent()) ? islandY + 2 : islandY;
        g.enableScissor(islandX, scissorTop, islandX + islandW, islandBottom);

        // ==================== 1. FULL-BLEED DISSOLVING BANNER ====================
        int bannerH = 66;
        int fadeH = 26;
        ChatImageCache.LoadedTex bannerTex = (bannerUrl != null && !bannerUrl.isBlank())
                ? ctx.chatImages.getOrRequestThumb(ctx.mc(), bannerUrl)
                : null;
        if (y + bannerH + fadeH >= islandY && y <= islandBottom) {
            if (bannerTex != null) {
                if (scroll == 0 && RiftUiTextures.isWindowTransparent()) {
                    // Preserve true-alpha 2px top corners over translucent canvas
                    g.disableScissor();
                    g.enableScissor(islandX + 2, islandY, islandX + islandW - 2, islandY + 1);
                    g.blit(RenderPipelines.GUI_TEXTURED, bannerTex.id(),
                            islandX, y, 0, 0, islandW, bannerH,
                            bannerTex.width(), bannerTex.height(),
                            bannerTex.width(), bannerTex.height(), 0xFFFFFFFF);
                    g.disableScissor();
                    g.enableScissor(islandX + 1, islandY + 1, islandX + islandW - 1, islandY + 2);
                    g.blit(RenderPipelines.GUI_TEXTURED, bannerTex.id(),
                            islandX, y, 0, 0, islandW, bannerH,
                            bannerTex.width(), bannerTex.height(),
                            bannerTex.width(), bannerTex.height(), 0xFFFFFFFF);
                    g.disableScissor();
                    g.enableScissor(islandX, islandY + 2, islandX + islandW, islandBottom);
                    g.blit(RenderPipelines.GUI_TEXTURED, bannerTex.id(),
                            islandX, y, 0, 0, islandW, bannerH,
                            bannerTex.width(), bannerTex.height(),
                            bannerTex.width(), bannerTex.height(), 0xFFFFFFFF);
                    RiftUiTextures.drawDissolvingImageFade(g, islandX, y, islandW, bannerH, t.bgPanel());
                    g.disableScissor();
                    g.enableScissor(islandX, scissorTop, islandX + islandW, islandBottom);
                } else {
                    g.blit(RenderPipelines.GUI_TEXTURED, bannerTex.id(),
                            islandX, y, 0, 0, islandW, bannerH,
                            bannerTex.width(), bannerTex.height(),
                            bannerTex.width(), bannerTex.height(), 0xFFFFFFFF);
                    RiftUiTextures.drawDissolvingImageFade(g, islandX, y, islandW, bannerH, t.bgPanel());
                }
            } else {
                RiftUiTextures.drawDissolvingBanner(g, islandX, y, islandW, bannerH, fadeH, bannerArgb, t.bgPanel(), scroll == 0);
            }

            // Floating translucent back button in top-left of remote profile banner
            if (!isMe && remote != null) {
                int bx = islandX + 8;
                int by = y + 8;
                int bClipTop = Math.max(by, islandY);
                int bClipH = Math.min(by + 19, islandBottom) - bClipTop;
                boolean bHov = !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, bx, bClipTop, 19, bClipH);
                RiftUiTextures.drawRoundedRect(g, bx, by, 19, 19, 1, bHov ? 0xA8000000 : 0x6E000000);
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.BACK, bx, by, 19, 19, 0xFFECECEC);
                if (bHov) {
                    ctx.pendingTooltip = Component.translatable(remote.isFriend()
                            ? "riftcompanion.profile.back_to_chat_full"
                            : "riftcompanion.discover.title");
                }
                if (bClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(bx, bClipTop, 19, bClipH, () -> {
                        ctx.playClick();
                        if (remote.isFriend()) {
                            ctx.screen.selectFriend(remote.id(), HubContext.SocialMode.CHAT);
                        } else {
                            ctx.screen.openDiscoverMode();
                        }
                    }));
                }
            }
        }

        // ==================== 2. OVERLAPPING IDENTITY ROW + GHOST ACTIONS ====================
        int avSize = 42;
        int avX = islandX + padX;
        int avY = y + bannerH - 22;
        int idRowY = y + bannerH - 1;
        int actBtnSize = 20;
        int actY = idRowY;
        int actRight = islandX + islandW - padX;
        int aClipTop = Math.max(actY, islandY);
        int aClipH = Math.min(actY + actBtnSize, islandBottom) - aClipTop;

        // Right-side compact ghost action icons
        // Menu button (sections + friend actions)
        int menuX = actRight - actBtnSize;
        boolean menuOpen = ctx.friendMenuIsProfileMenu && ownerId.equals(ctx.friendMenuPeerId);
        boolean menuHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, menuX, aClipTop, actBtnSize, aClipH);
        if (menuOpen || menuHov) RiftUiTextures.drawRoundedRect(g, menuX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
        RiftIcons.Icon menuIcon = (!isMe && remote != null && remote.isFriend())
                ? RiftIcons.Icon.USER_CHECK
                : RiftIcons.Icon.MORE;
        RiftIcons.drawCompactCentered(g, menuIcon, menuX, actY, actBtnSize, actBtnSize,
                (menuOpen || menuHov) ? t.textPrimary() : t.textMuted());
        if (menuHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.menu_tooltip");
        if (aClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(menuX, aClipTop, actBtnSize, aClipH, () -> {
                ctx.playClick();
                ctx.openProfileMenu(ownerId, menuX + actBtnSize, actY + actBtnSize);
            }));
        }
        actRight = menuX - 3;

        if (isMe) {
            // Wardrobe shortcut
            int wX = actRight - actBtnSize;
            boolean wHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, wX, aClipTop, actBtnSize, aClipH);
            if (wHov) RiftUiTextures.drawRoundedRect(g, wX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
            RiftIcons.drawCentered(g, RiftIcons.Icon.WARDROBE, wX, actY, actBtnSize, actBtnSize,
                    wHov ? t.textPrimary() : t.textMuted());
            if (wHov) ctx.pendingTooltip = Component.translatable("riftcompanion.nav.wardrobe");
            if (aClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(wX, aClipTop, actBtnSize, aClipH, () -> {
                    ctx.playClick();
                    ctx.screen.switchSection(RiftHubScreen.Section.WARDROBE);
                }));
            }
            actRight = wX - 3;

            // Edit profile shortcut
            int edX = actRight - actBtnSize;
            boolean edHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, edX, aClipTop, actBtnSize, aClipH);
            if (edHov) RiftUiTextures.drawRoundedRect(g, edX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
            RiftIcons.drawCentered(g, RiftIcons.Icon.SETTINGS, edX, actY, actBtnSize, actBtnSize,
                    edHov ? t.textPrimary() : t.textMuted());
            if (edHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.edit_tooltip");
            if (aClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(edX, aClipTop, actBtnSize, aClipH, () -> {
                    ctx.playClick();
                    if (ctx.requireConnected()) ctx.openProfileEditor();
                }));
            }
            actRight = edX - 3;
        } else if (remote != null) {
            if (remote.isFriend()) {
                // Message ghost icon
                int mX = actRight - actBtnSize;
                boolean mHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, mX, aClipTop, actBtnSize, aClipH);
                if (mHov) RiftUiTextures.drawRoundedRect(g, mX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.COMMENT, mX, actY, actBtnSize, actBtnSize,
                        mHov ? t.textPrimary() : t.textMuted());
                if (mHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.message");
                if (aClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(mX, aClipTop, actBtnSize, aClipH, () -> {
                        ctx.playClick();
                        ctx.screen.selectFriend(remote.id(), HubContext.SocialMode.CHAT);
                    }));
                }
                actRight = mX - 3;

                // Pistachio Join button if friend is on a joinable server
                if (remote.hasJoinableServer()) {
                    String joinLbl = Component.translatable("riftcompanion.chats.join_server").getString();
                    int jW = font.width(joinLbl) + 20;
                    int jX = actRight - jW;
                    boolean jHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, jX, aClipTop, jW, aClipH);
                    RiftUiTextures.drawPlayButton(g, jX, actY, jW, actBtnSize, jHov);
                    RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.PLAY, joinLbl, 2,
                            jX, actY, jW, actBtnSize, t.onPlay(), t.onPlay());
                    if (aClipH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(jX, aClipTop, jW, aClipH, () -> {
                            ctx.playClick();
                            ctx.joinServerAddress(remote.serverAddress(), remote.username() + "'s Server");
                        }));
                    }
                    actRight = jX - 4;
                }
            } else if (remote.isIncomingRequest()) {
                int decX = actRight - actBtnSize;
                boolean decHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, decX, aClipTop, actBtnSize, aClipH);
                if (decHov) RiftUiTextures.drawRoundedRect(g, decX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, decX, actY, actBtnSize, actBtnSize,
                        decHov ? t.textPrimary() : t.textMuted());
                if (aClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(decX, aClipTop, actBtnSize, aClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "decline");
                    }));
                }
                actRight = decX - 3;

                int accX = actRight - actBtnSize;
                boolean accHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, accX, aClipTop, actBtnSize, aClipH);
                RiftUiTextures.drawButtonBox(g, accX, actY, actBtnSize, actBtnSize, true, true, accHov);
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CHECK, accX, actY, actBtnSize, actBtnSize, t.onAccent());
                if (aClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(accX, aClipTop, actBtnSize, aClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "accept");
                    }));
                }
                actRight = accX - 3;
            } else if (remote.isOutgoingRequest()) {
                int cX = actRight - actBtnSize;
                boolean cHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, cX, aClipTop, actBtnSize, aClipH);
                if (cHov) RiftUiTextures.drawRoundedRect(g, cX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, cX, actY, actBtnSize, actBtnSize,
                        cHov ? t.textPrimary() : t.textMuted());
                if (cHov) ctx.pendingTooltip = Component.translatable("riftcompanion.discover.cancel");
                if (aClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cX, aClipTop, actBtnSize, aClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "cancel");
                    }));
                }
                actRight = cX - 3;
            } else {
                int addX = actRight - actBtnSize;
                boolean addHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, addX, aClipTop, actBtnSize, aClipH);
                RiftUiTextures.drawButtonBox(g, addX, actY, actBtnSize, actBtnSize, true, true, addHov);
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.USER_PLUS, addX, actY, actBtnSize, actBtnSize, t.onAccent());
                if (addHov) ctx.pendingTooltip = Component.translatable("riftcompanion.discover.add");
                if (aClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(addX, aClipTop, actBtnSize, aClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) ctx.ipc.friendAction(remote.id(), "send_request");
                    }));
                }
                actRight = addX - 3;
            }
        }

        // Write-on-wall pencil button (on WALL) OR Back-to-wall button (on sub-sections)
        if (ctx.profileTab != HubContext.ProfileTab.WALL) {
            int backWallX = actRight - actBtnSize;
            boolean bwHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, backWallX, aClipTop, actBtnSize, aClipH);
            if (bwHov) RiftUiTextures.drawRoundedRect(g, backWallX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.BACK, backWallX, actY, actBtnSize, actBtnSize,
                    bwHov ? t.textPrimary() : t.textMuted());
            if (bwHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.tab_wall");
            if (aClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(backWallX, aClipTop, actBtnSize, aClipH, () -> {
                    ctx.playClick();
                    ctx.profileTab = HubContext.ProfileTab.WALL;
                    ctx.profileScroll = 0;
                }));
            }
            actRight = backWallX - 3;
        } else if (canPostOnWall) {
            int wrX = actRight - actBtnSize;
            boolean wrHov = !overlayOpen && aClipH > 0 && ctx.isInRect(mx, my, wrX, aClipTop, actBtnSize, aClipH);
            if (ctx.wallPostComposerOpen || wrHov) {
                RiftUiTextures.drawRoundedRect(g, wrX, actY, actBtnSize, actBtnSize, 1, t.inkHover());
            }
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.PENCIL, wrX, actY, actBtnSize, actBtnSize,
                    (ctx.wallPostComposerOpen || wrHov) ? t.textPrimary() : t.textMuted());
            boolean hasDraft = ctx.wallPostDraft != null && !ctx.wallPostDraft.isBlank();
            if (hasDraft && !ctx.wallPostComposerOpen) {
                RiftUiTextures.drawDot(g, wrX + actBtnSize - 4, actY + 2, 3, t.toneInfo());
            }
            if (wrHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.write_btn");
            if (aClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(wrX, aClipTop, actBtnSize, aClipH, () -> {
                    ctx.playClick();
                    ctx.wallPostComposerOpen = !ctx.wallPostComposerOpen;
                    if (ctx.wallPostComposerOpen && ctx.wallPostBox != null) {
                        ctx.screen.setFocused(ctx.wallPostBox);
                    }
                }));
            }
            actRight = wrX - 3;
        }

        // Overlapping 42x42 Avatar with 2px cutout ring in island background color
        if (avY + avSize >= islandY && avY <= islandBottom) {
            RiftUiTextures.drawRoundedRect(g, avX - 2, avY - 2, avSize + 4, avSize + 4, 2, t.bgPanel());
            ctx.drawAvatar(g, uuid, displayName, customAvatarUrl, avX, avY, avSize, presence, t.bgPanel());
            if (isMe) {
                int avClipTop = Math.max(avY, islandY);
                int avClipH = Math.min(avY + avSize, islandBottom) - avClipTop;
                if (avClipH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(avX, avClipTop, avSize, avClipH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) ctx.openProfileEditor();
                    }));
                }
            }
        }

        // Username + bio + live in-game pill directly next to avatar
        int nameX = avX + avSize + 10;
        int availNameW = Math.max(48, actRight - nameX - 4);
        int nameY = idRowY + 2;
        String clippedName = font.plainSubstrByWidth(displayName, availNameW);
        int nameW = font.width(clippedName);
        int nClipTop = Math.max(nameY - 1, islandY);
        int nClipH = Math.min(nameY + 10, islandBottom) - nClipTop;
        boolean nameHov = !overlayOpen && nClipH > 0 && ctx.isInRect(mx, my, nameX - 1, nClipTop, nameW + 2, nClipH);
        g.text(font, clippedName, nameX, nameY, nameHov ? t.textSecondary() : t.textPrimary(), false);
        if (nameHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.click_copy_name");
        if (nClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(nameX - 1, nClipTop, nameW + 2, nClipH, () -> {
                ctx.playClick();
                ctx.copyToClipboard(displayName, "riftcompanion.profile.name_copied");
            }));
        }

        int infoY = nameY + 12;
        boolean hasBio = bio != null && !bio.isBlank();
        List<FormattedCharSequence> bioLines = hasBio
                ? font.split(Component.literal(bio), Math.max(48, actRight - nameX - 4))
                : List.of();
        for (int i = 0; i < Math.min(2, bioLines.size()); i++) {
            if (infoY + 9 >= islandY && infoY <= islandBottom) {
                g.text(font, bioLines.get(i), nameX, infoY, t.textSecondary(), false);
            }
            infoY += 10;
        }

        boolean hasPlaying = !isMe && "in_game".equalsIgnoreCase(presence) && playingLabel != null && !playingLabel.isBlank();
        if (hasPlaying && infoY + 16 >= islandY && infoY <= islandBottom) {
            String playTxt = font.plainSubstrByWidth(playingLabel, Math.max(60, islandW - (nameX - islandX) - 90));
            int pillW = font.width(playTxt) + 10;
            RiftUiTextures.drawTag(g, font, playTxt, nameX, infoY + 1, 14,
                    RiftUiTextures.withAlpha(t.toneInfo(), 0x1F),
                    RiftUiTextures.withAlpha(t.toneInfo(), 0x45),
                    t.toneInfo());
            if (serverAddress != null && !serverAddress.isBlank()) {
                int ipX = nameX + pillW + 4;
                String ipShort = font.plainSubstrByWidth(serverAddress, Math.max(36, (islandX + islandW - padX) - ipX - 20));
                int ipW = font.width(ipShort) + 20;
                int icTop = Math.max(infoY + 1, islandY);
                int icH = Math.min(infoY + 15, islandBottom) - icTop;
                boolean ipHov = !overlayOpen && icH > 0 && ctx.isInRect(mx, my, ipX, icTop, ipW, icH);
                RiftUiTextures.drawRoundedRect(g, ipX, infoY + 1, ipW, 14, 1, ipHov ? t.inkHover() : t.inkSubtle());
                RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.COPY, ipShort, 2, ipX, infoY + 1, ipW, 14,
                        ipHov ? t.textPrimary() : t.textMuted(),
                        ipHov ? t.textPrimary() : t.textSecondary());
                if (icH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(ipX, icTop, ipW, icH, () -> {
                        ctx.playClick();
                        ctx.copyToClipboard(serverAddress, "riftcompanion.profile.ip_copied");
                    }));
                }
            }
            infoY += 17;
        }

        // Start content cleanly below identity hero
        y = Math.max(avY + avSize, infoY) + 12;

        // ==================== 3. SINGLE-COLUMN CENTERED SECTION CONTENT ====================
        switch (ctx.profileTab) {
            case WALL -> {
                if (showWallComposer) {
                    y = renderWallComposer(ctx, g, colX, y, colW, islandY, islandBottom, isMe, ownerId, displayName, mx, my);
                }

                if (wallPosts.isEmpty()) {
                    if (y + 42 >= islandY && y <= islandBottom) {
                        RiftIcons.draw(g, RiftIcons.Icon.COMMENT, colX + (colW - RiftIcons.LARGE_SIZE) / 2, y + 6, RiftIcons.LARGE_SIZE, t.textSubtle());
                        RiftUiTextures.drawCenteredText(g, font, Component.translatable("riftcompanion.profile.wall_empty"),
                                colX + colW / 2, y + 26, t.textMuted());
                    }
                    y += 48;
                } else {
                    for (CompanionState.WallPostInfo post : wallPosts) {
                        y = renderWallPostCard(ctx, g, post, isMe, colX, y, colW, islandY, islandBottom, mx, my);
                    }
                }
            }

            case FRIENDS -> {
                String hdr = Component.translatable(isMe ? "riftcompanion.friends.title" : "riftcompanion.profile.mutual_friends").getString()
                        + " · " + railFriends.size();
                if (y + 12 >= islandY && y <= islandBottom) {
                    g.text(font, hdr, colX, y, t.textPrimary(), false);
                }
                y += 16;

                if (railFriends.isEmpty()) {
                    if (y + 34 >= islandY && y <= islandBottom) {
                        RiftUiTextures.drawRoundedRect(g, colX, y, colW, 34, 2, t.bgCard());
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable(isMe
                                ? "riftcompanion.chats.empty_friends"
                                : "riftcompanion.profile.no_mutuals"),
                                colX, y, colW, 34, t.textMuted());
                    }
                    y += 40;
                } else {
                    int cols = 2;
                    int gap = 6;
                    int cellW = (colW - gap) / cols;
                    int cellH = 34;
                    int rows = (railFriends.size() + cols - 1) / cols;
                    for (int i = 0; i < railFriends.size(); i++) {
                        CompanionState.FriendInfo f = railFriends.get(i);
                        int r = i / cols;
                        int c = i % cols;
                        int cx = colX + c * (cellW + gap);
                        int cy = y + r * (cellH + gap);
                        if (cy + cellH < islandY || cy > islandBottom) continue;
                        int cTop = Math.max(cy, islandY);
                        int cH = Math.min(cy + cellH, islandBottom) - cTop;
                        boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cx, cTop, cellW, cH);
                        int bg = hov ? t.bgCardHover() : t.bgCard();
                        RiftUiTextures.drawRoundedRect(g, cx, cy, cellW, cellH, 2, bg);
                        ctx.drawAvatar(g, f.parsedUuid(), f.username(), f.customAvatarUrl(), cx + 7, cy + 7, 20, f.presence(), bg);
                        g.text(font, font.plainSubstrByWidth(f.username(), cellW - 36), cx + 32, cy + 8, t.textPrimary(), false);
                        String fsub = Component.translatable(RiftUiTextures.presenceKey(f.presence())).getString();
                        g.text(font, font.plainSubstrByWidth(fsub, cellW - 36), cx + 32, cy + 19,
                                RiftUiTextures.presenceTextColor(f.presence()), false);
                        if (cH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                                ctx.playClick();
                                ctx.profileTab = HubContext.ProfileTab.WALL;
                                ctx.profileFriendsExpanded = false;
                                ctx.screen.selectFriend(f.id(), HubContext.SocialMode.FRIEND_PROFILE);
                            }));
                        }
                    }
                    y += rows * (cellH + gap);
                }
            }

            case MEDIA -> {
                if (y + 12 >= islandY && y <= islandBottom) {
                    g.text(font, Component.translatable("riftcompanion.profile.tab_media_full").getString() + " · " + mediaImages.size(),
                            colX, y, t.textPrimary(), false);
                }
                y += 16;

                if (mediaImages.isEmpty()) {
                    if (y + 34 >= islandY && y <= islandBottom) {
                        RiftUiTextures.drawRoundedRect(g, colX, y, colW, 34, 2, t.bgCard());
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.media_empty"),
                                colX, y, colW, 34, t.textMuted());
                    }
                    y += 40;
                } else {
                    int cols = 3;
                    int gap = 5;
                    int cellW = (colW - gap * (cols - 1)) / cols;
                    int cellH = Math.max(54, (cellW * 10) / 16);
                    int rows = (mediaImages.size() + cols - 1) / cols;
                    for (int i = 0; i < mediaImages.size(); i++) {
                        int r = i / cols;
                        int c = i % cols;
                        int cx = colX + c * (cellW + gap);
                        int cy = y + r * (cellH + gap);
                        if (cy + cellH < islandY || cy > islandBottom) continue;
                        int cTop = Math.max(cy, islandY);
                        int cH = Math.min(cy + cellH, islandBottom) - cTop;
                        RiftUiTextures.drawRoundedRect(g, cx, cy, cellW, cellH, 1, t.bgRecessed());
                        String imgUrl = mediaImages.get(i);
                        ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), imgUrl);
                        if (tex != null) {
                            g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                                    cx, cy, 0, 0, cellW, cellH,
                                    tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                            RiftUiTextures.drawCornerNotches(g, cx, cy, cellW, cellH, 1, t.bgPanel());
                        } else {
                            RiftIcons.drawCentered(g, RiftIcons.Icon.IMAGE, cx, cy, cellW, cellH, t.textSubtle());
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
                if (y + 12 >= islandY && y <= islandBottom) {
                    g.text(font, Component.translatable("riftcompanion.profile.tab_packs_full").getString() + " · " + profilePacks.size(),
                            colX, y, t.textPrimary(), false);
                }
                y += 16;

                if (profilePacks.isEmpty()) {
                    if (y + 34 >= islandY && y <= islandBottom) {
                        RiftUiTextures.drawRoundedRect(g, colX, y, colW, 34, 2, t.bgCard());
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.no_shared"),
                                colX, y, colW, 34, t.textMuted());
                    }
                    y += 40;
                } else {
                    for (CompanionState.PackInfo pack : profilePacks) {
                        if (y + HubContext.PACK_ROW_H >= islandY && y <= islandBottom) {
                            ctx.renderPackCardRow(g, pack, colX, y, colW, islandY, islandBottom, mx, my);
                        }
                        y += HubContext.PACK_ROW_H;
                    }
                }
            }

            case GUESTBOOK -> {
                if (y + 12 >= islandY && y <= islandBottom) {
                    g.text(font, Component.translatable("riftcompanion.profile.tab_guestbook_full").getString() + " · " + guestPosts.size(),
                            colX, y, t.textPrimary(), false);
                }
                y += 16;

                if (showWallComposer) {
                    y = renderWallComposer(ctx, g, colX, y, colW, islandY, islandBottom, isMe, ownerId, displayName, mx, my);
                }
                if (guestPosts.isEmpty()) {
                    if (y + 34 >= islandY && y <= islandBottom) {
                        RiftUiTextures.drawRoundedRect(g, colX, y, colW, 34, 2, t.bgCard());
                        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.profile.guestbook_empty"),
                                colX, y, colW, 34, t.textMuted());
                    }
                    y += 40;
                } else {
                    for (CompanionState.WallPostInfo post : guestPosts) {
                        y = renderWallPostCard(ctx, g, post, isMe, colX, y, colW, islandY, islandBottom, mx, my);
                    }
                }
            }
        }

        g.disableScissor();

        // Keep top 2px pixel-rounded corners crisp after full-bleed banner rendering
        if (!RiftUiTextures.isWindowTransparent()) {
            RiftUiTextures.drawTopCornerNotches(g, islandX, islandY, islandW, 2, t.bgCanvas());
        }
        RiftUiTextures.drawRect(g, islandX + 2, islandY, islandW - 4, 1, t.bevelTop());

        int viewH = Math.max(40, islandBottom - islandY);
        int contentH = Math.max(0, y - startY + 10);
        int maxScroll = Math.max(0, contentH - viewH);
        ctx.profileMaxScroll = maxScroll;
        ctx.profileScroll = Math.clamp(ctx.profileScroll, 0, maxScroll);
        ctx.drawDraggableScrollbar(g, "profile_main", islandX + islandW - 6, islandY + 6, viewH - 12,
                ctx.profileScroll, maxScroll, contentH, mx, my, val -> ctx.profileScroll = val);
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean hasChip = ctx.wallPostAttachedPackId != null || ctx.wallPostAttachedShot != null;
        int boxH = hasChip ? 72 : 54;

        if (y + boxH >= viewTop && y <= viewBottom) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, boxH, 2, t.bgCard());

            CompanionState.MeInfo me = ctx.state.getSnapshot().me();
            String myName = ctx.resolveOwnUsername(me);
            UUID myUuid = ctx.resolveOwnUuid(me, myName);
            ctx.drawAvatar(g, myUuid, myName, me.customAvatarUrl(), x + 7, y + 7, 17, null, t.bgCard());

            ctx.wallPostBoxX = x + 28;
            ctx.wallPostBoxY = y + 6;
            ctx.wallPostBoxW = w - 35;
            ctx.wallPostBoxH = 19;
            boolean focused = ctx.wallPostBox != null && ctx.wallPostBox.isFocused();
            RiftUiTextures.drawInputBox(g, ctx.wallPostBoxX, ctx.wallPostBoxY, ctx.wallPostBoxW, ctx.wallPostBoxH, focused);
            if (ctx.wallPostBox != null) {
                Component hint = (isMe
                        ? Component.translatable("riftcompanion.profile.wall_hint")
                        : Component.translatable("riftcompanion.profile.wall_guest_hint", wallOwnerName))
                        .withStyle(Style.EMPTY.withColor(t.textMuted() & 0xFFFFFF));
                ctx.wallPostBox.setHint(hint);
                boolean fits = ctx.wallPostBoxY >= viewTop - 2 && ctx.wallPostBoxY + ctx.wallPostBoxH <= viewBottom + 2;
                ctx.wallPostBox.setX(ctx.wallPostBoxX + 5);
                ctx.wallPostBox.setY(RiftUiTextures.centerTextY(ctx.wallPostBoxY, ctx.wallPostBoxH));
                ctx.wallPostBox.setWidth(ctx.wallPostBoxW - 10);
                ctx.wallPostBox.visible = fits;
            }

            int rowY = y + 29;
            if (hasChip) {
                String chipTxt = ctx.wallPostAttachedShot != null
                        ? ctx.wallPostAttachedShot.getFileName().toString()
                        : (ctx.state.findPackById(ctx.wallPostAttachedPackId) != null
                                ? ctx.state.findPackById(ctx.wallPostAttachedPackId).name()
                                : "Modpack");
                String clipped = font.plainSubstrByWidth(chipTxt, w - 42);
                int cw = font.width(clipped) + 20;
                RiftUiTextures.drawRoundedRect(g, x + 7, rowY, cw, 15, 1, t.bgElevated());
                RiftUiTextures.drawTextCenteredY(g, font, clipped, x + 11, rowY, 15, t.toneInfo());
                int cx = x + 7 + cw - 14;
                int cTop = Math.max(rowY, viewTop);
                int cH = Math.min(rowY + 15, viewBottom) - cTop;
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, cx, rowY, 13, 15, t.textMuted());
                if (cH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, 13, cH, () -> {
                        ctx.playClick();
                        ctx.wallPostAttachedShot = null;
                        ctx.wallPostAttachedPackId = null;
                    }));
                }
                rowY += 18;
            }

            int btnH = 17;
            int bClipTop = Math.max(rowY, viewTop);
            int bClipH = Math.min(rowY + btnH, viewBottom) - bClipTop;

            // Attach Image button (ghost)
            int shotBtnX = x + 7;
            String shotLbl = Component.translatable("riftcompanion.profile.image_btn").getString();
            int shotW = font.width(shotLbl) + 20;
            boolean shotHov = !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, shotBtnX, bClipTop, shotW, bClipH);
            RiftUiTextures.drawStyledButton(g, shotBtnX, rowY, shotW, btnH, RiftUiTextures.ButtonStyle.GHOST, true, shotHov);
            RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.IMAGE, shotLbl, 3, shotBtnX, rowY, shotW, btnH,
                    shotHov ? t.textPrimary() : t.textMuted(),
                    shotHov ? t.textPrimary() : t.textSecondary());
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

            // Attach Modpack button (ghost)
            int packBtnX = shotBtnX + shotW + 4;
            String packLbl = Component.translatable("riftcompanion.profile.attach_pack").getString();
            int packW = font.width(packLbl) + 20;
            boolean packHov = !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, packBtnX, bClipTop, packW, bClipH);
            RiftUiTextures.drawStyledButton(g, packBtnX, rowY, packW, btnH, RiftUiTextures.ButtonStyle.GHOST, true, packHov);
            RiftUiTextures.drawIconTextCentered(g, font, RiftIcons.Icon.MODPACK, packLbl, 3, packBtnX, rowY, packW, btnH,
                    packHov ? t.textPrimary() : t.textMuted(),
                    packHov ? t.textPrimary() : t.textSecondary());
            if (bClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(packBtnX, bClipTop, packW, bClipH, () -> {
                    ctx.playClick();
                    ctx.closePopovers();
                    ctx.wallAttachPopoverOpen = true;
                    ctx.wallAttachSubMode = HubContext.AttachSubMode.MODPACKS;
                    ctx.wallAttachScroll = 0;
                }));
            }

            // Publish Post button (neutral primary)
            String pubLbl = Component.translatable("riftcompanion.profile.post_btn").getString();
            int pubW = Math.max(38, font.width(pubLbl) + 14);
            int pubX = x + w - pubW - 7;
            boolean canSend = (ctx.wallPostDraft != null && !ctx.wallPostDraft.isBlank()) || hasChip;
            boolean pubHov = canSend && !overlayOpen && bClipH > 0 && ctx.isInRect(mx, my, pubX, bClipTop, pubW, bClipH);
            RiftUiTextures.drawButtonBox(g, pubX, rowY, pubW, btnH, true, canSend, pubHov);
            RiftUiTextures.drawTextCentered(g, font, pubLbl, pubX, rowY, pubW, btnH,
                    canSend ? t.onAccent() : t.textSubtle());
            if (canSend && bClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(pubX, bClipTop, pubW, bClipH, () -> {
                    ctx.playClick();
                    submitWallPost(ctx, wallOwnerId);
                }));
            }
        }
        return y + boxH + 7;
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
        ctx.wallPostComposerOpen = false;
        if (ctx.wallPostBox != null) {
            ctx.wallPostBox.setValue("");
            ctx.wallPostBox.visible = false;
        }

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
            return "показать " + count + " " + word;
        }
        return count == 1
                ? Component.translatable("riftcompanion.profile.view_reply_one").getString()
                : Component.translatable("riftcompanion.profile.view_replies", count).getString();
    }

    private static String formatMoreCommentsLabel(int count, boolean ru) {
        if (ru) {
            int mod10 = count % 10;
            int mod100 = count % 100;
            String word = "комментариев";
            if (mod10 == 1 && mod100 != 11) word = "комментарий";
            else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) word = "комментария";
            return "ещё " + count + " " + word;
        }
        return count == 1
                ? Component.translatable("riftcompanion.profile.more_comment_one").getString()
                : Component.translatable("riftcompanion.profile.more_comments", count).getString();
    }

    private static int commentRightReserve(Font font, CompanionState.WallCommentInfo cmt, boolean canDelCmt) {
        int likeW = cmt.likes() > 0
                ? RiftIcons.COMPACT_SIZE + 3 + font.width(String.valueOf(cmt.likes())) + 4
                : 13;
        return likeW + (canDelCmt ? 15 : 0) + 4;
    }

    private static int commentRowHeight(int lineCount) {
        return 11 + lineCount * 10 + 1 + 8;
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();

        final int padX = 11;
        final int padTop = 10;
        final int padBottom = 8;
        final int innerW = w - padX * 2;
        final int postAvSize = 20;
        final int postAvGap = 7;

        String myId = ctx.state.getSnapshot().me().id();
        boolean isMyPost = "me".equals(post.authorId()) || (myId != null && myId.equals(post.authorId()));
        boolean canDelete = isOwnWall || isMyPost;
        boolean isEditingThis = post.id().equals(ctx.editingPostId);

        List<FormattedCharSequence> textLines = (!isEditingThis && post.text() != null && !post.text().isBlank())
                ? font.split(Component.literal(post.text()), Math.max(80, innerW))
                : List.of();
        CompanionState.PackInfo attachedPack = (post.attachedPackId() != null && !post.attachedPackId().isBlank())
                ? ctx.state.findPackById(post.attachedPackId())
                : null;

        boolean hasImages = !post.images().isEmpty();
        int imgH = hasImages ? 74 : 0;
        boolean hasVideos = post.videoCount() > 0;

        // Group comments into root comments + flat 1-level replies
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
        int hiddenRootCount = hasHiddenRoots ? (rootComments.size() - COMMENTS_PREVIEW_LIMIT) : 0;
        List<CompanionState.WallCommentInfo> visibleRoots = (hasHiddenRoots && !showAllRoots)
                ? rootComments.subList(hiddenRootCount, rootComments.size())
                : rootComments;

        boolean composerOpen = post.id().equals(ctx.activeCommentPostId);
        int commentsH = 0;
        Map<String, List<FormattedCharSequence>> cmtWrapped = new HashMap<>();
        if (commentsPanelOpen) {
            commentsH += 9; // band top padding
            if (hasHiddenRoots) {
                commentsH += 11 + (visibleRoots.isEmpty() && !composerOpen ? 0 : 8);
            }
            for (int ri = 0; ri < visibleRoots.size(); ri++) {
                CompanionState.WallCommentInfo root = visibleRoots.get(ri);
                boolean canDelRoot = isOwnWall || canDelete || "me".equals(root.authorId())
                        || (myId != null && myId.equals(root.authorId()));
                int rootTextW = Math.max(56, innerW - (14 + 7) - commentRightReserve(font, root, canDelRoot));
                List<FormattedCharSequence> rl = font.split(Component.literal(root.text()), rootTextW);
                cmtWrapped.put(root.id(), rl);
                commentsH += commentRowHeight(rl.size());

                List<CompanionState.WallCommentInfo> replies = repliesByRoot.get(root.id());
                if (replies != null && !replies.isEmpty()) {
                    commentsH += 6;
                    if (!ctx.expandedCommentThreads.contains(root.id())) {
                        commentsH += 11;
                    } else {
                        int subInnerW = innerW - 22;
                        for (CompanionState.WallCommentInfo rep : replies) {
                            boolean canDelRep = isOwnWall || canDelete || "me".equals(rep.authorId())
                                    || (myId != null && myId.equals(rep.authorId()));
                            int repTextW = Math.max(48, subInnerW - (11 + 6) - commentRightReserve(font, rep, canDelRep));
                            List<FormattedCharSequence> repL = font.split(Component.literal(rep.text()), repTextW);
                            cmtWrapped.put(rep.id(), repL);
                            commentsH += commentRowHeight(repL.size()) + 7;
                        }
                        commentsH += 11;
                    }
                }

                boolean isLastRoot = ri == visibleRoots.size() - 1;
                if (!isLastRoot || composerOpen) {
                    commentsH += 9;
                }
            }
            if (composerOpen) {
                if (ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank()) {
                    commentsH += 18;
                }
                commentsH += 19;
            }
            commentsH += 9; // band bottom padding
        }

        int bodyH = isEditingThis ? 48 : (textLines.isEmpty() ? 0 : textLines.size() * 11 + 8);
        int upperH = padTop
                + postAvSize + 8
                + bodyH
                + (hasImages ? imgH + 8 : 0)
                + (hasVideos ? 16 + 8 : 0)
                + (attachedPack != null ? 24 + 8 : 0)
                + 16
                + padBottom;
        int cardH = upperH + commentsH;

        if (y + cardH >= viewTop && y <= viewBottom) {
            int cardClipTop = Math.max(y, viewTop);
            int cardClipH = Math.min(y + cardH, viewBottom) - cardClipTop;
            boolean cardHov = !overlayOpen && cardClipH > 0 && ctx.isInRect(mx, my, x, cardClipTop, w, cardClipH);

            RiftUiTextures.drawRoundedRect(g, x, y, w, cardH, 2, t.bgCard());
            int cy = y + padTop;

            // Header: Avatar + Author + Guest tag + relative time + Edit/Delete (revealed on hover)
            int avX = x + padX;
            int avClipTop = Math.max(cy, viewTop);
            int avClipH = Math.min(cy + postAvSize, viewBottom) - avClipTop;
            ctx.drawAvatar(g, post.parsedAuthorUuid(), post.authorName(), post.authorAvatarUrl(),
                    avX, cy, postAvSize, null, t.bgCard());
            if (avClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(avX, avClipTop, postAvSize, avClipH, () -> {
                    ctx.playClick();
                    openAuthorProfile(ctx, post.authorId());
                }));
            }

            String delKey = "del_post:" + post.id();
            boolean armed = ctx.isMorphArmed(delKey);
            boolean showHeaderActions = cardHov || isEditingThis || armed;
            int headRight = x + w - padX + 2;
            if (canDelete) {
                int dx = headRight - 14;
                int dy = cy + 2;
                int dcTop = Math.max(dy, viewTop);
                int dcH = Math.min(dy + 14, viewBottom) - dcTop;
                boolean dHov = !overlayOpen && dcH > 0 && ctx.isInRect(mx, my, dx, dcTop, 14, dcH);
                if (showHeaderActions) {
                    if (armed) {
                        RiftUiTextures.drawRoundedRect(g, dx, dy, 14, 14, 1, t.danger());
                    } else if (dHov) {
                        RiftUiTextures.drawRoundedRect(g, dx, dy, 14, 14, 1, RiftUiTextures.withAlpha(t.toneDangerIcon(), 0x24));
                    }
                    RiftIcons.drawCompactCentered(g, armed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH, dx, dy, 14, 14,
                            armed ? t.onDanger() : (dHov ? t.toneDangerIcon() : t.textMuted()));
                    if (dHov && armed) ctx.pendingTooltip = Component.translatable("riftcompanion.confirm.click_again");
                }
                if (dcH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(dx, dcTop, 14, dcH, () -> {
                        ctx.playClick();
                        if (!ctx.requireConnected()) return;
                        ctx.triggerMorphOrRun(delKey, () -> ctx.ipc.deleteWallPost(post.id()));
                    }));
                }
                headRight = dx - 2;
            }
            if (isMyPost && !isEditingThis) {
                int ex = headRight - 14;
                int ey = cy + 2;
                int ecTop = Math.max(ey, viewTop);
                int ecH = Math.min(ey + 14, viewBottom) - ecTop;
                boolean eHov = !overlayOpen && ecH > 0 && ctx.isInRect(mx, my, ex, ecTop, 14, ecH);
                if (showHeaderActions) {
                    if (eHov) RiftUiTextures.drawRoundedRect(g, ex, ey, 14, 14, 1, t.inkHover());
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.PENCIL, ex, ey, 14, 14,
                            eHov ? t.textPrimary() : t.textMuted());
                    if (eHov) ctx.pendingTooltip = Component.translatable("riftcompanion.chats.edit");
                }
                if (ecH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(ex, ecTop, 14, ecH, () -> {
                        ctx.playClick();
                        ctx.editingPostId = post.id();
                        ctx.editPostDraft = post.text() != null ? post.text() : "";
                        ctx.screen.syncWallEditWidget();
                    }));
                }
                headRight = ex - 4;
            }

            int nameX = avX + postAvSize + postAvGap;
            String authorName = post.authorName() != null && !post.authorName().isBlank() ? post.authorName() : post.authorId();
            String guestTag = post.isGuestPost() ? Component.translatable("riftcompanion.profile.wrote_on_wall").getString() : null;
            int tagReserve = guestTag != null ? (font.width(guestTag) + 12) : 0;
            String clippedAuthor = font.plainSubstrByWidth(authorName, Math.max(30, headRight - nameX - tagReserve - 4));
            int authorW = font.width(clippedAuthor);
            boolean aNameHov = !overlayOpen && avClipH > 0 && ctx.isInRect(mx, my, nameX, avClipTop, authorW, Math.min(10, avClipH));
            g.text(font, clippedAuthor, nameX, cy + 1, aNameHov ? t.textSecondary() : t.textPrimary(), false);
            if (avClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(nameX, avClipTop, authorW, Math.min(10, avClipH), () -> {
                    ctx.playClick();
                    openAuthorProfile(ctx, post.authorId());
                }));
            }
            if (guestTag != null && nameX + authorW + 5 + font.width(guestTag) + 8 <= headRight) {
                RiftUiTextures.drawTag(g, font, guestTag, nameX + authorW + 5, cy - 1, 11, t.inkSubtle(), 0, t.textMuted());
            }

            String relTime = HubContext.formatShortRelativeTime(post.createdAt(), ru);
            if (relTime.isEmpty()) relTime = HubContext.formatMessageTime(post.createdAt());
            String meta = relTime + (post.edited() ? " · " + Component.translatable("riftcompanion.chats.edited").getString() : "");
            g.text(font, meta, nameX, cy + 12, t.textMuted(), false);
            cy += postAvSize + 8;

            // Body Text OR Inline Post Editor
            if (isEditingThis) {
                ctx.wallEditPostBoxX = x + padX;
                ctx.wallEditPostBoxY = cy;
                ctx.wallEditPostBoxW = innerW;
                ctx.wallEditPostBoxH = 19;
                boolean ef = ctx.wallEditPostBox != null && ctx.wallEditPostBox.isFocused();
                RiftUiTextures.drawInputBox(g, ctx.wallEditPostBoxX, ctx.wallEditPostBoxY, ctx.wallEditPostBoxW, ctx.wallEditPostBoxH, ef);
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
                int saveX = x + w - padX - saveW;
                int cancelX = saveX - cancelW - 4;

                boolean cHov = !overlayOpen && ebH > 0 && ctx.isInRect(mx, my, cancelX, ebTop, cancelW, ebH);
                RiftUiTextures.drawStyledButton(g, cancelX, ebY, cancelW, 17, RiftUiTextures.ButtonStyle.GHOST, true, cHov);
                RiftUiTextures.drawTextCentered(g, font, cancelLbl, cancelX, ebY, cancelW, 17,
                        cHov ? t.textPrimary() : t.textSecondary());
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
                RiftUiTextures.drawButtonBox(g, saveX, ebY, saveW, 17, true, canSave, sHov);
                RiftUiTextures.drawTextCentered(g, font, saveLbl, saveX, ebY, saveW, 17,
                        canSave ? t.onAccent() : t.textSubtle());
                if (canSave && ebH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(saveX, ebTop, saveW, ebH, () -> {
                        ctx.playClick();
                        submitEditWallPost(ctx);
                    }));
                }
                cy += 48;
            } else {
                for (FormattedCharSequence line : textLines) {
                    g.text(font, line, x + padX, cy, t.textPrimary(), false);
                    cy += 11;
                }
                if (!textLines.isEmpty()) cy += 8;
            }

            // Images row (up to 2 side-by-side, 1px pixel-rounded corners)
            if (hasImages) {
                int showCount = Math.min(2, post.images().size());
                int gap = 4;
                int iw = (innerW - gap * (showCount - 1)) / showCount;
                for (int i = 0; i < showCount; i++) {
                    String imgUrl = post.images().get(i);
                    int ix = x + padX + i * (iw + gap);
                    int icTop = Math.max(cy, viewTop);
                    int icH = Math.min(cy + imgH, viewBottom) - icTop;
                    RiftUiTextures.drawRoundedRect(g, ix, cy, iw, imgH, 1, t.bgRecessed());
                    ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestThumb(ctx.mc(), imgUrl);
                    if (tex != null) {
                        g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                                ix, cy, 0, 0, iw, imgH,
                                tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                        RiftUiTextures.drawCornerNotches(g, ix, cy, iw, imgH, 1, t.bgCard());
                    } else {
                        RiftIcons.drawCentered(g, RiftIcons.Icon.IMAGE, ix, cy, iw, imgH, t.textSubtle());
                    }
                    if (icH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(ix, icTop, iw, icH, () -> {
                            ctx.playClick();
                            ctx.closePopovers();
                            ctx.chatLightboxImageUrl = imgUrl;
                        }));
                    }
                }
                cy += imgH + 8;
            }

            // Video indicator chip
            if (hasVideos) {
                RiftUiTextures.drawRoundedRect(g, x + padX, cy, Math.min(160, innerW), 16, 1, t.bgRecessed());
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.VIDEO, x + padX + 3, cy, 12, 16, t.textSecondary());
                RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.chats.media_video"),
                        x + padX + 18, cy, 16, t.textSecondary());
                cy += 24;
            }

            // Attached Modpack mini-card
            if (attachedPack != null) {
                int pcTop = Math.max(cy, viewTop);
                int pcH = Math.min(cy + 24, viewBottom) - pcTop;
                boolean pHov = !overlayOpen && pcH > 0 && ctx.isInRect(mx, my, x + padX, pcTop, innerW, pcH);
                RiftUiTextures.drawRoundedRect(g, x + padX, cy, innerW, 24, 1, pHov ? t.bgSelected() : t.bgRecessed());
                RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, x + padX + 3, cy, 18, 24, t.textSecondary());
                RiftUiTextures.drawTextCenteredY(g, font,
                        font.plainSubstrByWidth(attachedPack.name() + " · " + attachedPack.mcVersion(), innerW - 28),
                        x + padX + 24, cy, 24, t.textPrimary());
                if (pcH > 0) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(x + padX, pcTop, innerW, pcH, () -> {
                        ctx.playClick();
                        if (ctx.requireConnected()) {
                            ctx.ipc.requestInstallPack(attachedPack.id());
                            ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
                        }
                    }));
                }
                cy += 32;
            }

            // Compact borderless action bar matching launcher: [heart] [comment] ... [forward]
            int barH = 16;
            int aTop = Math.max(cy, viewTop);
            int aH = Math.min(cy + barH, viewBottom) - aTop;
            int actX = x + padX - 3;

            String likeStr = post.likes() > 0 ? String.valueOf(post.likes()) : "";
            int likeW = likeStr.isEmpty() ? 16 : (RiftIcons.COMPACT_SIZE + 4 + font.width(likeStr) + 6);
            boolean lHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, actX, aTop, likeW, aH);
            int lBg = lHov ? t.inkHover() : 0;
            if (lBg != 0) RiftUiTextures.drawRoundedRect(g, actX, cy, likeW, barH, 1, lBg);
            int likeColor = post.likedByMe() ? t.toneLike() : (lHov ? t.textPrimary() : t.textMuted());
            if (likeStr.isEmpty()) {
                RiftIcons.drawCompactCentered(g, post.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                        actX, cy, likeW, barH, likeColor);
            } else {
                RiftUiTextures.drawCompactIconTextCentered(g, font,
                        post.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                        likeStr, 3, actX, cy, likeW, barH, likeColor, likeColor);
            }
            if (aH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(actX, aTop, likeW, aH, () -> {
                    ctx.playClick();
                    if (ctx.requireConnected()) ctx.ipc.togglePostLike(post.id());
                }));
            }

            int cmtX = actX + likeW + 2;
            String cmtStr = post.comments().isEmpty() ? "" : String.valueOf(post.comments().size());
            int cmtW = cmtStr.isEmpty() ? 16 : (RiftIcons.COMPACT_SIZE + 4 + font.width(cmtStr) + 6);
            boolean cmtActive = post.id().equals(ctx.activeCommentPostId);
            boolean cHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, cmtX, aTop, cmtW, aH);
            if (cHov) RiftUiTextures.drawRoundedRect(g, cmtX, cy, cmtW, barH, 1, t.inkHover());
            int cmtColor = (cmtActive || cHov) ? t.textPrimary() : t.textMuted();
            if (cmtStr.isEmpty()) {
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.COMMENT, cmtX, cy, cmtW, barH, cmtColor);
            } else {
                RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.COMMENT,
                        cmtStr, 3, cmtX, cy, cmtW, barH, cmtColor, cmtColor);
            }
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

            int shW = 16;
            int shX = x + w - padX + 3 - shW;
            boolean shHov = !overlayOpen && aH > 0 && ctx.isInRect(mx, my, shX, aTop, shW, aH);
            if (shHov) RiftUiTextures.drawRoundedRect(g, shX, cy, shW, barH, 1, t.inkHover());
            RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SHARE, shX, cy, shW, barH,
                    shHov ? t.textPrimary() : t.textMuted());
            if (shHov) ctx.pendingTooltip = Component.translatable("riftcompanion.profile.send_in_chat");
            if (aH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(shX, aTop, shW, aH, () -> {
                    ctx.playClick();
                    if (ctx.requireConnected()) ctx.openSharePostPicker(post.id());
                }));
            }
            cy += barH + padBottom;

            // Threaded Comments Band — soft recessed tint matching launcher (dark:black/16, light:ink/3)
            if (commentsPanelOpen) {
                int bandBg = t.light() ? 0x08000000 : 0x29000000;
                int bandY = cy;
                int bandH = commentsH;
                RiftUiTextures.drawRect(g, x, bandY, w, bandH, bandBg);
                // Keep bottom 2px pixel-rounded corners crisp against panel background
                int br = 2;
                g.fill(x, bandY + bandH - 1, x + br, bandY + bandH, t.bgPanel());
                g.fill(x + w - br, bandY + bandH - 1, x + w, bandY + bandH, t.bgPanel());
                g.fill(x, bandY + bandH - br, x + 1, bandY + bandH - 1, t.bgPanel());
                g.fill(x + w - 1, bandY + bandH - br, x + w, bandY + bandH - 1, t.bgPanel());

                cy += 9;

                if (hasHiddenRoots) {
                    String allLbl = showAllRoots
                            ? Component.translatable("riftcompanion.profile.hide_comments").getString()
                            : formatMoreCommentsLabel(hiddenRootCount, ru);
                    int lblW = font.width(allLbl);
                    int alW = lblW + 3 + RiftIcons.COMPACT_SIZE;
                    int alTop = Math.max(cy, viewTop);
                    int alH = Math.min(cy + 11, viewBottom) - alTop;
                    boolean alHov = !overlayOpen && alH > 0 && ctx.isInRect(mx, my, x + padX, alTop, alW, alH);
                    int alColor = t.textPrimary();
                    g.text(font, allLbl, x + padX, cy + 2, alColor, false);
                    RiftIcons.drawCompact(g, showAllRoots ? RiftIcons.Icon.CHEVRON_UP : RiftIcons.Icon.CHEVRON_DOWN,
                            x + padX + lblW + 3, cy + 1, alColor);
                    if (alHov) {
                        RiftUiTextures.drawHorizontalLine(g, x + padX, cy + 10, lblW, alColor);
                    }
                    if (alH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(x + padX, alTop, alW, alH, () -> {
                            ctx.playClick();
                            if (ctx.expandedCommentPosts.contains(post.id())) ctx.expandedCommentPosts.remove(post.id());
                            else ctx.expandedCommentPosts.add(post.id());
                        }));
                    }
                    cy += 11 + (visibleRoots.isEmpty() && !composerOpen ? 0 : 8);
                }

                for (int ri = 0; ri < visibleRoots.size(); ri++) {
                    CompanionState.WallCommentInfo root = visibleRoots.get(ri);
                    cy = renderCommentRow(ctx, g, post, root, root.id(), false, null,
                            cmtWrapped.getOrDefault(root.id(), List.of()),
                            isOwnWall, canDelete, x + padX, cy, innerW, viewTop, viewBottom, mx, my);

                    List<CompanionState.WallCommentInfo> replies = repliesByRoot.get(root.id());
                    if (replies != null && !replies.isEmpty()) {
                        cy += 6;
                        int subX = x + padX + 20;
                        int subW = innerW - 20;
                        boolean threadOpen = ctx.expandedCommentThreads.contains(root.id());
                        if (!threadOpen) {
                            String toggleLbl = formatRepliesToggleLabel(replies.size(), ru);
                            int tgLblW = font.width(toggleLbl);
                            int tgW = 14 + tgLblW + 3 + RiftIcons.COMPACT_SIZE;
                            int tgTop = Math.max(cy, viewTop);
                            int tgH = Math.min(cy + 11, viewBottom) - tgTop;
                            boolean tgHov = !overlayOpen && tgH > 0 && ctx.isInRect(mx, my, subX, tgTop, tgW, tgH);
                            RiftUiTextures.drawHorizontalLine(g, subX, cy + 5, 10, t.borderDefault());
                            g.text(font, toggleLbl, subX + 14, cy + 2, tgHov ? t.textPrimary() : t.textMuted(), false);
                            RiftIcons.drawCompact(g, RiftIcons.Icon.CHEVRON_DOWN, subX + 14 + tgLblW + 3, cy + 1,
                                    tgHov ? t.textPrimary() : t.textMuted());
                            if (tgH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(subX, tgTop, tgW, tgH, () -> {
                                    ctx.playClick();
                                    ctx.expandedCommentThreads.add(root.id());
                                }));
                            }
                            cy += 11;
                        } else {
                            for (CompanionState.WallCommentInfo rep : replies) {
                                CompanionState.WallCommentInfo repliedTo =
                                        (rep.replyToId() != null && !rep.replyToId().isBlank() && !rep.replyToId().equals(root.id()))
                                                ? commentById.get(rep.replyToId())
                                                : null;
                                cy = renderCommentRow(ctx, g, post, rep, root.id(), true, repliedTo,
                                        cmtWrapped.getOrDefault(rep.id(), List.of()),
                                        isOwnWall, canDelete, subX, cy, subW, viewTop, viewBottom, mx, my);
                                cy += 7;
                            }

                            String hideLbl = Component.translatable("riftcompanion.profile.hide_replies").getString();
                            int hLblW = font.width(hideLbl);
                            int hW = 14 + hLblW + 3 + RiftIcons.COMPACT_SIZE;
                            int hTop = Math.max(cy, viewTop);
                            int hH = Math.min(cy + 11, viewBottom) - hTop;
                            boolean hHov = !overlayOpen && hH > 0 && ctx.isInRect(mx, my, subX, hTop, hW, hH);
                            RiftUiTextures.drawHorizontalLine(g, subX, cy + 5, 10, t.borderSubtle());
                            g.text(font, hideLbl, subX + 14, cy + 2, hHov ? t.textPrimary() : t.textMuted(), false);
                            RiftIcons.drawCompact(g, RiftIcons.Icon.CHEVRON_UP, subX + 14 + hLblW + 3, cy + 1,
                                    hHov ? t.textPrimary() : t.textMuted());
                            if (hH > 0) {
                                ctx.dynamicHitRects.add(new HubContext.HitRect(subX, hTop, hW, hH, () -> {
                                    ctx.playClick();
                                    ctx.expandedCommentThreads.remove(root.id());
                                }));
                            }
                            cy += 11;
                        }
                    }

                    boolean isLastRoot = ri == visibleRoots.size() - 1;
                    if (!isLastRoot || composerOpen) {
                        cy += 9;
                    }
                }

                if (composerOpen) {
                    if (ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank()) {
                        String pillTxt = Component.translatable("riftcompanion.profile.reply_to_user",
                                ctx.activeCommentReplyAuthor).getString();
                        RiftUiTextures.drawRoundedRect(g, x + padX, cy, innerW, 14, 1, t.inkSubtle());
                        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(pillTxt, innerW - 22),
                                x + padX + 5, cy, 14, t.textSecondary());
                        int clrX = x + w - padX - 14;
                        int clrTop = Math.max(cy, viewTop);
                        int clrH = Math.min(cy + 14, viewBottom) - clrTop;
                        boolean clrHov = !overlayOpen && clrH > 0 && ctx.isInRect(mx, my, clrX, clrTop, 14, clrH);
                        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, clrX, cy, 14, 14,
                                clrHov ? t.textPrimary() : t.textMuted());
                        if (clrH > 0) {
                            ctx.dynamicHitRects.add(new HubContext.HitRect(clrX, clrTop, 14, clrH, () -> {
                                ctx.playClick();
                                ctx.activeCommentParentId = null;
                                ctx.activeCommentReplyToId = null;
                                ctx.activeCommentReplyAuthor = null;
                            }));
                        }
                        cy += 18;
                    }

                    int sendW = 19;
                    ctx.wallCommentBoxX = x + padX;
                    ctx.wallCommentBoxY = cy;
                    ctx.wallCommentBoxW = innerW - 4 - sendW;
                    ctx.wallCommentBoxH = 19;
                    boolean cFoc = ctx.wallCommentBox != null && ctx.wallCommentBox.isFocused();
                    RiftUiTextures.drawInputBox(g, ctx.wallCommentBoxX, ctx.wallCommentBoxY, ctx.wallCommentBoxW, ctx.wallCommentBoxH, cFoc);
                    if (ctx.wallCommentBox != null) {
                        Component hint = ((ctx.activeCommentReplyAuthor != null && !ctx.activeCommentReplyAuthor.isBlank())
                                ? Component.translatable("riftcompanion.profile.reply_to_user", ctx.activeCommentReplyAuthor)
                                : Component.translatable("riftcompanion.profile.comment_hint"))
                                .withStyle(Style.EMPTY.withColor(t.textMuted() & 0xFFFFFF));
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
                    RiftUiTextures.drawButtonBox(g, sx, cy, sendW, 19, true, canCmt, sHov);
                    RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEND, sx, cy, sendW, 19,
                            canCmt ? t.onAccent() : t.textSubtle());
                    if (canCmt && sH > 0) {
                        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, sTop, sendW, sH, () -> {
                            ctx.playClick();
                            submitWallComment(ctx);
                        }));
                    }
                }
            }
        }
        return y + cardH + 7;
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean ru = ctx.isRussian();

        int rowH = commentRowHeight(lines.size());
        int rowClipTop = Math.max(y, viewTop);
        int rowClipH = Math.min(y + rowH, viewBottom) - rowClipTop;
        boolean rowHov = !overlayOpen && rowClipH > 0 && ctx.isInRect(mx, my, x, rowClipTop, w, rowClipH);

        int bandBg = t.light() ? 0x08000000 : 0x29000000;
        int bandSolid = RiftUiTextures.blend(t.bgCard(), bandBg, ((bandBg >>> 24) & 0xFF) / 255.0F);
        int avSize = isReply ? 11 : 14;
        int avGap = isReply ? 6 : 7;
        int avClipTop = Math.max(y, viewTop);
        int avClipH = Math.min(y + avSize, viewBottom) - avClipTop;
        ctx.drawAvatar(g, cmt.parsedAuthorUuid(), cmt.authorName(), cmt.authorAvatarUrl(),
                x, y + 1, avSize, null, bandSolid);
        if (avClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, avClipTop, avSize, avClipH, () -> {
                ctx.playClick();
                openAuthorProfile(ctx, cmt.authorId());
            }));
        }

        int tx = x + avSize + avGap;
        int rightC = x + w;

        String clStr = cmt.likes() > 0 ? String.valueOf(cmt.likes()) : "";
        int clW = clStr.isEmpty() ? 13 : (RiftIcons.COMPACT_SIZE + 3 + font.width(clStr) + 4);
        int clX = rightC - clW;
        int clTop = Math.max(y, viewTop);
        int clH = Math.min(y + 12, viewBottom) - clTop;
        boolean clHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, clX, clTop, clW, clH);
        if (clHov) RiftUiTextures.drawRoundedRect(g, clX, y, clW, 12, 1, t.inkHover());
        int clColor = cmt.likedByMe() ? t.toneLike() : (clHov ? t.textPrimary() : t.textSubtle());
        if (clStr.isEmpty()) {
            RiftIcons.drawCompactCentered(g, cmt.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                    clX, y, clW, 12, clColor);
        } else {
            RiftUiTextures.drawCompactIconTextCentered(g, font,
                    cmt.likedByMe() ? RiftIcons.Icon.HEART_FILLED : RiftIcons.Icon.HEART,
                    clStr, 3, clX, y, clW, 12, clColor, cmt.likedByMe() ? t.toneLike() : t.textMuted());
        }
        if (clH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(clX, clTop, clW, clH, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) ctx.ipc.toggleCommentLike(post.id(), cmt.id());
            }));
        }
        rightC = clX - 2;

        String myId = ctx.state.getSnapshot().me().id();
        boolean canDelCmt = isOwnWall || canDeletePost || "me".equals(cmt.authorId())
                || (myId != null && myId.equals(cmt.authorId()));
        if (canDelCmt) {
            String dck = "del_cmt:" + cmt.id();
            boolean cArmed = ctx.isMorphArmed(dck);
            int dcx = rightC - 13;
            boolean dcHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, dcx, clTop, 13, clH);
            if (rowHov || cArmed) {
                if (cArmed) {
                    RiftUiTextures.drawRoundedRect(g, dcx, y, 13, 12, 1, t.danger());
                } else if (dcHov) {
                    RiftUiTextures.drawRoundedRect(g, dcx, y, 13, 12, 1, RiftUiTextures.withAlpha(t.toneDangerIcon(), 0x24));
                }
                RiftIcons.drawCompactCentered(g, cArmed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH, dcx, y, 13, 12,
                        cArmed ? t.onDanger() : (dcHov ? t.toneDangerIcon() : t.textMuted()));
            }
            if (clH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(dcx, clTop, 13, clH, () -> {
                    ctx.playClick();
                    if (!ctx.requireConnected()) return;
                    ctx.triggerMorphOrRun(dck, () -> ctx.ipc.deletePostComment(post.id(), cmt.id()));
                }));
            }
            rightC = dcx - 3;
        }

        int maxHeaderW = Math.max(30, rightC - tx);
        String authorStr = font.plainSubstrByWidth(cmt.authorName(), maxHeaderW);
        int authorW = font.width(authorStr);
        boolean anHov = !overlayOpen && clH > 0 && ctx.isInRect(mx, my, tx, clTop, authorW, Math.min(10, clH));
        g.text(font, authorStr, tx, y + 1, anHov ? t.textSecondary() : t.textPrimary(), false);
        if (clH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(tx, clTop, authorW, Math.min(10, clH), () -> {
                ctx.playClick();
                openAuthorProfile(ctx, cmt.authorId());
            }));
        }
        if (repliedTo != null) {
            int arrowX = tx + authorW + 1;
            int remW = rightC - arrowX - RiftIcons.COMPACT_SIZE;
            if (remW > 18) {
                RiftIcons.drawCompact(g, RiftIcons.Icon.CHEVRON_RIGHT, arrowX, y, t.textSubtle());
                String targetName = font.plainSubstrByWidth(repliedTo.authorName(), remW);
                g.text(font, targetName, arrowX + RiftIcons.COMPACT_SIZE, y + 1, t.textMuted(), false);
            }
        }

        int cy = y + 11;
        for (FormattedCharSequence line : lines) {
            g.text(font, line, tx, cy, t.textSecondary(), false);
            cy += 10;
        }

        int metaY = cy + 1;
        String timeTxt = HubContext.formatShortRelativeTime(cmt.createdAt(), ru);
        if (timeTxt.isEmpty()) timeTxt = HubContext.formatMessageTime(cmt.createdAt());
        g.text(font, timeTxt, tx, metaY, t.textSubtle(), false);

        int repBtnX = tx + font.width(timeTxt) + 9;
        String repLbl = Component.translatable("riftcompanion.chats.reply").getString();
        int repW = font.width(repLbl) + 2;
        int repTop = Math.max(metaY - 1, viewTop);
        int repH = Math.min(metaY + 9, viewBottom) - repTop;
        boolean repHov = !overlayOpen && repH > 0 && ctx.isInRect(mx, my, repBtnX, repTop, repW, repH);
        g.text(font, repLbl, repBtnX, metaY, repHov ? t.textPrimary() : t.textMuted(), false);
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

        return metaY + 8;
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
