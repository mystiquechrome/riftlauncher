package app.rift.companion.mixin;

import app.rift.companion.avatar.mc.RiftGuiPipBridge;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.renderer.state.gui.GuiRenderState;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;
import net.minecraft.util.Mth;
import org.joml.Matrix3x2fStack;
import org.joml.Vector2f;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;

import java.util.function.Function;

@Mixin(GuiGraphicsExtractor.class)
public abstract class GuiGraphicsExtractorMixin implements RiftGuiPipBridge {
    @Shadow @Final private GuiRenderState guiRenderState;
    @Shadow @Final private GuiGraphicsExtractor.ScissorStack scissorStack;
    @Shadow @Final private Matrix3x2fStack pose;

    @Override
    public void rift$submitPip(Function<ScreenRectangle, PictureInPictureRenderState> factory) {
        this.guiRenderState.addPicturesInPictureState(factory.apply(this.scissorStack.peek()));
    }

    @Override
    public void rift$enableScissorOuter(int x0, int y0, int x1, int y1) {
        Vector2f min = this.pose.transformPosition(x0, y0, new Vector2f());
        Vector2f max = this.pose.transformPosition(x1, y1, new Vector2f());
        float eps = 1.0e-4F;
        int left = Mth.floor(min.x + eps);
        int top = Mth.floor(min.y + eps);
        int right = Mth.ceil(max.x - eps);
        int bottom = Mth.ceil(max.y - eps);
        this.scissorStack.push(new ScreenRectangle(left, top, Math.max(0, right - left), Math.max(0, bottom - top)));
    }
}
