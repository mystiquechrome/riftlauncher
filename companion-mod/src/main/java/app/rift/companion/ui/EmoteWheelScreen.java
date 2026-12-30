package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.BoneMask;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;

import java.util.List;

/**
 * In-game radial emote wheel (default key: {@code B}) styled in Rift's soft-graphite aesthetic.
 * Displays custom emotes from the player's equipped {@code .bbmodel} / {@code avatar.json}
 * alongside built-in starter emotes, supports number hotkeys (1–8), paging, and instant stop.
 */
public final class EmoteWheelScreen extends Screen {
    private static final int PAGE_SIZE = 8;
    private static final float RING_RADIUS = 88.0F;
    private static final float CENTER_RADIUS = 30.0F;
    private static final int CARD_W = 86;
    private static final int CARD_H = 28;

    private final List<WardrobeStorage.EmoteEntry> emotes;
    private int page = 0;
    private int hoveredSlot = -1;
    private boolean hoveredCenter = false;

    public EmoteWheelScreen() {
        super(Component.translatable("riftcompanion.emote.wheel_title"));
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        this.emotes = storage != null ? storage.getAvailableEmotes() : List.of();
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    @Override
    public void extractBackground(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        // Subtle dim scrim so the live 3D character stays clearly visible behind the wheel
        g.fill(0, 0, this.width, this.height, 0x5A0A0B0D);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        super.extractRenderState(g, mouseX, mouseY, partialTick);

        CompanionConfig cfg = RiftCompanionClient.getConfig();
        CompanionState st = RiftCompanionClient.getState();
        boolean light = cfg != null && cfg.isLightTheme(st);
        RiftTheme t = light ? RiftTheme.LIGHT : RiftTheme.DARK;

        int cx = this.width / 2;
        int cy = this.height / 2;

        int totalPages = Math.max(1, (emotes.size() + PAGE_SIZE - 1) / PAGE_SIZE);
        page = Math.clamp(page, 0, totalPages - 1);
        int startIdx = page * PAGE_SIZE;
        int count = Math.min(PAGE_SIZE, Math.max(0, emotes.size() - startIdx));

        // Hit-test cursor against center hub and radial sectors
        float dx = mouseX - cx;
        float dy = mouseY - cy;
        float dist = (float) Math.hypot(dx, dy);
        hoveredCenter = dist <= CENTER_RADIUS;
        hoveredSlot = -1;

        if (!hoveredCenter && count > 0 && dist <= RING_RADIUS + 66.0F) {
            double angle = Math.atan2(dy, dx) + Math.PI * 0.5; // 0 = top (12 o'clock)
            if (angle < 0) angle += Math.PI * 2.0;
            double sector = (Math.PI * 2.0) / count;
            int idx = (int) Math.floor((angle + sector * 0.5) / sector) % count;
            if (idx >= 0 && idx < count) {
                hoveredSlot = idx;
            }
        }

        AvatarAnimator localAnimator = getLocalAnimator();
        String activeEmoteId = localAnimator != null ? localAnimator.getActiveEmoteId() : null;

        // Draw subtle guide ring dots around the wheel
        int guideColor = RiftUiTextures.withAlpha(t.borderStrong(), 0x88);
        for (int i = 0; i < 36; i++) {
            double a = (i / 36.0) * Math.PI * 2.0;
            int rx = cx + (int) Math.round(Math.cos(a) * RING_RADIUS);
            int ry = cy + (int) Math.round(Math.sin(a) * RING_RADIUS);
            g.fill(rx, ry, rx + 1, ry + 1, guideColor);
        }

        // Draw radial emote cards
        for (int i = 0; i < count; i++) {
            WardrobeStorage.EmoteEntry entry = emotes.get(startIdx + i);
            double theta = -Math.PI * 0.5 + (i * Math.PI * 2.0) / count;
            int px = cx + (int) Math.round(Math.cos(theta) * RING_RADIUS) - CARD_W / 2;
            int py = cy + (int) Math.round(Math.sin(theta) * RING_RADIUS) - CARD_H / 2;

            boolean isHovered = i == hoveredSlot;
            boolean isActive = activeEmoteId != null && activeEmoteId.equals(entry.def().id());

            int bg = isHovered ? t.bgSelected() : (isActive ? t.bgCardHover() : t.bgPanel());
            int border = isHovered ? t.accent() : (isActive ? t.accent() : t.borderDefault());
            RiftUiTextures.drawRoundedPanel(g, px, py, CARD_W, CARD_H, 2, bg, border);

            // Number hotkey badge [1..8]
            String numStr = String.valueOf(i + 1);
            g.text(this.font, numStr, px + 5, py + 4, isHovered ? t.accent() : t.textSubtle(), false);

            // Emote name
            String label = resolveLabel(entry);
            String clipped = this.font.plainSubstrByWidth(label, CARD_W - 22);
            g.text(this.font, clipped, px + 15, py + 4,
                    (isHovered || isActive) ? t.textPrimary() : t.textSecondary(), false);

            // Compact subtitle tag (upper-body / sync / interactive / custom)
            String sub = resolveMetaTag(entry);
            g.text(this.font, this.font.plainSubstrByWidth(sub, CARD_W - 12), px + 6, py + 16,
                    isActive ? t.accent() : t.textSubtle(), false);
        }

        // Draw center hub
        int hubSize = (int) (CENTER_RADIUS * 2);
        int hx = cx - hubSize / 2;
        int hy = cy - hubSize / 2;
        boolean canStop = activeEmoteId != null;
        int hubBg = (hoveredCenter && canStop) ? t.bgCardHover() : t.bgElevated();
        int hubBorder = (hoveredCenter && canStop) ? t.toneDangerIcon() : t.borderDefault();
        RiftUiTextures.drawRoundedPanel(g, hx, hy, hubSize, hubSize, 3, hubBg, hubBorder);

        if (hoveredSlot >= 0 && startIdx + hoveredSlot < emotes.size()) {
            WardrobeStorage.EmoteEntry hov = emotes.get(startIdx + hoveredSlot);
            String lbl = this.font.plainSubstrByWidth(resolveLabel(hov), hubSize - 8);
            RiftUiTextures.drawCenteredText(g, this.font, lbl, cx, cy - 8, t.textPrimary());
            String tag = this.font.plainSubstrByWidth(resolveMetaTag(hov), hubSize - 8);
            RiftUiTextures.drawCenteredText(g, this.font, tag, cx, cy + 3, t.textSubtle());
        } else if (canStop) {
            String stopLbl = Component.translatable("riftcompanion.emote.stop").getString();
            RiftUiTextures.drawCenteredText(g, this.font, stopLbl, cx, cy - 4,
                    hoveredCenter ? t.toneDanger() : t.textPrimary());
        } else {
            String title = Component.translatable("riftcompanion.emote.wheel_short").getString();
            RiftUiTextures.drawCenteredText(g, this.font, title, cx, cy - 4, t.textMuted());
        }

        // Bottom hint bar
        String hint = totalPages > 1
                ? Component.translatable("riftcompanion.emote.wheel_hint_pages", page + 1, totalPages).getString()
                : Component.translatable("riftcompanion.emote.wheel_hint").getString();
        int hintW = this.font.width(hint) + 14;
        int hintX = cx - hintW / 2;
        int hintY = cy + (int) RING_RADIUS + CARD_H / 2 + 12;
        if (hintY + 16 < this.height) {
            RiftUiTextures.drawRoundedRect(g, hintX, hintY, hintW, 15, 2, RiftUiTextures.withAlpha(t.bgElevated(), 0xD8));
            RiftUiTextures.drawCenteredText(g, this.font, hint, cx, hintY + 4, t.textMuted());
        }
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent event, boolean isDoubleClick) {
        if (event.button() == InputConstants.MOUSE_BUTTON_LEFT) {
            if (hoveredCenter) {
                RiftCompanionClient.stopLocalEmote();
                onClose();
                return true;
            }
            if (hoveredSlot >= 0) {
                triggerSlot(hoveredSlot);
                return true;
            }
        } else if (event.button() == InputConstants.MOUSE_BUTTON_RIGHT) {
            onClose();
            return true;
        }
        return super.mouseClicked(event, isDoubleClick);
    }

    @Override
    public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
        int totalPages = Math.max(1, (emotes.size() + PAGE_SIZE - 1) / PAGE_SIZE);
        if (totalPages > 1) {
            page = Math.floorMod(page + (scrollY < 0 ? 1 : -1), totalPages);
            return true;
        }
        return super.mouseScrolled(mouseX, mouseY, scrollX, scrollY);
    }

