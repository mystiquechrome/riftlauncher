package app.rift.companion.avatar.mc;

import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.BbModel;
import app.rift.companion.avatar.core.Mat4f;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.SkeletonEvaluator;
import app.rift.companion.avatar.core.VanillaBone;
import app.rift.companion.avatar.core.WardrobeAsset;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.math.Axis;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.client.renderer.rendertype.RenderType;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.resources.Identifier;
import net.minecraft.util.LightCoordsUtil;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Thin Minecraft 26.3 geometry renderer bridging pure-Java {@link SkeletonEvaluator}
 * draw calls to {@link SubmitNodeCollector#submitCustomGeometry}.
 * <p>
 * Shared across:
 * 1. In-world 3rd-person player rendering ({@link RiftAvatarRenderLayer})
 * 2. In-world 1st-person hand/arm rendering ({@code AvatarRendererMixin})
 * 3. Live 3D Wardrobe preview stage ({@link WardrobeStagePipRenderer})
 */
public final class AvatarGeometryRenderer {
    private static final float PX_TO_BLOCK = 1.0F / 16.0F;

    private AvatarGeometryRenderer() {}

    /** Renders active avatar model + all equipped cosmetics onto a posed {@link PlayerModel}. */
    public static void renderAll(
            Minecraft mc,
            AvatarTextureManager texMgr,
            long storageGeneration,
            PoseStack poseStack,
            SubmitNodeCollector collector,
            PlayerModel playerModel,
            AvatarRenderState state,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            String manualAnim,
            double manualAnimStartSec,
            Identifier playerSkinTexture,
            int packedLight,
            int overlayCoords
    ) {
        texMgr.syncGeneration(mc, storageGeneration);

        if (activeAvatar != null) {
            renderSingleAsset(
                    mc, texMgr, poseStack, collector, playerModel, state,
                    activeAvatar, snapshot, animator, manualAnim, manualAnimStartSec,
                    null, playerSkinTexture, packedLight, overlayCoords
            );
        }
        if (cosmetics != null) {
            for (WardrobeAsset cos : cosmetics) {
                renderSingleAsset(
                        mc, texMgr, poseStack, collector, playerModel, state,
                        cos, snapshot, animator, manualAnim, manualAnimStartSec,
                        null, playerSkinTexture, packedLight, overlayCoords
                );
            }
        }
    }

    /**
     * Renders ONLY the specified arm bone ({@link VanillaBone#RIGHT_ARM} or {@link VanillaBone#LEFT_ARM})
     * in Minecraft first-person hand view.
     */
    public static void renderFirstPersonArm(
            Minecraft mc,
            AvatarTextureManager texMgr,
            long storageGeneration,
            PoseStack poseStack,
            SubmitNodeCollector collector,
            PlayerModel playerModel,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            VanillaBone armBone,
            Identifier playerSkinTexture,
            int packedLight
    ) {
        texMgr.syncGeneration(mc, storageGeneration);
        if (activeAvatar != null && activeAvatar.manifest().firstPersonArm()) {
            renderSingleAsset(
                    mc, texMgr, poseStack, collector, playerModel, null,
                    activeAvatar, snapshot, animator, null, 0.0,
                    armBone, playerSkinTexture, packedLight, OverlayTexture.NO_OVERLAY
            );
        }
        if (cosmetics != null) {
            for (WardrobeAsset cos : cosmetics) {
                if (cos.manifest().firstPersonArm()) {
                    renderSingleAsset(
                            mc, texMgr, poseStack, collector, playerModel, null,
                            cos, snapshot, animator, null, 0.0,
                            armBone, playerSkinTexture, packedLight, OverlayTexture.NO_OVERLAY
                    );
                }
            }
        }
    }

    private static void renderSingleAsset(
            Minecraft mc,
            AvatarTextureManager texMgr,
            PoseStack poseStack,
            SubmitNodeCollector collector,
            PlayerModel playerModel,
            AvatarRenderState state,
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            String manualAnim,
            double manualAnimStartSec,
            VanillaBone filterBone,
            Identifier playerSkinTexture,
            int packedLight,
            int overlayCoords
    ) {
        List<SkeletonEvaluator.EvaluatedDrawCall> calls = new ArrayList<>();
        if (animator != null) {
            SkeletonEvaluator.evaluate(asset, snapshot, animator, manualAnim, filterBone, calls);
        } else {
            SkeletonEvaluator.evaluate(asset, snapshot, manualAnim, manualAnimStartSec, filterBone, calls);
        }
        if (calls.isEmpty()) return;

        for (SkeletonEvaluator.EvaluatedDrawCall call : calls) {
            poseStack.pushPose();
            applyVanillaBoneTransform(poseStack, playerModel, state, call.attachBone());
            submitDrawCall(mc, texMgr, poseStack, collector, asset, call, playerSkinTexture, packedLight, overlayCoords);
            poseStack.popPose();
        }
    }

    private static void applyVanillaBoneTransform(
            PoseStack poseStack,
            PlayerModel model,
            AvatarRenderState state,
            VanillaBone bone
    ) {
        switch (bone) {
            case ROOT -> poseStack.translate(0.0F, 1.5F, 0.0F);
            case HEAD -> model.head.translateAndRotate(poseStack);
            case BODY -> model.body.translateAndRotate(poseStack);
            case RIGHT_ARM -> model.rightArm.translateAndRotate(poseStack);
            case LEFT_ARM -> model.leftArm.translateAndRotate(poseStack);
            case RIGHT_LEG -> model.rightLeg.translateAndRotate(poseStack);
            case LEFT_LEG -> model.leftLeg.translateAndRotate(poseStack);
            case CAPE -> {
                model.body.translateAndRotate(poseStack);
                poseStack.translate(0.0F, 0.0F, 0.125F);
                if (state != null) {
                    poseStack.rotateDegrees(Axis.XP, 6.0F + state.capeLean / 2.0F + state.capeFlap);
                    poseStack.rotateDegrees(Axis.ZP, state.capeLean2 / 2.0F);
                    poseStack.rotateDegrees(Axis.YP, -state.capeLean2 / 2.0F);
                }
            }
            case LEFT_ELYTRA -> {
                model.body.translateAndRotate(poseStack);
                poseStack.translate(5.0F * PX_TO_BLOCK, 0.0F, 2.0F * PX_TO_BLOCK);
                if (state != null) {
                    poseStack.rotate(Axis.XP, state.elytraRotX);
                    poseStack.rotate(Axis.YP, state.elytraRotY);
                    poseStack.rotate(Axis.ZP, state.elytraRotZ);
                }
            }
            case RIGHT_ELYTRA -> {
                model.body.translateAndRotate(poseStack);
                poseStack.translate(-5.0F * PX_TO_BLOCK, 0.0F, 2.0F * PX_TO_BLOCK);
                if (state != null) {
                    poseStack.rotate(Axis.XP, state.elytraRotX);
                    poseStack.rotate(Axis.YP, -state.elytraRotY);
                    poseStack.rotate(Axis.ZP, -state.elytraRotZ);
                }
            }
            case RIGHT_ITEM_PIVOT -> {
                model.rightArm.translateAndRotate(poseStack);
                poseStack.translate(-1.0F * PX_TO_BLOCK, 10.0F * PX_TO_BLOCK, -2.0F * PX_TO_BLOCK);
            }
            case LEFT_ITEM_PIVOT -> {
                model.leftArm.translateAndRotate(poseStack);
                poseStack.translate(1.0F * PX_TO_BLOCK, 10.0F * PX_TO_BLOCK, -2.0F * PX_TO_BLOCK);
            }
        }
    }

    private static void submitDrawCall(
            Minecraft mc,
            AvatarTextureManager texMgr,
            PoseStack poseStack,
            SubmitNodeCollector collector,
            WardrobeAsset asset,
            SkeletonEvaluator.EvaluatedDrawCall call,
            Identifier playerSkinTexture,
            int packedLight,
            int overlayCoords
    ) {
        // Group quads by texture index so we minimize submitCustomGeometry batches
        Map<Integer, List<BbModel.CompiledQuad>> byTex = new LinkedHashMap<>();
        for (BbModel.CompiledQuad q : call.quads()) {
            byTex.computeIfAbsent(q.textureIndex(), k -> new ArrayList<>()).add(q);
        }

        Mat4f mat = call.localMatrixBb();
        boolean mirrored = mat.det3x3() < 0.0F;
        int tint = call.tintArgb();
        int r = (tint >> 16) & 0xFF;
        int g = (tint >> 8) & 0xFF;
        int b = tint & 0xFF;
        int a = (tint >>> 24) & 0xFF;

        for (Map.Entry<Integer, List<BbModel.CompiledQuad>> entry : byTex.entrySet()) {
            AvatarTextureManager.ResolvedTexture resolved = texMgr.resolve(mc, asset, entry.getKey(), playerSkinTexture);
            List<BbModel.CompiledQuad> quads = entry.getValue();

            RenderType baseType = resolved.translucent()
                    ? RenderTypes.entityTranslucent(resolved.baseId())
                    : RenderTypes.entityCutout(resolved.baseId());

            collector.submitCustomGeometry(poseStack, baseType, (pose, consumer) ->
                    emitQuads(pose, consumer, mat, mirrored, quads, r, g, b, a, packedLight, overlayCoords)
            );

            // Emissive _e glow overlay rendered at FULL_BRIGHT!
            if (resolved.emissiveId() != null) {
                RenderType emType = RenderTypes.entityTranslucentEmissive(resolved.emissiveId());
                collector.submitCustomGeometry(poseStack, emType, (pose, consumer) ->
                        emitQuads(pose, consumer, mat, mirrored, quads, r, g, b, a,
                                LightCoordsUtil.FULL_BRIGHT, OverlayTexture.NO_OVERLAY)
                );
            }
        }
    }

    private static void emitQuads(
            PoseStack.Pose pose,
            VertexConsumer consumer,
            Mat4f mat,
            boolean mirrored,
            List<BbModel.CompiledQuad> quads,
            int r, int g, int b, int a,
            int packedLight,
            int overlayCoords
    ) {
        float[] p0 = new float[3];
        float[] p1 = new float[3];
        float[] p2 = new float[3];
        float[] p3 = new float[3];
        float[] n = new float[3];

        for (BbModel.CompiledQuad q : quads) {
            mat.transformPoint(q.x0(), q.y0(), q.z0(), p0, 0);
            mat.transformPoint(q.x1(), q.y1(), q.z1(), p1, 0);
            mat.transformPoint(q.x2(), q.y2(), q.z2(), p2, 0);
            mat.transformPoint(q.x3(), q.y3(), q.z3(), p3, 0);
            mat.transformNormal(q.nx(), q.ny(), q.nz(), n, 0);

            // Convert Blockbench Y-up pixel space -> Minecraft Y-down model block space:
            // (x_mc, y_mc, z_mc) = (x_bb / 16, -y_bb / 16, z_bb / 16)
            // Reflection across Y flips winding, so standard quads emit (0, 3, 2, 1) to stay CCW!
            float mnx = mirrored ? -n[0] : n[0];
            float mny = mirrored ? n[1] : -n[1];
            float mnz = mirrored ? -n[2] : n[2];

            if (!mirrored) {
                emitVert(pose, consumer, p0[0] * PX_TO_BLOCK, -p0[1] * PX_TO_BLOCK, p0[2] * PX_TO_BLOCK, q.u0(), q.v0(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p3[0] * PX_TO_BLOCK, -p3[1] * PX_TO_BLOCK, p3[2] * PX_TO_BLOCK, q.u3(), q.v3(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p2[0] * PX_TO_BLOCK, -p2[1] * PX_TO_BLOCK, p2[2] * PX_TO_BLOCK, q.u2(), q.v2(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p1[0] * PX_TO_BLOCK, -p1[1] * PX_TO_BLOCK, p1[2] * PX_TO_BLOCK, q.u1(), q.v1(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
            } else {
                emitVert(pose, consumer, p0[0] * PX_TO_BLOCK, -p0[1] * PX_TO_BLOCK, p0[2] * PX_TO_BLOCK, q.u0(), q.v0(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p1[0] * PX_TO_BLOCK, -p1[1] * PX_TO_BLOCK, p1[2] * PX_TO_BLOCK, q.u1(), q.v1(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p2[0] * PX_TO_BLOCK, -p2[1] * PX_TO_BLOCK, p2[2] * PX_TO_BLOCK, q.u2(), q.v2(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
                emitVert(pose, consumer, p3[0] * PX_TO_BLOCK, -p3[1] * PX_TO_BLOCK, p3[2] * PX_TO_BLOCK, q.u3(), q.v3(), r, g, b, a, overlayCoords, packedLight, mnx, mny, mnz);
            }
        }
    }

    private static void emitVert(
            PoseStack.Pose pose,
            VertexConsumer consumer,
            float x, float y, float z,
            float u, float v,
            int r, int g, int b, int a,
            int overlay, int light,
            float nx, float ny, float nz
    ) {
        consumer.addVertex(pose, x, y, z)
                .setColor(r, g, b, a)
                .setUv(u, v)
                .setOverlay(overlay)
                .setLight(light)
                .setNormal(pose, nx, ny, nz);
    }
}
