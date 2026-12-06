package app.rift.companion.avatar.core;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class BlockbenchCoreTest {

    @Test
    void molangMathAndQueriesEvaluateAccurately() {
        PlayerSnapshot snap = new PlayerSnapshot(
                2.5, 4.0F, 0.25F, 10.0F, 0.8F,
                15.0F, -10.0F,
                true, false, true, false, false, false, false, false, false, false,
                18.0F, 20.0F, 0.0F, 0.5F, false
        );
        MolangEvaluator.EvalContext ctx = new MolangEvaluator.EvalContext(1.5, snap);

        assertEquals(1.0F, MolangEvaluator.compile("math.sin(90)", 0).eval(ctx), 1e-4F);
        assertEquals(-1.0F, MolangEvaluator.compile("math.cos(180)", 0).eval(ctx), 1e-4F);
        assertEquals(14.0F, MolangEvaluator.compile("2 + 3 * 4", 0).eval(ctx), 1e-4F);
        assertEquals(20.0F, MolangEvaluator.compile("(2 + 3) * 4", 0).eval(ctx), 1e-4F);
        assertEquals(10.0F, MolangEvaluator.compile("query.is_sneaking ? 10 : 5", 0).eval(ctx), 1e-4F);
        assertEquals(5.0F, MolangEvaluator.compile("q.is_sprinting ? 10 : 5", 0).eval(ctx), 1e-4F);
        assertEquals(1.5F, MolangEvaluator.compile("q.anim_time", 0).eval(ctx), 1e-4F);
        assertEquals(2.5F, MolangEvaluator.compile("query.life_time", 0).eval(ctx), 1e-4F);
        assertEquals(4.0F, MolangEvaluator.compile("query.ground_speed", 0).eval(ctx), 1e-4F);
        assertEquals(5.0F, MolangEvaluator.compile("math.clamp(query.health, 0, 5)", 0).eval(ctx), 1e-4F);
        // Safe division by zero
        assertEquals(0.0F, MolangEvaluator.compile("10 / 0", 99).eval(ctx), 1e-4F);
        // Malformed expression falls back safely
        assertEquals(7.0F, MolangEvaluator.compile("", 7.0F).eval(ctx), 1e-4F);
    }

    @Test
    void vanillaBoneMatchingCoversFiguraNames() {
        assertEquals(VanillaBone.HEAD, VanillaBone.matchGroupName("Head"));
        assertEquals(VanillaBone.HEAD, VanillaBone.matchGroupName("head_ears"));
        assertEquals(VanillaBone.BODY, VanillaBone.matchGroupName("Torso"));
        assertEquals(VanillaBone.RIGHT_ARM, VanillaBone.matchGroupName("RightArm"));
        assertEquals(VanillaBone.RIGHT_ARM, VanillaBone.matchGroupName("right_arm"));
        assertEquals(VanillaBone.LEFT_ARM, VanillaBone.matchGroupName("LeftArm"));
        assertEquals(VanillaBone.RIGHT_LEG, VanillaBone.matchGroupName("RightLeg"));
        assertEquals(VanillaBone.LEFT_LEG, VanillaBone.matchGroupName("LeftLeg"));
        assertEquals(VanillaBone.CAPE, VanillaBone.matchGroupName("Cape"));
        assertEquals(VanillaBone.LEFT_ELYTRA, VanillaBone.matchGroupName("LeftElytra"));
        assertEquals(VanillaBone.ROOT, VanillaBone.matchGroupName("World"));
        assertNull(VanillaBone.matchGroupName("CustomTailBone"));
    }

    @Test
    void parsesCubesMeshesGroupsEmissivesAndAnimations() {
        String bb = """
                {
                  "name": "Test Rig",
                  "resolution": { "width": 32, "height": 32 },
                  "textures": [
                    { "id": "0", "name": "hero.png", "uv_width": 32, "uv_height": 32 },
                    { "id": "1", "name": "hero_e.png", "uv_width": 32, "uv_height": 32 },
                    { "id": "2", "name": "skin.png", "uv_width": 64, "uv_height": 64 }
                  ],
                  "elements": [
                    {
                      "name": "box", "uuid": "c1", "type": "cube",
                      "from": [-4, 24, -4], "to": [4, 32, 4],
                      "inflate": 0.5,
                      "faces": {
                        "north": { "uv": [0, 0, 8, 8], "rotation": 90, "texture": 0 },
                        "south": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 8, 8], "texture": 2 }
                      }
                    },
                    {
                      "name": "box_uv_arm", "uuid": "c2", "type": "cube",
                      "from": [-8, 12, -2], "to": [-4, 24, 2],
                      "box_uv": true, "uv_offset": [40, 16], "mirror_uv": true
                    },
                    {
                      "name": "gem", "uuid": "m1", "type": "mesh",
                      "origin": [0, 34, 0],
                      "vertices": {
                        "a": [0, 0, 0], "b": [2, 0, 0], "c": [2, 2, 0], "d": [0, 2, 0], "e": [1, 3, 0]
                      },
                      "faces": {
                        "tri": { "vertices": ["a", "b", "e"], "uv": { "a":[0,0], "b":[8,0], "e":[4,8] }, "texture": 0 },
                        "bowtie": { "vertices": ["a", "b", "d", "c"], "uv": { "a":[0,0], "b":[8,0], "c":[8,8], "d":[0,8] }, "texture": 0 },
                        "pent": { "vertices": ["a", "b", "c", "e", "d"], "uv": {}, "texture": 0 }
                      }
                    }
                  ],
                  "outliner": [
                    {
                      "name": "Head", "uuid": "b_head", "origin": [0, 24, 0],
                      "children": [
                        "c1",
                        { "name": "GemBone", "uuid": "b_gem", "origin": [0, 34, 0], "rotation": [0, 0, 90], "children": ["m1"] }
                      ]
                    },
                    {
                      "name": "RightArm", "uuid": "b_rarm", "origin": [-5, 22, 0],
                      "children": ["c2"]
                    }
                  ],
                  "animations": [
                    {
                      "name": "walk", "loop": "loop", "length": 1.0,
                      "animators": {
                        "b_gem": {
                          "name": "GemBone", "type": "bone",
                          "keyframes": [
                            { "channel": "position", "time": 0.0, "interpolation": "linear", "data_points": [{ "x": 0, "y": 0, "z": 0 }] },
                            { "channel": "position", "time": 1.0, "interpolation": "linear", "data_points": [{ "x": 0, "y": 4, "z": 0 }] }
                          ]
                        }
                      }
                    }
                  ]
                }
                """;

        BbModel model = BbModelParser.parse(bb, "fallback");
        assertEquals("Test Rig", model.name());
        assertEquals(2, model.stats().cubeCount());
        assertEquals(1, model.stats().meshCount());
        assertEquals(1, model.stats().animationCount());
        assertTrue(model.hasVanillaBoneBindings());

        // Check emissive pairing & player skin detection
        assertEquals(1, model.textures().get(0).pairedEmissiveIndex());
        assertTrue(model.textures().get(1).emissiveOnly());
        assertTrue(model.textures().get(2).playerSkin());

        // Check mesh compilation: tri(1) + bowtie quad(1) + pentagon fan(3) = 5 quads!
        BbModel.BbNode head = model.roots().get(0);
        assertEquals(VanillaBone.HEAD, head.vanillaBone());
        BbModel.BbNode gemBone = head.children().get(0);
        assertEquals(5, gemBone.quads().size());

        // Check skeleton evaluation at walk t=0.5s -> GemBone translated +2 in Y!
        WardrobeAsset asset = new WardrobeAsset("test:rig", "Test Rig", WardrobeAsset.Kind.AVATAR,
                "model", model, AvatarManifest.EMPTY, false, null, null, 0L);

        // Auto-inferred VanillaPartMask hides HEAD + RIGHT_ARM (matching the bones in this model!)
        assertTrue(asset.defaultVanillaMask().hideHead());
        assertTrue(asset.defaultVanillaMask().hideRightArm());
        assertFalse(asset.defaultVanillaMask().hideLeftLeg());

        PlayerSnapshot walkSnap = PlayerSnapshot.preview(0.5, "walk", false);
        List<SkeletonEvaluator.EvaluatedDrawCall> calls = SkeletonEvaluator.evaluate(asset, walkSnap, null, 0.0);
        assertEquals(3, calls.size()); // Head, GemBone (still attached to HEAD), RightArm

        // GemBone pivot (0, 34, 0) rotated 90deg Z & moved +2 Y, relative to Head pivot (0, 24, 0):
        // Point (2, 34, 0) -> local (+2, 0, 0) -> rot +90Z -> (0, +2, 0) -> +pivot (0, 36, 0) -> +2Y (0, 38, 0) -> -HeadPivot(0,24,0) = (0, 14, 0)!
        SkeletonEvaluator.EvaluatedDrawCall gemCall = calls.get(1);
        assertEquals(VanillaBone.HEAD, gemCall.attachBone());
        float[] pt = new float[3];
        gemCall.localMatrixBb().transformPoint(2.0F, 34.0F, 0.0F, pt, 0);
        assertEquals(0.0F, pt[0], 1e-3F);
        assertEquals(14.0F, pt[1], 1e-3F);
        assertEquals(0.0F, pt[2], 1e-3F);

        // First-person filter isolates ONLY RightArm draw calls!
        List<SkeletonEvaluator.EvaluatedDrawCall> fpCalls = new ArrayList<>();
        SkeletonEvaluator.evaluate(asset, walkSnap, null, 0.0, VanillaBone.RIGHT_ARM, fpCalls);
        assertEquals(1, fpCalls.size());
        assertEquals(VanillaBone.RIGHT_ARM, fpCalls.get(0).attachBone());
    }

    @Test
    void allBuiltInPresetsCompileWithValidPngsAndGeometry() {
        List<WardrobeAsset> presets = BuiltInPresets.loadAll();
        assertEquals(6, presets.size());

        PlayerSnapshot snap = PlayerSnapshot.preview(1.25, "idle", false);
        for (WardrobeAsset asset : presets) {
            assertNotNull(asset.model(), "Model missing for " + asset.id());
            assertTrue(asset.model().stats().quadCount() > 0, "No quads in " + asset.id());
            for (BbModel.BbTexture tex : asset.model().textures()) {
                if (!tex.playerSkin()) {
                    assertTrue(tex.hasEmbeddedPng(), "Expected embedded PNG for " + asset.id() + "/" + tex.name());
                    byte[] b = tex.pngBytes();
                    assertEquals((byte) 0x89, b[0]);
                    assertEquals('P', b[1]);
                    assertEquals('N', b[2]);
                    assertEquals('G', b[3]);
                }
            }
            List<SkeletonEvaluator.EvaluatedDrawCall> calls = SkeletonEvaluator.evaluate(asset, snap, null, 0.0);
            assertFalse(calls.isEmpty(), "Expected draw calls for " + asset.id());
        }
    }

    @Test
    void wardrobeStorageScansPersistsAndHotReloads(@TempDir Path tempDir) throws Exception {
        WardrobeStorage storage = new WardrobeStorage(tempDir);
        storage.initialize();

        assertTrue(Files.isDirectory(storage.modelsDir()));
        assertTrue(Files.isDirectory(storage.cosmeticsDir()));
        assertEquals(2, storage.getModels().size());
        assertEquals(4, storage.getCosmetics().size());

        // Drop a custom cosmetic .bbmodel + sidecar meta into cosmetics/
        String customHat = """
                {
                  "name": "Top Hat",
                  "resolution": { "width": 16, "height": 16 },
                  "elements": [
                    { "name": "brim", "uuid": "h1", "type": "cube", "from": [-5, 32, -5], "to": [5, 33, 5], "faces": { "up": { "uv": [0,0,16,16] } } }
                  ],
                  "outliner": [
                    { "name": "Head", "uuid": "g_h", "origin": [0, 24, 0], "children": ["h1"] }
                  ]
                }
                """;
        Path hatFile = storage.cosmeticsDir().resolve("top_hat.bbmodel");
        Files.writeString(hatFile, customHat, StandardCharsets.UTF_8);

        storage.reloadNow();
        assertEquals(5, storage.getCosmetics().size());
        WardrobeAsset loadedHat = storage.getCosmetics().stream()
                .filter(a -> "Top Hat".equals(a.displayName()))
                .findFirst()
                .orElseThrow();
        assertFalse(loadedHat.builtIn());
        assertEquals("hat", loadedHat.slot());

        // Equip avatar + 2 cosmetics + custom mask override & verify persistence across restart
        storage.setActiveAvatar("builtin:cyber_rig");
        storage.toggleCosmetic(loadedHat.id());
        storage.toggleCosmetic("builtin:cat_ears");
        storage.toggleVanillaPartHidden(VanillaPartMask.Part.ARMOR);

        WardrobeStorage reloaded = new WardrobeStorage(tempDir);
        reloaded.initialize();
        assertEquals("builtin:cyber_rig", reloaded.getActiveAvatarId());
        assertTrue(reloaded.isCosmeticEquipped(loadedHat.id()));
        assertTrue(reloaded.isCosmeticEquipped("builtin:cat_ears"));
        assertTrue(reloaded.getEffectiveVanillaMask().hideArmor());

        // Modify hat file & verify hot-reload bumps generation
        long genBefore = reloaded.generation();
        Files.writeString(hatFile, customHat.replace("Top Hat", "Fancy Top Hat"), StandardCharsets.UTF_8);
        Files.setLastModifiedTime(hatFile, FileTime.fromMillis(System.currentTimeMillis() + 5000L));
        Thread.sleep(700L);
        reloaded.pollHotReload();
        assertTrue(reloaded.generation() > genBefore);
        assertEquals("Fancy Top Hat", reloaded.findById(loadedHat.id()).displayName());
    }
}
