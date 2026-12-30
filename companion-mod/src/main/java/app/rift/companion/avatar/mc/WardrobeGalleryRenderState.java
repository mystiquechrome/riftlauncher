package app.rift.companion.avatar.mc;

import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;
import net.minecraft.world.entity.player.PlayerSkin;

import java.util.List;
import java.util.Objects;

/**
 * Single batched Picture-in-Picture render state that draws all visible 3D Wardrobe catalog
 * card thumbnails in one GPU pass (and caches the resulting GPU texture between frames when
 * scroll, filters, and storage generation are unchanged).
 */
public record WardrobeGalleryRenderState(
        PlayerSkin skin,
        long storageGeneration,
        List<Entry> entries,
        int x0,
        int y0,
        int x1,
        int y1,
        ScreenRectangle scissorArea,
        ScreenRectangle bounds,
        int cacheKey
) implements PictureInPictureRenderState {

    /**
     * One 3D miniature positioned inside the gallery viewport.
     * Coordinates {@code relCenterX} and {@code relBottomY} are in raw GUI pixels relative to {@code (x0, y0)}.
     */
    public record Entry(
            String keyId,
            float relCenterX,
            float relBottomY,
            float itemScale,
            float yawDeg,
            float pitchDeg,
            float pivotY,
            float extraY,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            VanillaPartMask vanillaMask,
            WardrobeStorage.EmoteEntry emote
    ) {
        int stableHash() {
            int h = Objects.hash(
                    keyId,
                    Math.round(relCenterX * 4.0F),
                    Math.round(relBottomY * 4.0F),
                    Math.round(itemScale * 16.0F),
                    Math.round(yawDeg * 2.0F),
                    Math.round(pitchDeg * 2.0F),
                    Math.round(extraY * 32.0F),
                    vanillaMask != null ? vanillaMask.bits() : 0
            );
            if (activeAvatar != null) {
                h = 31 * h + activeAvatar.id().hashCode();
                h = 31 * h + Long.hashCode(activeAvatar.lastModifiedMs());
            }
            if (cosmetics != null) {
                for (WardrobeAsset c : cosmetics) {
                    h = 31 * h + c.id().hashCode();
                }
            }
            return h;
        }
    }

    public WardrobeGalleryRenderState(
            PlayerSkin skin,
            long storageGeneration,
            List<Entry> entries,
            int x0,
            int y0,
            int x1,
            int y1,
            ScreenRectangle scissorArea
    ) {
        this(
                skin,
                storageGeneration,
                entries,
                x0, y0, x1, y1,
                scissorArea,
                PictureInPictureRenderState.getBounds(x0, y0, x1, y1, scissorArea),
                computeCacheKey(skin, storageGeneration, entries, x0, y0, x1, y1)
        );
    }

    @Override
    public float scale() {
        return 1.0F;
    }

    private static int computeCacheKey(
            PlayerSkin skin,
            long gen,
            List<Entry> entries,
            int x0, int y0, int x1, int y1
    ) {
        int h = Objects.hash(
                skin != null ? skin.body().texturePath().toString() : "",
                skin != null ? skin.model().name() : "",
                gen,
                x0, y0, x1, y1,
                entries.size()
        );
        for (Entry e : entries) {
            h = 31 * h + e.stableHash();
        }
        return h;
    }
}
