package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java stateful per-player animation runtime implementing the Rift animation stack:
 * <ol>
 *   <li>Stateful Molang variables ({@code v.*}) with exponential smoothing and 2nd-order damped springs</li>
 *   <li>Multi-layer Animation State Machine with smooth Hermite crossfade blending and {@link BoneMask}s</li>
 *   <li>Reactive gameplay &amp; nearby-emote triggers (rising-edge detection + cooldowns + fade-in/out)</li>
 *   <li>Emote playback (loop, one-shot, {@code sync_phase} group rhythm sync, {@code cancel_on_move}, upper-body masks)</li>
 *   <li>Procedural Molang {@code bone_expressions}</li>
 *   <li>Optional Layer-2 {@link AvatarScriptRuntime} (WASM) hook with graceful degradation</li>
 * </ol>
 */
public final class AvatarAnimator {
    private static final float EMOTE_MOVE_GRACE_SEC = 0.28F;
    private static final float DEFAULT_MANUAL_BLEND_SEC = 0.14F;

    private static final class VarState {
        float value;
        float velocity;
        boolean initialized;
    }

    private static final class FadingClip {
        final String animationName;
        final BbModel.BbAnimation clip;
        final boolean overrideVanilla;
        double clipTimeSec;
        final float fadeDurationSec;
        float elapsedFadeSec;
        final float startWeight;

        FadingClip(String animationName, BbModel.BbAnimation clip, boolean overrideVanilla,
                   double clipTimeSec, float fadeDurationSec, float startWeight) {
            this.animationName = animationName;
            this.clip = clip;
            this.overrideVanilla = overrideVanilla;
            this.clipTimeSec = clipTimeSec;
            this.fadeDurationSec = Math.max(0.01F, fadeDurationSec);
            this.elapsedFadeSec = 0.0F;
            this.startWeight = startWeight;
        }

        float currentWeight() {
            float t = Math.clamp(elapsedFadeSec / fadeDurationSec, 0.0F, 1.0F);
            return startWeight * (1.0F - smoothstep01(t));
        }

        boolean isDone() {
            return elapsedFadeSec >= fadeDurationSec;
        }
    }

    private static final class LayerRuntime {
        final AnimationGraph.LayerDef def;
        String currentStateName;
        double stateTimeSec;
        double clipTimeSec;
        float fadeInDurationSec;
        float fadeInElapsedSec;
        final List<FadingClip> fadingOut = new ArrayList<>(2);

        LayerRuntime(AnimationGraph.LayerDef def) {
            this.def = def;
            this.currentStateName = def.initialState();
            this.stateTimeSec = 0.0;
            this.clipTimeSec = 0.0;
            this.fadeInDurationSec = 0.0F;
            this.fadeInElapsedSec = 0.0F;
        }

        float currentWeight() {
            if (fadeInDurationSec <= 1e-4F) return 1.0F;
            return smoothstep01(Math.clamp(fadeInElapsedSec / fadeInDurationSec, 0.0F, 1.0F));
        }
    }

    private static final class ActiveTriggerClip {
        final AnimationGraph.TriggerDef def;
        final BbModel.BbAnimation clip;
        double elapsedSec;
        final double totalDurationSec;

        ActiveTriggerClip(AnimationGraph.TriggerDef def, BbModel.BbAnimation clip) {
            this.def = def;
            this.clip = clip;
            this.elapsedSec = 0.0;
            double clipLen = clip != null && clip.lengthSec() > 0.0F ? clip.lengthSec() : 0.6;
            this.totalDurationSec = def.maxDurationSec() > 0.0F ? def.maxDurationSec() : clipLen;
        }

        float weight() {
            float inW = def.blendInSec() <= 1e-4F ? 1.0F : smoothstep01((float) Math.clamp(elapsedSec / def.blendInSec(), 0.0, 1.0));
            double remaining = totalDurationSec - elapsedSec;
            float outW = def.blendOutSec() <= 1e-4F ? 1.0F : smoothstep01((float) Math.clamp(remaining / def.blendOutSec(), 0.0, 1.0));
            return Math.min(inW, outW);
        }

        boolean isDone() {
            return elapsedSec >= totalDurationSec;
        }
    }

    private static final class AssetRuntime {
        final String assetId;
        final AnimationGraph graph;
        final Map<String, VarState> varStates = new HashMap<>();
        final Map<String, Float> varValues = new HashMap<>();
        final List<LayerRuntime> layers = new ArrayList<>();
        final List<ActiveTriggerClip> activeTriggers = new ArrayList<>();
        final Map<String, Double> triggerLastFiredSec = new HashMap<>();
        final Map<String, Boolean> prevConditionStates = new HashMap<>();

        AssetRuntime(WardrobeAsset asset) {
            this.assetId = asset.id();
            this.graph = asset.resolvedGraph();
            for (AnimationGraph.LayerDef ld : graph.layers()) {
                layers.add(new LayerRuntime(ld));
            }
        }
    }

