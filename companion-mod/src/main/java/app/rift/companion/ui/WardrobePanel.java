package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarAnimator;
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

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Rift Companion Wardrobe styled to match the soft graphite launcher UI:
 * <ul>
 *   <li><b>Left Catalog Island:</b> borderless visual 3×N live-3D card grid for models, cosmetics
 *       (with body-slot filters), and saved looks — plus an integrated creator studio ({@code </>}).</li>
 *   <li><b>Right Stage Island:</b> recessed 3D character preview with hover-to-try-on and clean
 *       pose/layers popovers.</li>
 * </ul>
 */
final class WardrobePanel {
    private static final String VANILLA_PREVIEW_SENTINEL = "__vanilla__";

    private static final HubContext.WardrobeTab[] CATALOG_TABS = HubContext.WardrobeTab.values();
    private static final int TOOLBAR_INSET = 4;
    private static final int TAB_PADDING = 10;
    private static final int TAB_GAP = 2;
    private static final int SEARCH_GAP = 6;
    private static final int MIN_SEARCH_W = 46;

    private static final int GRID_COLS = 3;
    private static final int CARD_GAP = 5;
    private static final int CARD_H = 82;
    private static final int CARD_THUMB_H = 58;
    private static final int CARD_FOOTER_H = CARD_H - CARD_THUMB_H;
    private static final int STUDIO_COMPLEXITY_BUDGET = 1024;
    private static final int TOP_BAR_H = 26;
    private static final int ISLAND_PAD = 6;
    private static final int SLOT_SIDEBAR_ROW_H = 18;
    private static final int SLOT_SIDEBAR_GAP = 2;

    private static final VanillaPartMask HEAD_ONLY_MASK = new VanillaPartMask(
            VanillaPartMask.ALL_BODY_BITS & ~(VanillaPartMask.Part.HEAD.bit | VanillaPartMask.Part.HAT.bit)
    );

    private record SlotDef(String id, String labelKey, float focusYaw) {}

