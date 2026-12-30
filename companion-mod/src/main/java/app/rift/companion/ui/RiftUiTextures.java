package app.rift.companion.ui;

import app.rift.companion.avatar.mc.RiftGuiPipBridge;
import com.mojang.authlib.GameProfile;
import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.renderpearl.api.textures.FilterMode;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.PlayerFaceExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.client.resources.DefaultPlayerSkin;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.player.PlayerSkin;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * Rift Launcher's soft graphite design system adapted cleanly for Minecraft:
 * - Supports both dark and light themes synchronized with the launcher (`RiftTheme`)
 * - Crisp pixel-rounded geometry (1–2 px) with non-overlapping fills and borders
 * - Borderless tonal surfaces, neutral monochrome accent, pistachio strictly for Play/Join
 */
public final class RiftUiTextures {
    private RiftUiTextures() {}

    public enum ButtonStyle {
        PRIMARY,
        PLAY,
        SECONDARY,
        GHOST,
        DANGER
    }

    public static final int FONT_CAP_H = 7;

    private static volatile RiftTheme activeTheme = RiftTheme.DARK;
    private static volatile boolean activeTransparent = true;
    private static final Map<UUID, Supplier<PlayerSkin>> SKIN_CACHE = new ConcurrentHashMap<>();

    public static void setLightTheme(boolean light) {
        activeTheme = light ? RiftTheme.LIGHT : RiftTheme.DARK;
    }

    public static void setThemeState(boolean light, boolean transparent) {
        activeTheme = light ? RiftTheme.LIGHT : RiftTheme.DARK;
        activeTransparent = transparent;
    }

    public static boolean isWindowTransparent() {
        return activeTransparent;
    }

    public static int canvasBg() {
        return activeTransparent ? activeTheme.bgCanvasTranslucent() : activeTheme.bgCanvas();
    }

    public static RiftTheme theme() {
        return activeTheme;
    }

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

    /** Crisp dark or light text color depending on background luminance. */
    public static int contrastText(int bgArgb) {
        int r = (bgArgb >> 16) & 0xFF;
        int g = (bgArgb >> 8) & 0xFF;
        int b = bgArgb & 0xFF;
        double luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
        return luminance > 0.56 ? 0xFF181818 : 0xFFECECEC;
    }

    // ---- Crisp Pixel-Aligned Primitives & 1–2px Pixel Rounding ----

    /** Scissor rounded outward in MC GUI space so fractional Hub scaling never trims borders. */
    public static void enableScissor(GuiGraphicsExtractor g, int x0, int y0, int x1, int y1) {
        ((RiftGuiPipBridge) g).rift$enableScissorOuter(x0, y0, x1, y1);
    }

    public static void drawRect(GuiGraphicsExtractor g, int x, int y, int w, int h, int colorArgb) {
        if (w <= 0 || h <= 0 || (colorArgb >>> 24) == 0) return;
        g.fill(x, y, x + w, y + h, colorArgb);
    }

    public static void drawOutline(GuiGraphicsExtractor g, int x, int y, int w, int h, int colorArgb) {
        if (w <= 1 || h <= 1 || (colorArgb >>> 24) == 0) return;
        g.outline(x, y, w, h, colorArgb);
    }

    private static int clampRadius(int w, int h, int r) {
        if (r <= 0) return 0;
        int maxR = Math.min(2, Math.min((w - 1) / 2, (h - 1) / 2));
        return Math.max(0, Math.min(r, maxR));
    }

    /** Non-overlapping pixel-rounded filled rectangle (r = 0, 1, or 2). */
    public static void drawRoundedRect(GuiGraphicsExtractor g, int x, int y, int w, int h, int r, int colorArgb) {
        if (w <= 0 || h <= 0 || (colorArgb >>> 24) == 0) return;
        int cr = clampRadius(w, h, r);
        if (cr == 0) {
            g.fill(x, y, x + w, y + h, colorArgb);
        } else if (cr == 1) {
            g.fill(x + 1, y, x + w - 1, y + 1, colorArgb);
            g.fill(x, y + 1, x + w, y + h - 1, colorArgb);
            g.fill(x + 1, y + h - 1, x + w - 1, y + h, colorArgb);
        } else {
            g.fill(x + 2, y, x + w - 2, y + 1, colorArgb);
            g.fill(x + 1, y + 1, x + w - 1, y + 2, colorArgb);
            g.fill(x, y + 2, x + w, y + h - 2, colorArgb);
            g.fill(x + 1, y + h - 2, x + w - 1, y + h - 1, colorArgb);
            g.fill(x + 2, y + h - 1, x + w - 2, y + h, colorArgb);
        }
    }

