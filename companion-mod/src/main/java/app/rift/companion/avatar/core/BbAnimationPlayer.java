package app.rift.companion.avatar.core;

import java.util.List;
import java.util.Locale;

/**
 * Pure-Java Blockbench keyframe animation evaluator & auto-state blender.
 * <p>
 * Supports:
 * - {@code linear}, {@code catmullrom} (smooth cubic spline), {@code bezier}, and {@code step} interpolation
 * - Dynamic Molang expressions inside keyframes (evaluated against {@link PlayerSnapshot})
 * - Automatic state-driven animation selection ({@code idle}, {@code walk}, {@code sprint}, {@code crouch},
 *   {@code jump}, {@code fall}, {@code swim}, {@code elytra}, {@code sit}, {@code sleep}, plus additive {@code attack}/{@code hurt})
 * - Manual animation override (for Wardrobe preview & emotes)
 */
public final class BbAnimationPlayer {
    public static final class BoneTransform {
        public float rotX, rotY, rotZ;
        public float posX, posY, posZ;
        public float scaleX = 1.0F, scaleY = 1.0F, scaleZ = 1.0F;
        public boolean overrideVanilla;

        public void reset() {
            rotX = rotY = rotZ = 0.0F;
            posX = posY = posZ = 0.0F;
            scaleX = scaleY = scaleZ = 1.0F;
            overrideVanilla = false;
        }
    }

    private BbAnimationPlayer() {}

    /**
     * Resolves which primary animation should play automatically for a given model and player state.
     * If {@code manualAnimationName} is non-blank and exists in {@code model}, it takes priority.
     */
    public static BbModel.BbAnimation selectPrimaryAnimation(
            BbModel model,
            PlayerSnapshot snapshot,
            String manualAnimationName
    ) {
        if (model == null || model.animations().isEmpty()) return null;

        if (manualAnimationName != null && !manualAnimationName.isBlank()) {
            BbModel.BbAnimation manual = model.findAnimation(manualAnimationName);
            if (manual != null) return manual;
        }

        if (snapshot == null) {
            return findAny(model, "idle", "default", "loop");
        }

        if (snapshot.sleeping()) {
            BbModel.BbAnimation a = findAny(model, "sleep", "sleeping");
            if (a != null) return a;
        }
        if (snapshot.gliding()) {
            BbModel.BbAnimation a = findAny(model, "elytra", "glide", "gliding", "fly", "flying");
            if (a != null) return a;
        }
        if (snapshot.swimming()) {
            BbModel.BbAnimation a = findAny(model, "swim", "swimming");
            if (a != null) return a;
        }
        if (snapshot.riding()) {
            BbModel.BbAnimation a = findAny(model, "sit", "sitting", "ride", "riding");
            if (a != null) return a;
        }
        if (!snapshot.onGround() && !snapshot.inWater()) {
            if (snapshot.verticalSpeed() > 0.08F) {
                BbModel.BbAnimation a = findAny(model, "jump", "jumping");
                if (a != null) return a;
            } else if (snapshot.verticalSpeed() < -0.12F) {
                BbModel.BbAnimation a = findAny(model, "fall", "falling");
                if (a != null) return a;
            }
        }
        if (snapshot.sneaking()) {
            BbModel.BbAnimation a = findAny(model, "crouch", "sneak", "sneaking", "crouching");
            if (a != null) return a;
        }
        if (snapshot.sprinting() && snapshot.limbSwingAmount() > 0.15F) {
            BbModel.BbAnimation a = findAny(model, "sprint", "sprinting", "run", "running");
            if (a != null) return a;
        }
        if (snapshot.limbSwingAmount() > 0.08F || snapshot.groundSpeed() > 0.15F) {
            BbModel.BbAnimation a = findAny(model, "walk", "walking", "move");
            if (a != null) return a;
        }
        return findAny(model, "idle", "default", "standing", "loop");
    }