    @Override
    public boolean keyPressed(KeyEvent event) {
        int key = event.key();
        if (key == InputConstants.KEY_ESCAPE || RiftCompanionClient.isEmoteWheelKey(event)) {
            onClose();
            return true;
        }
        // Quick number triggers 1..8
        if (key >= InputConstants.KEY_1 && key <= InputConstants.KEY_8) {
            int slot = key - InputConstants.KEY_1;
            if (triggerSlot(slot)) return true;
        }
        if (key == InputConstants.KEY_X || key == InputConstants.KEY_BACKSPACE) {
            RiftCompanionClient.stopLocalEmote();
            onClose();
            return true;
        }
        return super.keyPressed(event);
    }

    private boolean triggerSlot(int slotIndex) {
        int idx = page * PAGE_SIZE + slotIndex;
        if (idx < 0 || idx >= emotes.size()) return false;
        RiftCompanionClient.playLocalEmote(emotes.get(idx));
        onClose();
        return true;
    }

    private static AvatarAnimator getLocalAnimator() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || RiftCompanionClient.getAvatarAnimators() == null) return null;
        return RiftCompanionClient.getAvatarAnimators().find(
                app.rift.companion.avatar.core.RemoteAvatarRegistry.normalizeUuid(mc.player.getUUID().toString())
        );
    }

    private static String resolveLabel(WardrobeStorage.EmoteEntry entry) {
        if (entry.translationKey() != null && !entry.translationKey().isBlank()) {
            return Component.translatable(entry.translationKey()).getString();
        }
        return entry.def().displayName();
    }

    private static String resolveMetaTag(WardrobeStorage.EmoteEntry entry) {
        if (entry.def().isInteractive()) {
            return Component.translatable("riftcompanion.emote.tag_interactive").getString();
        }
        if (entry.def().syncPhase()) {
            return Component.translatable("riftcompanion.emote.tag_sync").getString();
        }
        if (!entry.def().cancelOnMove() || !entry.def().mask().isAll()) {
            return Component.translatable("riftcompanion.emote.tag_move").getString();
        }
        if (!entry.builtIn()) {
            return Component.translatable("riftcompanion.emote.tag_custom").getString();
        }
        return entry.def().loop()
                ? Component.translatable("riftcompanion.emote.tag_loop").getString()
                : Component.translatable("riftcompanion.emote.tag_once").getString();
    }
}
