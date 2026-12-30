package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarScriptRuntime;
import app.rift.companion.avatar.core.AvatarTrustPolicy;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

/**
 * Single-island flat borderless Companion Settings matching Rift Launcher (`ProfileSettingsView`):
 * - Centered column inside the wide island (no redundant sidebar)
 * - Appearance section: theme mode (`launcher` / `dark` / `light`) + integer scale stepper
 * - Overlay section: flat hover rows with neutral borderless switches
 * - Connection & shortcuts compact card
 */
final class SettingsPanel {
    private SettingsPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        String modKey = ctx.modKeySymbol();

        int islandX = ctx.settingsMainX;
        int islandY = ctx.islandY;
        int islandW = ctx.settingsMainW;
        int islandH = ctx.islandH;
        int viewTop = islandY + 6;
        int viewBottom = islandY + islandH - 6;
        int viewH = Math.max(40, viewBottom - viewTop);

        int colW = Math.min(islandW - 32, 384);
        int colX = islandX + (islandW - colW) / 2;

        // Compute total content height for scrolling
        int hiddenCount = ctx.config.getHiddenPlayersCount();
        int contentH = 14 + 34 + 34 + 36 + 10 // appearance (theme + transparency + scale)
                + 14 + 34 * 3 + 10            // overlay toggles
                + 14 + 42 + 42 + (hiddenCount > 0 ? 24 : 0) + 10 // avatars & safety
                + 14 + 44 + 8;                // connection & shortcuts
        int maxScroll = Math.max(0, contentH - viewH);
        ctx.settingsScroll = Math.clamp(ctx.settingsScroll, 0, maxScroll);

        g.enableScissor(islandX + 4, viewTop, islandX + islandW - 4, viewBottom);
        int y = viewTop + 10 - ctx.settingsScroll;

        // ==================== 1. APPEARANCE ====================
        g.text(font, Component.translatable("riftcompanion.settings.section_appearance"), colX + 6, y, t.textMuted(), false);
        y += 14;

