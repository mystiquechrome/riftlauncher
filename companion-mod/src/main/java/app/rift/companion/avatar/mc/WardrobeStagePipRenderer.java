package app.rift.companion.avatar.mc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.AvatarAnimatorRegistry;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.VanillaPoseOverrides;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Axis;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.render.pip.PictureInPictureRenderer;
import net.minecraft.client.model.geom.ModelLayers;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.resources.Identifier;
import net.minecraft.util.LightCoordsUtil;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.entity.player.PlayerSkin;

/**
 * Custom Minecraft 26.3 {@link PictureInPictureRenderer} rendering the live 3D Wardrobe preview
 * (both in-world AND on the Title Screen!) using the exact same Blockbench core & MC adapter
 * used for in-world players.
 */
public final class WardrobeStagePipRenderer extends PictureInPictureRenderer<WardrobeStageRenderState> {
    private PlayerModel wideModel;
    private PlayerModel slimModel;
    private long lastFrameMs = 0L;

    public WardrobeStagePipRenderer() {
        super();
    }

    @Override
    public Class<WardrobeStageRenderState> getRenderStateClass() {
        return WardrobeStageRenderState.class;
    }

    @Override
    protected String getTextureLabel() {
        return "rift wardrobe 3d stage";
    }

    @Override
    protected float getTranslateY(int height, int guiScale) {
        // Center the 3D stage origin at the exact midpoint of the viewport
        // so zooming and orbiting pivot cleanly around the character's center.
        return height * 0.5F;
    }

    private PlayerModel resolveModel(Minecraft mc, boolean slim) {
        if (wideModel == null) {
            wideModel = new PlayerModel(mc.getEntityModels().bakeLayer(ModelLayers.PLAYER), false);
            slimModel = new PlayerModel(mc.getEntityModels().bakeLayer(ModelLayers.PLAYER_SLIM), true);
        }
        return slim ? slimModel : wideModel;
    }

