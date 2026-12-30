package app.rift.companion.mixin;

import app.rift.companion.avatar.core.VanillaBone;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.VanillaPoseOverrides;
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
 * Thin MC 26.3 Mixin on {@link PlayerModel}:
 * 1. Applies {@link VanillaPartMask} visibility cleanly inside {@link PlayerModel#setupAnim(AvatarRenderState)}
 *    while keeping every part's bone transforms intact for attached Blockbench geometry.
 * 2. Applies smooth {@link VanillaPoseOverrides} (emotes &amp; {@code override_vanilla} animations) directly
 *    to vanilla humanoid parts so emotes work seamlessly on plain Vanilla skins AND attached cosmetics!
 */
@Mixin(PlayerModel.class)
public abstract class PlayerModelMixin extends HumanoidModel<AvatarRenderState> {
    private static final float DEG_TO_RAD = (float) (Math.PI / 180.0);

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
    private void rift$applyVanillaMaskAndOverrides(AvatarRenderState state, CallbackInfo ci) {
        // Always restore inner skipDraw flags first so non-customized players stay 100% untouched
        this.head.visible = true;
        this.head.skipDraw = false;
        this.body.skipDraw = false;
        this.rightArm.skipDraw = false;
        this.leftArm.skipDraw = false;
        this.rightLeg.skipDraw = false;
        this.leftLeg.skipDraw = false;

        RiftAvatarRenderData data = state.getData(RiftAvatarRenderData.KEY);
        if (data == null) {
            return;
        }

        // 1. Apply smooth vanilla skeleton overrides (emotes / override_vanilla clips)
        VanillaPoseOverrides overrides = data.vanillaOverrides();
        if (overrides != null && !overrides.isEmpty()) {
            applyBoneOverride(this.head, overrides.get(VanillaBone.HEAD));
            applyBoneOverride(this.body, overrides.get(VanillaBone.BODY));
            applyBoneOverride(this.rightArm, overrides.get(VanillaBone.RIGHT_ARM));
            applyBoneOverride(this.leftArm, overrides.get(VanillaBone.LEFT_ARM));
            applyBoneOverride(this.rightLeg, overrides.get(VanillaBone.RIGHT_LEG));
            applyBoneOverride(this.leftLeg, overrides.get(VanillaBone.LEFT_LEG));
        }

        // 2. Apply vanilla body-part visibility mask
        VanillaPartMask mask = data.vanillaMask();
        if (mask == null || mask.isEmpty()) {
            return;
        }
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

    /**
     * Converts Blockbench Y-up degrees/pixels into Minecraft Y-down {@link ModelPart} transforms:
     * {@code mc_xRot = -toRad(bb_rotX)}, {@code mc_yRot = +toRad(bb_rotY)}, {@code mc_zRot = -toRad(bb_rotZ)},
     * {@code mc_pos = (+bb_posX, -bb_posY, +bb_posZ)}.
     */
    private static void applyBoneOverride(ModelPart part, VanillaPoseOverrides.BoneOverride ov) {
        if (part == null || ov == null || !ov.active()) return;
        float keep = 1.0F - Math.clamp(ov.overrideWeight(), 0.0F, 1.0F);
        float rx = -ov.rotXDeg() * DEG_TO_RAD;
        float ry =  ov.rotYDeg() * DEG_TO_RAD;
        float rz = -ov.rotZDeg() * DEG_TO_RAD;

        part.xRot = part.xRot * keep + rx;
        part.yRot = part.yRot * keep + ry;
        part.zRot = part.zRot * keep + rz;

        part.x += ov.posX();
        part.y -= ov.posY();
        part.z += ov.posZ();

        part.xScale *= ov.scaleX();
        part.yScale *= ov.scaleY();
        part.zScale *= ov.scaleZ();
    }
}
