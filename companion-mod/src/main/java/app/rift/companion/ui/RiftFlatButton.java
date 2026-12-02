package app.rift.companion.ui;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractButton;
import net.minecraft.client.gui.narration.NarrationElementOutput;
import net.minecraft.client.input.InputWithModifiers;
import net.minecraft.network.chat.Component;

import java.util.function.IntSupplier;

/**
 * Clean square Rift Launcher-style button adapted for Minecraft.
 */
public final class RiftFlatButton extends AbstractButton {
    public enum Variant {
        PRIMARY,
        SURFACE,
        GHOST,
        DANGER,
        TITLE_RIFT
    }

    private final Variant variant;
    private final Runnable onPressAction;
    private final IntSupplier accentSupplier;
    private final IntSupplier badgeCountSupplier;

    public RiftFlatButton(
            int x,
            int y,
            int width,
            int height,
            Component label,
            Variant variant,
            IntSupplier accentSupplier,
            Runnable onPressAction
    ) {
        this(x, y, width, height, label, variant, accentSupplier, () -> 0, onPressAction);
    }

    public RiftFlatButton(
            int x,
            int y,
            int width,
            int height,
            Component label,
            Variant variant,
            IntSupplier accentSupplier,
            IntSupplier badgeCountSupplier,
            Runnable onPressAction
    ) {
        super(x, y, width, height, label);
        this.variant = variant;
        this.accentSupplier = accentSupplier;
        this.badgeCountSupplier = badgeCountSupplier;
        this.onPressAction = onPressAction;
    }

    @Override
    public void onPress(InputWithModifiers input) {
        if (onPressAction != null) {
            onPressAction.run();
        }
    }

    @Override
    protected void extractContents(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        int x = this.getX();
        int y = this.getY();
        int w = this.getWidth();
        int h = this.getHeight();
        boolean hovered = this.isHoveredOrFocused();
        boolean active = this.isActive();
        int accent = accentSupplier != null ? accentSupplier.getAsInt() : 0xFFCFE391;
        Font font = Minecraft.getInstance().font;

        if (variant == Variant.TITLE_RIFT) {
            int bg = hovered ? RiftUiTextures.BG_SELECTED : 0xF0212121;
            int border = hovered ? RiftUiTextures.withAlpha(accent, 0xCC) : RiftUiTextures.BORDER_DEFAULT;
            RiftUiTextures.drawPanel(g, x, y, w, h, bg, border);

            int badgeCount = badgeCountSupplier != null ? badgeCountSupplier.getAsInt() : 0;
            int iconSize = 11;
            int logoX = x + 7;
            int logoY = y + (h - iconSize) / 2;
            RiftIcons.draw(g, RiftIcons.Icon.RIFT_LOGO, logoX, logoY, iconSize, accent);

            int textX = logoX + iconSize + 5;
            g.text(font, this.getMessage(), textX, y + (h - 7) / 2, RiftUiTextures.TEXT_PRIMARY, false);

            if (badgeCount > 0) {
                String count = badgeCount > 99 ? "99+" : String.valueOf(badgeCount);
                int bw = Math.max(12, font.width(count) + 5);
                int bh = 11;
                int bx = x + w - bw - 4;
                int by = y + (h - bh) / 2;
                RiftUiTextures.drawRect(g, bx, by, bw, bh, accent);
                g.centeredText(font, count, bx + bw / 2, by + 2, RiftUiTextures.contrastText(accent));
            }
            return;
        }

        int bg;
        int border;
        int textColor;

        switch (variant) {
            case PRIMARY -> {
                if (!active) {
                    bg = RiftUiTextures.BG_CONTROL_DIS;
                    border = RiftUiTextures.BORDER_SUBTLE;
                    textColor = RiftUiTextures.TEXT_SUBTLE;
                } else {
                    bg = hovered ? RiftUiTextures.brighten(accent, 0.08F) : accent;
                    border = 0;
                    textColor = RiftUiTextures.contrastText(accent);
                }
            }
            case GHOST -> {
                bg = hovered && active ? RiftUiTextures.BG_CONTROL : 0x00000000;
                border = hovered && active ? RiftUiTextures.BORDER_SUBTLE : 0x00000000;
                textColor = !active ? RiftUiTextures.TEXT_SUBTLE : (hovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY);
            }
            case DANGER -> {
                if (!active) {
                    bg = RiftUiTextures.BG_CONTROL_DIS;
                    border = RiftUiTextures.BORDER_SUBTLE;
                    textColor = RiftUiTextures.TEXT_SUBTLE;
                } else {
                    bg = hovered ? RiftUiTextures.COLOR_DANGER_HOV : RiftUiTextures.COLOR_DANGER;
                    border = 0;
                    textColor = RiftUiTextures.TEXT_PRIMARY;
                }
            }
            default -> { // SURFACE
                if (!active) {
                    bg = RiftUiTextures.BG_CONTROL_DIS;
                    border = RiftUiTextures.BORDER_SUBTLE;
                    textColor = RiftUiTextures.TEXT_SUBTLE;
                } else {
                    bg = hovered ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_CONTROL;
                    border = hovered ? RiftUiTextures.BORDER_DEFAULT : RiftUiTextures.BORDER_SUBTLE;
                    textColor = hovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY;
                }
            }
        }

        RiftUiTextures.drawPanel(g, x, y, w, h, bg, border);

        String label = font.plainSubstrByWidth(this.getMessage().getString(), Math.max(8, w - 10));
        int textX = x + (w - font.width(label)) / 2;
        int textY = y + (h - 7) / 2;
        g.text(font, label, textX, textY, textColor, false);
    }

    @Override
    protected void updateWidgetNarration(NarrationElementOutput output) {
        this.defaultButtonNarrationText(output);
    }
}