    /** Non-overlapping pixel-rounded 1px outline (r = 0, 1, or 2). */
    public static void drawRoundedOutline(GuiGraphicsExtractor g, int x, int y, int w, int h, int r, int colorArgb) {
        if (w <= 1 || h <= 1 || (colorArgb >>> 24) == 0) return;
        int cr = clampRadius(w, h, r);
        if (cr == 0) {
            g.outline(x, y, w, h, colorArgb);
        } else if (cr == 1) {
            g.fill(x + 1, y, x + w - 1, y + 1, colorArgb);
            g.fill(x + 1, y + h - 1, x + w - 1, y + h, colorArgb);
            g.fill(x, y + 1, x + 1, y + h - 1, colorArgb);
            g.fill(x + w - 1, y + 1, x + w, y + h - 1, colorArgb);
        } else {
            g.fill(x + 2, y, x + w - 2, y + 1, colorArgb);
            g.fill(x + 2, y + h - 1, x + w - 2, y + h, colorArgb);
            g.fill(x, y + 2, x + 1, y + h - 2, colorArgb);
            g.fill(x + w - 1, y + 2, x + w, y + h - 2, colorArgb);
            // 4 diagonal corner pixels
            g.fill(x + 1, y + 1, x + 2, y + 2, colorArgb);
            g.fill(x + w - 2, y + 1, x + w - 1, y + 2, colorArgb);
            g.fill(x + 1, y + h - 2, x + 2, y + h - 1, colorArgb);
            g.fill(x + w - 2, y + h - 2, x + w - 1, y + h - 1, colorArgb);
        }
    }

    /** Pixel-rounded panel with non-overlapping translucent border (no double alpha blending). */
    public static void drawRoundedPanel(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            int r,
            int bgArgb,
            int borderArgb
    ) {
        if (w <= 0 || h <= 0) return;
        boolean hasBg = (bgArgb >>> 24) != 0;
        boolean hasBorder = (borderArgb >>> 24) != 0;
        if (!hasBorder) {
            if (hasBg) drawRoundedRect(g, x, y, w, h, r, bgArgb);
            return;
        }
        int cr = clampRadius(w, h, r);
        if (hasBg && w > 2 && h > 2) {
            if (cr == 0) {
                g.fill(x + 1, y + 1, x + w - 1, y + h - 1, bgArgb);
            } else if (cr == 1) {
                g.fill(x + 1, y + 1, x + w - 1, y + h - 1, bgArgb);
            } else {
                g.fill(x + 2, y + 1, x + w - 2, y + 2, bgArgb);
                g.fill(x + 1, y + 2, x + w - 1, y + h - 2, bgArgb);
                g.fill(x + 2, y + h - 2, x + w - 2, y + h - 1, bgArgb);
            }
        }
        drawRoundedOutline(g, x, y, w, h, cr, borderArgb);
    }

    /** Backwards-compatible panel helper using 1px pixel rounding. */
    public static void drawPanel(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            int bgArgb,
            int borderArgb
    ) {
        drawRoundedPanel(g, x, y, w, h, 1, bgArgb, borderArgb);
    }

    /** Floating launcher island surface: 2px rounded, subtle top bevel + soft bottom shadow, no boxy outline. */
    public static void drawIsland(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        RiftTheme t = activeTheme;
        drawRoundedRect(g, x, y, w, h, 2, t.bgPanel());
        drawRect(g, x + 2, y, w - 4, 1, t.bevelTop());
        drawRect(g, x + 2, y + h, w - 4, 1, t.shadowMid());
    }

    /** Floating dropdown menu surface matching `.rift-menu`. */
    public static void drawMenuPanel(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        RiftTheme t = activeTheme;
        drawWindowShadow(g, x, y, w, h);
        drawRoundedPanel(g, x, y, w, h, 2, t.bgMenu(), t.borderMenu());
    }

    /** Floating dialog/modal surface matching `MODAL_CARD`. */
    public static void drawModalPanel(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        RiftTheme t = activeTheme;
        drawWindowShadow(g, x, y, w, h);
        drawRoundedPanel(g, x, y, w, h, 2, t.bgElevated(), t.borderDefault());
    }

