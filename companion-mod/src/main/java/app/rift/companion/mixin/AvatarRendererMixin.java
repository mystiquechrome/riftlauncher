package app.rift.companion.mixin;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaBone;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.avatar.mc.AvatarGeometryRenderer;
import app.rift.companion.avatar.mc.AvatarTextureManager;
import app.rift.companion.avatar.mc.RiftAvatarRenderData;
import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.player.AvatarRenderer;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.Avatar;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

import java.util.List;

/**
 * Thin MC 26.3 Mixin on {@link AvatarRenderer}:
 * 1. Extracts live {@link PlayerSnapshot} & active {@link RiftAvatarRenderData} onto {@link AvatarRenderState}.
 * 2. Applies armor/elytra/cape hiding when configured by {@link VanillaPartMask}.
 * 3. Renders custom Blockbench first-person right/left arm replacements and arm cosmetics!
 */
@Mixin(AvatarRenderer.class)
public abstract class AvatarRendererMixin {

    @Inject(
            method = "extractRenderState(Lnet/minecraft/world/entity/Avatar;Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;F)V",
            at = @At("TAIL")
    )
    private void rift$extractAvatarData(
            Avatar entity,
            AvatarRenderState state,
            float partialTick,
            CallbackInfo ci
    ) {
        Minecraft mc = Minecraft.getInstance();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        if (mc == null || storage == null || mc.player == null) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        // Local player check (multiplayer remote player lookup hooks in cleanly here in the next phase)
        if (!entity.getUUID().equals(mc.player.getUUID())) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        WardrobeAsset activeAvatar = storage.getActiveAvatar();
        List<WardrobeAsset> cosmetics = storage.getEquippedCosmetics();
        VanillaPartMask mask = storage.getEffectiveVanillaMask();

        if (activeAvatar == null && cosmetics.isEmpty() && mask.isEmpty()) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        Vec3 vel = entity.getDeltaMovement();
        float groundSpeed = (float) Math.hypot(vel.x, vel.z) * 20.0F;
        float verticalSpeed = (float) vel.y;
        double lifeTimeSec = (entity.tickCount + partialTick) / 20.0;
        boolean slim = state.skin != null && state.skin.model() == PlayerModelType.SLIM;

        PlayerSnapshot snapshot = new PlayerSnapshot(
                lifeTimeSec,
                groundSpeed,
                verticalSpeed,
                state.walkAnimationPos,
                state.walkAnimationSpeed,
                state.yRot,
                state.xRot,
                state.isCrouching,
                entity.isSprinting(),
                entity.onGround(),
                state.isInWater,
                state.isVisuallySwimming,
                state.isFallFlying,
                state.isPassenger,
                entity.isSleeping(),
                state.isUsingItem,
                false,
                entity.getHealth(),
                entity.getMaxHealth(),
                entity.hurtTime,
                state.swingAnimation,
                slim
        );

        Identifier skinTex = state.skin != null && state.skin.body() != null
                ? state.skin.body().texturePath()
                : null;

        state.setData(RiftAvatarRenderData.KEY, new RiftAvatarRenderData(
                activeAvatar,
                cosmetics,
                mask,
                snapshot,
                storage.getManualAnimationName(),
                storage.getManualAnimStartSec(),
                skinTex
        ));

        // Equipment & cape hiding directly on render state (zero extra layer mixins needed!)
        if (mask.hideCape()) {
            state.showCape = false;
        }
        if (mask.hideArmor()) {
            state.headEquipment = ItemStack.EMPTY;
            state.legsEquipment = ItemStack.EMPTY;
            state.feetEquipment = ItemStack.EMPTY;
            if (!state.chestEquipment.is(Items.ELYTRA)) {
                state.chestEquipment = ItemStack.EMPTY;
            }
        }
        if (mask.hideElytra() && state.chestEquipment.is(Items.ELYTRA)) {
            state.chestEquipment = ItemStack.EMPTY;
        }
    }

    @Inject(method = "renderHand", at = @At("HEAD"), cancellable = true)
    private void rift$renderFirstPersonHand(
            PoseStack poseStack,
            SubmitNodeCollector collector,
            int packedLight,
            Identifier skinTexture,
            ModelPart arm,
            boolean sleeveVisible,
            CallbackInfo ci
    ) {
        Minecraft mc = Minecraft.getInstance();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        AvatarTextureManager texMgr = RiftCompanionClient.getAvatarTextures();
        if (mc == null || storage == null || texMgr == null || mc.player == null) return;

        WardrobeAsset activeAvatar = storage.getActiveAvatar();
        List<WardrobeAsset> cosmetics = storage.getEquippedCosmetics();
        VanillaPartMask mask = storage.getEffectiveVanillaMask();
        if (activeAvatar == null && cosmetics.isEmpty() && mask.isEmpty()) return;

        @SuppressWarnings("unchecked")
        AvatarRenderer<?> self = (AvatarRenderer<?>) (Object) this;
        PlayerModel model = self.getModel();

        boolean isRight = arm == model.rightArm;
        VanillaBone armBone = isRight ? VanillaBone.RIGHT_ARM : VanillaBone.LEFT_ARM;
        boolean hideArm = isRight ? mask.hideRightArm() : mask.hideLeftArm();
        boolean hideSleeve = isRight ? mask.hideRightSleeve() : mask.hideLeftSleeve();

        // Setup exact vanilla hand pose
        arm.resetPose();
        arm.visible = true;
        arm.skipDraw = false;
        model.leftSleeve.visible = sleeveVisible && !mask.hideLeftSleeve();
        model.rightSleeve.visible = sleeveVisible && !mask.hideRightSleeve();
        model.leftArm.zRot = -0.1F;
        model.rightArm.zRot = 0.1F;

        // Render vanilla arm if not hidden by custom avatar
        if (!hideArm || !hideSleeve) {
            arm.skipDraw = hideArm;
            collector.submitModelPart(
                    arm,
                    poseStack,
                    RenderTypes.entityTranslucent(skinTexture),
                    packedLight,
                    OverlayTexture.NO_OVERLAY,
                    null
            );
            arm.skipDraw = false;
        }

        // Render custom Blockbench RightArm / LeftArm + arm cosmetics in first person!
        boolean slim = mc.player.getSkin().model() == PlayerModelType.SLIM;
        double lifeTimeSec = mc.player.tickCount / 20.0;
        PlayerSnapshot fpSnap = new PlayerSnapshot(
                lifeTimeSec,
                0.0F, 0.0F, 0.0F, 0.0F, 0.0F, 0.0F,
                mc.player.isCrouching(),
                mc.player.isSprinting(),
                mc.player.onGround(),
                mc.player.isInWater(),
                mc.player.isVisuallySwimming(),
                mc.player.isFallFlying(),
                mc.player.isPassenger(),
                mc.player.isSleeping(),
                mc.player.isUsingItem(),
                true,
                mc.player.getHealth(),
                mc.player.getMaxHealth(),
                mc.player.hurtTime,
                mc.player.getSwingAnimation(0.0F),
                slim
        );

        AvatarGeometryRenderer.renderFirstPersonArm(
                mc,
                texMgr,
                storage.generation(),
                poseStack,
                collector,
                model,
                activeAvatar,
                cosmetics,
                fpSnap,
                armBone,
                skinTexture,
                packedLight
        );

        ci.cancel();
    }
}
