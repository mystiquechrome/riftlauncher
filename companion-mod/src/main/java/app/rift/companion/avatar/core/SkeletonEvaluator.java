package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.List;

/**
 * Pure-Java skeletal evaluator that walks a {@link BbModel} hierarchy, evaluates
 * {@link AvatarAnimator} (State Machine + Molang + Springs + Triggers + Emotes + WASM)
 * or stateless {@link BbAnimationPlayer} transforms, and emits platform-independent draw calls
 * anchored to each {@link VanillaBone} in Blockbench Y-up pixel space.
 */
public final class SkeletonEvaluator {
    /**
     * A single bone's evaluated geometry ready for any platform renderer.
     * <p>
     * {@code localMatrixBb} transforms vertices from Blockbench global pixel coordinates
     * into Blockbench Y-up pixel coordinates RELATIVE to {@code attachBone}'s rest pivot!
     * Platform adapters convert each point {@code (x, y, z)} to Minecraft bone-local space via:
     * {@code (x / 16f, -y / 16f, z / 16f)} and normal {@code (nx, -ny, nz)} with flipped winding.
     */
    public record EvaluatedDrawCall(
            VanillaBone attachBone,
            Mat4f localMatrixBb,
            List<BbModel.CompiledQuad> quads,
            int tintArgb
    ) {}

    private SkeletonEvaluator() {}

    /**
     * Stateful evaluation path powered by {@link AvatarAnimator} (smooth crossfades, bone masks,
     * spring variables, reactive triggers, emotes, procedural bone expressions, and optional WASM hook).
     */
    public static void evaluate(
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            String manualAnimationName,
            VanillaBone filterBone,
            List<EvaluatedDrawCall> out
    ) {
        if (asset == null || asset.model() == null) return;
        if (animator == null) {
            evaluate(asset, snapshot, manualAnimationName, 0.0, filterBone, out);
            return;
        }

        BbModel model = asset.model();
        boolean slim = snapshot != null && snapshot.slimArms();
        VanillaBone fallbackBone = asset.manifest().resolveDefaultBone(asset.kind());
        boolean localOrigin = asset.manifest().localOrigin();
        float assetScale = asset.manifest().scale();
        float offX = asset.manifest().offsetX();
        float offY = asset.manifest().offsetY();
        float offZ = asset.manifest().offsetZ();
        int tintArgb = asset.manifest().tintArgb();

        BbAnimationPlayer.BoneTransform delta = new BbAnimationPlayer.BoneTransform();

        for (BbModel.BbNode root : model.roots()) {
            evaluateNodeStateful(
                    asset,
                    root,
                    null,
                    null,
                    fallbackBone,
                    localOrigin,
                    slim,
                    assetScale,
                    offX, offY, offZ,
                    tintArgb,
                    animator,
                    manualAnimationName,
                    filterBone,
                    delta,
                    out
            );
        }
    }

