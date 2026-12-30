package app.rift.companion.mixin;

import app.rift.companion.ui.RiftHubScreen;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.resource.CrossFrameResourcePool;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.GameRenderer;
import net.minecraft.client.renderer.LevelTargetBundle;
import net.minecraft.client.renderer.PostChain;
import net.minecraft.resources.Identifier;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Applies a deeper frosted-glass blur pass exclusively while {@link RiftHubScreen}
 * is open with window transparency enabled, matching Rift Launcher's macOS vibrancy.
 */
@Mixin(GameRenderer.class)
public abstract class GameRendererBlurMixin {
    @Unique
    private static final Identifier RIFT_HUB_BLUR_ID =
            Identifier.fromNamespaceAndPath("riftcompanion", "hub_blur");

    @Shadow @Final private Minecraft minecraft;
    @Shadow @Final private RenderTarget mainRenderTarget;
    @Shadow @Final private CrossFrameResourcePool resourcePool;

    @Inject(method = "processBlurEffect", at = @At("HEAD"), cancellable = true)
    private void rift$processHubFrostedBlur(CallbackInfo ci) {
        if (this.minecraft == null) return;
        if (!(this.minecraft.gui.screen() instanceof RiftHubScreen hub) || !hub.isTransparentBlurActive()) {
            return;
        }
        PostChain postChain = this.minecraft.getShaderManager()
                .getPostChain(RIFT_HUB_BLUR_ID, LevelTargetBundle.MAIN_TARGETS);
        if (postChain != null) {
            postChain.process(this.mainRenderTarget, this.resourcePool);
            ci.cancel();
        }
    }
}