    private static final class ActiveEmote {
        final AnimationGraph.EmoteDef def;
        final BbModel.BbAnimation clip;
        final double startedLifeTimeSec;
        double elapsedSec;
        double phaseOffsetSec;
        boolean stopping;
        float stopElapsedSec;
        float weightAtStop;

        ActiveEmote(AnimationGraph.EmoteDef def, BbModel.BbAnimation clip, double startedLifeTimeSec, double phaseOffsetSec) {
            this.def = def;
            this.clip = clip;
            this.startedLifeTimeSec = startedLifeTimeSec;
            this.elapsedSec = 0.0;
            this.phaseOffsetSec = phaseOffsetSec;
            this.stopping = false;
            this.stopElapsedSec = 0.0F;
            this.weightAtStop = 1.0F;
        }

        float currentWeight() {
            if (stopping) {
                float dur = Math.max(0.01F, def.blendOutSec());
                float t = Math.clamp(stopElapsedSec / dur, 0.0F, 1.0F);
                return weightAtStop * (1.0F - smoothstep01(t));
            }
            float inW = def.blendInSec() <= 1e-4F
                    ? 1.0F
                    : smoothstep01((float) Math.clamp(elapsedSec / def.blendInSec(), 0.0, 1.0));
            if (!def.loop() && clip != null && clip.lengthSec() > 0.0F) {
                double rem = clip.lengthSec() - elapsedSec;
                float outW = def.blendOutSec() <= 1e-4F
                        ? 1.0F
                        : smoothstep01((float) Math.clamp(rem / def.blendOutSec(), 0.0, 1.0));
                return Math.min(inW, outW);
            }
            return inW;
        }

        boolean isFinished() {
            if (stopping) {
                return stopElapsedSec >= Math.max(0.01F, def.blendOutSec());
            }
            if (!def.loop() && clip != null && clip.lengthSec() > 0.0F) {
                return elapsedSec >= clip.lengthSec();
            }
            return false;
        }

        double sampleTimeSec() {
            return elapsedSec + phaseOffsetSec;
        }
    }

    private static final class ScriptBoneDelta {
        float addRotX, addRotY, addRotZ;
        boolean hasSetRot;
        float setRotX, setRotY, setRotZ;
        float addPosX, addPosY, addPosZ;
        float scaleX = 1.0F, scaleY = 1.0F, scaleZ = 1.0F;
        Boolean visibleOverride;
    }

    private final Map<String, AssetRuntime> assetRuntimes = new LinkedHashMap<>();
    private final Map<String, ScriptBoneDelta> frameScriptDeltas = new HashMap<>();

    // Previous-frame edge detection state
    private boolean hasStepped = false;
    private double lastLifeTimeSec = 0.0;
    private boolean prevOnGround = true;
    private float prevHurtTime = 0.0F;
    private boolean prevInRain = false;
    private boolean prevLowHealth = false;
    private float prevSwingProgress = 0.0F;
    private String prevNearbyEmoteTag = "";
    private float prevBodyYawDeg = 0.0F;

    // Active emote & manual preview clip
    private ActiveEmote activeEmote = null;
    private Runnable onEmoteAutoEnded = null;
    private String lastManualAnimName = null;
    private double manualAnimElapsedSec = 0.0;

    // Cached per-frame vanilla pose overrides
    private VanillaPoseOverrides frameVanillaOverrides = VanillaPoseOverrides.EMPTY;
    private PlayerSnapshot lastSnapshot = null;

    // Reusable per-frame script sink
    private final AvatarScriptRuntime.BoneTransformSink scriptSink = new AvatarScriptRuntime.BoneTransformSink() {
        private ScriptBoneDelta get(String bone) {
            return frameScriptDeltas.computeIfAbsent(
                    bone == null ? "" : bone.trim().toLowerCase(Locale.ROOT),
                    k -> new ScriptBoneDelta()
            );
        }

        @Override
        public void addRotation(String boneName, float rxDeg, float ryDeg, float rzDeg) {
            ScriptBoneDelta d = get(boneName);
            d.addRotX += rxDeg;
            d.addRotY += ryDeg;
            d.addRotZ += rzDeg;
        }

        @Override
        public void setRotation(String boneName, float rxDeg, float ryDeg, float rzDeg) {
            ScriptBoneDelta d = get(boneName);
            d.hasSetRot = true;
            d.setRotX = rxDeg;
            d.setRotY = ryDeg;
            d.setRotZ = rzDeg;
        }

        @Override
        public void addPosition(String boneName, float px, float py, float pz) {
            ScriptBoneDelta d = get(boneName);
            d.addPosX += px;
            d.addPosY += py;
            d.addPosZ += pz;
        }

        @Override
        public void setScale(String boneName, float sx, float sy, float sz) {
            ScriptBoneDelta d = get(boneName);
            d.scaleX = sx;
            d.scaleY = sy;
            d.scaleZ = sz;
        }

        @Override
        public void setVisible(String boneName, boolean visible) {
            get(boneName).visibleOverride = visible;
        }
    };

