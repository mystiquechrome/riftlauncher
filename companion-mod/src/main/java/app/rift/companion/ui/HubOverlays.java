package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;

import java.nio.file.Path;
import java.util.List;
import java.util.UUID;

/**
 * Floating popovers and centered modals for {@link RiftHubScreen}:
 * - Own Status popover
 * - Scrollable & searchable Share Friend Picker (for screenshots + caption and modpacks)
 * - Chat Attachment popover (Pick Screenshot / Share Modpack / Invite to Server)
 * - Confirmation Dialog modal (safe delete / remove friend)
 * - Full-screen Chat Image Lightbox modal
 */
final class HubOverlays {
    private HubOverlays() {}

    static void renderPopoversAndModals(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        if (ctx.statusPopoverOpen) {
            renderStatusPopover(ctx, g, mx, my);
        } else if (ctx.shareFriendPickerOpen) {
            renderShareFriendPicker(ctx, g, mx, my);
        } else if (ctx.attachPopoverOpen) {
            renderAttachPopover(ctx, g, mx, my);
        } else if (ctx.wallAttachPopoverOpen) {
            renderWallAttachPopover(ctx, g, mx, my);
        } else if (ctx.reactionPickerMsgId != null) {
            renderReactionBar(ctx, g, mx, my);
        } else if (ctx.chatMessageMenu != null) {
            ChatMessageActions.renderMenu(ctx, g, mx, my);
        } else if (ctx.friendMenuPeerId != null) {
            renderFriendActionsPopover(ctx, g, mx, my);
        } else if (ctx.chatEmojiPickerOpen) {
            renderChatEmojiPopover(ctx, g, mx, my);
        } else if (ctx.wardrobeCategoryPopoverOpen) {
            WardrobePanel.renderCategoryPopover(ctx, g, mx, my);
        } else if (ctx.wardrobePosePopoverOpen) {
            renderWardrobePosePopover(ctx, g, mx, my);
        } else if (ctx.wardrobeLayersPopoverOpen) {
            renderWardrobeLayersPopover(ctx, g, mx, my);
        }

        if (ctx.profileEditorOpen) {
            renderProfileEditorModal(ctx, g, mx, my);
        } else if (ctx.profileBioBox != null) {
            ctx.profileBioBox.visible = false;
        }
        if (ctx.chatLightboxImageUrl != null) {
            renderChatImageLightbox(ctx, g, mx, my);
        }
        if (ctx.confirmDialog != null) {
            renderConfirmDialog(ctx, g, mx, my);
        }
    }

    // ---- 1. Own Status Popover ----

    private static void renderStatusPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String myName = ctx.resolveOwnUsername(me);
        UUID myUuid = ctx.resolveOwnUuid(me, myName);

        ctx.popoverW = 164;
        ctx.popoverH = 148;
        ctx.popoverX = ctx.railX + HubContext.RAIL_W + 6;
        ctx.popoverY = ctx.islandY + ctx.islandH - ctx.popoverH - 4;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        if (ctx.mc() != null) {
            RiftUiTextures.drawPlayerHead(g, ctx.mc(), myUuid, myName, ctx.popoverX + 10, ctx.popoverY + 9, 20, me.presence(), RiftUiTextures.BG_ELEVATED);
        }
        g.text(font, font.plainSubstrByWidth(myName, ctx.popoverW - 44), ctx.popoverX + 36, ctx.popoverY + 10, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(font, Component.translatable(RiftUiTextures.presenceKey(me.presence())),
                ctx.popoverX + 36, ctx.popoverY + 21, RiftUiTextures.presenceColor(me.presence()), false);
        RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 8, ctx.popoverY + 35, ctx.popoverW - 16, RiftUiTextures.BORDER_SUBTLE);

