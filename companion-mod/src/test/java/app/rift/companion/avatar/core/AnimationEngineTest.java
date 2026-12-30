package app.rift.companion.avatar.core;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AnimationEngineTest {

    @Test
    void molangSupportsExtendedQueriesVarsTempsAndStringTags() {
        PlayerSnapshot snap = PlayerSnapshot.builder()
                .lifeTimeSec(3.0)
                .deltaTimeSec(0.016F)
                .groundSpeed(4.5F)
                .forwardSpeed(4.2F)
                .strafeSpeed(-1.1F)
                .bodyYawDeg(90.0F)
                .yawVelocityDegPerSec(120.0F)
                .inRain(true)
                .eating(true)
                .health(6.0F)
                .maxHealth(20.0F)
                .nearbyEmote("dance, music", 3.5F)
                .build();

        Map<String, Float> vars = new HashMap<>();
        vars.put("ear_bounce", 12.5F);
        MolangEvaluator.EvalContext ctx = new MolangEvaluator.EvalContext(1.0, 0.5, 0.25, true, snap, vars);

        assertEquals(1.0F, MolangEvaluator.compile("q.is_in_rain && q.is_eating", 0).eval(ctx), 1e-4F);
        assertEquals(0.3F, MolangEvaluator.compile("q.health_ratio", 0).eval(ctx), 1e-4F);
        assertEquals(120.0F, MolangEvaluator.compile("q.yaw_velocity", 0).eval(ctx), 1e-4F);
        assertEquals(12.5F, MolangEvaluator.compile("v.ear_bounce", 0).eval(ctx), 1e-4F);
        assertEquals(1.0F, MolangEvaluator.compile("q.nearby_emote_has_tag('dance')", 0).eval(ctx), 1e-4F);
        assertEquals(0.0F, MolangEvaluator.compile("q.nearby_emote_has_tag('wave')", 0).eval(ctx), 1e-4F);
        assertEquals(1.0F, MolangEvaluator.compile("q.is_emoting", 0).eval(ctx), 1e-4F);
        assertEquals(0.25F, MolangEvaluator.compile("q.emote_time", 0).eval(ctx), 1e-4F);
        assertEquals(0.5F, MolangEvaluator.compile("q.state_time", 0).eval(ctx), 1e-4F);

        // Multi-statement temp assignment + return
        MolangEvaluator.Expr multi = MolangEvaluator.compile("t.a = q.ground_speed * 2; t.b = t.a + 1; return t.b * 3;", 0);
        assertEquals(30.0F, multi.eval(ctx), 1e-4F);

        // Shortest-arc angle lerp (350 -> 10 halfway is 0 / 360)
        float midAngle = MolangEvaluator.compile("math.lerprotate(350, 10, 0.5)", 0).eval(ctx);
        assertEquals(0.0F, ((midAngle % 360.0F) + 360.0F) % 360.0F, 1e-3F);

        // Smoothstep
        assertEquals(0.5F, MolangEvaluator.compile("math.smoothstep(0, 10, 5)", 0).eval(ctx), 1e-4F);
    }

    @Test
    void stateMachineCrossfadesSmoothlyAndEvaluatesSpringsAndBoneExpressions() {
        String bb = """
                {
                  "name": "Fox Rig",
                  "resolution": { "width": 16, "height": 16 },
                  "elements": [
                    { "name": "ear", "uuid": "e1", "type": "cube", "from": [0, 32, 0], "to": [2, 36, 2], "faces": { "up": { "uv": [0,0,4,4] } } }
                  ],
                  "outliner": [
                    {
                      "name": "Head", "uuid": "b_head", "origin": [0, 24, 0],
                      "children": [
                        { "name": "EarLeft", "uuid": "b_ear", "origin": [2, 32, 0], "children": ["e1"] }
                      ]
                    }
                  ],
                  "animations": [
                    {
                      "name": "idle", "loop": "loop", "length": 1.0,
                      "animators": {
                        "b_ear": { "name": "EarLeft", "keyframes": [
                          { "channel": "rotation", "time": 0.0, "data_points": [{ "x": 0, "y": 0, "z": 0 }] }
                        ]}
                      }
                    },
                    {
                      "name": "walk", "loop": "loop", "length": 1.0,
                      "animators": {
                        "b_ear": { "name": "EarLeft", "keyframes": [
                          { "channel": "rotation", "time": 0.0, "data_points": [{ "x": 40, "y": 0, "z": 0 }] }
                        ]}
                      }
                    }
                  ]
                }
                """;

        String manifestJson = """
                {
                  "name": "Fox Rig",
                  "variables": {
                    "ear_spring": { "expr": "q.yaw_velocity * 0.2", "spring": 120.0, "damping": 0.55, "min": -30, "max": 30 },
                    "speed_smooth": { "expr": "q.ground_speed", "smooth": 10.0 }
                  },
                  "bone_expressions": [
                    {
                      "bone": "EarLeft",
                      "mode": "additive",
                      "rotation": ["0", "0", "v.ear_spring"]
                    }
                  ]
                }
                """;

        BbModel model = BbModelParser.parse(bb, "Fox Rig");
        AvatarManifest manifest = AvatarManifest.parseJson(manifestJson);
        WardrobeAsset asset = new WardrobeAsset("test:fox", "Fox Rig", WardrobeAsset.Kind.AVATAR,
                "model", model, manifest, false, null, null, 1L);

        AvatarAnimator animator = new AvatarAnimator();
        BbModel.BbNode earNode = model.roots().get(0).children().get(0);
        BbAnimationPlayer.BoneTransform pose = new BbAnimationPlayer.BoneTransform();

        // Step 1: idle at t=0
        PlayerSnapshot idleSnap = PlayerSnapshot.builder().lifeTimeSec(0.0).deltaTimeSec(0.02F).build();
        animator.step(idleSnap, asset, List.of(), null, AvatarScriptRuntime.NOOP, false);
        assertEquals("idle", animator.getCurrentStateName("test:fox", "base"));
        animator.evaluateBone(asset, earNode, VanillaBone.HEAD, null, pose);
        assertEquals(0.0F, pose.rotX, 1e-3F);

        // Step 2: start walking + turning -> transitions to "walk", mid-crossfade (0.07s of 0.14s) should be ~halfway (~20deg), NOT an instant 40deg jump!
        PlayerSnapshot walk1 = PlayerSnapshot.builder().lifeTimeSec(0.02).deltaTimeSec(0.02F).groundSpeed(4.3F).limbSwingAmount(0.6F).yawVelocityDegPerSec(100.0F).build();
        animator.step(walk1, asset, List.of(), null, AvatarScriptRuntime.NOOP, false);
        assertEquals("walk", animator.getCurrentStateName("test:fox", "base"));

        for (int i = 2; i <= 4; i++) {
            PlayerSnapshot s = PlayerSnapshot.builder().lifeTimeSec(i * 0.02).deltaTimeSec(0.02F).groundSpeed(4.3F).limbSwingAmount(0.6F).yawVelocityDegPerSec(100.0F).build();
            animator.step(s, asset, List.of(), null, AvatarScriptRuntime.NOOP, false);
        }
        animator.evaluateBone(asset, earNode, VanillaBone.HEAD, null, pose);
        assertTrue(pose.rotX > 5.0F && pose.rotX < 35.0F, "Expected smooth mid-crossfade rotX, got " + pose.rotX);
        assertTrue(pose.rotZ > 0.5F, "Expected spring bone expression on rotZ, got " + pose.rotZ);

        // Step 3: after full blend (>0.2s) rotX settles at 40deg and smoothed speed approaches 4.3
        for (int i = 5; i <= 25; i++) {
            PlayerSnapshot s = PlayerSnapshot.builder().lifeTimeSec(i * 0.02).deltaTimeSec(0.02F).groundSpeed(4.3F).limbSwingAmount(0.6F).yawVelocityDegPerSec(100.0F).build();
            animator.step(s, asset, List.of(), null, AvatarScriptRuntime.NOOP, false);
        }
        animator.evaluateBone(asset, earNode, VanillaBone.HEAD, null, pose);
        assertEquals(40.0F, pose.rotX, 0.5F);
        assertTrue(animator.getVariableValue("test:fox", "speed_smooth") > 3.8F);
    }

    @Test
    void reactiveTriggersFireOnLandAndNearbyEmoteWithCooldown() {
        String bb = """
                {
                  "name": "Reactive",
                  "resolution": { "width": 16, "height": 16 },
                  "elements": [
                    { "name": "hat", "uuid": "h1", "type": "cube", "from": [-2, 32, -2], "to": [2, 34, 2], "faces": { "up": { "uv": [0,0,4,4] } } }
                  ],
                  "outliner": [
                    { "name": "Head", "uuid": "b_head", "origin": [0, 24, 0], "children": [
                      { "name": "HatBounce", "uuid": "b_hat", "origin": [0, 32, 0], "children": ["h1"] }
                    ]}
                  ],
                  "animations": [
                    {
                      "name": "land_squash", "loop": "once", "length": 0.4,
                      "animators": {
                        "b_hat": { "name": "HatBounce", "keyframes": [
                          { "channel": "position", "time": 0.0, "data_points": [{ "x": 0, "y": -2, "z": 0 }] },
                          { "channel": "position", "time": 0.4, "data_points": [{ "x": 0, "y": 0, "z": 0 }] }
                        ]}
                      }
                    },
                    {
                      "name": "react_dance", "loop": "once", "length": 0.6,
                      "animators": {
                        "b_hat": { "name": "HatBounce", "keyframes": [
                          { "channel": "rotation", "time": 0.0, "data_points": [{ "x": 0, "y": 0, "z": 25 }] },
                          { "channel": "rotation", "time": 0.6, "data_points": [{ "x": 0, "y": 0, "z": 25 }] }
                        ]}
                      }
                    }
                  ]
                }
                """;
        String manifestJson = """
                {
                  "triggers": [
                    { "id": "land", "event": "on_land", "animation": "land_squash", "blend_in": 0.02, "blend_out": 0.05, "cooldown": 0.5 },
                    { "id": "dance_react", "event": "on_nearby_emote", "tag": "dance", "max_distance": 6.0, "animation": "react_dance", "blend_in": 0.02, "blend_out": 0.05, "cooldown": 1.0 }
                  ]
                }
                """;

        BbModel model = BbModelParser.parse(bb, "Reactive");
        WardrobeAsset asset = new WardrobeAsset("test:react", "Reactive", WardrobeAsset.Kind.COSMETIC,
                "hat", model, AvatarManifest.parseJson(manifestJson), false, null, null, 1L);
        BbModel.BbNode hatNode = model.roots().get(0).children().get(0);

        AvatarAnimator animator = new AvatarAnimator();
        BbAnimationPlayer.BoneTransform pose = new BbAnimationPlayer.BoneTransform();

        // Airborne
        animator.step(PlayerSnapshot.builder().lifeTimeSec(0.0).deltaTimeSec(0.05F).onGround(false).build(),
                null, List.of(asset), null, AvatarScriptRuntime.NOOP, false);
        // Land!
        animator.step(PlayerSnapshot.builder().lifeTimeSec(0.05).deltaTimeSec(0.05F).onGround(true).build(),
                null, List.of(asset), null, AvatarScriptRuntime.NOOP, false);
        animator.evaluateBone(asset, hatNode, VanillaBone.HEAD, null, pose);
        assertTrue(pose.posY < -0.5F, "Expected on_land bounce, got posY=" + pose.posY);

        // Nearby player starts dancing within 4 blocks
        animator.step(PlayerSnapshot.builder().lifeTimeSec(0.60).deltaTimeSec(0.05F).onGround(true).nearbyEmote("dance", 4.0F).build(),
                null, List.of(asset), null, AvatarScriptRuntime.NOOP, false);
        animator.evaluateBone(asset, hatNode, VanillaBone.HEAD, null, pose);
        assertTrue(pose.rotZ > 15.0F, "Expected on_nearby_emote reaction, got rotZ=" + pose.rotZ);
    }

    @Test
    void builtInEmotesRespectBoneMasksCancelOnMoveAndSyncPhase() {
        assertEquals(7, BuiltInEmotes.all().size());

        AvatarAnimator animator = new AvatarAnimator();
        assertTrue(animator.playBuiltInEmote("builtin:wave", 0L));

        // Wave uses RIGHT_ARM_AND_HEAD mask and cancelOnMove=false -> keeps playing while walking!
        for (int i = 1; i <= 15; i++) {
            PlayerSnapshot walking = PlayerSnapshot.builder()
                    .lifeTimeSec(i * 0.05)
                    .deltaTimeSec(0.05F)
                    .groundSpeed(4.3F)
                    .limbSwingAmount(0.65F)
                    .build();
            animator.step(walking, null, List.of(), null, AvatarScriptRuntime.NOOP, false);
        }
        assertTrue(animator.isEmoting(), "Wave should continue while walking");
        VanillaPoseOverrides ov = animator.getVanillaOverrides();
        assertTrue(ov.get(VanillaBone.RIGHT_ARM).active());
        assertTrue(ov.get(VanillaBone.RIGHT_ARM).rotXDeg() > 100.0F, "RightArm should be raised in wave");
        assertFalse(ov.get(VanillaBone.RIGHT_LEG).active(), "Legs must stay untouched by upper-body wave");

        // Dance is full-body with cancelOnMove=true and syncPhase=true
        assertTrue(animator.playBuiltInEmote("builtin:dance", 1_000L));
        // Still standing -> keeps dancing
        for (int i = 16; i <= 25; i++) {
            animator.step(PlayerSnapshot.builder().lifeTimeSec(i * 0.05).deltaTimeSec(0.05F).build(),
                    null, List.of(), null, AvatarScriptRuntime.NOOP, false);
        }
        assertTrue(animator.isEmoting());
        assertTrue(animator.getVanillaOverrides().get(VanillaBone.LEFT_LEG).active());

        // Start running -> dance gracefully fades out and ends
        for (int i = 26; i <= 40; i++) {
            animator.step(PlayerSnapshot.builder().lifeTimeSec(i * 0.05).deltaTimeSec(0.05F).groundSpeed(5.0F).limbSwingAmount(0.8F).build(),
                    null, List.of(), null, AvatarScriptRuntime.NOOP, false);
        }
        assertFalse(animator.isEmoting(), "Full-body dance should fade out after moving");
    }

    @Test
    void wasmScriptHookAppliesWhenAllowedAndDegradesGracefullyWhenDisabled() {
        String bb = """
                {
                  "name": "Scripted",
                  "resolution": { "width": 16, "height": 16 },
                  "elements": [
                    { "name": "box", "uuid": "c1", "type": "cube", "from": [-1, 24, -1], "to": [1, 26, 1], "faces": { "up": { "uv": [0,0,2,2] } } }
                  ],
                  "outliner": [
                    { "name": "Head", "uuid": "b_head", "origin": [0, 24, 0], "children": [
                      { "name": "Halo", "uuid": "b_halo", "origin": [0, 34, 0], "children": ["c1"] }
                    ]}
                  ]
                }
                """;
        AvatarManifest manifest = AvatarManifest.parseJson("""
                {
                  "script": "halo_physics.wasm",
                  "bone_expressions": [
                    { "bone": "Halo", "rotation": ["0", "15", "0"] }
                  ]
                }
                """);
        BbModel model = BbModelParser.parse(bb, "Scripted");
        WardrobeAsset asset = new WardrobeAsset("test:wasm", "Scripted", WardrobeAsset.Kind.COSMETIC,
                "hat", model, manifest, false, null, null, 1L);
        BbModel.BbNode haloNode = model.roots().get(0).children().get(0);

        AvatarScriptRuntime mockWasm = new AvatarScriptRuntime() {
            @Override
            public boolean isAvailable() { return true; }

            @Override
            public void evaluateFrame(String scriptKey, PlayerSnapshot snap, Map<String, Float> vars, BoneTransformSink sink, int fuel) {
                sink.addRotation("Halo", 0.0F, 45.0F, 0.0F);
            }
        };

        AvatarAnimator animator = new AvatarAnimator();
        BbAnimationPlayer.BoneTransform pose = new BbAnimationPlayer.BoneTransform();
        PlayerSnapshot snap = PlayerSnapshot.builder().lifeTimeSec(1.0).build();

        // Allowed -> Molang (15) + WASM (45) = 60
        animator.step(snap, null, List.of(asset), null, mockWasm, true);
        animator.evaluateBone(asset, haloNode, VanillaBone.HEAD, null, pose);
        assertEquals(60.0F, pose.rotY, 1e-3F);

        // Blocked by TrustPolicy -> graceful degradation back to Molang (15)
        animator.step(snap, null, List.of(asset), null, mockWasm, false);
        animator.evaluateBone(asset, haloNode, VanillaBone.HEAD, null, pose);
        assertEquals(15.0F, pose.rotY, 1e-3F);
    }
}