    @Override
    protected void renderToTexture(
            WardrobeStageRenderState state,
            PoseStack poseStack,
            SubmitNodeCollector collector
    ) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || state.skin() == null) return;

        mc.gameRenderer.lighting().setupFor(Lighting.Entry.PLAYER_SKIN);
        int guiScale = Math.max(1, mc.gameRenderer.gameRenderState().windowRenderState.guiScale);
        float texW = (state.x1() - state.x0()) * guiScale;
        float texH = (state.y1() - state.y0()) * guiScale;

        // Screen-space pan (independent of zoom & rotation)
        if (state.panX() != 0.0F || state.panY() != 0.0F) {
            RenderSystem.getModelViewStack().translate(
                    state.panX() * texW,
                    state.panY() * texH,
                    0.0F
            );
        }

        // Orbit cleanly around the character's vertical center (0, 0, 0)
        poseStack.rotateDegrees(Axis.XP, state.rotationX());
        poseStack.rotateDegrees(Axis.YP, -state.rotationY());
        // PlayerModel spans y = -0.5 (head top) to y = +1.5 (feet), so midpoint is +0.5
        poseStack.translate(0.0F, -0.5F, 0.0F);

        PlayerSkin skin = state.skin();
        boolean slim = skin.model() == PlayerModelType.SLIM;
        Identifier skinTex = skin.body().texturePath();
        PlayerModel model = resolveModel(mc, slim);

        VanillaPartMask mask = state.vanillaMask() != null ? state.vanillaMask() : VanillaPartMask.NONE;
        PlayerSnapshot snap = state.snapshot();

        long nowMs = System.currentTimeMillis();
        float dt = lastFrameMs == 0L ? (1.0F / 60.0F) : Math.clamp((nowMs - lastFrameMs) / 1000.0F, 0.001F, 0.1F);
        lastFrameMs = nowMs;

        AvatarAnimatorRegistry animators = RiftCompanionClient.getAvatarAnimators();
        AvatarAnimator stageAnimator = animators != null ? animators.getOrCreate("__wardrobe_stage__") : null;
        VanillaPoseOverrides vanillaOverrides = VanillaPoseOverrides.EMPTY;
        if (stageAnimator != null) {
            PlayerSnapshot steppedSnap = new PlayerSnapshot(
                    snap.lifeTimeSec(), dt,
                    snap.groundSpeed(), snap.verticalSpeed(), snap.forwardSpeed(), snap.strafeSpeed(),
                    snap.limbSwing(), snap.limbSwingAmount(),
                    snap.headYawDeg(), snap.headPitchDeg(), snap.bodyYawDeg(), snap.yawVelocityDegPerSec(),
                    snap.sneaking(), snap.sprinting(), snap.onGround(), snap.inWater(), snap.swimming(),
                    snap.gliding(), snap.riding(), snap.sleeping(),
                    snap.usingItem(), snap.eating(), snap.blocking(), snap.climbing(), snap.inRain(), snap.onFire(),
                    snap.holdingMainHand(), snap.holdingOffHand(), snap.guiOpen(), snap.firstPerson(),
                    snap.health(), snap.maxHealth(), snap.hurtTime(), snap.swingProgress(), snap.timeOfDay(),
                    snap.slimArms(), snap.nearbyEmoteTag(), snap.nearbyEmoteDistance()
            );
            stageAnimator.step(
                    steppedSnap,
                    state.activeAvatar(),
                    state.cosmetics(),
                    state.manualAnimationName(),
                    animators.getScriptRuntime(),
                    true
            );
            vanillaOverrides = stageAnimator.getVanillaOverrides();
        }

        AvatarRenderState previewState = new AvatarRenderState();
        previewState.skin = skin;
        previewState.showHat = !mask.hideHat();
        previewState.showJacket = !mask.hideJacket();
        previewState.showLeftSleeve = !mask.hideLeftSleeve();
        previewState.showRightSleeve = !mask.hideRightSleeve();
        previewState.showLeftPants = !mask.hideLeftPants();
        previewState.showRightPants = !mask.hideRightPants();
        previewState.showCape = false;
        previewState.isCrouching = snap.sneaking();
        previewState.isFallFlying = snap.gliding();
        previewState.walkAnimationPos = snap.limbSwing();
        previewState.walkAnimationSpeed = snap.limbSwingAmount();
        previewState.yRot = snap.headYawDeg();
        previewState.xRot = snap.headPitchDeg();
        previewState.ageInTicks = (float) (snap.lifeTimeSec() * 20.0);

        // Attach render data so PlayerModelMixin hides masked vanilla parts & applies emotes identically to in-world!
        previewState.setData(RiftAvatarRenderData.KEY, new RiftAvatarRenderData(
                state.activeAvatar(),
                state.cosmetics(),
                mask,
                snap,
                stageAnimator,
                vanillaOverrides,
                state.manualAnimationName(),
                state.manualAnimStartSec(),
                skinTex
        ));

        model.setupAnim(previewState);

        // 1. Submit vanilla PlayerModel (if at least one vanilla part remains visible)
        if (!mask.hidesAllBody()) {
            collector.submitModel(
                    model,
                    previewState,
                    poseStack,
                    RenderTypes.entityTranslucent(skinTex),
                    LightCoordsUtil.FULL_BRIGHT,
                    OverlayTexture.NO_OVERLAY,
                    0
            );
        }

        // 2. Submit Blockbench active avatar + stacked cosmetics using the exact same geometry renderer!
        AvatarTextureManager texMgr = RiftCompanionClient.getAvatarTextures();
        if (texMgr != null && (state.activeAvatar() != null || !state.cosmetics().isEmpty())) {
            AvatarGeometryRenderer.renderAll(
                    mc,
                    texMgr,
                    state.storageGeneration(),
                    poseStack,
                    collector,
                    model,
                    previewState,
                    state.activeAvatar(),
                    state.cosmetics(),
                    snap,
                    stageAnimator,
                    state.manualAnimationName(),
                    state.manualAnimStartSec(),
                    skinTex,
                    LightCoordsUtil.FULL_BRIGHT,
                    OverlayTexture.NO_OVERLAY
            );
        }
    }
}