        // Theme mode segmented control: [launcher | dark | light]
        int themeRowH = 30;
        boolean themeRowHov = !overlayOpen && ctx.isInRect(mx, my, colX, Math.max(y, viewTop), colW, Math.max(0, Math.min(y + themeRowH, viewBottom) - Math.max(y, viewTop)));
        if (themeRowHov) RiftUiTextures.drawRoundedRect(g, colX, y, colW, themeRowH, 1, t.bgRowHover());
        RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.settings.theme_title"),
                colX + 8, y, themeRowH, t.textPrimary());

        String[] modes = { "launcher", "dark", "light" };
        String[] modeKeys = {
                "riftcompanion.settings.theme_launcher",
                "riftcompanion.settings.theme_dark",
                "riftcompanion.settings.theme_light"
        };
        int[] mWidths = new int[modes.length];
        String[] mLabels = new String[modes.length];
        int trackW = 4;
        for (int i = 0; i < modes.length; i++) {
            mLabels[i] = Component.translatable(modeKeys[i]).getString();
            mWidths[i] = font.width(mLabels[i]) + 12;
            trackW += mWidths[i];
        }
        int trackH = 19;
        int trackX = colX + colW - trackW - 6;
        int trackY = y + (themeRowH - trackH) / 2;
        RiftUiTextures.drawRoundedRect(g, trackX, trackY, trackW, trackH, 1, t.bgRecessed());
        String activeMode = ctx.config.getThemeMode();
        int mxCur = trackX + 2;
        for (int i = 0; i < modes.length; i++) {
            String m = modes[i];
            int sw = mWidths[i];
            boolean active = m.equals(activeMode);
            int cTop = Math.max(trackY + 2, viewTop);
            int cH = Math.min(trackY + trackH - 2, viewBottom) - cTop;
            boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, mxCur, cTop, sw, cH);
            if (active) {
                RiftUiTextures.drawRoundedRect(g, mxCur, trackY + 2, sw, trackH - 4, 1, t.bgSelected());
            } else if (hov) {
                RiftUiTextures.drawRoundedRect(g, mxCur, trackY + 2, sw, trackH - 4, 1, t.inkSubtle());
            }
            RiftUiTextures.drawTextCentered(g, font, mLabels[i], mxCur, trackY + 2, sw, trackH - 4,
                    active ? t.textPrimary() : (hov ? t.textSecondary() : t.textMuted()));
            if (cH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(mxCur, cTop, sw, cH, () -> {
                    ctx.playClick();
                    ctx.config.setThemeMode(m);
                    RiftUiTextures.setThemeState(ctx.isLightTheme(), ctx.isWindowTransparent());
                }));
            }
            mxCur += sw;
        }
        y += themeRowH + 4;

        // Window transparency switch (matches ProfileSettingsView)
        int transRowH = 30;
        int tClipTop = Math.max(y, viewTop);
        int tClipH = Math.min(y + transRowH, viewBottom) - tClipTop;
        boolean transRowHov = !overlayOpen && tClipH > 0 && ctx.isInRect(mx, my, colX, tClipTop, colW, tClipH);
        if (transRowHov) RiftUiTextures.drawRoundedRect(g, colX, y, colW, transRowH, 1, t.bgRowHover());
        RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.settings.transparency_title"),
                colX + 8, y, transRowH, t.textPrimary());
        boolean transparentNow = ctx.isWindowTransparent();
        int swW = 28;
        int swH = 14;
        int swX = colX + colW - swW - 8;
        int swY = y + (transRowH - swH) / 2;
        RiftUiTextures.drawSwitch(g, swX, swY, swW, swH, transparentNow);
        if (tClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(colX, tClipTop, colW, tClipH, () -> {
                ctx.playClick();
                boolean next = !ctx.isWindowTransparent();
                ctx.config.setWindowTransparent(next);
                RiftUiTextures.setThemeState(ctx.isLightTheme(), next);
            }));
        }
        y += transRowH + 4;

        // Interface scale stepper
        int scaleRowH = 30;
        boolean scaleRowHov = !overlayOpen && ctx.isInRect(mx, my, colX, Math.max(y, viewTop), colW, Math.max(0, Math.min(y + scaleRowH, viewBottom) - Math.max(y, viewTop)));
        if (scaleRowHov) RiftUiTextures.drawRoundedRect(g, colX, y, colW, scaleRowH, 1, t.bgRowHover());
        RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.settings.scale_title"),
                colX + 8, y, scaleRowH, t.textPrimary());

        int stpH = 19;
        int stpY = y + (scaleRowH - stpH) / 2;
        int valW = 30;
        int stpW = 19 + valW + 19 + 4;
        int stpX = colX + colW - stpW - 6;
        RiftUiTextures.drawRoundedRect(g, stpX, stpY, stpW, stpH, 1, t.bgRecessed());

        int minusX = stpX + 2;
        int valX = minusX + 19;
        int plusX = valX + valW;
        int sClipTop = Math.max(stpY, viewTop);
        int sClipH = Math.min(stpY + stpH, viewBottom) - sClipTop;

        boolean canOut = ctx.currentPhysicalScale > ctx.minPhysicalScale;
        boolean mHov = canOut && !overlayOpen && sClipH > 0 && ctx.isInRect(mx, my, minusX, sClipTop, 19, sClipH);
        if (mHov) RiftUiTextures.drawRoundedRect(g, minusX, stpY + 2, 19, stpH - 4, 1, t.inkHover());
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.MINUS, minusX, stpY, 19, stpH,
                !canOut ? t.textSubtle() : (mHov ? t.textPrimary() : t.textSecondary()));
        if (canOut && sClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(minusX, sClipTop, 19, sClipH, () -> {
                ctx.playClick();
                ctx.screen.stepScale(-1);
            }));
        }

        RiftUiTextures.drawTextCentered(g, font, ctx.screen.formatScaleLabel(), valX, stpY, valW, stpH, t.textPrimary());

        boolean canIn = ctx.currentPhysicalScale < ctx.maxPhysicalScale;
        boolean pHov = canIn && !overlayOpen && sClipH > 0 && ctx.isInRect(mx, my, plusX, sClipTop, 19, sClipH);
        if (pHov) RiftUiTextures.drawRoundedRect(g, plusX, stpY + 2, 19, stpH - 4, 1, t.inkHover());
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.PLUS, plusX, stpY, 19, stpH,
                !canIn ? t.textSubtle() : (pHov ? t.textPrimary() : t.textSecondary()));
        if (canIn && sClipH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(plusX, sClipTop, 19, sClipH, () -> {
                ctx.playClick();
                ctx.screen.stepScale(1);
            }));
        }

        if (ctx.currentPhysicalScale != ctx.defaultPhysicalScale) {
            String resetLbl = Component.translatable("riftcompanion.settings.reset_short").getString();
            int rw = font.width(resetLbl) + 8;
            int rx = stpX - rw - 4;
            boolean rHov = !overlayOpen && sClipH > 0 && ctx.isInRect(mx, my, rx, sClipTop, rw, sClipH);
            RiftUiTextures.drawTextCentered(g, font, resetLbl, rx, stpY, rw, stpH,
                    rHov ? t.textPrimary() : t.textMuted());
            if (sClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(rx, sClipTop, rw, sClipH, () -> {
                    ctx.playClick();
                    ctx.screen.resetScale();
                }));
            }
        }
        y += scaleRowH + 14;

        // ==================== 2. OVERLAY TOGGLES ====================
        g.text(font, Component.translatable("riftcompanion.settings.section_overlay"), colX + 6, y, t.textMuted(), false);
        y += 14;

        y = drawToggleRow(ctx, g, colX, y, colW, viewTop, viewBottom,
                Component.translatable("riftcompanion.settings.toasts_title").getString(),
                Component.translatable("riftcompanion.settings.toasts_desc").getString(),
                ctx.config.isToastsEnabled(), mx, my,
                () -> ctx.config.setToastsEnabled(!ctx.config.isToastsEnabled()));

        y = drawToggleRow(ctx, g, colX, y, colW, viewTop, viewBottom,
                Component.translatable("riftcompanion.settings.presence_title").getString(),
                Component.translatable("riftcompanion.settings.presence_desc").getString(),
                ctx.config.isShowServerPresence(), mx, my, () -> {
                    ctx.config.setShowServerPresence(!ctx.config.isShowServerPresence());
                    if (ctx.mc() != null && RiftCompanionClient.getPresenceTracker() != null) {
                        RiftCompanionClient.getPresenceTracker().forcePush(ctx.mc());
                    }
                });

        y = drawToggleRow(ctx, g, colX, y, colW, viewTop, viewBottom,
                Component.translatable("riftcompanion.settings.pause_btn_title").getString(),
                Component.translatable("riftcompanion.settings.pause_btn_desc").getString(),
                ctx.config.isShowPauseMenuButton(), mx, my,
                () -> ctx.config.setShowPauseMenuButton(!ctx.config.isShowPauseMenuButton()));

        y += 10;

        // ==================== 3. AVATARS & SAFETY ====================
        g.text(font, Component.translatable("riftcompanion.settings.section_avatars"), colX + 6, y, t.textMuted(), false);
        y += 14;

        AvatarTrustPolicy.Preset activeTrust = ctx.config.getAvatarTrustPreset();
        String trustDescKey = switch (activeTrust) {
            case OFF -> "riftcompanion.settings.trust_desc_off";
            case FRIENDS_ONLY -> "riftcompanion.settings.trust_desc_friends";
            case ALL -> "riftcompanion.settings.trust_desc_all";
            default -> "riftcompanion.settings.trust_desc_balanced";
        };
        y = drawSegmentedRow(ctx, g, colX, y, colW, viewTop, viewBottom,
                Component.translatable("riftcompanion.settings.trust_title").getString(),
                Component.translatable(trustDescKey).getString(),
                new String[] { "off", "friends", "balanced", "all" },
                new String[] {
                        Component.translatable("riftcompanion.settings.trust_off").getString(),
                        Component.translatable("riftcompanion.settings.trust_friends").getString(),
                        Component.translatable("riftcompanion.settings.trust_balanced").getString(),
                        Component.translatable("riftcompanion.settings.trust_all").getString()
                },
                activeTrust.id(),
                mx, my,
                val -> ctx.config.setAvatarTrustPreset(AvatarTrustPolicy.Preset.parse(val)));

        AvatarScriptRuntime.TrustPolicy activeWasm = ctx.config.getWasmTrustPolicy();
        String wasmDescKey = switch (activeWasm) {
            case OFF -> "riftcompanion.settings.wasm_desc_off";
            case ALL -> "riftcompanion.settings.wasm_desc_all";
            default -> "riftcompanion.settings.wasm_desc_friends";
        };
        y = drawSegmentedRow(ctx, g, colX, y, colW, viewTop, viewBottom,
                Component.translatable("riftcompanion.settings.wasm_title").getString(),
                Component.translatable(wasmDescKey).getString(),
                new String[] { "off", "friends", "all" },
                new String[] {
                        Component.translatable("riftcompanion.settings.trust_off").getString(),
                        Component.translatable("riftcompanion.settings.trust_friends").getString(),
                        Component.translatable("riftcompanion.settings.trust_all").getString()
                },
                activeWasm.id(),
                mx, my,
                val -> ctx.config.setWasmTrustPolicy(AvatarScriptRuntime.TrustPolicy.parse(val)));

        if (hiddenCount > 0) {
            int hrH = 20;
            int hClipTop = Math.max(y, viewTop);
            int hClipH = Math.min(y + hrH, viewBottom) - hClipTop;
            String resetHiddenLbl = Component.translatable("riftcompanion.settings.hidden_players_reset", hiddenCount).getString();
            boolean hHov = !overlayOpen && hClipH > 0 && ctx.isInRect(mx, my, colX, hClipTop, colW, hClipH);
            if (hHov) RiftUiTextures.drawRoundedRect(g, colX, y, colW, hrH, 1, t.bgRowHover());
            RiftUiTextures.drawTextCenteredY(g, font, resetHiddenLbl, colX + 8, y, hrH,
                    hHov ? t.textPrimary() : t.textMuted());
            if (hClipH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(colX, hClipTop, colW, hClipH, () -> {
                    ctx.playClick();
                    ctx.config.clearPlayerTrustOverrides();
                }));
            }
            y += hrH + 4;
        }

        y += 10;

        // ==================== 4. CONNECTION & SHORTCUTS ====================
        g.text(font, Component.translatable("riftcompanion.settings.section_connection"), colX + 6, y, t.textMuted(), false);
        y += 14;

        CompanionState.ConnectionStatus st = ctx.state.getConnectionStatus();
        int dotColor = switch (st) {
            case CONNECTED -> t.toneSuccess();
            case CONNECTING -> t.toneWarnIcon();
            default -> t.toneDangerIcon();
        };
        String stKey = switch (st) {
            case CONNECTED -> "riftcompanion.status.connected";
            case CONNECTING -> "riftcompanion.status.connecting";
            case DISCONNECTED -> "riftcompanion.status.disconnected";
            default -> "riftcompanion.status.standalone";
        };
        String verLine = "Rift Companion v" + RiftCompanionClient.MOD_VERSION
                + (ctx.state.getLauncherVersion().isBlank() ? "" : " · Rift " + ctx.state.getLauncherVersion());
        String keysLine = modKey + "K  "
                + Component.translatable("riftcompanion.titlebar.search_short").getString()
                + "   ·   B  "
                + Component.translatable("riftcompanion.emote.wheel_short").getString()
                + "   ·   " + RiftCompanionClient.getEmoteInteractKeyLabel() + "  "
                + Component.translatable("riftcompanion.emote.tag_interactive").getString()
                + "   ·   Esc / R  "
                + Component.translatable("riftcompanion.nav.close").getString();

        RiftUiTextures.drawRoundedRect(g, colX, y, colW, 44, 2, t.bgCard());
        RiftUiTextures.drawDot(g, colX + 10, y + 10, 5, dotColor);
        g.text(font, Component.translatable(stKey), colX + 20, y + 8, t.textPrimary(), false);
        int verW = font.width(verLine);
        if (colX + colW - 10 - verW > colX + 120) {
            g.text(font, verLine, colX + colW - 10 - verW, y + 8, t.textMuted(), false);
        }
        g.text(font, font.plainSubstrByWidth(keysLine, colW - 20), colX + 10, y + 25, t.textMuted(), false);

        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "settings_scroll", islandX + islandW - 6, viewTop, viewH,
                ctx.settingsScroll, maxScroll, contentH, mx, my, val -> ctx.settingsScroll = val);
    }

    private static int drawToggleRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int clipTop,
            int clipBottom,
            String title,
            String desc,
            boolean checked,
            int mx,
            int my,
            Runnable onToggle
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int rowH = 32;
        int cTop = Math.max(y, clipTop);
        int cH = Math.min(y + rowH, clipBottom) - cTop;
        boolean hov = !ctx.hasOpenOverlay() && cH > 0 && ctx.isInRect(mx, my, x, cTop, w, cH);
        if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, rowH, 1, t.bgRowHover());
        }
        g.text(font, title, x + 8, y + 6, t.textPrimary(), false);
        g.text(font, font.plainSubstrByWidth(desc, w - 58), x + 8, y + 18, t.textMuted(), false);

        int swW = 28;
        int swH = 14;
        int swX = x + w - swW - 8;
        int swY = y + (rowH - swH) / 2;
        RiftUiTextures.drawSwitch(g, swX, swY, swW, swH, checked);
        if (cH > 0) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, cTop, w, cH, () -> {
                ctx.playClick();
                onToggle.run();
            }));
        }
        return y + rowH + 2;
    }

    private static int drawSegmentedRow(
            HubContext ctx,
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int clipTop,
            int clipBottom,
            String title,
            String desc,
            String[] values,
            String[] labels,
            String activeValue,
            int mx,
            int my,
            java.util.function.Consumer<String> onSelect
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        int rowH = 38;
        int cTop = Math.max(y, clipTop);
        int cH = Math.min(y + rowH, clipBottom) - cTop;
        boolean rowHov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, x, cTop, w, cH);
        if (rowHov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, rowH, 1, t.bgRowHover());
        }

        int[] widths = new int[values.length];
        int trackW = 4;
        for (int i = 0; i < values.length; i++) {
            widths[i] = font.width(labels[i]) + 10;
            trackW += widths[i];
        }
        int trackH = 18;
        int trackX = x + w - trackW - 6;
        int trackY = y + 4;

        g.text(font, font.plainSubstrByWidth(title, Math.max(40, trackX - x - 14)), x + 8, y + 6, t.textPrimary(), false);
        g.text(font, font.plainSubstrByWidth(desc, w - 16), x + 8, y + 24, t.textMuted(), false);

        RiftUiTextures.drawRoundedRect(g, trackX, trackY, trackW, trackH, 1, t.bgRecessed());
        int curX = trackX + 2;
        for (int i = 0; i < values.length; i++) {
            String val = values[i];
            int sw = widths[i];
            boolean active = val.equals(activeValue);
            int sTop = Math.max(trackY + 2, clipTop);
            int sH = Math.min(trackY + trackH - 2, clipBottom) - sTop;
            boolean hov = !overlayOpen && sH > 0 && ctx.isInRect(mx, my, curX, sTop, sw, sH);
            if (active) {
                RiftUiTextures.drawRoundedRect(g, curX, trackY + 2, sw, trackH - 4, 1, t.bgSelected());
            } else if (hov) {
                RiftUiTextures.drawRoundedRect(g, curX, trackY + 2, sw, trackH - 4, 1, t.inkSubtle());
            }
            RiftUiTextures.drawTextCentered(g, font, labels[i], curX, trackY + 2, sw, trackH - 4,
                    active ? t.textPrimary() : (hov ? t.textSecondary() : t.textMuted()));
            if (sH > 0) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(curX, sTop, sw, sH, () -> {
                    ctx.playClick();
                    onSelect.accept(val);
                }));
            }
            curX += sw;
        }
        return y + rowH + 4;
    }
}