    private static void evaluateNodeStateful(
            WardrobeAsset asset,
            BbModel.BbNode node,
            VanillaBone inheritedBone,
            Mat4f parentMatrix,
            VanillaBone fallbackBone,
            boolean localOrigin,
            boolean slim,
            float assetScale,
            float offX, float offY, float offZ,
            int tintArgb,
            AvatarAnimator animator,
            String manualAnimationName,
            VanillaBone filterBone,
            BbAnimationPlayer.BoneTransform delta,
            List<EvaluatedDrawCall> out
    ) {
        if (!node.visible()) return;

        VanillaBone activeBone;
        Mat4f current;

        if (node.vanillaBone() != null) {
            activeBone = node.vanillaBone();
            current = createBoneBaseMatrix(activeBone, localOrigin, slim, assetScale, offX, offY, offZ);
        } else if (inheritedBone != null && parentMatrix != null) {
            activeBone = inheritedBone;
            current = parentMatrix.copy();
        } else {
            activeBone = fallbackBone;
            current = createBoneBaseMatrix(activeBone, localOrigin, slim, assetScale, offX, offY, offZ);
        }

        boolean visible = animator.evaluateBone(asset, node, activeBone, manualAnimationName, delta);
        if (!visible) return;

        float rx = node.rotX() + delta.rotX;
        float ry = node.rotY() + delta.rotY;
        float rz = node.rotZ() + delta.rotZ;
        boolean hasTransform = rx != 0.0F || ry != 0.0F || rz != 0.0F
                || delta.posX != 0.0F || delta.posY != 0.0F || delta.posZ != 0.0F
                || delta.scaleX != 1.0F || delta.scaleY != 1.0F || delta.scaleZ != 1.0F;

        if (hasTransform) {
            current.translate(node.pivotX() + delta.posX, node.pivotY() + delta.posY, node.pivotZ() + delta.posZ);
            current.rotateZYXDeg(rx, ry, rz);
            current.scale(delta.scaleX, delta.scaleY, delta.scaleZ);
            current.translate(-node.pivotX(), -node.pivotY(), -node.pivotZ());
        }

        if (!node.quads().isEmpty() && (filterBone == null || filterBone == activeBone)) {
            out.add(new EvaluatedDrawCall(activeBone, current, node.quads(), tintArgb));
        }

        for (BbModel.BbNode child : node.children()) {
            evaluateNodeStateful(
                    asset,
                    child,
                    activeBone,
                    current,
                    fallbackBone,
                    localOrigin,
                    slim,
                    assetScale,
                    offX, offY, offZ,
                    tintArgb,
                    animator,
                    manualAnimationName,
                    filterBone,
                    delta,
                    out
            );
        }
    }

    /**
     * Stateless evaluation path (used for static 3D gallery thumbnails and direct clip testing).
     */
    public static void evaluate(
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            String manualAnimationName,
            double animStartTimeSec,
            VanillaBone filterBone,
            List<EvaluatedDrawCall> out
    ) {
        if (asset == null || asset.model() == null) return;
        BbModel model = asset.model();
        boolean slim = snapshot != null && snapshot.slimArms();

        BbModel.BbAnimation primary = BbAnimationPlayer.selectPrimaryAnimation(model, snapshot, manualAnimationName);
        BbModel.BbAnimation additive = (manualAnimationName == null || manualAnimationName.isBlank())
                ? BbAnimationPlayer.selectAdditiveAnimation(model, snapshot)
                : null;

        double nowSec = snapshot != null ? snapshot.lifeTimeSec() : 0.0;
        double primaryElapsed = Math.max(0.0, nowSec - animStartTimeSec);
        double additiveElapsed = (snapshot != null && snapshot.swingProgress() > 0.0F)
                ? (additive != null && additive.lengthSec() > 0.0F ? snapshot.swingProgress() * additive.lengthSec() : snapshot.swingProgress() * 0.35)
                : nowSec;

        VanillaBone fallbackBone = asset.manifest().resolveDefaultBone(asset.kind());
        boolean localOrigin = asset.manifest().localOrigin();
        float assetScale = asset.manifest().scale();
        float offX = asset.manifest().offsetX();
        float offY = asset.manifest().offsetY();
        float offZ = asset.manifest().offsetZ();
        int tintArgb = asset.manifest().tintArgb();

        BbAnimationPlayer.BoneTransform delta = new BbAnimationPlayer.BoneTransform();

        for (BbModel.BbNode root : model.roots()) {
            evaluateNode(
                    root,
                    null,
                    null,
                    fallbackBone,
                    localOrigin,
                    slim,
                    assetScale,
                    offX, offY, offZ,
                    tintArgb,
                    primary, primaryElapsed,
                    additive, additiveElapsed,
                    snapshot,
                    filterBone,
                    delta,
                    out
            );
        }
    }

