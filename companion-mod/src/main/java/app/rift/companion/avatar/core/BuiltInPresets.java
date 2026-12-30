package app.rift.companion.avatar.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * Built-in starter Blockbench (.bbmodel) models & cosmetics packaged inside Rift Companion
 * so players can immediately test model replacement, stacked cosmetics, meshes, emissives,
 * live player-skin mapping, hierarchical bone chains, and Molang animations.
 * <p>
 * Uses a pure-Java PNG encoder (zero {@code java.awt.*} usage to avoid macOS AppKit interference).
 */
public final class BuiltInPresets {
    private BuiltInPresets() {}

    static final AvatarManifest PET_MANIFEST = AvatarManifest.parseJson(resource("zip/avatar.json"));

    static String resource(String relativePath) {
        String path = "/assets/riftcompanion/wardrobe/" + relativePath;
        try (var stream = BuiltInPresets.class.getResourceAsStream(path)) {
            if (stream == null) throw new IllegalStateException("Missing wardrobe resource " + path);
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(path, e);
        }
    }

    private static WardrobeAsset buildZipPet() {
        BbModel zip = BbModelParser.parse(resource("zip/zip.bbmodel"), "Zip");
        return new WardrobeAsset("builtin:zip", zip.name(), WardrobeAsset.Kind.COSMETIC,
                "pet", zip, PET_MANIFEST, true, null, null, 0L);
    }

    public static List<WardrobeAsset> loadAll() {
        return List.of(
                buildChibiAvatar(),
                buildCyberAvatar(),
                buildCatEarsCosmetic(),
                buildHaloCosmetic(),
                buildWingsCosmetic(),
                buildFoxTailCosmetic(),
                buildZipPet()
        );
    }

    // ==================== 1. MINI CHIBI (Full Model using Player's OWN live skin!) ====================

