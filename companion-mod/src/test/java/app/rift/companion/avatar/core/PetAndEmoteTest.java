package app.rift.companion.avatar.core;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class PetAndEmoteTest {
    private static void step(AvatarAnimator animator, WardrobeAsset pet, PlayerSnapshot snapshot) {
        animator.step(snapshot, null, List.of(pet), null, AvatarScriptRuntime.NOOP, false);
    }

    private static BbAnimationPlayer.BoneTransform rootPose(AvatarAnimator animator, WardrobeAsset pet) {
        var pose = new BbAnimationPlayer.BoneTransform();
        animator.evaluateBone(pet, pet.model().roots().getFirst(), VanillaBone.ROOT, null, pose);
        return pose;
    }

    @Test
    void templateIsEditableAndIndependentOfBothTheOriginalAndExistingCopies(@TempDir Path temp) throws Exception {
        WardrobeStorage storage = new WardrobeStorage(temp);
        storage.initialize();
        WardrobeAsset original = storage.findById("builtin:zip");
        assertTrue(original.isPet());
        assertTrue(original.defaultVanillaMask().isEmpty());
        assertEquals(1, original.model().textures().getFirst().pairedEmissiveIndex());
        Path first = storage.createPetTemplate();
        Path manifest = first.resolve("avatar.json");
        String update = """
                {"slot":"pet","attach_bone":"Root","bone_expressions":[{"bone":"PetRoot","position":[0,12,0]}]}
                """;
        Files.writeString(manifest, update);
        Path second = storage.createPetTemplate();
        assertNotEquals(first, second);
        assertEquals(update, Files.readString(manifest));
        assertEquals(BuiltInPresets.resource("zip/zip.bbmodel"), Files.readString(second.resolve("zip.bbmodel")));

        var copy = storage.getCosmetics().stream().filter(a -> first.equals(a.assetDir())).findFirst().orElseThrow();
        storage.toggleCosmetic("builtin:cat_ears");
        storage.toggleCosmetic(original.id());
        storage.toggleCosmetic(copy.id());
        assertFalse(storage.isCosmeticEquipped(original.id()));
        assertTrue(storage.isCosmeticEquipped(copy.id()));
        assertTrue(storage.isCosmeticEquipped("builtin:cat_ears"));

        var animator = new AvatarAnimator();
        step(animator, copy, PlayerSnapshot.preview(0, "idle", false));
        assertEquals(12, rootPose(animator, copy).posY, 1e-4);
        Files.writeString(manifest, update.replace("12", "7"));
        storage.pollHotReload();
        var changed = storage.findById(copy.id());
        assertEquals(copy.lastModifiedMs(), changed.lastModifiedMs());
        step(animator, changed, PlayerSnapshot.preview(0.1, "idle", false));
        assertEquals(7, rootPose(animator, changed).posY, 1e-4);
    }

    @Test
    void singlePetRootWorksWithoutSidecarAndKeepsChildHeadAttached(@TempDir Path temp) throws Exception {
        WardrobeStorage storage = new WardrobeStorage(temp);
        storage.initialize();
        Files.writeString(storage.cosmeticsDir().resolve("pet.bbmodel"), """
                {
                  "elements":[{"uuid":"cube","from":[0,0,0],"to":[2,2,2],"faces":{"up":{"uv":[0,0,2,2]}}}],
                  "outliner":[{"name":"PetRoot","uuid":"p","children":[{"name":"Head","uuid":"h","children":["cube"]}]}],
                  "animations":[{"name":"idle","length":1,"loop":"loop","animators":{"p":{"name":"PetRoot",
                    "keyframes":[{"channel":"rotation","time":0,"data_points":[{"x":"q.is_emoting*30","y":"q.emote_time*10"}]}]}}}]
                }
                """);
        storage.reloadNow();
        var pet = storage.getCosmetics().stream().filter(a -> !a.builtIn()).findFirst().orElseThrow();
        assertTrue(pet.isPet());
        var animator = new AvatarAnimator();
        var idle = PlayerSnapshot.preview(0, "idle", false);
        step(animator, pet, idle);
        var calls = SkeletonEvaluator.evaluate(pet, idle, animator, null);
        assertEquals(1, calls.size());
        assertEquals(VanillaBone.ROOT, calls.getFirst().attachBone());
        assertEquals(0, rootPose(animator, pet).rotX, 1e-4);
        animator.playBuiltInEmote("builtin:wave", 0);
        step(animator, pet, PlayerSnapshot.preview(0.1, "idle", false));
        var pose = rootPose(animator, pet);
        assertEquals(30, pose.rotX, 1e-4);
        assertEquals(1, pose.rotY - 12 - 24 * animator.getVariableValue(pet.id(), "greet"), 1e-4);
        assertEquals(0, animator.getVariableValue(pet.id(), "dance"), 1e-4);
    }

    @Test
    void zipFlipsOnJumpAndFlattensOnLanding() {
        var pet = BuiltInPresets.loadAll().stream().filter(WardrobeAsset::isPet).findFirst().orElseThrow();
        var anim = new AvatarAnimator();
        step(anim, pet, PlayerSnapshot.preview(0, "idle", false));
        for (int i = 1; i <= 27; i++) step(anim, pet, PlayerSnapshot.preview(i * 0.02, "jump", false));
        assertTrue(rootPose(anim, pet).rotZ > 170);
        for (int i = 28; i <= 32; i++) step(anim, pet, PlayerSnapshot.preview(i * 0.02, "idle", false));
        assertTrue(rootPose(anim, pet).scaleY < 0.85);
        for (int i = 33; i <= 65; i++) step(anim, pet, PlayerSnapshot.preview(i * 0.02, "idle", false));
        assertEquals(1, rootPose(anim, pet).scaleY, 1e-4);
        assertTrue(Math.abs(rootPose(anim, pet).rotZ) < 3);
    }

    @Test
    void sidestepLoopsOnAllSixBonesAndZipMakesRoomUntilThePlayerMoves() {
        var dance = BuiltInEmotes.findById("builtin:sidestep");
        assertTrue(dance.def().loop());
        assertFalse(dance.def().syncPhase());
        assertFalse(dance.def().isInteractive());
        assertEquals(8, dance.clip().lengthSec());
        assertEquals(6, dance.clip().channelsByUuid().size());
        for (var channel : dance.clip().channelsByUuid().values()) {
            for (var track : List.of(channel.rotation(), channel.position())) {
                assertTrue(track.size() >= 16);
                var ctx = new MolangEvaluator.EvalContext(0, null);
                var start = track.getFirst();
                var end = track.getLast();
                assertEquals(0, start.timeSec());
                assertEquals(dance.clip().lengthSec(), end.timeSec());
                assertEquals(start.x().eval(ctx), end.x().eval(ctx));
                assertEquals(start.y().eval(ctx), end.y().eval(ctx));
                assertEquals(start.z().eval(ctx), end.z().eval(ctx));
            }
        }

        var pet = BuiltInPresets.loadAll().stream().filter(WardrobeAsset::isPet).findFirst().orElseThrow();
        var anim = new AvatarAnimator();
        step(anim, pet, PlayerSnapshot.preview(0, "idle", false));
        assertTrue(anim.playBuiltInEmote(dance.def().id(), 0));
        for (int i = 1; i <= 165; i++) {
            var snap = PlayerSnapshot.preview(i * 0.05, "idle", false);
            step(anim, pet, snap);
            for (var bone : List.of(VanillaBone.BODY, VanillaBone.HEAD, VanillaBone.RIGHT_ARM, VanillaBone.LEFT_ARM,
                    VanillaBone.RIGHT_LEG, VanillaBone.LEFT_LEG)) {
                var ov = anim.getVanillaOverrides().get(bone);
                assertTrue(ov.active());
                assertTrue(Float.isFinite(ov.rotXDeg() + ov.rotYDeg() + ov.rotZDeg() + ov.posX() + ov.posY() + ov.posZ()));
            }
        }
        assertTrue(anim.isEmoting());
        assertTrue(rootPose(anim, pet).posX > 9);
        assertTrue(anim.getVariableValue(pet.id(), "dance") > 0.99);
        for (int i = 166; i <= 190; i++) step(anim, pet, PlayerSnapshot.preview(i * 0.05, "walk", false));
        assertFalse(anim.isEmoting());
        assertTrue(anim.getVanillaOverrides().isEmpty());
        assertTrue(Math.abs(rootPose(anim, pet).posX) < 0.6);
    }
}
