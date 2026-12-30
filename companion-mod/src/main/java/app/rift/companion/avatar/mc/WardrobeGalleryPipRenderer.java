package app.rift.companion.avatar.mc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.VanillaPoseOverrides;
import com.mojang.blaze3d.platform.Lighting;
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
 * Batched & GPU-cached Minecraft 26.3 {@link PictureInPictureRenderer} that renders all visible
 * Wardrobe catalog 3D card thumbnails into a single offscreen texture in one pass.
 * <p>
 * When the visible cards, scroll offset, skin, and {@code storageGeneration} haven't changed,
 * {@link #textureIsReadyToBlit} returns {@code true} and skips 3D rendering completely (zero idle cost).
 */
public final class WardrobeGalleryPipRenderer extends PictureInPictureRenderer<WardrobeGalleryRenderState> {
    private PlayerModel wideModel;
    private PlayerModel slimModel;
    private int lastRenderedCacheKey = 0;
    private boolean hasRendered = false;

    public WardrobeGalleryPipRenderer() {
        super();
    }

    @Override
    public Class<WardrobeGalleryRenderState> getRenderStateClass() {
        return WardrobeGalleryRenderState.class;
    }

    @Override
    protected String getTextureLabel() {
        return "rift wardrobe 3d gallery";
    }

    @Override
    protected float getTranslateY(int texHeight, int guiScale) {
        // Place poseStack Y=0 at the TOP of the gallery viewport so each card entry
        // can position itself directly using its relative (centerX, bottomY) offsets.
        return 0.0F;
    }

    @Override
    protected boolean textureIsReadyToBlit(WardrobeGalleryRenderState state) {
        return hasRendered && state.cacheKey() == lastRenderedCacheKey;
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
            WardrobeGalleryRenderState state,
            PoseStack poseStack,
            SubmitNodeCollector collector
    ) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || state.skin() == null || state.entries().isEmpty()) {
            hasRendered = true;
            lastRenderedCacheKey = state.cacheKey();
            return;
        }

        mc.gameRenderer.lighting().setupFor(Lighting.Entry.PLAYER_SKIN);

        PlayerSkin skin = state.skin();
        boolean slim = skin.model() == PlayerModelType.SLIM;
        Identifier skinTex = skin.body().texturePath();
        PlayerModel model = resolveModel(mc, slim);
        AvatarTextureManager texMgr = RiftCompanionClient.getAvatarTextures();
        if (texMgr != null) {
            texMgr.syncGeneration(mc, state.storageGeneration());
        }

        // Fixed clean idle snapshot for crisp static catalog thumbnails
        PlayerSnapshot staticSnap = PlayerSnapshot.preview(0.0, "idle", slim);
        float halfViewportW = (state.x1() - state.x0()) * 0.5F;

        for (WardrobeGalleryRenderState.Entry entry : state.entries()) {
            poseStack.pushPose();
            float dx = entry.relCenterX() - halfViewportW;
            float dy = entry.relBottomY();

            poseStack.translate(dx, dy, 0.0F);
            poseStack.scale(entry.itemScale(), entry.itemScale(), entry.itemScale());

            // Rotate pitch around vertical center (negated because PictureInPictureRenderer flips Z)
            poseStack.translate(0.0F, entry.pivotY(), 0.0F);
            poseStack.rotateDegrees(Axis.XP, -entry.pitchDeg());
            poseStack.translate(0.0F, -entry.pivotY(), 0.0F);

            poseStack.rotateDegrees(Axis.YP, -entry.yawDeg());
            if (entry.vanillaMask() != null && entry.vanillaMask().hidesAllBody() && entry.activeAvatar() == null
                    && entry.cosmetics().size() == 1 && entry.cosmetics().getFirst().isPet()) {
                // Undo the in-world hover offset for the isolated pet portrait.
                var pet = entry.cosmetics().getFirst().manifest();
                poseStack.translate(-pet.offsetX() / 16F, -1.54F + pet.offsetY() / 16F, -pet.offsetZ() / 16F);
            } else {
                poseStack.translate(0.0F, -1.6010001F + entry.extraY(), 0.0F);
            }

            VanillaPartMask mask = entry.vanillaMask() != null ? entry.vanillaMask() : VanillaPartMask.NONE;

            AvatarRenderState previewState = new AvatarRenderState();
            previewState.skin = skin;
            previewState.showHat = !mask.hideHat();
            previewState.showJacket = !mask.hideJacket();
            previewState.showLeftSleeve = !mask.hideLeftSleeve();
            previewState.showRightSleeve = !mask.hideRightSleeve();
            previewState.showLeftPants = !mask.hideLeftPants();
            previewState.showRightPants = !mask.hideRightPants();
            previewState.showCape = false;
            previewState.isCrouching = false;
            previewState.isFallFlying = false;
            previewState.walkAnimationPos = 0.0F;
            previewState.walkAnimationSpeed = 0.0F;
            previewState.yRot = 0.0F;
            previewState.xRot = 0.0F;
            previewState.ageInTicks = 0.0F;

            previewState.setData(RiftAvatarRenderData.KEY, new RiftAvatarRenderData(
                    entry.activeAvatar(),
                    entry.cosmetics(),
                    mask,
                    staticSnap,
                    null,
                    entry.emote() == null ? VanillaPoseOverrides.EMPTY : AvatarAnimator.previewPose(entry.emote(), staticSnap),
                    null,
                    0.0,
                    skinTex
            ));

            model.setupAnim(previewState);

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

            if (texMgr != null && (entry.activeAvatar() != null || (entry.cosmetics() != null && !entry.cosmetics().isEmpty()))) {
                AvatarGeometryRenderer.renderAll(
                        mc,
                        texMgr,
                        state.storageGeneration(),
                        poseStack,
                        collector,
                        model,
                        previewState,
                        entry.activeAvatar(),
                        entry.cosmetics(),
                        staticSnap,
                        null,
                        null,
                        0.0,
                        skinTex,
                        LightCoordsUtil.FULL_BRIGHT,
                        OverlayTexture.NO_OVERLAY
                );
            }

            poseStack.popPose();
        }

        hasRendered = true;
        lastRenderedCacheKey = state.cacheKey();
    }
}
