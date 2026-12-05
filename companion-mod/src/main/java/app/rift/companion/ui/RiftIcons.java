package app.rift.companion.ui;

import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.resources.Identifier;

import java.util.EnumMap;
import java.util.Map;

/**
 * Authentic 11x11 1:1 Minecraft pixel-art icon set rendered with nearest-neighbor sampling.
 * Every stroke is 1px wide matching the native Minecraft bitmap font resolution, and icons
 * are ALWAYS blitted at exact integer pixel multiples (11x11 for 1x UI, 22x22 for 2x large)
 * so nearest-neighbor sampling never drops or stretches pixel rows/columns.
 *
 * Bitmap legend:
 *  '#' = 100% foreground color
 *  '+' = 62% mid-tone shading
 *  '-' = 28% subtle interior tint
 *  '.' = transparent
 */
public final class RiftIcons {
    public enum Icon {
        RIFT_LOGO,
        PLAYERS,
        WARDROBE,
        SCREENSHOTS,
        MODPACK,
        SETTINGS,
        SEARCH,
        CLOSE,
        PLUS,
        MINUS,
        CHECK,
        CHECK_DOUBLE,
        SEND,
        BACK,
        CHEVRON_LEFT,
        CHEVRON_RIGHT,
        CHEVRON_UP,
        CHEVRON_DOWN,
        EXTERNAL,
        PLAY,
        STAR,
        STAR_FILLED,
        TRASH,
        REFRESH,
        PAPERCLIP,
        PROFILE,
        REPLY,
        COPY,
        BELL,
        BELL_OFF,
        SHARE,
        GLOBE,
        USER_MINUS,
        USER_PLUS,
        USER_CHECK,
        PENCIL,
        HEART,
        HEART_FILLED,
        COMMENT,
        PIN,
        SMILE,
        IMAGE,
        VIDEO,
        CLOCK,
        MORE
    }

    public static final int NATIVE_SIZE = 11;
    private static final Map<Icon, Identifier> CACHE = new EnumMap<>(Icon.class);

    private RiftIcons() {}