    private static WardrobeAsset buildChibiAvatar() {
        // Uses "skin.png" virtual texture -> renders the player's own live Minecraft skin onto cute Chibi proportions!
        String riggedChibi = """
                {
                  "name": "Mini Chibi",
                  "resolution": { "width": 64, "height": 64 },
                  "textures": [
                    { "id": "0", "name": "skin.png", "uv_width": 64, "uv_height": 64 }
                  ],
                  "elements": [
                    {
                      "name": "head_cube", "uuid": "ch_head", "type": "cube",
                      "from": [-5.2, 24.0, -5.2], "to": [5.2, 34.4, 5.2],
                      "origin": [0, 24, 0],
                      "faces": {
                        "north": { "uv": [8, 8, 16, 16], "texture": 0 },
                        "east":  { "uv": [0, 8, 8, 16], "texture": 0 },
                        "south": { "uv": [24, 8, 32, 16], "texture": 0 },
                        "west":  { "uv": [16, 8, 24, 16], "texture": 0 },
                        "up":    { "uv": [16, 8, 8, 0], "texture": 0 },
                        "down":  { "uv": [24, 0, 16, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "hat_cube", "uuid": "ch_hat", "type": "cube",
                      "from": [-5.2, 24.0, -5.2], "to": [5.2, 34.4, 5.2],
                      "inflate": 0.55, "origin": [0, 24, 0],
                      "faces": {
                        "north": { "uv": [40, 8, 48, 16], "texture": 0 },
                        "east":  { "uv": [32, 8, 40, 16], "texture": 0 },
                        "south": { "uv": [56, 8, 64, 16], "texture": 0 },
                        "west":  { "uv": [48, 8, 56, 16], "texture": 0 },
                        "up":    { "uv": [48, 8, 40, 0], "texture": 0 },
                        "down":  { "uv": [56, 0, 48, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "body_cube", "uuid": "ch_body", "type": "cube",
                      "from": [-4.0, 12.0, -2.0], "to": [4.0, 24.0, 2.0],
                      "origin": [0, 24, 0],
                      "faces": {
                        "north": { "uv": [20, 20, 28, 32], "texture": 0 },
                        "east":  { "uv": [16, 20, 20, 32], "texture": 0 },
                        "south": { "uv": [32, 20, 40, 32], "texture": 0 },
                        "west":  { "uv": [28, 20, 32, 32], "texture": 0 },
                        "up":    { "uv": [28, 20, 20, 16], "texture": 0 },
                        "down":  { "uv": [36, 16, 28, 20], "texture": 0 }
                      }
                    },
                    {
                      "name": "rarm_cube", "uuid": "ch_rarm", "type": "cube",
                      "from": [-7.5, 13.0, -1.8], "to": [-4.0, 24.0, 1.8],
                      "origin": [-5, 22, 0],
                      "faces": {
                        "north": { "uv": [44, 20, 48, 32], "texture": 0 },
                        "east":  { "uv": [40, 20, 44, 32], "texture": 0 },
                        "south": { "uv": [52, 20, 56, 32], "texture": 0 },
                        "west":  { "uv": [48, 20, 52, 32], "texture": 0 },
                        "up":    { "uv": [48, 20, 44, 16], "texture": 0 },
                        "down":  { "uv": [52, 16, 48, 20], "texture": 0 }
                      }
                    },
                    {
                      "name": "larm_cube", "uuid": "ch_larm", "type": "cube",
                      "from": [4.0, 13.0, -1.8], "to": [7.5, 24.0, 1.8],
                      "origin": [5, 22, 0],
                      "faces": {
                        "north": { "uv": [36, 52, 40, 64], "texture": 0 },
                        "east":  { "uv": [32, 52, 36, 64], "texture": 0 },
                        "south": { "uv": [44, 52, 48, 64], "texture": 0 },
                        "west":  { "uv": [40, 52, 44, 64], "texture": 0 },
                        "up":    { "uv": [40, 52, 36, 48], "texture": 0 },
                        "down":  { "uv": [44, 48, 40, 52], "texture": 0 }
                      }
                    },
                    {
                      "name": "rleg_cube", "uuid": "ch_rleg", "type": "cube",
                      "from": [-3.9, 1.5, -2.0], "to": [0.0, 12.0, 2.0],
                      "origin": [-1.9, 12, 0],
                      "faces": {
                        "north": { "uv": [4, 20, 8, 32], "texture": 0 },
                        "east":  { "uv": [0, 20, 4, 32], "texture": 0 },
                        "south": { "uv": [12, 20, 16, 32], "texture": 0 },
                        "west":  { "uv": [8, 20, 12, 32], "texture": 0 },
                        "up":    { "uv": [8, 20, 4, 16], "texture": 0 },
                        "down":  { "uv": [12, 16, 8, 20], "texture": 0 }
                      }
                    },
                    {
                      "name": "lleg_cube", "uuid": "ch_lleg", "type": "cube",
                      "from": [0.0, 1.5, -2.0], "to": [3.9, 12.0, 2.0],
                      "origin": [1.9, 12, 0],
                      "faces": {
                        "north": { "uv": [20, 52, 24, 64], "texture": 0 },
                        "east":  { "uv": [16, 52, 20, 64], "texture": 0 },
                        "south": { "uv": [28, 52, 32, 64], "texture": 0 },
                        "west":  { "uv": [24, 52, 28, 64], "texture": 0 },
                        "up":    { "uv": [24, 52, 20, 48], "texture": 0 },
                        "down":  { "uv": [28, 48, 24, 52], "texture": 0 }
                      }
                    }
                  ],
                  "outliner": [
                    { "name": "Head", "uuid": "g_head", "origin": [0, 24, 0], "children": ["ch_head", "ch_hat"] },
                    { "name": "Body", "uuid": "g_body", "origin": [0, 24, 0], "children": ["ch_body"] },
                    { "name": "RightArm", "uuid": "g_rarm", "origin": [-5, 22, 0], "children": ["ch_rarm"] },
                    { "name": "LeftArm", "uuid": "g_larm", "origin": [5, 22, 0], "children": ["ch_larm"] },
                    { "name": "RightLeg", "uuid": "g_rleg", "origin": [-1.9, 12, 0], "children": ["ch_rleg"] },
                    { "name": "LeftLeg", "uuid": "g_lleg", "origin": [1.9, 12, 0], "children": ["ch_lleg"] }
                  ],
                  "animations": [
                    {
                      "name": "idle",
                      "loop": "loop",
                      "length": 2.4,
                      "animators": {
                        "g_head": {
                          "name": "Head", "type": "bone",
                          "keyframes": [
                            { "channel": "rotation", "time": 0, "data_points": [{ "x": "math.sin(query.life_time * 120) * 2.5", "y": 0, "z": "math.cos(query.life_time * 90) * 1.8" }] }
                          ]
                        }
                      }
                    }
                  ]
                }
                """;
        BbModel model = BbModelParser.parse(riggedChibi, "Mini Chibi");
        AvatarManifest manifest = new AvatarManifest(
                "Mini Chibi", "Rift", "Big-head stylized skin rig",
                "avatar", "model", "", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.ALL_BODY, true, true
        );
        return new WardrobeAsset("builtin:mini_chibi", "Mini Chibi", WardrobeAsset.Kind.AVATAR,
                "model", model, manifest, true, null, null, 0L);
    }

    // ==================== 2. CYBER VISOR RIG (Full custom model + Emissive _e + First-Person Arm + Wave anim) ====================

