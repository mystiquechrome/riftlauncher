package app.rift.companion.mixin;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.AvatarAnimatorRegistry;
import app.rift.companion.avatar.core.AvatarScriptRuntime;
import app.rift.companion.avatar.core.AvatarTrustPolicy;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.RemoteAvatarRegistry;
import app.rift.companion.avatar.core.VanillaBone;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.VanillaPoseOverrides;
import app.rift.companion.avatar.core.WardrobeAsset;
import app.rift.companion.avatar.core.WardrobeStorage;
import app.rift.companion.avatar.mc.AvatarGeometryRenderer;
import app.rift.companion.avatar.mc.AvatarTextureManager;
import app.rift.companion.avatar.mc.RiftAvatarRenderData;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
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
import net.minecraft.world.item.ItemUseAnimation;
import net.minecraft.world.item.Items;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

import java.util.List;

/**
 * Thin MC 26.3 Mixin on {@link AvatarRenderer}:
 * 1. Resolves BOTH local and multiplayer remote player avatars, cosmetics, emotes &amp; paired emotes
 *    (respecting {@link AvatarTrustPolicy} polygon/texture budgets and per-player overrides).
 * 2. Feeds live nearby-emote proximity into {@link PlayerSnapshot} so reactive triggers work in multiplayer.
 * 3. Applies smooth render-space alignment offsets &amp; facing yaw during TF2-style paired emotes
 *    without ever touching server hitboxes.
 * 4. Renders custom Blockbench first-person right/left arm replacements and arm cosmetics.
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
        AvatarAnimatorRegistry animators = RiftCompanionClient.getAvatarAnimators();
        RemoteAvatarRegistry remoteRegistry = RiftCompanionClient.getRemoteAvatars();
        if (mc == null || storage == null || animators == null || mc.player == null) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        long nowMs = System.currentTimeMillis();
        String rawUuid = entity.getUUID().toString();
        String normUuid = RemoteAvatarRegistry.normalizeUuid(rawUuid);
        boolean isLocal = entity.getUUID().equals(mc.player.getUUID());
        CompanionConfig cfg = RiftCompanionClient.getConfig();
        CompanionState compState = RiftCompanionClient.getState();

        // Keep live render-interpolated player positions fresh for paired-emote alignment & proximity triggers
        if (remoteRegistry != null) {
            remoteRegistry.recordPlayerTransform(
                    normUuid,
                    entity.getName().getString(),
                    entity.getX(),
                    entity.getY(),
                    entity.getZ(),
                    entity.getPreciseBodyRotation(partialTick),
                    nowMs
            );
        }

        WardrobeAsset activeAvatar;
        List<WardrobeAsset> cosmetics;
        VanillaPartMask mask;
        boolean allowEmotes;
        boolean allowWasm;
        String manualAnimName;
        double manualAnimStart;

        if (isLocal) {
            activeAvatar = storage.getActiveAvatar();
            cosmetics = storage.getEquippedCosmetics();
            mask = storage.getEffectiveVanillaMask();
            allowEmotes = true;
            allowWasm = AvatarTrustPolicy.allowWasmScripts(
                    cfg != null ? cfg.getWasmTrustPolicy() : AvatarScriptRuntime.TrustPolicy.FRIENDS,
                    AvatarTrustPolicy.PlayerOverride.DEFAULT,
                    true,
                    true
            );
            manualAnimName = storage.getManualAnimationName();
            manualAnimStart = storage.getManualAnimStartSec();
        } else {
            if (remoteRegistry == null) {
                state.setData(RiftAvatarRenderData.KEY, null);
                return;
            }
            boolean isFriend = compState != null && compState.isFriendUuid(normUuid);
            AvatarTrustPolicy.Preset preset = cfg != null ? cfg.getAvatarTrustPreset() : AvatarTrustPolicy.Preset.BALANCED;
            AvatarTrustPolicy.PlayerOverride override = cfg != null
                    ? cfg.getPlayerTrustOverride(normUuid)
                    : AvatarTrustPolicy.PlayerOverride.DEFAULT;

            RemoteAvatarRegistry.ResolvedRemoteLoadout resolved =
                    remoteRegistry.resolveRemoteLoadout(normUuid, preset, override, isFriend);
            activeAvatar = resolved.activeAvatar();
            cosmetics = resolved.cosmetics();
            mask = resolved.vanillaMask();
            allowEmotes = resolved.budget().allowEmotes();
            allowWasm = AvatarTrustPolicy.allowWasmScripts(
                    cfg != null ? cfg.getWasmTrustPolicy() : AvatarScriptRuntime.TrustPolicy.FRIENDS,
                    override,
                    false,
                    isFriend
            );
            manualAnimName = null;
            manualAnimStart = 0.0;
        }

        // Fast-path skip for vanilla remote players with no loadout, no emote, and no active pair
        boolean hasCustom = activeAvatar != null || !cosmetics.isEmpty() || !mask.isEmpty();
        boolean hasRemoteEmote = remoteRegistry != null
                && (remoteRegistry.getRemoteEmote(normUuid) != null || remoteRegistry.getActivePair(normUuid) != null);
        AvatarAnimator existingAnim = animators.find(normUuid);
        if (!hasCustom && !hasRemoteEmote && (existingAnim == null || !existingAnim.isEmoting())) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        AvatarAnimator animator = existingAnim != null ? existingAnim : animators.getOrCreate(normUuid);
        if (isLocal) {
            animator.setOnEmoteAutoEnded(RiftCompanionClient::notifyLocalEmoteAutoEnded);
        }

        if (remoteRegistry != null) {
            remoteRegistry.syncAnimatorEmote(
                    normUuid,
                    isLocal,
                    animator,
                    activeAvatar,
                    cosmetics,
                    allowEmotes,
                    nowMs
            );
        }

        if (!hasCustom && !animator.isEmoting()) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        RemoteAvatarRegistry.NearbyEmote nearby = remoteRegistry != null
                ? remoteRegistry.findNearestEmote(normUuid, entity.getX(), entity.getY(), entity.getZ(), 10.0F, nowMs)
                : RemoteAvatarRegistry.NearbyEmote.NONE;

        PlayerSnapshot snapshot = buildLiveSnapshot(mc, entity, state, partialTick, animator, false, nearby);

        animator.step(
                snapshot,
                activeAvatar,
                cosmetics,
                manualAnimName,
                animators.getScriptRuntime(),
                allowWasm
        );

        VanillaPoseOverrides vanillaOverrides = animator.getVanillaOverrides();
        RemoteAvatarRegistry.RenderAlignment align = (remoteRegistry != null && (allowEmotes || isLocal))
                ? remoteRegistry.computeRenderAlignment(normUuid, nowMs)
                : RemoteAvatarRegistry.RenderAlignment.NONE;

        if (!hasCustom && vanillaOverrides.isEmpty() && !align.active()) {
            state.setData(RiftAvatarRenderData.KEY, null);
            return;
        }

        // Smoothly rotate rendered body toward paired-emote partner without altering server hitbox/yaw
        if (align.active()) {
            float w = align.blendWeight();
            state.bodyRot = lerpAngleDeg(state.bodyRot, align.targetBodyYawDeg(), w);
            state.yRot = state.yRot * (1.0F - w);
        }

        Identifier skinTex = state.skin != null && state.skin.body() != null
                ? state.skin.body().texturePath()
                : null;

        state.setData(RiftAvatarRenderData.KEY, new RiftAvatarRenderData(
                activeAvatar,
                cosmetics,
                mask,
                snapshot,
                animator,
                vanillaOverrides,
                manualAnimName,
                manualAnimStart,
                skinTex,
                align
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

    @Inject(
            method = "getRenderOffset(Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;)Lnet/minecraft/world/phys/Vec3;",
            at = @At("RETURN"),
            cancellable = true
    )
    private void rift$applyPairedEmoteOffset(
            AvatarRenderState state,
            CallbackInfoReturnable<Vec3> cir
    ) {
        RiftAvatarRenderData data = state.getData(RiftAvatarRenderData.KEY);
        if (data != null && data.hasRenderAlignment()) {
            RemoteAvatarRegistry.RenderAlignment align = data.renderAlignment();
            Vec3 base = cir.getReturnValue();
            cir.setReturnValue(base.add(align.offsetX(), align.offsetY(), align.offsetZ()));
        }
    }

    private static float lerpAngleDeg(float from, float to, float t) {
        float diff = ((to - from + 540.0F) % 360.0F) - 180.0F;
        return from + diff * Math.clamp(t, 0.0F, 1.0F);
    }

    private static PlayerSnapshot buildLiveSnapshot(
            Minecraft mc,
            Avatar entity,
            AvatarRenderState state,
            float partialTick,
            AvatarAnimator animator,
            boolean firstPerson,
            RemoteAvatarRegistry.NearbyEmote nearbyEmote
    ) {
        Vec3 vel = entity.getDeltaMovement();
        float vx = (float) vel.x * 20.0F;
        float vz = (float) vel.z * 20.0F;
        float groundSpeed = (float) Math.hypot(vx, vz);
        float verticalSpeed = (float) vel.y;
        double lifeTimeSec = (entity.tickCount + partialTick) / 20.0;

        float bodyYaw = entity.getPreciseBodyRotation(partialTick);
        float bodyRad = (float) Math.toRadians(bodyYaw);
        // Minecraft forward vector for yaw: (-sin(yaw), cos(yaw))
        float fwdX = (float) -Math.sin(bodyRad);
        float fwdZ = (float) Math.cos(bodyRad);
        float rightX = (float) -Math.cos(bodyRad);
        float rightZ = (float) -Math.sin(bodyRad);
        float forwardSpeed = vx * fwdX + vz * fwdZ;
        float strafeSpeed = vx * rightX + vz * rightZ;
        float yawVel = animator.computeYawVelocity(bodyYaw, 1.0F / 60.0F);

        boolean slim = state != null && state.skin != null
                ? state.skin.model() == PlayerModelType.SLIM
                : (mc.player != null && mc.player.getSkin().model() == PlayerModelType.SLIM);

        boolean usingItem = state != null ? state.isUsingItem : entity.isUsingItem();
        ItemUseAnimation useAnim = usingItem ? entity.getUseItem().getUseAnimation() : ItemUseAnimation.NONE;
        boolean eating = useAnim == ItemUseAnimation.EAT || useAnim == ItemUseAnimation.DRINK;
        boolean blocking = entity.isBlocking() || useAnim == ItemUseAnimation.BLOCK;
        boolean inRain = entity.level() != null && entity.level().isRainingAt(entity.blockPosition());
        float timeOfDay = entity.level() != null
                ? ((entity.level().getDefaultClockTime() % 24000L) / 24000.0F)
                : 0.25F;

        RemoteAvatarRegistry.NearbyEmote ne = nearbyEmote != null ? nearbyEmote : RemoteAvatarRegistry.NearbyEmote.NONE;

        return PlayerSnapshot.builder()
                .lifeTimeSec(lifeTimeSec)
                .deltaTimeSec(1.0F / 60.0F)
                .groundSpeed(groundSpeed)
                .verticalSpeed(verticalSpeed)
                .forwardSpeed(forwardSpeed)
                .strafeSpeed(strafeSpeed)
                .limbSwing(state != null ? state.walkAnimationPos : 0.0F)
                .limbSwingAmount(state != null ? state.walkAnimationSpeed : 0.0F)
                .headYawDeg(state != null ? state.yRot : 0.0F)
                .headPitchDeg(state != null ? state.xRot : 0.0F)
                .bodyYawDeg(bodyYaw)
                .yawVelocityDegPerSec(yawVel)
                .sneaking(state != null ? state.isCrouching : entity.isCrouching())
                .sprinting(entity.isSprinting())
                .onGround(entity.onGround())
                .inWater(state != null ? state.isInWater : entity.isInWater())
                .swimming(state != null ? state.isVisuallySwimming : entity.isVisuallySwimming())
                .gliding(state != null ? state.isFallFlying : entity.isFallFlying())
                .riding(state != null ? state.isPassenger : entity.isPassenger())
                .sleeping(entity.isSleeping())
                .usingItem(usingItem)
                .eating(eating)
                .blocking(blocking)
                .climbing(entity.onClimbable())
                .inRain(inRain)
                .onFire(entity.isOnFire())
                .holdingMainHand(!entity.getMainHandItem().isEmpty())
                .holdingOffHand(!entity.getOffhandItem().isEmpty())
                .guiOpen(mc.gui != null && mc.gui.screen() != null)
                .firstPerson(firstPerson)
                .health(entity.getHealth())
                .maxHealth(entity.getMaxHealth())
                .hurtTime(entity.hurtTime)
                .swingProgress(state != null ? state.swingAnimation : entity.getSwingAnimation(partialTick))
                .timeOfDay(timeOfDay)
                .nearbyEmote(ne.primaryTag(), ne.distance())
                .slimArms(slim)
                .build();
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
        AvatarAnimatorRegistry animators = RiftCompanionClient.getAvatarAnimators();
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

        String localNorm = RemoteAvatarRegistry.normalizeUuid(mc.player.getUUID().toString());
        AvatarAnimator animator = animators != null ? animators.find(localNorm) : null;
        PlayerSnapshot fpSnap = buildLiveSnapshot(mc, mc.player, null, 0.0F,
                animator != null ? animator : new AvatarAnimator(), true, RemoteAvatarRegistry.NearbyEmote.NONE);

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
                animator,
                armBone,
                skinTexture,
                packedLight
        );

        ci.cancel();
    }
}
