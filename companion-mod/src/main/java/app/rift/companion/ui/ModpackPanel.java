package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Current Modpack & Friends' Shared Packs panel in Rift Launcher's borderless tonal style.
 */
final class ModpackPanel {
    private ModpackPanel() {}

    static void render(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        CompanionState.InstanceInfo inst = ctx.state.getSnapshot().instance();
        int pad = 8;
        int sx = ctx.sidebarX + pad;
        int cardW = ctx.sidebarW - pad * 2;

        // 1. Borderless Instance card
        int heroY = ctx.islandY + 8;
        int heroH = 62;
        RiftUiTextures.drawRoundedRect(g, sx, heroY, cardW, heroH, 2, t.bgCard());

        RiftUiTextures.drawRoundedRect(g, sx + 8, heroY + 10, 23, 23, 1, t.bgRecessed());
        RiftIcons.drawCentered(g, RiftIcons.Icon.MODPACK, sx + 8, heroY + 10, 23, 23, t.textSecondary());

        String instName = inst != null && !inst.name().isBlank()
                ? inst.name()
                : (!ctx.state.getInstanceName().isBlank() ? ctx.state.getInstanceName() : "Minecraft");
        g.text(font, font.plainSubstrByWidth(instName, cardW - 44), sx + 38, heroY + 11, t.textPrimary(), false);

        String verLine = inst != null ? inst.mcVersion() + " · " + HubContext.capitalize(inst.loader()) : "Fabric";
        RiftUiTextures.drawTag(g, font, font.plainSubstrByWidth(verLine, cardW - 50),
                sx + 38, heroY + 24, 14, t.bgRecessed(), 0, t.textSecondary());

        g.text(font,
                inst != null
                        ? Component.translatable("riftcompanion.pack.mods_count", inst.modCount())
                        : Component.translatable("riftcompanion.status.standalone"),
                sx + 8, heroY + 46, t.textMuted(), false);

        // 2. Stat tiles
        int statY = heroY + heroH + 6;
        int statW = (cardW - 6) / 2;
        String modsStr = inst != null ? String.valueOf(inst.modCount()) : "—";
        String hrsStr = inst != null ? String.format(Locale.ROOT, "%.1f", Math.round((inst.playtimeSeconds() / 3600.0) * 10.0) / 10.0) : "—";
        ctx.drawStatTile(g, sx, statY, statW, 34, modsStr, Component.translatable("riftcompanion.pack.stat_mods").getString());
        ctx.drawStatTile(g, sx + statW + 6, statY, cardW - statW - 6, 34, hrsStr, Component.translatable("riftcompanion.pack.stat_hours").getString());

        // 3. Borderless Sub-tabs
        int tabY = statY + 42;
        ctx.drawSidebarSubTab(g, sx, tabY, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_mods").getString(),
                inst != null ? String.valueOf(inst.modCount()) : null,
                ctx.modpackSubTab == HubContext.ModpackSubTab.INSTALLED_MODS, mx, my, () -> {
                    ctx.modpackSubTab = HubContext.ModpackSubTab.INSTALLED_MODS;
                    ctx.modListScroll = 0;
                });
        ctx.drawSidebarSubTab(g, sx, tabY + 26, cardW, 24,
                Component.translatable("riftcompanion.pack.tab_shared").getString(),
                String.valueOf(ctx.state.getSnapshot().packs().size()),
                ctx.modpackSubTab == HubContext.ModpackSubTab.SHARED_PACKS, mx, my, () -> {
                    ctx.modpackSubTab = HubContext.ModpackSubTab.SHARED_PACKS;
                    ctx.modListScroll = 0;
                });

        // Bottom CTAs: optional [Share Current Pack] + [Open in Rift] (neutral primary)
        if (inst != null && inst.hasPublishedPack()) {
            int shY = ctx.islandY + ctx.islandH - 46;
            boolean shHov = !overlayOpen && ctx.isInRect(mx, my, sx, shY, cardW, 19);
            RiftUiTextures.drawStyledButton(g, sx, shY, cardW, 19, RiftUiTextures.ButtonStyle.SECONDARY, true, shHov);
            RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.chats.attach_pack"),
                    sx, shY, cardW, 19, shHov ? t.textPrimary() : t.textSecondary());
            ctx.dynamicHitRects.add(new HubContext.HitRect(sx, shY, cardW, 19, () -> {
                ctx.playClick();
                if (ctx.requireConnected()) {
                    ctx.openSharePackPicker(inst.publishedPackId(), inst.publishedPackName());
                }
            }));
        }