    private static WardrobeAsset buildCyberAvatar() {
        String baseTex = makePalettePng(16, 16, (x, y) -> {
            if (y < 4) return 0xFF1F2228; // dark graphite shell
            if (y < 8) return 0xFF333842; // slate armor plates
            if (y < 12) return 0xFF15171B; // matte visor glass
            return 0xFFCFE391; // Rift accent trim
        });
        String emissiveTex = makePalettePng(16, 16, (x, y) -> {
            if (y >= 12) return 0xFFCFE391; // fullbright glowing accent strips & visor
            return 0x00000000;
        });

        String json = """
                {
                  "name": "Rift Cyber Rig",
                  "resolution": { "width": 16, "height": 16 },
                  "textures": [
                    { "id": "0", "name": "cyber.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" },
                    { "id": "1", "name": "cyber_e.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" }
                  ],
                  "elements": [
                    {
                      "name": "helmet", "uuid": "cy_h1", "type": "cube",
                      "from": [-4.2, 24.0, -4.2], "to": [4.2, 32.4, 4.2],
                      "faces": {
                        "north": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "west":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "up":    { "uv": [0, 4, 4, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 4, 4], "texture": 0 }
                      }
                    },
                    {
                      "name": "visor_glow", "uuid": "cy_h2", "type": "cube",
                      "from": [-3.6, 27.2, -4.5], "to": [3.6, 29.3, -3.9],
                      "faces": {
                        "north": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "east":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "west":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "up":    { "uv": [0, 12, 4, 16], "texture": 0 },
                        "down":  { "uv": [0, 12, 4, 16], "texture": 0 }
                      }
                    },
                    {
                      "name": "torso", "uuid": "cy_b1", "type": "cube",
                      "from": [-4.0, 12.0, -2.2], "to": [4.0, 24.0, 2.2],
                      "faces": {
                        "north": { "uv": [0, 4, 4, 8], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 0, 4, 4], "texture": 0 },
                        "west":  { "uv": [0, 0, 4, 4], "texture": 0 },
                        "up":    { "uv": [0, 4, 4, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 4, 4], "texture": 0 }
                      }
                    },
                    {
                      "name": "chest_core", "uuid": "cy_b2", "type": "cube",
                      "from": [-1.5, 18.0, -2.5], "to": [1.5, 21.0, -2.0],
                      "faces": {
                        "north": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "east":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "west":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "up":    { "uv": [0, 12, 4, 16], "texture": 0 },
                        "down":  { "uv": [0, 12, 4, 16], "texture": 0 }
                      }
                    },
                    {
                      "name": "rarm_main", "uuid": "cy_ra1", "type": "cube",
                      "from": [-7.8, 12.0, -1.9], "to": [-4.1, 23.8, 1.9],
                      "faces": {
                        "north": { "uv": [0, 4, 4, 8], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "west":  { "uv": [0, 0, 4, 4], "texture": 0 },
                        "up":    { "uv": [0, 4, 4, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 4, 4], "texture": 0 }
                      }
                    },
                    {
                      "name": "rarm_cuff", "uuid": "cy_ra2", "type": "cube",
                      "from": [-8.0, 14.5, -2.1], "to": [-3.9, 15.6, 2.1],
                      "faces": {
                        "north": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "south": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "east":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "west":  { "uv": [0, 12, 4, 16], "texture": 0 }
                      }
                    },
                    {
                      "name": "larm_main", "uuid": "cy_la1", "type": "cube",
                      "from": [4.1, 12.0, -1.9], "to": [7.8, 23.8, 1.9],
                      "faces": {
                        "north": { "uv": [0, 4, 4, 8], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 0, 4, 4], "texture": 0 },
                        "west":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "up":    { "uv": [0, 4, 4, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 4, 4], "texture": 0 }
                      }
                    },
                    {
                      "name": "larm_cuff", "uuid": "cy_la2", "type": "cube",
                      "from": [3.9, 14.5, -2.1], "to": [8.0, 15.6, 2.1],
                      "faces": {
                        "north": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "south": { "uv": [0, 12, 4, 16], "texture": 0 },
                        "east":  { "uv": [0, 12, 4, 16], "texture": 0 },
                        "west":  { "uv": [0, 12, 4, 16], "texture": 0 }
                      }
                    },
                    {
                      "name": "rleg", "uuid": "cy_rl", "type": "cube",
                      "from": [-3.9, 0.0, -2.0], "to": [-0.1, 12.0, 2.0],
                      "faces": {
                        "north": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "west":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 4, 4], "texture": 0 },
                        "down":  { "uv": [0, 4, 4, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "lleg", "uuid": "cy_ll", "type": "cube",
                      "from": [0.1, 0.0, -2.0], "to": [3.9, 12.0, 2.0],
                      "faces": {
                        "north": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "south": { "uv": [0, 0, 4, 4], "texture": 0 },
                        "east":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "west":  { "uv": [0, 4, 4, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 4, 4], "texture": 0 },
                        "down":  { "uv": [0, 4, 4, 8], "texture": 0 }
                      }
                    }
                  ],
                  "outliner": [
                    { "name": "Head", "uuid": "cy_g_head", "origin": [0, 24, 0], "children": ["cy_h1", "cy_h2"] },
                    { "name": "Body", "uuid": "cy_g_body", "origin": [0, 24, 0], "children": ["cy_b1", "cy_b2"] },
                    { "name": "RightArm", "uuid": "cy_g_rarm", "origin": [-5, 22, 0], "children": ["cy_ra1", "cy_ra2"] },
                    { "name": "LeftArm", "uuid": "cy_g_larm", "origin": [5, 22, 0], "children": ["cy_la1", "cy_la2"] },
                    { "name": "RightLeg", "uuid": "cy_g_rleg", "origin": [-1.9, 12, 0], "children": ["cy_rl"] },
                    { "name": "LeftLeg", "uuid": "cy_g_lleg", "origin": [1.9, 12, 0], "children": ["cy_ll"] }
                  ],
                  "animations": [
                    {
                      "name": "wave",
                      "loop": "loop",
                      "length": 1.2,
                      "animators": {
                        "cy_g_rarm": {
                          "name": "RightArm", "type": "bone",
                          "keyframes": [
                            { "channel": "rotation", "time": 0.0, "interpolation": "catmullrom", "data_points": [{ "x": 140, "y": 0, "z": 18 }] },
                            { "channel": "rotation", "time": 0.6, "interpolation": "catmullrom", "data_points": [{ "x": 140, "y": 0, "z": -16 }] },
                            { "channel": "rotation", "time": 1.2, "interpolation": "catmullrom", "data_points": [{ "x": 140, "y": 0, "z": 18 }] }
                          ]
                        }
                      }
                    }
                  ]
                }
                """.formatted(baseTex, emissiveTex);

        BbModel model = BbModelParser.parse(json, "Rift Cyber Rig");
        AvatarManifest manifest = new AvatarManifest(
                "Rift Cyber Rig", "Rift", "Emissive cyber suit with custom 1st-person arm",
                "avatar", "model", "", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.ALL_BODY, true, true
        );
        return new WardrobeAsset("builtin:cyber_rig", "Rift Cyber Rig", WardrobeAsset.Kind.AVATAR,
                "model", model, manifest, true, null, null, 0L);
    }