    // ==================== EMOTE CONTROLS ====================

    public void playEmote(
            AnimationGraph.EmoteDef def,
            BbModel.BbAnimation clip,
            long serverTimeMs
    ) {
        if (def == null || clip == null) return;
        double phaseOffset = 0.0;
        if (def.syncPhase() && clip.lengthSec() > 0.05F) {
            long loopMs = Math.max(100L, Math.round(clip.lengthSec() * 1000.0));
            phaseOffset = Math.floorMod(serverTimeMs, loopMs) / 1000.0;
        }
        this.activeEmote = new ActiveEmote(def, clip, lastLifeTimeSec, phaseOffset);
    }

    /** Sample one representative frame for a cached catalog thumbnail without changing a live animator. */
    public static VanillaPoseOverrides previewPose(WardrobeStorage.EmoteEntry entry, PlayerSnapshot snapshot) {
        AvatarAnimator preview = new AvatarAnimator();
        preview.playEmote(entry.def(), entry.clip(), 0L);
        preview.activeEmote.elapsedSec = Math.min(0.5, entry.clip().lengthSec() * 0.45);
        return preview.computeVanillaOverrides(snapshot);
    }

    public boolean playBuiltInEmote(String emoteId, long serverTimeMs) {
        BuiltInEmotes.BuiltInEmote builtIn = BuiltInEmotes.findById(emoteId);
        if (builtIn == null) return false;
        playEmote(builtIn.def(), builtIn.clip(), serverTimeMs);
        return true;
    }

    public void stopEmote() {
        if (activeEmote != null && !activeEmote.stopping) {
            activeEmote.weightAtStop = activeEmote.currentWeight();
            activeEmote.stopping = true;
            activeEmote.stopElapsedSec = 0.0F;
        }
    }

    public void clearEmoteImmediate() {
        this.activeEmote = null;
    }

    public void setOnEmoteAutoEnded(Runnable callback) {
        this.onEmoteAutoEnded = callback;
    }

    public boolean isEmoting() {
        return activeEmote != null && !activeEmote.isFinished();
    }

    public AnimationGraph.EmoteDef getActiveEmoteDef() {
        return isEmoting() ? activeEmote.def : null;
    }

    public String getActiveEmoteId() {
        return isEmoting() ? activeEmote.def.id() : null;
    }

    public List<String> getActiveEmoteTags() {
        return isEmoting() ? activeEmote.def.tags() : List.of();
    }

    public double getEmoteElapsedSec() {
        return isEmoting() ? activeEmote.elapsedSec : 0.0;
    }

    public VanillaPoseOverrides getVanillaOverrides() {
        return frameVanillaOverrides;
    }

    /** Returns live debug state of the first layer for an asset (useful in Creator Studio & tests). */
    public String getCurrentStateName(String assetId, String layerName) {
        AssetRuntime rt = assetRuntimes.get(assetId);
        if (rt == null) return null;
        for (LayerRuntime lr : rt.layers) {
            if (layerName == null || lr.def.name().equalsIgnoreCase(layerName)) {
                return lr.currentStateName;
            }
        }
        return null;
    }

    /** Returns current evaluated Molang variable value {@code v.<name>} for an asset. */
    public float getVariableValue(String assetId, String varName) {
        AssetRuntime rt = assetRuntimes.get(assetId);
        if (rt == null || varName == null) return 0.0F;
        return rt.varValues.getOrDefault(varName.trim().toLowerCase(Locale.ROOT), 0.0F);
    }

    /** Computes angular velocity of body yaw cleanly across frames (handles -180/+180 wrap). */
    public float computeYawVelocity(float currentBodyYawDeg, float dtSec) {
        if (!hasStepped || dtSec <= 1e-4F) {
            prevBodyYawDeg = currentBodyYawDeg;
            return 0.0F;
        }
        float diff = ((currentBodyYawDeg - prevBodyYawDeg + 540.0F) % 360.0F) - 180.0F;
        prevBodyYawDeg = currentBodyYawDeg;
        return Math.clamp(diff / dtSec, -720.0F, 720.0F);
    }

    // ==================== PER-FRAME STEP ====================