    /** Optional additive action animation (attack swing or hurt reaction). */
    public static BbModel.BbAnimation selectAdditiveAnimation(BbModel model, PlayerSnapshot snapshot) {
        if (model == null || snapshot == null || model.animations().isEmpty()) return null;
        if (snapshot.hurtTime() > 0.0F) {
            BbModel.BbAnimation a = findAny(model, "hurt", "damage");
            if (a != null) return a;
        }
        if (snapshot.swingProgress() > 0.01F) {
            BbModel.BbAnimation a = findAny(model, "attack", "swing", "punch");
            if (a != null) return a;
        }
        return null;
    }

    private static BbModel.BbAnimation findAny(BbModel model, String... names) {
        for (String target : names) {
            for (BbModel.BbAnimation a : model.animations()) {
                String n = a.name().toLowerCase(Locale.ROOT);
                if (n.equals(target) || n.endsWith("." + target) || n.endsWith("_" + target)) {
                    return a;
                }
            }
        }
        return null;
    }

    /**
     * Evaluates {@code anim} onto {@code out} (additively blended with {@code weight} in [0..1]).
     */
    public static void sampleBone(
            BbModel.BbAnimation anim,
            String boneUuid,
            String boneName,
            double elapsedSec,
            PlayerSnapshot snapshot,
            float weight,
            BoneTransform out
    ) {
        sampleBone(anim, boneUuid, boneName, elapsedSec, snapshot, null, weight, out);
    }

    /**
     * Evaluates {@code anim} onto {@code out} with stateful Molang {@code v.*} variables.
     */
    public static void sampleBone(
            BbModel.BbAnimation anim,
            String boneUuid,
            String boneName,
            double elapsedSec,
            PlayerSnapshot snapshot,
            java.util.Map<String, Float> vars,
            float weight,
            BoneTransform out
    ) {
        sampleWithContext(anim, boneUuid, boneName, elapsedSec,
                new MolangEvaluator.EvalContext(0.0, 0.0, 0.0, false, snapshot, vars), weight, out);
    }

    static void sampleWithContext(
            BbModel.BbAnimation anim, String boneUuid, String boneName, double elapsedSec,
            MolangEvaluator.EvalContext frame, float weight, BoneTransform out
    ) {
        if (anim == null || weight <= 1e-4F) return;
        BbModel.BoneChannel ch = anim.channelsByUuid().get(boneUuid);
        if (ch == null && boneName != null) {
            ch = anim.channelsByNameLower().get(boneName.toLowerCase(Locale.ROOT));
        }
        if (ch == null) return;

        float t = wrapTime(elapsedSec, anim.lengthSec(), anim.loopMode());
        MolangEvaluator.EvalContext ctx = new MolangEvaluator.EvalContext(
                t, frame.stateTime, frame.emoteTime, frame.emoting, frame.snapshot, frame.vars);
        ctx.emoteTags = frame.emoteTags;

        float[] v = new float[3];
        if (!ch.rotation().isEmpty()) {
            sampleChannel(ch.rotation(), t, ctx, 0.0F, v);
            // Blockbench animation rotation values are inverted on X/Y compared to static rotation in Bedrock,
            // while Blockbench generic/free keyframes store degrees directly matching bone rotation axes.
            out.rotX += v[0] * weight;
            out.rotY += v[1] * weight;
            out.rotZ += v[2] * weight;
        }
        if (!ch.position().isEmpty()) {
            sampleChannel(ch.position(), t, ctx, 0.0F, v);
            out.posX += v[0] * weight;
            out.posY += v[1] * weight;
            out.posZ += v[2] * weight;
        }
        if (!ch.scale().isEmpty()) {
            sampleChannel(ch.scale(), t, ctx, 1.0F, v);
            out.scaleX *= 1.0F + (v[0] - 1.0F) * weight;
            out.scaleY *= 1.0F + (v[1] - 1.0F) * weight;
            out.scaleZ *= 1.0F + (v[2] - 1.0F) * weight;
        }
        if (anim.overrideVanilla()) {
            out.overrideVanilla = true;
        }
    }