    // ==================== 3. CAT EARS COSMETIC (Head-bound + animated twitch) ====================

    private static WardrobeAsset buildCatEarsCosmetic() {
        String tex = makePalettePng(16, 16, (x, y) -> {
            if (y < 8) return 0xFF28282D; // outer dark fur
            return 0xFFE8A2B4; // soft inner pink
        });

        String json = """
                {
                  "name": "Cat Ears",
                  "resolution": { "width": 16, "height": 16 },
                  "textures": [
                    { "id": "0", "name": "ears.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" }
                  ],
                  "elements": [
                    {
                      "name": "left_ear_outer", "uuid": "ce_l1", "type": "cube",
                      "from": [1.2, 31.8, -1.0], "to": [4.2, 35.0, 0.8],
                      "faces": {
                        "north": { "uv": [0, 8, 8, 16], "texture": 0 },
                        "south": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "east":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "west":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 8, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 8, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "left_ear_tip", "uuid": "ce_l2", "type": "cube",
                      "from": [1.8, 35.0, -0.7], "to": [3.6, 36.2, 0.5],
                      "faces": {
                        "north": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "south": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "east":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "west":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 8, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "right_ear_outer", "uuid": "ce_r1", "type": "cube",
                      "from": [-4.2, 31.8, -1.0], "to": [-1.2, 35.0, 0.8],
                      "faces": {
                        "north": { "uv": [0, 8, 8, 16], "texture": 0 },
                        "south": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "east":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "west":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 8, 8], "texture": 0 },
                        "down":  { "uv": [0, 0, 8, 8], "texture": 0 }
                      }
                    },
                    {
                      "name": "right_ear_tip", "uuid": "ce_r2", "type": "cube",
                      "from": [-3.6, 35.0, -0.7], "to": [-1.8, 36.2, 0.5],
                      "faces": {
                        "north": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "south": { "uv": [0, 0, 8, 8], "texture": 0 },
                        "east":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "west":  { "uv": [0, 0, 8, 8], "texture": 0 },
                        "up":    { "uv": [0, 0, 8, 8], "texture": 0 }
                      }
                    }
                  ],
                  "outliner": [
                    {
                      "name": "Head", "uuid": "ce_head", "origin": [0, 24, 0],
                      "children": [
                        { "name": "LeftEar",  "uuid": "ce_gl", "origin": [2.7, 32.0, 0],  "rotation": [0, 0, -10], "children": ["ce_l1", "ce_l2"] },
                        { "name": "RightEar", "uuid": "ce_gr", "origin": [-2.7, 32.0, 0], "rotation": [0, 0, 10],  "children": ["ce_r1", "ce_r2"] }
                      ]
                    }
                  ],
                  "animations": [
                    {
                      "name": "idle",
                      "loop": "loop",
                      "length": 4.0,
                      "animators": {
                        "ce_gl": {
                          "name": "LeftEar", "type": "bone",
                          "keyframes": [
                            { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": 0, "z": "math.sin(query.life_time * 90) * 4" }] }
                          ]
                        },
                        "ce_gr": {
                          "name": "RightEar", "type": "bone",
                          "keyframes": [
                            { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": 0, "z": "-math.sin(query.life_time * 90 + 30) * 4" }] }
                          ]
                        }
                      }
                    }
                  ]
                }
                """.formatted(tex);

        BbModel model = BbModelParser.parse(json, "Cat Ears");
        AvatarManifest manifest = new AvatarManifest(
                "Cat Ears", "Rift", "Animated 3D cat ears",
                "cosmetic", "ears", "Head", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.NONE, true, false
        );
        return new WardrobeAsset("builtin:cat_ears", "Cat Ears", WardrobeAsset.Kind.COSMETIC,
                "ears", model, manifest, true, null, null, 0L);
    }

