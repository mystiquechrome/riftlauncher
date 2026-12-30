package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java library of built-in starter emotes that work out of the box on both plain
 * Vanilla skins and custom Blockbench avatars/cosmetics (no external files required).
 * <p>
 * Rotations use Blockbench Y-up degrees (converted cleanly to Minecraft bone axes by
 * {@code PlayerModelMixin}):
 * - {@code +rotX}: swings arm/leg forward toward -Z (+180 = straight up overhead)
 * - {@code -rotZ} on {@code RightArm} / {@code +rotZ} on {@code LeftArm}: abducts arm outward away from torso
 * - {@code +rotY}: turns head/body to the right
 */
public final class BuiltInEmotes {
    public record BuiltInEmote(
            AnimationGraph.EmoteDef def,
            BbModel.BbAnimation clip,
            String translationKey
    ) {}

    private static final List<BuiltInEmote> ALL = List.of(
            buildWave(),
            buildDance(),
            buildCheer(),
            buildPoint(),
            buildBow(),
            buildHighFive(),
            buildSidestep()
    );

    private static final Map<String, BuiltInEmote> BY_ID;
    private static final Map<String, BbModel.BbAnimation> CLIPS_BY_NAME;

    static {
        Map<String, BuiltInEmote> map = new LinkedHashMap<>();
        Map<String, BbModel.BbAnimation> clips = new LinkedHashMap<>();
        for (BuiltInEmote e : ALL) {
            map.put(e.def().id().toLowerCase(Locale.ROOT), e);
            clips.put(e.clip().name().toLowerCase(Locale.ROOT), e.clip());
        }
        BbModel.BbAnimation highFivePair = buildHighFivePairClip();
        clips.put(highFivePair.name().toLowerCase(Locale.ROOT), highFivePair);
        BY_ID = Map.copyOf(map);
        CLIPS_BY_NAME = Map.copyOf(clips);
    }

    private BuiltInEmotes() {}

    public static List<BuiltInEmote> all() {
        return ALL;
    }

    public static BuiltInEmote findById(String id) {
        if (id == null || id.isBlank()) return null;
        return BY_ID.get(id.trim().toLowerCase(Locale.ROOT));
    }

    public static BbModel.BbAnimation findClipByName(String clipName) {
        if (clipName == null || clipName.isBlank()) return null;
        return CLIPS_BY_NAME.get(clipName.trim().toLowerCase(Locale.ROOT));
    }

    // ==================== 1. WAVE (Upper-body friendly — works while walking!) ====================

