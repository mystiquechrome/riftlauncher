package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Current Modpack & Friends' Shared Packs panel with shareable pack actions and draggable scrollbars.
 */
final class ModpackPanel {
    private ModpackPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        CompanionState.InstanceInfo inst = ctx.state.getSnapshot().instance();
        int pad = 8;
        int sx = ctx.sidebarX + pad;
        int cardW = ctx.sidebarW - pad * 2;

        // 1. Instance card
        int heroY = ctx.islandY + 8;
        int heroH = 62;
        RiftUiTextures.drawPanel(g, sx, heroY, cardW, heroH, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);

        RiftUiTextures.drawPanel(g, sx + 8, heroY + 10, 23, 23, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, sx + 8, heroY + 10, 23, 23, accent);

        String instName = inst != null && !inst.name().isBlank()
                ? inst.name()
                : (!ctx.state.getInstanceName().isBlank() ? ctx.state.getInstanceName() : "Minecraft");
        g.text(font, font.plainSubstrByWidth(instName, cardW - 44), sx + 38, heroY + 11, RiftUiTextures.TEXT_PRIMARY, false);

        String verLine = inst != null ? inst.mcVersion() + " · " + HubContext.capitalize(inst.loader()) : "Fabric";
        RiftUiTextures.drawTag(g, font, font.plainSubstrByWidth(verLine, cardW - 50),
                sx + 38, heroY + 24, 14, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE, accent);

        g.text(font,
                inst != null
                        ? Component.translatable("riftcompanion.pack.mods_count", inst.modCount())
                        : Component.translatable("riftcompanion.status.standalone"),
                sx + 8, heroY + 46, RiftUiTextures.TEXT_MUTED, false);

        // 2. Stat tiles
        int statY = heroY + heroH + 6;
        int statW = (cardW - 6) / 2;
        String modsStr = inst != null ? String.valueOf(inst.modCount()) : "—";
        String hrsStr = inst != null ? String.format(Locale.ROOT, "%.1f", Math.round((inst.playtimeSeconds() / 3600.0) * 10.0) / 10.0) : "—";
        ctx.drawStatTile(g, sx, statY, statW, 34, modsStr, Component.translatable("riftcompanion.pack.stat_mods").getString());
        ctx.drawStatTile(g, sx + statW + 6, statY, cardW - statW - 6, 34, hrsStr, Component.translatable("riftcompanion.pack.stat_hours").getString());

        // 3. Sub-tabs
        int tabY = statY + 42;
        ctx.drawSidebarSubTab(g, sx, tabY, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_mods").getString(),
                inst != null ? String.valueOf(inst.modCount()) : null,
                ctx.modpackSubTab == HubContext.ModpackSubTab.INSTALLED_MODS, mx, my, () -> {
                    ctx.modpackSubTab = HubContext.ModpackSubTab.INSTALLED_MODS;
                    ctx.modListScroll = 0;
                });
        ctx.drawSidebarSubTab(g, sx, tabY + 28, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_shared").getString(),
                String.valueOf(ctx.state.getSnapshot().packs().size()),
                ctx.modpackSubTab == HubContext.ModpackSubTab.SHARED_PACKS, mx, my, () -> {
                    ctx.modpackSubTab = HubContext.ModpackSubTab.SHARED_PACKS;
                    ctx.modListScroll = 0;
                });