    // ==================== 4. RIFT HALO COSMETIC (Blockbench MESH + Emissive _e glow + floating Molang!) ====================

    private static WardrobeAsset buildHaloCosmetic() {
        String baseTex = makePalettePng(8, 8, (x, y) -> 0xFFF3E29B);
        String emTex = makePalettePng(8, 8, (x, y) -> 0xFFFFEA9E);

        String json = """
                {
                  "name": "Rift Halo",
                  "resolution": { "width": 8, "height": 8 },
                  "textures": [
                    { "id": "0", "name": "halo.png", "uv_width": 8, "uv_height": 8, "source": "data:image/png;base64,%s" },
                    { "id": "1", "name": "halo_e.png", "uv_width": 8, "uv_height": 8, "source": "data:image/png;base64,%s" }
                  ],
                  "elements": [
                    { "name": "bar_n", "uuid": "hl_1", "type": "cube", "from": [-3.5, 34.4, -4.5], "to": [3.5, 35.3, -3.5],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "bar_s", "uuid": "hl_2", "type": "cube", "from": [-3.5, 34.4, 3.5], "to": [3.5, 35.3, 4.5],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "bar_w", "uuid": "hl_3", "type": "cube", "from": [-4.5, 34.4, -3.5], "to": [-3.5, 35.3, 3.5],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "bar_e", "uuid": "hl_4", "type": "cube", "from": [3.5, 34.4, -3.5], "to": [4.5, 35.3, 3.5],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    {
                      "name": "halo_crystal_mesh", "uuid": "hl_mesh", "type": "mesh",
                      "origin": [0, 35.2, -5.0],
                      "vertices": {
                        "top": [0, 1.4, 0],
                        "bot": [0, -1.0, 0],
                        "a":   [-0.7, 0.2, 0],
                        "b":   [0, 0.2, -0.7],
                        "c":   [0.7, 0.2, 0],
                        "d":   [0, 0.2, 0.7]
                      },
                      "faces": {
                        "f1": { "vertices": ["top", "a", "b"], "uv": { "top":[4,0], "a":[0,4], "b":[8,4] }, "texture": 0 },
                        "f2": { "vertices": ["top", "b", "c"], "uv": { "top":[4,0], "b":[0,4], "c":[8,4] }, "texture": 0 },
                        "f3": { "vertices": ["top", "c", "d"], "uv": { "top":[4,0], "c":[0,4], "d":[8,4] }, "texture": 0 },
                        "f4": { "vertices": ["top", "d", "a"], "uv": { "top":[4,0], "d":[0,4], "a":[8,4] }, "texture": 0 },
                        "f5": { "vertices": ["bot", "b", "a"], "uv": { "bot":[4,8], "b":[8,4], "a":[0,4] }, "texture": 0 },
                        "f6": { "vertices": ["bot", "c", "b"], "uv": { "bot":[4,8], "c":[8,4], "b":[0,4] }, "texture": 0 },
                        "f7": { "vertices": ["bot", "d", "c"], "uv": { "bot":[4,8], "d":[8,4], "c":[0,4] }, "texture": 0 },
                        "f8": { "vertices": ["bot", "a", "d"], "uv": { "bot":[4,8], "a":[8,4], "d":[0,4] }, "texture": 0 }
                      }
                    }
                  ],
                  "outliner": [
                    {
                      "name": "Head", "uuid": "hl_head", "origin": [0, 24, 0],
                      "children": [
                        { "name": "HaloRing", "uuid": "hl_ring", "origin": [0, 34.8, 0], "children": ["hl_1", "hl_2", "hl_3", "hl_4", "hl_mesh"] }
                      ]
                    }
                  ],
                  "animations": [
                    {
                      "name": "idle",
                      "loop": "loop",
                      "length": 4.0,
                      "animators": {
                        "hl_ring": {
                          "name": "HaloRing", "type": "bone",
                          "keyframes": [
                            { "channel": "position", "time": 0, "data_points": [{ "x": 0, "y": "math.sin(query.life_time * 140) * 0.55", "z": 0 }] },
                            { "channel": "rotation", "time": 0, "data_points": [{ "x": 6, "y": "query.life_time * 32", "z": 0 }] }
                          ]
                        }
                      }
                    }
                  ]
                }
                """.formatted(baseTex, emTex);

        BbModel model = BbModelParser.parse(json, "Rift Halo");
        AvatarManifest manifest = new AvatarManifest(
                "Rift Halo", "Rift", "Floating emissive halo with Blockbench mesh crystal",
                "cosmetic", "hat", "Head", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.NONE, true, false
        );
        return new WardrobeAsset("builtin:rift_halo", "Rift Halo", WardrobeAsset.Kind.COSMETIC,
                "hat", model, manifest, true, null, null, 0L);
    }