    private static final SlotDef[] SLOT_DEFS = {
            new SlotDef("pet",  "riftcompanion.wardrobe.slot_pet",   12.0F),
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
            boolean isAddCardCard,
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

        if (ctx.wardrobeAutoSpin && !ctx.wardrobeStageInteracting) {
            ctx.wardrobeTargetYaw += dt * 32.0F;
        }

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

    // ---- Left Islands: Top Toolbar + Visual Catalog (and Cosmetics Category Rail) ----

    private static void renderLeftIslandBase(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Font font = ctx.font();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();

        int ix = ctx.wardrobeCatalogX;
        int iy = ctx.islandY;
        int iw = ctx.wardrobeCatalogW;
        int ih = ctx.islandH;

        int barH = 18;
        int barPadY = (TOP_BAR_H - barH) / 2;
        int barY = iy + barPadY;
        RiftUiTextures.drawIsland(g, ix, iy, iw, TOP_BAR_H);
        renderCatalogToolbar(ctx, g, ix + TOOLBAR_INSET, barY, ix + iw - TOOLBAR_INSET, barH, mx, my);

        int bodyY = iy + TOP_BAR_H + HubContext.ISLAND_GAP;
        int bodyH = Math.max(48, ih - TOP_BAR_H - HubContext.ISLAND_GAP);

        if (ctx.wardrobeTab == HubContext.WardrobeTab.COSMETICS) {
            String allLabel = Component.translatable("riftcompanion.wardrobe.slot_all").getString();
            int maxLabelW = font.width(allLabel);
            for (SlotDef slot : SLOT_DEFS) {
                maxLabelW = Math.max(maxLabelW, font.width(Component.translatable(slot.labelKey()).getString()));
            }
            int sideW = Math.min(82, Math.max(50, maxLabelW + 24));
            RiftUiTextures.drawIsland(g, ix, bodyY, sideW, bodyH);

            int rowX = ix + 4;
            int rowW = sideW - 8;
            int ry = bodyY + 4;
            int rowH = Math.clamp((bodyH - 8 + SLOT_SIDEBAR_GAP) / (SLOT_DEFS.length + 1)
                    - SLOT_SIDEBAR_GAP, 11, SLOT_SIDEBAR_ROW_H);
            ry = drawSlotFilterRow(ctx, g, rowX, ry, rowW, rowH, "all",
                    allLabel, 26.0F, false, mx, my) + SLOT_SIDEBAR_GAP;
            for (SlotDef slot : SLOT_DEFS) {
                boolean hasEquipped = storage != null && hasCosmeticInSlotGroup(storage, slot.id());
                ry = drawSlotFilterRow(ctx, g, rowX, ry, rowW, rowH, slot.id(),
                        Component.translatable(slot.labelKey()).getString(), slot.focusYaw(), hasEquipped, mx, my)
                        + SLOT_SIDEBAR_GAP;
            }

            int gridIslandX = ix + sideW + HubContext.ISLAND_GAP;
            int gridIslandW = Math.max(60, iw - sideW - HubContext.ISLAND_GAP);
            RiftUiTextures.drawIsland(g, gridIslandX, bodyY, gridIslandW, bodyH);

            frameGridX = gridIslandX + ISLAND_PAD;
            frameGridY = bodyY + ISLAND_PAD;
            frameGridW = Math.max(48, gridIslandW - ISLAND_PAD * 2);
            frameGridH = Math.max(40, bodyH - ISLAND_PAD * 2);
        } else {
            RiftUiTextures.drawIsland(g, ix, bodyY, iw, bodyH);
            frameGridX = ix + ISLAND_PAD;
            frameGridY = bodyY + ISLAND_PAD;
            frameGridW = iw - ISLAND_PAD * 2;
            frameGridH = Math.max(40, bodyH - ISLAND_PAD * 2);
        }

        renderCatalogGridBase(ctx, g, storage, mx, my);
    }

    private static void renderCatalogToolbar(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int right, int h, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int maxTabsW = right - x - SEARCH_GAP - MIN_SEARCH_W;
        String[] labels = new String[CATALOG_TABS.length];
        int tabsW = 4 + (labels.length - 1) * TAB_GAP;
        for (HubContext.WardrobeTab tab : CATALOG_TABS) {
            int i = tab.ordinal();
            labels[i] = tab.label().getString();
            tabsW += font.width(labels[i]) + TAB_PADDING;
        }

        boolean compact = tabsW > maxTabsW;
        if (!compact && ctx.wardrobeCategoryPopoverOpen) ctx.closePopovers();
        int tabEnd = x;
        if (compact) {
            int pickerW = Math.min(maxTabsW, font.width(ctx.wardrobeTab.label()) + 19);
            drawCategoryPicker(ctx, g, x, y, pickerW, h, mx, my);
            tabEnd += pickerW;
        } else {
            RiftUiTextures.drawRoundedRect(g, x, y, tabsW, h, 1, t.bgRecessed());
            tabEnd = x + 2;
            for (HubContext.WardrobeTab tab : CATALOG_TABS) {
                tabEnd = drawCategoryTab(ctx, g, tabEnd, y + 2, h - 4, labels[tab.ordinal()], tab, mx, my) + TAB_GAP;
            }
            tabEnd = x + tabsW;
        }

        if (ctx.wardrobeSearchBox == null) return;
        int searchX = tabEnd + SEARCH_GAP;
        int searchW = right - searchX;
        ctx.wardrobeSearchBoxX = searchX;
        ctx.wardrobeSearchBoxY = y;
        ctx.wardrobeSearchBoxW = searchW;
        ctx.wardrobeSearchBoxH = h;
        boolean focused = ctx.wardrobeSearchBox.isFocused();
        RiftUiTextures.drawInputBox(g, searchX, y, searchW, h, focused);
        RiftIcons.drawCompactCentered(g, RiftIcons.Icon.SEARCH, searchX + 2, y, 13, h,
                focused ? t.textPrimary() : t.textSubtle());
        ctx.wardrobeSearchBox.setX(searchX + 16);
        ctx.wardrobeSearchBox.setY(RiftUiTextures.centerTextY(y, h));
        ctx.wardrobeSearchBox.setWidth(searchW - 20);
        ctx.wardrobeSearchBox.visible = true;
    }

    private static void drawCategoryPicker(
            HubContext ctx, GuiGraphicsExtractor g, int x, int y, int w, int h, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        boolean open = ctx.wardrobeCategoryPopoverOpen;
        boolean hovered = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);
        RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, (open || hovered) ? t.bgControlHover() : t.bgControl());
        String label = ctx.font().plainSubstrByWidth(ctx.wardrobeTab.label().getString(), w - 19);
        RiftUiTextures.drawTextCenteredY(g, ctx.font(), label, x + 5, y, h, t.textPrimary());
        RiftIcons.drawCompactCentered(g, open ? RiftIcons.Icon.CHEVRON_UP : RiftIcons.Icon.CHEVRON_DOWN,
                x + w - 15, y, 14, h, t.textMuted());
        if (hovered) ctx.pendingTooltip = ctx.wardrobeTab.label();
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
            ctx.playClick();
            ctx.screen.setFocused(null);
            ctx.closePopovers();
            ctx.wardrobeCategoryPopoverOpen = true;
        }));
    }

    static void renderCategoryPopover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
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
        RiftUiTextures.drawMenuPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);

        int x = ctx.popoverX + pad;
        int y = ctx.popoverY + pad;
        int w = ctx.popoverW - pad * 2;
        for (HubContext.WardrobeTab tab : CATALOG_TABS) {
            boolean selected = ctx.wardrobeTab == tab;
            boolean hov = ctx.isInRect(mx, my, x, y, w, rowH);
            if (selected || hov) {
                RiftUiTextures.drawRoundedRect(g, x, y, w, rowH, 1, selected ? t.bgRowSelected() : t.inkHover());
            }
            String label = font.plainSubstrByWidth(tab.label().getString(), w - 10);
            RiftUiTextures.drawTextCenteredY(g, font, label, x + 5, y, rowH,
                    selected ? t.textPrimary() : t.textSecondary());
            ctx.popoverHitRects.add(new HubContext.HitRect(x, y, w, rowH, () -> {
                selectCategory(ctx, tab);
                ctx.closePopovers();
            }));
            y += rowH;
        }
    }

    private static void selectCategory(HubContext ctx, HubContext.WardrobeTab tab) {
        ctx.playClick();
        if (ctx.wardrobeTab == HubContext.WardrobeTab.EMOTES && tab != ctx.wardrobeTab) {
            AvatarAnimator stage = stageAnimator();
            if (stage != null) stage.stopEmote();
        }
        ctx.wardrobeTab = tab;
        ctx.wardrobeScroll = 0;
    }

    private static int drawCategoryTab(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int h, String label,
            HubContext.WardrobeTab tab, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int w = font.width(label) + TAB_PADDING;
        boolean active = ctx.wardrobeTab == tab;
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);

        if (active) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.bgSelected());
        } else if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.inkHover());
        }
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? t.textPrimary() : (hov ? t.textPrimary() : t.textMuted()));
        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> selectCategory(ctx, tab)));
        return x + w;
    }

    private static int drawSlotFilterRow(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int w, int h,
            String slotId, String label, float focusYaw,
            boolean hasEquippedInSlot, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean active = slotId.equals(ctx.wardrobeSlotFilter);
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);

        if (active) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.bgSelected());
        } else if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.inkHover());
        }

        int labelMaxW = Math.max(12, w - (hasEquippedInSlot ? 15 : 9));
        String clipped = font.plainSubstrByWidth(label, labelMaxW);
        RiftUiTextures.drawTextCenteredY(g, font, clipped, x + 5, y, h,
                active ? t.textPrimary() : (hov ? t.textPrimary() : t.textMuted()));

        if (hasEquippedInSlot) {
            RiftUiTextures.drawDot(g, x + w - 7, y + (h - 3) / 2, 3, t.toneInfo());
        }

        ctx.dynamicHitRects.add(new HubContext.HitRect(x, y, w, h, () -> {
            ctx.playClick();
            ctx.wardrobeSlotFilter = slotId;
            ctx.wardrobeScroll = 0;
            focusWardrobeYaw(ctx, focusYaw);
        }));
        return y + h;
    }

    // ---- 3xN Catalog Grid (Phase 1 Base Cards + Gallery PIP Entry Collection) ----

    private static void renderCatalogGridBase(
            HubContext ctx, GuiGraphicsExtractor g,
            WardrobeStorage storage, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        boolean overlayOpen = ctx.hasOpenOverlay();
        String query = ctx.wardrobeSearchQuery != null ? ctx.wardrobeSearchQuery.trim().toLowerCase(Locale.ROOT) : "";

        record GridItem(
                String keyId,
                String title,
                String subtitle,
                String topRightTag,
                boolean equipped,
                boolean isAddCard,
                String deletableLookId,
                Component tooltip,
                WardrobeAsset thumbAvatar,
                List<WardrobeAsset> thumbCosmetics,
                VanillaPartMask thumbMask,
                float thumbYaw,
                float thumbScaleMul,
                float thumbExtraY,
                WardrobeStorage.EmoteEntry emote,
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
                        24.0F, 0.78F, 0.0F, null,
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
                            26.0F, 0.76F, 0.0F, null,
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
                    CosmeticFraming framing = framingForSlot(cos);
                    items.add(new GridItem(
                            "cos:" + cos.id(),
                            cos.displayName(),
                            slotShort != null ? slotShort : "cosmetic",
                            cos.builtIn() ? "rift" : ".bb",
                            storage.isCosmeticEquipped(cos.id()),
                            false, null,
                            buildAssetTooltip(cos),
                            null, List.of(cos), framing.mask(),
                            framing.yaw(), framing.scaleMul(), framing.extraY(), null,
                            () -> ctx.wardrobeHoveredCosmeticId = cos.id(),
                            () -> storage.toggleCosmetic(cos.id())
                    ));
                }
                if ("pet".equals(ctx.wardrobeSlotFilter) && query.isEmpty()) {
                    items.add(new GridItem(
                            "pet:template", Component.translatable("riftcompanion.wardrobe.copy_pet").getString(),
                            "Blockbench", null, false, true, null,
                            Component.translatable("riftcompanion.wardrobe.copy_pet_tip"),
                            null, List.of(), VanillaPartMask.NONE, 0, 1, 0, null, null,
                            () -> {
                                try {
                                    openFolder(ctx, storage.createPetTemplate());
                                } catch (IOException e) {
                                    ctx.showNotice(Component.translatable("riftcompanion.wardrobe.copy_pet_error").getString());
                                    RiftCompanionClient.LOGGER.warn("Could not copy pet template", e);
                                }
                            }
                    ));
                }
            }
        } else if (ctx.wardrobeTab == HubContext.WardrobeTab.EMOTES) {
            AvatarAnimator stage = stageAnimator();
            String activeId = stage != null ? stage.getActiveEmoteId() : null;
            if (storage != null) {
                for (WardrobeStorage.EmoteEntry entry : storage.getAvailableEmotes()) {
                    String label = emoteLabel(entry);
                    String sub = Component.translatable(entry.def().isInteractive() ? "riftcompanion.emote.tag_interactive"
                            : entry.def().loop() ? "riftcompanion.emote.tag_loop" : "riftcompanion.emote.tag_once").getString();
                    if (!query.isEmpty() && !(label + " " + entry.def().displayName() + " " + sub + " "
                            + String.join(" ", entry.def().tags())).toLowerCase(Locale.ROOT).contains(query)) continue;
                    boolean active = entry.def().id().equals(activeId);
                    items.add(new GridItem(
                            "emote:" + entry.def().id(), label, sub, entry.builtIn() ? "rift" : ".bb",
                            active, false, null, Component.translatable("riftcompanion.wardrobe.emote_tip", label),
                            null, List.of(), VanillaPartMask.NONE, 18.0F, 0.78F, 0.0F, entry, null,
                            () -> toggleEmotePreview(ctx, storage, entry)
                    ));
                }
            }
        } else { // LOOKS
            items.add(new GridItem(
                    "look:save_new",
                    Component.translatable("riftcompanion.wardrobe.save_look").getString(),
                    Component.translatable("riftcompanion.wardrobe.save_look_sub").getString(),
                    null, false, true, null,
                    Component.translatable("riftcompanion.wardrobe.save_look_tooltip"),
                    null, List.of(), VanillaPartMask.NONE,
                    26.0F, 0.78F, 0.0F, null,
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
                            26.0F, 0.76F, 0.0F, null,
                            () -> ctx.wardrobeHoveredLookId = look.id(),
                            () -> storage.applyLook(look.id())
                    ));
                }
            }
        }

        int cols = frameGridW >= 165 ? GRID_COLS : 2;
        int totalRows = (items.size() + cols - 1) / cols;
        frameGridContentH = Math.max(CARD_H, totalRows * (CARD_H + CARD_GAP) - CARD_GAP + 4);
        frameGridMaxScroll = Math.max(0, frameGridContentH - frameGridH);
        ctx.wardrobeScroll = Math.clamp(ctx.wardrobeScroll, 0, frameGridMaxScroll);

        int usableW = frameGridW - (frameGridMaxScroll > 0 ? 7 : 0);
        int baseCardW = Math.max(48, (usableW - CARD_GAP * (cols - 1)) / cols);
        int rem = Math.max(0, usableW - (baseCardW * cols + CARD_GAP * (cols - 1)));
        int[] colW = new int[cols];
        int[] colX = new int[cols];
        int curX = frameGridX;
        for (int c = 0; c < cols; c++) {
            int extra = 0;
            if (cols == 3 && rem == 1) extra = (c == 1) ? 1 : 0;
            else if (cols == 3 && rem == 2) extra = (c != 1) ? 1 : 0;
            else if (c < rem) extra = 1;
            colW[c] = baseCardW + extra;
            colX[c] = curX;
            curX += colW[c] + CARD_GAP;
        }

        RiftUiTextures.enableScissor(g, frameGridX, frameGridY, frameGridX + frameGridW, frameGridY + frameGridH);

        if (items.isEmpty()) {
            RiftUiTextures.drawCenteredText(g, ctx.font(),
                    Component.translatable("riftcompanion.wardrobe.empty_catalog"),
                    frameGridX + usableW / 2, frameGridY + 26, t.textSubtle());
        }

        int gridRawX0 = Math.round(frameGridX * ctx.uiScaleFactor);
        int gridRawY0 = Math.round(frameGridY * ctx.uiScaleFactor);

        for (int i = 0; i < items.size(); i++) {
            GridItem item = items.get(i);
            int col = i % cols;
            int row = i / cols;
            int cx = colX[col];
            int cardW = colW[col];
            int cy = frameGridY + row * (CARD_H + CARD_GAP) - ctx.wardrobeScroll;

            if (cy + CARD_H < frameGridY || cy > frameGridY + frameGridH) continue;

            boolean inClip = my >= frameGridY && my < frameGridY + frameGridH;
            boolean hov = !overlayOpen && inClip && ctx.isInRect(mx, my, cx, cy, cardW, CARD_H);

            if (hov) {
                if (item.onHover() != null) item.onHover().run();
                if (item.tooltip() != null) ctx.pendingTooltip = item.tooltip();
            }

            int cardBg = item.equipped() ? t.bgSelected() : (hov ? t.bgCardHover() : t.bgCard());
            RiftUiTextures.drawRoundedRect(g, cx, cy, cardW, CARD_H, 2, cardBg);

            if (!item.isAddCard()) {
                RiftUiTextures.drawRoundedRect(g, cx + 1, cy + 1, cardW - 2, CARD_THUMB_H - 1, 1, t.bgRecessed());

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
                        item.thumbMask(), item.emote()
                ));
            } else {
                RiftUiTextures.drawRoundedRect(g, cx + 1, cy + 1, cardW - 2, CARD_THUMB_H - 1, 1, t.bgRecessed());
                RiftIcons.drawCentered(g, RiftIcons.Icon.PLUS, cx, cy + 4, cardW, CARD_THUMB_H - 8,
                        hov ? t.textPrimary() : t.textMuted());
            }

            FRAME_CARD_OVERLAYS.add(new CardOverlay(
                    cx, cy, cardW, CARD_H,
                    item.title(), item.subtitle(), item.topRightTag(),
                    item.equipped(), hov, item.isAddCard(), item.deletableLookId()
            ));

            int hitTop = Math.max(cy, frameGridY);
            int hitBot = Math.min(cy + CARD_H, frameGridY + frameGridH);
            if (hitBot > hitTop) {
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

    // ---- Integrated Creator Studio ----

    private static void renderCreatorStudio(
            HubContext ctx, GuiGraphicsExtractor g,
            int x, int y, int w, int h, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        int pad = 7;

        int tabBarH = 22;
        int tx = x + pad;
        int ty = y + 3;
        tx = drawStudioTab(ctx, g, tx, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_files").getString(), HubContext.WardrobeStudioTab.FILES, mx, my);
        tx = drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_inspector").getString(), HubContext.WardrobeStudioTab.INSPECTOR, mx, my);
        tx = drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_anims").getString(), HubContext.WardrobeStudioTab.ANIMATIONS, mx, my);
        drawStudioTab(ctx, g, tx + 3, ty, 17, Component.translatable("riftcompanion.wardrobe.studio_bones").getString(), HubContext.WardrobeStudioTab.BONES, mx, my);
        RiftUiTextures.drawHorizontalLine(g, x + 6, y + tabBarH, w - 12, t.borderSubtle());

        int bodyX = x + pad;
        int bodyY = y + tabBarH + 5;
        int bodyW = w - pad * 2;
        int bodyH = Math.max(40, (y + h - 6) - bodyY);

        WardrobeAsset inspected = resolveInspectedAsset(ctx, storage);

        int contentH = estimateStudioContentHeight(ctx, storage, inspected);
        int maxScroll = Math.max(0, contentH - bodyH);
        ctx.wardrobeStudioScroll = Math.clamp(ctx.wardrobeStudioScroll, 0, maxScroll);
        int colW = bodyW - (maxScroll > 0 ? 7 : 0);

        RiftUiTextures.enableScissor(g, bodyX, bodyY, bodyX + bodyW, bodyY + bodyH);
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int w = font.width(label) + 10;
        boolean active = ctx.wardrobeStudioTab == tab;
        boolean hov = !ctx.hasOpenOverlay() && ctx.isInRect(mx, my, x, y, w, h);
        if (active) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.bgSelected());
        } else if (hov) {
            RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1, t.inkHover());
        }
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? t.textPrimary() : (hov ? t.textPrimary() : t.textMuted()));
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
                int emotes = storage != null ? storage.getAvailableEmotes().size() : 0;
                yield 74 + Math.max(1, anims) * 20 + 34 + Math.max(1, emotes) * 20 + 24;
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        // 1. Stage Debug Toggles Card
        int dbgH = 42;
        RiftUiTextures.drawRoundedRect(g, x, y, w, dbgH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.studio_stage_tools").getString().toUpperCase(Locale.ROOT),
                x + 6, y + 5, t.textSubtle(), false);
        int bx = x + 6;
        int by = y + 18;
        bx = drawTogglePill(ctx, g, bx, by, 18, Component.translatable("riftcompanion.wardrobe.studio_grid").getString(),
                ctx.wardrobeStudioGrid, clipTop, clipBot, mx, my, () -> ctx.wardrobeStudioGrid = !ctx.wardrobeStudioGrid);
        drawTogglePill(ctx, g, bx + 4, by, 18, Component.translatable("riftcompanion.wardrobe.studio_spin").getString(),
                ctx.wardrobeAutoSpin, clipTop, clipBot, mx, my, () -> ctx.wardrobeAutoSpin = !ctx.wardrobeAutoSpin);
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
        RiftUiTextures.drawRoundedRect(g, x, y, w, cardH, 2, t.bgRecessed());
        g.text(font, "rift_wardrobe/", x + 6, y + 6, t.textMuted(), false);
        String hotLbl = "● hot-reload";
        g.text(font, hotLbl, x + w - font.width(hotLbl) - 6, y + 6, t.toneInfo(), false);

        int ry = y + 20;
        if (locals.isEmpty() && errs.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_local"),
                    x + 6, ry + 4, t.textSubtle(), false);
        } else {
            WardrobeAsset current = resolveInspectedAsset(ctx, storage);
            for (WardrobeAsset a : locals) {
                boolean selected = current != null && current.id().equals(a.id());
                boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x + 5, ry, w - 10, 18);
                RiftUiTextures.drawRoundedRect(g, x + 5, ry, w - 10, 18, 1,
                        selected ? t.bgSelected() : (hov ? t.bgCardHover() : t.bgCard()));
                String fname = a.sourceFile() != null ? a.sourceFile().getFileName().toString() : a.displayName();
                String kindTag = a.kind() == WardrobeAsset.Kind.AVATAR ? "model" : a.slot();
                int tagW = font.width(kindTag);
                g.text(font, font.plainSubstrByWidth(fname, w - tagW - 28), x + 10, RiftUiTextures.centerTextY(ry, 18),
                        selected ? t.textPrimary() : t.textSecondary(), false);
                g.text(font, kindTag, x + w - tagW - 10, RiftUiTextures.centerTextY(ry, 18), t.textSubtle(), false);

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
                RiftUiTextures.drawRoundedPanel(g, x + 5, ry, w - 10, 25, 1, t.bgCard(),
                        RiftUiTextures.withAlpha(t.toneWarnIcon(), 0x88));
                g.text(font, font.plainSubstrByWidth("! " + err.fileName(), w - 18), x + 9, ry + 3, t.toneWarn(), false);
                g.text(font, font.plainSubstrByWidth(err.message(), w - 18), x + 9, ry + 14, t.textMuted(), false);
                ry += 28;
            }
        }
    }

    private static void renderStudioInspectorTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage, WardrobeAsset asset,
            int x, int y, int w, int clipTop, int clipBot, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        int cxScore = WardrobeStorage.computeComplexity(asset);
        float pct = Math.min(1.0F, cxScore / (float) STUDIO_COMPLEXITY_BUDGET);
        int barColor = cxScore > STUDIO_COMPLEXITY_BUDGET ? t.toneDangerIcon()
                : (cxScore > STUDIO_COMPLEXITY_BUDGET * 0.75 ? t.toneWarnIcon() : t.accent());

        int statCardH = 74;
        RiftUiTextures.drawRoundedRect(g, x, y, w, statCardH, 2, t.bgRecessed());
        String name = asset != null ? asset.displayName() : Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();
        g.text(font, font.plainSubstrByWidth(name, w - 90), x + 6, y + 6, t.textPrimary(), false);
        String cxStr = cxScore + " / " + STUDIO_COMPLEXITY_BUDGET + " cx";
        g.text(font, cxStr, x + w - font.width(cxStr) - 6, y + 6, barColor, false);

        // Progress track
        RiftUiTextures.drawRoundedRect(g, x + 6, y + 19, w - 12, 6, 1, t.bgControl());
        int fillW = Math.round((w - 14) * pct);
        if (fillW > 0) RiftUiTextures.drawRoundedRect(g, x + 7, y + 20, fillW, 4, 1, barColor);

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
            RiftUiTextures.drawRoundedRect(g, cx, cy, cellW, 36, 1, t.bgCard());
            RiftUiTextures.drawCenteredText(g, font, cells[i][0], cx + cellW / 2, cy + 7, t.textPrimary());
            RiftUiTextures.drawCenteredText(g, font, font.plainSubstrByWidth(cells[i][1], cellW - 4), cx + cellW / 2, cy + 21, t.textSubtle());
        }
        y += statCardH + 6;

        // Vanilla Body Parts Mask Editor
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
        RiftUiTextures.drawRoundedRect(g, x, y, w, maskCardH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.vanilla_parts_header"),
                x + 6, y + 6, t.textSubtle(), false);
        if (storage != null && storage.hasManualMaskOverride()) {
            String resetLbl = Component.translatable("riftcompanion.wardrobe.reset_parts").getString();
            int rw = font.width(resetLbl);
            int rx = x + w - rw - 6;
            boolean rHov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, rx - 2, y + 4, rw + 4, 12);
            g.text(font, resetLbl, rx, y + 6, rHov ? t.textPrimary() : t.textSecondary(), false);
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
            RiftUiTextures.drawRoundedRect(g, px, py, colW, 17, 1,
                    visible ? (hov ? t.bgSelected() : t.bgCard()) : (hov ? t.bgCardHover() : t.bgPanel()));
            RiftUiTextures.drawDot(g, px + 5, py + 6, 4, visible ? t.accent() : t.textSubtle());
            g.text(font, font.plainSubstrByWidth(Component.translatable(pr.key()).getString(), colW - 36),
                    px + 13, RiftUiTextures.centerTextY(py, 17),
                    visible ? t.textPrimary() : t.textMuted(), false);
            String stTxt = visible ? "on" : "off";
            g.text(font, stTxt, px + colW - font.width(stTxt) - 5, RiftUiTextures.centerTextY(py, 17),
                    visible ? t.textPrimary() : t.textSubtle(), false);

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

    private static AvatarAnimator stageAnimator() {
        var registry = RiftCompanionClient.getAvatarAnimators();
        return registry != null ? registry.getOrCreate("__wardrobe_stage__") : null;
    }

    private static String emoteLabel(WardrobeStorage.EmoteEntry entry) {
        return entry.translationKey() != null && !entry.translationKey().isBlank()
                ? Component.translatable(entry.translationKey()).getString()
                : entry.def().displayName();
    }

    private static void toggleEmotePreview(HubContext ctx, WardrobeStorage storage, WardrobeStorage.EmoteEntry entry) {
        AvatarAnimator stage = stageAnimator();
        if (stage == null) return;
        if (entry.def().id().equals(stage.getActiveEmoteId())) {
            stage.stopEmote();
        } else {
            // Moving preview poses cancel full-body emotes. Start on a stationary stage.
            ctx.wardrobePose = "idle";
            storage.setManualAnimation(null, 0.0);
            stage.playEmote(entry.def(), entry.clip(), System.currentTimeMillis());
        }
    }

    private static void renderStudioAnimsTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeStorage storage,
            int x, int y, int w, int clipTop, int clipBot, int mx, int my
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        int poseCardH = 44;
        RiftUiTextures.drawRoundedRect(g, x, y, w, poseCardH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.pose_header"),
                x + 6, y + 6, t.textSubtle(), false);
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

        List<String> anims = storage != null ? storage.getAvailableAnimations() : List.of();
        int clipCardH = 22 + Math.max(1, anims.size()) * 20 + 6;
        RiftUiTextures.drawRoundedRect(g, x, y, w, clipCardH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.anims_header"),
                x + 6, y + 6, t.textSubtle(), false);
        int ay = y + 20;
        if (anims.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_anims"),
                    x + 6, ay + 4, t.textSubtle(), false);
        } else {
            for (String anim : anims) {
                boolean active = anim.equalsIgnoreCase(activeManual);
                boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x + 5, ay, w - 10, 18);
                RiftUiTextures.drawRoundedRect(g, x + 5, ay, w - 10, 18, 1,
                        active ? t.bgSelected() : (hov ? t.bgCardHover() : t.bgCard()));
                RiftIcons.drawCentered(g, active ? RiftIcons.Icon.CHECK : RiftIcons.Icon.PLAY,
                        x + 7, ay + 3, 12, 12, active ? t.accent() : t.textMuted());
                g.text(font, font.plainSubstrByWidth(anim, w - 34), x + 22, RiftUiTextures.centerTextY(ay, 18),
                        active ? t.textPrimary() : t.textSecondary(), false);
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
        y += clipCardH + 6;

        // Playable Emotes preview (tests built-in & custom emotes right on the 3D Wardrobe Stage!)
        List<WardrobeStorage.EmoteEntry> emotes = storage != null ? storage.getAvailableEmotes() : List.of();
        AvatarAnimator stageAnim = stageAnimator();
        String activeEmoteId = stageAnim != null ? stageAnim.getActiveEmoteId() : null;
        int emoteCardH = 22 + Math.max(1, emotes.size()) * 20 + 6;
        RiftUiTextures.drawRoundedRect(g, x, y, w, emoteCardH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.emotes_header"),
                x + 6, y + 6, t.textSubtle(), false);
        int ey = y + 20;
        for (WardrobeStorage.EmoteEntry entry : emotes) {
            boolean active = entry.def().id().equals(activeEmoteId);
            boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x + 5, ey, w - 10, 18);
            RiftUiTextures.drawRoundedRect(g, x + 5, ey, w - 10, 18, 1,
                    active ? t.bgSelected() : (hov ? t.bgCardHover() : t.bgCard()));
            RiftIcons.drawCentered(g, active ? RiftIcons.Icon.CHECK : RiftIcons.Icon.SMILE,
                    x + 7, ey + 3, 12, 12, active ? t.accent() : t.textMuted());
            String label = emoteLabel(entry);
            g.text(font, font.plainSubstrByWidth(label, w - 34), x + 22, RiftUiTextures.centerTextY(ey, 18),
                    active ? t.textPrimary() : t.textSecondary(), false);
            int hTop = Math.max(ey, clipTop);
            int hBot = Math.min(ey + 18, clipBot);
            if (hBot > hTop) {
                ctx.dynamicHitRects.add(new HubContext.HitRect(x + 5, hTop, w - 10, hBot - hTop, () -> {
                    ctx.playClick();
                    toggleEmotePreview(ctx, storage, entry);
                }));
            }
            ey += 20;
        }
    }

    private static void renderStudioBonesTab(
            HubContext ctx, GuiGraphicsExtractor g, WardrobeAsset asset,
            int x, int y, int w, int clipTop, int clipBot
    ) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        int metaH = 60;
        RiftUiTextures.drawRoundedRect(g, x, y, w, metaH, 2, t.bgRecessed());
        g.text(font, "MANIFEST / ASSET", x + 6, y + 6, t.textSubtle(), false);
        String kindStr = asset != null ? asset.kind().name() : "VANILLA";
        String slotStr = asset != null ? asset.slot() : "player";
        String authorStr = (asset != null && asset.manifest() != null && !asset.manifest().author().isBlank())
                ? asset.manifest().author() : (asset != null && asset.builtIn() ? "Rift" : "Local");
        g.text(font, "kind: " + kindStr + "   slot: " + slotStr, x + 6, y + 22, t.textPrimary(), false);
        g.text(font, "author: " + authorStr + "   1st-person arm: "
                + (asset != null && asset.manifest().firstPersonArm() ? "on" : "off"),
                x + 6, y + 36, t.textMuted(), false);
        y += metaH + 6;

        Set<VanillaBone> bones = WardrobeStorage.collectBoundBones(asset);
        int boneCardH = 22 + Math.max(1, bones.size()) * 17 + 6;
        RiftUiTextures.drawRoundedRect(g, x, y, w, boneCardH, 2, t.bgRecessed());
        g.text(font, Component.translatable("riftcompanion.wardrobe.studio_bound_bones").getString().toUpperCase(Locale.ROOT),
                x + 6, y + 6, t.textSubtle(), false);
        int by = y + 20;
        if (bones.isEmpty()) {
            g.text(font, Component.translatable("riftcompanion.wardrobe.studio_no_bones"),
                    x + 6, by + 3, t.textSubtle(), false);
        } else {
            for (VanillaBone b : bones) {
                RiftUiTextures.drawDot(g, x + 8, by + 5, 4, t.accent());
                g.text(font, b.name(), x + 16, by + 3, t.textPrimary(), false);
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
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        int w = font.width(label) + 12;
        boolean hov = !ctx.hasOpenOverlay() && my >= clipTop && my < clipBot && ctx.isInRect(mx, my, x, y, w, h);
        RiftUiTextures.drawRoundedRect(g, x, y, w, h, 1,
                active ? t.bgSelected() : (hov ? t.bgCardHover() : t.bgCard()));
        RiftUiTextures.drawCenteredText(g, font, label, x + w / 2, RiftUiTextures.centerTextY(y, h),
                active ? t.textPrimary() : (hov ? t.textPrimary() : t.textSecondary()));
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

    // ---- Right Island: 3D Stage Backdrop ----

    private static void renderRightIslandBase(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        int pad = 6;
        ctx.wardrobeStageX = ctx.wardrobeRightX + pad;
        ctx.wardrobeStageY = ctx.islandY + pad;
        ctx.wardrobeStageW = ctx.wardrobeRightW - pad * 2;
        ctx.wardrobeStageH = Math.max(120, ctx.islandH - pad * 2);

        RiftUiTextures.drawRoundedRect(g, ctx.wardrobeStageX, ctx.wardrobeStageY, ctx.wardrobeStageW, ctx.wardrobeStageH, 2, t.bgRecessed());

        if (ctx.wardrobeStudioGrid) {
            int step = 16;
            int gridColor = t.inkSubtle();
            for (int gx = ctx.wardrobeStageX + step; gx < ctx.wardrobeStageX + ctx.wardrobeStageW; gx += step) {
                RiftUiTextures.drawRect(g, gx, ctx.wardrobeStageY + 1, 1, ctx.wardrobeStageH - 2, gridColor);
            }
            for (int gy = ctx.wardrobeStageY + step; gy < ctx.wardrobeStageY + ctx.wardrobeStageH; gy += step) {
                RiftUiTextures.drawRect(g, ctx.wardrobeStageX + 1, gy, ctx.wardrobeStageW - 2, 1, gridColor);
            }
        }
    }

    // ==================== PHASE 2: 3D PIP SUBMISSIONS (RAW GUI COORDS) ====================

    static void submitGallery3D(HubContext ctx, GuiGraphicsExtractor g) {
        if (ctx.mc() == null || FRAME_GALLERY_ENTRIES.isEmpty()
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

        boolean slim = skin.model() == PlayerModelType.SLIM;
        double lifeTimeSec = (System.currentTimeMillis() - ctx.wardrobeOpenedMs) / 1000.0;
        PlayerSnapshot snap = PlayerSnapshot.preview(lifeTimeSec, ctx.wardrobePose, slim);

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
                    if (hoveredCos.isPet()) {
                        previewCosmetics.removeIf(WardrobeAsset::isPet);
                        previewCosmetics.add(hoveredCos);
                    } else if (!previewCosmetics.removeIf(c -> c.id().equals(hoveredCos.id()))) {
                        previewCosmetics.add(hoveredCos);
                    }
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

        // Fit a shoulder companion and leave room for its sidestep during a dance.
        boolean hasPet = previewCosmetics.stream().anyMatch(WardrobeAsset::isPet);
        boolean emotes = ctx.wardrobeTab == HubContext.WardrobeTab.EMOTES;
        float widthInBlocks = hasPet ? (emotes ? 3.8F : 2.55F) : (emotes ? 2.5F : 1.8125F);
        float finalScale = Math.min(0.68F * rawH / 2.125F, rawW / widthInBlocks) * ctx.wardrobeZoom;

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
        renderCatalogCardForegrounds(ctx, g, mx, my);
        renderStageOverlay(ctx, g, mx, my);
    }

    private static void renderCatalogCardForegrounds(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();

        RiftUiTextures.enableScissor(g, frameGridX, frameGridY, frameGridX + frameGridW, frameGridY + frameGridH);

        for (CardOverlay card : FRAME_CARD_OVERLAYS) {
            int cx = card.x();
            int cy = card.y();
            int cw = card.w();
            int ch = card.h();

            // Opaque label footer bar (cleanly masks any 3D thumbnail geometry below CARD_THUMB_H)
            int footerY = cy + CARD_THUMB_H;
            int footerBg = card.equipped() ? t.bgSelected() : (card.hovered() ? t.bgCardHover() : t.bgCard());
            RiftUiTextures.drawRect(g, cx, footerY, cw, CARD_FOOTER_H - 1, footerBg);
            RiftUiTextures.drawRect(g, cx + 1, cy + ch - 1, cw - 2, 1, footerBg);
            RiftUiTextures.drawCornerNotches(g, cx, cy, cw, ch, 2, t.bgPanel());

            // Subtle border only on equipped cards (otherwise borderless tonal)
            if (card.equipped()) {
                RiftUiTextures.drawRoundedOutline(g, cx, cy, cw, ch, 2, t.borderStrong());
            } else if (card.hovered()) {
                RiftUiTextures.drawRoundedOutline(g, cx, cy, cw, ch, 2, t.borderSubtle());
            }

            // Top-left equipped checkmark badge (monochrome neutral accent)
            if (card.equipped()) {
                RiftUiTextures.drawRoundedRect(g, cx + 3, cy + 3, 12, 12, 1, t.accent());
                RiftIcons.drawCentered(g, RiftIcons.Icon.CHECK, cx + 3, cy + 3, 12, 12, t.onAccent());
            }

            // Top-right format/slot tag or hover delete button on Saved Look
            if (card.deletableLookId() != null && card.hovered()) {
                int delSize = 13;
                int delX = cx + cw - delSize - 3;
                int delY = cy + 3;
                boolean delHov = ctx.isInRect(mx, my, delX, delY, delSize, delSize);
                RiftUiTextures.drawRoundedRect(g, delX, delY, delSize, delSize, 1,
                        delHov ? t.danger() : RiftUiTextures.withAlpha(t.bgElevated(), 0xE0));
                RiftIcons.drawCompactCentered(g, RiftIcons.Icon.CLOSE, delX, delY, delSize, delSize,
                        delHov ? t.onDanger() : t.textPrimary());
            } else if (card.topRightTag() != null && !card.topRightTag().isBlank()) {
                int tw = font.width(card.topRightTag()) + 6;
                int tx = cx + cw - tw - 3;
                int ty = cy + 3;
                RiftUiTextures.drawRoundedRect(g, tx, ty, tw, 11, 1, RiftUiTextures.withAlpha(t.bgElevated(), 0xCC));
                g.text(font, card.topRightTag(), tx + 3, ty + 2, t.textMuted(), false);
            }

            // Footer title + subtitle
            int textMaxW = Math.max(16, cw - 8);
            g.text(font, font.plainSubstrByWidth(card.title(), textMaxW), cx + 4, footerY + 3,
                    (card.equipped() || card.hovered()) ? t.textPrimary() : t.textSecondary(), false);
            if (card.subtitle() != null && !card.subtitle().isBlank()) {
                g.text(font, font.plainSubstrByWidth(card.subtitle(), textMaxW), cx + 4, footerY + 13,
                        card.equipped() ? t.textSecondary() : t.textSubtle(), false);
            }
        }

        g.disableScissor();

        ctx.drawDraggableScrollbar(g, "wardrobe_catalog",
                frameGridX + frameGridW - 3, frameGridY, frameGridH,
                ctx.wardrobeScroll, frameGridMaxScroll, frameGridContentH, mx, my,
                val -> ctx.wardrobeScroll = val);
    }

    private static void renderStageOverlay(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        RiftTheme t = ctx.theme();
        Font font = ctx.font();
        boolean overlayOpen = ctx.hasOpenOverlay();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();

        int sx = ctx.wardrobeStageX;
        int sy = ctx.wardrobeStageY;
        int sw = ctx.wardrobeStageW;

        boolean isPreviewing = ctx.wardrobeHoveredModelId != null
                || ctx.wardrobeHoveredCosmeticId != null
                || ctx.wardrobeHoveredLookId != null;

        WardrobeAsset shownAvatar = storage != null ? storage.getActiveAvatar() : null;
        if (ctx.wardrobeHoveredModelId != null && storage != null) {
            shownAvatar = VANILLA_PREVIEW_SENTINEL.equals(ctx.wardrobeHoveredModelId)
                    ? null : storage.findById(ctx.wardrobeHoveredModelId);
        }
        int cosCount = storage != null ? storage.getEquippedCosmeticsCount() : 0;
        String title = shownAvatar != null
                ? shownAvatar.displayName()
                : Component.translatable("riftcompanion.wardrobe.vanilla_model").getString();

        String prevLbl = isPreviewing
                ? Component.translatable("riftcompanion.wardrobe.preview_badge").getString()
                : null;
        int prevBadgeReserve = prevLbl != null ? font.width(prevLbl) + 15 : 0;

        int tx = sx + 8;
        int ty = sy + 8;
        int titleMaxW = Math.max(40, sw - 60 - prevBadgeReserve);
        String clippedTitle = font.plainSubstrByWidth(title, titleMaxW);
        g.text(font, clippedTitle, tx, ty, t.textPrimary(), false);

        if (isPreviewing && prevLbl != null) {
            int bx = tx + font.width(clippedTitle) + 5;
            RiftUiTextures.drawTag(g, font, prevLbl, bx, ty - 2, 12,
                    t.bgControl(), 0, t.textMuted());
        } else if (cosCount > 0) {
            String badge = "+" + cosCount;
            int bx = tx + font.width(clippedTitle) + 4;
            RiftUiTextures.drawTag(g, font, badge, bx, ty - 2, 12, t.bgControl(), 0, t.textSecondary());
        }

        if (!isPreviewing && storage != null && !storage.getRecentErrors().isEmpty()) {
            WardrobeStorage.LoadError firstErr = storage.getRecentErrors().get(0);
            String errTxt = "! " + firstErr.fileName();
            g.text(font, font.plainSubstrByWidth(errTxt, sw - 60), tx, ty + 12, t.toneWarn(), false);
            if (!overlayOpen && ctx.isInRect(mx, my, tx, ty + 11, Math.min(sw - 60, font.width(errTxt) + 4), 10)) {
                ctx.pendingTooltip = Component.literal(firstErr.fileName() + ": " + firstErr.message());
            }
        }

        // Top-right minimal square controls: [Play/Pose] [More/Layers]
        int btnSize = 18;
        int btnY = sy + 6;
        int moreX = sx + sw - btnSize - 6;
        int poseX = moreX - btnSize - 3;

        String manualAnim = storage != null ? storage.getManualAnimationName() : null;
        boolean poseActive = ctx.wardrobePosePopoverOpen
                || !"idle".equals(ctx.wardrobePose)
                || (manualAnim != null && !manualAnim.isBlank());
        boolean poseHov = !overlayOpen && ctx.isInRect(mx, my, poseX, btnY, btnSize, btnSize);
        RiftUiTextures.drawRoundedRect(g, poseX, btnY, btnSize, btnSize, 1,
                ctx.wardrobePosePopoverOpen ? t.bgSelected() : (poseHov ? t.bgControlHover() : t.bgControl()));
        RiftIcons.drawCentered(g, RiftIcons.Icon.PLAY, poseX, btnY, btnSize, btnSize,
                poseActive ? t.textPrimary() : (poseHov ? t.textPrimary() : t.textSecondary()));
        if (poseHov) ctx.pendingTooltip = Component.translatable("riftcompanion.wardrobe.pose_tooltip");
        ctx.dynamicHitRects.add(new HubContext.HitRect(poseX, btnY, btnSize, btnSize, () -> {
            ctx.playClick();
            boolean next = !ctx.wardrobePosePopoverOpen;
            ctx.closePopovers();
            ctx.wardrobePosePopoverOpen = next;
        }));

        boolean hasCustomMask = storage != null && storage.hasManualMaskOverride();
        boolean moreHov = !overlayOpen && ctx.isInRect(mx, my, moreX, btnY, btnSize, btnSize);
        RiftUiTextures.drawRoundedRect(g, moreX, btnY, btnSize, btnSize, 1,
                ctx.wardrobeLayersPopoverOpen ? t.bgSelected() : (moreHov ? t.bgControlHover() : t.bgControl()));
        RiftIcons.drawCentered(g, RiftIcons.Icon.MORE, moreX, btnY, btnSize, btnSize,
                (ctx.wardrobeLayersPopoverOpen || hasCustomMask) ? t.textPrimary()
                        : (moreHov ? t.textPrimary() : t.textSecondary()));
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

    private static CosmeticFraming framingForSlot(WardrobeAsset asset) {
        if (asset.isPet() && asset.manifest().localOrigin()
                && asset.manifest().resolveDefaultBone(asset.kind()) == VanillaBone.ROOT) {
            return new CosmeticFraming(VanillaPartMask.ALL_BODY, 16.0F, 2.45F, 0.0F);
        }
        String rawSlot = asset.slot();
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
        openFolder(ctx, storage.rootDir());
    }

    private static void openFolder(HubContext ctx, Path dir) {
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
            case "pet" -> Component.translatable("riftcompanion.wardrobe.slot_pet").getString();
            case "arm" -> Component.translatable("riftcompanion.wardrobe.slot_arm").getString();
            default -> slot;
        };
    }
}