    /**
     * Advances all state machines, smoothed/spring variables, reactive triggers, active emotes,
     * optional WASM scripts, and computes vanilla skeleton overrides for this frame.
     */
    public void step(
            PlayerSnapshot snapshot,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            String manualAnimationName,
            AvatarScriptRuntime scriptRuntime,
            boolean allowScript
    ) {
        if (snapshot == null) return;
        float dt = computeDeltaTime(snapshot);
        this.lastSnapshot = snapshot;

        // 1. Advance active emote (and auto-cancel on movement when configured)
        stepEmote(snapshot, dt);

        // 2. Advance manual preview animation timer (Wardrobe preview)
        if (manualAnimationName != null && !manualAnimationName.isBlank()) {
            if (!manualAnimationName.equalsIgnoreCase(lastManualAnimName)) {
                lastManualAnimName = manualAnimationName;
                manualAnimElapsedSec = 0.0;
            } else {
                manualAnimElapsedSec += dt;
            }
        } else {
            lastManualAnimName = null;
            manualAnimElapsedSec = 0.0;
        }

        // 3. Detect rising edges for gameplay & nearby-emote triggers
        boolean onLand = hasStepped && !prevOnGround && snapshot.onGround();
        boolean onJump = hasStepped && prevOnGround && !snapshot.onGround() && snapshot.verticalSpeed() > 0.08F;
        boolean onHurt = snapshot.hurtTime() > 0.0F && (!hasStepped || snapshot.hurtTime() > prevHurtTime || prevHurtTime <= 0.0F);
        boolean onAttack = snapshot.swingProgress() > 0.01F && (!hasStepped || prevSwingProgress <= 0.01F || snapshot.swingProgress() < prevSwingProgress - 0.3F);
        boolean onRainStart = snapshot.inRain() && (!hasStepped || !prevInRain);
        boolean isLowHealth = snapshot.healthRatio() <= 0.30F;
        boolean onLowHealth = isLowHealth && (!hasStepped || !prevLowHealth);
        boolean onNearbyEmote = snapshot.hasNearbyEmote()
                && (!hasStepped || !snapshot.nearbyEmoteTag().equalsIgnoreCase(prevNearbyEmoteTag));

        // 4. Step active avatar & cosmetics runtimes
        frameScriptDeltas.clear();
        if (activeAvatar != null) {
            stepAsset(activeAvatar, snapshot, dt, onLand, onJump, onHurt, onAttack, onRainStart, onLowHealth, onNearbyEmote, scriptRuntime, allowScript);
        }
        if (cosmetics != null) {
            for (WardrobeAsset cos : cosmetics) {
                if (cos != null) {
                    stepAsset(cos, snapshot, dt, onLand, onJump, onHurt, onAttack, onRainStart, onLowHealth, onNearbyEmote, scriptRuntime, allowScript);
                }
            }
        }

        // 5. Compute vanilla humanoid bone overrides (so emotes & override_vanilla animations drive vanilla PlayerModel cleanly)
        this.frameVanillaOverrides = computeVanillaOverrides(snapshot);

        // 6. Store edge-detection history
        this.hasStepped = true;
        this.lastLifeTimeSec = snapshot.lifeTimeSec();
        this.prevOnGround = snapshot.onGround();
        this.prevHurtTime = snapshot.hurtTime();
        this.prevInRain = snapshot.inRain();
        this.prevLowHealth = isLowHealth;
        this.prevSwingProgress = snapshot.swingProgress();
        this.prevNearbyEmoteTag = snapshot.nearbyEmoteTag() != null ? snapshot.nearbyEmoteTag() : "";
    }

    private float computeDeltaTime(PlayerSnapshot snapshot) {
        if (hasStepped) {
            double raw = snapshot.lifeTimeSec() - lastLifeTimeSec;
            if (raw >= 0.0 && raw <= 0.25) {
                return (float) Math.min(raw, 0.1);
            }
        }
        return Math.clamp(snapshot.deltaTimeSec(), 0.0F, 0.1F);
    }

    private void stepEmote(PlayerSnapshot snapshot, float dt) {
        if (activeEmote == null) return;
        boolean autoEnded = false;
        if (activeEmote.stopping) {
            activeEmote.stopElapsedSec += dt;
        } else {
            activeEmote.elapsedSec += dt;
            if (activeEmote.def.cancelOnMove()
                    && activeEmote.elapsedSec > EMOTE_MOVE_GRACE_SEC
                    && (snapshot.isMoving() || snapshot.sneaking() || !snapshot.onGround())) {
                stopEmote();
                autoEnded = true;
            }
        }
        if (activeEmote.isFinished()) {
            activeEmote = null;
            autoEnded = true;
        }
        if (autoEnded && onEmoteAutoEnded != null) {
            try {
                onEmoteAutoEnded.run();
            } catch (Throwable ignored) {
            }
        }
    }

    private AssetRuntime getOrCreateRuntime(WardrobeAsset asset) {
        AssetRuntime rt = assetRuntimes.get(asset.id());
        // A sidecar edit replaces the graph even when the .bbmodel timestamp is unchanged.
        if (rt == null || rt.graph != asset.resolvedGraph()) {
            rt = new AssetRuntime(asset);
            assetRuntimes.put(asset.id(), rt);
        }
        return rt;
    }