    private static BuiltInEmote buildWave() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "145", "0", "-22 + math.sin(q.anim_time * 720) * 18", BbModel.InterpMode.LINEAR),
                kf(1.60F, "145", "0", "-22 + math.sin(q.anim_time * 720) * 18", BbModel.InterpMode.LINEAR)
        )));
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "0", "0", "math.sin(q.anim_time * 360) * 7", BbModel.InterpMode.LINEAR),
                kf(1.60F, "0", "0", "math.sin(q.anim_time * 360) * 7", BbModel.InterpMode.LINEAR)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_wave", BbModel.LoopMode.ONCE, 1.60F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:wave",
                "Wave",
                clip.name(),
                false,
                false,
                false, // Can wave while moving!
                true,
                0.15F,
                0.20F,
                BoneMask.RIGHT_ARM_AND_HEAD,
                List.of("wave", "greet"),
                null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.wave");
    }

    // ==================== 2. DANCE (Full-body, beat-synced loop) ====================

    private static BuiltInEmote buildDance() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "math.sin(q.anim_time * 720) * 8", "math.sin(q.anim_time * 360) * 12", "math.cos(q.anim_time * 360) * 10", BbModel.InterpMode.LINEAR),
                kf(2.00F, "math.sin(q.anim_time * 720) * 8", "math.sin(q.anim_time * 360) * 12", "math.cos(q.anim_time * 360) * 10", BbModel.InterpMode.LINEAR)
        )));
        channels.put("body", posRotChannel("Body",
                List.of(
                        kf(0.00F, "0", "math.sin(q.anim_time * 360) * 10", "math.sin(q.anim_time * 360) * 7", BbModel.InterpMode.LINEAR),
                        kf(2.00F, "0", "math.sin(q.anim_time * 360) * 10", "math.sin(q.anim_time * 360) * 7", BbModel.InterpMode.LINEAR)
                ),
                List.of(
                        kf(0.00F, "0", "-math.abs(math.sin(q.anim_time * 360)) * 1.4", "0", BbModel.InterpMode.LINEAR),
                        kf(2.00F, "0", "-math.abs(math.sin(q.anim_time * 360)) * 1.4", "0", BbModel.InterpMode.LINEAR)
                )
        ));
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "115 + math.sin(q.anim_time * 360) * 35", "15", "-35 - math.cos(q.anim_time * 360) * 20", BbModel.InterpMode.LINEAR),
                kf(2.00F, "115 + math.sin(q.anim_time * 360) * 35", "15", "-35 - math.cos(q.anim_time * 360) * 20", BbModel.InterpMode.LINEAR)
        )));
        channels.put("leftarm", rotChannel("LeftArm", List.of(
                kf(0.00F, "115 - math.sin(q.anim_time * 360) * 35", "-15", "35 + math.cos(q.anim_time * 360) * 20", BbModel.InterpMode.LINEAR),
                kf(2.00F, "115 - math.sin(q.anim_time * 360) * 35", "-15", "35 + math.cos(q.anim_time * 360) * 20", BbModel.InterpMode.LINEAR)
        )));
        channels.put("rightleg", rotChannel("RightLeg", List.of(
                kf(0.00F, "math.sin(q.anim_time * 360) * 22", "0", "-math.max(0, math.sin(q.anim_time * 360)) * 10", BbModel.InterpMode.LINEAR),
                kf(2.00F, "math.sin(q.anim_time * 360) * 22", "0", "-math.max(0, math.sin(q.anim_time * 360)) * 10", BbModel.InterpMode.LINEAR)
        )));
        channels.put("leftleg", rotChannel("LeftLeg", List.of(
                kf(0.00F, "-math.sin(q.anim_time * 360) * 22", "0", "math.max(0, -math.sin(q.anim_time * 360)) * 10", BbModel.InterpMode.LINEAR),
                kf(2.00F, "-math.sin(q.anim_time * 360) * 22", "0", "math.max(0, -math.sin(q.anim_time * 360)) * 10", BbModel.InterpMode.LINEAR)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_dance", BbModel.LoopMode.LOOP, 2.00F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:dance",
                "Dance",
                clip.name(),
                true,
                true,  // Group rhythm sync!
                true,
                true,
                0.18F,
                0.22F,
                BoneMask.ALL,
                List.of("dance", "music"),
                null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.dance");
    }

    // ==================== 3. CHEER (Arms up celebration, works while moving) ====================

    private static BuiltInEmote buildCheer() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "162 + math.sin(q.anim_time * 720) * 14", "0", "-18 - math.sin(q.anim_time * 720) * 8", BbModel.InterpMode.LINEAR),
                kf(1.80F, "162 + math.sin(q.anim_time * 720) * 14", "0", "-18 - math.sin(q.anim_time * 720) * 8", BbModel.InterpMode.LINEAR)
        )));
        channels.put("leftarm", rotChannel("LeftArm", List.of(
                kf(0.00F, "162 - math.sin(q.anim_time * 720) * 14", "0", "18 + math.sin(q.anim_time * 720) * 8", BbModel.InterpMode.LINEAR),
                kf(1.80F, "162 - math.sin(q.anim_time * 720) * 14", "0", "18 + math.sin(q.anim_time * 720) * 8", BbModel.InterpMode.LINEAR)
        )));
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "14 + math.sin(q.anim_time * 720) * 6", "0", "0", BbModel.InterpMode.LINEAR),
                kf(1.80F, "14 + math.sin(q.anim_time * 720) * 6", "0", "0", BbModel.InterpMode.LINEAR)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_cheer", BbModel.LoopMode.ONCE, 1.80F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:cheer",
                "Cheer",
                clip.name(),
                false,
                false,
                false,
                true,
                0.12F,
                0.20F,
                BoneMask.UPPER_BODY,
                List.of("cheer", "happy"),
                null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.cheer");
    }

    // ==================== 4. POINT (Aiming right arm forward, upper-body) ====================

    private static BuiltInEmote buildPoint() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "92 + q.head_x_rotation * -0.65", "q.head_y_rotation * 0.45", "-6", BbModel.InterpMode.LINEAR),
                kf(2.20F, "92 + q.head_x_rotation * -0.65", "q.head_y_rotation * 0.45", "-6", BbModel.InterpMode.LINEAR)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_point", BbModel.LoopMode.ONCE, 2.20F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:point",
                "Point",
                clip.name(),
                false,
                false,
                false,
                true,
                0.10F,
                0.18F,
                BoneMask.RIGHT_ARM_AND_HEAD,
                List.of("point"),
                null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.point");
    }

    // ==================== 5. BOW (Courteous full-body bow) ====================

    private static BuiltInEmote buildBow() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("body", rotChannel("Body", List.of(
                kf(0.00F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "-38", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(1.15F, "-38", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(1.65F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "-28", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(1.15F, "-28", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(1.65F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "42", "28", "22", BbModel.InterpMode.CATMULLROM),
                kf(1.15F, "42", "28", "22", BbModel.InterpMode.CATMULLROM),
                kf(1.65F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        channels.put("leftarm", rotChannel("LeftArm", List.of(
                kf(0.00F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "-28", "-18", "18", BbModel.InterpMode.CATMULLROM),
                kf(1.15F, "-28", "-18", "18", BbModel.InterpMode.CATMULLROM),
                kf(1.65F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_bow", BbModel.LoopMode.ONCE, 1.65F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:bow",
                "Bow",
                clip.name(),
                false,
                false,
                true,
                true,
                0.14F,
                0.18F,
                BoneMask.ALL,
                List.of("bow", "greet"),
                null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.bow");
    }

    // ==================== 6. HIGH FIVE (Interactive TF2-style waiting stance) ====================

    private static BuiltInEmote buildHighFive() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "148 + math.sin(q.anim_time * 240) * 6", "12", "-14", BbModel.InterpMode.LINEAR),
                kf(1.50F, "148 + math.sin(q.anim_time * 240) * 6", "12", "-14", BbModel.InterpMode.LINEAR)
        )));
        channels.put("leftarm", rotChannel("LeftArm", List.of(
                kf(0.00F, "-14", "0", "14", BbModel.InterpMode.LINEAR),
                kf(1.50F, "-14", "0", "14", BbModel.InterpMode.LINEAR)
        )));
        channels.put("body", rotChannel("Body", List.of(
                kf(0.00F, "0", "-14", "0", BbModel.InterpMode.LINEAR),
                kf(1.50F, "0", "-14", "0", BbModel.InterpMode.LINEAR)
        )));
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "4", "10", "math.sin(q.anim_time * 240) * 4", BbModel.InterpMode.LINEAR),
                kf(1.50F, "4", "10", "math.sin(q.anim_time * 240) * 4", BbModel.InterpMode.LINEAR)
        )));

        BbModel.BbAnimation clip = makeAnim("builtin_high_five", BbModel.LoopMode.LOOP, 1.50F, true, channels);
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:high_five",
                "High Five",
                clip.name(),
                true,
                false,
                true,
                true,
                0.14F,
                0.18F,
                BoneMask.ALL,
                List.of("high_five", "interactive"),
                new AnimationGraph.InteractiveSpec("builtin_high_five", "builtin_high_five_pair", 1.25F, "High Five")
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.high_five");
    }

    /** Synchronized paired climax clip for High Five: wind-up -> clap at t=0.45s -> cheerful bounce -> release. */
    private static BbModel.BbAnimation buildHighFivePairClip() {
        Map<String, BbModel.BoneChannel> channels = new LinkedHashMap<>();
        channels.put("rightarm", rotChannel("RightArm", List.of(
                kf(0.00F, "148", "12", "-14", BbModel.InterpMode.CATMULLROM),
                kf(0.24F, "168", "-10", "-24", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "108", "22", "8", BbModel.InterpMode.CATMULLROM),
                kf(0.68F, "124", "16", "-6", BbModel.InterpMode.CATMULLROM),
                kf(1.10F, "142", "8", "-16", BbModel.InterpMode.CATMULLROM),
                kf(1.45F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        channels.put("leftarm", rotChannel("LeftArm", List.of(
                kf(0.00F, "-14", "0", "14", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "-28", "0", "24", BbModel.InterpMode.CATMULLROM),
                kf(0.95F, "18", "0", "16", BbModel.InterpMode.CATMULLROM),
                kf(1.45F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        channels.put("body", posRotChannel("Body",
                List.of(
                        kf(0.00F, "0", "-14", "0", BbModel.InterpMode.CATMULLROM),
                        kf(0.24F, "-6", "-20", "0", BbModel.InterpMode.CATMULLROM),
                        kf(0.45F, "10", "12", "0", BbModel.InterpMode.CATMULLROM),
                        kf(0.95F, "2", "4", "0", BbModel.InterpMode.CATMULLROM),
                        kf(1.45F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
                ),
                List.of(
                        kf(0.00F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                        kf(0.45F, "0", "-1.8", "0", BbModel.InterpMode.CATMULLROM),
                        kf(0.75F, "0", "0", "0", BbModel.InterpMode.CATMULLROM),
                        kf(1.45F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
                )
        ));
        channels.put("head", rotChannel("Head", List.of(
                kf(0.00F, "4", "8", "0", BbModel.InterpMode.CATMULLROM),
                kf(0.45F, "12", "-6", "6", BbModel.InterpMode.CATMULLROM),
                kf(0.95F, "6", "0", "-4", BbModel.InterpMode.CATMULLROM),
                kf(1.45F, "0", "0", "0", BbModel.InterpMode.CATMULLROM)
        )));
        return makeAnim("builtin_high_five_pair", BbModel.LoopMode.ONCE, 1.45F, true, channels);
    }

    private static BuiltInEmote buildSidestep() {
        BbModel project = BbModelParser.parse(BuiltInPresets.resource("sidestep.bbmodel"), "Sidestep");
        BbModel.BbAnimation clip = project.findAnimation("emote.sidestep");
        AnimationGraph.EmoteDef def = new AnimationGraph.EmoteDef(
                "builtin:sidestep", "Sidestep", clip.name(), true, false, true, true,
                0.22F, 0.25F, BoneMask.ALL, List.of("dance", "solo"), null
        );
        return new BuiltInEmote(def, clip, "riftcompanion.emote.sidestep");
    }

    // ==================== HELPERS ====================

    private static BbModel.Keyframe kf(float time, String rx, String ry, String rz, BbModel.InterpMode mode) {
        return new BbModel.Keyframe(
                time,
                MolangEvaluator.compile(rx, 0.0F),
                MolangEvaluator.compile(ry, 0.0F),
                MolangEvaluator.compile(rz, 0.0F),
                mode,
                0, 0, 0, 0, 0, 0,
                0, 0, 0, 0, 0, 0
        );
    }

    private static BbModel.BoneChannel rotChannel(String boneName, List<BbModel.Keyframe> rot) {
        return new BbModel.BoneChannel(boneName.toLowerCase(Locale.ROOT), boneName, List.copyOf(rot), List.of(), List.of());
    }

    private static BbModel.BoneChannel posRotChannel(String boneName, List<BbModel.Keyframe> rot, List<BbModel.Keyframe> pos) {
        return new BbModel.BoneChannel(boneName.toLowerCase(Locale.ROOT), boneName, List.copyOf(rot), List.copyOf(pos), List.of());
    }

    private static BbModel.BbAnimation makeAnim(
            String name,
            BbModel.LoopMode loop,
            float length,
            boolean overrideVanilla,
            Map<String, BbModel.BoneChannel> byLowerName
    ) {
        Map<String, BbModel.BoneChannel> byUuid = new LinkedHashMap<>();
        List<BbModel.BoneChannel> list = new ArrayList<>(byLowerName.values());
        for (BbModel.BoneChannel ch : list) {
            byUuid.put(ch.boneUuid(), ch);
        }
        return new BbModel.BbAnimation(name, loop, length, overrideVanilla, Map.copyOf(byUuid), Map.copyOf(byLowerName));
    }
}
