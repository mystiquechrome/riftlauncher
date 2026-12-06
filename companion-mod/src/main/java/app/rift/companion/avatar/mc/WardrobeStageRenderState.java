package app.rift.companion.avatar.mc;

import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.WardrobeAsset;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;
import net.minecraft.world.entity.player.PlayerSkin;

import java.util.List;

/**
 * Picture-in-Picture render state for the live 3D Wardrobe preview stage,
 * rendering the player's live skin + active custom Blockbench avatar + all equipped cosmetics + animations.
 */
public record WardrobeStageRenderState(
        PlayerSkin skin,
        WardrobeAsset activeAvatar,
        List<WardrobeAsset> cosmetics,
        VanillaPartMask vanillaMask,
        PlayerSnapshot snapshot,
        String manualAnimationName,
        double manualAnimStartSec,
        long storageGeneration,
        float rotationX,
        float rotationY,
        float panX,
        float panY,
        float scale,
        int x0,
        int y0,
        int x1,
        int y1,
        ScreenRectangle scissorArea,
        ScreenRectangle bounds
) implements PictureInPictureRenderState {
    public WardrobeStageRenderState(
            PlayerSkin skin,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            VanillaPartMask vanillaMask,
            PlayerSnapshot snapshot,
            String manualAnimationName,
            double manualAnimStartSec,
            long storageGeneration,
            float rotationX,
            float rotationY,
            float panX,
            float panY,
            float scale,
            int x0,
            int y0,
            int x1,
            int y1,
            ScreenRectangle scissorArea
    ) {
        this(
                skin, activeAvatar, cosmetics, vanillaMask, snapshot,
                manualAnimationName, manualAnimStartSec, storageGeneration,
                rotationX, rotationY, panX, panY, scale,
                x0, y0, x1, y1,
                scissorArea,
                PictureInPictureRenderState.getBounds(x0, y0, x1, y1, scissorArea)
        );
    }
}
