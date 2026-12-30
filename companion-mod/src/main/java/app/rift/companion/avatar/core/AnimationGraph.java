package app.rift.companion.avatar.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java declarative Animation State Machine + Molang Variables/Springs +
 * Procedural Bone Expressions + Reactive Triggers + Emotes specification.
 * <p>
 * Parsed once from {@code avatar.json} / {@code <model>.meta.json} (all sections optional).
 * When a {@code .bbmodel} has no explicit state machine layers, {@link #resolveForModel(BbModel)}
 * synthesizes an Actions-&amp;-Stuff-grade smooth crossfade controller automatically.
 */
public final class AnimationGraph {
    public enum BlendMode {
        OVERRIDE,
        ADDITIVE
    }

    public enum TriggerEvent {
        ON_HURT,
        ON_LAND,
        ON_JUMP,
        ON_ATTACK,
        ON_RAIN_START,
        ON_LOW_HEALTH,
        ON_NEARBY_EMOTE,
        ON_CONDITION
    }

    /**
     * Stateful per-frame Molang variable ({@code v.<name>}) with optional exponential smoothing
     * or 2nd-order damped spring physics (ideal for ears, hair, tails, capes, and squash-and-stretch).
     */
    public record VariableDef(
            String nameLower,
            MolangEvaluator.Expr targetExpr,
            float smoothRate,       // > 0: exponential smoothing speed (1/sec); 0 = immediate
            float springStiffness,  // > 0: 2nd-order spring stiffness (omega^2 or natural freq)
            float springDamping,    // damping ratio (0.1..2.0, ~0.6 = bouncy, 1.0 = critically damped)
            float minVal,
            float maxVal
    ) {
        public boolean usesSpring() {
            return springStiffness > 1e-4F;
        }
    }

    /**
     * Direct procedural Molang formula bound to a bone (without requiring keyframes).
     */
    public record BoneExpression(
            String boneNameLower,
            VanillaBone vanillaBone,
            BlendMode mode,
            MolangEvaluator.Expr condition,
            MolangEvaluator.Expr rotX,
            MolangEvaluator.Expr rotY,
            MolangEvaluator.Expr rotZ,
            MolangEvaluator.Expr posX,
            MolangEvaluator.Expr posY,
            MolangEvaluator.Expr posZ,
            MolangEvaluator.Expr scaleX,
            MolangEvaluator.Expr scaleY,
            MolangEvaluator.Expr scaleZ,
            boolean hasRotation,
            boolean hasPosition,
            boolean hasScale
    ) {
        public boolean matches(String boneName, VanillaBone activeVanilla) {
            if (boneName != null && !boneNameLower.isEmpty() && boneName.equalsIgnoreCase(boneNameLower)) {
                return true;
            }
            return vanillaBone != null && vanillaBone == activeVanilla && boneNameLower.isEmpty();
        }
    }

    public record TransitionDef(
            String targetState,
            MolangEvaluator.Expr condition,
            float blendSec,
            int priority
    ) {}

    public record StateDef(
            String name,
            String animationName,
            MolangEvaluator.Expr speedExpr,
            float blendInSec,
            boolean overrideVanilla,
            List<TransitionDef> transitions
    ) {}

    public record LayerDef(
            String name,
            BlendMode blendMode,
            BoneMask mask,
            String initialState,
            Map<String, StateDef> states
    ) {}

    public record TriggerDef(
            String id,
            TriggerEvent event,
            String tagFilter,
            float maxDistance,
            MolangEvaluator.Expr condition,
            String animationName,
            BoneMask mask,
            float blendInSec,
            float blendOutSec,
            float cooldownSec,
            float maxDurationSec,
            boolean overrideVanilla
    ) {}

    public record InteractiveSpec(
            String waitingAnimation,
            String partnerAnimation,
            float pairDistance,
            String promptLabel
    ) {}

    public record EmoteDef(
            String id,
            String displayName,
            String animationName,
            boolean loop,
            boolean syncPhase,
            boolean cancelOnMove,
            boolean overrideVanilla,
            float blendInSec,
            float blendOutSec,
            BoneMask mask,
            List<String> tags,
            InteractiveSpec interactive
    ) {
        public boolean isInteractive() {
            return interactive != null;
        }
    }

    public static final AnimationGraph EMPTY = new AnimationGraph(
            List.of(), List.of(), List.of(), List.of(), List.of()
    );

    private final List<VariableDef> variables;
    private final List<BoneExpression> boneExpressions;
    private final List<LayerDef> layers;
    private final List<TriggerDef> triggers;
    private final List<EmoteDef> emotes;

    public AnimationGraph(
            List<VariableDef> variables,
            List<BoneExpression> boneExpressions,
            List<LayerDef> layers,
            List<TriggerDef> triggers,
            List<EmoteDef> emotes
    ) {
        this.variables = List.copyOf(variables);
        this.boneExpressions = List.copyOf(boneExpressions);
        this.layers = List.copyOf(layers);
        this.triggers = List.copyOf(triggers);
        this.emotes = List.copyOf(emotes);
    }

    public List<VariableDef> variables() { return variables; }
    public List<BoneExpression> boneExpressions() { return boneExpressions; }
    public List<LayerDef> layers() { return layers; }
    public List<TriggerDef> triggers() { return triggers; }
    public List<EmoteDef> emotes() { return emotes; }

    public boolean isEmpty() {
        return variables.isEmpty()
                && boneExpressions.isEmpty()
                && layers.isEmpty()
                && triggers.isEmpty()
                && emotes.isEmpty();
    }

    /**
     * Resolves an executable graph for a specific {@link BbModel}:
     * if this manifest didn't author custom state machine layers, injects smooth default locomotion
     * and additive action layers automatically while keeping all custom variables, bone expressions,
     * reactive triggers, and emotes.
     */
    public AnimationGraph resolveForModel(BbModel model) {
        if (!layers.isEmpty() || model == null || model.animations().isEmpty()) {
            return this;
        }
        List<LayerDef> defaultLayers = buildDefaultLayers(model);
        if (defaultLayers.isEmpty()) {
            return this;
        }
        return new AnimationGraph(variables, boneExpressions, defaultLayers, triggers, emotes);
    }

    // ==================== AUTO-GENERATED DEFAULT GRAPH ====================

    private static List<LayerDef> buildDefaultLayers(BbModel model) {
        String idleAnim   = findAnimName(model, "idle", "default", "standing", "loop");
        String walkAnim   = findAnimName(model, "walk", "walking", "move");
        String sprintAnim = findAnimName(model, "sprint", "sprinting", "run", "running");
        String crouchAnim = findAnimName(model, "crouch", "sneak", "sneaking", "crouching");
        String jumpAnim   = findAnimName(model, "jump", "jumping");
        String fallAnim   = findAnimName(model, "fall", "falling");
        String swimAnim   = findAnimName(model, "swim", "swimming");
        String elytraAnim = findAnimName(model, "elytra", "glide", "gliding", "fly", "flying");
        String sitAnim    = findAnimName(model, "sit", "sitting", "ride", "riding");
        String sleepAnim  = findAnimName(model, "sleep", "sleeping");
        String eatAnim    = findAnimName(model, "eat", "eating");

        List<LayerDef> out = new ArrayList<>(2);

        // Priority-ordered locomotion conditions for automatic crossfade state machine
        record AutoState(String id, String anim, String cond, float blend) {}
        List<AutoState> candidates = new ArrayList<>();
        if (sleepAnim != null)  candidates.add(new AutoState("sleep",  sleepAnim,  "q.is_sleeping", 0.18F));
        if (elytraAnim != null) candidates.add(new AutoState("elytra", elytraAnim, "q.is_gliding", 0.18F));
        if (swimAnim != null)   candidates.add(new AutoState("swim",   swimAnim,   "q.is_swimming", 0.16F));
        if (sitAnim != null)    candidates.add(new AutoState("sit",    sitAnim,    "q.is_riding", 0.15F));
        if (jumpAnim != null)   candidates.add(new AutoState("jump",   jumpAnim,   "!q.is_on_ground && !q.is_in_water && q.vertical_speed > 0.08", 0.08F));
        if (fallAnim != null)   candidates.add(new AutoState("fall",   fallAnim,   "!q.is_on_ground && !q.is_in_water && q.vertical_speed < -0.12", 0.12F));
        if (crouchAnim != null) candidates.add(new AutoState("crouch", crouchAnim, "q.is_sneaking", 0.12F));
        if (sprintAnim != null) candidates.add(new AutoState("sprint", sprintAnim, "q.is_sprinting && q.limb_swing_amount > 0.15", 0.14F));
        if (walkAnim != null)   candidates.add(new AutoState("walk",   walkAnim,   "q.is_moving", 0.14F));
        if (idleAnim != null)   candidates.add(new AutoState("idle",   idleAnim,   "1", 0.16F));

        if (!candidates.isEmpty()) {
            // If no idle clip exists, add a silent "rest" fallback state so non-matching states fade out cleanly
            if (idleAnim == null) {
                candidates.add(new AutoState("rest", "", "1", 0.16F));
            }
            Map<String, StateDef> baseStates = new LinkedHashMap<>();
            for (AutoState src : candidates) {
                List<TransitionDef> transitions = new ArrayList<>();
                int prio = 100;
                // Build mutually exclusive priority transitions
                StringBuilder guardPrefix = new StringBuilder();
                for (AutoState dst : candidates) {
                    String condExpr = guardPrefix.isEmpty()
                            ? dst.cond()
                            : "(" + guardPrefix + ") && (" + dst.cond() + ")";
                    if (!dst.id().equals(src.id())) {
                        transitions.add(new TransitionDef(
                                dst.id(),
                                MolangEvaluator.compile(condExpr, 0.0F),
                                dst.blend(),
                                prio
                        ));
                    }
                    if (!"1".equals(dst.cond())) {
                        if (!guardPrefix.isEmpty()) guardPrefix.append(" && ");
                        guardPrefix.append("!(").append(dst.cond()).append(")");
                    }
                    prio -= 5;
                }
                BbModel.BbAnimation clip = src.anim().isEmpty() ? null : model.findAnimation(src.anim());
                boolean ov = clip != null && clip.overrideVanilla();
                baseStates.put(src.id(), new StateDef(
                        src.id(), src.anim(), MolangEvaluator.ONE, src.blend(), ov, List.copyOf(transitions)
                ));
            }
            String initial = idleAnim != null ? "idle" : "rest";
            out.add(new LayerDef("base", BlendMode.OVERRIDE, BoneMask.ALL, initial, Map.copyOf(baseStates)));
        }

        // Additive upper-body action layer (hurt / attack / eat)
        String hurtAnim = findAnimName(model, "hurt", "damage");
        String attackAnim = findAnimName(model, "attack", "swing", "punch");
        if (hurtAnim != null || attackAnim != null || eatAnim != null) {
            Map<String, StateDef> actionStates = new LinkedHashMap<>();
            List<TransitionDef> fromNone = new ArrayList<>();
            if (hurtAnim != null) {
                fromNone.add(new TransitionDef("hurt", MolangEvaluator.compile("q.hurt_time > 0", 0), 0.05F, 30));
                actionStates.put("hurt", new StateDef(
                        "hurt", hurtAnim, MolangEvaluator.ONE, 0.05F, false,
                        List.of(new TransitionDef("none", MolangEvaluator.compile("q.hurt_time <= 0", 0), 0.10F, 10))
                ));
            }
            if (attackAnim != null) {
                fromNone.add(new TransitionDef("attack", MolangEvaluator.compile("q.swing_progress > 0.01", 0), 0.04F, 20));
                actionStates.put("attack", new StateDef(
                        "attack", attackAnim, MolangEvaluator.ONE, 0.04F, false,
                        List.of(new TransitionDef("none", MolangEvaluator.compile("q.swing_progress <= 0.01", 0), 0.08F, 10))
                ));
            }
            if (eatAnim != null) {
                fromNone.add(new TransitionDef("eat", MolangEvaluator.compile("q.is_eating", 0), 0.08F, 15));
                actionStates.put("eat", new StateDef(
                        "eat", eatAnim, MolangEvaluator.ONE, 0.08F, false,
                        List.of(new TransitionDef("none", MolangEvaluator.compile("!q.is_eating", 0), 0.10F, 10))
                ));
            }
            actionStates.put("none", new StateDef("none", "", MolangEvaluator.ONE, 0.08F, false, List.copyOf(fromNone)));
            out.add(new LayerDef("action", BlendMode.ADDITIVE, BoneMask.UPPER_BODY, "none", Map.copyOf(actionStates)));
        }

        return out;
    }

    private static String findAnimName(BbModel model, String... targets) {
        for (String target : targets) {
            for (BbModel.BbAnimation a : model.animations()) {
                String n = a.name().toLowerCase(Locale.ROOT);
                if (n.equals(target) || n.endsWith("." + target) || n.endsWith("_" + target)) {
                    return a.name();
                }
            }
        }
        return null;
    }

    // ==================== JSON PARSING ====================

    /**
     * Parses optional {@code animation_graph} (or top-level {@code variables}, {@code bone_expressions},
     * {@code layers}, {@code triggers}, {@code emotes}) from an {@code avatar.json} object.
     */
    public static AnimationGraph parseJson(JsonObject root) {
        if (root == null) return EMPTY;
        JsonObject src = (root.has("animation_graph") && root.get("animation_graph").isJsonObject())
                ? root.getAsJsonObject("animation_graph")
                : root;

        List<VariableDef> vars = parseVariables(src, root);
        List<BoneExpression> boneExprs = parseBoneExpressions(src, root);
        List<LayerDef> layers = parseLayers(src, root);
        List<TriggerDef> triggers = parseTriggers(src, root);
        List<EmoteDef> emotes = parseEmotes(src, root);

        if (vars.isEmpty() && boneExprs.isEmpty() && layers.isEmpty() && triggers.isEmpty() && emotes.isEmpty()) {
            return EMPTY;
        }
        return new AnimationGraph(vars, boneExprs, layers, triggers, emotes);
    }

    private static JsonElement pick(JsonObject primary, JsonObject fallback, String key) {
        if (primary != null && primary.has(key)) return primary.get(key);
        if (fallback != null && fallback != primary && fallback.has(key)) return fallback.get(key);
        return null;
    }

    private static List<VariableDef> parseVariables(JsonObject src, JsonObject root) {
        JsonElement el = pick(src, root, "variables");
        if (el == null || !el.isJsonObject()) return List.of();
        List<VariableDef> out = new ArrayList<>();
        JsonObject obj = el.getAsJsonObject();
        for (String name : obj.keySet()) {
            String key = name.trim().toLowerCase(Locale.ROOT);
            if (key.startsWith("v.")) key = key.substring(2);
            else if (key.startsWith("variable.")) key = key.substring(9);
            if (key.isEmpty()) continue;

            JsonElement ve = obj.get(name);
            if (ve.isJsonPrimitive()) {
                out.add(new VariableDef(
                        key,
                        MolangEvaluator.compile(ve.getAsString(), 0.0F),
                        0.0F, 0.0F, 1.0F,
                        -1_000_000.0F, 1_000_000.0F
                ));
            } else if (ve.isJsonObject()) {
                JsonObject vo = ve.getAsJsonObject();
                String exprStr = str(vo, "expr", str(vo, "value", "0"));
                float smooth = Math.max(0.0F, flt(vo, "smooth", 0.0F));
                float spring = Math.max(0.0F, flt(vo, "spring", flt(vo, "stiffness", 0.0F)));
                float damping = Math.clamp(flt(vo, "damping", 0.65F), 0.05F, 4.0F);
                float minVal = flt(vo, "min", -1_000_000.0F);
                float maxVal = flt(vo, "max", 1_000_000.0F);
                out.add(new VariableDef(
                        key,
                        MolangEvaluator.compile(exprStr, 0.0F),
                        smooth, spring, damping,
                        Math.min(minVal, maxVal), Math.max(minVal, maxVal)
                ));
            }
        }
        return out;
    }

    private static List<BoneExpression> parseBoneExpressions(JsonObject src, JsonObject root) {
        JsonElement el = pick(src, root, "bone_expressions");
        if (el == null) el = pick(src, root, "boneExpressions");
        if (el == null || !el.isJsonArray()) return List.of();
        List<BoneExpression> out = new ArrayList<>();
        for (JsonElement item : el.getAsJsonArray()) {
            if (!item.isJsonObject()) continue;
            JsonObject bo = item.getAsJsonObject();
            String boneRaw = str(bo, "bone", "").trim();
            if (boneRaw.isEmpty()) continue;

            VanillaBone vb = VanillaBone.matchGroupName(boneRaw);
            String boneLower = (vb != null && bool(bo, "match_vanilla_bone", false))
                    ? ""
                    : boneRaw.toLowerCase(Locale.ROOT);

            BlendMode mode = "override".equalsIgnoreCase(str(bo, "mode", "additive"))
                    ? BlendMode.OVERRIDE
                    : BlendMode.ADDITIVE;
            MolangEvaluator.Expr cond = bo.has("condition")
                    ? MolangEvaluator.compile(str(bo, "condition", "1"), 1.0F)
                    : MolangEvaluator.ONE;

            MolangEvaluator.Expr[] rot = parseExprVec3(bo.get("rotation"), 0.0F);
            MolangEvaluator.Expr[] pos = parseExprVec3(bo.get("position"), 0.0F);
            MolangEvaluator.Expr[] scl = parseExprVec3(bo.get("scale"), 1.0F);

            out.add(new BoneExpression(
                    boneLower, vb, mode, cond,
                    rot[0], rot[1], rot[2],
                    pos[0], pos[1], pos[2],
                    scl[0], scl[1], scl[2],
                    bo.has("rotation"),
                    bo.has("position"),
                    bo.has("scale")
            ));
        }
        return out;
    }

    private static List<LayerDef> parseLayers(JsonObject src, JsonObject root) {
        JsonElement el = pick(src, root, "layers");
        if (el == null || !el.isJsonArray()) return List.of();
        List<LayerDef> out = new ArrayList<>();
        int idx = 0;
        for (JsonElement item : el.getAsJsonArray()) {
            if (!item.isJsonObject()) continue;
            JsonObject lo = item.getAsJsonObject();
            String name = str(lo, "name", "layer_" + idx++);
            BlendMode blendMode = "additive".equalsIgnoreCase(str(lo, "blend_mode", str(lo, "blendMode", "override")))
                    ? BlendMode.ADDITIVE
                    : BlendMode.OVERRIDE;
            BoneMask mask = BoneMask.parseJson(lo.has("bone_mask") ? lo.get("bone_mask") : lo.get("boneMask"));
            String initial = str(lo, "initial_state", str(lo, "initialState", ""));

            Map<String, StateDef> states = new LinkedHashMap<>();
            JsonElement statesEl = lo.get("states");
            if (statesEl != null && statesEl.isJsonArray()) {
                for (JsonElement se : statesEl.getAsJsonArray()) {
                    if (!se.isJsonObject()) continue;
                    StateDef st = parseState(se.getAsJsonObject(), null);
                    if (st != null) states.put(st.name(), st);
                }
            } else if (statesEl != null && statesEl.isJsonObject()) {
                JsonObject statesObj = statesEl.getAsJsonObject();
                for (String sName : statesObj.keySet()) {
                    JsonElement se = statesObj.get(sName);
                    if (se.isJsonObject()) {
                        StateDef st = parseState(se.getAsJsonObject(), sName);
                        if (st != null) states.put(st.name(), st);
                    }
                }
            }

            if (states.isEmpty()) continue;
            if (initial.isEmpty() || !states.containsKey(initial)) {
                initial = states.keySet().iterator().next();
            }
            out.add(new LayerDef(name, blendMode, mask, initial, Map.copyOf(states)));
        }
        return out;
    }

    private static StateDef parseState(JsonObject so, String fallbackName) {
        String name = str(so, "name", fallbackName != null ? fallbackName : "").trim();
        if (name.isEmpty()) return null;
        String anim = str(so, "animation", str(so, "clip", ""));
        MolangEvaluator.Expr speed = so.has("speed")
                ? MolangEvaluator.compile(exprStr(so.get("speed"), "1"), 1.0F)
                : MolangEvaluator.ONE;
        float blendIn = Math.clamp(flt(so, "blend_in", flt(so, "blend", 0.15F)), 0.0F, 2.0F);
        boolean ov = bool(so, "override_vanilla", bool(so, "overrideVanilla", false));

        List<TransitionDef> transitions = new ArrayList<>();
        if (so.has("transitions") && so.get("transitions").isJsonArray()) {
            for (JsonElement te : so.getAsJsonArray("transitions")) {
                if (!te.isJsonObject()) continue;
                JsonObject to = te.getAsJsonObject();
                String target = str(to, "to", str(to, "target", "")).trim();
                if (target.isEmpty()) continue;
                MolangEvaluator.Expr cond = MolangEvaluator.compile(str(to, "condition", str(to, "when", "0")), 0.0F);
                float blend = Math.clamp(flt(to, "blend", blendIn), 0.0F, 2.0F);
                int prio = integer(to, "priority", 0);
                transitions.add(new TransitionDef(target, cond, blend, prio));
            }
        }
        transitions.sort(Comparator.comparingInt(TransitionDef::priority).reversed());
        return new StateDef(name, anim, speed, blendIn, ov, List.copyOf(transitions));
    }

    private static List<TriggerDef> parseTriggers(JsonObject src, JsonObject root) {
        JsonElement el = pick(src, root, "triggers");
        if (el == null || !el.isJsonArray()) return List.of();
        List<TriggerDef> out = new ArrayList<>();
        int idx = 0;
        for (JsonElement item : el.getAsJsonArray()) {
            if (!item.isJsonObject()) continue;
            JsonObject to = item.getAsJsonObject();
            String id = str(to, "id", "trigger_" + idx++);
            String anim = str(to, "animation", "").trim();
            if (anim.isEmpty()) continue;

            TriggerEvent event = parseTriggerEvent(str(to, "event", str(to, "on", "on_condition")));
            String tagFilter = str(to, "tag", "");
            float maxDist = Math.max(0.5F, flt(to, "max_distance", flt(to, "radius", 8.0F)));
            MolangEvaluator.Expr cond = to.has("condition")
                    ? MolangEvaluator.compile(str(to, "condition", "1"), 1.0F)
                    : (event == TriggerEvent.ON_CONDITION ? MolangEvaluator.ZERO : MolangEvaluator.ONE);
            BoneMask mask = BoneMask.parseJson(to.has("bone_mask") ? to.get("bone_mask") : to.get("boneMask"));
            float blendIn = Math.clamp(flt(to, "blend_in", 0.08F), 0.0F, 1.5F);
            float blendOut = Math.clamp(flt(to, "blend_out", 0.14F), 0.0F, 1.5F);
            float cooldown = Math.max(0.0F, flt(to, "cooldown", 0.5F));
            float maxDur = Math.max(0.0F, flt(to, "duration", 0.0F));
            boolean ov = bool(to, "override_vanilla", bool(to, "overrideVanilla", false));

            out.add(new TriggerDef(
                    id, event, tagFilter, maxDist, cond, anim, mask,
                    blendIn, blendOut, cooldown, maxDur, ov
            ));
        }
        return out;
    }

    private static TriggerEvent parseTriggerEvent(String raw) {
        String k = raw.trim().toLowerCase(Locale.ROOT).replace('-', '_');
        return switch (k) {
            case "hurt", "on_hurt", "damage" -> TriggerEvent.ON_HURT;
            case "land", "on_land", "landing" -> TriggerEvent.ON_LAND;
            case "jump", "on_jump" -> TriggerEvent.ON_JUMP;
            case "attack", "on_attack", "swing" -> TriggerEvent.ON_ATTACK;
            case "rain", "on_rain", "on_rain_start" -> TriggerEvent.ON_RAIN_START;
            case "low_health", "on_low_health" -> TriggerEvent.ON_LOW_HEALTH;
            case "nearby_emote", "on_nearby_emote" -> TriggerEvent.ON_NEARBY_EMOTE;
            default -> TriggerEvent.ON_CONDITION;
        };
    }

    private static List<EmoteDef> parseEmotes(JsonObject src, JsonObject root) {
        JsonElement el = pick(src, root, "emotes");
        if (el == null || !el.isJsonArray()) return List.of();
        List<EmoteDef> out = new ArrayList<>();
        int idx = 0;
        for (JsonElement item : el.getAsJsonArray()) {
            if (!item.isJsonObject()) continue;
            JsonObject eo = item.getAsJsonObject();
            String anim = str(eo, "animation", "").trim();
            if (anim.isEmpty()) continue;
            String id = str(eo, "id", anim.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_\\-]", "_"));
            if (id.isEmpty()) id = "emote_" + idx++;
            String name = str(eo, "name", anim);
            boolean loop = bool(eo, "loop", false);
            boolean syncPhase = bool(eo, "sync_phase", bool(eo, "syncPhase", false));
            boolean cancelOnMove = bool(eo, "cancel_on_move", bool(eo, "cancelOnMove", true));
            boolean ov = bool(eo, "override_vanilla", bool(eo, "overrideVanilla", true));
            float blendIn = Math.clamp(flt(eo, "blend_in", 0.14F), 0.0F, 1.5F);
            float blendOut = Math.clamp(flt(eo, "blend_out", 0.16F), 0.0F, 1.5F);
            BoneMask mask = BoneMask.parseJson(eo.has("bone_mask") ? eo.get("bone_mask") : eo.get("boneMask"));

            List<String> tags = new ArrayList<>();
            if (eo.has("tags") && eo.get("tags").isJsonArray()) {
                for (JsonElement t : eo.getAsJsonArray("tags")) {
                    if (t.isJsonPrimitive()) {
                        String tv = t.getAsString().trim().toLowerCase(Locale.ROOT);
                        if (tv.startsWith("#")) tv = tv.substring(1);
                        if (!tv.isEmpty()) tags.add(tv);
                    }
                }
            }

            InteractiveSpec interactive = null;
            if (eo.has("interactive") && eo.get("interactive").isJsonObject()) {
                JsonObject io = eo.getAsJsonObject("interactive");
                interactive = new InteractiveSpec(
                        str(io, "waiting_animation", anim),
                        str(io, "partner_animation", anim),
                        Math.clamp(flt(io, "pair_distance", 1.35F), 0.5F, 3.0F),
                        str(io, "prompt", name)
                );
            }

            out.add(new EmoteDef(
                    id, name, anim, loop, syncPhase, cancelOnMove, ov,
                    blendIn, blendOut, mask, List.copyOf(tags), interactive
            ));
        }
        return out;
    }

    private static MolangEvaluator.Expr[] parseExprVec3(JsonElement el, float def) {
        MolangEvaluator.Expr d = MolangEvaluator.constant(def);
        MolangEvaluator.Expr[] out = { d, d, d };
        if (el == null || !el.isJsonArray()) return out;
        JsonArray a = el.getAsJsonArray();
        for (int i = 0; i < Math.min(3, a.size()); i++) {
            out[i] = MolangEvaluator.compile(exprStr(a.get(i), String.valueOf(def)), def);
        }
        return out;
    }

    private static String exprStr(JsonElement el, String def) {
        if (el == null || el.isJsonNull()) return def;
        if (el.isJsonPrimitive()) return el.getAsString();
        return def;
    }

    private static String str(JsonObject obj, String key, String def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try { return obj.get(key).getAsString(); } catch (Throwable ignored) { return def; }
    }

    private static boolean bool(JsonObject obj, String key, boolean def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try { return obj.get(key).getAsBoolean(); } catch (Throwable ignored) { return def; }
    }

    private static float flt(JsonObject obj, String key, float def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try { return obj.get(key).getAsFloat(); } catch (Throwable ignored) { return def; }
    }

    private static int integer(JsonObject obj, String key, int def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try { return obj.get(key).getAsInt(); } catch (Throwable ignored) { return def; }
    }
}