    /** Clears outer corner pixels so blitted textures/avatars/banners conform cleanly to 1–2px rounding. */
    public static void drawCornerNotches(GuiGraphicsExtractor g, int x, int y, int w, int h, int r, int outsideBg) {
        if (w <= 2 || h <= 2 || r <= 0 || (outsideBg >>> 24) == 0) return;
        int cr = clampRadius(w, h, r);
        // Top-left & top-right
        g.fill(x, y, x + 1, y + 1, outsideBg);
        g.fill(x + w - 1, y, x + w, y + 1, outsideBg);
        // Bottom-left & bottom-right
        g.fill(x, y + h - 1, x + 1, y + h, outsideBg);
        g.fill(x + w - 1, y + h - 1, x + w, y + h, outsideBg);
        if (cr >= 2) {
            g.fill(x + 1, y, x + 2, y + 1, outsideBg);
            g.fill(x, y + 1, x + 1, y + 2, outsideBg);
            g.fill(x + w - 2, y, x + w - 1, y + 1, outsideBg);
            g.fill(x + w - 1, y + 1, x + w, y + 2, outsideBg);
            g.fill(x + 1, y + h - 1, x + 2, y + h, outsideBg);
            g.fill(x, y + h - 2, x + 1, y + h - 1, outsideBg);
            g.fill(x + w - 2, y + h - 1, x + w - 1, y + h, outsideBg);
            g.fill(x + w - 1, y + h - 2, x + w, y + h - 1, outsideBg);
        }
    }

    /** Clears only the top two outer corner pixels (for full-bleed dissolving banners inside islands). */
    public static void drawTopCornerNotches(GuiGraphicsExtractor g, int x, int y, int w, int r, int outsideBg) {
        if (w <= 4 || r <= 0 || (outsideBg >>> 24) == 0) return;
        g.fill(x, y, x + 1, y + 1, outsideBg);
        g.fill(x + w - 1, y, x + w, y + 1, outsideBg);
        if (r >= 2) {
            g.fill(x + 1, y, x + 2, y + 1, outsideBg);
            g.fill(x, y + 1, x + 1, y + 2, outsideBg);
            g.fill(x + w - 2, y, x + w - 1, y + 1, outsideBg);
            g.fill(x + w - 1, y + 1, x + w, y + 2, outsideBg);
        }
    }

    /** Soft multi-step dissolving banner color fading smoothly into `panelBg` with no hard bottom edge. */
    public static void drawDissolvingBanner(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int bannerH,
            int fadeH,
            int colorRgb,
            int panelBg,
            boolean roundTop
    ) {
        if (w <= 0 || bannerH <= 0) return;
        int solid = 0xFF000000 | (colorRgb & 0xFFFFFF);
        int topTone = activeTheme.light() ? blend(solid, 0xFFFFFFFF, 0.34F) : blend(solid, 0xFF000000, 0.16F);
        int midTone = activeTheme.light() ? blend(solid, panelBg, 0.32F) : blend(solid, panelBg, 0.30F);

        int topH = Math.max(4, bannerH / 2);
        if (roundTop && w > 4) {
            drawRect(g, x + 2, y, w - 4, 1, topTone);
            drawRect(g, x + 1, y + 1, w - 2, 1, topTone);
            if (topH > 2) g.fillGradient(x, y + 2, x + w, y + topH, topTone, midTone);
        } else {
            g.fillGradient(x, y, x + w, y + topH, topTone, midTone);
        }

        int tailStart = y + topH;
        int tailTotal = Math.max(6, (bannerH - topH) + fadeH);
        int steps = 6;
        int prevY = tailStart;
        int prevColor = midTone;
        for (int i = 1; i <= steps; i++) {
            float u = (float) i / (float) steps;
            float eased = u * u * (3.0F - 2.0F * u);
            int nextY = tailStart + Math.round(tailTotal * u);
            int nextColor = blend(midTone, panelBg, eased);
            if (nextY > prevY) {
                g.fillGradient(x, prevY, x + w, nextY, prevColor, nextColor);
            }
            prevY = nextY;
            prevColor = nextColor;
        }
    }

    /** Multi-step fade overlay dissolving an uploaded banner image smoothly into `panelBg`. */
    public static void drawDissolvingImageFade(GuiGraphicsExtractor g, int x, int y, int w, int h, int panelBg) {
        if (w <= 0 || h <= 0) return;
        int rgb = panelBg & 0x00FFFFFF;
        int steps = 5;
        int startY = y + Math.max(0, h / 3);
        int fadeH = (y + h) - startY;
        int prevY = startY;
        int prevAlpha = 0x10;
        for (int i = 1; i <= steps; i++) {
            float u = (float) i / (float) steps;
            int nextY = startY + Math.round(fadeH * u);
            int nextAlpha = i == steps ? 0xFF : Math.round(0x10 + (0xFF - 0x10) * (u * u));
            if (nextY > prevY) {
                g.fillGradient(x, prevY, x + w, nextY, (prevAlpha << 24) | rgb, (nextAlpha << 24) | rgb);
            }
            prevY = nextY;
            prevAlpha = nextAlpha;
        }
    }