    private void stepAsset(
            WardrobeAsset asset,
            PlayerSnapshot snapshot,
            float dt,
            boolean onLand,
            boolean onJump,
            boolean onHurt,
            boolean onAttack,
            boolean onRainStart,
            boolean onLowHealth,
            boolean onNearbyEmote,
            AvatarScriptRuntime scriptRuntime,
            boolean allowScript
    ) {
        AssetRuntime rt = getOrCreateRuntime(asset);
        BbModel model = asset.model();
        if (model == null) return;

        MolangEvaluator.EvalContext ctx = new MolangEvaluator.EvalContext(
                snapshot.lifeTimeSec(), 0.0, getEmoteElapsedSec(), isEmoting(), snapshot, rt.varValues
        );

        ctx.emoteTags = getActiveEmoteTags();

        // 1. Update smoothed / spring Molang variables (v.*)
        for (AnimationGraph.VariableDef vd : rt.graph.variables()) {
            float target = Math.clamp(vd.targetExpr().eval(ctx), vd.minVal(), vd.maxVal());
            VarState st = rt.varStates.computeIfAbsent(vd.nameLower(), k -> new VarState());
            if (!st.initialized) {
                st.value = target;
                st.velocity = 0.0F;
                st.initialized = true;
            } else if (vd.usesSpring() && dt > 1e-5F) {
                stepSpring(st, target, vd.springStiffness(), vd.springDamping(), dt, vd.minVal(), vd.maxVal());
            } else if (vd.smoothRate() > 1e-4F && dt > 1e-5F) {
                float alpha = 1.0F - (float) Math.exp(-vd.smoothRate() * dt);
                st.value = Math.clamp(st.value + (target - st.value) * alpha, vd.minVal(), vd.maxVal());
                st.velocity = 0.0F;
            } else {
                st.value = target;
                st.velocity = 0.0F;
            }
            rt.varValues.put(vd.nameLower(), st.value);
        }

        // 2. Step state machine layers
        for (LayerRuntime lr : rt.layers) {
            AnimationGraph.StateDef current = lr.def.states().get(lr.currentStateName);
            if (current == null) continue;

            ctx.stateTime = lr.stateTimeSec;
            ctx.animTime = lr.clipTimeSec;

            // Check transitions in priority order
            AnimationGraph.TransitionDef fired = null;
            for (AnimationGraph.TransitionDef tr : current.transitions()) {
                if (!lr.def.states().containsKey(tr.targetState())) continue;
                if (tr.condition().eval(ctx) != 0.0F) {
                    fired = tr;
                    break;
                }
            }

            if (fired != null && !fired.targetState().equals(lr.currentStateName)) {
                // Push previous clip into fadingOut list
                BbModel.BbAnimation prevClip = !current.animationName().isEmpty()
                        ? model.findAnimation(current.animationName())
                        : null;
                if (prevClip != null && fired.blendSec() > 1e-4F) {
                    lr.fadingOut.add(new FadingClip(
                            current.animationName(),
                            prevClip,
                            current.overrideVanilla() || prevClip.overrideVanilla(),
                            lr.clipTimeSec,
                            fired.blendSec(),
                            lr.currentWeight()
                    ));
                    // Keep at most 3 overlapping fading clips
                    while (lr.fadingOut.size() > 3) {
                        lr.fadingOut.remove(0);
                    }
                }
                lr.currentStateName = fired.targetState();
                lr.stateTimeSec = 0.0;
                lr.clipTimeSec = 0.0;
                lr.fadeInDurationSec = fired.blendSec();
                lr.fadeInElapsedSec = 0.0F;
                current = lr.def.states().get(lr.currentStateName);
            }

            // Advance active state timers
            float speed = current != null ? Math.clamp(current.speedExpr().eval(ctx), -5.0F, 5.0F) : 1.0F;
            lr.stateTimeSec += dt;
            lr.clipTimeSec += dt * speed;
            if (lr.fadeInDurationSec > 1e-4F) {
                lr.fadeInElapsedSec = Math.min(lr.fadeInDurationSec, lr.fadeInElapsedSec + dt);
            }

            // Advance fading-out clips
            Iterator<FadingClip> it = lr.fadingOut.iterator();
            while (it.hasNext()) {
                FadingClip fc = it.next();
                fc.clipTimeSec += dt;
                fc.elapsedFadeSec += dt;
                if (fc.isDone()) it.remove();
            }
        }

        // 3. Evaluate reactive triggers & advance active trigger clips
        for (AnimationGraph.TriggerDef td : rt.graph.triggers()) {
            double lastFired = rt.triggerLastFiredSec.getOrDefault(td.id(), -1_000.0);
            if (snapshot.lifeTimeSec() - lastFired < td.cooldownSec()) continue;

            boolean matched = switch (td.event()) {
                case ON_HURT -> onHurt;
                case ON_LAND -> onLand;
                case ON_JUMP -> onJump;
                case ON_ATTACK -> onAttack;
                case ON_RAIN_START -> onRainStart;
                case ON_LOW_HEALTH -> onLowHealth;
                case ON_NEARBY_EMOTE -> onNearbyEmote
                        && snapshot.nearbyEmoteDistance() <= td.maxDistance()
                        && (td.tagFilter().isBlank() || snapshot.nearbyEmoteHasTag(td.tagFilter()));
                case ON_CONDITION -> {
                    boolean now = td.condition().eval(ctx) != 0.0F;
                    boolean prev = rt.prevConditionStates.getOrDefault(td.id(), false);
                    rt.prevConditionStates.put(td.id(), now);
                    yield now && !prev;
                }
            };

            if (matched && td.event() != AnimationGraph.TriggerEvent.ON_CONDITION) {
                matched = td.condition().eval(ctx) != 0.0F;
            }

            if (matched) {
                BbModel.BbAnimation clip = model.findAnimation(td.animationName());
                if (clip != null) {
                    rt.activeTriggers.removeIf(at -> at.def.id().equals(td.id()));
                    rt.activeTriggers.add(new ActiveTriggerClip(td, clip));
                    rt.triggerLastFiredSec.put(td.id(), snapshot.lifeTimeSec());
                }
            }
        }

        Iterator<ActiveTriggerClip> trigIt = rt.activeTriggers.iterator();
        while (trigIt.hasNext()) {
            ActiveTriggerClip at = trigIt.next();
            at.elapsedSec += dt;
            if (at.isDone()) trigIt.remove();
        }

        // 4. Optional Layer-2 WASM script hook (gracefully skipped when unavailable or blocked by trust policy)
        if (allowScript && scriptRuntime != null && scriptRuntime.isAvailable() && asset.manifest().hasWasmScript()) {
            scriptRuntime.evaluateFrame(
                    asset.id() + ":" + asset.manifest().wasmScriptPath(),
                    snapshot,
                    rt.varValues,
                    scriptSink,
                    AvatarScriptRuntime.DEFAULT_FRAME_FUEL_LIMIT
            );
        }
    }

