package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.BbModel;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaBone;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.avatar.mc.RiftGuiPipBridge;
import app.rift.companion.avatar.mc.WardrobeGalleryRenderState;
import app.rift.companion.avatar.mc.WardrobeStageRenderState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.entity.player.PlayerSkin;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Redesigned Rift Companion Wardrobe (Variant 3 · 2 Islands right of the 36px Rail):
 * <ul>
 *   <li><b>Left Catalog Island (324px):</b> visual 3×N live-3D card grid for Models, Cosmetics (with
 *       body-slot filters), and Saved Looks — plus an integrated Creator Studio ({@code </>}) mode for
 *       inspecting {@code .bbmodel} files, parse errors, complexity, vanilla parts, animations, and bones.</li>
 *   <li><b>Right Stage Island (236px):</b> clean interactive 3D character preview with hover-to-try-on
 *       and pose/layers popovers.</li>
 * </ul>
 */
final class WardrobePanel {
    private static final String VANILLA_PREVIEW_SENTINEL = "__vanilla__";

    private static final HubContext.WardrobeTab[] CATALOG_TABS = HubContext.WardrobeTab.values();
    private static final int TOOLBAR_INSET = 6;
    private static final int TAB_PADDING = 10;
    private static final int TAB_GAP = 3;
    private static final int SEARCH_GAP = 6;
    private static final int MIN_SEARCH_W = 46;

    private static final int GRID_COLS = 3;
    private static final int CARD_GAP = 5;
    private static final int CARD_H = 82;
    private static final int CARD_THUMB_H = 58;
    private static final int CARD_FOOTER_H = CARD_H - CARD_THUMB_H;
    private static final int STUDIO_COMPLEXITY_BUDGET = 1024;

    private static final VanillaPartMask HEAD_ONLY_MASK = new VanillaPartMask(
            VanillaPartMask.ALL_BODY_BITS & ~(VanillaPartMask.Part.HEAD.bit | VanillaPartMask.Part.HAT.bit)
    );

    private record SlotDef(String id, String labelKey, float focusYaw) {}

    private static final SlotDef[] SLOT_DEFS = {
            new SlotDef("head", "riftcompanion.wardrobe.slot_hat",   20.0F),
            new SlotDef("ears", "riftcompanion.wardrobe.slot_ears",  32.0F),
            new SlotDef("face", "riftcompanion.wardrobe.slot_face",   8.0F),
            new SlotDef("back", "riftcompanion.wardrobe.slot_back", 156.0F),
            new SlotDef("tail", "riftcompanion.wardrobe.slot_tail", 150.0F),
            new SlotDef("arm",  "riftcompanion.wardrobe.slot_arm",  -34.0F)
    };

    private record CardOverlay(
            int x, int y, int w, int h,
            String title,
            String subtitle,
            String topRightTag,
            boolean equipped,
            boolean hovered,
            boolean isAddLookCard,
            String deletableLookId
    ) {}

    // Per-frame transient bridge between Phase 1 (base), Phase 2 (PIP), and Phase 3 (foreground overlays)
    private static final List<WardrobeGalleryRenderState.Entry> FRAME_GALLERY_ENTRIES = new ArrayList<>();
    private static final List<CardOverlay> FRAME_CARD_OVERLAYS = new ArrayList<>();
    private static int frameGridX, frameGridY, frameGridW, frameGridH;
    private static int frameGridMaxScroll, frameGridContentH;

    private WardrobePanel() {}

    // ==================== PHASE 1: BASE LAYER (BEFORE PIP) ====================

    static void renderBaseLayer(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        updateCameraAnimation(ctx);

        // Clear per-frame gallery & hover preview state
        FRAME_GALLERY_ENTRIES.clear();
        FRAME_CARD_OVERLAYS.clear();
        ctx.wardrobeHoveredModelId = null;
        ctx.wardrobeHoveredCosmeticId = null;
        ctx.wardrobeHoveredLookId = null;

        renderLeftIslandBase(ctx, g, mx, my);
        renderRightIslandBase(ctx, g, mx, my);
    }

    private static void updateCameraAnimation(HubContext ctx) {
        long now = System.currentTimeMillis();
        float dt = Math.clamp((now - ctx.wardrobeLastFrameMs) / 1000.0F, 0.0F, 0.1F);
        ctx.wardrobeLastFrameMs = now;

        if (ctx.wardrobeAutoSpin && ctx.wardrobeStudioOpen && !ctx.wardrobeStageInteracting) {
            ctx.wardrobeTargetYaw += dt * 32.0F;
        }

        // Frame-rate-independent exponential damping (matches launcher SkinViewer3D feel at any FPS)
        float orbitAlpha = 1.0F - (float) Math.exp(-dt * 11.5);
        float panAlpha = 1.0F - (float) Math.exp(-dt * 18.0);

        ctx.wardrobeYaw += (ctx.wardrobeTargetYaw - ctx.wardrobeYaw) * orbitAlpha;
        ctx.wardrobePitch += (ctx.wardrobeTargetPitch - ctx.wardrobePitch) * orbitAlpha;
        ctx.wardrobeZoom += (ctx.wardrobeTargetZoom - ctx.wardrobeZoom) * orbitAlpha;
        ctx.wardrobePanX += (ctx.wardrobeTargetPanX - ctx.wardrobePanX) * panAlpha;
        ctx.wardrobePanY += (ctx.wardrobeTargetPanY - ctx.wardrobePanY) * panAlpha;
    }

    static void focusWardrobeYaw(HubContext ctx, float targetYaw) {
        float diff = normalizeAngle(targetYaw - ctx.wardrobeYaw);
        ctx.wardrobeTargetYaw = ctx.wardrobeYaw + diff;
    }

    static void resetWardrobeCamera(HubContext ctx) {
        focusWardrobeYaw(ctx, HubContext.DEFAULT_WARDROBE_YAW);
        ctx.wardrobeTargetPitch = HubContext.DEFAULT_WARDROBE_PITCH;
        ctx.wardrobeTargetZoom = HubContext.DEFAULT_WARDROBE_ZOOM;
        ctx.wardrobeTargetPanX = 0.0F;
        ctx.wardrobeTargetPanY = 0.0F;
        ctx.wardrobeAutoSpin = false;
    }

    static void panWardrobeBy(HubContext ctx, float dxFrac, float dyFrac) {
        ctx.wardrobeTargetPanX = Math.clamp(ctx.wardrobeTargetPanX + dxFrac, -0.36F, 0.36F);
        ctx.wardrobeTargetPanY = Math.clamp(ctx.wardrobeTargetPanY + dyFrac, -0.32F, 0.32F);
    }

    static void zoomWardrobeBy(HubContext ctx, float factor) {
        ctx.wardrobeTargetZoom = Math.clamp(ctx.wardrobeTargetZoom * factor, 0.65F, 2.0F);
    }

    private static float normalizeAngle(float deg) {
        float a = deg % 360.0F;
        if (a > 180.0F) a -= 360.0F;
        if (a < -180.0F) a += 360.0F;
        return a;
    }

    // ---- Left Island (324px): Header + Visual 3xN Catalog OR Creator Studio ----

    private static void renderLeftIslandBase(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();

        int ix = ctx.wardrobeCatalogX;
        int iy = ctx.islandY;
        int iw = ctx.wardrobeCatalogW;
        int ih = ctx.islandH;
        int pad = 7;

        int buttonSize = 18;
        int buttonPadY = 2;
        int buttonY = iy + 1 + buttonPadY;
        int refreshX = ix + iw - TOOLBAR_INSET - buttonSize;
        int studioX = refreshX - TAB_GAP - buttonSize;
        int separatorY = buttonY + buttonSize + buttonPadY;
        int contentTop = separatorY + 1;
        renderCatalogActions(ctx, g, storage, studioX, refreshX, buttonY, buttonSize, mx, my);
        RiftUiTextures.drawHorizontalLine(g, ix + 1, separatorY, iw - 2, RiftUiTextures.BORDER_SUBTLE);

        if (ctx.wardrobeStudioOpen) {
            if (ctx.wardrobeSearchBox != null) ctx.wardrobeSearchBox.visible = false;
            RiftUiTextures.drawTextCenteredY(g, font, Component.translatable("riftcompanion.wardrobe.studio_title"),
                    ix + TOOLBAR_INSET, buttonY, buttonSize, accent);
            renderCreatorStudio(ctx, g, ix, contentTop, iw, ih - (contentTop - iy), mx, my);
            return;
        }

        renderCatalogToolbar(ctx, g, storage, ix + TOOLBAR_INSET, buttonY, studioX - SEARCH_GAP, buttonSize, mx, my);

        if (ctx.wardrobeTab == HubContext.WardrobeTab.COSMETICS) {
            int stripH = 20;
            int sx = ix + pad;
            int sy = contentTop + 2;
            sx = drawSlotFilterPill(ctx, g, sx, sy, 16, "all",
                    Component.translatable("riftcompanion.wardrobe.slot_all").getString(), 26.0F, false, mx, my);
            for (SlotDef slot : SLOT_DEFS) {
                boolean hasEquipped = storage != null && hasCosmeticInSlotGroup(storage, slot.id());
                sx = drawSlotFilterPill(ctx, g, sx + 2, sy, 16, slot.id(),
                        Component.translatable(slot.labelKey()).getString(), slot.focusYaw(), hasEquipped, mx, my);
            }
            RiftUiTextures.drawHorizontalLine(g, ix + 1, contentTop + stripH, iw - 2, RiftUiTextures.BORDER_SUBTLE);
            contentTop += stripH + 1;
        }

        // Visual catalog grid
        frameGridX = ix + pad;
        frameGridY = contentTop + 5;
        frameGridW = iw - pad * 2;
        frameGridH = Math.max(40, (iy + ih - 6) - frameGridY);

        renderCatalogGridBase(ctx, g, storage, mx, my);
    }