    /** Crisp rounded indicator dot (1px rounded at 5px+, square below). */
    public static void drawDot(GuiGraphicsExtractor g, int x, int y, int size, int colorArgb) {
        if (size <= 0 || (colorArgb >>> 24) == 0) return;
        if (size >= 5) {
            if ((colorArgb >>> 24) == 0xFF) {
                g.fill(x + 1, y, x + size - 1, y + size, colorArgb);
                g.fill(x, y + 1, x + size, y + size - 1, colorArgb);
            } else {
                drawRoundedRect(g, x, y, size, size, 1, colorArgb);
            }
        } else {
            drawRect(g, x, y, size, size, colorArgb);
        }
    }

    /** Bottom-right avatar presence dot with 1px rounded cutout, kept inside avatar bounds. */
    static void drawPresenceBadge(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int size,
            String presence,
            int cutoutBg
    ) {
        if (!showPresenceDot(presence)) return;
        int dotSize = size >= 32 ? 6 : 5;
        int dx = x + size - dotSize;
        int dy = y + size - dotSize;
        drawDot(g, dx - 1, dy - 1, dotSize + 2, cutoutBg);
        drawDot(g, dx, dy, dotSize, presenceColor(presence));
    }

    /** Soft layered pixel-rounded drop shadow behind opaque windows, popovers & modals. */
    public static void drawWindowShadow(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        RiftTheme t = activeTheme;
        drawRoundedRect(g, x - 4, y - 1, w + 8, h + 7, 2, t.shadowOuter());
        drawRoundedRect(g, x - 2, y, w + 4, h + 4, 2, t.shadowMid());
        drawRoundedRect(g, x - 1, y + 1, w + 2, h + 1, 2, t.shadowInner());
    }

    /** Exterior-only pixel-rounded shadow that hugs r=2 corners with no gaps or overlap inside the window. */
    public static void drawOuterWindowShadow(GuiGraphicsExtractor g, int x, int y, int w, int h) {
        if (w <= 4 || h <= 4) return;
        RiftTheme t = activeTheme;
        int outer = t.shadowOuter();
        int mid = t.shadowMid();
        int inner = t.shadowInner();

        // Concentric corner inset tables (distances from top/bottom edge)
        int[] winInset = {2, 1};             // matches drawRoundedRect(..., r=2)
        int[] innerInset = {2, 1};           // 1px halo hugging r=2 corners
        int[] midInset = {3, 2, 1};          // 2px halo with smooth rounded corners
        int[] outerInset = {4, 3, 2, 1};     // 3px outer halo with smooth rounded corners

        int inX = x - 1, inY = y, inW = w + 2, inH = h + 1;
        int midX = x - 2, midY = y - 1, midW = w + 4, midH = h + 4;
        int outX = x - 3, outY = y - 2, outW = w + 6, outH = h + 7;

        drawRoundedRing(g, outX, outY, outW, outH, outerInset, midX, midY, midW, midH, midInset, outer);
        drawRoundedRing(g, midX, midY, midW, midH, midInset, inX, inY, inW, inH, innerInset, mid);
        drawRoundedRing(g, inX, inY, inW, inH, innerInset, x, y, w, h, winInset, inner);
    }

    /** Fills pixels inside the outer rounded rect that lie outside the inner rounded rect. */
    private static void drawRoundedRing(
            GuiGraphicsExtractor g,
            int ox, int oy, int ow, int oh, int[] oInset,
            int ix, int iy, int iw, int ih, int[] iInset,
            int colorArgb
    ) {
        if (ow <= 0 || oh <= 0 || (colorArgb >>> 24) == 0) return;
        int yStart = oy;
        int yEnd = oy + oh;

        // Top band where outer or inner corners curve (row-by-row)
        int topCornerEnd = Math.min(yEnd, Math.max(oy + oInset.length, iy + iInset.length));
        for (int py = yStart; py < topCornerEnd; py++) {
            drawRoundedRingRow(g, py, ox, oy, ow, oh, oInset, ix, iy, iw, ih, iInset, colorArgb);
        }

        // Bottom band where outer or inner corners curve (row-by-row)
        int botCornerStart = Math.max(topCornerEnd, Math.min(oy + oh - oInset.length, iy + ih - iInset.length));
        for (int py = botCornerStart; py < yEnd; py++) {
            drawRoundedRingRow(g, py, ox, oy, ow, oh, oInset, ix, iy, iw, ih, iInset, colorArgb);
        }

        // Solid straight middle band (just 2 fills: left strip + right strip)
        if (botCornerStart > topCornerEnd) {
            if (ix > ox) g.fill(ox, topCornerEnd, ix, botCornerStart, colorArgb);
            if (ox + ow > ix + iw) g.fill(ix + iw, topCornerEnd, ox + ow, botCornerStart, colorArgb);
        }
    }