        int obY = ctx.islandY + ctx.islandH - 23;
        boolean obHov = !overlayOpen && ctx.isInRect(mx, my, sx, obY, cardW, 19);
        RiftUiTextures.drawButtonBox(g, sx, obY, cardW, 19, true, true, obHov);
        RiftUiTextures.drawTextCentered(g, font, Component.translatable("riftcompanion.pack.open_instance"),
                sx, obY, cardW, 19, t.onAccent());
        ctx.dynamicHitRects.add(new HubContext.HitRect(sx, obY, cardW, 19, () -> {
            ctx.playClick();
            if (ctx.requireConnected()) {
                ctx.ipc.openLauncherPage("instance", ctx.state.getInstanceId());
                ctx.showNotice(Component.translatable("riftcompanion.pack.opening_rift").getString());
            }
        }));

        // Main Island: Borderless search + mods/packs list
        boolean focused = ctx.modFilterBox != null && ctx.modFilterBox.isFocused();
        RiftUiTextures.drawInputBox(g, ctx.modBoxX, ctx.modBoxY, ctx.modBoxW, ctx.modBoxH, focused);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, ctx.modBoxX + 3, ctx.modBoxY, 15, ctx.modBoxH,
                focused ? t.textPrimary() : t.textMuted());

        int listTop = ctx.islandY + HubContext.HEADER_H + 4;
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
                    t.bgRecessed(), 0, t.textSecondary());

            if (mods.isEmpty()) {
                RiftUiTextures.drawCenteredText(g, font,
                        Component.translatable(inst == null ? "riftcompanion.pack.no_instance" : "riftcompanion.pack.no_mods"),
                        ctx.mainX + ctx.mainW / 2, listTop + 36, t.textMuted());
                return;
            }

            int rowStep = 26;
            int contentH = mods.size() * rowStep;
            int maxScroll = Math.max(0, contentH - listH);
            ctx.modListScroll = Math.clamp(ctx.modListScroll, 0, maxScroll);
            int rowW = ctx.mainW - 20 - (maxScroll > 0 ? 7 : 0);

            g.enableScissor(ctx.mainX + 4, listTop, ctx.mainX + ctx.mainW - 4, listBottom);
            for (int i = 0; i < mods.size(); i++) {
                CompanionState.ModEntry mod = mods.get(i);
                int ry = listTop + i * rowStep - ctx.modListScroll;
                if (ry + rowStep < listTop || ry > listBottom) continue;

                int rx = ctx.mainX + 10;
                int rh = 23;
                int cTop = Math.max(ry, listTop);
                int cH = Math.min(ry + rh, listBottom) - cTop;
                boolean hov = !overlayOpen && cH > 0 && ctx.isInRect(mx, my, rx, cTop, rowW, cH);
                if (hov) {
                    RiftUiTextures.drawRoundedRect(g, rx, ry, rowW, rh, 1, t.bgRowHover());
                }
                RiftUiTextures.drawDot(g, rx + 8, ry + 9, 5, mod.enabled() ? t.toneSuccess() : t.toneOffline());

                String ver = mod.version() != null ? mod.version() : "";
                int verPillW = ver.isBlank() ? 0 : Math.min(82, font.width(ver) + 12);
                g.text(font, font.plainSubstrByWidth(mod.name(), Math.max(40, rowW - 30 - verPillW)),
                        rx + 19, RiftUiTextures.centerTextY(ry, rh), mod.enabled() ? t.textPrimary() : t.textMuted(), false);

                if (!ver.isBlank()) {
                    String clipped = font.plainSubstrByWidth(ver, 68);
                    int pw = font.width(clipped) + 10;
                    RiftUiTextures.drawTag(g, font, clipped, rx + rowW - pw - 6, ry + 4, 15,
                            t.bgRecessed(), 0, t.textMuted());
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
                    t.bgRecessed(), 0, t.textSecondary());
            ctx.renderPackListArea(g, packs, ctx.mainX + 10, listTop, ctx.mainW - 20, listBottom, mx, my);
        }
    }
}