        int y = ctx.popoverY + 40;
        String current = me.presence() != null ? me.presence() : "in_game";
        for (String status : HubContext.STATUS_OPTIONS) {
            boolean active = status.equals(current);
            boolean hov = ctx.isInRect(mx, my, ctx.popoverX + 6, y, ctx.popoverW - 12, 19);
            if (active || hov) {
                RiftUiTextures.drawRect(g, ctx.popoverX + 6, y, ctx.popoverW - 12, 19,
                        active ? RiftUiTextures.BG_SELECTED : 0x10FFFFFF);
            }
            RiftUiTextures.drawDot(g, ctx.popoverX + 13, y + 7, 5, RiftUiTextures.presenceColor(status));
            g.text(font, Component.translatable(RiftUiTextures.presenceKey(status)),
                    ctx.popoverX + 24, y + 6, active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
            ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 6, y, ctx.popoverW - 12, 19, () -> {
                ctx.playClick();
                ctx.statusPopoverOpen = false;
                if (ctx.requireConnected()) {
                    ctx.ipc.setPresenceStatus(status);
                }
            }));
            y += 20;
        }

        RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 8, y + 2, ctx.popoverW - 16, RiftUiTextures.BORDER_SUBTLE);
        int profY = y + 6;
        boolean pHov = ctx.isInRect(mx, my, ctx.popoverX + 6, profY, ctx.popoverW - 12, 19);
        if (pHov) RiftUiTextures.drawRect(g, ctx.popoverX + 6, profY, ctx.popoverW - 12, 19, 0x10FFFFFF);
        g.text(font, Component.translatable("riftcompanion.profile.open_mine"), ctx.popoverX + 12, profY + 6, accent, false);
        ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 6, profY, ctx.popoverW - 12, 19, () -> {
            ctx.playClick();
            ctx.screen.openMyProfile();
        }));
    }

    // ---- 2. Scrollable & Searchable Share Friend Picker ----

    private static void renderShareFriendPicker(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        List<CompanionState.FriendInfo> friends = ctx.state.getSortedFriends(ctx.shareFriendQuery);

        ctx.popoverW = 196;
        int listH = Math.min(168, Math.max(36, Math.min(7, Math.max(1, friends.size())) * 24));
        ctx.popoverH = 58 + listH + 8;
        ctx.popoverX = ctx.mainX + ctx.mainW - ctx.popoverW - 12;
        ctx.popoverY = ctx.islandY + HubContext.HEADER_H + 4;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        g.text(font, Component.translatable("riftcompanion.shots.pick_friend"), ctx.popoverX + 10, ctx.popoverY + 9, RiftUiTextures.TEXT_PRIMARY, false);

        // Search box frame inside popover (actual EditBox rendered by RiftHubScreen above popovers)
        ctx.pickerSearchBoxX = ctx.popoverX + 8;
        ctx.pickerSearchBoxY = ctx.popoverY + 24;
        ctx.pickerSearchBoxW = ctx.popoverW - 16;
        ctx.pickerSearchBoxH = 21;
        boolean pFocused = ctx.pickerSearchBox != null && ctx.pickerSearchBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.pickerSearchBoxX, ctx.pickerSearchBoxY, ctx.pickerSearchBoxW, ctx.pickerSearchBoxH, pFocused, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, ctx.pickerSearchBoxX + 2, ctx.pickerSearchBoxY, 15, ctx.pickerSearchBoxH,
                pFocused ? accent : RiftUiTextures.TEXT_MUTED);
        if (ctx.pickerSearchBox != null) {
            ctx.pickerSearchBox.setX(ctx.pickerSearchBoxX + 18);
            ctx.pickerSearchBox.setY(RiftUiTextures.centerTextY(ctx.pickerSearchBoxY, ctx.pickerSearchBoxH));
            ctx.pickerSearchBox.setWidth(ctx.pickerSearchBoxW - 22);
            ctx.pickerSearchBox.visible = true;
        }

        int listTop = ctx.pickerSearchBoxY + ctx.pickerSearchBoxH + 6;
        int listBottom = listTop + listH;

        if (friends.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.chats.empty_friends"), ctx.popoverX + 10, listTop + 8, RiftUiTextures.TEXT_MUTED, false);
            return;
        }

        int rowH = 24;
        int contentH = friends.size() * rowH;
        int maxScroll = Math.max(0, contentH - listH);
        ctx.sharePickerScroll = Math.clamp(ctx.sharePickerScroll, 0, maxScroll);
        int rowW = ctx.popoverW - 12 - (maxScroll > 0 ? 6 : 0);

        g.enableScissor(ctx.popoverX + 4, listTop, ctx.popoverX + ctx.popoverW - 4, listBottom);
        for (int i = 0; i < friends.size(); i++) {
            CompanionState.FriendInfo f = friends.get(i);
            int y = listTop + i * rowH - ctx.sharePickerScroll;
            if (y + rowH < listTop || y > listBottom) continue;

            int cTop = Math.max(y, listTop);
            int cH = Math.min(y + 21, listBottom) - cTop;
            boolean hov = cH > 0 && ctx.isInRect(mx, my, ctx.popoverX + 6, cTop, rowW, cH);
            if (hov) {
                RiftUiTextures.drawRect(g, ctx.popoverX + 6, y, rowW, 21, RiftUiTextures.BG_SELECTED);
            }
            if (ctx.mc() != null) {
                RiftUiTextures.drawPlayerHead(g, ctx.mc(), f.parsedUuid(), f.username(), ctx.popoverX + 10, y + 3, 15, f.presence(),
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_ELEVATED);
            }
            RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(f.username(), rowW - 36), ctx.popoverX + 31, y, 21, RiftUiTextures.TEXT_PRIMARY);

            if (cH > 0) {
                ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 6, cTop, rowW, cH, () -> {
                    ctx.playClick();
                    String packId = ctx.sharePackIdPending;
                    String packName = ctx.sharePackNamePending;
                    String postId = ctx.sharePostIdPending;
                    CompanionState.ChatMessage fwdMsg = ctx.forwardMsgPending;
                    Path shotPath = ctx.selectedScreenshotPath;
                    String caption = ctx.shotCaptionDraft != null ? ctx.shotCaptionDraft.trim() : "";
                    ctx.closePopovers();
                    if (!ctx.requireConnected()) return;

                    if (fwdMsg != null) {
                        String fromName = fwdMsg.forwardedFromUsername() != null && !fwdMsg.forwardedFromUsername().isBlank()
                                ? fwdMsg.forwardedFromUsername()
                                : (fwdMsg.isMine()
                                        ? ctx.resolveOwnUsername(ctx.state.getSnapshot().me())
                                        : (ctx.state.findFriend(fwdMsg.peerId()) != null
                                                ? ctx.state.findFriend(fwdMsg.peerId()).username()
                                                : "Player"));
                        ctx.ipc.sendRichMessage(f.id(), fwdMsg.text(), null, fromName,
                                fwdMsg.sharedPackId(), fwdMsg.sharedPackName(), fwdMsg.sharedPostId(),
                                fwdMsg.imageUrl());
                        ctx.showNotice(Component.translatable("riftcompanion.chats.forwarded_notice", f.username()).getString());
                    } else if (postId != null && !postId.isBlank()) {
                        ctx.ipc.sendRichMessage(f.id(), "", null, null, null, null, postId, null);
                        ctx.showNotice(Component.translatable("riftcompanion.shots.sent_notice", f.username()).getString());
                    } else if (packId != null && !packId.isBlank()) {
                        ctx.ipc.sendRichMessage(f.id(), "", null, packId, packName, null);
                        ctx.showNotice(Component.translatable("riftcompanion.shots.sent_notice", f.username()).getString());
                    } else if (shotPath != null) {
                        ctx.gallery.encodeDataUrlAsync(shotPath, dataUrl -> {
                            if (ctx.mc() != null) {
                                ctx.mc().execute(() -> {
                                    ctx.ipc.sendRichMessage(f.id(), caption, null, null, null, dataUrl);
                                    ctx.shotCaptionDraft = "";
                                    if (ctx.shotCaptionBox != null) ctx.shotCaptionBox.setValue("");
                                    ctx.showNotice(Component.translatable("riftcompanion.shots.sent_notice", f.username()).getString());
                                });
                            }
                        });
                    }
                }));
            }
        }
        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "share_picker", ctx.popoverX + ctx.popoverW - 6, listTop, listH,
                ctx.sharePickerScroll, maxScroll, contentH, mx, my, val -> ctx.sharePickerScroll = val);
    }

    // ---- 3. Chat Attachment Popover (Menu / Screenshots / Modpacks) ----

    private static void renderAttachPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        CompanionState.FriendInfo friend = ctx.state.findFriend(ctx.selectedPeerId);
        if (friend == null) {
            ctx.attachPopoverOpen = false;
            return;
        }

        if (ctx.attachSubMode == HubContext.AttachSubMode.MENU) {
            ctx.popoverW = 178;
            ctx.popoverH = 92;
            ctx.popoverX = ctx.mainX + 10;
            ctx.popoverY = ctx.chatBoxY - ctx.popoverH - 6;

            RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
            RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                    RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

            int y = ctx.popoverY + 8;
            drawAttachMenuRow(ctx, g, ctx.popoverX + 6, y, ctx.popoverW - 12,
                    RiftIcons.Icon.SCREENSHOTS,
                    Component.translatable("riftcompanion.chats.attach_shot").getString(),
                    true, accent, mx, my, () -> {
                        ctx.attachSubMode = HubContext.AttachSubMode.SCREENSHOTS;
                        ctx.attachScroll = 0;
                    });
            y += 26;

            drawAttachMenuRow(ctx, g, ctx.popoverX + 6, y, ctx.popoverW - 12,
                    RiftIcons.Icon.MODPACK,
                    Component.translatable("riftcompanion.chats.attach_pack").getString(),
                    !ctx.state.getSnapshot().packs().isEmpty(), accent, mx, my, () -> {
                        ctx.attachSubMode = HubContext.AttachSubMode.MODPACKS;
                        ctx.attachScroll = 0;
                    });
            y += 26;

            String serverAddr = ctx.getCurrentServerAddress();
            drawAttachMenuRow(ctx, g, ctx.popoverX + 6, y, ctx.popoverW - 12,
                    RiftIcons.Icon.GLOBE,
                    Component.translatable("riftcompanion.chats.attach_invite").getString(),
                    serverAddr != null, accent, mx, my, () -> {
                        ctx.closePopovers();
                        ctx.sendServerInvite(friend.id(), friend.username());
                    });
            return;
        }

        if (ctx.attachSubMode == HubContext.AttachSubMode.SCREENSHOTS) {
            List<ScreenshotGalleryManager.ShotItem> shots = ctx.gallery.getItems();
            ctx.popoverW = Math.min(280, ctx.mainW - 24);
            ctx.popoverH = 186;
            ctx.popoverX = ctx.mainX + 10;
            ctx.popoverY = ctx.chatBoxY - ctx.popoverH - 6;

            RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
            RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                    RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

            renderAttachPopoverHeader(ctx, g, Component.translatable("riftcompanion.chats.attach_shot").getString(), mx, my);

            int gridTop = ctx.popoverY + 28;
            int gridBottom = ctx.popoverY + ctx.popoverH - 6;
            int gridH = gridBottom - gridTop;

            if (shots.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.shots.none"),
                        ctx.popoverX, gridTop, ctx.popoverW, gridH, RiftUiTextures.TEXT_MUTED);
                return;
            }

            int cols = 2;
            int gap = 6;
            int innerW = ctx.popoverW - 20;
            int cellW = (innerW - gap) / cols;
            int thumbH = Math.max(36, (cellW * 9) / 16);
            int cellH = thumbH + 14;
            int rows = (shots.size() + cols - 1) / cols;
            int contentH = rows * (cellH + gap);
            int maxScroll = Math.max(0, contentH - gridH);
            ctx.attachScroll = Math.clamp(ctx.attachScroll, 0, maxScroll);

            g.enableScissor(ctx.popoverX + 6, gridTop, ctx.popoverX + ctx.popoverW - 6, gridBottom);
            for (int i = 0; i < shots.size(); i++) {
                ScreenshotGalleryManager.ShotItem item = shots.get(i);
                int r = i / cols;
                int c = i % cols;
                int cx = ctx.popoverX + 8 + c * (cellW + gap);
                int cy = gridTop + r * (cellH + gap) - ctx.attachScroll;
                if (cy + cellH < gridTop || cy > gridBottom) continue;

                int cTop = Math.max(cy, gridTop);
                int cH = Math.min(cy + cellH, gridBottom) - cTop;
                boolean hov = cH > 0 && ctx.isInRect(mx, my, cx, cTop, cellW, cH);
                RiftUiTextures.drawPanel(g, cx, cy, cellW, cellH,
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD,
                        hov ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                RiftUiTextures.drawRect(g, cx + 2, cy + 2, cellW - 4, thumbH, RiftUiTextures.BG_RECESSED);

                ScreenshotGalleryManager.LoadedTex tex = ctx.gallery.getOrRequestThumbnail(ctx.mc(), item);
                if (tex != null) {
                    g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                            cx + 2, cy + 2, 0, 0, cellW - 4, thumbH,
                            tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                }
                g.text(font, font.plainSubstrByWidth(item.formattedTime(), cellW - 6),
                        cx + 4, cy + thumbH + 4, RiftUiTextures.TEXT_MUTED, false);

                if (cH > 0) {
                    ctx.popoverHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                        ctx.playClick();
                        ctx.closePopovers();
                        if (!ctx.requireConnected()) return;
                        String peerId = friend.id();
                        String caption = ctx.chatDraft != null ? ctx.chatDraft.trim() : "";
                        String replyId = ctx.replyToMessageId;
                        ctx.gallery.encodeDataUrlAsync(item.path(), dataUrl -> {
                            if (ctx.mc() != null) {
                                ctx.mc().execute(() -> {
                                    ctx.ipc.sendRichMessage(peerId, caption, replyId, null, null, dataUrl);
                                    if (!caption.isEmpty()) {
                                        ctx.chatDraft = "";
                                        if (ctx.chatInputBox != null) ctx.chatInputBox.setValue("");
                                    }
                                    ctx.replyToMessageId = null;
                                    ctx.chatPinnedToBottom = true;
                                    ctx.showNotice(Component.translatable("riftcompanion.shots.sent_notice", friend.username()).getString());
                                });
                            }
                        });
                    }));
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "attach_shots", ctx.popoverX + ctx.popoverW - 6, gridTop, gridH,
                    ctx.attachScroll, maxScroll, contentH, mx, my, val -> ctx.attachScroll = val);
            return;
        }

        // MODPACKS sub-picker
        List<CompanionState.PackInfo> packs = ctx.state.getSnapshot().packs();
        ctx.popoverW = Math.min(260, ctx.mainW - 24);
        int listH = Math.min(144, Math.max(40, packs.size() * 28));
        ctx.popoverH = 34 + listH;
        ctx.popoverX = ctx.mainX + 10;
        ctx.popoverY = ctx.chatBoxY - ctx.popoverH - 6;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        renderAttachPopoverHeader(ctx, g, Component.translatable("riftcompanion.chats.attach_pack").getString(), mx, my);

        int listTop = ctx.popoverY + 28;
        int listBottom = listTop + listH;
        int rowH = 28;
        int contentH = packs.size() * rowH;
        int maxScroll = Math.max(0, contentH - listH);
        ctx.attachScroll = Math.clamp(ctx.attachScroll, 0, maxScroll);
        int rowW = ctx.popoverW - 14 - (maxScroll > 0 ? 5 : 0);

        g.enableScissor(ctx.popoverX + 4, listTop, ctx.popoverX + ctx.popoverW - 4, listBottom);
        for (int i = 0; i < packs.size(); i++) {
            CompanionState.PackInfo p = packs.get(i);
            int y = listTop + i * rowH - ctx.attachScroll;
            if (y + rowH < listTop || y > listBottom) continue;

            int cTop = Math.max(y, listTop);
            int cH = Math.min(y + 24, listBottom) - cTop;
            boolean hov = cH > 0 && ctx.isInRect(mx, my, ctx.popoverX + 7, cTop, rowW, cH);
            RiftUiTextures.drawPanel(g, ctx.popoverX + 7, y, rowW, 24,
                    hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD,
                    hov ? RiftUiTextures.withAlpha(accent, 0x88) : RiftUiTextures.BORDER_SUBTLE);
            RiftIcons.draw(g, RiftIcons.Icon.MODPACK, ctx.popoverX + 12, y + 6, 12, accent);
            g.text(font, font.plainSubstrByWidth(p.name(), rowW - 32), ctx.popoverX + 28, y + 4, RiftUiTextures.TEXT_PRIMARY, false);
            g.text(font, font.plainSubstrByWidth(p.mcVersion() + " · " + HubContext.capitalize(p.loader()), rowW - 32),
                    ctx.popoverX + 28, y + 14, RiftUiTextures.TEXT_MUTED, false);

            if (cH > 0) {
                ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 7, cTop, rowW, cH, () -> {
                    ctx.playClick();
                    ctx.closePopovers();
                    if (!ctx.requireConnected()) return;
                    ctx.ipc.sendRichMessage(friend.id(), "", ctx.replyToMessageId, p.id(), p.name(), null);
                    ctx.replyToMessageId = null;
                    ctx.chatPinnedToBottom = true;
                    ctx.showNotice(Component.translatable("riftcompanion.shots.sent_notice", friend.username()).getString());
                }));
            }
        }
        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "attach_packs", ctx.popoverX + ctx.popoverW - 6, listTop, listH,
                ctx.attachScroll, maxScroll, contentH, mx, my, val -> ctx.attachScroll = val);
    }

    private static void renderAttachPopoverHeader(HubContext ctx, GuiGraphicsExtractor g, String title, int mx, int my) {
        int bx = ctx.popoverX + 6;
        int by = ctx.popoverY + 5;
        boolean bHov = ctx.isInRect(mx, my, bx, by, 16, 16);
        if (bHov) RiftUiTextures.drawRect(g, bx, by, 16, 16, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, RiftIcons.Icon.BACK, bx + 3, by + 3, 10, RiftUiTextures.TEXT_PRIMARY);
        ctx.popoverHitRects.add(new HubContext.HitRect(bx, by, 16, 16, () -> {
            ctx.playClick();
            ctx.attachSubMode = HubContext.AttachSubMode.MENU;
            ctx.attachScroll = 0;
        }));
        g.text(ctx.font(), title, bx + 20, by + 4, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 6, ctx.popoverY + 24, ctx.popoverW - 12, RiftUiTextures.BORDER_SUBTLE);
    }

    private static void drawAttachMenuRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            RiftIcons.Icon icon,
            String label,
            boolean enabled,
            int accent,
            int mx,
            int my,
            Runnable onClick
    ) {
        boolean hov = enabled && ctx.isInRect(mx, my, x, y, w, 22);
        if (hov) {
            RiftUiTextures.drawRect(g, x, y, w, 22, RiftUiTextures.BG_SELECTED);
        }
        RiftIcons.draw(g, icon, x + 6, y + 5, 12,
                !enabled ? RiftUiTextures.TEXT_SUBTLE : (hov ? accent : RiftUiTextures.TEXT_SECONDARY));
        g.text(ctx.font(), ctx.font().plainSubstrByWidth(label, w - 28), x + 24, y + 7,
                !enabled ? RiftUiTextures.TEXT_SUBTLE : (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY), false);
        ctx.popoverHitRects.add(new HubContext.HitRect(x, y, w, 22, () -> {
            ctx.playClick();
            if (enabled) {
                onClick.run();
            } else {
                ctx.showNotice(Component.translatable("riftcompanion.chats.not_on_server").getString());
            }
        }));
    }

    // ---- 4. Full-size Chat Image Lightbox Modal ----

    private static void renderChatImageLightbox(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        RiftUiTextures.drawRect(g, 0, 0, ctx.vWidth, ctx.vHeight, 0xB809090B);

        ctx.modalW = Math.min(ctx.winW - 36, 560);
        ctx.modalH = Math.min(ctx.winH - 28, 360);
        ctx.modalX = (ctx.vWidth - ctx.modalW) / 2;
        ctx.modalY = (ctx.vHeight - ctx.modalH) / 2;

        RiftUiTextures.drawWindowShadow(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH);
        RiftUiTextures.drawPanel(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH,
                RiftUiTextures.BG_PANEL, RiftUiTextures.BORDER_STRONG);

        // Close button top-right
        int cx = ctx.modalX + ctx.modalW - 24;
        int cy = ctx.modalY + 6;
        boolean cHov = ctx.isInRect(mx, my, cx, cy, 18, 18);
        RiftUiTextures.drawPanel(g, cx, cy, 18, 18,
                cHov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.draw(g, RiftIcons.Icon.CLOSE, cx + 4, cy + 4, 10, RiftUiTextures.TEXT_PRIMARY);
        ctx.modalHitRects.add(new HubContext.HitRect(cx, cy, 18, 18, () -> {
            ctx.playClick();
            ctx.chatLightboxImageUrl = null;
        }));

        int stageX = ctx.modalX + 8;
        int stageY = ctx.modalY + 28;
        int stageW = ctx.modalW - 16;
        int stageH = ctx.modalH - 36;
        RiftUiTextures.drawPanel(g, stageX, stageY, stageW, stageH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        ChatImageCache.LoadedTex tex = ctx.chatImages.getOrRequestFull(ctx.mc(), ctx.chatLightboxImageUrl);
        if (tex != null && tex.width() > 0 && tex.height() > 0) {
            int pad = 6;
            double ratio = Math.min((double) (stageW - pad * 2) / tex.width(), (double) (stageH - pad * 2) / tex.height());
            int dw = Math.max(16, (int) Math.round(tex.width() * ratio));
            int dh = Math.max(16, (int) Math.round(tex.height() * ratio));
            int dx = stageX + (stageW - dw) / 2;
            int dy = stageY + (stageH - dh) / 2;
            g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                    dx, dy, 0, 0, dw, dh, tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
        } else {
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.chats.loading_image"),
                    stageX, stageY, stageW, stageH, RiftUiTextures.TEXT_MUTED);
        }
    }

    // ---- 5. Centered Confirmation Dialog Modal ----

    private static void renderConfirmDialog(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        HubContext.ConfirmDialog dlg = ctx.confirmDialog;
        int accent = ctx.state.getAccentArgb();

        RiftUiTextures.drawRect(g, 0, 0, ctx.vWidth, ctx.vHeight, 0x9C09090B);

        ctx.modalW = 248;
        ctx.modalH = 104;
        ctx.modalX = (ctx.vWidth - ctx.modalW) / 2;
        ctx.modalY = (ctx.vHeight - ctx.modalH) / 2;

        RiftUiTextures.drawWindowShadow(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH);
        RiftUiTextures.drawPanel(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_STRONG);

        g.text(font, dlg.title(), ctx.modalX + 14, ctx.modalY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        g.textWithWordWrap(font, Component.literal(dlg.body()), ctx.modalX + 14, ctx.modalY + 30, ctx.modalW - 28, RiftUiTextures.TEXT_SECONDARY);

        int btnY = ctx.modalY + ctx.modalH - 30;
        String cancelTxt = Component.translatable("riftcompanion.confirm.cancel").getString();
        String okTxt = dlg.confirmLabel();
        int okW = Math.max(66, font.width(okTxt) + 18);
        int cancelW = Math.max(62, font.width(cancelTxt) + 18);

        int okX = ctx.modalX + ctx.modalW - okW - 14;
        int cancelX = okX - cancelW - 6;

        boolean cancelHov = ctx.isInRect(mx, my, cancelX, btnY, cancelW, 19);
        RiftUiTextures.drawButtonBox(g, cancelX, btnY, cancelW, 19, false, true, cancelHov, accent);
        RiftUiTextures.drawTextCentered(g, font, cancelTxt, cancelX, btnY, cancelW, 19,
                cancelHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.modalHitRects.add(new HubContext.HitRect(cancelX, btnY, cancelW, 19, () -> {
            ctx.playClick();
            ctx.confirmDialog = null;
        }));

        boolean okHov = ctx.isInRect(mx, my, okX, btnY, okW, 19);
        if (dlg.danger()) {
            RiftUiTextures.drawPanel(g, okX, btnY, okW, 19,
                    okHov ? RiftUiTextures.COLOR_DANGER_HOV : RiftUiTextures.COLOR_DANGER, 0);
            RiftUiTextures.drawTextCentered(g, font, okTxt, okX, btnY, okW, 19, RiftUiTextures.TEXT_PRIMARY);
        } else {
            RiftUiTextures.drawButtonBox(g, okX, btnY, okW, 19, true, true, okHov, accent);
            RiftUiTextures.drawTextCentered(g, font, okTxt, okX, btnY, okW, 19, RiftUiTextures.contrastText(accent));
        }
        ctx.modalHitRects.add(new HubContext.HitRect(okX, btnY, okW, 19, () -> {
            ctx.playClick();
            Runnable action = dlg.onConfirm();
            ctx.confirmDialog = null;
            if (action != null) {
                action.run();
            }
        }));
    }

    // ---- 6. Quick Emoji Reaction Bar Popover ----

    private static void renderReactionBar(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        String msgId = ctx.reactionPickerMsgId;
        int count = HubContext.QUICK_REACTIONS.length;
        ctx.popoverW = count * 19 + 8;
        ctx.popoverH = 22;
        ctx.popoverX = Math.clamp(ctx.popoverX, ctx.winX + 8, ctx.winX + ctx.winW - ctx.popoverW - 8);
        ctx.popoverY = Math.clamp(ctx.popoverY, ctx.winY + 8, ctx.winY + ctx.winH - ctx.popoverH - 8);

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int ex = ctx.popoverX + 4;
        for (String em : HubContext.QUICK_REACTIONS) {
            boolean hov = ctx.isInRect(mx, my, ex, ctx.popoverY + 2, 18, 18);
            if (hov) RiftUiTextures.drawRect(g, ex, ctx.popoverY + 2, 18, 18, RiftUiTextures.BG_SELECTED);
            RiftUiTextures.drawTextCentered(g, font, em, ex, ctx.popoverY + 2, 18, 18, RiftUiTextures.TEXT_PRIMARY);
            ctx.popoverHitRects.add(new HubContext.HitRect(ex, ctx.popoverY + 2, 18, 18, () -> {
                ctx.playClick();
                ctx.reactionPickerMsgId = null;
                if (ctx.requireConnected()) {
                    ctx.ipc.toggleMessageReaction(msgId, em);
                }
            }));
            ex += 19;
        }
    }

    // ---- 7. Wall Composer Attachment Popover (Screenshots / Modpacks) ----

    private static void renderWallAttachPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        ctx.popoverW = Math.min(270, ctx.mainW - 24);
        ctx.popoverH = 176;
        ctx.popoverX = ctx.mainX + (ctx.mainW - ctx.popoverW) / 2;
        ctx.popoverY = ctx.islandY + (ctx.islandH - ctx.popoverH) / 2;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        String title = ctx.wallAttachSubMode == HubContext.AttachSubMode.SCREENSHOTS
                ? Component.translatable("riftcompanion.profile.attach_shot").getString()
                : Component.translatable("riftcompanion.profile.attach_pack").getString();
        g.text(font, title, ctx.popoverX + 10, ctx.popoverY + 8, RiftUiTextures.TEXT_PRIMARY, false);

        int closeX = ctx.popoverX + ctx.popoverW - 20;
        boolean cHov = ctx.isInRect(mx, my, closeX, ctx.popoverY + 4, 16, 16);
        if (cHov) RiftUiTextures.drawRect(g, closeX, ctx.popoverY + 4, 16, 16, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, RiftIcons.Icon.CLOSE, closeX + 3, ctx.popoverY + 7, 10, RiftUiTextures.TEXT_MUTED);
        ctx.popoverHitRects.add(new HubContext.HitRect(closeX, ctx.popoverY + 4, 16, 16, () -> {
            ctx.playClick();
            ctx.wallAttachPopoverOpen = false;
        }));
        RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 6, ctx.popoverY + 23, ctx.popoverW - 12, RiftUiTextures.BORDER_SUBTLE);

        int listTop = ctx.popoverY + 27;
        int listBottom = ctx.popoverY + ctx.popoverH - 6;
        int listH = listBottom - listTop;

        if (ctx.wallAttachSubMode == HubContext.AttachSubMode.SCREENSHOTS) {
            List<ScreenshotGalleryManager.ShotItem> shots = ctx.gallery.getItems();
            if (shots.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.shots.none"),
                        ctx.popoverX, listTop, ctx.popoverW, listH, RiftUiTextures.TEXT_MUTED);
                return;
            }
            int cols = 2;
            int gap = 6;
            int cellW = (ctx.popoverW - 20 - gap) / cols;
            int thumbH = Math.max(34, (cellW * 9) / 16);
            int cellH = thumbH + 14;
            int contentH = ((shots.size() + 1) / 2) * (cellH + gap);
            int maxScroll = Math.max(0, contentH - listH);
            ctx.wallAttachScroll = Math.clamp(ctx.wallAttachScroll, 0, maxScroll);

            g.enableScissor(ctx.popoverX + 6, listTop, ctx.popoverX + ctx.popoverW - 6, listBottom);
            for (int i = 0; i < shots.size(); i++) {
                ScreenshotGalleryManager.ShotItem item = shots.get(i);
                int r = i / cols;
                int c = i % cols;
                int cx = ctx.popoverX + 8 + c * (cellW + gap);
                int cy = listTop + r * (cellH + gap) - ctx.wallAttachScroll;
                if (cy + cellH < listTop || cy > listBottom) continue;
                int cTop = Math.max(cy, listTop);
                int cH = Math.min(cy + cellH, listBottom) - cTop;
                boolean hov = cH > 0 && ctx.isInRect(mx, my, cx, cTop, cellW, cH);
                RiftUiTextures.drawPanel(g, cx, cy, cellW, cellH,
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD,
                        hov ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                ScreenshotGalleryManager.LoadedTex tex = ctx.gallery.getOrRequestThumbnail(ctx.mc(), item);
                if (tex != null) {
                    g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                            cx + 2, cy + 2, 0, 0, cellW - 4, thumbH,
                            tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                }
                g.text(font, font.plainSubstrByWidth(item.formattedTime(), cellW - 6),
                        cx + 4, cy + thumbH + 4, RiftUiTextures.TEXT_MUTED, false);
                if (cH > 0) {
                    ctx.popoverHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                        ctx.playClick();
                        ctx.wallPostAttachedShot = item.path();
                        ctx.wallAttachPopoverOpen = false;
                    }));
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "wall_att_shots", ctx.popoverX + ctx.popoverW - 6, listTop, listH,
                    ctx.wallAttachScroll, maxScroll, contentH, mx, my, val -> ctx.wallAttachScroll = val);
        } else {
            List<CompanionState.PackInfo> packs = ctx.state.getSnapshot().packs();
            if (packs.isEmpty()) {
                RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.no_shared"),
                        ctx.popoverX, listTop, ctx.popoverW, listH, RiftUiTextures.TEXT_MUTED);
                return;
            }
            int rowH = 26;
            int contentH = packs.size() * rowH;
            int maxScroll = Math.max(0, contentH - listH);
            ctx.wallAttachScroll = Math.clamp(ctx.wallAttachScroll, 0, maxScroll);
            int rowW = ctx.popoverW - 16 - (maxScroll > 0 ? 5 : 0);

            g.enableScissor(ctx.popoverX + 6, listTop, ctx.popoverX + ctx.popoverW - 6, listBottom);
            for (int i = 0; i < packs.size(); i++) {
                CompanionState.PackInfo p = packs.get(i);
                int y = listTop + i * rowH - ctx.wallAttachScroll;
                if (y + rowH < listTop || y > listBottom) continue;
                int cTop = Math.max(y, listTop);
                int cH = Math.min(y + 21, listBottom) - cTop;
                boolean hov = cH > 0 && ctx.isInRect(mx, my, ctx.popoverX + 8, cTop, rowW, cH);
                RiftUiTextures.drawPanel(g, ctx.popoverX + 8, y, rowW, 21,
                        hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
                RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, ctx.popoverX + 10, y, 15, 21, accent);
                RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(p.name() + " · " + p.mcVersion(), rowW - 28),
                        ctx.popoverX + 27, y, 21, RiftUiTextures.TEXT_PRIMARY);
                if (cH > 0) {
                    ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 8, cTop, rowW, cH, () -> {
                        ctx.playClick();
                        ctx.wallPostAttachedPackId = p.id();
                        ctx.wallAttachPopoverOpen = false;
                    }));
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "wall_att_packs", ctx.popoverX + ctx.popoverW - 6, listTop, listH,
                    ctx.wallAttachScroll, maxScroll, contentH, mx, my, val -> ctx.wallAttachScroll = val);
        }
    }

    // ---- 8. In-Game Profile Editor Modal (Bio, Banner Preset, Presence) ----

    private static void renderProfileEditorModal(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        RiftUiTextures.drawRect(g, 0, 0, ctx.vWidth, ctx.vHeight, 0x9C09090B);

        ctx.modalW = 268;
        ctx.modalH = 176;
        ctx.modalX = (ctx.vWidth - ctx.modalW) / 2;
        ctx.modalY = (ctx.vHeight - ctx.modalH) / 2;

        RiftUiTextures.drawWindowShadow(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH);
        RiftUiTextures.drawPanel(g, ctx.modalX, ctx.modalY, ctx.modalW, ctx.modalH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_STRONG);

        g.text(font, Component.translatable("riftcompanion.profile.edit_tooltip"),
                ctx.modalX + 12, ctx.modalY + 10, RiftUiTextures.TEXT_PRIMARY, false);

        // Live mini banner preview
        int prevBannerColor = 0xFF3D6B4F;
        for (HubContext.BannerPreset bp : HubContext.BANNER_PRESETS) {
            if (bp.id().equals(ctx.editBannerPreset)) {
                prevBannerColor = bp.argb();
                break;
            }
        }
        int py = ctx.modalY + 25;
        RiftUiTextures.drawPanel(g, ctx.modalX + 12, py, ctx.modalW - 24, 22, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.fillGradient(ctx.modalX + 13, py + 1, ctx.modalX + ctx.modalW - 13, py + 21,
                RiftUiTextures.withAlpha(prevBannerColor, 0xDD), RiftUiTextures.withAlpha(prevBannerColor, 0x44));
        g.text(font, ctx.resolveOwnUsername(ctx.state.getSnapshot().me()), ctx.modalX + 18, py + 7, RiftUiTextures.TEXT_PRIMARY, false);

        // Banner color preset swatches
        int swY = py + 28;
        g.text(font, Component.translatable("riftcompanion.profile.banner_color"), ctx.modalX + 12, swY, RiftUiTextures.TEXT_MUTED, false);
        swY += 11;
        int swGap = 5;
        int swW = (ctx.modalW - 24 - swGap * (HubContext.BANNER_PRESETS.length - 1)) / HubContext.BANNER_PRESETS.length;
        for (int i = 0; i < HubContext.BANNER_PRESETS.length; i++) {
            HubContext.BannerPreset bp = HubContext.BANNER_PRESETS[i];
            int sx = ctx.modalX + 12 + i * (swW + swGap);
            boolean active = bp.id().equals(ctx.editBannerPreset);
            boolean hov = ctx.isInRect(mx, my, sx, swY, swW, 14);
            RiftUiTextures.drawPanel(g, sx, swY, swW, 14, bp.argb(),
                    active ? accent : (hov ? RiftUiTextures.BORDER_STRONG : RiftUiTextures.BORDER_SUBTLE));
            ctx.modalHitRects.add(new HubContext.HitRect(sx, swY, swW, 14, () -> {
                ctx.playClick();
                ctx.editBannerPreset = bp.id();
            }));
        }

        // Status segmented buttons
        int stY = swY + 20;
        String[] statuses = { "online", "dnd", "offline" };
        int stW = (ctx.modalW - 24 - 8) / 3;
        for (int i = 0; i < statuses.length; i++) {
            String st = statuses[i];
            int sx = ctx.modalX + 12 + i * (stW + 4);
            boolean active = st.equals(ctx.editPresenceDraft);
            boolean hov = ctx.isInRect(mx, my, sx, stY, stW, 17);
            RiftUiTextures.drawButtonBox(g, sx, stY, stW, 17, active, true, hov, accent);
            RiftUiTextures.drawTextCentered(g, font, Component.translatable(RiftUiTextures.presenceKey(st)),
                    sx, stY, stW, 17, active ? RiftUiTextures.contrastText(accent) : RiftUiTextures.TEXT_SECONDARY);
            ctx.modalHitRects.add(new HubContext.HitRect(sx, stY, stW, 17, () -> {
                ctx.playClick();
                ctx.editPresenceDraft = st;
            }));
        }

        // Bio input field (EditBox drawn above modal by RiftHubScreen)
        int bioLabelY = stY + 22;
        g.text(font, Component.translatable("riftcompanion.profile.bio_label"), ctx.modalX + 12, bioLabelY, RiftUiTextures.TEXT_MUTED, false);
        ctx.profileBioBoxX = ctx.modalX + 12;
        ctx.profileBioBoxY = bioLabelY + 11;
        ctx.profileBioBoxW = ctx.modalW - 24;
        ctx.profileBioBoxH = 21;
        boolean bFoc = ctx.profileBioBox != null && ctx.profileBioBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.profileBioBoxX, ctx.profileBioBoxY, ctx.profileBioBoxW, ctx.profileBioBoxH, bFoc, accent);
        if (ctx.profileBioBox != null) {
            ctx.profileBioBox.setX(ctx.profileBioBoxX + 5);
            ctx.profileBioBox.setY(RiftUiTextures.centerTextY(ctx.profileBioBoxY, ctx.profileBioBoxH));
            ctx.profileBioBox.setWidth(ctx.profileBioBoxW - 10);
            ctx.profileBioBox.visible = true;
        }

        // Footer buttons: Cancel / Save
        int btnY = ctx.modalY + ctx.modalH - 26;
        String saveTxt = Component.translatable("riftcompanion.confirm.save").getString();
        String cancelTxt = Component.translatable("riftcompanion.confirm.cancel").getString();
        int saveW = Math.max(58, font.width(saveTxt) + 16);
        int cancelW = Math.max(54, font.width(cancelTxt) + 14);
        int saveX = ctx.modalX + ctx.modalW - saveW - 12;
        int cancelX = saveX - cancelW - 6;

        boolean cHov = ctx.isInRect(mx, my, cancelX, btnY, cancelW, 19);
        RiftUiTextures.drawButtonBox(g, cancelX, btnY, cancelW, 19, false, true, cHov, accent);
        RiftUiTextures.drawTextCentered(g, font, cancelTxt, cancelX, btnY, cancelW, 19,
                cHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.modalHitRects.add(new HubContext.HitRect(cancelX, btnY, cancelW, 19, () -> {
            ctx.playClick();
            ctx.profileEditorOpen = false;
            ctx.screen.syncProfileEditorWidget();
        }));

        boolean sHov = ctx.isInRect(mx, my, saveX, btnY, saveW, 19);
        RiftUiTextures.drawButtonBox(g, saveX, btnY, saveW, 19, true, true, sHov, accent);
        RiftUiTextures.drawTextCentered(g, font, saveTxt, saveX, btnY, saveW, 19, RiftUiTextures.contrastText(accent));
        ctx.modalHitRects.add(new HubContext.HitRect(saveX, btnY, saveW, 19, () -> {
            ctx.playClick();
            ctx.profileEditorOpen = false;
            ctx.screen.syncProfileEditorWidget();
            if (ctx.requireConnected()) {
                ctx.ipc.updateMyProfile(ctx.editBioDraft.trim(), ctx.editBannerPreset, ctx.editPresenceDraft);
                ctx.showNotice(Component.translatable("riftcompanion.profile.saved_notice").getString());
            }
        }));
    }

    // ---- 9. Friend Actions Dropdown Popover (Profile [UserCheck v] & Chat Header [...]) ----

    private static void renderFriendActionsPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        CompanionState.FriendInfo friend = ctx.state.findFriend(ctx.friendMenuPeerId);
        if (friend == null) {
            ctx.friendMenuPeerId = null;
            return;
        }

        int rowH = 19;
        int rows = (ctx.friendMenuShowProfileLink ? 1 : 0) + 3; // [Open Profile] + Fav + Mute + Remove
        ctx.popoverW = 148;
        ctx.popoverH = rows * rowH + 14;
        ctx.popoverX = Math.clamp(ctx.friendMenuAnchorX - ctx.popoverW, ctx.winX + 8, ctx.winX + ctx.winW - ctx.popoverW - 8);
        ctx.popoverY = Math.clamp(ctx.friendMenuAnchorY + 4, ctx.winY + 8, ctx.winY + ctx.winH - ctx.popoverH - 8);

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int rx = ctx.popoverX + 4;
        int rw = ctx.popoverW - 8;
        int ry = ctx.popoverY + 4;

        if (ctx.friendMenuShowProfileLink) {
            boolean pHov = ctx.isInRect(mx, my, rx, ry, rw, rowH);
            if (pHov) RiftUiTextures.drawRect(g, rx, ry, rw, rowH, RiftUiTextures.BG_SELECTED);
            RiftIcons.draw(g, RiftIcons.Icon.PROFILE, rx + 5, ry + (rowH - RiftIcons.SMALL_SIZE) / 2, accent);
            RiftUiTextures.drawTextCenteredY(g, font,
                    font.plainSubstrByWidth(Component.translatable("riftcompanion.chats.profile").getString(), rw - 24),
                    rx + 20, ry, rowH, pHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            ctx.popoverHitRects.add(new HubContext.HitRect(rx, ry, rw, rowH, () -> {
                ctx.playClick();
                ctx.closePopovers();
                ctx.profileTab = HubContext.ProfileTab.WALL;
                ctx.profileFriendsExpanded = false;
                ctx.screen.selectFriend(friend.id(), HubContext.SocialMode.FRIEND_PROFILE);
            }));
            ry += rowH;
        }

        // Favorite toggle
        boolean fHov = ctx.isInRect(mx, my, rx, ry, rw, rowH);
        if (fHov) RiftUiTextures.drawRect(g, rx, ry, rw, rowH, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, friend.isFavorite() ? RiftIcons.Icon.STAR_FILLED : RiftIcons.Icon.STAR,
                rx + 5, ry + (rowH - RiftIcons.SMALL_SIZE) / 2,
                friend.isFavorite() ? RiftUiTextures.COLOR_WARN : RiftUiTextures.TEXT_MUTED);
        String favLbl = Component.translatable(friend.isFavorite()
                ? "riftcompanion.profile.unfavorite"
                : "riftcompanion.profile.favorite").getString();
        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(favLbl, rw - 24),
                rx + 20, ry, rowH, fHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.popoverHitRects.add(new HubContext.HitRect(rx, ry, rw, rowH, () -> {
            ctx.playClick();
            ctx.closePopovers();
            if (ctx.requireConnected()) {
                ctx.ipc.friendAction(friend.id(), "favorite");
            }
        }));
        ry += rowH;

        // Mute / Unmute notifications
        boolean mHov = ctx.isInRect(mx, my, rx, ry, rw, rowH);
        if (mHov) RiftUiTextures.drawRect(g, rx, ry, rw, rowH, RiftUiTextures.BG_SELECTED);
        RiftIcons.draw(g, friend.isMuted() ? RiftIcons.Icon.BELL : RiftIcons.Icon.BELL_OFF,
                rx + 5, ry + (rowH - RiftIcons.SMALL_SIZE) / 2, RiftUiTextures.TEXT_MUTED);
        String muteLbl = Component.translatable(friend.isMuted()
                ? "riftcompanion.profile.unmute"
                : "riftcompanion.profile.mute").getString();
        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(muteLbl, rw - 24),
                rx + 20, ry, rowH, mHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.popoverHitRects.add(new HubContext.HitRect(rx, ry, rw, rowH, () -> {
            ctx.playClick();
            ctx.closePopovers();
            if (ctx.requireConnected()) {
                boolean was = friend.isMuted();
                ctx.ipc.friendAction(friend.id(), "mute");
                ctx.showNotice(Component.translatable(was
                        ? "riftcompanion.profile.unmuted_notice"
                        : "riftcompanion.profile.muted_notice").getString());
            }
        }));
        ry += rowH;

        // Divider + Morph-confirm Remove Friend
        RiftUiTextures.drawHorizontalLine(g, rx + 2, ry + 2, rw - 4, RiftUiTextures.BORDER_SUBTLE);
        ry += 6;
        String remKey = "rem_friend:" + friend.id();
        boolean remArmed = ctx.isMorphArmed(remKey);
        boolean rHov = ctx.isInRect(mx, my, rx, ry, rw, rowH);
        if (remArmed) {
            RiftUiTextures.drawRect(g, rx, ry, rw, rowH, RiftUiTextures.COLOR_DANGER);
        } else if (rHov) {
            RiftUiTextures.drawRect(g, rx, ry, rw, rowH, RiftUiTextures.withAlpha(RiftUiTextures.COLOR_DANGER, 0x38));
        }
        RiftIcons.draw(g, remArmed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.USER_MINUS,
                rx + 5, ry + (rowH - RiftIcons.SMALL_SIZE) / 2,
                remArmed ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.COLOR_DND);
        String remLbl = Component.translatable(remArmed
                ? "riftcompanion.confirm.click_again"
                : "riftcompanion.profile.remove_friend").getString();
        RiftUiTextures.drawTextCenteredY(g, font, font.plainSubstrByWidth(remLbl, rw - 24),
                rx + 20, ry, rowH, remArmed ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.COLOR_DND);
        ctx.popoverHitRects.add(new HubContext.HitRect(rx, ry, rw, rowH, () -> {
            ctx.playClick();
            if (!ctx.requireConnected()) return;
            ctx.triggerMorphOrRun(remKey, () -> {
                ctx.closePopovers();
                ctx.ipc.friendAction(friend.id(), "remove");
                ctx.showNotice(Component.translatable("riftcompanion.profile.removed_notice").getString());
                ctx.socialMode = HubContext.SocialMode.CHAT;
                ctx.selectedPeerId = null;
                ctx.screen.rebuildCurrentSection();
            });
        }));
    }

    // ---- 10. Chat Composer Emoji Picker Popover ----

    private static void renderChatEmojiPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int cols = 6;
        int cell = 19;
        int rows = (HubContext.COMPOSER_EMOJIS.length + cols - 1) / cols;
        ctx.popoverW = cols * cell + 8;
        ctx.popoverH = rows * cell + 8;
        ctx.popoverX = Math.clamp(ctx.chatBoxX + ctx.chatBoxW - ctx.popoverW + 24, ctx.mainX + 8, ctx.mainX + ctx.mainW - ctx.popoverW - 8);
        ctx.popoverY = ctx.chatBoxY - ctx.popoverH - 5;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        for (int i = 0; i < HubContext.COMPOSER_EMOJIS.length; i++) {
            String em = HubContext.COMPOSER_EMOJIS[i];
            int r = i / cols;
            int c = i % cols;
            int ex = ctx.popoverX + 4 + c * cell;
            int ey = ctx.popoverY + 4 + r * cell;
            boolean hov = ctx.isInRect(mx, my, ex, ey, cell, cell);
            if (hov) RiftUiTextures.drawRect(g, ex, ey, cell, cell, RiftUiTextures.BG_SELECTED);
            RiftUiTextures.drawTextCentered(g, font, em, ex, ey, cell, cell, RiftUiTextures.TEXT_PRIMARY);
            ctx.popoverHitRects.add(new HubContext.HitRect(ex, ey, cell, cell, () -> {
                ctx.playClick();
                if (ctx.chatInputBox != null) {
                    ctx.chatInputBox.insertText(em);
                    ctx.screen.setFocused(ctx.chatInputBox);
                }
            }));
        }
    }

    // ---- 11. Wardrobe Pose & Blockbench Animation Popover ----

    private static void renderWardrobePosePopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        List<String> customAnims = storage != null ? storage.getAvailableAnimations() : List.of();
        String activeManual = storage != null ? storage.getManualAnimationName() : null;

        String[] poses = { "idle", "walk", "sprint", "crouch", "elytra" };
        int animSectionH = customAnims.isEmpty() ? 0 : (16 + Math.min(customAnims.size(), 6) * 18 + 6);
        ctx.popoverW = 136;
        ctx.popoverH = 18 + poses.length * 18 + animSectionH + 6;
        ctx.popoverX = ctx.wardrobeStageX + ctx.wardrobeStageW - ctx.popoverW - 7;
        ctx.popoverY = ctx.wardrobeStageY + 29;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int y = ctx.popoverY + 6;
        g.text(font, Component.translatable("riftcompanion.wardrobe.pose_header"),
                ctx.popoverX + 8, y, RiftUiTextures.TEXT_SUBTLE, false);
        y += 12;

        for (String pose : poses) {
            boolean active = (activeManual == null || activeManual.isBlank()) && pose.equals(ctx.wardrobePose);
            boolean hov = ctx.isInRect(mx, my, ctx.popoverX + 5, y, ctx.popoverW - 10, 17);
            if (active || hov) {
                RiftUiTextures.drawRect(g, ctx.popoverX + 5, y, ctx.popoverW - 10, 17,
                        active ? RiftUiTextures.BG_SELECTED : 0x10FFFFFF);
            }
            if (active) {
                RiftIcons.drawCentered(g, RiftIcons.Icon.CHECK, ctx.popoverX + 7, y + 2, 12, 12, accent);
            }
            String lbl = Component.translatable("riftcompanion.wardrobe.pose_" + pose).getString();
            g.text(font, lbl, ctx.popoverX + (active ? 21 : 10), RiftUiTextures.centerTextY(y, 17),
                    active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
            ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 5, y, ctx.popoverW - 10, 17, () -> {
                ctx.playClick();
                ctx.wardrobePose = pose;
                if (storage != null) storage.setManualAnimation(null, 0.0);
                ctx.wardrobePosePopoverOpen = false;
            }));
            y += 18;
        }

        if (!customAnims.isEmpty()) {
            RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 6, y + 2, ctx.popoverW - 12, RiftUiTextures.BORDER_SUBTLE);
            y += 6;
            g.text(font, Component.translatable("riftcompanion.wardrobe.anims_header"),
                    ctx.popoverX + 8, y, RiftUiTextures.TEXT_SUBTLE, false);
            y += 12;
            int maxShown = Math.min(customAnims.size(), 6);
            for (int i = 0; i < maxShown; i++) {
                String animName = customAnims.get(i);
                boolean active = animName.equalsIgnoreCase(activeManual);
                boolean hov = ctx.isInRect(mx, my, ctx.popoverX + 5, y, ctx.popoverW - 10, 17);
                if (active || hov) {
                    RiftUiTextures.drawRect(g, ctx.popoverX + 5, y, ctx.popoverW - 10, 17,
                            active ? RiftUiTextures.BG_SELECTED : 0x10FFFFFF);
                }
                RiftIcons.drawCentered(g, active ? RiftIcons.Icon.CHECK : RiftIcons.Icon.PLAY,
                        ctx.popoverX + 7, y + 2, 12, 12, active ? accent : RiftUiTextures.TEXT_MUTED);
                g.text(font, font.plainSubstrByWidth(animName, ctx.popoverW - 28),
                        ctx.popoverX + 21, RiftUiTextures.centerTextY(y, 17),
                        active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
                ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 5, y, ctx.popoverW - 10, 17, () -> {
                    ctx.playClick();
                    if (storage != null) {
                        if (active) {
                            storage.setManualAnimation(null, 0.0);
                        } else {
                            double nowSec = (System.currentTimeMillis() - ctx.wardrobeOpenedMs) / 1000.0;
                            storage.setManualAnimation(animName, nowSec);
                        }
                    }
                    ctx.wardrobePosePopoverOpen = false;
                }));
                y += 18;
            }
        }
    }

    // ---- 12. Wardrobe Vanilla Body Parts & Quick Actions Popover ----

    private static void renderWardrobeLayersPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        VanillaPartMask mask = storage != null ? storage.getEffectiveVanillaMask() : VanillaPartMask.NONE;

        record PartToggle(String labelKey, int bits) {}
        PartToggle[] toggles = {
                new PartToggle("riftcompanion.wardrobe.part_head", VanillaPartMask.Part.HEAD.bit | VanillaPartMask.Part.HAT.bit),
                new PartToggle("riftcompanion.wardrobe.part_outer", VanillaPartMask.ALL_OUTER_BITS),
                new PartToggle("riftcompanion.wardrobe.part_body", VanillaPartMask.Part.BODY.bit | VanillaPartMask.Part.JACKET.bit),
                new PartToggle("riftcompanion.wardrobe.part_arms", VanillaPartMask.Part.RIGHT_ARM.bit | VanillaPartMask.Part.RIGHT_SLEEVE.bit | VanillaPartMask.Part.LEFT_ARM.bit | VanillaPartMask.Part.LEFT_SLEEVE.bit),
                new PartToggle("riftcompanion.wardrobe.part_legs", VanillaPartMask.Part.RIGHT_LEG.bit | VanillaPartMask.Part.RIGHT_PANTS.bit | VanillaPartMask.Part.LEFT_LEG.bit | VanillaPartMask.Part.LEFT_PANTS.bit),
                new PartToggle("riftcompanion.wardrobe.part_armor", VanillaPartMask.Part.ARMOR.bit),
                new PartToggle("riftcompanion.wardrobe.part_cape", VanillaPartMask.Part.CAPE.bit | VanillaPartMask.Part.ELYTRA.bit)
        };

        boolean hasOverride = storage != null && storage.hasManualMaskOverride();
        int gridRows = (toggles.length + 1) / 2;
        ctx.popoverW = 166;
        ctx.popoverH = 18 + gridRows * 19 + (hasOverride ? 18 : 0) + 6 + 2 * 18 + 6;
        ctx.popoverX = ctx.wardrobeStageX + ctx.wardrobeStageW - ctx.popoverW - 7;
        ctx.popoverY = ctx.wardrobeStageY + 29;

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int y = ctx.popoverY + 6;
        g.text(font, Component.translatable("riftcompanion.wardrobe.vanilla_parts_header"),
                ctx.popoverX + 8, y, RiftUiTextures.TEXT_SUBTLE, false);
        y += 12;

        // 2-column compact chip grid for showing/hiding vanilla Minecraft body parts
        int colW = (ctx.popoverW - 14) / 2;
        for (int i = 0; i < toggles.length; i++) {
            PartToggle pt = toggles[i];
            int col = i % 2;
            int row = i / 2;
            int cx = ctx.popoverX + 5 + col * (colW + 4);
            int cy = y + row * 19;
            boolean isVisible = (mask.bits() & pt.bits()) != pt.bits();
            boolean hov = ctx.isInRect(mx, my, cx, cy, colW, 17);

            int bg = isVisible
                    ? (hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL)
                    : (hov ? RiftUiTextures.BG_CARD : RiftUiTextures.BG_RECESSED);
            int border = isVisible ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE;
            RiftUiTextures.drawPanel(g, cx, cy, colW, 17, bg, border);
            RiftUiTextures.drawDot(g, cx + 5, cy + 6, 4, isVisible ? accent : RiftUiTextures.TEXT_SUBTLE);
            String lbl = font.plainSubstrByWidth(Component.translatable(pt.labelKey()).getString(), colW - 15);
            g.text(font, lbl, cx + 12, RiftUiTextures.centerTextY(cy, 17),
                    isVisible ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);

            final boolean hideNext = isVisible;
            ctx.popoverHitRects.add(new HubContext.HitRect(cx, cy, colW, 17, () -> {
                ctx.playClick();
                if (storage != null) {
                    storage.setVanillaMaskOverride(storage.getEffectiveVanillaMask().withBits(pt.bits(), hideNext));
                }
            }));
        }
        y += gridRows * 19;

        if (hasOverride) {
            boolean rHov = ctx.isInRect(mx, my, ctx.popoverX + 5, y, ctx.popoverW - 10, 17);
            if (rHov) RiftUiTextures.drawRect(g, ctx.popoverX + 5, y, ctx.popoverW - 10, 17, 0x10FFFFFF);
            g.text(font, Component.translatable("riftcompanion.wardrobe.reset_parts"),
                    ctx.popoverX + 9, RiftUiTextures.centerTextY(y, 17), accent, false);
            ctx.popoverHitRects.add(new HubContext.HitRect(ctx.popoverX + 5, y, ctx.popoverW - 10, 17, () -> {
                ctx.playClick();
                if (storage != null) storage.resetVanillaMaskOverride();
            }));
            y += 18;
        }

        RiftUiTextures.drawHorizontalLine(g, ctx.popoverX + 6, y + 2, ctx.popoverW - 12, RiftUiTextures.BORDER_SUBTLE);
        y += 6;

        // Compact utility actions
        drawPopoverActionRow(ctx, g, ctx.popoverX + 5, y, ctx.popoverW - 10, RiftIcons.Icon.REFRESH,
                Component.translatable("riftcompanion.wardrobe.reset_camera").getString(), mx, my, () -> {
                    WardrobePanel.resetWardrobeCamera(ctx);
                    ctx.wardrobeLayersPopoverOpen = false;
                });
        y += 18;

        drawPopoverActionRow(ctx, g, ctx.popoverX + 5, y, ctx.popoverW - 10, RiftIcons.Icon.PLUS,
                Component.translatable("riftcompanion.wardrobe.open_folder").getString(), mx, my, () -> {
                    ctx.wardrobeLayersPopoverOpen = false;
                    WardrobePanel.openWardrobeFolder(ctx);
                });
    }

    private static void drawPopoverActionRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            RiftIcons.Icon icon,
            String label,
            int mx,
            int my,
            Runnable action
    ) {
        boolean hov = ctx.isInRect(mx, my, x, y, w, 17);
        if (hov) RiftUiTextures.drawRect(g, x, y, w, 17, 0x10FFFFFF);
        RiftIcons.drawCentered(g, icon, x + 3, y + 2, 12, 12,
                hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
        g.text(ctx.font(), ctx.font().plainSubstrByWidth(label, w - 22), x + 18, RiftUiTextures.centerTextY(y, 17),
                hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
        ctx.popoverHitRects.add(new HubContext.HitRect(x, y, w, 17, () -> {
            ctx.playClick();
            action.run();
        }));
    }
}