    private static void drawRoundedRingRow(
            GuiGraphicsExtractor g,
            int py,
            int ox, int oy, int ow, int oh, int[] oInset,
            int ix, int iy, int iw, int ih, int[] iInset,
            int colorArgb
    ) {
        int od = Math.min(py - oy, (oy + oh - 1) - py);
        int oPad = od < oInset.length ? oInset[od] : 0;
        int oL = ox + oPad;
        int oR = ox + ow - oPad;
        if (oL >= oR) return;

        if (py < iy || py >= iy + ih) {
            g.fill(oL, py, oR, py + 1, colorArgb);
            return;
        }

        int id = Math.min(py - iy, (iy + ih - 1) - py);
        int iPad = id < iInset.length ? iInset[id] : 0;
        int iL = ix + iPad;
        int iR = ix + iw - iPad;
        if (iL < oR && iL > oL) g.fill(oL, py, iL, py + 1, colorArgb);
        if (iR > oL && iR < oR) g.fill(iR, py, oR, py + 1, colorArgb);
    }

    /** Samples the looping 6-stop Rift Launcher titlebar rainbow palette at phase u in [0, 1). */
    public static int sampleRainbowRgb(float u, boolean light) {
        int[] stops = light ? RiftTheme.RAINBOW_LIGHT : RiftTheme.RAINBOW_DARK;
        float wrapped = u - (float) Math.floor(u);
        float scaled = wrapped * stops.length;
        int i0 = (int) scaled % stops.length;
        int i1 = (i0 + 1) % stops.length;
        float frac = scaled - (float) Math.floor(scaled);
        int c0 = stops[i0];
        int c1 = stops[i1];
        int r = Math.round(((c0 >> 16) & 0xFF) + (((c1 >> 16) & 0xFF) - ((c0 >> 16) & 0xFF)) * frac);
        int gr = Math.round(((c0 >> 8) & 0xFF) + (((c1 >> 8) & 0xFF) - ((c0 >> 8) & 0xFF)) * frac);
        int b = Math.round((c0 & 0xFF) + ((c1 & 0xFF) - (c0 & 0xFF)) * frac);
        return ((r & 0xFF) << 16) | ((gr & 0xFF) << 8) | (b & 0xFF);
    }

    private static final int GLOW_TEX_W = 128;
    private static final int GLOW_TEX_H = 32;
    private static final Identifier RAINBOW_GLOW_TEX_ID =
            Identifier.fromNamespaceAndPath("riftcompanion", "dynamic/rainbow_glow");
    private static final float[] GLOW_GAUSS_MASK = new float[GLOW_TEX_W * GLOW_TEX_H];
    private static int lastGlowMaskW = -1;
    private static int lastGlowMaskH = -1;
    private static int lastGlowMaskPad = -1;
    private static LinearDynamicTexture rainbowGlowTexture;

    /** Bilinear-filtered dynamic texture for smooth, non-pixelated Gaussian light halos. */
    private static final class LinearDynamicTexture extends DynamicTexture {
        LinearDynamicTexture(String label, int w, int h) {
            super(label, w, h, true);
            this.sampler = RenderSystem.getSamplerCache().getClampToEdge(FilterMode.LINEAR);
        }
    }

    /** Rebuilds the isotropic capsule Gaussian mask whenever bar dimensions change (same blur radius on X and Y). */
    private static void ensureGlowMask(int fillW, int h, int pad) {
        if (fillW == lastGlowMaskW && h == lastGlowMaskH && pad == lastGlowMaskPad) return;
        lastGlowMaskW = fillW;
        lastGlowMaskH = h;
        lastGlowMaskPad = pad;

        float gw = fillW + pad * 2.0F;
        float gh = h + pad * 2.0F;
        float halfH = h * 0.5F;
        float spineL = Math.min(halfH, fillW * 0.5F);
        float spineR = fillW - spineL;
        float sigma = Math.max(3.2F, pad * 0.44F);
        float invTwoSigma2 = 1.0F / (2.0F * sigma * sigma);

        float[] dx2 = new float[GLOW_TEX_W];
        float[] edgeX = new float[GLOW_TEX_W];
        for (int px = 0; px < GLOW_TEX_W; px++) {
            float vx = -pad + ((px + 0.5F) / GLOW_TEX_W) * gw;
            float dx = vx < spineL ? (spineL - vx) : (vx > spineR ? (vx - spineR) : 0.0F);
            dx2[px] = dx * dx;
            edgeX[px] = smoothBorderFade(px, GLOW_TEX_W, 2.5F);
        }

        for (int py = 0; py < GLOW_TEX_H; py++) {
            float vy = -pad + ((py + 0.5F) / GLOW_TEX_H) * gh;
            float dy = Math.abs(vy - halfH);
            float dy2 = dy * dy;
            float edgeY = smoothBorderFade(py, GLOW_TEX_H, 3.0F);
            int rowOff = py * GLOW_TEX_W;
            for (int px = 0; px < GLOW_TEX_W; px++) {
                float gauss = (float) Math.exp(-(dx2[px] + dy2) * invTwoSigma2);
                GLOW_GAUSS_MASK[rowOff + px] = gauss * edgeX[px] * edgeY;
            }
        }
    }

