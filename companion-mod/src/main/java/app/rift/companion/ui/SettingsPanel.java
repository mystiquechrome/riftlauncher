package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.Locale;

/**
 * Companion Settings panel with OS-aware shortcuts (Cmd on macOS, Ctrl on Windows/Linux),
 * integer scale controls, privacy toggles, and IPC connection status card.
 */
final class SettingsPanel {
    private SettingsPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        String modKey = ctx.modKeySymbol();
        int pad = 8;
        int sx = ctx.sidebarX + pad;
        int cardW = ctx.sidebarW - pad * 2;

        g.text(font, Component.translatable("riftcompanion.nav.settings").getString().toUpperCase(Locale.ROOT),
                sx + 2, ctx.islandY + 12, RiftUiTextures.TEXT_MUTED, false);

        ctx.drawSidebarSubTab(g, sx, ctx.islandY + 30, cardW, 24,
                Component.translatable("riftcompanion.settings.overlay_tab").getString(),
                null, true, mx, my, () -> {});

        // Shortcut cheatsheet card in sidebar (OS-aware)
        int cardY = ctx.islandY + ctx.islandH - 76;
        RiftUiTextures.drawPanel(g, sx, cardY, cardW, 68, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.settings.shortcuts_title"), sx + 8, cardY + 8, RiftUiTextures.TEXT_MUTED, false);
        g.text(font, font.plainSubstrByWidth(modKey + "+ / " + modKey + "−  " + Component.translatable("riftcompanion.settings.scale_short").getString(), cardW - 14),
                sx + 8, cardY + 23, RiftUiTextures.TEXT_SECONDARY, false);
        g.text(font, font.plainSubstrByWidth(modKey + "0  " + Component.translatable("riftcompanion.settings.reset_short").getString(), cardW - 14),
                sx + 8, cardY + 36, RiftUiTextures.TEXT_SECONDARY, false);
        g.text(font, font.plainSubstrByWidth("Esc / R  " + Component.translatable("riftcompanion.nav.close").getString(), cardW - 14),
                sx + 8, cardY + 49, RiftUiTextures.TEXT_SECONDARY, false);

        // --- Main Island: Settings rows ---
        int x = ctx.mainX + 12;
        int w = ctx.mainW - 24;
        g.text(font, Component.translatable("riftcompanion.settings.overlay_tab"), x, ctx.islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ctx.islandY + HubContext.HEADER_H, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        int y = ctx.islandY + HubContext.HEADER_H + 10;

        // 1. Independent Integer Pixel-Perfect UI Scale Row
        int rowH = 44;
        RiftUiTextures.drawPanel(g, x, y, w, rowH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.settings.scale_title"), x + 10, y + 10, RiftUiTextures.TEXT_PRIMARY, false);
        String scaleDesc = Component.translatable("riftcompanion.settings.scale_desc", modKey, modKey, modKey).getString();
        g.text(font, font.plainSubstrByWidth(scaleDesc, w - 130),
                x + 10, y + 23, RiftUiTextures.TEXT_MUTED, false);

        int ctrlY = y + 12;
        int btnH = 19;
        int plusX = x + w - 27;
        int valW = 39;
        int valX = plusX - valW - 4;
        int minusX = valX - 23;

        boolean canOut = ctx.currentPhysicalScale > ctx.minPhysicalScale;
        boolean mHov = canOut && !overlayOpen && ctx.isInRect(mx, my, minusX, ctrlY, 19, btnH);
        RiftUiTextures.drawButtonBox(g, minusX, ctrlY, 19, btnH, false, canOut, mHov, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MINUS, minusX, ctrlY, 19, btnH, canOut ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE);
        ctx.dynamicHitRects.add(new HubContext.HitRect(minusX, ctrlY, 19, btnH, () -> {
            ctx.playClick();
            ctx.screen.stepScale(-1);
        }));

        String scaleStr = ctx.screen.formatScaleLabel();
        boolean rHov = !overlayOpen && ctx.isInRect(mx, my, valX, ctrlY, valW, btnH);
        RiftUiTextures.drawButtonBox(g, valX, ctrlY, valW, btnH, false, true, rHov, accent);
        RiftUiTextures.drawTextCentered(g, font, scaleStr, valX, ctrlY, valW, btnH,
                ctx.currentPhysicalScale == ctx.defaultPhysicalScale ? accent : RiftUiTextures.TEXT_PRIMARY);
        if (rHov) {
            ctx.pendingTooltip = Component.translatable("riftcompanion.settings.reset_short");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(valX, ctrlY, valW, btnH, () -> {
            ctx.playClick();
            ctx.screen.resetScale();
        }));

        boolean canIn = ctx.currentPhysicalScale < ctx.maxPhysicalScale;
        boolean pHov = canIn && !overlayOpen && ctx.isInRect(mx, my, plusX, ctrlY, 19, btnH);
        RiftUiTextures.drawButtonBox(g, plusX, ctrlY, 19, btnH, false, canIn, pHov, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.PLUS, plusX, ctrlY, 19, btnH, canIn ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SUBTLE);
        ctx.dynamicHitRects.add(new HubContext.HitRect(plusX, ctrlY, 19, btnH, () -> {
            ctx.playClick();
            ctx.screen.stepScale(1);
        }));
        y += rowH + 8;

        // 2. Toasts toggle
        y = drawToggleRow(ctx, g, x, y, w,
                Component.translatable("riftcompanion.settings.toasts_title").getString(),
                Component.translatable("riftcompanion.settings.toasts_desc").getString(),
                ctx.config.isToastsEnabled(), accent, () -> ctx.config.setToastsEnabled(!ctx.config.isToastsEnabled()));

        // 3. Server Presence Privacy toggle
        y = drawToggleRow(ctx, g, x, y, w,
                Component.translatable("riftcompanion.settings.presence_title").getString(),
                Component.translatable("riftcompanion.settings.presence_desc").getString(),
                ctx.config.isShowServerPresence(), accent, () -> {
                    ctx.config.setShowServerPresence(!ctx.config.isShowServerPresence());
                    if (ctx.mc() != null && RiftCompanionClient.getPresenceTracker() != null) {
                        RiftCompanionClient.getPresenceTracker().forcePush(ctx.mc());
                    }
                });

        // 4. Pause Menu Button toggle
        y = drawToggleRow(ctx, g, x, y, w,
                Component.translatable("riftcompanion.settings.pause_btn_title").getString(),
                Component.translatable("riftcompanion.settings.pause_btn_desc").getString(),
                ctx.config.isShowPauseMenuButton(), accent, () -> ctx.config.setShowPauseMenuButton(!ctx.config.isShowPauseMenuButton()));

        // 5. Connection Diagnostics card (fits if space allows)
        int availBottom = ctx.islandY + ctx.islandH - 10;
        if (y + 38 <= availBottom) {
            CompanionState.ConnectionStatus st = ctx.state.getConnectionStatus();
            int dotColor = switch (st) {
                case CONNECTED -> RiftUiTextures.COLOR_IN_GAME;
                case CONNECTING -> RiftUiTextures.COLOR_WARN;
                default -> RiftUiTextures.COLOR_DND;
            };
            String stKey = switch (st) {
                case CONNECTED -> "riftcompanion.status.connected";
                case CONNECTING -> "riftcompanion.status.connecting";
                case DISCONNECTED -> "riftcompanion.status.disconnected";
                default -> "riftcompanion.status.standalone";
            };
            String detail = "Companion v" + RiftCompanionClient.MOD_VERSION
                    + (ctx.state.getLauncherVersion().isBlank() ? "" : " · Rift " + ctx.state.getLauncherVersion());
            RiftUiTextures.drawPanel(g, x, y, w, 38, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawDot(g, x + 10, y + 11, 5, dotColor);
            g.text(font, Component.translatable("riftcompanion.settings.connection_title").getString()
                            + " · " + Component.translatable(stKey).getString(),
                    x + 20, y + 9, RiftUiTextures.TEXT_PRIMARY, false);
            g.text(font, detail, x + 20, y + 22, RiftUiTextures.TEXT_MUTED, false);
        }
    }

    private static int drawToggleRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            String title,
            String desc,
            boolean checked,
            int accent,
            Runnable onToggle
    ) {
        Font font = ctx.font();
        int rowH = 42;
        RiftUiTextures.drawPanel(g, x, y, w, rowH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, title, x + 10, y + 9, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(font, font.plainSubstrByWidth(desc, w - 62), x + 10, y + 22, RiftUiTextures.TEXT_MUTED, false);

        int swW = 28;
        int swH = 14;
        int swX = x + w - swW - 10;
        int swY = y + (rowH - swH) / 2;
        RiftUiTextures.drawSwitch(g, swX, swY, swW, swH, checked, accent);
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, rowH, () -> {
            ctx.playClick();
            onToggle.run();
        }));
        return y + rowH + 8;
    }
}
