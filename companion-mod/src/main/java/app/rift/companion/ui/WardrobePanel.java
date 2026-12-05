package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.entity.player.PlayerSkin;

import java.util.Locale;
import java.util.UUID;

/**
 * Wardrobe & 3D Skin studio panel (ready to expand in Phase 2 with live skins & Blockbench accessories).
 */
final class WardrobePanel {
    private WardrobePanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        CompanionState.MeInfo me = ctx.state.getSnapshot().me();
        String username = ctx.resolveOwnUsername(me);
        UUID uuid = ctx.resolveOwnUuid(me, username);

        int pad = 8;
        int sx = ctx.sidebarX + pad;
        int cardW = ctx.sidebarW - pad * 2;

        // Sidebar Header
        g.text(font, Component.translatable("riftcompanion.nav.wardrobe").getString().toUpperCase(Locale.ROOT),
                sx + 2, ctx.islandY + 11, RiftUiTextures.TEXT_MUTED, false);

        // 3-tab segmented switcher
        int segY = ctx.islandY + 26;
        int segH = 22;
        RiftUiTextures.drawPanel(g, sx, segY, cardW, segH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        HubContext.WardrobeTab[] tabs = HubContext.WardrobeTab.values();
        int tabW = (cardW - 4) / tabs.length;
        for (int i = 0; i < tabs.length; i++) {
            HubContext.WardrobeTab t = tabs[i];
            int tx = sx + 2 + i * tabW;
            int tw = (i == tabs.length - 1) ? (sx + cardW - 2 - tx) : tabW;
            boolean active = ctx.wardrobeTab == t;
            boolean hov = !overlayOpen && ctx.isInRect(mx, my, tx, segY + 2, tw, segH - 4);
            if (active) {
                RiftUiTextures.drawRect(g, tx, segY + 2, tw, segH - 4, RiftUiTextures.BG_SELECTED);
            }
            String key = switch (t) {
                case SKINS -> "riftcompanion.wardrobe.tab_skins";
                case ACCESSORIES -> "riftcompanion.wardrobe.tab_models";
                case CAPES -> "riftcompanion.wardrobe.tab_capes";
            };
            String lbl = font.plainSubstrByWidth(Component.translatable(key).getString(), tw - 4);
            RiftUiTextures.drawTextCentered(g, font, lbl, tx, segY + 2, tw, segH - 4,
                    active ? RiftUiTextures.TEXT_PRIMARY : (hov ? RiftUiTextures.TEXT_SECONDARY : RiftUiTextures.TEXT_MUTED));
            ctx.dynamicHitRects.add(new HubContext.HitRect(tx, segY + 2, tw, segH - 4, () -> {
                ctx.playClick();
                ctx.wardrobeTab = t;
            }));
        }

        // Context info card for selected Wardrobe tab
        int infoY = segY + segH + 8;
        int infoH = 66;
        RiftUiTextures.drawPanel(g, sx, infoY, cardW, infoH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        if (ctx.wardrobeTab == HubContext.WardrobeTab.SKINS) {
            if (ctx.mc() != null) {
                RiftUiTextures.drawPlayerHead(g, ctx.mc(), uuid, username, sx + 8, infoY + 12, 26, me.presence(), RiftUiTextures.BG_CARD);
            }
            g.text(font, font.plainSubstrByWidth(username, cardW - 46), sx + 42, infoY + 13, RiftUiTextures.TEXT_PRIMARY, false);
            g.text(font, Component.translatable("riftcompanion.wardrobe.active_skin"), sx + 42, infoY + 25, accent, false);
            g.text(font, font.plainSubstrByWidth(Component.translatable("riftcompanion.wardrobe.skins_hint").getString(), cardW - 16),
                    sx + 8, infoY + 46, RiftUiTextures.TEXT_MUTED, false);
        } else if (ctx.wardrobeTab == HubContext.WardrobeTab.ACCESSORIES) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.models_title"), sx + 10, infoY + 10, RiftUiTextures.TEXT_PRIMARY, false);
            g.textWithWordWrap(font, Component.translatable("riftcompanion.wardrobe.models_hint"),
                    sx + 10, infoY + 24, cardW - 20, RiftUiTextures.TEXT_SECONDARY);
        } else {
            boolean hasCape = ctx.mc() != null && RiftUiTextures.createOwnSkinSupplier(ctx.mc()).get().cape() != null;
            g.text(font, Component.translatable(hasCape ? "riftcompanion.skin.cape_active" : "riftcompanion.skin.cape_none"),
                    sx + 10, infoY + 10, hasCape ? accent : RiftUiTextures.TEXT_PRIMARY, false);
            g.textWithWordWrap(font, Component.translatable("riftcompanion.wardrobe.capes_hint"),
                    sx + 10, infoY + 24, cardW - 20, RiftUiTextures.TEXT_SECONDARY);
        }

        // Quick status selector
        int statusHeaderY = infoY + infoH + 10;
        g.text(font, Component.translatable("riftcompanion.skin.status_header"), sx + 2, statusHeaderY, RiftUiTextures.TEXT_MUTED, false);
        int optY = statusHeaderY + 12;
        int optH = 18;
        int bottomButtonsTop = ctx.islandY + ctx.islandH - 54;
        String currentPresence = me.presence() != null ? me.presence() : "in_game";
        for (String status : HubContext.STATUS_OPTIONS) {
            if (optY + optH > bottomButtonsTop) break;
            boolean active = status.equals(currentPresence);
            boolean hov = !overlayOpen && ctx.isInRect(mx, my, sx, optY, cardW, optH);
            if (active || hov) {
                RiftUiTextures.drawPanel(g, sx, optY, cardW, optH,
                        active ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD,
                        active ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
            }
            RiftUiTextures.drawDot(g, sx + 7, optY + 6, 5, RiftUiTextures.presenceColor(status));
            g.text(font, Component.translatable(RiftUiTextures.presenceKey(status)),
                    sx + 18, optY + 5, active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
            ctx.dynamicHitRects.add(new HubContext.HitRect(sx, optY, cardW, optH, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) {
                    ctx.ipc.setPresenceStatus(status);
                }
            }));
            optY += optH + 2;
        }

        // Bottom CTA buttons
        int btn1Y = ctx.islandY + ctx.islandH - 46;
        boolean b1Hov = !overlayOpen && ctx.isInRect(mx, my, sx, btn1Y, cardW, 19);
        RiftUiTextures.drawButtonBox(g, sx, btn1Y, cardW, 19, true, true, b1Hov, accent);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.skin.open_studio"), sx, btn1Y, cardW, 19, RiftUiTextures.contrastText(accent));
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, btn1Y, cardW, 19, () -> {
            ctx.playClick();
            if (ctx.requireConnected()) {
                ctx.ipc.openLauncherPage("skins", null);
                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }
        }));

        int btn2Y = ctx.islandY + ctx.islandH - 23;
        boolean b2Hov = !overlayOpen && ctx.isInRect(mx, my, sx, btn2Y, cardW, 19);
        RiftUiTextures.drawButtonBox(g, sx, btn2Y, cardW, 19, false, true, b2Hov, accent);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.skin.open_profile"), sx, btn2Y, cardW, 19,
                b2Hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, btn2Y, cardW, 19, () -> {
            ctx.playClick();
            if (ctx.requireConnected()) {
                ctx.ipc.openLauncherPage("players", "me");
                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }
        }));

        // --- Main Island: Clean 3D Studio Stage ---
        g.text(font, Component.translatable("riftcompanion.wardrobe.stage_title"), ctx.mainX + 12, ctx.islandY + 13, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ctx.islandY + HubContext.HEADER_H, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);

        if (ctx.mc() != null) {
            PlayerSkin skin = RiftUiTextures.createOwnSkinSupplier(ctx.mc()).get();
            boolean isSlim = skin != null && skin.model() == PlayerModelType.SLIM;
            boolean hasCape = skin != null && skin.cape() != null;

            String capeStr = Component.translatable(hasCape ? "riftcompanion.skin.cape_active" : "riftcompanion.skin.cape_none").getString();
            String modelStr = Component.translatable(isSlim ? "riftcompanion.skin.model_slim" : "riftcompanion.skin.model_classic").getString();
            int capeW = font.width(capeStr) + 10;
            int modelW = font.width(modelStr) + 10;
            int pillY = ctx.islandY + (HubContext.HEADER_H - 16) / 2;

            RiftUiTextures.drawTag(g, font, capeStr, ctx.mainX + ctx.mainW - capeW - 10, pillY, 16,
                    hasCape ? RiftUiTextures.withAlpha(accent, 0x22) : RiftUiTextures.BG_CONTROL,
                    RiftUiTextures.BORDER_SUBTLE, hasCape ? accent : RiftUiTextures.TEXT_SECONDARY);
            RiftUiTextures.drawTag(g, font, modelStr, ctx.mainX + ctx.mainW - capeW - modelW - 16, pillY, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
        }

        int stageX = ctx.mainX + 12;
        int stageY = ctx.islandY + HubContext.HEADER_H + 10;
        int stageW = ctx.mainW - 24;
        int stageH = ctx.islandH - HubContext.HEADER_H - 22;

        RiftUiTextures.drawPanel(g, stageX, stageY, stageW, stageH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        int pedW = Math.min(stageW - 60, 120);
        int pedX = stageX + (stageW - pedW) / 2;
        int pedY = stageY + stageH - 29;
        RiftUiTextures.drawRect(g, pedX, pedY, pedW, 4, 0x45000000);
        RiftUiTextures.drawRect(g, pedX + 18, pedY + 1, pedW - 36, 2, RiftUiTextures.withAlpha(accent, 0x4C));

        RiftUiTextures.drawCenteredText(g, font, Component.translatable("riftcompanion.skin.drag_hint"),
                stageX + stageW / 2, stageY + stageH - 15, RiftUiTextures.TEXT_MUTED);
    }
}