    private static float smoothBorderFade(int coord, int size, float margin) {
        float dist = Math.min(coord, (size - 1) - coord);
        if (dist <= 0.0F) return 0.0F;
        if (dist >= margin) return 1.0F;
        float t = dist / margin;
        return t * t * (3.0F - 2.0F * t);
    }

    private static void drawSmoothRainbowGlow(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int fillW,
            int h,
            float waveLen,
            float phase,
            boolean light,
            float glowScale
    ) {
        if (fillW <= 0 || glowScale <= 0.01F) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return;

        if (rainbowGlowTexture == null) {
            try {
                rainbowGlowTexture = new LinearDynamicTexture("rift_rainbow_glow", GLOW_TEX_W, GLOW_TEX_H);
                mc.getTextureManager().register(RAINBOW_GLOW_TEX_ID, rainbowGlowTexture);
            } catch (Throwable ignored) {
                rainbowGlowTexture = null;
                return;
            }
        }

        NativeImage img = rainbowGlowTexture.getPixels();
        if (img == null) return;

        int pad = Math.max(8, Math.round(h * 2.1F));
        ensureGlowMask(fillW, h, pad);

        int gw = fillW + pad * 2;
        int gh = h + pad * 2;
        int[] colRgb = new int[GLOW_TEX_W];
        for (int px = 0; px < GLOW_TEX_W; px++) {
            float vx = -pad + ((px + 0.5F) / GLOW_TEX_W) * gw;
            colRgb[px] = sampleRainbowRgb((vx / waveLen) - phase, light);
        }

        float peakAlpha = (light ? 0.44F : 0.46F) * Math.clamp(glowScale, 0.0F, 1.0F);
        for (int py = 0; py < GLOW_TEX_H; py++) {
            int rowOff = py * GLOW_TEX_W;
            for (int px = 0; px < GLOW_TEX_W; px++) {
                int a = Math.clamp(Math.round(GLOW_GAUSS_MASK[rowOff + px] * peakAlpha * 255.0F), 0, 255);
                // Keep column rainbow RGB even at alpha=0 so GPU bilinear filtering never darkens outer fringes.
                img.setPixel(px, py, (a << 24) | colRgb[px]);
            }
        }
        rainbowGlowTexture.upload();

        g.blit(
                RenderPipelines.GUI_TEXTURED,
                RAINBOW_GLOW_TEX_ID,
                x - pad, y - pad,
                0.0F, 0.0F,
                gw, gh,
                GLOW_TEX_W, GLOW_TEX_H,
                GLOW_TEX_W, GLOW_TEX_H,
                0xFFFFFFFF
        );
    }

    /**
     * Draws Rift Launcher's signature animated flowing rainbow titlebar pill:
     * smooth, non-pixelated Gaussian glow behind a crisp, pixel-rounded rainbow bar.
     * Supports partial fill (`fillFraction`) for the morphing zoom slider mode.
     */
    public static void drawRainbowBar(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            float fillFraction,
            float alphaScale,
            float glowScale
    ) {
        int fillW = Math.round(w * Math.clamp(fillFraction, 0.0F, 1.0F));
        if (fillW <= 0 || h <= 0 || alphaScale <= 0.01F) return;

        boolean light = activeTheme.light();
        float phase = (System.currentTimeMillis() % 7500L) / 7500.0F;
        float waveLen = Math.max(180.0F, w * 1.15F);

        // 1. Soft non-pixelated GPU bilinear Gaussian halo behind the bar
        if (glowScale > 0.01F) {
            drawSmoothRainbowGlow(g, x, y, fillW, h, waveLen, phase, light, glowScale);
        }

        // 2. Crisp pixelated rainbow core bar
        int coreAlpha = Math.clamp(Math.round(255.0F * alphaScale), 0, 255);
        int sheenA = Math.clamp(Math.round((light ? 0x1C : 0x28) * alphaScale), 0, 255);

        int step = 2;
        boolean roundCaps = h >= 3 && fillW >= 4;
        for (int dx = 0; dx < fillW; dx += step) {
            int sw = Math.min(step, fillW - dx);
            int sx = x + dx;
            float u = ((dx + sw * 0.5F) / waveLen) - phase;
            int rgb = sampleRainbowRgb(u, light);

            int core = (coreAlpha << 24) | rgb;
            if (roundCaps && dx == 0) {
                g.fill(sx, y + 1, sx + 1, y + h - 1, core);
                if (sw > 1) {
                    g.fill(sx + 1, y, sx + sw, y + h, core);
                }
            } else if (roundCaps && dx + sw >= fillW) {
                if (sw > 1) {
                    g.fill(sx, y, sx + sw - 1, y + h, core);
                }
                g.fill(sx + sw - 1, y + 1, sx + sw, y + h - 1, core);
            } else {
                g.fill(sx, y, sx + sw, y + h, core);
            }
        }

        // Subtle luminous top sheen across the pixelated core bar
        if (sheenA > 0 && fillW > 2) {
            g.fill(x + 1, y, x + fillW - 1, y + 1, (sheenA << 24) | 0xFFFFFF);
        }
    }