    // ==================== 5. HOLO WINGS COSMETIC (Articulated wings + Emissive accents) ====================

    private static WardrobeAsset buildWingsCosmetic() {
        String baseTex = makePalettePng(16, 16, (x, y) -> {
            if (y < 8) return 0xFF22252A; // carbon frame
            return 0xFFCFE391; // translucent-style holo feathers
        });
        String emTex = makePalettePng(16, 16, (x, y) -> y >= 8 ? 0xFFCFE391 : 0x00000000);

        String json = """
                {
                  "name": "Holo Wings",
                  "resolution": { "width": 16, "height": 16 },
                  "textures": [
                    { "id": "0", "name": "wings.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" },
                    { "id": "1", "name": "wings_e.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" }
                  ],
                  "elements": [
                    { "name": "l_strut", "uuid": "w_l1", "type": "cube", "from": [1.5, 20.5, 2.2], "to": [11.5, 22.0, 3.2], "origin": [1.5, 21.2, 2.7], "rotation": [0, 0, 18],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "l_blade1", "uuid": "w_l2", "type": "cube", "from": [2.5, 16.5, 2.5], "to": [12.5, 20.6, 3.0], "origin": [1.5, 21.2, 2.7], "rotation": [0, 0, 14],
                      "faces": { "north":{"uv":[0,8,8,16],"texture":0}, "south":{"uv":[0,8,8,16],"texture":0}, "east":{"uv":[0,8,8,16],"texture":0}, "west":{"uv":[0,8,8,16],"texture":0}, "up":{"uv":[0,8,8,16],"texture":0}, "down":{"uv":[0,8,8,16],"texture":0} } },
                    { "name": "l_blade2", "uuid": "w_l3", "type": "cube", "from": [2.2, 13.0, 2.6], "to": [9.2, 16.5, 3.0], "origin": [1.5, 21.2, 2.7], "rotation": [0, 0, 6],
                      "faces": { "north":{"uv":[0,8,8,16],"texture":0}, "south":{"uv":[0,8,8,16],"texture":0}, "east":{"uv":[0,8,8,16],"texture":0}, "west":{"uv":[0,8,8,16],"texture":0}, "up":{"uv":[0,8,8,16],"texture":0}, "down":{"uv":[0,8,8,16],"texture":0} } },
                    { "name": "r_strut", "uuid": "w_r1", "type": "cube", "from": [-11.5, 20.5, 2.2], "to": [-1.5, 22.0, 3.2], "origin": [-1.5, 21.2, 2.7], "rotation": [0, 0, -18],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "r_blade1", "uuid": "w_r2", "type": "cube", "from": [-12.5, 16.5, 2.5], "to": [-2.5, 20.6, 3.0], "origin": [-1.5, 21.2, 2.7], "rotation": [0, 0, -14],
                      "faces": { "north":{"uv":[0,8,8,16],"texture":0}, "south":{"uv":[0,8,8,16],"texture":0}, "east":{"uv":[0,8,8,16],"texture":0}, "west":{"uv":[0,8,8,16],"texture":0}, "up":{"uv":[0,8,8,16],"texture":0}, "down":{"uv":[0,8,8,16],"texture":0} } },
                    { "name": "r_blade2", "uuid": "w_r3", "type": "cube", "from": [-9.2, 13.0, 2.6], "to": [-2.2, 16.5, 3.0], "origin": [-1.5, 21.2, 2.7], "rotation": [0, 0, -6],
                      "faces": { "north":{"uv":[0,8,8,16],"texture":0}, "south":{"uv":[0,8,8,16],"texture":0}, "east":{"uv":[0,8,8,16],"texture":0}, "west":{"uv":[0,8,8,16],"texture":0}, "up":{"uv":[0,8,8,16],"texture":0}, "down":{"uv":[0,8,8,16],"texture":0} } }
                  ],
                  "outliner": [
                    {
                      "name": "Body", "uuid": "w_body", "origin": [0, 24, 0],
                      "children": [
                        { "name": "WingLeft",  "uuid": "w_gl", "origin": [1.5, 21.2, 2.5],  "rotation": [0, -24, 0], "children": ["w_l1", "w_l2", "w_l3"] },
                        { "name": "WingRight", "uuid": "w_gr", "origin": [-1.5, 21.2, 2.5], "rotation": [0, 24, 0],  "children": ["w_r1", "w_r2", "w_r3"] }
                      ]
                    }
                  ],
                  "animations": [
                    {
                      "name": "idle",
                      "loop": "loop",
                      "length": 3.0,
                      "animators": {
                        "w_gl": { "name": "WingLeft", "type": "bone", "keyframes": [
                          { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": "math.sin(query.life_time * 130) * (10 + query.ground_speed * 4)", "z": 0 }] }
                        ]},
                        "w_gr": { "name": "WingRight", "type": "bone", "keyframes": [
                          { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": "-math.sin(query.life_time * 130) * (10 + query.ground_speed * 4)", "z": 0 }] }
                        ]}
                      }
                    }
                  ]
                }
                """.formatted(baseTex, emTex);

        BbModel model = BbModelParser.parse(json, "Holo Wings");
        AvatarManifest manifest = new AvatarManifest(
                "Holo Wings", "Rift", "Animated holographic wings reacting to speed",
                "cosmetic", "wings", "Body", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.NONE, true, false
        );
        return new WardrobeAsset("builtin:holo_wings", "Holo Wings", WardrobeAsset.Kind.COSMETIC,
                "wings", model, manifest, true, null, null, 0L);
    }