    private static void stepSpring(
            VarState st,
            float target,
            float stiffness,
            float dampingRatio,
            float dt,
            float minVal,
            float maxVal
    ) {
        // Sub-step for numerical stability on low-FPS frames
        int subSteps = dt > 0.02F ? 4 : 2;
        float h = dt / subSteps;
        float omega = (float) Math.sqrt(Math.max(0.01F, stiffness));
        float c = 2.0F * dampingRatio * omega;
        for (int i = 0; i < subSteps; i++) {
            float acc = stiffness * (target - st.value) - c * st.velocity;
            st.velocity += acc * h;
            st.value += st.velocity * h;
        }
        if (st.value < minVal) {
            st.value = minVal;
            if (st.velocity < 0.0F) st.velocity = 0.0F;
        } else if (st.value > maxVal) {
            st.value = maxVal;
            if (st.velocity > 0.0F) st.velocity = 0.0F;
        }
    }

    // ==================== BONE EVALUATION (CALLED BY SKELETON EVALUATOR) ====================

    /**
     * Evaluates the combined transform (state machine layers + crossfades + triggers +
     * manual preview clip + active emote + Molang {@code bone_expressions} + WASM script)
     * for a single {@link BbModel.BbNode}.
     *
     * @return {@code false} if a WASM script explicitly hid this bone.
     */
    public boolean evaluateBone(
            WardrobeAsset asset,
            BbModel.BbNode node,
            VanillaBone activeVanillaBone,
            String manualAnimationName,
            BbAnimationPlayer.BoneTransform out
    ) {
        out.reset();
        if (asset == null || asset.model() == null || node == null) return true;

        BbModel model = asset.model();
        AssetRuntime rt = getOrCreateRuntime(asset);
        PlayerSnapshot snap = this.lastSnapshot;
        MolangEvaluator.EvalContext ctx = new MolangEvaluator.EvalContext(
                snap != null ? snap.lifeTimeSec() : 0.0,
                0.0,
                getEmoteElapsedSec(),
                isEmoting(),
                snap,
                rt.varValues
        );

        ctx.emoteTags = getActiveEmoteTags();

        // 1. Manual animation override (Wardrobe preview / studio inspection)
        if (manualAnimationName != null && !manualAnimationName.isBlank()) {
            BbModel.BbAnimation manual = model.findAnimation(manualAnimationName);
            if (manual != null) {
                BbAnimationPlayer.sampleWithContext(manual, node.uuid(), node.name(), manualAnimElapsedSec, ctx, 1.0F, out);
            }
        } else {
            // 2. Multi-layer Animation State Machine with smooth crossfade
            for (LayerRuntime lr : rt.layers) {
                if (!lr.def.mask().matches(node.name(), activeVanillaBone)) continue;
                ctx.stateTime = lr.stateTimeSec;
                AnimationGraph.StateDef st = lr.def.states().get(lr.currentStateName);

                // Collect layer pose separately if OVERRIDE mode
                BbAnimationPlayer.BoneTransform layerPose = (lr.def.blendMode() == AnimationGraph.BlendMode.OVERRIDE)
                        ? new BbAnimationPlayer.BoneTransform()
                        : out;

                float totalWeight = 0.0F;
                for (FadingClip fc : lr.fadingOut) {
                    float w = fc.currentWeight();
                    if (w > 1e-4F) {
                        BbAnimationPlayer.sampleWithContext(fc.clip, node.uuid(), node.name(), fc.clipTimeSec, ctx, w, layerPose);
                        totalWeight += w;
                    }
                }
                if (st != null && !st.animationName().isEmpty()) {
                    BbModel.BbAnimation curClip = model.findAnimation(st.animationName());
                    float w = lr.currentWeight();
                    if (curClip != null && w > 1e-4F) {
                        BbAnimationPlayer.sampleWithContext(curClip, node.uuid(), node.name(), lr.clipTimeSec, ctx, w, layerPose);
                        totalWeight += w;
                        if (st.overrideVanilla()) layerPose.overrideVanilla = true;
                    }
                }

                if (lr.def.blendMode() == AnimationGraph.BlendMode.OVERRIDE && totalWeight > 1e-4F) {
                    // Normalize if crossfade weights slightly exceed 1.0
                    float norm = totalWeight > 1.0F ? (1.0F / totalWeight) : 1.0F;
                    out.rotX = layerPose.rotX * norm;
                    out.rotY = layerPose.rotY * norm;
                    out.rotZ = layerPose.rotZ * norm;
                    out.posX = layerPose.posX * norm;
                    out.posY = layerPose.posY * norm;
                    out.posZ = layerPose.posZ * norm;
                    out.scaleX = 1.0F + (layerPose.scaleX - 1.0F) * norm;
                    out.scaleY = 1.0F + (layerPose.scaleY - 1.0F) * norm;
                    out.scaleZ = 1.0F + (layerPose.scaleZ - 1.0F) * norm;
                    out.overrideVanilla = out.overrideVanilla || layerPose.overrideVanilla;
                }
            }

            // 3. Reactive triggers
            for (ActiveTriggerClip at : rt.activeTriggers) {
                if (!at.def.mask().matches(node.name(), activeVanillaBone)) continue;
                float w = at.weight();
                if (w > 1e-4F && at.clip != null) {
                    BbAnimationPlayer.sampleWithContext(at.clip, node.uuid(), node.name(), at.elapsedSec, ctx, w, out);
                }
            }
        }

        // 4. Active emote on non-vanilla child bones!
        // Note: Vanilla-bound root nodes (Head/Body/Arms/Legs) ALREADY inherit the emote's vanilla bone
        // rotation via PlayerModelMixin -> model.<part>.translateAndRotate(poseStack), so skipping
        // vanilla-root re-application prevents double-rotation while letting custom emote bones animate!
        if (activeEmote != null && node.vanillaBone() == null) {
            if (activeEmote.def.mask().matches(node.name(), activeVanillaBone)) {
                float w = activeEmote.currentWeight();
                if (w > 1e-4F && activeEmote.clip != null) {
                    BbAnimationPlayer.sampleWithContext(
                            activeEmote.clip, node.uuid(),
                            asset.isPet() && VanillaBone.matchGroupName(node.name()) != null ? null : node.name(),
                            activeEmote.sampleTimeSec(), ctx, w, out
                    );
                }
            }
        }

        // 5. Procedural Molang bone_expressions
        for (AnimationGraph.BoneExpression be : rt.graph.boneExpressions()) {
            if (!be.matches(node.name(), activeVanillaBone)) continue;
            if (be.condition().eval(ctx) == 0.0F) continue;
            if (be.hasRotation()) {
                float rx = be.rotX().eval(ctx);
                float ry = be.rotY().eval(ctx);
                float rz = be.rotZ().eval(ctx);
                if (be.mode() == AnimationGraph.BlendMode.OVERRIDE) {
                    out.rotX = rx;
                    out.rotY = ry;
                    out.rotZ = rz;
                } else {
                    out.rotX += rx;
                    out.rotY += ry;
                    out.rotZ += rz;
                }
            }
            if (be.hasPosition()) {
                float px = be.posX().eval(ctx);
                float py = be.posY().eval(ctx);
                float pz = be.posZ().eval(ctx);
                if (be.mode() == AnimationGraph.BlendMode.OVERRIDE) {
                    out.posX = px;
                    out.posY = py;
                    out.posZ = pz;
                } else {
                    out.posX += px;
                    out.posY += py;
                    out.posZ += pz;
                }
            }
            if (be.hasScale()) {
                float sx = be.scaleX().eval(ctx);
                float sy = be.scaleY().eval(ctx);
                float sz = be.scaleZ().eval(ctx);
                if (be.mode() == AnimationGraph.BlendMode.OVERRIDE) {
                    out.scaleX = sx;
                    out.scaleY = sy;
                    out.scaleZ = sz;
                } else {
                    out.scaleX *= sx;
                    out.scaleY *= sy;
                    out.scaleZ *= sz;
                }
            }
        }

        // 6. Optional Layer-2 WASM script deltas
        if (!frameScriptDeltas.isEmpty()) {
            ScriptBoneDelta sd = frameScriptDeltas.get(node.name().toLowerCase(Locale.ROOT));
            if (sd != null) {
                if (Boolean.FALSE.equals(sd.visibleOverride)) return false;
                if (sd.hasSetRot) {
                    out.rotX = sd.setRotX;
                    out.rotY = sd.setRotY;
                    out.rotZ = sd.setRotZ;
                } else {
                    out.rotX += sd.addRotX;
                    out.rotY += sd.addRotY;
                    out.rotZ += sd.addRotZ;
                }
                out.posX += sd.addPosX;
                out.posY += sd.addPosY;
                out.posZ += sd.addPosZ;
                out.scaleX *= sd.scaleX;
                out.scaleY *= sd.scaleY;
                out.scaleZ *= sd.scaleZ;
            }
        }

        return true;
    }

