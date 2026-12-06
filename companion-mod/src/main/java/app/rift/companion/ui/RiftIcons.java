package app.rift.companion.ui;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.resources.Identifier;

/** Draws tintable icons using Minecraft's nearest-neighbor texture sampler. */
public final class RiftIcons {
    public enum Icon {
        RIFT_LOGO("rift-logo"),
        PLAYERS("pixelarticons/users"),
        WARDROBE("pixelarticons/shirt"),
        SCREENSHOTS("pixelarticons/camera"),
        MODPACK("pixelarticons/package"),
        SETTINGS("pixelarticons/settings-cog-2"),
        SEARCH("pixelarticons/search"),
        CLOSE("pixelarticons/close"),
        PLUS("pixelarticons/plus"),
        MINUS("pixelarticons/minus"),
        CHECK("pixelarticons/check"),
        CHECK_DOUBLE("pixelarticons/check-double"),
        SEND("pixelarticons/send"),
        BACK("pixelarticons/arrow-left"),
        CHEVRON_LEFT("pixelarticons/chevron-left"),
        CHEVRON_RIGHT("pixelarticons/chevron-right"),
        CHEVRON_UP("pixelarticons/chevron-up"),
        CHEVRON_DOWN("pixelarticons/chevron-down"),
        EXTERNAL("pixelarticons/external-link"),
        PLAY("pixelarticons/play"),
        STAR("pixelarticons/star"),
        STAR_FILLED("pixelarticons/star-filled"),
        TRASH("pixelarticons/trash"),
        REFRESH("pixelarticons/refresh"),
        PAPERCLIP("pixelarticons/attachment"),
        PROFILE("pixelarticons/user"),
        REPLY("pixelarticons/undo"),
        COPY("pixelarticons/copy"),
        BELL("pixelarticons/bell"),
        BELL_OFF("pixelarticons/bell-off"),
        SHARE("pixelarticons/forward"),
        GLOBE("pixelarticons/globe"),
        USER_MINUS("pixelarticons/user-minus"),
        USER_PLUS("pixelarticons/user-plus"),
        USER_CHECK("pixelarticons/user-check"),
        PENCIL("pixelarticons/pencil"),
        HEART("pixelarticons/heart"),
        HEART_FILLED("pixelarticons/heart-filled"),
        COMMENT("pixelarticons/message-text"),
        PIN("pixelarticons/bookmark"),
        SMILE("pixelarticons/smile"),
        IMAGE("pixelarticons/image"),
        VIDEO("pixelarticons/video"),
        CLOCK("pixelarticons/clock"),
        MORE("pixelarticons/more-horizontal");

        private final Identifier texture;

        Icon(String path) {
            texture = Identifier.fromNamespaceAndPath("riftcompanion", "textures/gui/icons/" + path + ".png");
        }
    }

    public static final int SMALL_SIZE = 12;
    public static final int LARGE_SIZE = 16;
    private static final int TEXTURE_SIZE = 24;

    private RiftIcons() {}

    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int colorArgb) {
        drawBlit(g, icon, x, y, SMALL_SIZE, colorArgb);
    }

    public static void drawCentered(
            GuiGraphicsExtractor g,
            Icon icon,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int colorArgb
    ) {
        drawCentered(g, icon, rectX, rectY, rectW, rectH, SMALL_SIZE, colorArgb);
    }

    static void drawCentered(
            GuiGraphicsExtractor g, Icon icon, int rectX, int rectY, int rectW, int rectH, int size, int colorArgb
    ) {
        int x = rectX + (rectW - size) / 2;
        int y = rectY + (rectH - size) / 2;
        drawBlit(g, icon, x, y, size, colorArgb);
    }

    /** Centers the icon in the given square, keeping small glyphs at least 12px wide. */
    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int size, int colorArgb) {
        if (size <= 0) return;
        int drawSize = Math.max(size, SMALL_SIZE);
        int offset = (size - drawSize) / 2;
        drawBlit(g, icon, x + offset, y + offset, drawSize, colorArgb);
    }

    private static void drawBlit(GuiGraphicsExtractor g, Icon icon, int x, int y, int drawSize, int colorArgb) {
        if ((colorArgb >>> 24) == 0) return;
        g.blit(
                RenderPipelines.GUI_TEXTURED,
                icon.texture,
                x, y,
                0.0F, 0.0F,
                drawSize, drawSize,
                TEXTURE_SIZE, TEXTURE_SIZE,
                TEXTURE_SIZE, TEXTURE_SIZE,
                colorArgb
        );
    }
}