        // Bottom CTAs: optional [Share Current Pack] + [Open in Rift]
        if (inst != null && inst.hasPublishedPack()) {
            int shY = ctx.islandY + ctx.islandH - 46;
            boolean shHov = !overlayOpen && ctx.isInRect(mx, my, sx, shY, cardW, 19);
            RiftUiTextures.drawButtonBox(g, sx, shY, cardW, 19, false, true, shHov, accent);
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.chats.attach_pack"),
                    sx, shY, cardW, 19, shHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            ctx.dynamicHitRects.add(new HubContext.HitRect(sx, shY, cardW, 19, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) {
                    ctx.openSharePackPicker(inst.publishedPackId(), inst.publishedPackName());
                }
            }));
        }

        int obY = ctx.islandY + ctx.islandH - 23;
        boolean obHov = !overlayOpen && ctx.isInRect(mx, my, sx, obY, cardW, 19);
        RiftUiTextures.drawButtonBox(g, sx, obY, cardW, 19, true, true, obHov, accent);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.open_instance"), sx, obY, cardW, 19, RiftUiTextures.contrastText(accent));
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, obY, cardW, 19, () -> {
            ctx.playClick();
            if (ctx.requireConnected()) {
                ctx.ipc.openLauncherPage("instance", ctx.state.getInstanceId());
                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }
        }));

        // --- Main Island: Search + Mods/Packs list ---
        RiftUiTextures.drawHorizontalLine(g, ctx.mainX + 10, ctx.islandY + HubContext.HEADER_H, ctx.mainW - 20, RiftUiTextures.BORDER_SUBTLE);
        boolean focused = ctx.modFilterBox != null && ctx.modFilterBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.modBoxX, ctx.modBoxY, ctx.modBoxW, ctx.modBoxH, focused, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, ctx.modBoxX + 3, ctx.modBoxY, 15, ctx.modBoxH, focused ? accent : RiftUiTextures.TEXT_MUTED);

        int listTop = ctx.islandY + HubContext.HEADER_H + 8;
        int listBottom = ctx.islandY + ctx.islandH - 8;
        int listH = Math.max(20, listBottom - listTop);
        String q = ctx.modFilterQuery == null ? "" : ctx.modFilterQuery.trim().toLowerCase(Locale.ROOT);

        if (ctx.modpackSubTab == HubContext.ModpackSubTab.INSTALLED_MODS) {
            List<CompanionState.ModEntry> mods = new ArrayList<>();
            if (inst != null) {
                for (CompanionState.ModEntry m : inst.mods()) {
                    if (!q.isEmpty() && !m.name().toLowerCase(Locale.ROOT).contains(q) && !m.fileName().toLowerCase(Locale.ROOT).contains(q)) {
                        continue;
                    }
                    mods.add(m);
                }
            }
            String countChip = Component.translatable("riftcompanion.pack.mods_count", mods.size()).getString();
            int chipW = font.width(countChip) + 10;
            RiftUiTextures.drawTag(g, font, countChip, ctx.mainX + ctx.mainW - chipW - 10, ctx.islandY + 10, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);

            if (mods.isEmpty()) {
                RiftUiTextures.drawCenteredText(g, font, Component.translatable(inst == null ? "riftcompanion.pack.no_instance" : "riftcompanion.pack.no_mods"),
                        ctx.mainX + ctx.mainW / 2, listTop + 36, RiftUiTextures.TEXT_MUTED);
                return;
            }

            int contentH = mods.size() * HubContext.MOD_ROW_H;
            int maxScroll = Math.max(0, contentH - listH);
            ctx.modListScroll = Math.clamp(ctx.modListScroll, 0, maxScroll);
            int rowW = ctx.mainW - 20 - (maxScroll > 0 ? 7 : 0);

            g.enableScissor(ctx.mainX + 4, listTop, ctx.mainX + ctx.mainW - 4, listBottom);
            for (int i = 0; i < mods.size(); i++) {
                CompanionState.ModEntry mod = mods.get(i);
                int ry = listTop + i * HubContext.MOD_ROW_H - ctx.modListScroll;
                if (ry + HubContext.MOD_ROW_H < listTop || ry > listBottom) continue;

                int rx = ctx.mainX + 10;
                int rh = HubContext.MOD_ROW_H - 4;
                int cTop = Math.max(ry, listTop);
                int cH = Math.min(ry + rh, listBottom) - cTop;
                boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                RiftUiTextures.drawPanel(g, rx, ry, rowW, rh,
                        hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
                RiftUiTextures.drawDot(g, rx + 9, ry + 9, 5, mod.enabled() ? RiftUiTextures.COLOR_IN_GAME : RiftUiTextures.COLOR_OFFLINE);

                String ver = mod.version() != null ? mod.version() : "";
                int verPillW = ver.isBlank() ? 0 : Math.min(82, font.width(ver) + 12);
                g.text(font, font.plainSubstrByWidth(mod.name(), Math.max(40, rowW - 32 - verPillW)),
                        rx + 21, ry + 8, mod.enabled() ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);

                if (!ver.isBlank()) {
                    String clipped = font.plainSubstrByWidth(ver, 68);
                    int pw = font.width(clipped) + 10;
                    RiftUiTextures.drawTag(g, font, clipped, rx + rowW - pw - 6, ry + 4, 16,
                            RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
                }
            }
            g.disableScissor();
            ctx.drawDraggableScrollbar(g, "mods_list", ctx.mainX + ctx.mainW - 6, listTop, listH,
                    ctx.modListScroll, maxScroll, contentH, mx, my, val -> ctx.modListScroll = val);
        } else {
            List<CompanionState.PackInfo> packs = new ArrayList<>();
            for (CompanionState.PackInfo p : ctx.state.getSnapshot().packs()) {
                if (!q.isEmpty() && !p.name().toLowerCase(Locale.ROOT).contains(q) && !p.ownerName().toLowerCase(Locale.ROOT).contains(q)) {
                    continue;
                }
                packs.add(p);
            }
            String countChip = String.valueOf(packs.size());
            int chipW = Math.max(20, font.width(countChip) + 10);
            RiftUiTextures.drawTag(g, font, countChip, ctx.mainX + ctx.mainW - chipW - 10, ctx.islandY + 10, 16,
                    RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE, RiftUiTextures.TEXT_SECONDARY);
            ctx.renderPackListArea(g, packs, ctx.mainX + 10, listTop, ctx.mainW - 20, listBottom, mx, my);
        }
    }
}