    /** Borderless recessed Rift Launcher input box (`--bg-recessed`, subtle focus hairline). */
    public static void drawInputBox(GuiGraphicsExtractor g, int x, int y, int w, int h, boolean focused) {
        RiftTheme t = activeTheme;
        drawRoundedPanel(g, x, y, w, h, 1, t.bgRecessed(), focused ? t.borderStrong() : 0);
    }

    /** Styled 1px-rounded Rift button surface. */
    public static void drawStyledButton(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            ButtonStyle style,
            boolean active,
            boolean hovered
    ) {
        RiftTheme t = activeTheme;
        int bg;
        int border = 0;
        switch (style) {
            case PRIMARY -> {
                if (!active) {
                    bg = t.bgControlDisabled();
                } else {
                    bg = hovered ? t.accentHover() : t.accent();
                }
            }
            case PLAY -> {
                if (!active) {
                    bg = t.bgControlDisabled();
                } else {
                    drawPlayButton(g, x, y, w, h, hovered);
                    return;
                }
            }
            case DANGER -> {
                if (!active) {
                    bg = t.bgControlDisabled();
                } else {
                    bg = hovered ? t.dangerHover() : t.danger();
                }
            }
            case GHOST -> {
                bg = (hovered && active) ? t.inkHover() : 0;
            }
            default -> { // SECONDARY
                if (!active) {
                    bg = t.bgControlDisabled();
                } else {
                    bg = hovered ? t.bgControlHover() : t.bgControl();
                }
            }
        }
        drawRoundedPanel(g, x, y, w, h, 1, bg, border);
    }

    /** Pistachio Launch/Join button — reserved exclusively for joining servers. */
    public static void drawPlayButton(GuiGraphicsExtractor g, int x, int y, int w, int h, boolean hovered) {
        RiftTheme t = activeTheme;
        int bg = hovered ? t.playHover() : t.play();
        drawRoundedRect(g, x, y, w, h, 1, bg);
        if (w > 4) {
            drawRect(g, x + 1, y, w - 2, 1, 0x44FFFFFF);
        }
    }

    /** Flat crisp pixel-rounded Rift button surface. */
    public static void drawButtonBox(
            GuiGraphicsExtractor g,
            int x,
            int y,
            int w,
            int h,
            boolean primary,
            boolean active,
            boolean hovered
    ) {
        drawStyledButton(g, x, y, w, h, primary ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY, active, hovered);
    }

    /** Visual ink width of Minecraft's bitmap font text (excludes the 1px trailing glyph advance gap). */
    public static int visualTextWidth(Font font, String text) {
        return Math.max(0, font.width(text) - 1);
    }

    public static int visualTextWidth(Font font, Component text) {
        return Math.max(0, font.width(text) - 1);
    }

    /** Optical vertical center Y for Minecraft's 7px cap-height bitmap font (shadow=false). */
    public static int centerTextY(int rectY, int rectH) {
        return rectY + (rectH - FONT_CAP_H) / 2;
    }

    /** Draws left-aligned text optically centered vertically inside a box, always without drop shadow. */
    public static void drawTextCenteredY(GuiGraphicsExtractor g, Font font, String text, int x, int rectY, int rectH, int color) {
        g.text(font, text, x, centerTextY(rectY, rectH), color, false);
    }

    public static void drawTextCenteredY(GuiGraphicsExtractor g, Font font, Component text, int x, int rectY, int rectH, int color) {
        g.text(font, text, x, centerTextY(rectY, rectH), color, false);
    }

