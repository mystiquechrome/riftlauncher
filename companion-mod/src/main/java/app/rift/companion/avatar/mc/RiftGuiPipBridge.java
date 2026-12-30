package app.rift.companion.avatar.mc;

import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;

import java.util.function.Function;

/** Duck interface mixed into {@code GuiGraphicsExtractor} to submit custom PictureInPicture states cleanly. */
public interface RiftGuiPipBridge {
    void rift$submitPip(Function<ScreenRectangle, PictureInPictureRenderState> factory);

    /**
     * Pushes a scissor rectangle in current pose space rounded outward (floor min, ceil max)
     * so fractional Hub-to-Minecraft scale ratios never clip borders inside the requested region.
     */
    void rift$enableScissorOuter(int x0, int y0, int x1, int y1);
}
