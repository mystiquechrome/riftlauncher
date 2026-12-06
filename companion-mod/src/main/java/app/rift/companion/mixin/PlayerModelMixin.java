package app.rift.companion.mixin;

import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.mc.RiftAvatarRenderData;
import net.minecraft.client.model.HumanoidModel;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Applies {@link VanillaPartMask} visibility cleanly inside {@link PlayerModel#setupAnim(AvatarRenderState)}
 * so MC 26.3's deferred {@code ModelFeatureRenderer} respects hidden vanilla limbs while keeping
 * every part's bone transforms intact for attached Blockbench geometry.
 */
@Mixin(PlayerModel.class)
public abstract class PlayerModelMixin extends HumanoidModel<AvatarRenderState> {
    @Shadow @Final public ModelPart leftSleeve;
    @Shadow @Final public ModelPart rightSleeve;
    @Shadow @Final public ModelPart leftPants;
    @Shadow @Final public ModelPart rightPants;
    @Shadow @Final public ModelPart jacket;

    protected PlayerModelMixin(ModelPart root) {
        super(root);
    }

    @Inject(
            method = "setupAnim(Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;)V",
            at = @At("TAIL")
    )
    private void rift$applyVanillaMask(AvatarRenderState state, CallbackInfo ci) {
        // Always restore inner skipDraw flags first so non-customized players stay 100% untouched
        this.head.visible = true;
        this.head.skipDraw = false;
        this.body.skipDraw = false;
        this.rightArm.skipDraw = false;
        this.leftArm.skipDraw = false;
        this.rightLeg.skipDraw = false;
        this.leftLeg.skipDraw = false;

        RiftAvatarRenderData data = state.getData(RiftAvatarRenderData.KEY);
        if (data == null || data.vanillaMask() == null || data.vanillaMask().isEmpty()) {
            return;
        }

        VanillaPartMask mask = data.vanillaMask();
        if (mask.hideHead())        this.head.skipDraw = true;
        if (mask.hideHat())         this.hat.visible = false;
        if (mask.hideBody())        this.body.skipDraw = true;
        if (mask.hideJacket())      this.jacket.visible = false;
        if (mask.hideRightArm())    this.rightArm.skipDraw = true;
        if (mask.hideRightSleeve()) this.rightSleeve.visible = false;
        if (mask.hideLeftArm())     this.leftArm.skipDraw = true;
        if (mask.hideLeftSleeve())  this.leftSleeve.visible = false;
        if (mask.hideRightLeg())    this.rightLeg.skipDraw = true;
        if (mask.hideRightPants())  this.rightPants.visible = false;
        if (mask.hideLeftLeg())     this.leftLeg.skipDraw = true;
        if (mask.hideLeftPants())   this.leftPants.visible = false;
    }
}
