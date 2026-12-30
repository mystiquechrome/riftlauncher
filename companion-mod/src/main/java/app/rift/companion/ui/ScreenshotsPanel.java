package app.rift.companion.ui;

import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.network.chat.Component;

import java.util.List;
import java.util.Locale;

/**
 * In-game Screenshots Gallery & Lightbox matching Rift Launcher:
 * - Borderless sidebar filters & clean actions
 * - Edge-to-edge 16:9 rounded screenshot cards with hover-only dark scrim + timestamp
 * - Upgraded lightbox with keyboard navigation, caption input & confirm delete
 */
final class ScreenshotsPanel {
    private ScreenshotsPanel() {}

    static List<ScreenshotGalleryManager.ShotItem> getVisibleShots(HubContext ctx) {
        List<ScreenshotGalleryManager.ShotItem> all = ctx.gallery.getItems();
        if (ctx.shotFilter == HubContext.ShotFilter.TODAY) {
            return all.stream().filter(ScreenshotGalleryManager.ShotItem::isToday).toList();
        }
        return all;
    }

    static void stepLightbox(HubContext ctx, int delta) {
        List<ScreenshotGalleryManager.ShotItem> visible = getVisibleShots(ctx);
        if (visible.isEmpty() || ctx.selectedScreenshotPath == null) return;
        int idx = -1;
        for (int i = 0; i < visible.size(); i++) {
            if (visible.get(i).path().equals(ctx.selectedScreenshotPath)) {
                idx = i;
                break;
            }
        }
        if (idx < 0) return;
        int next = idx + delta;
        if (next >= 0 && next < visible.size()) {
            ctx.selectedScreenshotPath = visible.get(next).path();
        }
    }

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        int pad = 8;
        int sx = ctx.sidebarX + pad;
        int cardW = ctx.sidebarW - pad * 2;

        List<ScreenshotGalleryManager.ShotItem> allShots = ctx.gallery.getItems();
        List<ScreenshotGalleryManager.ShotItem> todayShots = allShots.stream().filter(ScreenshotGalleryManager.ShotItem::isToday).toList();
        List<ScreenshotGalleryManager.ShotItem> visible = ctx.shotFilter == HubContext.ShotFilter.TODAY ? todayShots : allShots;

        // Sidebar Header + ghost Refresh
        g.text(font, Component.translatable("riftcompanion.nav.screenshots").getString().toUpperCase(Locale.ROOT),
                sx + 2, ctx.islandY + 12, t.textMuted(), false);

