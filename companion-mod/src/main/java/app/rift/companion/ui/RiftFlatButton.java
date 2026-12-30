package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractButton;
import net.minecraft.client.gui.narration.NarrationElementOutput;
import net.minecraft.client.input.InputWithModifiers;
import net.minecraft.network.chat.Component;

import java.util.function.IntSupplier;

/**
 * Clean pixel-rounded Rift Launcher-style button adapted for Minecraft.
 */
public final class RiftFlatButton extends AbstractButton {
    public enum Variant {
        PRIMARY,
        PLAY,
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
        CompanionConfig cfg = RiftCompanionClient.getConfig();
        CompanionState st = RiftCompanionClient.getState();
        RiftUiTextures.setLightTheme(cfg != null && cfg.isLightTheme(st));
        RiftTheme t = RiftUiTextures.theme();

        int x = this.getX();
        int y = this.getY();
        int w = this.getWidth();
        int h = this.getHeight();
        boolean hovered = this.isHoveredOrFocused();
        boolean active = this.isActive();
        Font font = Minecraft.getInstance().font;

        if (variant == Variant.TITLE_RIFT) {
            int bg = hovered ? t.bgSelected() : RiftUiTextures.withAlpha(t.bgPanel(), 0xF2);
            int border = hovered ? t.borderStrong() : 0;
            RiftUiTextures.drawRoundedPanel(g, x, y, w, h, 1, bg, border);

            int badgeCount = badgeCountSupplier != null ? badgeCountSupplier.getAsInt() : 0;
            int logoX = x + 6;
            int logoY = y + (h - RiftIcons.SMALL_SIZE) / 2;
            RiftIcons.draw(g, RiftIcons.Icon.RIFT_LOGO, logoX, logoY, t.textPrimary());

            int textX = logoX + RiftIcons.SMALL_SIZE + 4;
            RiftUiTextures.drawTextCenteredY(g, font, this.getMessage(), textX, y, h, t.textPrimary());

            if (badgeCount > 0) {
                String count = badgeCount > 99 ? "99+" : String.valueOf(badgeCount);
                int bw = Math.max(13, font.width(count) + 5);
                int bh = 11;
                int bx = x + w - bw - 4;
                int by = y + (h - bh) / 2;
                RiftUiTextures.drawRoundedRect(g, bx, by, bw, bh, 1, t.toneInfo());
                RiftUiTextures.drawTextCentered(g, font, count, bx, by, bw, bh, t.onInfo());
            }
            return;
        }

        RiftUiTextures.ButtonStyle style = switch (variant) {
            case PRIMARY -> RiftUiTextures.ButtonStyle.PRIMARY;
            case PLAY -> RiftUiTextures.ButtonStyle.PLAY;
            case GHOST -> RiftUiTextures.ButtonStyle.GHOST;
            case DANGER -> RiftUiTextures.ButtonStyle.DANGER;
            default -> RiftUiTextures.ButtonStyle.SECONDARY;
        };

        RiftUiTextures.drawStyledButton(g, x, y, w, h, style, active, hovered);

        int textColor = switch (variant) {
            case PRIMARY -> active ? t.onAccent() : t.textSubtle();
            case PLAY -> active ? t.onPlay() : t.textSubtle();
            case GHOST -> !active ? t.textSubtle() : (hovered ? t.textPrimary() : t.textSecondary());
            case DANGER -> active ? t.onDanger() : t.textSubtle();
            default -> !active ? t.textSubtle() : (hovered ? t.textPrimary() : t.textSecondary());
        };

        String label = font.plainSubstrByWidth(this.getMessage().getString(), Math.max(8, w - 10));
        RiftUiTextures.drawTextCentered(g, font, label, x, y, w, h, textColor);
    }

    @Override
    protected void updateWidgetNarration(NarrationElementOutput output) {
        this.defaultButtonNarrationText(output);
    }
}