    /** Draws an icon at exact 1:1 native pixel resolution (11x11). */
    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int colorArgb) {
        drawBlit(g, icon, x, y, NATIVE_SIZE, colorArgb);
    }

    /** Draws an icon at exact 1:1 resolution optically centered inside a rectangle. */
    public static void drawCentered(
            GuiGraphicsExtractor g,
            Icon icon,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int colorArgb
    ) {
        int drawSize = (rectW >= 26 && rectH >= 26 && icon == Icon.PLAYERS) ? NATIVE_SIZE : NATIVE_SIZE;
        int ox = rectX + (rectW - drawSize) / 2;
        int oy = rectY + (rectH - drawSize) / 2;
        drawBlit(g, icon, ox, oy, drawSize, colorArgb);
    }

    /**
     * Legacy size-parameter overload snapped strictly to exact integer pixel multiples
     * (11x11 for UI sizes <= 16, 22x22 for large empty-state sizes > 16) centered inside (x, y, size, size).
     */
    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int size, int colorArgb) {
        if ((colorArgb >>> 24) == 0 || size <= 0) return;
        int snapped = size >= 18 ? (NATIVE_SIZE * 2) : NATIVE_SIZE;
        int ox = x + (size - snapped) / 2;
        int oy = y + (size - snapped) / 2;
        drawBlit(g, icon, ox, oy, snapped, colorArgb);
    }

    private static void drawBlit(GuiGraphicsExtractor g, Icon icon, int x, int y, int drawSize, int colorArgb) {
        if ((colorArgb >>> 24) == 0 || drawSize <= 0) return;
        Identifier id = getOrCreate(icon);
        if (id == null) return;
        g.blit(
                RenderPipelines.GUI_TEXTURED,
                id,
                x, y,
                0.0F, 0.0F,
                drawSize, drawSize,
                NATIVE_SIZE, NATIVE_SIZE,
                NATIVE_SIZE, NATIVE_SIZE,
                colorArgb
        );
    }

    private static Identifier getOrCreate(Icon icon) {
        Identifier existing = CACHE.get(icon);
        if (existing != null) return existing;

        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.getTextureManager() == null) return null;

        NativeImage img = rasterizePixelArt(bitmapFor(icon));
        Identifier id = Identifier.fromNamespaceAndPath("riftcompanion", "dynamic/mc_px_icon_" + icon.name().toLowerCase());
        mc.getTextureManager().register(id, new NearestDynamicTexture("rift_mc_px_" + icon.name(), img));
        CACHE.put(icon, id);
        return id;
    }

    private static NativeImage rasterizePixelArt(String[] rows) {
        NativeImage img = new NativeImage(NATIVE_SIZE, NATIVE_SIZE, true);
        for (int py = 0; py < NATIVE_SIZE; py++) {
            String row = py < rows.length ? rows[py] : "";
            for (int px = 0; px < NATIVE_SIZE; px++) {
                char c = px < row.length() ? row.charAt(px) : '.';
                int pixel = switch (c) {
                    case '#' -> 0xFFFFFFFF;
                    case '+' -> 0x9EFFFFFF;
                    case '-' -> 0x48FFFFFF;
                    default -> 0x00000000;
                };
                img.setPixel(px, py, pixel);
            }
        }
        return img;
    }

    private static String[] bitmapFor(Icon icon) {
        return switch (icon) {
            case RIFT_LOGO -> new String[] {
                    ".....#.....",
                    "....#+#....",
                    "...#+++#...",
                    "..#++#++#..",
                    ".#++#.#++#.",
                    "#++#...#++#",
                    ".#++#.#++#.",
                    "..#++#++#..",
                    "...#+++#...",
                    "....#+#....",
                    ".....#....."
            };
            case PLAYERS -> new String[] {
                    "...........",
                    "..###..++..",
                    "..#+#..++..",
                    "..###......",
                    "......++++.",
                    ".#####.+++.",
                    ".#+++#.+++.",
                    ".#+++#.+++.",
                    ".#####.....",
                    "...........",
                    "..........."
            };
            case PROFILE -> new String[] {
                    "...........",
                    "...#####...",
                    "...#+++#...",
                    "...#+++#...",
                    "...#####...",
                    "...........",
                    ".#########.",
                    ".#+++++++#.",
                    ".#+++++++#.",
                    ".#########.",
                    "..........."
            };
            case WARDROBE -> new String[] {
                    "...........",
                    ".###...###.",
                    "####+++####",
                    "##-#####-##",
                    "##.#+++#.##",
                    "...#+++#...",
                    "...#+++#...",
                    "...#+++#...",
                    "...#####...",
                    "...........",
                    "..........."
            };
            case SCREENSHOTS -> new String[] {
                    "...........",
                    "...#####...",
                    ".#########.",
                    ".#--###--#.",
                    ".#-#+++#-#.",
                    ".#-#+-+#-#.",
                    ".#-#+++#-#.",
                    ".#--###--#.",
                    ".#########.",
                    "...........",
                    "..........."
            };
            case MODPACK -> new String[] {
                    ".....#.....",
                    "...##+##...",
                    ".##+++++##.",
                    "#+++++++++#",
                    "###+++++###",
                    "#--##+##--#",
                    "#---#-#---#",
                    "#---#-#---#",
                    ".##-#-#-##.",
                    "...#####...",
                    ".....#....."
            };
            case SETTINGS -> new String[] {
                    ".....#.....",
                    "..#..#..#..",
                    "...#####...",
                    "..##---##..",
                    "..#-###-#..",
                    "###-#.#-###",
                    "..#-###-#..",
                    "..##---##..",
                    "...#####...",
                    "..#..#..#..",
                    ".....#....."
            };
            case SEARCH -> new String[] {
                    "...........",
                    "...####....",
                    "..#----#...",
                    ".#------#..",
                    ".#------#..",
                    "..#----#...",
                    "...#####...",
                    ".......##..",
                    "........##.",
                    ".........#.",
                    "..........."
            };
            case CLOSE -> new String[] {
                    "...........",
                    "...........",
                    "..#.....#..",
                    "...#...#...",
                    "....#.#....",
                    ".....#.....",
                    "....#.#....",
                    "...#...#...",
                    "..#.....#..",
                    "...........",
                    "..........."
            };
            case PLUS -> new String[] {
                    "...........",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    ".#########.",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    "..........."
            };
            case MINUS -> new String[] {
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    ".#########.",
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "..........."
            };
            case CHECK -> new String[] {
                    "...........",
                    "...........",
                    ".........#.",
                    "........#..",
                    ".......#...",
                    ".#....#....",
                    "..#..#.....",
                    "...##......",
                    "...........",
                    "...........",
                    "..........."
            };
            case CHECK_DOUBLE -> new String[] {
                    "...........",
                    "...........",
                    ".......#.#.",
                    "......#.#..",
                    ".....#.#...",
                    ".#..#.#....",
                    "..##.#.....",
                    "....#......",
                    "...........",
                    "...........",
                    "..........."
            };
            case SEND -> new String[] {
                    "...........",
                    "........##.",
                    "......##+#.",
                    "....##+++#.",
                    "..##++#++#.",
                    ".#+++#++#..",
                    "...##+++#..",
                    "....#++#...",
                    "....#.#....",
                    ".....#.....",
                    "..........."
            };
            case BACK -> new String[] {
                    "...........",
                    "...........",
                    "....#......",
                    "...#.......",
                    "..#........",
                    ".#########.",
                    "..#........",
                    "...#.......",
                    "....#......",
                    "...........",
                    "..........."
            };
            case CHEVRON_LEFT -> new String[] {
                    "...........",
                    "...........",
                    "......#....",
                    ".....#.....",
                    "....#......",
                    "...#.......",
                    "....#......",
                    ".....#.....",
                    "......#....",
                    "...........",
                    "..........."
            };
            case CHEVRON_RIGHT -> new String[] {
                    "...........",
                    "...........",
                    "....#......",
                    ".....#.....",
                    "......#....",
                    ".......#...",
                    "......#....",
                    ".....#.....",
                    "....#......",
                    "...........",
                    "..........."
            };
            case CHEVRON_UP -> new String[] {
                    "...........",
                    "...........",
                    "...........",
                    ".....#.....",
                    "....#.#....",
                    "...#...#...",
                    "..#.....#..",
                    "...........",
                    "...........",
                    "...........",
                    "..........."
            };
            case CHEVRON_DOWN -> new String[] {
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "..#.....#..",
                    "...#...#...",
                    "....#.#....",
                    ".....#.....",
                    "...........",
                    "...........",
                    "..........."
            };
            case EXTERNAL -> new String[] {
                    "...........",
                    "....######.",
                    "........##.",
                    ".......#.#.",
                    "......#..#.",
                    ".....#...#.",
                    "....#......",
                    "...#.......",
                    "..#........",
                    "...........",
                    "..........."
            };
            case PLAY -> new String[] {
                    "...........",
                    "...#.......",
                    "...##......",
                    "...#+#.....",
                    "...#++#....",
                    "...#+++#...",
                    "...#++#....",
                    "...#+#.....",
                    "...##......",
                    "...#.......",
                    "..........."
            };
            case STAR -> new String[] {
                    "...........",
                    ".....#.....",
                    "....#-#....",
                    ".####-####.",
                    "..#-----#..",
                    "...#---#...",
                    "..#--#--#..",
                    "..#-#.#-#..",
                    ".##.....##.",
                    "...........",
                    "..........."
            };
            case STAR_FILLED -> new String[] {
                    "...........",
                    ".....#.....",
                    "....###....",
                    ".#########.",
                    "..#######..",
                    "...#####...",
                    "..#######..",
                    "..###.###..",
                    ".##.....##.",
                    "...........",
                    "..........."
            };
            case TRASH -> new String[] {
                    "....###....",
                    ".#########.",
                    "...........",
                    "..#######..",
                    "..#-#-#-#..",
                    "..#-#-#-#..",
                    "..#-#-#-#..",
                    "..#-#-#-#..",
                    "..#######..",
                    "...........",
                    "..........."
            };
            case REFRESH -> new String[] {
                    "...........",
                    "...#####...",
                    "..#....##..",
                    ".#....###..",
                    ".#.........",
                    ".#.........",
                    ".#.......#.",
                    "..#.....#..",
                    "...#####...",
                    "...........",
                    "..........."
            };
            case PAPERCLIP -> new String[] {
                    "....###....",
                    "...#...#...",
                    "...#.#.#...",
                    "...#.#.#...",
                    "...#.#.#...",
                    "...#.#.#...",
                    "...#.#.#...",
                    "...#...#...",
                    "...#..#....",
                    "....##.....",
                    "..........."
            };
            case REPLY -> new String[] {
                    "...........",
                    "....#......",
                    "...#.......",
                    "..#........",
                    ".#######...",
                    "..#.....#..",
                    "...#.....#.",
                    "....#....#.",
                    ".........#.",
                    "...........",
                    "..........."
            };
            case COPY -> new String[] {
                    "...........",
                    ".#####.....",
                    ".#---#.....",
                    ".#-#####...",
                    ".#-#---#...",
                    ".###---#...",
                    "...#---#...",
                    "...#---#...",
                    "...#####...",
                    "...........",
                    "..........."
            };
            case BELL -> new String[] {
                    ".....#.....",
                    "...#####...",
                    "..#--+#-#..",
                    "..#-+---#..",
                    "..#-----#..",
                    "..#-----#..",
                    ".#-------#.",
                    ".#########.",
                    "...........",
                    "....###....",
                    "..........."
            };
            case BELL_OFF -> new String[] {
                    ".#...#.....",
                    "..#.####...",
                    "..##---+#..",
                    "..#-##--#..",
                    "..#--##-#..",
                    "..#---###..",
                    ".#-----##..",
                    ".#######.#.",
                    ".........#.",
                    "....###....",
                    "..........."
            };
            case SHARE -> new String[] {
                    "...........",
                    "......#....",
                    ".......#...",
                    "........#..",
                    "...#######.",
                    "..#.....#..",
                    ".#.....#...",
                    ".#....#....",
                    ".#.........",
                    "...........",
                    "..........."
            };
            case GLOBE -> new String[] {
                    "...........",
                    "...#####...",
                    "..#--#--#..",
                    ".#-#-#-#-#.",
                    ".#-#-#-#-#.",
                    ".#########.",
                    ".#-#-#-#-#.",
                    ".#-#-#-#-#.",
                    "..#--#--#..",
                    "...#####...",
                    "..........."
            };
            case USER_MINUS -> new String[] {
                    "...........",
                    "..###......",
                    "..#+#......",
                    "..###......",
                    "...........",
                    ".#####.###.",
                    ".#+++#.....",
                    ".#+++#.....",
                    ".#####.....",
                    "...........",
                    "..........."
            };
            case USER_PLUS -> new String[] {
                    "...........",
                    "..###......",
                    "..#+#......",
                    "..###......",
                    "........#..",
                    ".#####.###.",
                    ".#+++#..#..",
                    ".#+++#.....",
                    ".#####.....",
                    "...........",
                    "..........."
            };
            case USER_CHECK -> new String[] {
                    "...........",
                    "..###......",
                    "..#+#......",
                    "..###......",
                    "..........#",
                    ".#####.#.#.",
                    ".#+++#..#..",
                    ".#+++#.....",
                    ".#####.....",
                    "...........",
                    "..........."
            };
            case PENCIL -> new String[] {
                    "...........",
                    ".......##..",
                    "......#++#.",
                    ".....#++#..",
                    "....#++#...",
                    "...#++#....",
                    "..#++#.....",
                    "..#+#......",
                    "..##.......",
                    "...........",
                    "..........."
            };
            case HEART -> new String[] {
                    "...........",
                    "..##...##..",
                    ".#--#.#--#.",
                    ".#---#---#.",
                    ".#-------#.",
                    "..#-----#..",
                    "...#---#...",
                    "....#-#....",
                    ".....#.....",
                    "...........",
                    "..........."
            };
            case HEART_FILLED -> new String[] {
                    "...........",
                    "..##...##..",
                    ".####.####.",
                    ".##+######.",
                    ".#########.",
                    "..#######..",
                    "...#####...",
                    "....###....",
                    ".....#.....",
                    "...........",
                    "..........."
            };
            case COMMENT -> new String[] {
                    "...........",
                    ".#########.",
                    ".#-------#.",
                    ".#-------#.",
                    ".#-#-#-#-#.",
                    ".#-------#.",
                    ".#-------#.",
                    ".###--####.",
                    "..#.#......",
                    "..##.......",
                    "..........."
            };
            case PIN -> new String[] {
                    "...........",
                    "...#####...",
                    "....#+#....",
                    "....#+#....",
                    "..#######..",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    ".....#.....",
                    "...........",
                    "..........."
            };
            case SMILE -> new String[] {
                    "...........",
                    "...#####...",
                    "..#-----#..",
                    ".#-#---#-#.",
                    ".#-------#.",
                    ".#-------#.",
                    ".#-#---#-#.",
                    ".#--###--#.",
                    "..#-----#..",
                    "...#####...",
                    "..........."
            };
            case IMAGE -> new String[] {
                    "...........",
                    ".#########.",
                    ".#-------#.",
                    ".#-#-----#.",
                    ".#----#--#.",
                    ".#---###-#.",
                    ".#-#+###+#.",
                    ".#########.",
                    "...........",
                    "...........",
                    "..........."
            };
            case VIDEO -> new String[] {
                    "...........",
                    "...........",
                    ".######....",
                    ".#----#..#.",
                    ".#----#.##.",
                    ".#----####.",
                    ".#----#.##.",
                    ".#----#..#.",
                    ".######....",
                    "...........",
                    "..........."
            };
            case CLOCK -> new String[] {
                    "...........",
                    "...#####...",
                    "..#--#--#..",
                    ".#---#---#.",
                    ".#---#---#.",
                    ".#---###-#.",
                    ".#-------#.",
                    ".#-------#.",
                    "..#-----#..",
                    "...#####...",
                    "..........."
            };
            case MORE -> new String[] {
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "..#..#..#..",
                    "...........",
                    "...........",
                    "...........",
                    "...........",
                    "..........."
            };
        };
    }
}
