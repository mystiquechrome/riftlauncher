package app.rift.companion.ui;

import com.mojang.authlib.GameProfile;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.PlayerFaceExtractor;
import net.minecraft.client.resources.DefaultPlayerSkin;
import net.minecraft.world.entity.player.PlayerSkin;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * Rift Launcher's authentic dark graphite design system adapted cleanly for Minecraft:
 * - Warm neutral graphite surface layering (#2A2A2A canvas, #212121 islands, #373636 selected, #1C1C1C recessed)
 * - Warm ivory typography (#F6F1E9 / #BBB9B3 / #A4A29C)
 * - 100% sharp, square pixel-aligned Minecraft geometry (0px corner radius) with subtle hairline borders
 */
public final class RiftUiTextures {
    private RiftUiTextures() {}

    // ---- Authentic Rift Launcher Graphite Surfaces (matching src/index.css) ----
    public static final int BG_BACKDROP_DIM = 0x8F09090B;
    public static final int BG_CANVAS       = 0xFF2A2A2A; // --bg-canvas (outer window frame)
    public static final int BG_PANEL        = 0xFF212121; // --bg-panel (island panels)
    public static final int BG_SELECTED     = 0xFF373636; // --bg-selected
    public static final int BG_ELEVATED     = 0xFF2B2B2B; // --bg-elevated (popovers & floating HUD)
    public static final int BG_RECESSED     = 0xFF1C1C1C; // --bg-recessed (inputs, tracks, studio)
    public static final int BG_CONTROL      = 0xFF282828; // --bg-control
    public static final int BG_CONTROL_HOV  = 0xFF333232;
    public static final int BG_CONTROL_DIS  = 0xFF242424;
    public static final int BG_CARD         = 0xFF262626; // subtle card surface inside #212121
    public static final int BG_CARD_HOVER   = 0xFF2E2E2E;

    // ---- Translucent Hairline Borders (crisp 1px, no chunky bevel strips) ----
    public static final int BORDER_SUBTLE   = 0x16FFFFFF; // ~9% white
    public static final int BORDER_DEFAULT  = 0x26FFFFFF; // ~15% white
    public static final int BORDER_STRONG   = 0x3CFFFFFF; // ~24% white

    // ---- Warm Rift Text Hierarchy ----
    public static final int FONT_CAP_H      = 7;
    public static final int TEXT_PRIMARY    = 0xFFF6F1E9;
    public static final int TEXT_SECONDARY  = 0xFFBBB9B3;
    public static final int TEXT_MUTED      = 0xFFA4A29C;
    public static final int TEXT_SUBTLE     = 0xFF6B6965;
    public static final int TEXT_DARK       = 0xFF10120E;

    // ---- Semantic / Presence Colors ----
    public static final int COLOR_IN_GAME   = 0xFF4ADE80;
    public static final int COLOR_ONLINE    = 0xFF34D399;
    public static final int COLOR_DND       = 0xFFF87171;
    public static final int COLOR_OFFLINE   = 0xFF71717A;
    public static final int COLOR_WARN      = 0xFFFBBF24;
    public static final int COLOR_DANGER    = 0xFFC93B3B;
    public static final int COLOR_DANGER_HOV= 0xFFDA4646;

    private static final Map<UUID, Supplier<PlayerSkin>> SKIN_CACHE = new ConcurrentHashMap<>();

    // ---- Color Math ----

    public static int withAlpha(int argb, int alpha) {
        return ((alpha & 0xFF) << 24) | (argb & 0x00FFFFFF);
    }

    public static int blend(int baseArgb, int overlayArgb, float t) {
        float clamped = Math.max(0.0F, Math.min(1.0F, t));
        int r1 = (baseArgb >> 16) & 0xFF;
        int g1 = (baseArgb >> 8) & 0xFF;
        int b1 = baseArgb & 0xFF;
        int r2 = (overlayArgb >> 16) & 0xFF;
        int g2 = (overlayArgb >> 8) & 0xFF;
        int b2 = overlayArgb & 0xFF;
        int r = (int) (r1 + (r2 - r1) * clamped);
        int g = (int) (g1 + (g2 - g1) * clamped);
        int b = (int) (b1 + (b2 - b1) * clamped);
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    public static int brighten(int argb, float amount) {
        return blend(argb, 0xFFFFFFFF, amount);
    }

    public static int darken(int argb, float amount) {
        return blend(argb, 0xFF000000, amount);
    }

    /** Crisp dark or ivory text color depending on background luminance. */
    public static int contrastText(int bgArgb) {
        int r = (bgArgb >> 16) & 0xFF;
        int g = (bgArgb >> 8) & 0xFF;
        int b = bgArgb & 0xFF;
        double luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
        return luminance > 0.56 ? TEXT_DARK : TEXT_PRIMARY;
    }

    // ---- Crisp Pixel-Aligned Square Primitives (0px radius) ----

    public static void drawRect(GuiGraphicsExtractor g, int x, int y, int w, int h, int colorArgb) {
        if (w <= 0 || h <= 0 || (colorArgb >>> 24) == 0) return;
        g.fill(x, y, x + w, y + h, colorArgb);
    }

    public static void drawOutline(GuiGraphicsExtractor g, int x, int y, int w, int h, int colorArgb) {
        if (w <= 1 || h <= 1 || (colorArgb >>> 24) == 0) return;
        g.outline(x, y, w, h, colorArgb);
    }

    public static void drawPanel(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            int bgArgb,
            int borderArgb
    ) {
        if ((bgArgb >>> 24) != 0) {
            drawRect(g, x, y, w, h, bgArgb);
        }
        if ((borderArgb >>> 24) != 0) {
            drawOutline(g, x, y, w, h, borderArgb);
        }
    }

    /** Crisp square indicator dot (for presence, status, mod enabled). */
    public static void drawDot(GuiGraphicsExtractor g, int x, int y, int size, int colorArgb) {
        drawRect(g, x, y, size, size, colorArgb);
    }

    /** Subtle layered square drop shadow behind the Rift overlay & popovers. */
    public static void drawWindowShadow(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        drawRect(g, x - 5, y - 2, w + 10, h + 9, 0x18000000);
        drawRect(g, x - 2, y - 1, w + 4, h + 5, 0x2C000000);
        drawRect(g, x - 1, y, w + 2, h + 2, 0x48000000);
    }

    /** Recessed Rift Launcher input box (#1C1C1C with sharp 1px focus hairline). */
    public static void drawInputBox(GuiGraphicsExtractor g, int x, int y, int w, int h, boolean focused, int accentArgb) {
        int border = focused ? withAlpha(accentArgb, 0xCC) : BORDER_SUBTLE;
        drawPanel(g, x, y, w, h, BG_RECESSED, border);
    }

    /** Flat crisp square Rift button surface. */
    public static void drawButtonBox(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            boolean primary,
            boolean active,
            boolean hovered,
            int accentArgb
    ) {
        int bg;
        int border;
        if (!active) {
            bg = BG_CONTROL_DIS;
            border = BORDER_SUBTLE;
        } else if (primary) {
            bg = hovered ? brighten(accentArgb, 0.08F) : accentArgb;
            border = 0;
        } else {
            bg = hovered ? BG_SELECTED : BG_CONTROL;
            border = hovered ? BORDER_DEFAULT : BORDER_SUBTLE;
        }
        drawPanel(g, x, y, w, h, bg, border);
    }

    /** Optical vertical center Y for Minecraft's 7px cap-height bitmap font (shadow=false). */
    public static int centerTextY(int rectY, int rectH) {
        return rectY + (rectH - FONT_CAP_H) / 2;
    }

    /** Draws left-aligned text optically centered vertically inside a box, always without drop shadow. */
    public static void drawTextCenteredY(GuiGraphicsExtractor g, Font font, String text, int x, int rectY, int rectH, int color) {
        g.text(font, text, x, centerTextY(rectY, rectH), color, false);
    }

    public static void drawTextCenteredY(GuiGraphicsExtractor g, Font font, net.minecraft.network.chat.Component text, int x, int rectY, int rectH, int color) {
        g.text(font, text, x, centerTextY(rectY, rectH), color, false);
    }

    /** Draws horizontally centered text at an explicit Y coordinate, ALWAYS without drop shadow. */
    public static void drawCenteredText(GuiGraphicsExtractor g, Font font, String text, int centerX, int y, int color) {
        g.text(font, text, centerX - font.width(text) / 2, y, color, false);
    }

    public static void drawCenteredText(GuiGraphicsExtractor g, Font font, net.minecraft.network.chat.Component text, int centerX, int y, int color) {
        g.text(font, text, centerX - font.width(text) / 2, y, color, false);
    }

    /** Draws text perfectly centered both horizontally and optically vertically inside a rectangle (no shadow). */
    public static void drawTextCentered(
            GuiGraphicsExtractor g,
            Font font,
            String text,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int color
    ) {
        int tx = rectX + (rectW - font.width(text)) / 2;
        int ty = centerTextY(rectY, rectH);
        g.text(font, text, tx, ty, color, false);
    }

    public static void drawTextCentered(
            GuiGraphicsExtractor g,
            Font font,
            net.minecraft.network.chat.Component text,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int color
    ) {
        int tx = rectX + (rectW - font.width(text)) / 2;
        int ty = centerTextY(rectY, rectH);
        g.text(font, text, tx, ty, color, false);
    }

    /** Draws a 1:1 native 11x11 pixel icon + label centered together horizontally and vertically inside a button. */
    public static void drawIconTextCentered(
            GuiGraphicsExtractor g,
            Font font,
            RiftIcons.Icon icon,
            String text,
            int gap,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int iconColor,
            int textColor
    ) {
        int tw = font.width(text);
        int totalW = RiftIcons.NATIVE_SIZE + gap + tw;
        int startX = rectX + (rectW - totalW) / 2;
        int iconY = rectY + (rectH - RiftIcons.NATIVE_SIZE) / 2;
        RiftIcons.draw(g, icon, startX, iconY, iconColor);
        g.text(font, text, startX + RiftIcons.NATIVE_SIZE + gap, centerTextY(rectY, rectH), textColor, false);
    }

    /** Compact square tag / badge. */
    public static void drawTag(
            GuiGraphicsExtractor g,
            Font font,
            String text,
            int x,
            int y,
            int h,
            int bg,
            int border,
            int textColor
    ) {
        int padX = 5;
        int w = font.width(text) + padX * 2;
        drawPanel(g, x, y, w, h, bg, border);
        drawTextCentered(g, font, text, x, y, w, h, textColor);
    }

    /** Crisp square Rift toggle switch (flat track + square sliding knob). */
    public static void drawSwitch(GuiGraphicsExtractor g, int x, int y, int w, int h, boolean checked, int accentArgb) {
        int trackBg = checked ? accentArgb : BG_CONTROL;
        int trackBorder = checked ? 0 : BORDER_DEFAULT;
        drawPanel(g, x, y, w, h, trackBg, trackBorder);

        int knobSize = h - 4;
        int knobX = checked ? (x + w - knobSize - 2) : (x + 2);
        int knobY = y + 2;
        int knobColor = checked ? contrastText(accentArgb) : TEXT_MUTED;
        drawRect(g, knobX, knobY, knobSize, knobSize, knobColor);
    }

    public static void drawHorizontalLine(GuiGraphicsExtractor g, int x, int y, int w, int color) {
        g.fill(x, y, x + w, y + 1, color);
    }

    /** Minimal thin square scrollbar (only shown when scrollable). */
    public static void drawScrollbar(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int height,
            int scrollOffset,
            int maxScroll,
            int contentHeight
    ) {
        if (maxScroll <= 0 || height < 16) return;
        int trackW = 3;
        int thumbH = Math.max(16, (int) ((long) height * height / Math.max(height, contentHeight)));
        thumbH = Math.min(thumbH, height);
        int thumbY = y + (int) ((long) scrollOffset * (height - thumbH) / Math.max(1, maxScroll));
        drawRect(g, x, thumbY, trackW, thumbH, 0x3CFFFFFF);
    }

    // ---- Skins & Avatars ----

    public static PlayerSkin resolvePlayerSkin(Minecraft mc, UUID uuid, String username) {
        if (uuid == null) {
            return DefaultPlayerSkin.getDefaultSkin();
        }
        try {
            if (mc.getUser() != null && uuid.equals(mc.getUser().getProfileId())) {
                GameProfile own = mc.getGameProfile();
                if (own != null) {
                    return SKIN_CACHE
                            .computeIfAbsent(uuid, k -> mc.getSkinManager().createLookup(own, false))
                            .get();
                }
            }
            Supplier<PlayerSkin> supplier = SKIN_CACHE.computeIfAbsent(uuid, k -> {
                GameProfile profile = new GameProfile(uuid, username != null && !username.isBlank() ? username : "Player");
                return mc.getSkinManager().createLookup(profile, false);
            });
            PlayerSkin skin = supplier.get();
            return skin != null ? skin : DefaultPlayerSkin.get(uuid);
        } catch (Throwable ignored) {
            return DefaultPlayerSkin.get(uuid);
        }
    }

    public static Supplier<PlayerSkin> createOwnSkinSupplier(Minecraft mc) {
        return () -> {
            try {
                GameProfile own = mc.getGameProfile();
                if (own != null) {
                    return resolvePlayerSkin(mc, own.id(), own.name());
                }
                if (mc.getUser() != null) {
                    return resolvePlayerSkin(mc, mc.getUser().getProfileId(), mc.getUser().getName());
                }
            } catch (Throwable ignored) {
            }
            return DefaultPlayerSkin.getDefaultSkin();
        };
    }

    /** Crisp pixel-art player head with 1px dark square frame and square presence indicator. */
    public static void drawPlayerHead(
            GuiGraphicsExtractor g,
            Minecraft mc,
            UUID uuid,
            String username,
            int x,
            int y,
            int size,
            String presence,
            int cutoutBg
    ) {
        drawRect(g, x - 1, y - 1, size + 2, size + 2, 0xFF141414);
        PlayerSkin skin = resolvePlayerSkin(mc, uuid, username);
        PlayerFaceExtractor.extractRenderState(g, skin, x, y, size);

        if (presence != null && !presence.isEmpty()) {
            int dotSize = size >= 32 ? 7 : 5;
            int dx = x + size - dotSize + 1;
            int dy = y + size - dotSize + 1;
            drawRect(g, dx - 1, dy - 1, dotSize + 2, dotSize + 2, cutoutBg);
            drawRect(g, dx, dy, dotSize, dotSize, presenceColor(presence));
        }
    }

    public static int presenceColor(String presence) {
        if (presence == null) return COLOR_OFFLINE;
        return switch (presence) {
            case "in_game" -> COLOR_IN_GAME;
            case "online" -> COLOR_ONLINE;
            case "dnd" -> COLOR_DND;
            default -> COLOR_OFFLINE;
        };
    }

    public static String presenceKey(String presence) {
        if (presence == null) return "riftcompanion.presence.offline";
        return switch (presence) {
            case "in_game" -> "riftcompanion.presence.in_game";
            case "online" -> "riftcompanion.presence.online";
            case "dnd" -> "riftcompanion.presence.dnd";
            default -> "riftcompanion.presence.offline";
        };
    }
}