    public static float wrapTime(double elapsedSec, float lengthSec, BbModel.LoopMode loopMode) {
        if (lengthSec <= 1e-5F) {
            return (float) Math.max(0.0, elapsedSec);
        }
        double clamped = Math.max(0.0, elapsedSec);
        return switch (loopMode) {
            case LOOP -> (float) (clamped % lengthSec);
            case HOLD -> (float) Math.min(clamped, lengthSec);
            case ONCE -> clamped > lengthSec ? lengthSec : (float) clamped;
        };
    }

    private static void sampleChannel(
            List<BbModel.Keyframe> kfs,
            float time,
            MolangEvaluator.EvalContext ctx,
            float defaultVal,
            float[] out
    ) {
        int n = kfs.size();
        if (n == 0) {
            out[0] = out[1] = out[2] = defaultVal;
            return;
        }
        if (n == 1 || time <= kfs.get(0).timeSec()) {
            evalKf(kfs.get(0), ctx, out);
            return;
        }
        if (time >= kfs.get(n - 1).timeSec()) {
            evalKf(kfs.get(n - 1), ctx, out);
            return;
        }

        // Binary search for segment [idx, idx + 1]
        int lo = 0, hi = n - 1;
        while (lo + 1 < hi) {
            int mid = (lo + hi) >>> 1;
            if (kfs.get(mid).timeSec() <= time) lo = mid;
            else hi = mid;
        }

        BbModel.Keyframe k1 = kfs.get(lo);
        BbModel.Keyframe k2 = kfs.get(lo + 1);
        float dt = Math.max(1e-5F, k2.timeSec() - k1.timeSec());
        float alpha = Math.clamp((time - k1.timeSec()) / dt, 0.0F, 1.0F);

        float[] v1 = new float[3];
        float[] v2 = new float[3];
        evalKf(k1, ctx, v1);
        evalKf(k2, ctx, v2);

        switch (k1.interp()) {
            case STEP -> {
                out[0] = v1[0];
                out[1] = v1[1];
                out[2] = v1[2];
            }
            case CATMULLROM -> {
                BbModel.Keyframe k0 = kfs.get(Math.max(0, lo - 1));
                BbModel.Keyframe k3 = kfs.get(Math.min(n - 1, lo + 2));
                float[] v0 = new float[3];
                float[] v3 = new float[3];
                evalKf(k0, ctx, v0);
                evalKf(k3, ctx, v3);
                for (int i = 0; i < 3; i++) {
                    out[i] = catmullRom(v0[i], v1[i], v2[i], v3[i], alpha);
                }
            }
            case BEZIER -> {
                float[] c1v = { k1.bezRightValX(), k1.bezRightValY(), k1.bezRightValZ() };
                float[] c2v = { k2.bezLeftValX(),  k2.bezLeftValY(),  k2.bezLeftValZ() };
                for (int i = 0; i < 3; i++) {
                    out[i] = cubicBezier(v1[i], v1[i] + c1v[i], v2[i] + c2v[i], v2[i], alpha);
                }
            }
            case LINEAR -> {
                for (int i = 0; i < 3; i++) {
                    out[i] = v1[i] + (v2[i] - v1[i]) * alpha;
                }
            }
        }
    }

    private static void evalKf(BbModel.Keyframe kf, MolangEvaluator.EvalContext ctx, float[] out) {
        out[0] = kf.x().eval(ctx);
        out[1] = kf.y().eval(ctx);
        out[2] = kf.z().eval(ctx);
    }

    private static float catmullRom(float p0, float p1, float p2, float p3, float t) {
        float t2 = t * t;
        float t3 = t2 * t;
        return 0.5F * ((2.0F * p1)
                + (-p0 + p2) * t
                + (2.0F * p0 - 5.0F * p1 + 4.0F * p2 - p3) * t2
                + (-p0 + 3.0F * p1 - 3.0F * p2 + p3) * t3);
    }

    private static float cubicBezier(float p0, float p1, float p2, float p3, float t) {
        float u = 1.0F - t;
        return u * u * u * p0
                + 3.0F * u * u * t * p1
                + 3.0F * u * t * t * p2
                + t * t * t * p3;
    }
}