    // ==================== VANILLA HUMANOID OVERRIDES ====================

    private static final VanillaBone[] HUMANOID_BONES = {
            VanillaBone.HEAD,
            VanillaBone.BODY,
            VanillaBone.RIGHT_ARM,
            VanillaBone.LEFT_ARM,
            VanillaBone.RIGHT_LEG,
            VanillaBone.LEFT_LEG
    };

    private VanillaPoseOverrides computeVanillaOverrides(PlayerSnapshot snapshot) {
        if (activeEmote == null || activeEmote.clip == null) {
            return VanillaPoseOverrides.EMPTY;
        }
        float w = activeEmote.currentWeight();
        if (w <= 1e-4F) {
            return VanillaPoseOverrides.EMPTY;
        }

        Map<VanillaBone, VanillaPoseOverrides.BoneOverride> map = new EnumMap<>(VanillaBone.class);
        BbAnimationPlayer.BoneTransform tmp = new BbAnimationPlayer.BoneTransform();
        double sampleT = activeEmote.sampleTimeSec();

        var ctx = new MolangEvaluator.EvalContext(sampleT, 0, getEmoteElapsedSec(), true, snapshot, null);
        ctx.emoteTags = getActiveEmoteTags();
        for (VanillaBone bone : HUMANOID_BONES) {
            if (!activeEmote.def.mask().matchesVanilla(bone)) continue;
            BbModel.BoneChannel ch = findVanillaChannel(activeEmote.clip, bone);
            if (ch == null) continue;

            tmp.reset();
            BbAnimationPlayer.sampleWithContext(activeEmote.clip, ch.boneUuid(), ch.boneName(), sampleT, ctx, 1.0F, tmp);
            float ovWeight = (activeEmote.def.overrideVanilla() || tmp.overrideVanilla) ? w : 0.0F;
            map.put(bone, new VanillaPoseOverrides.BoneOverride(
                    tmp.rotX * w,
                    tmp.rotY * w,
                    tmp.rotZ * w,
                    tmp.posX * w,
                    tmp.posY * w,
                    tmp.posZ * w,
                    1.0F + (tmp.scaleX - 1.0F) * w,
                    1.0F + (tmp.scaleY - 1.0F) * w,
                    1.0F + (tmp.scaleZ - 1.0F) * w,
                    ovWeight,
                    true
            ));
        }
        return map.isEmpty() ? VanillaPoseOverrides.EMPTY : new VanillaPoseOverrides(map);
    }

    private static BbModel.BoneChannel findVanillaChannel(BbModel.BbAnimation clip, VanillaBone bone) {
        String[] keys = switch (bone) {
            case HEAD -> new String[] { "head" };
            case BODY -> new String[] { "body", "torso" };
            case RIGHT_ARM -> new String[] { "rightarm", "right_arm", "rarm" };
            case LEFT_ARM -> new String[] { "leftarm", "left_arm", "larm" };
            case RIGHT_LEG -> new String[] { "rightleg", "right_leg", "rleg" };
            case LEFT_LEG -> new String[] { "leftleg", "left_leg", "lleg" };
            default -> new String[0];
        };
        for (String k : keys) {
            BbModel.BoneChannel ch = clip.channelsByNameLower().get(k);
            if (ch != null) return ch;
        }
        return null;
    }

    private static float smoothstep01(float t) {
        float c = Math.clamp(t, 0.0F, 1.0F);
        return c * c * (3.0F - 2.0F * c);
    }
}
