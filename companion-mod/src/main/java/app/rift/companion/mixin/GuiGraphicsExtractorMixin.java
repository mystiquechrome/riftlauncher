package app.rift.companion.mixin;

import app.rift.companion.avatar.mc.RiftGuiPipBridge;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.GuiRenderState;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;

import java.util.function.Function;

@Mixin(GuiGraphicsExtractor.class)
public abstract class GuiGraphicsExtractorMixin implements RiftGuiPipBridge {
    @Shadow @Final private GuiRenderState guiRenderState;
    @Shadow @Final private GuiGraphicsExtractor.ScissorStack scissorStack;

    @Override
    public void rift$submitPip(Function<ScreenRectangle, PictureInPictureRenderState> factory) {
        this.guiRenderState.addPicturesInPictureState(factory.apply(this.scissorStack.peek()));
    }
}
