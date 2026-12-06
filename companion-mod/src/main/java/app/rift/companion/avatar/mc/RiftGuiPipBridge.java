package app.rift.companion.avatar.mc;

import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;

import java.util.function.Function;

/** Duck interface mixed into {@code GuiGraphicsExtractor} to submit custom PictureInPicture states cleanly. */
public interface RiftGuiPipBridge {
    void rift$submitPip(Function<ScreenRectangle, PictureInPictureRenderState> factory);
}