    private static void evaluateNode(
            BbModel.BbNode node,
            VanillaBone inheritedBone,
            Mat4f parentMatrix,
            VanillaBone fallbackBone,
            boolean localOrigin,
            boolean slim,
            float assetScale,
            float offX, float offY, float offZ,
            int tintArgb,
            BbModel.BbAnimation primary,
            double primaryElapsed,
            BbModel.BbAnimation additive,
            double additiveElapsed,
            PlayerSnapshot snapshot,
            VanillaBone filterBone,
            BbAnimationPlayer.BoneTransform delta,
            List<EvaluatedDrawCall> out
    ) {
        if (!node.visible()) return;

        VanillaBone activeBone;
        Mat4f current;

        if (node.vanillaBone() != null) {
            activeBone = node.vanillaBone();
            current = createBoneBaseMatrix(activeBone, localOrigin, slim, assetScale, offX, offY, offZ);
        } else if (inheritedBone != null && parentMatrix != null) {
            activeBone = inheritedBone;
            current = parentMatrix.copy();
        } else {
            activeBone = fallbackBone;
            current = createBoneBaseMatrix(activeBone, localOrigin, slim, assetScale, offX, offY, offZ);
        }

        delta.reset();
        if (primary != null) {
            BbAnimationPlayer.sampleBone(primary, node.uuid(), node.name(), primaryElapsed, snapshot, 1.0F, delta);
        }
        if (additive != null && additive != primary) {
            BbAnimationPlayer.sampleBone(additive, node.uuid(), node.name(), additiveElapsed, snapshot, 1.0F, delta);
        }

        float rx = node.rotX() + delta.rotX;
        float ry = node.rotY() + delta.rotY;
        float rz = node.rotZ() + delta.rotZ;
        boolean hasTransform = rx != 0.0F || ry != 0.0F || rz != 0.0F
                || delta.posX != 0.0F || delta.posY != 0.0F || delta.posZ != 0.0F
                || delta.scaleX != 1.0F || delta.scaleY != 1.0F || delta.scaleZ != 1.0F;

        if (hasTransform) {
            current.translate(node.pivotX() + delta.posX, node.pivotY() + delta.posY, node.pivotZ() + delta.posZ);
            current.rotateZYXDeg(rx, ry, rz);
            current.scale(delta.scaleX, delta.scaleY, delta.scaleZ);
            current.translate(-node.pivotX(), -node.pivotY(), -node.pivotZ());
        }

        if (!node.quads().isEmpty() && (filterBone == null || filterBone == activeBone)) {
            out.add(new EvaluatedDrawCall(activeBone, current, node.quads(), tintArgb));
        }

        for (BbModel.BbNode child : node.children()) {
            evaluateNode(
                    child,
                    activeBone,
                    current,
                    fallbackBone,
                    localOrigin,
                    slim,
                    assetScale,
                    offX, offY, offZ,
                    tintArgb,
                    primary, primaryElapsed,
                    additive, additiveElapsed,
                    snapshot,
                    filterBone,
                    delta,
                    out
            );
        }
    }

    private static Mat4f createBoneBaseMatrix(
            VanillaBone bone,
            boolean localOrigin,
            boolean slim,
            float scale,
            float offX, float offY, float offZ
    ) {
        Mat4f mat = new Mat4f();
        if (offX != 0.0F || offY != 0.0F || offZ != 0.0F) {
            mat.translate(offX, offY, offZ);
        }
        if (scale != 1.0F) {
            mat.scale(scale, scale, scale);
        }
        if (!localOrigin) {
            mat.translate(-bone.pivotX(slim), -bone.pivotY(slim), -bone.pivotZ(slim));
        }
        return mat;
    }

    /** Convenience overload returning a fresh list (stateless). */
    public static List<EvaluatedDrawCall> evaluate(
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            String manualAnimationName,
            double animStartTimeSec
    ) {
        List<EvaluatedDrawCall> out = new ArrayList<>();
        evaluate(asset, snapshot, manualAnimationName, animStartTimeSec, null, out);
        return out;
    }

    /** Convenience overload returning a fresh list (stateful). */
    public static List<EvaluatedDrawCall> evaluate(
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            String manualAnimationName
    ) {
        List<EvaluatedDrawCall> out = new ArrayList<>();
        evaluate(asset, snapshot, animator, manualAnimationName, null, out);
        return out;
    }
}