    // ==================== 6. FOX TAIL COSMETIC (Hierarchical 3-bone tail chain with wave Molang!) ====================

    private static WardrobeAsset buildFoxTailCosmetic() {
        String tex = makePalettePng(16, 16, (x, y) -> {
            if (y < 10) return 0xFFD97236; // warm fox orange
            return 0xFFF5EFE6; // ivory tail tip
        });

        String json = """
                {
                  "name": "Fox Tail",
                  "resolution": { "width": 16, "height": 16 },
                  "textures": [
                    { "id": "0", "name": "tail.png", "uv_width": 16, "uv_height": 16, "source": "data:image/png;base64,%s" }
                  ],
                  "elements": [
                    { "name": "t_base", "uuid": "ft_1", "type": "cube", "from": [-1.5, 11.5, 2.0], "to": [1.5, 14.5, 6.2],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "t_mid", "uuid": "ft_2", "type": "cube", "from": [-1.9, 11.1, 6.0], "to": [1.9, 14.9, 10.6],
                      "faces": { "north":{"uv":[0,0,8,8],"texture":0}, "south":{"uv":[0,0,8,8],"texture":0}, "east":{"uv":[0,0,8,8],"texture":0}, "west":{"uv":[0,0,8,8],"texture":0}, "up":{"uv":[0,0,8,8],"texture":0}, "down":{"uv":[0,0,8,8],"texture":0} } },
                    { "name": "t_tip", "uuid": "ft_3", "type": "cube", "from": [-1.5, 11.5, 10.4], "to": [1.5, 14.5, 14.0],
                      "faces": { "north":{"uv":[0,11,8,16],"texture":0}, "south":{"uv":[0,11,8,16],"texture":0}, "east":{"uv":[0,11,8,16],"texture":0}, "west":{"uv":[0,11,8,16],"texture":0}, "up":{"uv":[0,11,8,16],"texture":0}, "down":{"uv":[0,11,8,16],"texture":0} } }
                  ],
                  "outliner": [
                    {
                      "name": "Body", "uuid": "ft_body", "origin": [0, 24, 0],
                      "children": [
                        {
                          "name": "TailBase", "uuid": "ft_g1", "origin": [0, 13.0, 2.0], "rotation": [-22, 0, 0],
                          "children": [
                            "ft_1",
                            {
                              "name": "TailMid", "uuid": "ft_g2", "origin": [0, 13.0, 6.0], "rotation": [12, 0, 0],
                              "children": [
                                "ft_2",
                                { "name": "TailTip", "uuid": "ft_g3", "origin": [0, 13.0, 10.4], "rotation": [10, 0, 0], "children": ["ft_3"] }
                              ]
                            }
                          ]
                        }
                      ]
                    }
                  ],
                  "animations": [
                    {
                      "name": "idle",
                      "loop": "loop",
                      "length": 3.0,
                      "animators": {
                        "ft_g1": { "name": "TailBase", "type": "bone", "keyframes": [
                          { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": "math.sin(query.life_time * 160) * 14", "z": 0 }] }
                        ]},
                        "ft_g2": { "name": "TailMid", "type": "bone", "keyframes": [
                          { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": "math.sin(query.life_time * 160 - 50) * 16", "z": 0 }] }
                        ]},
                        "ft_g3": { "name": "TailTip", "type": "bone", "keyframes": [
                          { "channel": "rotation", "time": 0, "data_points": [{ "x": 0, "y": "math.sin(query.life_time * 160 - 100) * 18", "z": 0 }] }
                        ]}
                      }
                    }
                  ]
                }
                """.formatted(tex);

        BbModel model = BbModelParser.parse(json, "Fox Tail");
        AvatarManifest manifest = new AvatarManifest(
                "Fox Tail", "Rift", "Multi-bone wagging fox tail",
                "cosmetic", "tail", "Body", false,
                1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
                VanillaPartMask.NONE, true, false
        );
        return new WardrobeAsset("builtin:fox_tail", "Fox Tail", WardrobeAsset.Kind.COSMETIC,
                "tail", model, manifest, true, null, null, 0L);
    }