        int refX = ctx.sidebarX + ctx.sidebarW - pad - 19;
        int refY = ctx.islandY + 8;
        boolean refHov = !overlayOpen && ctx.isInRect(mx, my, refX, refY, 19, 19);
        RiftUiTextures.drawStyledButton(g, refX, refY, 19, 19, RiftUiTextures.ButtonStyle.GHOST, true, refHov);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.REFRESH, refX, refY, 19, 19, refHov ? t.textPrimary() : t.textMuted());
        ctx.dynamicHitRects.add(new HubContext.HitRect(refX, refY, 19, 19, () -> {
            ctx.playClick();
            if (ctx.mc() != null) ctx.gallery.refresh(ctx.mc());
        }));

        // Borderless filter rows
        int tabY = ctx.islandY + 34;
        ctx.drawSidebarSubTab(g, sx, tabY, cardW, 24,
                Component.translatable("riftcompanion.shots.filter_all").getString(),
                String.valueOf(allShots.size()),
                ctx.shotFilter == HubContext.ShotFilter.ALL, mx, my, () -> {
                    ctx.shotFilter = HubContext.ShotFilter.ALL;
                    ctx.selectedScreenshotPath = null;
                    ctx.shotsScroll = 0;
                    ctx.screen.updateCaptionWidgetVisibility();
                });
        ctx.drawSidebarSubTab(g, sx, tabY + 26, cardW, 24,
                Component.translatable("riftcompanion.shots.filter_today").getString(),
                String.valueOf(todayShots.size()),
                ctx.shotFilter == HubContext.ShotFilter.TODAY, mx, my, () -> {
                    ctx.shotFilter = HubContext.ShotFilter.TODAY;
                    ctx.selectedScreenshotPath = null;
                    ctx.shotsScroll = 0;
                    ctx.screen.updateCaptionWidgetVisibility();
                });

        // Bottom secondary actions
        int b1Y = ctx.islandY + ctx.islandH - 46;
        boolean b1Hov = !overlayOpen && ctx.isInRect(mx, my, sx, b1Y, cardW, 19);
        RiftUiTextures.drawStyledButton(g, sx, b1Y, cardW, 19, RiftUiTextures.ButtonStyle.SECONDARY, true, b1Hov);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.shots.open_folder"),
                sx, b1Y, cardW, 19, b1Hov ? t.textPrimary() : t.textSecondary());
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, b1Y, cardW, 19, () -> {
            ctx.playClick();
            ctx.gallery.openScreenshotsFolder(ctx.mc());
        }));

        int b2Y = ctx.islandY + ctx.islandH - 23;
        boolean b2Hov = !overlayOpen && ctx.isInRect(mx, my, sx, b2Y, cardW, 19);
        RiftUiTextures.drawStyledButton(g, sx, b2Y, cardW, 19, RiftUiTextures.ButtonStyle.SECONDARY, true, b2Hov);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.shots.open_in_rift"),
                sx, b2Y, cardW, 19, b2Hov ? t.textPrimary() : t.textSecondary());
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, b2Y, cardW, 19, () -> {
            ctx.playClick();
            if (ctx.requireConnected()) {
                ctx.ipc.openLauncherPage("screenshots", null);
                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }
        }));

        // Main Island: Lightbox or Edge-to-Edge 16:9 Grid
        ScreenshotGalleryManager.ShotItem selected = null;
        int selectedIndex = -1;
        if (ctx.selectedScreenshotPath != null) {
            for (int i = 0; i < visible.size(); i++) {
                if (visible.get(i).path().equals(ctx.selectedScreenshotPath)) {
                    selected = visible.get(i);
                    selectedIndex = i;
                    break;
                }
            }
        }

        if (selected != null) {
            renderLightbox(ctx, g, selected, selectedIndex, visible.size(), mx, my);
            return;
        }

        g.text(font, Component.translatable("riftcompanion.shots.gallery_title"), ctx.mainX + 12, ctx.islandY + 13, t.textPrimary(), false);

        int gridTop = ctx.islandY + HubContext.HEADER_H + 2;
        int gridBottom = ctx.islandY + ctx.islandH - 10;
        int gridH = Math.max(20, gridBottom - gridTop);

        if (visible.isEmpty()) {
            RiftIcons.draw(g, RiftIcons.Icon.SCREENSHOTS, ctx.mainX + (ctx.mainW - RiftIcons.LARGE_SIZE) / 2,
                    gridTop + gridH / 2 - 12 - RiftIcons.LARGE_SIZE / 2, RiftIcons.LARGE_SIZE, t.textSubtle());
            RiftUiTextures.drawCenteredText(g, font, Component.translatable("riftcompanion.shots.empty"),
                    ctx.mainX + ctx.mainW / 2, gridTop + gridH / 2 + 6, t.textMuted());
            return;
        }

        int cols = ctx.mainW >= 380 ? 3 : 2;
        int gap = 7;
        int gx = ctx.mainX + 12;
        int gw = ctx.mainW - 24 - 6;
        int cellW = (gw - gap * (cols - 1)) / cols;
        int cellH = Math.max(54, (cellW * 9) / 16);
        int rows = (visible.size() + cols - 1) / cols;
        int contentH = rows * (cellH + gap);
        int maxScroll = Math.max(0, contentH - gridH);
        ctx.shotsScroll = Math.clamp(ctx.shotsScroll, 0, maxScroll);

        g.enableScissor(ctx.mainX + 6, gridTop, ctx.mainX + ctx.mainW - 6, gridBottom);
        for (int i = 0; i < visible.size(); i++) {
            ScreenshotGalleryManager.ShotItem item = visible.get(i);
            int row = i / cols;
            int col = i % cols;
            int cx = gx + col * (cellW + gap);
            int cy = gridTop + row * (cellH + gap) - ctx.shotsScroll;
            if (cy + cellH < gridTop || cy > gridBottom) continue;

            int cTop = Math.max(cy, gridTop);
            int cH = Math.min(cy + cellH, gridBottom) - cTop;
            boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, cx, cTop, cellW, cH);

            RiftUiTextures.drawRoundedRect(g, cx, cy, cellW, cellH, 2, t.bgRecessed());
            ScreenshotGalleryManager.LoadedTex tex = ctx.gallery.getOrRequestThumbnail(ctx.mc(), item);
            if (tex != null) {
                g.blit(RenderPipelines.GUI_TEXTURED, tex.id(),
                        cx, cy, 0, 0, cellW, cellH, tex.width(), tex.height(), tex.width(), tex.height(), 0xFFFFFFFF);
                RiftUiTextures.drawCornerNotches(g, cx, cy, cellW, cellH, 2, t.bgPanel());
            }

            if (hov) {
                int scrimH = Math.min(18, cellH);
                g.fillGradient(cx, cy + cellH - scrimH, cx + cellW, cy + cellH, 0x00000000, 0xA8000000);
                RiftUiTextures.drawCornerNotches(g, cx, cy, cellW, cellH, 2, t.bgPanel());
                g.text(font, font.plainSubstrByWidth(item.formattedTime(), cellW - 10),
                        cx + 5, cy + cellH - 11, 0xFFECECEC, false);
                RiftUiTextures.drawRoundedOutline(g, cx, cy, cellW, cellH, 2, t.borderStrong());
            }

            if (cH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(cx, cTop, cellW, cH, () -> {
                    ctx.playClick();
                    ctx.selectedScreenshotPath = item.path();
                    ctx.screen.updateCaptionWidgetVisibility();
                }));
            }
        }
        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "shots_grid", ctx.mainX + ctx.mainW - 6, gridTop, gridH,
                ctx.shotsScroll, maxScroll, contentH, mx, my, val -> ctx.shotsScroll = val);
    }

    private static void renderLightbox(
            HubContext ctx,
            GuiGraphicsExtractor g,
            ScreenshotGalleryManager.ShotItem item,
            int index,
            int total,
            int mx,
            int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;
        int topY = ctx.islandY + 8;
        int btnH = 19;

        // Back button (ghost)
        String backTxt = Component.translatable("riftcompanion.shots.back").getString();
        int backW = font.width(backTxt) + 22;
        boolean backHov = !overlayOpen && ctx.isInRect(mx, my, x, topY, backW, btnH);
        RiftUiTextures.drawStyledButton(g, x, topY, backW, btnH, RiftUiTextures.ButtonStyle.GHOST, true, backHov);
        RiftUiTextures.drawCompactIconTextCentered(g, font, RiftIcons.Icon.BACK, backTxt, 3, x, topY, backW, btnH,
                backHov ? t.textPrimary() : t.textSecondary(), backHov ? t.textPrimary() : t.textSecondary());
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, topY, backW, btnH, () -> {
            ctx.playClick();
            ctx.selectedScreenshotPath = null;
            ctx.closePopovers();
            ctx.screen.updateCaptionWidgetVisibility();
        }));

        // Prev / Counter / Next
        int navX = x + backW + 4;
        boolean hasPrev = index > 0;
        boolean hasNext = index >= 0 && index + 1 < total;
        boolean prevHov = hasPrev && !overlayOpen && ctx.isInRect(mx, my, navX, topY, 19, btnH);
        RiftUiTextures.drawStyledButton(g, navX, topY, 19, btnH, RiftUiTextures.ButtonStyle.GHOST, hasPrev, prevHov);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CHEVRON_LEFT, navX, topY, 19, btnH,
                hasPrev ? (prevHov ? t.textPrimary() : t.textSecondary()) : t.textSubtle());
        if (prevHov) ctx.pendingTooltip = Component.translatable("riftcompanion.shots.prev");
        if (hasPrev) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(navX, topY, 19, btnH, () -> {
                ctx.playClick();
                stepLightbox(ctx, -1);
            }));
        }

        String counterStr = (index + 1) + "/" + total;
        int cntW = font.width(counterStr) + 8;
        RiftUiTextures.drawTextCentered(g, font, counterStr, navX + 19, topY, cntW, btnH, t.textMuted());

        int nextX = navX + 19 + cntW;
        boolean nextHov = hasNext && !overlayOpen && ctx.isInRect(mx, my, nextX, topY, 19, btnH);
        RiftUiTextures.drawStyledButton(g, nextX, topY, 19, btnH, RiftUiTextures.ButtonStyle.GHOST, hasNext, nextHov);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CHEVRON_RIGHT, nextX, topY, 19, btnH,
                hasNext ? (nextHov ? t.textPrimary() : t.textSecondary()) : t.textSubtle());
        if (nextHov) ctx.pendingTooltip = Component.translatable("riftcompanion.shots.next");
        if (hasNext) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(nextX, topY, 19, btnH, () -> {
                ctx.playClick();
                stepLightbox(ctx, 1);
            }));
        }

        // Right actions: Delete (ghost danger) + Post to Wall (secondary) + Send to Friend (neutral primary)
        int right = x + w;
        int delX = right - 19;
        boolean delHov = !overlayOpen && ctx.isInRect(mx, my, delX, topY, 19, btnH);
        if (delHov) {
            RiftUiTextures.drawRoundedRect(g, delX, topY, 19, btnH, 1, RiftUiTextures.withAlpha(t.toneDangerIcon(), 0x24));
        }
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.TRASH, delX, topY, 19, btnH,
                delHov ? t.toneDangerIcon() : t.textMuted());
        ctx.dynamicHitRects.add(new HubContext.HitRect(delX, topY, 19, btnH, () -> {
            ctx.playClick();
            ctx.openConfirm(
                    Component.translatable("riftcompanion.shots.delete_confirm_title").getString(),
                    Component.translatable("riftcompanion.shots.delete_confirm_body", item.fileName()).getString(),
                    Component.translatable("riftcompanion.confirm.delete").getString(),
                    true,
                    () -> {
                        if (ctx.gallery.deleteScreenshot(ctx.mc(), item)) {
                            ctx.selectedScreenshotPath = null;
                            ctx.screen.updateCaptionWidgetVisibility();
                            ctx.showNotice(Component.translatable("riftcompanion.shots.deleted").getString());
                        }
                    }
            );
        }));
        right = delX - 4;

        String wallTxt = Component.translatable("riftcompanion.shots.post_wall").getString();
        int wallW = font.width(wallTxt) + 12;
        int wallX = right - wallW;
        boolean wallHov = !overlayOpen && ctx.isInRect(mx, my, wallX, topY, wallW, btnH);
        RiftUiTextures.drawStyledButton(g, wallX, topY, wallW, btnH, RiftUiTextures.ButtonStyle.SECONDARY, true, wallHov);
        RiftUiTextures.drawTextCentered(g, font, wallTxt, wallX, topY, wallW, btnH,
                wallHov ? t.textPrimary() : t.textSecondary());
        ctx.dynamicHitRects.add(new HubContext.HitRect(wallX, topY, wallW, btnH, () -> {
            ctx.playClick();
            if (!ctx.requireConnected()) return;
            String caption = ctx.shotCaptionDraft != null ? ctx.shotCaptionDraft.trim() : "";
            ctx.gallery.encodeDataUrlAsync(item.path(), dataUrl -> {
                if (ctx.mc() != null) {
                    ctx.mc().execute(() -> {
                        ctx.ipc.createWallPost(caption, dataUrl);
                        ctx.shotCaptionDraft = "";
                        if (ctx.shotCaptionBox != null) ctx.shotCaptionBox.setValue("");
                        ctx.showNotice(Component.translatable("riftcompanion.shots.posted_wall").getString());
                    });
                }
            });
        }));
        right = wallX - 4;

        String sendTxt = Component.translatable("riftcompanion.shots.send_friend").getString();
        int sendW = font.width(sendTxt) + 12;
        int sendX = right - sendW;
        boolean sendHov = !overlayOpen && ctx.isInRect(mx, my, sendX, topY, sendW, btnH);
        RiftUiTextures.drawButtonBox(g, sendX, topY, sendW, btnH, true, true, sendHov);
        RiftUiTextures.drawTextCentered(g, font, sendTxt, sendX, topY, sendW, btnH, t.onAccent());
        ctx.dynamicHitRects.add(new HubContext.HitRect(sendX, topY, sendW, btnH, () -> {
            ctx.playClick();
            if (!ctx.requireConnected()) return;
            if (ctx.shareFriendPickerOpen) ctx.closePopovers();
            else ctx.openShareScreenshotPicker();
        }));

        // Preview stage
        int stageY = ctx.islandY + HubContext.HEADER_H + 2;
        int footerReserve = 42;
        int stageH = Math.max(80, ctx.islandH - HubContext.HEADER_H - footerReserve - 6);
        RiftUiTextures.drawRoundedRect(g, x, stageY, w, stageH, 2, t.bgRecessed());

        ScreenshotGalleryManager.LoadedTex tex = ctx.gallery.getOrRequestFullPreview(ctx.mc(), item);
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
            RiftUiTextures.drawCornerNotches(g, dx, dy, dw, dh, 1, t.bgRecessed());
        } else {
            RiftUiTextures.drawTextCentered(g, font, "...", x, stageY, w, stageH, t.textMuted());
        }

        // Borderless caption input
        boolean capFocused = ctx.shotCaptionBox != null && ctx.shotCaptionBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.captionBoxX, ctx.captionBoxY, ctx.captionBoxW, ctx.captionBoxH, capFocused);

        g.text(font, font.plainSubstrByWidth(item.fileName() + " · " + item.formattedTime(), w),
                x + 2, ctx.captionBoxY + ctx.captionBoxH + 5, t.textMuted(), false);
    }
}
