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
        SEARCH("pixelarticons/search", "compact/search", 10),
        CLOSE("pixelarticons/close", "compact/close"),
        PLUS("pixelarticons/plus", "compact/plus"),
        MINUS("pixelarticons/minus", "compact/minus"),
        CHECK("pixelarticons/check", "compact/check"),
        CHECK_DOUBLE("pixelarticons/check-double", "compact/check-double"),
        SEND("pixelarticons/send", "compact/send"),
        BACK("pixelarticons/arrow-left", "compact/arrow-left"),
        CHEVRON_LEFT("pixelarticons/chevron-left", "compact/chevron-left"),
        CHEVRON_RIGHT("pixelarticons/chevron-right", "compact/chevron-right"),
        CHEVRON_UP("pixelarticons/chevron-up", "compact/chevron-up"),
        CHEVRON_DOWN("pixelarticons/chevron-down", "compact/chevron-down"),
        EXTERNAL("pixelarticons/external-link", "compact/external-link"),
        PLAY("pixelarticons/play", "compact/play"),
        STAR("pixelarticons/star", "compact/star", 10),
        STAR_FILLED("pixelarticons/star-filled", "compact/star-filled", 10),
        TRASH("pixelarticons/trash", "compact/trash"),
        REFRESH("pixelarticons/refresh", "compact/refresh"),
        PAPERCLIP("pixelarticons/attachment", "compact/attachment"),
        PROFILE("pixelarticons/user", "compact/user", 10),
        REPLY("pixelarticons/undo", "compact/undo"),
        COPY("pixelarticons/copy", "compact/copy"),
        BELL("pixelarticons/bell", "compact/bell"),
        BELL_OFF("pixelarticons/bell-off", "compact/bell-off"),
        SHARE("pixelarticons/forward", "compact/forward"),
        GLOBE("pixelarticons/globe", "compact/globe"),
        USER_MINUS("pixelarticons/user-minus", "compact/user-minus", 10),
        USER_PLUS("pixelarticons/user-plus", "compact/user-plus", 10),
        USER_CHECK("pixelarticons/user-check", "compact/user-check", 10),
        PENCIL("pixelarticons/pencil", "compact/pencil"),
        HEART("pixelarticons/heart", "compact/heart"),
        HEART_FILLED("pixelarticons/heart-filled", "compact/heart-filled"),
        COMMENT("pixelarticons/message-text", "compact/message-text"),
        PIN("pixelarticons/bookmark", "compact/bookmark"),
        SMILE("pixelarticons/smile", "compact/smile"),
        IMAGE("pixelarticons/image", "compact/image"),
        VIDEO("pixelarticons/video", "compact/video"),
        CLOCK("pixelarticons/clock", "compact/clock"),
        MORE("pixelarticons/more-horizontal", "compact/more-horizontal");

        private final Identifier texture;
        private final Identifier compactTexture;
        private final int compactSize;

        Icon(String path) {
            this(path, null, 0);
        }

        Icon(String path, String compactPath) {
            this(path, compactPath, COMPACT_SIZE);
        }

        Icon(String path, String compactPath, int compactSize) {
            texture = Identifier.fromNamespaceAndPath("riftcompanion", "textures/gui/icons/" + path + ".png");
            this.compactTexture = compactPath != null
                    ? Identifier.fromNamespaceAndPath("riftcompanion", "textures/gui/icons/" + compactPath + ".png")
                    : null;
            this.compactSize = compactSize;
        }

        public int compactSize() {
            return compactTexture != null ? compactSize : SMALL_SIZE;
        }
    }

    public static final int COMPACT_SIZE = 9;
    public static final int SMALL_SIZE = 12;
    public static final int LARGE_SIZE = 16;
    private static final int TEXTURE_SIZE = 24;

    private RiftIcons() {}

    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int colorArgb) {
        drawBlit(g, icon, x, y, SMALL_SIZE, colorArgb);
    }

    public static void drawCompact(GuiGraphicsExtractor g, Icon icon, int x, int y, int colorArgb) {
        drawCompactBlit(g, icon, x, y, colorArgb);
    }

    public static void drawCompactCentered(
            GuiGraphicsExtractor g,
            Icon icon,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int colorArgb
    ) {
        int sz = icon.compactSize();
        int x = rectX + (rectW - sz) / 2;
        int y = rectY + (rectH - sz) / 2;
        drawCompactBlit(g, icon, x, y, colorArgb);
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
        if (size == COMPACT_SIZE && icon.compactTexture != null) {
            int sz = icon.compactSize();
            drawCompactBlit(g, icon, rectX + (rectW - sz) / 2, rectY + (rectH - sz) / 2, colorArgb);
            return;
        }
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

    private static void drawCompactBlit(GuiGraphicsExtractor g, Icon icon, int x, int y, int colorArgb) {
        if ((colorArgb >>> 24) == 0) return;
        if (icon.compactTexture == null) {
            int offset = (COMPACT_SIZE - SMALL_SIZE) / 2;
            drawBlit(g, icon, x + offset, y + offset, SMALL_SIZE, colorArgb);
            return;
        }
        int sz = icon.compactSize;
        g.blit(
                RenderPipelines.GUI_TEXTURED,
                icon.compactTexture,
                x, y,
                0.0F, 0.0F,
                sz, sz,
                sz, sz,
                sz, sz,
                colorArgb
        );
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