    // ==================== PURE-JAVA PNG ENCODER (ZERO java.awt.*) ====================

    @FunctionalInterface
    private interface PixelFn {
        int argb(int x, int y);
    }

    private static String makePalettePng(int w, int h, PixelFn fn) {
        byte[] raw = new byte[h * (1 + w * 4)];
        int ptr = 0;
        for (int y = 0; y < h; y++) {
            raw[ptr++] = 0; // PNG filter type 0 (None)
            for (int x = 0; x < w; x++) {
                int argb = fn.argb(x, y);
                raw[ptr++] = (byte) ((argb >> 16) & 0xFF);
                raw[ptr++] = (byte) ((argb >> 8) & 0xFF);
                raw[ptr++] = (byte) (argb & 0xFF);
                raw[ptr++] = (byte) ((argb >>> 24) & 0xFF);
            }
        }
        return Base64.getEncoder().encodeToString(encodePng(w, h, raw));
    }

    private static byte[] encodePng(int w, int h, byte[] scanlines) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(256);
        // PNG signature
        out.writeBytes(new byte[] { (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });

        // IHDR
        ByteArrayOutputStream ihdr = new ByteArrayOutputStream(13);
        writeIntBE(ihdr, w);
        writeIntBE(ihdr, h);
        ihdr.write(8); // bit depth
        ihdr.write(6); // color type RGBA
        ihdr.write(0); // compression
        ihdr.write(0); // filter
        ihdr.write(0); // interlace
        writeChunk(out, "IHDR", ihdr.toByteArray());

        // IDAT
        Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION);
        deflater.setInput(scanlines);
        deflater.finish();
        ByteArrayOutputStream idat = new ByteArrayOutputStream(scanlines.length);
        byte[] buf = new byte[512];
        while (!deflater.finished()) {
            int n = deflater.deflate(buf);
            if (n > 0) idat.write(buf, 0, n);
        }
        deflater.end();
        writeChunk(out, "IDAT", idat.toByteArray());

        // IEND
        writeChunk(out, "IEND", new byte[0]);
        return out.toByteArray();
    }

    private static void writeChunk(ByteArrayOutputStream out, String type, byte[] data) {
        byte[] typeBytes = type.getBytes(StandardCharsets.US_ASCII);
        writeIntBE(out, data.length);
        out.writeBytes(typeBytes);
        out.writeBytes(data);
        CRC32 crc = new CRC32();
        crc.update(typeBytes);
        crc.update(data);
        writeIntBE(out, (int) crc.getValue());
    }

    private static void writeIntBE(ByteArrayOutputStream out, int v) {
        out.write((v >>> 24) & 0xFF);
        out.write((v >>> 16) & 0xFF);
        out.write((v >>> 8) & 0xFF);
        out.write(v & 0xFF);
    }
}
