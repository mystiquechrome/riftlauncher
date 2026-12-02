package app.rift.companion.ui;

import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.resources.Identifier;

import java.util.EnumMap;
import java.util.Map;

/**
 * Crisp 48x48 SDF anti-aliased icons matching Rift Launcher's Solar/Lucide aesthetic.
 * Rendered once into LinearDynamicTextures and tinted dynamically with any ARGB color.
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
        SEND,
        BACK,
        CHEVRON_RIGHT,
        EXTERNAL,
        PLAY,
        STAR,
        TRASH,
        REFRESH,
        PAPERCLIP,
        PROFILE
    }

    private static final int TEX_SIZE = 64;
    private static final Map<Icon, Identifier> CACHE = new EnumMap<>(Icon.class);

    private RiftIcons() {}

    public static void draw(GuiGraphicsExtractor g, Icon icon, int x, int y, int size, int colorArgb) {
        if ((colorArgb >>> 24) == 0 || size <= 0) return;
        Identifier id = getOrCreate(icon);
        if (id == null) return;
        g.blit(
                RenderPipelines.GUI_TEXTURED,
                id,
                x, y,
                0.0F, 0.0F,
                size, size,
                TEX_SIZE, TEX_SIZE,
                TEX_SIZE, TEX_SIZE,
                colorArgb
        );
    }

    private static Identifier getOrCreate(Icon icon) {
        Identifier existing = CACHE.get(icon);
        if (existing != null) return existing;

        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.getTextureManager() == null) return null;

        NativeImage img = renderIcon(icon);
        Identifier id = Identifier.fromNamespaceAndPath("riftcompanion", "dynamic/icon_" + icon.name().toLowerCase());
        mc.getTextureManager().register(id, new LinearDynamicTexture("rift_icon_" + icon.name(), img));
        CACHE.put(icon, id);
        return id;
    }

    // ---- SDF Icon Rasterizer (coordinates normalized to [0..24] like Lucide/Solar 24x24 viewBox) ----

    private static NativeImage renderIcon(Icon icon) {
        NativeImage img = new NativeImage(TEX_SIZE, TEX_SIZE, true);
        float scale = 24.0F / TEX_SIZE;
        float aa = 0.65F * scale;

        for (int py = 0; py < TEX_SIZE; py++) {
            float y = (py + 0.5F) * scale;
            for (int px = 0; px < TEX_SIZE; px++) {
                float x = (px + 0.5F) * scale;
                float d = evaluateIconSdf(icon, x, y);
                float alpha = clamp01(0.5F - d / (2.0F * aa));
                int a = Math.round(alpha * 255.0F);
                img.setPixel(px, py, a > 0 ? (a << 24) | 0x00FFFFFF : 0);
            }
        }
        return img;
    }

    private static float evaluateIconSdf(Icon icon, float x, float y) {
        final float sw = 1.05F; // clean 2.1px Lucide/Solar stroke half-width
        return switch (icon) {
            case RIFT_LOGO -> {
                // Faceted Rift diamond with diagonal center rift cut
                float diamond = (Math.abs(x - 12.0F) * 1.15F + Math.abs(y - 12.0F) * 0.92F) - 9.2F;
                float cut = sdSegment(x, y, 13.8F, 3.2F, 10.2F, 20.8F) - 1.15F;
                yield Math.max(diamond, -cut);
            }
            case PLAYERS -> {
                // Primary person (left-center) + secondary person (right)
                float head1 = sdCircle(x, y, 9.2F, 7.6F, 3.4F);
                float body1 = sdCapsule(x, y, 5.2F, 17.8F, 13.2F, 17.8F, 3.1F);
                body1 = Math.max(body1, y - 19.6F);
                float p1 = Math.min(head1, body1);

                float head2 = sdCircle(x, y, 16.8F, 8.8F, 2.5F);
                float body2 = sdCapsule(x, y, 14.8F, 17.8F, 19.6F, 17.8F, 2.4F);
                body2 = Math.max(body2, y - 19.4F);
                // Cut small separation gap between persons
                float p2 = Math.max(Math.min(head2, body2), -(body1 - 1.2F));
                yield Math.min(p1, p2);
            }
            case PROFILE -> {
                float head = sdCircle(x, y, 12.0F, 7.6F, 3.8F);
                float shoulders = sdCapsule(x, y, 6.8F, 18.2F, 17.2F, 18.2F, 3.4F);
                shoulders = Math.max(shoulders, y - 20.0F);
                yield Math.min(head, shoulders);
            }
            case WARDROBE -> {
                // Clean t-shirt silhouette (matching SolarSkinsIcon)
                float torso = sdRoundBox(x - 12.0F, y - 13.8F, 5.0F, 6.6F, 1.4F);
                float sleeves = sdRoundBox(x - 12.0F, y - 8.2F, 9.2F, 2.8F, 1.3F);
                float shirt = Math.min(torso, sleeves);
                float neckCut = sdCircle(x, y, 12.0F, 4.4F, 2.9F);
                yield Math.max(shirt, -neckCut);
            }
            case SCREENSHOTS -> {
                // Camera body + top viewfinder bump + cutout lens ring
                float body = sdRoundBox(x - 12.0F, y - 13.2F, 8.8F, 6.2F, 2.2F);
                float top = sdRoundBox(x - 12.0F, y - 6.6F, 3.6F, 1.6F, 0.9F);
                float cam = Math.min(body, top);
                float lensOuter = sdCircle(x, y, 12.0F, 13.3F, 3.6F);
                float lensInner = sdCircle(x, y, 12.0F, 13.3F, 1.8F);
                float ringCut = Math.max(lensOuter, -lensInner);
                yield Math.max(cam, -ringCut);
            }
            case MODPACK -> {
                // Clean hexagon / isometric cube with crisp inner Y seam
                float hx = Math.abs(x - 12.0F);
                float hy = Math.abs(y - 12.0F);
                float hex = Math.max(hx * 0.866025F + hy * 0.5F, hy) - 8.8F;
                float outline = Math.abs(hex) - 0.95F;
                float s1 = sdSegment(x, y, 12.0F, 12.0F, 12.0F, 20.5F) - 0.88F;
                float s2 = sdSegment(x, y, 12.0F, 12.0F, 4.5F, 7.6F) - 0.88F;
                float s3 = sdSegment(x, y, 12.0F, 12.0F, 19.5F, 7.6F) - 0.88F;
                yield Math.min(outline, Math.min(s1, Math.min(s2, s3)));
            }
            case SETTINGS -> {
                // 8-tooth gear + center hole
                float dx = x - 12.0F;
                float dy = y - 12.0F;
                float r = (float) Math.hypot(dx, dy);
                double angle = Math.atan2(dy, dx);
                float tooth = (float) (Math.cos(angle * 8.0) * 1.15);
                float outer = r - (7.6F + tooth);
                float hole = sdCircle(x, y, 12.0F, 12.0F, 3.1F);
                yield Math.max(outer, -hole);
            }
            case SEARCH -> {
                float ring = Math.abs(sdCircle(x, y, 10.5F, 10.5F, 5.8F)) - sw;
                float handle = sdSegment(x, y, 14.9F, 14.9F, 19.8F, 19.8F) - sw;
                yield Math.min(ring, handle);
            }
            case CLOSE -> {
                float d1 = sdSegment(x, y, 6.5F, 6.5F, 17.5F, 17.5F) - sw;
                float d2 = sdSegment(x, y, 17.5F, 6.5F, 6.5F, 17.5F) - sw;
                yield Math.min(d1, d2);
            }
            case PLUS -> {
                float h = sdSegment(x, y, 5.5F, 12.0F, 18.5F, 12.0F) - sw;
                float v = sdSegment(x, y, 12.0F, 5.5F, 12.0F, 18.5F) - sw;
                yield Math.min(h, v);
            }
            case MINUS -> sdSegment(x, y, 5.5F, 12.0F, 18.5F, 12.0F) - sw;
            case CHECK -> {
                float a = sdSegment(x, y, 5.5F, 12.6F, 10.0F, 17.2F) - 1.15F;
                float b = sdSegment(x, y, 10.0F, 17.2F, 18.8F, 7.2F) - 1.15F;
                yield Math.min(a, b);
            }
            case SEND -> {
                // Clean right-pointing paper plane / arrow
                float a = sdSegment(x, y, 4.8F, 12.0F, 19.2F, 12.0F) - sw;
                float b = sdSegment(x, y, 13.0F, 6.2F, 19.2F, 12.0F) - sw;
                float c = sdSegment(x, y, 13.0F, 17.8F, 19.2F, 12.0F) - sw;
                yield Math.min(a, Math.min(b, c));
            }
            case BACK -> {
                float a = sdSegment(x, y, 5.2F, 12.0F, 18.8F, 12.0F) - sw;
                float b = sdSegment(x, y, 11.2F, 6.2F, 5.2F, 12.0F) - sw;
                float c = sdSegment(x, y, 11.2F, 17.8F, 5.2F, 12.0F) - sw;
                yield Math.min(a, Math.min(b, c));
            }
            case CHEVRON_RIGHT -> {
                float a = sdSegment(x, y, 9.2F, 6.4F, 15.2F, 12.0F) - sw;
                float b = sdSegment(x, y, 15.2F, 12.0F, 9.2F, 17.6F) - sw;
                yield Math.min(a, b);
            }
            case EXTERNAL -> {
                float diag = sdSegment(x, y, 7.0F, 17.0F, 17.2F, 6.8F) - sw;
                float top = sdSegment(x, y, 10.6F, 6.8F, 17.2F, 6.8F) - sw;
                float right = sdSegment(x, y, 17.2F, 6.8F, 17.2F, 13.4F) - sw;
                yield Math.min(diag, Math.min(top, right));
            }
            case PLAY -> sdTriangle(x, y, 7.5F, 5.5F, 7.5F, 18.5F, 18.5F, 12.0F) - 0.8F;
            case STAR -> {
                // 5-point crisp star
                float dx = x - 12.0F;
                float dy = y - 12.2F;
                double ang = Math.atan2(dy, dx) + Math.PI / 2.0;
                double seg = (2.0 * Math.PI) / 5.0;
                double local = ((ang % seg) + seg) % seg;
                if (local > seg * 0.5) local = seg - local;
                float r = (float) Math.hypot(dx, dy);
                float px = (float) (r * Math.sin(local));
                float py = (float) (-r * Math.cos(local));
                yield sdSegment(px, py, 0.0F, -8.5F, 2.8F, -3.5F) < 0 ? -1 :
                        sdTriangle(px, py, 0.0F, 0.0F, 0.0F, -8.5F, 3.0F, -3.6F);
            }
            case TRASH -> {
                float lid = sdSegment(x, y, 5.5F, 7.2F, 18.5F, 7.2F) - 0.95F;
                float handle = sdSegment(x, y, 9.5F, 5.2F, 14.5F, 5.2F) - 0.85F;
                float bin = Math.abs(sdRoundBox(x - 12.0F, y - 14.2F, 5.2F, 5.8F, 1.4F)) - 0.9F;
                float l1 = sdSegment(x, y, 10.2F, 11.2F, 10.2F, 17.2F) - 0.8F;
                float l2 = sdSegment(x, y, 13.8F, 11.2F, 13.8F, 17.2F) - 0.8F;
                yield Math.min(Math.min(lid, handle), Math.min(bin, Math.min(l1, l2)));
            }
            case REFRESH -> {
                float dx = x - 12.0F;
                float dy = y - 12.0F;
                float r = (float) Math.hypot(dx, dy);
                double ang = Math.atan2(dy, dx);
                float arc = Math.abs(r - 6.6F) - sw;
                // Open gap on right side
                if (ang > -0.58 && ang < 0.58) arc = 10.0F;
                float head1 = sdSegment(x, y, 17.6F, 4.8F, 17.6F, 8.8F) - sw;
                float head2 = sdSegment(x, y, 13.6F, 8.8F, 17.6F, 8.8F) - sw;
                yield Math.min(arc, Math.min(head1, head2));
            }
            case PAPERCLIP -> {
                float outer = Math.abs(sdCapsule(x, y, 12.0F, 7.5F, 12.0F, 16.5F, 4.0F)) - 0.92F;
                float cut = sdRoundBox(x - 15.2F, y - 16.5F, 2.2F, 3.2F, 0.5F);
                yield Math.max(outer, -cut);
            }
        };
    }

    private static float sdCircle(float x, float y, float cx, float cy, float r) {
        return (float) Math.hypot(x - cx, y - cy) - r;
    }

    private static float sdRoundBox(float px, float py, float bx, float by, float r) {
        float qx = Math.abs(px) - bx + r;
        float qy = Math.abs(py) - by + r;
        return (float) Math.hypot(Math.max(qx, 0.0F), Math.max(qy, 0.0F))
                + Math.min(Math.max(qx, qy), 0.0F) - r;
    }

    private static float sdSegment(float px, float py, float ax, float ay, float bx, float by) {
        float pax = px - ax, pay = py - ay;
        float bax = bx - ax, bay = by - ay;
        float denom = bax * bax + bay * bay;
        float h = denom < 1e-6F ? 0.0F : clamp01((pax * bax + pay * bay) / denom);
        return (float) Math.hypot(pax - bax * h, pay - bay * h);
    }

    private static float sdCapsule(float px, float py, float ax, float ay, float bx, float by, float r) {
        return sdSegment(px, py, ax, ay, bx, by) - r;
    }

    private static float sdTriangle(float px, float py, float x0, float y0, float x1, float y1, float x2, float y2) {
        float e0x = x1 - x0, e0y = y1 - y0;
        float e1x = x2 - x1, e1y = y2 - y1;
        float e2x = x0 - x2, e2y = y0 - y2;

        float v0x = px - x0, v0y = py - y0;
        float v1x = px - x1, v1y = py - y1;
        float v2x = px - x2, v2y = py - y2;

        float pq0x = v0x - e0x * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
        float pq0y = v0y - e0y * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
        float pq1x = v1x - e1x * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
        float pq1y = v1y - e1y * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
        float pq2x = v2x - e2x * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));
        float pq2y = v2y - e2y * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));

        float s = Math.signum(e0x * e2y - e0y * e2x);
        float d0 = pq0x * pq0x + pq0y * pq0y;
        float d1 = pq1x * pq1x + pq1y * pq1y;
        float d2 = pq2x * pq2x + pq2y * pq2y;
        float minD = Math.min(d0, Math.min(d1, d2));

        float c0 = s * (v0x * e0y - v0y * e0x);
        float c1 = s * (v1x * e1y - v1y * e1x);
        float c2 = s * (v2x * e2y - v2y * e2x);
        float inside = Math.min(c0, Math.min(c1, c2));
        return (float) Math.sqrt(minD) * (inside >= 0 ? -1.0F : 1.0F);
    }

    private static float clamp01(float v) {
        return Math.max(0.0F, Math.min(1.0F, v));
    }
}