    /** Draws horizontally centered text at an explicit Y coordinate, ALWAYS without drop shadow. */
    public static void drawCenteredText(GuiGraphicsExtractor g, Font font, String text, int centerX, int y, int color) {
        g.text(font, text, centerX - visualTextWidth(font, text) / 2, y, color, false);
    }

    public static void drawCenteredText(GuiGraphicsExtractor g, Font font, Component text, int centerX, int y, int color) {
        g.text(font, text, centerX - visualTextWidth(font, text) / 2, y, color, false);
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
        int tx = rectX + (rectW - visualTextWidth(font, text)) / 2;
        int ty = centerTextY(rectY, rectH);
        g.text(font, text, tx, ty, color, false);
    }

    public static void drawTextCentered(
            GuiGraphicsExtractor g,
            Font font,
            Component text,
            int rectX,
            int rectY,
            int rectW,
            int rectH,
            int color
    ) {
        int tx = rectX + (rectW - visualTextWidth(font, text)) / 2;
        int ty = centerTextY(rectY, rectH);
        g.text(font, text, tx, ty, color, false);
    }

    /** Centers a compact icon and its label together inside a button. */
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
        int tw = visualTextWidth(font, text);
        int totalW = RiftIcons.SMALL_SIZE + gap + tw;
        int startX = rectX + (rectW - totalW) / 2;
        int iconY = rectY + (rectH - RiftIcons.SMALL_SIZE) / 2;
        RiftIcons.draw(g, icon, startX, iconY, iconColor);
        g.text(font, text, startX + RiftIcons.SMALL_SIZE + gap, centerTextY(rectY, rectH), textColor, false);
    }

    /** Centers a crisp 9x9 compact icon and its label together inside a compact action button. */
    public static void drawCompactIconTextCentered(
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
        int tw = visualTextWidth(font, text);
        int iconSz = icon.compactSize();
        int totalW = iconSz + gap + tw;
        int startX = rectX + (rectW - totalW) / 2;
        int iconY = rectY + (rectH - iconSz) / 2;
        RiftIcons.drawCompact(g, icon, startX, iconY, iconColor);
        g.text(font, text, startX + iconSz + gap, centerTextY(rectY, rectH), textColor, false);
    }

    /** Compact pixel-rounded tag / badge. */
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
        drawRoundedPanel(g, x, y, w, h, 1, bg, border);
        drawTextCentered(g, font, text, x, y, w, h, textColor);
    }

    /** Neutral borderless pixel-rounded toggle switch matching `src/shared/ui/Switch.tsx`. */
    public static void drawSwitch(GuiGraphicsExtractor g, int x, int y, int w, int h, boolean checked) {
        RiftTheme t = activeTheme;
        int trackBg = checked ? t.switchOn() : t.switchOff();
        drawRoundedRect(g, x, y, w, h, 2, trackBg);

        int knobSize = Math.max(6, h - 4);
        int knobX = checked ? (x + w - knobSize - 2) : (x + 2);
        int knobY = y + 2;
        int knobColor = checked ? t.switchThumbOn() : t.switchThumbOff();
        drawRoundedRect(g, knobX, knobY, knobSize, knobSize, 1, knobColor);
    }

    public static void drawHorizontalLine(GuiGraphicsExtractor g, int x, int y, int w, int color) {
        if (w <= 0 || (color >>> 24) == 0) return;
        g.fill(x, y, x + w, y + 1, color);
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

    /** Returns true when presence warrants a visible indicator dot (offline has no dot). */
    public static boolean showPresenceDot(String presence) {
        return "in_game".equalsIgnoreCase(presence)
                || "online".equalsIgnoreCase(presence)
                || "dnd".equalsIgnoreCase(presence);
    }

    /** Borderless pixel-rounded player head with subtle presence dot for active states only. */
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
        PlayerSkin skin = resolvePlayerSkin(mc, uuid, username);
        PlayerFaceExtractor.extractRenderState(g, skin, x, y, size);
        drawCornerNotches(g, x, y, size, size, 1, cutoutBg);

        drawPresenceBadge(g, x, y, size, presence, cutoutBg);
    }

    public static int presenceColor(String presence) {
        RiftTheme t = activeTheme;
        if (presence == null) return t.toneOffline();
        return switch (presence) {
            case "in_game" -> t.toneInfo();
            case "online" -> t.toneSuccess();
            case "dnd" -> t.toneWarnIcon();
            default -> t.toneOffline();
        };
    }

    public static int presenceTextColor(String presence) {
        RiftTheme t = activeTheme;
        if (presence == null) return t.textMuted();
        return switch (presence) {
            case "in_game" -> t.toneInfo();
            case "online" -> t.toneSuccess();
            case "dnd" -> t.toneWarn();
            default -> t.textMuted();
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