    private static void renderCatalogActions(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage,
            int studioX, int refreshX, int y, int size, int mx, int my
    ) {
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        boolean studioOpen = ctx.wardrobeStudioOpen;
        boolean studioHovered = !overlayOpen && ctx.isInRect(mx, my, studioX, y, size, size);
        if (studioOpen) {
            RiftUiTextures.drawPanel(g, studioX, y, size, size,
                    RiftUiTextures.BG_SELECTED, RiftUiTextures.withAlpha(accent, 0xAA));
        } else {
            RiftUiTextures.drawButtonBox(g, studioX, y, size, size, false, true, studioHovered, accent);
        }
        RiftUiTextures.drawTextCentered(g, ctx.font(), "</>", studioX, y, size, size,
                studioOpen ? accent : (studioHovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED));
        if (studioHovered) {
            ctx.pendingTooltip = Component.translatable(studioOpen
                    ? "riftcompanion.wardrobe.back_to_catalog" : "riftcompanion.wardrobe.studio_btn");
        }
        ctx.dynamicHitRects.add(new HubContext.HitRect(studioX, y, size, size, () -> {
            ctx.playClick();
            ctx.wardrobeStudioOpen = !ctx.wardrobeStudioOpen;
            if (ctx.wardrobeSearchBox != null && ctx.wardrobeStudioOpen) {
                if (ctx.wardrobeSearchBox.isFocused()) ctx.screen.setFocused(null);
                ctx.wardrobeSearchBox.visible = false;
            }
        }));

        boolean refreshHovered = !overlayOpen && ctx.isInRect(mx, my, refreshX, y, size, size);
        RiftUiTextures.drawButtonBox(g, refreshX, y, size, size, false, storage != null, refreshHovered, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.REFRESH, refreshX, y, size, size,
                refreshHovered && storage != null ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
        if (refreshHovered) ctx.pendingTooltip = Component.translatable("riftcompanion.wardrobe.reload_tooltip");
        if (storage != null) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(refreshX, y, size, size, () -> {
                ctx.playClick();
                storage.reloadNow();
                ctx.showNotice(Component.translatable("riftcompanion.wardrobe.reloaded").getString());
            }));
        }
    }

    private static void renderCatalogToolbar(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage,
            int x, int y, int right, int h, int mx, int my
    ) {
        Font font = ctx.font();
        int maxTabsW = right - x - SEARCH_GAP - MIN_SEARCH_W;
        int[] counts = {
                (storage != null ? storage.getModels().size() : 0) + 1,
                storage != null ? storage.getEquippedCosmeticsCount() : 0,
                storage != null ? storage.getSavedLooks().size() : 0
        };
        String[] labels = new String[CATALOG_TABS.length];
        int tabsW = (labels.length - 1) * TAB_GAP;
        int countW = 0;
        for (HubContext.WardrobeTab tab : CATALOG_TABS) {
            int i = tab.ordinal();
            labels[i] = tab.label().getString();
            tabsW += font.width(labels[i]) + TAB_PADDING;
            if (counts[i] > 0) countW += font.width(" (" + counts[i] + ")");
        }

        boolean compact = tabsW > maxTabsW;
        if (!compact && ctx.wardrobeCategoryPopoverOpen) ctx.closePopovers();
        int tabEnd = x;
        if (compact) {
            int pickerW = Math.min(maxTabsW, font.width(ctx.wardrobeTab.label()) + 19);
            drawCategoryPicker(ctx, g, x, y, pickerW, h, mx, my);
            tabEnd += pickerW;
        } else {
            boolean showCounts = tabsW + countW <= maxTabsW;
            for (HubContext.WardrobeTab tab : CATALOG_TABS) {
                int i = tab.ordinal();
                String label = labels[i];
                if (showCounts && counts[i] > 0) label += " (" + counts[i] + ")";
                tabEnd = drawCategoryTab(ctx, g, tabEnd, y, h, label, tab, mx, my) + TAB_GAP;
            }
            tabEnd -= TAB_GAP;
        }

        if (ctx.wardrobeSearchBox == null) return;
        int searchX = tabEnd + SEARCH_GAP;
        int searchW = right - searchX;
        ctx.wardrobeSearchBoxX = searchX;
        ctx.wardrobeSearchBoxY = y;
        ctx.wardrobeSearchBoxW = searchW;
        ctx.wardrobeSearchBoxH = h;
        boolean focused = ctx.wardrobeSearchBox.isFocused();
        int accent = ctx.state.getAccentArgb();
        RiftUiTextures.drawInputBox(g, searchX, y, searchW, h, focused, accent);
        RiftIcons.drawCentered(g, RiftIcons.Icon.SEARCH, searchX + 2, y, 13, h,
                focused ? accent : RiftUiTextures.TEXT_SUBTLE);
        ctx.wardrobeSearchBox.setX(searchX + 16);
        ctx.wardrobeSearchBox.setY(RiftUiTextures.centerTextY(y, h));
        ctx.wardrobeSearchBox.setWidth(searchW - 20);
        ctx.wardrobeSearchBox.visible = true;
    }

    private static void drawCategoryPicker(
            HubContext ctx, GuiGraphicsExtractor g, int x, int y, int w, int h, int mx, int my
    ) {
        int accent = ctx.state.getAccentArgb();
        boolean open = ctx.wardrobeCategoryPopoverOpen;
        boolean hovered = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);
        RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_SELECTED,
                RiftUiTextures.withAlpha(accent, open || hovered ? 0xAA : 0x77));
        String label = ctx.font().plainSubstrByWidth(ctx.wardrobeTab.label().getString(), w - 19);
        RiftUiTextures.drawTextCenteredY(g, ctx.font(), label, x + 5, y, h, accent);
        RiftIcons.drawCentered(g, open ? RiftIcons.Icon.CHEVRON_UP : RiftIcons.Icon.CHEVRON_DOWN,
                x + w - 15, y, 14, h, accent);
        if (hovered) ctx.pendingTooltip = ctx.wardrobeTab.label();
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
            ctx.playClick();
            ctx.screen.setFocused(null);
            ctx.closePopovers();
            ctx.wardrobeCategoryPopoverOpen = true;
        }));
    }

    static void renderCategoryPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        int rowH = 18;
        int pad = 3;
        ctx.popoverX = ctx.wardrobeCatalogX + TOOLBAR_INSET;
        ctx.popoverY = ctx.wardrobeSearchBoxY + ctx.wardrobeSearchBoxH + 4;
        ctx.popoverW = 0;
        for (HubContext.WardrobeTab tab : CATALOG_TABS) {
            ctx.popoverW = Math.max(ctx.popoverW, font.width(tab.label()) + 18);
        }
        ctx.popoverW = Math.min(ctx.popoverW, ctx.wardrobeCatalogW - 2 * TOOLBAR_INSET);
        ctx.popoverH = CATALOG_TABS.length * rowH + pad * 2;
        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int x = ctx.popoverX + pad;
        int y = ctx.popoverY + pad;
        int w = ctx.popoverW - pad * 2;
        for (HubContext.WardrobeTab tab : CATALOG_TABS) {
            boolean selected = ctx.wardrobeTab == tab;
            if (selected || ctx.isInRect(mx, my, x, y, w, rowH)) {
                RiftUiTextures.drawRect(g, x, y, w, rowH, RiftUiTextures.BG_SELECTED);
            }
            String label = font.plainSubstrByWidth(tab.label().getString(), w - 10);
            RiftUiTextures.drawTextCenteredY(g, font, label, x + 5, y, rowH,
                    selected ? accent : RiftUiTextures.TEXT_PRIMARY);
            ctx.popoverHitRects.add(new HubContext.HitRect(x, y, w, rowH, () -> {
                selectCategory(ctx, tab);
                ctx.closePopovers();
            }));
            y += rowH;
        }
    }

    private static void selectCategory(HubContext ctx, HubContext.WardrobeTab tab) {
        ctx.playClick();
        ctx.wardrobeTab = tab;
        ctx.wardrobeScroll = 0;
    }

    private static int drawCategoryTab(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int h, String label,
            HubContext.WardrobeTab tab, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        int w = font.width(label) + TAB_PADDING;
        boolean active = ctx.wardrobeTab == tab;
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);

        if (active) {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_SELECTED, RiftUiTextures.withAlpha(accent, 0x99));
        } else if (hov) {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        }
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? accent : (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED));
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> selectCategory(ctx, tab)));
        return x + w;
    }

    private static int drawSlotFilterPill(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int h,
            String slotId, String label, float focusYaw,
            boolean hasEquippedInSlot, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        int dotReserve = hasEquippedInSlot ? 6 : 0;
        int w = font.width(label) + 8 + dotReserve;
        if (x + w > ctx.wardrobeCatalogX + ctx.wardrobeCatalogW - 6) return x;

        boolean active = slotId.equals(ctx.wardrobeSlotFilter);
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);

        if (active) {
            RiftUiTextures.drawPanel(g, x, y, w, h,
                    RiftUiTextures.withAlpha(accent, 0x24),
                    RiftUiTextures.withAlpha(accent, 0xAA));
        } else if (hov) {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        } else {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        }

        int tx = x + 4;
        if (hasEquippedInSlot) {
            RiftUiTextures.drawDot(g, x + 4, y + (h - 3) / 2, 3, accent);
            tx += 6;
        }
        g.text(font, label, tx, RiftUiTextures.centerTextY(y, h),
                active ? accent : (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED), false);

        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
            ctx.playClick();
            ctx.wardrobeSlotFilter = slotId;
            ctx.wardrobeScroll = 0;
            focusWardrobeYaw(ctx, focusYaw);
        }));
        return x + w;
    }

    // ---- 3xN Catalog Grid (Phase 1 Base Cards + Gallery PIP Entry Collection) ----

    private static void renderCatalogGridBase(
            HubContext ctx, GuiGraphicsExtractor g,
            WardrobeStorage storage, int mx, int my
    ) {
        boolean overlayOpen = ctx.hasOpenOverlay();
        String query = ctx.wardrobeSearchQuery != null ? ctx.wardrobeSearchQuery.trim().toLowerCase(Locale.ROOT) : "";

        // Build filtered item list depending on active tab
        record GridItem(
                String keyId,
                String title,
                String subtitle,
                String topRightTag,
                boolean equipped,
                boolean isAddLook,
                String deletableLookId,
                Component tooltip,
                WardrobeAsset thumbAvatar,
                List<WardrobeAsset> thumbCosmetics,
                VanillaPartMask thumbMask,
                float thumbYaw,
                float thumbScaleMul,
                float thumbExtraY,
                Runnable onHover,
                Runnable onClick
        ) {}

        List<GridItem> items = new ArrayList<>();

        if (ctx.wardrobeTab == HubContext.WardrobeTab.MODELS) {
            String activeAvatarId = storage != null ? storage.getActiveAvatarId() : null;
            String vanillaName = Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();
            PlayerSkin skin = ctx.mc() != null ? RiftUiTextures.createOwnSkinSupplier(ctx.mc()).get() : null;
            String skinType = (skin != null && skin.model() == PlayerModelType.SLIM) ? "Alex" : "Steve";

            if (query.isEmpty() || vanillaName.toLowerCase(Locale.ROOT).contains(query) || skinType.toLowerCase(Locale.ROOT).contains(query)) {
                items.add(new GridItem(
                        "model:vanilla",
                        vanillaName,
                        skinType,
                        "mc",
                        activeAvatarId == null,
                        false, null,
                        Component.literal(vanillaName + " (" + skinType + ")"),
                        null, List.of(), VanillaPartMask.NONE,
                        24.0F, 0.78F, 0.0F,
                        () -> ctx.wardrobeHoveredModelId = VANILLA_PREVIEW_SENTINEL,
                        () -> { if (storage != null) storage.setActiveAvatar(null); }
                ));
            }
            if (storage != null) {
                for (WardrobeAsset model : storage.getModels()) {
                    if (!matchesSearch(model, query)) continue;
                    String sub = model.builtIn()
                            ? Component.translatable("riftcompanion.wardrobe.preset_sub").getString()
                            : (model.model().stats().animationCount() > 0
                                    ? model.model().stats().animationCount() + " anim"
                                    : "Blockbench");
                    items.add(new GridItem(
                            "model:" + model.id(),
                            model.displayName(),
                            sub,
                            model.builtIn() ? "rift" : ".bb",
                            model.id().equals(activeAvatarId),
                            false, null,
                            buildAssetTooltip(model),
                            model, List.of(), model.defaultVanillaMask(),
                            26.0F, 0.76F, 0.0F,
                            () -> ctx.wardrobeHoveredModelId = model.id(),
                            () -> storage.setActiveAvatar(model.id())
                    ));
                }
            }
        } else if (ctx.wardrobeTab == HubContext.WardrobeTab.COSMETICS) {
            if (storage != null) {
                for (WardrobeAsset cos : storage.getCosmetics()) {
                    if (!matchesSlotGroup(cos.slot(), ctx.wardrobeSlotFilter)) continue;
                    if (!matchesSearch(cos, query)) continue;
                    String slotShort = formatSlotShort(cos.slot());
                    CosmeticFraming framing = framingForSlot(cos.slot());
                    items.add(new GridItem(
                            "cos:" + cos.id(),
                            cos.displayName(),
                            slotShort != null ? slotShort : "cosmetic",
                            cos.builtIn() ? "rift" : ".bb",
                            storage.isCosmeticEquipped(cos.id()),
                            false, null,
                            buildAssetTooltip(cos),
                            null, List.of(cos), framing.mask(),
                            framing.yaw(), framing.scaleMul(), framing.extraY(),
                            () -> ctx.wardrobeHoveredCosmeticId = cos.id(),
                            () -> storage.toggleCosmetic(cos.id())
                    ));
                }
            }
        } else { // LOOKS
            // Card 0: "+ Save current look"
            items.add(new GridItem(
                    "look:save_new",
                    Component.translatable("riftcompanion.wardrobe.save_look").getString(),
                    Component.translatable("riftcompanion.wardrobe.save_look_sub").getString(),
                    null, false, true, null,
                    Component.translatable("riftcompanion.wardrobe.save_look_tooltip"),
                    null, List.of(), VanillaPartMask.NONE,
                    26.0F, 0.78F, 0.0F,
                    null,
                    () -> {
                        if (storage != null) {
                            WardrobeStorage.SavedLook saved = storage.saveCurrentLook(null);
                            ctx.showNotice(Component.translatable("riftcompanion.wardrobe.look_saved", saved.name()).getString());
                        }
                    }
            ));
            if (storage != null) {
                for (WardrobeStorage.SavedLook look : storage.getSavedLooks()) {
                    if (!query.isEmpty() && !look.name().toLowerCase(Locale.ROOT).contains(query)) continue;
                    WardrobeAsset av = storage.findById(look.avatarId());
                    List<WardrobeAsset> lCos = new ArrayList<>();
                    for (String cid : look.cosmeticIds()) {
                        WardrobeAsset c = storage.findById(cid);
                        if (c != null) lCos.add(c);
                    }
                    VanillaPartMask mask = look.vanillaMaskOverrideBits() != null
                            ? new VanillaPartMask(look.vanillaMaskOverrideBits())
                            : storage.computeEffectiveMask(av, lCos, false);
                    String avName = av != null ? av.displayName() : Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();
                    items.add(new GridItem(
                            "look:" + look.id(),
                            look.name(),
                            avName,
                            "+" + lCos.size(),
                            storage.isLookActive(look),
                            false, look.id(),
                            Component.literal(look.name() + " · " + avName + (lCos.isEmpty() ? "" : " (+" + lCos.size() + ")")),
                            av, lCos, mask,
                            26.0F, 0.76F, 0.0F,
                            () -> ctx.wardrobeHoveredLookId = look.id(),
                            () -> storage.applyLook(look.id())
                    ));
                }
            }
        }

        int totalRows = (items.size() + GRID_COLS - 1) / GRID_COLS;
        frameGridContentH = Math.max(CARD_H, totalRows * (CARD_H + CARD_GAP) - CARD_GAP + 4);
        frameGridMaxScroll = Math.max(0, frameGridContentH - frameGridH);
        ctx.wardrobeScroll = Math.clamp(ctx.wardrobeScroll, 0, frameGridMaxScroll);

        int usableW = frameGridW - (frameGridMaxScroll > 0 ? 7 : 0);
        int cardW = Math.max(48, (usableW - CARD_GAP * (GRID_COLS - 1)) / GRID_COLS);

        g.enableScissor(frameGridX, frameGridY, frameGridX + frameGridW, frameGridY + frameGridH);

        if (items.isEmpty()) {
            RiftUiTextures.drawCenteredText(g, ctx.font(),
                    Component.translatable("riftcompanion.wardrobe.empty_catalog"),
                    frameGridX + usableW / 2, frameGridY + 26, RiftUiTextures.TEXT_SUBTLE);
        }

        int gridRawX0 = Math.round(frameGridX * ctx.uiScaleFactor);
        int gridRawY0 = Math.round(frameGridY * ctx.uiScaleFactor);

        for (int i = 0; i < items.size(); i++) {
            GridItem item = items.get(i);
            int col = i % GRID_COLS;
            int row = i / GRID_COLS;
            int cx = frameGridX + col * (cardW + CARD_GAP);
            int cy = frameGridY + row * (CARD_H + CARD_GAP) - ctx.wardrobeScroll;

            if (cy + CARD_H < frameGridY || cy > frameGridY + frameGridH) continue;

            boolean inClip = my >= frameGridY && my < frameGridY + frameGridH;
            boolean hov = !overlayOpen && inClip && ctx.isInRect(mx, my, cx, cy, cardW, CARD_H);

            if (hov) {
                if (item.onHover() != null) item.onHover().run();
                if (item.tooltip() != null) ctx.pendingTooltip = item.tooltip();
            }

            // Phase 1 card backdrop + recessed 3D thumbnail area
            int cardBg = item.equipped() ? RiftUiTextures.BG_SELECTED
                    : (hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
            RiftUiTextures.drawRect(g, cx, cy, cardW, CARD_H, cardBg);

            if (!item.isAddLook()) {
                // Dark recessed 3D thumbnail box
                RiftUiTextures.drawRect(g, cx + 1, cy + 1, cardW - 2, CARD_THUMB_H - 1, RiftUiTextures.BG_RECESSED);
                // Quiet pedestal shadow bar at thumbnail floor
                int pedW = Math.max(20, cardW / 2);
                RiftUiTextures.drawRect(g, cx + (cardW - pedW) / 2, cy + CARD_THUMB_H - 7, pedW, 2, 0x45000000);

                // Register 3D thumbnail entry for Phase 2 Gallery PIP
                float relCenterX = (cx + cardW * 0.5F) * ctx.uiScaleFactor - gridRawX0;
                float relBottomY = (cy + CARD_THUMB_H - 4.0F) * ctx.uiScaleFactor - gridRawY0;
                float thumbRawH = Math.max(16.0F, (CARD_THUMB_H - 6.0F) * ctx.uiScaleFactor);
                float itemScale = item.thumbScaleMul() * thumbRawH / 2.125F;

                FRAME_GALLERY_ENTRIES.add(new WardrobeGalleryRenderState.Entry(
                        item.keyId(),
                        relCenterX,
                        relBottomY,
                        itemScale,
                        item.thumbYaw(),
                        -6.0F,
                        -1.0625F,
                        item.thumbExtraY(),
                        item.thumbAvatar(),
                        item.thumbCosmetics(),
                        item.thumbMask()
                ));
            } else {
                // "+ Save Look" card icon in center
                RiftUiTextures.drawRect(g, cx + 1, cy + 1, cardW - 2, CARD_THUMB_H - 1, RiftUiTextures.BG_RECESSED);
                RiftIcons.drawCentered(g, RiftIcons.Icon.PLUS, cx, cy + 4, cardW, CARD_THUMB_H - 8,
                        hov ? ctx.state.getAccentArgb() : RiftUiTextures.TEXT_MUTED);
            }

            FRAME_CARD_OVERLAYS.add(new CardOverlay(
                    cx, cy, cardW, CARD_H,
                    item.title(), item.subtitle(), item.topRightTag(),
                    item.equipped(), hov, item.isAddLook(), item.deletableLookId()
            ));

            // Click hit-rect clipped to grid viewport
            int hitTop = Math.max(cy, frameGridY);
            int hitBot = Math.min(cy + CARD_H, frameGridY + frameGridH);
            if (hitBot > hitTop) {
                // Delete button on top-right of Saved Look card when hovered
                if (item.deletableLookId() != null && hov) {
                    int delSize = 13;
                    int delX = cx + cardW - delSize - 3;
                    int delY = cy + 3;
                    if (delY >= frameGridY && delY + delSize <= frameGridY + frameGridH) {
                        String lookIdToDelete = item.deletableLookId();
                        ctx.dynamicHitRects.add(new HubContext.HitRect(cx, hitTop, cardW, hitBot - hitTop, () -> {
                            ctx.playClick();
                            item.onClick().run();
                        }));
                        ctx.dynamicHitRects.add(new HubContext.HitRect(delX, delY, delSize, delSize, () -> {
                            ctx.playClick();
                            if (storage != null) storage.deleteLook(lookIdToDelete);
                        }));
                        continue;
                    }
                }
                ctx.dynamicHitRects.add(new HubContext.HitRect(cx, hitTop, cardW, hitBot - hitTop, () -> {
                    ctx.playClick();
                    item.onClick().run();
                }));
            }
        }

        g.disableScissor();
    }

    // ---- Integrated Creator Studio (replaces Catalog inside the 324px left island) ----

    private static void renderCreatorStudio(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int w, int h, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        int pad = 7;

        // Sub-tabs bar (21px): Files | Inspector | Animations | Bones
        int tabBarH = 21;
        int tx = x + pad;
        int ty = y + 2;
        tx = drawStudioTab(ctx, g, tx, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_files").getString(), HubContext.WardrobeStudioTab.FILES, mx, my);
        tx = drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_inspector").getString(), HubContext.WardrobeStudioTab.INSPECTOR, mx, my);
        tx = drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_anims").getString(), HubContext.WardrobeStudioTab.ANIMATIONS, mx, my);
        drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_bones").getString(), HubContext.WardrobeStudioTab.BONES, mx, my);
        RiftUiTextures.drawHorizontalLine(g, x + 1, y + tabBarH, w - 2, RiftUiTextures.BORDER_SUBTLE);

        int bodyX = x + pad;
        int bodyY = y + tabBarH + 5;
        int bodyW = w - pad * 2;
        int bodyH = Math.max(40, (y + h - 6) - bodyY);

        WardrobeAsset inspected = resolveInspectedAsset(ctx, storage);

        int contentH = estimateStudioContentHeight(ctx, storage, inspected);
        int maxScroll = Math.max(0, contentH - bodyH);
        ctx.wardrobeStudioScroll = Math.clamp(ctx.wardrobeStudioScroll, 0, maxScroll);
        int colW = bodyW - (maxScroll > 0 ? 7 : 0);

        g.enableScissor(bodyX, bodyY, bodyX + bodyW, bodyY + bodyH);
        int cy = bodyY - ctx.wardrobeStudioScroll;

        switch (ctx.wardrobeStudioTab) {
            case FILES -> renderStudioFilesTab(ctx, g, storage, bodyX, cy, colW, bodyY, bodyY + bodyH, mx, my);
            case INSPECTOR -> renderStudioInspectorTab(ctx, g, storage, inspected, bodyX, cy, colW, bodyY, bodyY + bodyH, mx, my);
            case ANIMATIONS -> renderStudioAnimsTab(ctx, g, storage, bodyX, cy, colW, bodyY, bodyY + bodyH, mx, my);
            case BONES -> renderStudioBonesTab(ctx, g, inspected, bodyX, cy, colW, bodyY, bodyY + bodyH);
        }

        g.disableScissor();
        ctx.drawDraggableScrollbar(g, "wardrobe_studio",
                x + w - pad - 3, bodyY, bodyH,
                ctx.wardrobeStudioScroll, maxScroll, contentH, mx, my,
                val -> ctx.wardrobeStudioScroll = val);
    }

    private static int drawStudioTab(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int h, String label,
            HubContext.WardrobeStudioTab tab, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        int w = font.width(label) + 10;
        boolean active = ctx.wardrobeStudioTab == tab;
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);
        if (active) {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_SELECTED, RiftUiTextures.withAlpha(accent, 0x99));
        } else if (hov) {
            RiftUiTextures.drawPanel(g, x, y, w, h, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
        }
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? accent : (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED));
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
            ctx.playClick();
            ctx.wardrobeStudioTab = tab;
            ctx.wardrobeStudioScroll = 0;
        }));
        return x + w;
    }

    private static WardrobeAsset resolveInspectedAsset(HubContext ctx, WardrobeStorage storage) {
        if (storage == null) return null;
        if (ctx.wardrobeSelectedStudioAssetId != null) {
            WardrobeAsset a = storage.findById(ctx.wardrobeSelectedStudioAssetId);
            if (a != null) return a;
        }
        WardrobeAsset active = storage.getActiveAvatar();
        if (active != null) return active;
        List<WardrobeAsset> cos = storage.getEquippedCosmetics();
        if (!cos.isEmpty()) return cos.get(0);
        List<WardrobeAsset> all = storage.getAllAssets();
        return all.isEmpty() ? null : all.get(0);
    }

    private static int estimateStudioContentHeight(HubContext ctx, WardrobeStorage storage, WardrobeAsset inspected) {
        return switch (ctx.wardrobeStudioTab) {
            case FILES -> {
                int localCount = 0;
                if (storage != null) {
                    for (WardrobeAsset a : storage.getAllAssets()) if (!a.builtIn()) localCount++;
                }
                int errCount = storage != null ? storage.getRecentErrors().size() : 0;
                yield 78 + Math.max(1, localCount) * 20 + errCount * 30 + 52;
            }
            case INSPECTOR -> 236;
            case ANIMATIONS -> {
                int anims = storage != null ? storage.getAvailableAnimations().size() : 0;
                yield 74 + Math.max(1, anims) * 20 + 24;
            }
            case BONES -> {
                int bones = inspected != null ? WardrobeStorage.collectBoundBones(inspected).size() : 0;
                yield 112 + Math.max(1, bones) * 18 + 20;
            }
        };
    }

    private static void renderStudioFilesTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage,
            int x, int y, int w, int clipTop, int clipBot, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        // 1. Stage Debug Toggles Card (Studio Grid + Auto-Spin)
        int dbgH = 42;
        RiftUiTextures.drawPanel(g, x, y, w, dbgH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.wardrobe.studio_stage_tools").getString().toUpperCase(Locale.ROOT),
                x + 6, y + 5, RiftUiTextures.TEXT_SUBTLE, false);
        int bx = x + 6;
        int by = y + 18;
        bx = drawTogglePill(ctx, g, bx, by, 18, Component.translatable("riftcompanion.wardrobe.studio_grid").getString(),
                ctx.wardrobeStudioGrid, clipTop, clipBot, mx, my, () -> ctx.wardrobeStudioGrid = !ctx.wardrobeStudioGrid);
        drawTogglePill(ctx, g, bx + 4, by, 18, Component.translatable("riftcompanion.wardrobe.studio_spin").getString(),
                ctx.wardrobeAutoSpin, clipTop, clipBot, mx, my, () -> {
                    ctx.wardrobeAutoSpin = !ctx.wardrobeAutoSpin;
                });
        y += dbgH + 6;

        // 2. Local rift_wardrobe/ files + hot-reload status
        List<WardrobeAsset> locals = new ArrayList<>();
        if (storage != null) {
            for (WardrobeAsset a : storage.getAllAssets()) {
                if (!a.builtIn()) locals.add(a);
            }
        }
        List<WardrobeStorage.LoadError> errs = storage != null ? storage.getRecentErrors() : List.of();
        int cardH = 22 + Math.max(1, locals.size()) * 20 + errs.size() * 28 + 6;
        RiftUiTextures.drawPanel(g, x, y, w, cardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, "rift_wardrobe/", x + 6, y + 6, RiftUiTextures.TEXT_MUTED, false);
        String hotLbl = "● Hot-reload";
        g.text(font, hotLbl, x + w - font.width(hotLbl) - 6, y + 6, RiftUiTextures.COLOR_IN_GAME, false);

        int ry = y + 20;
        if (locals.isEmpty() && errs.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_local"),
                    x + 6, ry + 4, RiftUiTextures.TEXT_SUBTLE, false);
        } else {
            WardrobeAsset current = resolveInspectedAsset(ctx, storage);
            for (WardrobeAsset a : locals) {
                boolean selected = current != null && current.id().equals(a.id());
                boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x + 5, ry, w - 10, 18);
                RiftUiTextures.drawPanel(g, x + 5, ry, w - 10, 18,
                        selected ? RiftUiTextures.BG_SELECTED : (hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD),
                        selected ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                String fname = a.sourceFile() != null ? a.sourceFile().getFileName().toString() : a.displayName();
                String kindTag = a.kind() == WardrobeAsset.Kind.AVATAR ? "model" : a.slot();
                int tagW = font.width(kindTag);
                g.text(font, font.plainSubstrByWidth(fname, w - tagW - 28), x + 10, RiftUiTextures.centerTextY(ry, 18),
                        selected ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
                g.text(font, kindTag, x + w - tagW - 10, RiftUiTextures.centerTextY(ry, 18), RiftUiTextures.TEXT_SUBTLE, false);

                int hTop = Math.max(ry, clipTop);
                int hBot = Math.min(ry + 18, clipBot);
                if (hBot > hTop) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(x + 5, hTop, w - 10, hBot - hTop, () -> {
                        ctx.playClick();
                        ctx.wardrobeSelectedStudioAssetId = a.id();
                        if (storage != null) {
                            if (a.kind() == WardrobeAsset.Kind.AVATAR) storage.setActiveAvatar(a.id());
                            else if (!storage.isCosmeticEquipped(a.id())) storage.toggleCosmetic(a.id());
                        }
                    }));
                }
                ry += 20;
            }
            for (WardrobeStorage.LoadError err : errs) {
                RiftUiTextures.drawPanel(g, x + 5, ry, w - 10, 25, RiftUiTextures.BG_CARD,
                        RiftUiTextures.withAlpha(RiftUiTextures.COLOR_WARN, 0x88));
                g.text(font, font.plainSubstrByWidth("! " + err.fileName(), w - 18), x + 9, ry + 3, RiftUiTextures.COLOR_WARN, false);
                g.text(font, font.plainSubstrByWidth(err.message(), w - 18), x + 9, ry + 14, RiftUiTextures.TEXT_MUTED, false);
                ry += 28;
            }
        }
    }

    private static void renderStudioInspectorTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage, WardrobeAsset asset,
            int x, int y, int w, int clipTop, int clipBot, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        // 1. Complexity & Geometry Stats Card
        int cxScore = WardrobeStorage.computeComplexity(asset);
        float pct = Math.min(1.0F, cxScore / (float) STUDIO_COMPLEXITY_BUDGET);
        int barColor = cxScore > STUDIO_COMPLEXITY_BUDGET ? RiftUiTextures.COLOR_DANGER
                : (cxScore > STUDIO_COMPLEXITY_BUDGET * 0.75 ? RiftUiTextures.COLOR_WARN : accent);

        int statCardH = 74;
        RiftUiTextures.drawPanel(g, x, y, w, statCardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        String name = asset != null ? asset.displayName() : Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();
        g.text(font, font.plainSubstrByWidth(name, w - 90), x + 6, y + 6, RiftUiTextures.TEXT_PRIMARY, false);
        String cxStr = cxScore + " / " + STUDIO_COMPLEXITY_BUDGET + " cx";
        g.text(font, cxStr, x + w - font.width(cxStr) - 6, y + 6, barColor, false);

        // Progress track
        RiftUiTextures.drawPanel(g, x + 6, y + 19, w - 12, 6, 0xFF141414, RiftUiTextures.BORDER_SUBTLE);
        int fillW = Math.round((w - 14) * pct);
        if (fillW > 0) RiftUiTextures.drawRect(g, x + 7, y + 20, fillW, 4, barColor);

        // 4-column stat tiles
        BbModel.Stats st = (asset != null && asset.model() != null) ? asset.model().stats() : null;
        int cellGap = 4;
        int cellW = (w - 12 - cellGap * 3) / 4;
        String[][] cells = {
                { st != null ? String.valueOf(st.cubeCount()) : "6", Component.translatable("riftcompanion.wardrobe.stat_cubes").getString() },
                { st != null ? String.valueOf(st.boneCount()) : "6", Component.translatable("riftcompanion.wardrobe.stat_bones").getString() },
                { st != null ? String.valueOf(st.quadCount()) : "36", Component.translatable("riftcompanion.wardrobe.stat_quads").getString() },
                { st != null ? String.valueOf(st.animationCount()) : "0", Component.translatable("riftcompanion.wardrobe.stat_anims").getString() }
        };
        for (int i = 0; i < cells.length; i++) {
            int cx = x + 6 + i * (cellW + cellGap);
            int cy = y + 31;
            RiftUiTextures.drawPanel(g, cx, cy, cellW, 36, RiftUiTextures.BG_CARD, RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawCenteredText(g, font, cells[i][0], cx + cellW / 2, cy + 7, RiftUiTextures.TEXT_PRIMARY);
            RiftUiTextures.drawCenteredText(g, font, font.plainSubstrByWidth(cells[i][1], cellW - 4), cx + cellW / 2, cy + 21, RiftUiTextures.TEXT_SUBTLE);
        }
        y += statCardH + 6;

        // 2. Vanilla Body Parts Mask Editor (live toggles!)
        VanillaPartMask mask = storage != null ? storage.getEffectiveVanillaMask() : VanillaPartMask.NONE;
        record PartRow(String key, int bits) {}
        PartRow[] rows = {
                new PartRow("riftcompanion.wardrobe.part_head",  VanillaPartMask.Part.HEAD.bit | VanillaPartMask.Part.HAT.bit),
                new PartRow("riftcompanion.wardrobe.part_outer", VanillaPartMask.ALL_OUTER_BITS),
                new PartRow("riftcompanion.wardrobe.part_body",  VanillaPartMask.Part.BODY.bit | VanillaPartMask.Part.JACKET.bit),
                new PartRow("riftcompanion.wardrobe.part_arms",  VanillaPartMask.Part.RIGHT_ARM.bit | VanillaPartMask.Part.RIGHT_SLEEVE.bit | VanillaPartMask.Part.LEFT_ARM.bit | VanillaPartMask.Part.LEFT_SLEEVE.bit),
                new PartRow("riftcompanion.wardrobe.part_legs",  VanillaPartMask.Part.RIGHT_LEG.bit | VanillaPartMask.Part.RIGHT_PANTS.bit | VanillaPartMask.Part.LEFT_LEG.bit | VanillaPartMask.Part.LEFT_PANTS.bit),
                new PartRow("riftcompanion.wardrobe.part_armor", VanillaPartMask.Part.ARMOR.bit),
                new PartRow("riftcompanion.wardrobe.part_cape",  VanillaPartMask.Part.CAPE.bit | VanillaPartMask.Part.ELYTRA.bit)
        };
        int gridRows = (rows.length + 1) / 2;
        int maskCardH = 22 + gridRows * 20 + 8;
        RiftUiTextures.drawPanel(g, x, y, w, maskCardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.wardrobe.vanilla_parts_header"),
                x + 6, y + 6, RiftUiTextures.TEXT_SUBTLE, false);
        if (storage != null && storage.hasManualMaskOverride()) {
            String resetLbl = Component.translatable("riftcompanion.wardrobe.reset_parts").getString();
            int rw = font.width(resetLbl);
            int rx = x + w - rw - 6;
            boolean rHov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, rx - 2, y + 4, rw + 4, 12);
            g.text(font, resetLbl, rx, y + 6, rHov ? RiftUiTextures.TEXT_PRIMARY : accent, false);
            ctx.dynamicHitRects.add(new HubContext.HitRect(rx - 2, Math.max(y + 4, clipTop), rw + 4, 12, () -> {
                ctx.playClick();
                storage.resetVanillaMaskOverride();
            }));
        }

        int colW = (w - 16) / 2;
        for (int i = 0; i < rows.length; i++) {
            PartRow pr = rows[i];
            int col = i % 2;
            int row = i / 2;
            int px = x + 6 + col * (colW + 4);
            int py = y + 20 + row * 20;
            boolean visible = (mask.bits() & pr.bits()) != pr.bits();
            boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, px, py, colW, 17);
            RiftUiTextures.drawPanel(g, px, py, colW, 17,
                    visible ? (hov ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CARD) : RiftUiTextures.BG_PANEL,
                    visible ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawDot(g, px + 5, py + 6, 4, visible ? accent : RiftUiTextures.TEXT_SUBTLE);
            g.text(font, font.plainSubstrByWidth(Component.translatable(pr.key()).getString(), colW - 36),
                    px + 13, RiftUiTextures.centerTextY(py, 17),
                    visible ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED, false);
            String stTxt = visible ? "ON" : "OFF";
            g.text(font, stTxt, px + colW - font.width(stTxt) - 5, RiftUiTextures.centerTextY(py, 17),
                    visible ? accent : RiftUiTextures.TEXT_SUBTLE, false);

            int hTop = Math.max(py, clipTop);
            int hBot = Math.min(py + 17, clipBot);
            if (hBot > hTop) {
                final boolean hideNext = visible;
                ctx.dynamicHitRects.add(new HubContext.HitRect(px, hTop, colW, hBot - hTop, () -> {
                    ctx.playClick();
                    if (storage != null) {
                        storage.setVanillaMaskOverride(storage.getEffectiveVanillaMask().withBits(pr.bits(), hideNext));
                    }
                }));
            }
        }
    }

    private static void renderStudioAnimsTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage,
            int x, int y, int w, int clipTop, int clipBot, int mx, int my
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        // 1. Poses selector
        int poseCardH = 44;
        RiftUiTextures.drawPanel(g, x, y, w, poseCardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.wardrobe.pose_header"),
                x + 6, y + 6, RiftUiTextures.TEXT_SUBTLE, false);
        String[] poses = { "idle", "walk", "sprint", "crouch", "elytra" };
        String activeManual = storage != null ? storage.getManualAnimationName() : null;
        int px = x + 6;
        for (String pose : poses) {
            boolean active = (activeManual == null || activeManual.isBlank()) && pose.equals(ctx.wardrobePose);
            px = drawTogglePill(ctx, g, px, y + 20, 18,
                    Component.translatable("riftcompanion.wardrobe.pose_" + pose).getString(),
                    active, clipTop, clipBot, mx, my, () -> {
                        ctx.wardrobePose = pose;
                        if (storage != null) storage.setManualAnimation(null, 0.0);
                    }) + 4;
        }
        y += poseCardH + 6;

        // 2. .bbmodel Animation Clips
        List<String> anims = storage != null ? storage.getAvailableAnimations() : List.of();
        int clipCardH = 22 + Math.max(1, anims.size()) * 20 + 6;
        RiftUiTextures.drawPanel(g, x, y, w, clipCardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.wardrobe.anims_header"),
                x + 6, y + 6, RiftUiTextures.TEXT_SUBTLE, false);
        int ay = y + 20;
        if (anims.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_anims"),
                    x + 6, ay + 4, RiftUiTextures.TEXT_SUBTLE, false);
        } else {
            for (String anim : anims) {
                boolean active = anim.equalsIgnoreCase(activeManual);
                boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x + 5, ay, w - 10, 18);
                RiftUiTextures.drawPanel(g, x + 5, ay, w - 10, 18,
                        active ? RiftUiTextures.BG_SELECTED : (hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD),
                        active ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
                RiftIcons.drawCentered(g, active ? RiftIcons.Icon.CHECK : RiftIcons.Icon.PLAY,
                        x + 7, ay + 3, 12, 12, active ? accent : RiftUiTextures.TEXT_MUTED);
                g.text(font, font.plainSubstrByWidth(anim, w - 34), x + 22, RiftUiTextures.centerTextY(ay, 18),
                        active ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY, false);
                int hTop = Math.max(ay, clipTop);
                int hBot = Math.min(ay + 18, clipBot);
                if (hBot > hTop) {
                    ctx.dynamicHitRects.add(new HubContext.HitRect(x + 5, hTop, w - 10, hBot - hTop, () -> {
                        ctx.playClick();
                        if (storage != null) {
                            if (active) storage.setManualAnimation(null, 0.0);
                            else storage.setManualAnimation(anim, (System.currentTimeMillis() - ctx.wardrobeOpenedMs) / 1000.0);
                        }
                    }));
                }
                ay += 20;
            }
        }
    }

    private static void renderStudioBonesTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeAsset asset,
            int x, int y, int w, int clipTop, int clipBot
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        // Manifest summary
        int metaH = 60;
        RiftUiTextures.drawPanel(g, x, y, w, metaH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, "MANIFEST / ASSET", x + 6, y + 6, RiftUiTextures.TEXT_SUBTLE, false);
        String kindStr = asset != null ? asset.kind().name() : "VANILLA";
        String slotStr = asset != null ? asset.slot() : "player";
        String authorStr = (asset != null && asset.manifest() != null && !asset.manifest().author().isBlank())
                ? asset.manifest().author() : (asset != null && asset.builtIn() ? "Rift" : "Local");
        g.text(font, "Kind: " + kindStr + "   Slot: " + slotStr, x + 6, y + 22, RiftUiTextures.TEXT_PRIMARY, false);
        g.text(font, "Author: " + authorStr + "   1st-person arm: "
                + (asset != null && asset.manifest().firstPersonArm() ? "ON" : "OFF"),
                x + 6, y + 36, RiftUiTextures.TEXT_MUTED, false);
        y += metaH + 6;

        // Bound Figura/Vanilla bones
        Set<VanillaBone> bones = WardrobeStorage.collectBoundBones(asset);
        int boneCardH = 22 + Math.max(1, bones.size()) * 17 + 6;
        RiftUiTextures.drawPanel(g, x, y, w, boneCardH, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        g.text(font, Component.translatable("riftcompanion.wardrobe.studio_bound_bones").getString().toUpperCase(Locale.ROOT),
                x + 6, y + 6, RiftUiTextures.TEXT_SUBTLE, false);
        int by = y + 20;
        if (bones.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_bones"),
                    x + 6, by + 3, RiftUiTextures.TEXT_SUBTLE, false);
        } else {
            for (VanillaBone b : bones) {
                RiftUiTextures.drawDot(g, x + 8, by + 5, 4, accent);
                g.text(font, b.name(), x + 16, by + 3, RiftUiTextures.TEXT_PRIMARY, false);
                by += 17;
            }
        }
    }

    private static int drawTogglePill(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int h, String label,
            boolean active, int clipTop, int clipBot,
            int mx, int my, Runnable action
    ) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        int w = font.width(label) + 12;
        boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x, y, w, h);
        RiftUiTextures.drawPanel(g, x, y, w, h,
                active ? RiftUiTextures.BG_SELECTED : (hov ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD),
                active ? RiftUiTextures.withAlpha(accent, 0x99) : RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? accent : (hov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        int hTop = Math.max(y, clipTop);
        int hBot = Math.min(y + h, clipBot);
        if (hBot > hTop) {
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, hTop, w, hBot - hTop, () -> {
                ctx.playClick();
                action.run();
            }));
        }
        return x + w;
    }

    // ---- Right Island (236px): 3D Stage Backdrop ----

    private static void renderRightIslandBase(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        int pad = 6;
        ctx.wardrobeStageX = ctx.wardrobeRightX + pad;
        ctx.wardrobeStageY = ctx.islandY + pad;
        ctx.wardrobeStageW = ctx.wardrobeRightW - pad * 2;
        ctx.wardrobeStageH = Math.max(120, ctx.islandH - pad * 2);

        // Recessed 3D stage panel
        RiftUiTextures.drawPanel(g, ctx.wardrobeStageX, ctx.wardrobeStageY, ctx.wardrobeStageW, ctx.wardrobeStageH,
                RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);

        // Optional Studio grid backdrop
        if (ctx.wardrobeStudioGrid) {
            int step = 16;
            for (int gx = ctx.wardrobeStageX + step; gx < ctx.wardrobeStageX + ctx.wardrobeStageW; gx += step) {
                RiftUiTextures.drawRect(g, gx, ctx.wardrobeStageY + 1, 1, ctx.wardrobeStageH - 2, 0x0AFFFFFF);
            }
            for (int gy = ctx.wardrobeStageY + step; gy < ctx.wardrobeStageY + ctx.wardrobeStageH; gy += step) {
                RiftUiTextures.drawRect(g, ctx.wardrobeStageX + 1, gy, ctx.wardrobeStageW - 2, 1, 0x0AFFFFFF);
            }
        }
    }

    // ==================== PHASE 2: 3D PIP SUBMISSIONS (RAW GUI COORDS) ====================

    static void submitGallery3D(HubContext ctx, GuiGraphicsExtractor g) {
        if (ctx.mc() == null || ctx.wardrobeStudioOpen || FRAME_GALLERY_ENTRIES.isEmpty()
                || ctx.confirmDialog != null || ctx.chatLightboxImageUrl != null || ctx.profileEditorOpen) {
            return;
        }
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        PlayerSkin skin = RiftUiTextures.createOwnSkinSupplier(ctx.mc()).get();
        if (skin == null) return;

        int rawX0 = Math.round(frameGridX * ctx.uiScaleFactor);
        int rawY0 = Math.round(frameGridY * ctx.uiScaleFactor);
        int rawX1 = Math.round((frameGridX + frameGridW) * ctx.uiScaleFactor);
        int rawY1 = Math.round((frameGridY + frameGridH) * ctx.uiScaleFactor);
        if (rawX1 - rawX0 < 16 || rawY1 - rawY0 < 16) return;

        long gen = storage != null ? storage.generation() : 0L;
        List<WardrobeGalleryRenderState.Entry> entriesCopy = List.copyOf(FRAME_GALLERY_ENTRIES);

        ((RiftGuiPipBridge) g).rift$submitPip(scissor -> new WardrobeGalleryRenderState(
                skin,
                gen,
                entriesCopy,
                rawX0,
                rawY0,
                rawX1,
                rawY1,
                scissor
        ));
    }

    static void submitStage3D(HubContext ctx, GuiGraphicsExtractor g) {
        if (ctx.mc() == null || ctx.confirmDialog != null || ctx.chatLightboxImageUrl != null || ctx.profileEditorOpen) {
            return;
        }
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        PlayerSkin skin = RiftUiTextures.createOwnSkinSupplier(ctx.mc()).get();
        if (skin == null) return;

        int rawX0 = Math.round(ctx.wardrobeStageX * ctx.uiScaleFactor);
        int rawY0 = Math.round(ctx.wardrobeStageY * ctx.uiScaleFactor);
        int rawX1 = Math.round((ctx.wardrobeStageX + ctx.wardrobeStageW) * ctx.uiScaleFactor);
        int rawY1 = Math.round((ctx.wardrobeStageY + ctx.wardrobeStageH) * ctx.uiScaleFactor);
        int rawW = Math.max(40, rawX1 - rawX0);
        int rawH = Math.max(40, rawY1 - rawY0);

        // Balanced vertical & horizontal framing with breathing room on all sides
        float baseScale = Math.min(0.68F * (float) rawH / 2.125F, 0.80F * (float) rawW / 1.45F);
        float finalScale = baseScale * ctx.wardrobeZoom;

        boolean slim = skin.model() == PlayerModelType.SLIM;
        double lifeTimeSec = (System.currentTimeMillis() - ctx.wardrobeOpenedMs) / 1000.0;
        PlayerSnapshot snap = PlayerSnapshot.preview(lifeTimeSec, ctx.wardrobePose, slim);

        // Resolve hover-to-try-on preview cleanly without mutating WardrobeStorage
        WardrobeAsset previewAvatar = storage != null ? storage.getActiveAvatar() : null;
        List<WardrobeAsset> previewCosmetics = storage != null ? new ArrayList<>(storage.getEquippedCosmetics()) : new ArrayList<>();
        VanillaPartMask previewMask = storage != null ? storage.getEffectiveVanillaMask() : VanillaPartMask.NONE;

        if (storage != null) {
            if (ctx.wardrobeHoveredModelId != null) {
                previewAvatar = VANILLA_PREVIEW_SENTINEL.equals(ctx.wardrobeHoveredModelId)
                        ? null
                        : storage.findById(ctx.wardrobeHoveredModelId);
                previewMask = storage.computeEffectiveMask(previewAvatar, previewCosmetics, false);
            } else if (ctx.wardrobeHoveredCosmeticId != null) {
                WardrobeAsset hoveredCos = storage.findById(ctx.wardrobeHoveredCosmeticId);
                if (hoveredCos != null) {
                    boolean already = previewCosmetics.removeIf(c -> c.id().equals(hoveredCos.id()));
                    if (!already) previewCosmetics.add(hoveredCos);
                    previewMask = storage.computeEffectiveMask(previewAvatar, previewCosmetics, storage.hasManualMaskOverride());
                }
            } else if (ctx.wardrobeHoveredLookId != null) {
                for (WardrobeStorage.SavedLook look : storage.getSavedLooks()) {
                    if (ctx.wardrobeHoveredLookId.equals(look.id())) {
                        previewAvatar = storage.findById(look.avatarId());
                        previewCosmetics.clear();
                        for (String cid : look.cosmeticIds()) {
                            WardrobeAsset c = storage.findById(cid);
                            if (c != null) previewCosmetics.add(c);
                        }
                        previewMask = look.vanillaMaskOverrideBits() != null
                                ? new VanillaPartMask(look.vanillaMaskOverrideBits())
                                : storage.computeEffectiveMask(previewAvatar, previewCosmetics, false);
                        break;
                    }
                }
            }
        }

        String manualAnim = storage != null ? storage.getManualAnimationName() : null;
        double manualStart = storage != null ? storage.getManualAnimStartSec() : 0.0;
        long gen = storage != null ? storage.generation() : 0L;

        final WardrobeAsset finalAvatar = previewAvatar;
        final List<WardrobeAsset> finalCosmetics = List.copyOf(previewCosmetics);
        final VanillaPartMask finalMask = previewMask;

        ((RiftGuiPipBridge) g).rift$submitPip(scissor -> new WardrobeStageRenderState(
                skin,
                finalAvatar,
                finalCosmetics,
                finalMask,
                snap,
                manualAnim,
                manualStart,
                gen,
                ctx.wardrobePitch,
                ctx.wardrobeYaw,
                ctx.wardrobePanX,
                ctx.wardrobePanY,
                finalScale,
                rawX0,
                rawY0,
                rawX1,
                rawY1,
                scissor
        ));
    }

    // ==================== PHASE 3: FOREGROUND OVERLAYS (ABOVE PIP) ====================

    static void renderForegroundLayer(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        if (!ctx.wardrobeStudioOpen) {
            renderCatalogCardForegrounds(ctx, g, mx, my);
        }
        renderStageOverlay(ctx, g, mx, my);
    }

    private static void renderCatalogCardForegrounds(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();

        g.enableScissor(frameGridX, frameGridY, frameGridX + frameGridW, frameGridY + frameGridH);

        for (CardOverlay card : FRAME_CARD_OVERLAYS) {
            int cx = card.x();
            int cy = card.y();
            int cw = card.w();
            int ch = card.h();

            // Opaque label footer bar (cleanly masks any 3D thumbnail geometry below CARD_THUMB_H)
            int footerY = cy + CARD_THUMB_H;
            int footerBg = card.equipped() ? RiftUiTextures.BG_SELECTED
                    : (card.hovered() ? RiftUiTextures.BG_CARD_HOVER : RiftUiTextures.BG_CARD);
            RiftUiTextures.drawRect(g, cx, footerY, cw, CARD_FOOTER_H, footerBg);
            RiftUiTextures.drawHorizontalLine(g, cx + 1, footerY, cw - 2, RiftUiTextures.BORDER_SUBTLE);

            // Outer 1px crisp border
            int border = card.equipped() ? RiftUiTextures.withAlpha(accent, 0xCC)
                    : (card.hovered() ? RiftUiTextures.BORDER_STRONG : RiftUiTextures.BORDER_SUBTLE);
            RiftUiTextures.drawOutline(g, cx, cy, cw, ch, border);

            // Top-left equipped checkmark square
            if (card.equipped()) {
                RiftUiTextures.drawRect(g, cx + 3, cy + 3, 12, 12, accent);
                RiftIcons.drawCentered(g, RiftIcons.Icon.CHECK, cx + 3, cy + 3, 12, 12, RiftUiTextures.TEXT_DARK);
            }

            // Top-right format/slot tag or hover delete button on Saved Look
            if (card.deletableLookId() != null && card.hovered()) {
                int delSize = 13;
                int delX = cx + cw - delSize - 3;
                int delY = cy + 3;
                boolean delHov = ctx.isInRect(mx, my, delX, delY, delSize, delSize);
                RiftUiTextures.drawPanel(g, delX, delY, delSize, delSize,
                        delHov ? RiftUiTextures.COLOR_DANGER : 0xD8181818,
                        delHov ? RiftUiTextures.COLOR_DANGER : RiftUiTextures.BORDER_DEFAULT);
                RiftUiTextures.drawCenteredText(g, font, "×", delX + delSize / 2, RiftUiTextures.centerTextY(delY, delSize),
                        RiftUiTextures.TEXT_PRIMARY);
            } else if (card.topRightTag() != null && !card.topRightTag().isBlank()) {
                int tw = font.width(card.topRightTag()) + 6;
                int tx = cx + cw - tw - 3;
                int ty = cy + 3;
                RiftUiTextures.drawPanel(g, tx, ty, tw, 11, 0xCC161616, RiftUiTextures.BORDER_SUBTLE);
                g.text(font, card.topRightTag(), tx + 3, ty + 2, RiftUiTextures.TEXT_MUTED, false);
            }

            // Footer title + subtitle
            int textMaxW = Math.max(16, cw - 8);
            g.text(font, font.plainSubstrByWidth(card.title(), textMaxW), cx + 4, footerY + 3,
                    card.equipped() ? RiftUiTextures.TEXT_PRIMARY
                            : (card.hovered() ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY), false);
            if (card.subtitle() != null && !card.subtitle().isBlank()) {
                g.text(font, font.plainSubstrByWidth(card.subtitle(), textMaxW), cx + 4, footerY + 13,
                        card.equipped() ? RiftUiTextures.withAlpha(accent, 0xCC) : RiftUiTextures.TEXT_SUBTLE, false);
            }
        }

        g.disableScissor();

        ctx.drawDraggableScrollbar(g, "wardrobe_catalog",
                frameGridX + frameGridW - 3, frameGridY, frameGridH,
                ctx.wardrobeScroll, frameGridMaxScroll, frameGridContentH, mx, my,
                val -> ctx.wardrobeScroll = val);
    }

    private static void renderStageOverlay(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        int accent = ctx.state.getAccentArgb();
        boolean overlayOpen = ctx.hasOpenOverlay();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();

        int sx = ctx.wardrobeStageX;
        int sy = ctx.wardrobeStageY;
        int sw = ctx.wardrobeStageW;
        int sh = ctx.wardrobeStageH;

        boolean isPreviewing = ctx.wardrobeHoveredModelId != null
                || ctx.wardrobeHoveredCosmeticId != null
                || ctx.wardrobeHoveredLookId != null;

        // Top-left floating label: active (or previewed) model + cosmetic count
        WardrobeAsset shownAvatar = storage != null ? storage.getActiveAvatar() : null;
        if (ctx.wardrobeHoveredModelId != null && storage != null) {
            shownAvatar = VANILLA_PREVIEW_SENTINEL.equals(ctx.wardrobeHoveredModelId)
                    ? null : storage.findById(ctx.wardrobeHoveredModelId);
        }
        int cosCount = storage != null ? storage.getEquippedCosmeticsCount() : 0;
        String title = shownAvatar != null
                ? shownAvatar.displayName()
                : Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();

        int tx = sx + 8;
        int ty = sy + 8;
        int titleMaxW = Math.max(40, sw - 60);
        String clippedTitle = font.plainSubstrByWidth(title, titleMaxW);
        g.text(font, clippedTitle, tx, ty, RiftUiTextures.TEXT_PRIMARY, false);

        if (cosCount > 0 && !isPreviewing) {
            String badge = "+" + cosCount;
            int bx = tx + font.width(clippedTitle) + 4;
            RiftUiTextures.drawTag(g, font, badge, bx, ty - 2, 12,
                    RiftUiTextures.withAlpha(accent, 0x22),
                    RiftUiTextures.withAlpha(accent, 0x55),
                    accent);
        }

        if (isPreviewing) {
            String prevLbl = Component.translatable("riftcompanion.wardrobe.preview_badge").getString();
            RiftUiTextures.drawTag(g, font, prevLbl, tx, ty + 11, 12,
                    0x28FBBF24, 0x88FBBF24, RiftUiTextures.COLOR_WARN);
        } else if (storage != null && !storage.getRecentErrors().isEmpty()) {
            WardrobeStorage.LoadError firstErr = storage.getRecentErrors().get(0);
            String errTxt = "! " + firstErr.fileName();
            g.text(font, font.plainSubstrByWidth(errTxt, sw - 60), tx, ty + 12, RiftUiTextures.COLOR_WARN, false);
            if (!overlayOpen && ctx.isInRect(mx, my, tx, ty + 11, Math.min(sw - 60, font.width(errTxt) + 4), 10)) {
                ctx.pendingTooltip = Component.literal(firstErr.fileName() + ": " + firstErr.message());
            }
        }

        // Top-right minimal square controls: [Play/Pose] [More/Layers]
        int btnSize = 18;
        int btnY = sy + 6;
        int moreX = sx + sw - btnSize - 6;
        int poseX = moreX - btnSize - 3;

        // [Play/Pose] popover toggle
        String manualAnim = storage != null ? storage.getManualAnimationName() : null;
        boolean poseActive = ctx.wardrobePosePopoverOpen
                || !"idle".equals(ctx.wardrobePose)
                || (manualAnim != null && !manualAnim.isBlank());
        boolean poseHov = !overlayOpen && ctx.isInRect(mx, my, poseX, btnY, btnSize, btnSize);
        RiftUiTextures.drawPanel(g, poseX, btnY, btnSize, btnSize,
                ctx.wardrobePosePopoverOpen ? RiftUiTextures.BG_SELECTED
                        : (poseHov ? RiftUiTextures.BG_CONTROL_HOV : RiftUiTextures.BG_CONTROL),
                poseActive ? RiftUiTextures.withAlpha(accent, 0x88) : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, RiftIcons.Icon.PLAY, poseX, btnY, btnSize, btnSize,
                poseActive ? accent : (poseHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        if (poseHov) ctx.pendingTooltip = Component.translatable("riftcompanion.wardrobe.pose_tooltip");
        ctx.dynamicHitRects.add(new HubContext.HitRect(poseX, btnY, btnSize, btnSize, () -> {
            ctx.playClick();
            boolean next = !ctx.wardrobePosePopoverOpen;
            ctx.closePopovers();
            ctx.wardrobePosePopoverOpen = next;
        }));

        // [More/Layers] popover toggle
        boolean hasCustomMask = storage != null && storage.hasManualMaskOverride();
        boolean moreHov = !overlayOpen && ctx.isInRect(mx, my, moreX, btnY, btnSize, btnSize);
        RiftUiTextures.drawPanel(g, moreX, btnY, btnSize, btnSize,
                ctx.wardrobeLayersPopoverOpen ? RiftUiTextures.BG_SELECTED
                        : (moreHov ? RiftUiTextures.BG_CONTROL_HOV : RiftUiTextures.BG_CONTROL),
                (ctx.wardrobeLayersPopoverOpen || hasCustomMask)
                        ? RiftUiTextures.withAlpha(accent, 0x88)
                        : RiftUiTextures.BORDER_SUBTLE);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MORE, moreX, btnY, btnSize, btnSize,
                ctx.wardrobeLayersPopoverOpen || hasCustomMask ? accent
                        : (moreHov ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY));
        if (moreHov) ctx.pendingTooltip = Component.translatable("riftcompanion.wardrobe.layers_tooltip");
        ctx.dynamicHitRects.add(new HubContext.HitRect(moreX, btnY, btnSize, btnSize, () -> {
            ctx.playClick();
            boolean next = !ctx.wardrobeLayersPopoverOpen;
            ctx.closePopovers();
            ctx.wardrobeLayersPopoverOpen = next;
        }));
    }

    // ==================== HELPERS ====================

    private record CosmeticFraming(VanillaPartMask mask, float yaw, float scaleMul, float extraY) {}

    private static CosmeticFraming framingForSlot(String rawSlot) {
        String s = rawSlot != null ? rawSlot.toLowerCase(Locale.ROOT) : "";
        return switch (s) {
            case "hat", "head", "ears", "face" -> new CosmeticFraming(HEAD_ONLY_MASK, 24.0F, 1.22F, 1.05F);
            case "wings", "back", "cape" -> new CosmeticFraming(VanillaPartMask.NONE, 152.0F, 0.74F, 0.0F);
            case "tail" -> new CosmeticFraming(VanillaPartMask.NONE, 148.0F, 0.78F, -0.05F);
            case "arm" -> new CosmeticFraming(VanillaPartMask.NONE, -34.0F, 0.78F, 0.0F);
            default -> new CosmeticFraming(VanillaPartMask.NONE, 26.0F, 0.76F, 0.0F);
        };
    }

    private static boolean matchesSlotGroup(String rawSlot, String filter) {
        if (filter == null || filter.isBlank() || "all".equals(filter)) return true;
        String s = rawSlot != null ? rawSlot.toLowerCase(Locale.ROOT) : "other";
        return switch (filter) {
            case "head" -> "hat".equals(s) || "head".equals(s);
            case "ears" -> "ears".equals(s);
            case "face" -> "face".equals(s);
            case "back" -> "wings".equals(s) || "back".equals(s) || "cape".equals(s);
            case "tail" -> "tail".equals(s);
            case "arm"  -> "arm".equals(s);
            default -> s.equals(filter);
        };
    }

    private static boolean hasCosmeticInSlotGroup(WardrobeStorage storage, String slotGroup) {
        for (WardrobeAsset c : storage.getEquippedCosmetics()) {
            if (matchesSlotGroup(c.slot(), slotGroup)) return true;
        }
        return false;
    }

    private static boolean matchesSearch(WardrobeAsset asset, String query) {
        if (query == null || query.isEmpty()) return true;
        if (asset.displayName().toLowerCase(Locale.ROOT).contains(query)) return true;
        if (asset.slot() != null && asset.slot().toLowerCase(Locale.ROOT).contains(query)) return true;
        String slotRu = formatSlotShort(asset.slot());
        return slotRu != null && slotRu.toLowerCase(Locale.ROOT).contains(query);
    }

    static void openWardrobeFolder(HubContext ctx) {
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        if (storage == null) return;
        Path dir = storage.rootDir();
        try {
            Files.createDirectories(dir);
            String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
            if (os.contains("mac")) {
                new ProcessBuilder("open", dir.toAbsolutePath().toString()).start();
            } else if (os.contains("win")) {
                new ProcessBuilder("explorer", dir.toAbsolutePath().toString()).start();
            } else {
                new ProcessBuilder("xdg-open", dir.toAbsolutePath().toString()).start();
            }
            ctx.showNotice(Component.translatable("riftcompanion.wardrobe.folder_opened").getString());
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.warn("Could not open wardrobe folder: {}", err.getMessage());
        }
    }

    private static Component buildAssetTooltip(WardrobeAsset asset) {
        if (asset == null || asset.model() == null) return null;
        var s = asset.model().stats();
        StringBuilder sb = new StringBuilder(asset.displayName());
        if (s.cubeCount() > 0) sb.append(" · ").append(s.cubeCount()).append(" cubes");
        if (s.meshCount() > 0) sb.append(" · ").append(s.meshCount()).append(" meshes");
        if (s.animationCount() > 0) sb.append(" · ").append(s.animationCount()).append(" anim");
        if (!asset.builtIn()) sb.append(" · Blockbench");
        return Component.literal(sb.toString());
    }

    private static String formatSlotShort(String slot) {
        if (slot == null || slot.isBlank() || "other".equalsIgnoreCase(slot)) return null;
        return switch (slot.toLowerCase(Locale.ROOT)) {
            case "hat", "head" -> Component.translatable("riftcompanion.wardrobe.slot_hat").getString();
            case "ears" -> Component.translatable("riftcompanion.wardrobe.slot_ears").getString();
            case "wings" -> Component.translatable("riftcompanion.wardrobe.slot_wings").getString();
            case "tail" -> Component.translatable("riftcompanion.wardrobe.slot_tail").getString();
            case "back" -> Component.translatable("riftcompanion.wardrobe.slot_back").getString();
            case "cape" -> Component.translatable("riftcompanion.wardrobe.slot_cape").getString();
            case "face" -> Component.translatable("riftcompanion.wardrobe.slot_face").getString();
            case "arm" -> Component.translatable("riftcompanion.wardrobe.slot_arm").getString();
            default -> slot;
        };
    }
}
