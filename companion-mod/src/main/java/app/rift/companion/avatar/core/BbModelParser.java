package app.rift.companion.avatar.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Pure-Java Blockbench {@code .bbmodel} parser & geometry compiler.
 * <p>
 * Supports:
 * - Blockbench 4.x & 5.x formats ({@code free}, {@code modded_entity}, {@code bedrock}, {@code java_block})
 * - Cubes: per-face UV (with 0/90/180/270 rotation, flipped UVs, multi-texture) AND Box UV ({@code mirror_uv}, {@code uv_offset}), {@code inflate}, per-cube pivot & ZYX rotation
 * - Meshes: arbitrary vertex pools, triangles, quads, and convex n-gon faces (fan-triangulated), per-vertex UV, computed normals, per-mesh pivot & ZYX rotation
 * - Hierarchical bone groups ({@code outliner}) + Figura vanilla bone name binding + top-level ungrouped elements
 * - Embedded base64 PNG textures, external texture paths, automatic {@code _e}/{@code _emissive} pairing, and {@code skin}/{@code player_skin} live player skin binding
 * - Blockbench keyframe animations ({@code rotation}, {@code position}, {@code scale}) with {@code linear}, {@code catmullrom}, {@code bezier}, {@code step} and Molang expressions
 * - Hard safety limits to protect FPS and memory
 */
public final class BbModelParser {
    public static final int MAX_FILE_BYTES = 12 * 1024 * 1024;
    public static final int MAX_ELEMENTS = 2048;
    public static final int MAX_QUADS = 16384;
    public static final int MAX_TEXTURES = 16;
    public static final int MAX_BONE_DEPTH = 32;

    private BbModelParser() {}

    public static BbModel parse(byte[] rawBytes, String fallbackName) {
        if (rawBytes == null || rawBytes.length == 0) {
            throw new IllegalArgumentException("Empty .bbmodel payload");
        }
        if (rawBytes.length > MAX_FILE_BYTES) {
            throw new IllegalArgumentException(".bbmodel exceeds max size of " + (MAX_FILE_BYTES / (1024 * 1024)) + " MB");
        }
        String json = new String(rawBytes, StandardCharsets.UTF_8);
        return parse(json, fallbackName);
    }

    public static BbModel parse(String jsonText, String fallbackName) {
        JsonObject root = JsonParser.parseString(jsonText).getAsJsonObject();

        String modelName = str(root, "name", "");
        if (modelName.isBlank()) modelName = str(root, "model_identifier", "");
        if (modelName.isBlank()) modelName = (fallbackName != null && !fallbackName.isBlank()) ? fallbackName : "Model";

        int resW = 64;
        int resH = 64;
        if (root.has("resolution") && root.get("resolution").isJsonObject()) {
            JsonObject res = root.getAsJsonObject("resolution");
            resW = Math.max(1, integer(res, "width", 64));
            resH = Math.max(1, integer(res, "height", 64));
        }

        boolean globalBoxUv = false;
        if (root.has("meta") && root.get("meta").isJsonObject()) {
            globalBoxUv = bool(root.getAsJsonObject("meta"), "box_uv", false);
        }

        // 1. Parse textures (with emissive pairing & player skin detection)
        List<BbModel.BbTexture> textures = parseTextures(root, resW, resH);

        // 2. Parse all elements (cubes + meshes) into UUID map
        Map<String, List<BbModel.CompiledQuad>> quadsByElementUuid = new HashMap<>();
        List<String> elementOrder = new ArrayList<>();
        int[] counters = new int[3]; // [cubes, meshes, quads]

        if (root.has("elements") && root.get("elements").isJsonArray()) {
            JsonArray arr = root.getAsJsonArray("elements");
            int count = 0;
            for (JsonElement el : arr) {
                if (!el.isJsonObject()) continue;
                if (++count > MAX_ELEMENTS) break;
                JsonObject obj = el.getAsJsonObject();
                if (!bool(obj, "visibility", true)) continue;
                if (!bool(obj, "export", true)) continue;

                String uuid = str(obj, "uuid", "el_" + count);
                String type = str(obj, "type", "cube").toLowerCase(Locale.ROOT);
                List<BbModel.CompiledQuad> compiled;
                if ("mesh".equals(type)) {
                    compiled = compileMesh(obj, textures, resW, resH, counters);
                    counters[1]++;
                } else if ("cube".equals(type) || obj.has("from")) {
                    compiled = compileCube(obj, globalBoxUv, textures, resW, resH, counters);
                    counters[0]++;
                } else {
                    // Skip locators / null_objects / cameras for geometry
                    continue;
                }
                if (!compiled.isEmpty()) {
                    quadsByElementUuid.put(uuid, compiled);
                    elementOrder.add(uuid);
                }
            }
        }

        // 3. Build bone hierarchy from outliner (supporting Blockbench 4.x inline groups & 5.x separate groups array)
        Map<String, JsonObject> groupObjectsByUuid = new HashMap<>();
        if (root.has("groups") && root.get("groups").isJsonArray()) {
            for (JsonElement ge : root.getAsJsonArray("groups")) {
                if (ge.isJsonObject()) {
                    JsonObject gObj = ge.getAsJsonObject();
                    String gu = str(gObj, "uuid", "");
                    if (!gu.isBlank()) groupObjectsByUuid.put(gu, gObj);
                }
            }
        }

        Set<String> consumedElements = new HashSet<>();
        int[] boneCounter = new int[1];
        boolean[] hasVanillaBinding = new boolean[1];
        List<BbModel.BbNode> rootNodes = new ArrayList<>();
        List<BbModel.CompiledQuad> ungroupedQuads = new ArrayList<>();

        if (root.has("outliner") && root.get("outliner").isJsonArray()) {
            for (JsonElement oe : root.getAsJsonArray("outliner")) {
                if (oe.isJsonPrimitive()) {
                    String elUuid = oe.getAsString();
                    List<BbModel.CompiledQuad> q = quadsByElementUuid.get(elUuid);
                    if (q != null) {
                        ungroupedQuads.addAll(q);
                        consumedElements.add(elUuid);
                    }
                } else if (oe.isJsonObject()) {
                    BbModel.BbNode node = parseOutlinerNode(
                            oe.getAsJsonObject(),
                            groupObjectsByUuid,
                            quadsByElementUuid,
                            consumedElements,
                            boneCounter,
                            hasVanillaBinding,
                            false, 0
                    );
                    if (node != null) rootNodes.add(node);
                }
            }
        }

        // Include any elements not referenced by outliner
        for (String uuid : elementOrder) {
            if (!consumedElements.contains(uuid)) {
                List<BbModel.CompiledQuad> q = quadsByElementUuid.get(uuid);
                if (q != null) ungroupedQuads.addAll(q);
            }
        }

        if (!ungroupedQuads.isEmpty()) {
            boneCounter[0]++;
            rootNodes.add(new BbModel.BbNode(
                    "__root_ungrouped__",
                    "Root",
                    null,
                    0.0F, 0.0F, 0.0F,
                    0.0F, 0.0F, 0.0F,
                    true,
                    List.copyOf(ungroupedQuads),
                    List.of()
            ));
        }

        // 4. Parse animations
        List<BbModel.BbAnimation> animations = parseAnimations(root);

        BbModel.Stats stats = new BbModel.Stats(
                counters[0],
                counters[1],
                counters[2],
                boneCounter[0],
                animations.size(),
                textures.size()
        );

        return new BbModel(
                modelName,
                resW,
                resH,
                textures,
                rootNodes,
                animations,
                stats,
                hasVanillaBinding[0]
        );
    }

    // ==================== TEXTURES ====================

    private static List<BbModel.BbTexture> parseTextures(JsonObject root, int defaultW, int defaultH) {
        List<RawTex> raw = new ArrayList<>();
        if (root.has("textures") && root.get("textures").isJsonArray()) {
            int idx = 0;
            for (JsonElement el : root.getAsJsonArray("textures")) {
                if (!el.isJsonObject() || idx >= MAX_TEXTURES) continue;
                JsonObject t = el.getAsJsonObject();
                String id = str(t, "id", String.valueOf(idx));
                String name = str(t, "name", "texture_" + idx);
                int uvW = Math.max(1, integer(t, "uv_width", integer(t, "width", defaultW)));
                int uvH = Math.max(1, integer(t, "uv_height", integer(t, "height", defaultH)));
                String source = str(t, "source", "");
                String relPath = str(t, "relative_path", str(t, "path", ""));

                byte[] pngBytes = decodeDataUriPng(source);
                String lowerName = stripExt(name).toLowerCase(Locale.ROOT);
                boolean isSkin = "skin".equals(lowerName)
                        || "player_skin".equals(lowerName)
                        || "playerskin".equals(lowerName)
                        || "steve".equals(lowerName)
                        || "alex".equals(lowerName);
                boolean isEmissive = lowerName.endsWith("_e")
                        || lowerName.endsWith("_emissive")
                        || lowerName.endsWith(".emissive");

                raw.add(new RawTex(idx, id, name, uvW, uvH, pngBytes, relPath, isSkin, isEmissive));
                idx++;
            }
        }

        // Pair base textures with matching "<base>_e" / "<base>_emissive" textures (Figura convention!)
        Map<String, Integer> emissiveBaseLookup = new HashMap<>();
        for (RawTex rt : raw) {
            if (rt.emissive) {
                String stem = stripExt(rt.name).toLowerCase(Locale.ROOT);
                if (stem.endsWith("_emissive")) stem = stem.substring(0, stem.length() - "_emissive".length());
                else if (stem.endsWith(".emissive")) stem = stem.substring(0, stem.length() - ".emissive".length());
                else if (stem.endsWith("_e")) stem = stem.substring(0, stem.length() - 2);
                emissiveBaseLookup.put(stem, rt.index);
            }
        }

        List<BbModel.BbTexture> out = new ArrayList<>(raw.size());
        for (RawTex rt : raw) {
            int paired = -1;
            if (!rt.emissive) {
                String stem = stripExt(rt.name).toLowerCase(Locale.ROOT);
                paired = emissiveBaseLookup.getOrDefault(stem, -1);
            }
            out.add(new BbModel.BbTexture(
                    rt.index,
                    rt.id,
                    rt.name,
                    rt.uvW,
                    rt.uvH,
                    rt.pngBytes,
                    rt.externalPath,
                    rt.playerSkin,
                    rt.emissive,
                    paired
            ));
        }
        return out;
    }

    private record RawTex(
            int index, String id, String name, int uvW, int uvH,
            byte[] pngBytes, String externalPath, boolean playerSkin, boolean emissive
    ) {}

    private static byte[] decodeDataUriPng(String source) {
        if (source == null || source.isBlank()) return null;
        int comma = source.indexOf(',');
        String b64 = (source.startsWith("data:") && comma >= 0)
                ? source.substring(comma + 1)
                : source;
        try {
            byte[] decoded = Base64.getMimeDecoder().decode(b64.trim());
            // Verify PNG magic header (89 50 4E 47)
            if (decoded.length >= 8
                    && (decoded[0] & 0xFF) == 0x89
                    && decoded[1] == 0x50
                    && decoded[2] == 0x4E
                    && decoded[3] == 0x47) {
                return decoded;
            }
        } catch (IllegalArgumentException ignored) {
        }
        return null;
    }

    private static String stripExt(String name) {
        if (name == null) return "";
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        String base = slash >= 0 ? name.substring(slash + 1) : name;
        int dot = base.lastIndexOf('.');
        return dot > 0 ? base.substring(0, dot) : base;
    }

    // ==================== CUBES ====================

    private static List<BbModel.CompiledQuad> compileCube(
            JsonObject obj,
            boolean globalBoxUv,
            List<BbModel.BbTexture> textures,
            int resW,
            int resH,
            int[] counters
    ) {
        float[] from = vec3(obj, "from", 0.0F, 0.0F, 0.0F);
        float[] to = vec3(obj, "to", 0.0F, 0.0F, 0.0F);
        float[] origin = vec3(obj, "origin", 0.0F, 0.0F, 0.0F);
        float[] rot = vec3(obj, "rotation", 0.0F, 0.0F, 0.0F);
        float inflate = flt(obj, "inflate", 0.0F);
        boolean shade = bool(obj, "shade", true);
        boolean mirrorUv = bool(obj, "mirror_uv", false);
        boolean boxUv = bool(obj, "box_uv", globalBoxUv) && obj.has("uv_offset");

        float x1 = from[0] - inflate;
        float y1 = from[1] - inflate;
        float z1 = from[2] - inflate;
        float x2 = to[0] + inflate;
        float y2 = to[1] + inflate;
        float z2 = to[2] + inflate;

        // Pre-compute local cube rotation matrix around cube origin (in Blockbench Y-up space)
        Mat4f cubeMat = null;
        if (rot[0] != 0.0F || rot[1] != 0.0F || rot[2] != 0.0F) {
            cubeMat = new Mat4f()
                    .translate(origin[0], origin[1], origin[2])
                    .rotateZYXDeg(rot[0], rot[1], rot[2])
                    .translate(-origin[0], -origin[1], -origin[2]);
        }

        List<BbModel.CompiledQuad> out = new ArrayList<>(6);
        JsonObject facesObj = (obj.has("faces") && obj.get("faces").isJsonObject())
                ? obj.getAsJsonObject("faces")
                : null;

        // Box UV dimensions (un-inflated integer/float box size)
        float bw = Math.abs(to[0] - from[0]);
        float bh = Math.abs(to[1] - from[1]);
        float bd = Math.abs(to[2] - from[2]);
        float[] uvOff = vec2(obj, "uv_offset", 0.0F, 0.0F);

        int defaultTexIdx = findFirstNonEmissiveTex(textures);

        String[] faceNames = { "north", "south", "east", "west", "up", "down" };
        for (String face : faceNames) {
            if (counters[2] >= MAX_QUADS) break;
            JsonObject fObj = (facesObj != null && facesObj.has(face) && facesObj.get(face).isJsonObject())
                    ? facesObj.getAsJsonObject(face)
                    : null;

            int texIdx = defaultTexIdx;
            float u1, v1, u2, v2;
            int uvRot = 0;

            if (fObj != null && !boxUv) {
                // Skip face explicitly set to texture: null or false
                if (fObj.has("texture") && (fObj.get("texture").isJsonNull()
                        || (fObj.get("texture").isJsonPrimitive() && fObj.get("texture").getAsJsonPrimitive().isBoolean() && !fObj.get("texture").getAsBoolean()))) {
                    continue;
                }
                texIdx = resolveTextureIndex(fObj.get("texture"), textures, defaultTexIdx);
                float[] uv = vec4(fObj, "uv", 0.0F, 0.0F, 0.0F, 0.0F);
                u1 = uv[0];
                v1 = uv[1];
                u2 = uv[2];
                v2 = uv[3];
                // Skip degenerate 0-area UV faces ONLY if explicitly empty on zero-size face
                uvRot = integer(fObj, "rotation", 0);
            } else {
                // Compute Blockbench Box UV
                if (fObj != null && fObj.has("texture")) {
                    if (fObj.get("texture").isJsonNull()) continue;
                    texIdx = resolveTextureIndex(fObj.get("texture"), textures, defaultTexIdx);
                }
                float[] boxRect = computeBoxUv(face, uvOff[0], uvOff[1], bw, bh, bd, mirrorUv);
                u1 = boxRect[0];
                v1 = boxRect[1];
                u2 = boxRect[2];
                v2 = boxRect[3];
            }

            // Skip completely zero-area geometric faces (e.g. side edges of a 0-thickness plane)
            if (isZeroAreaFace(face, x1, y1, z1, x2, y2, z2)) continue;

            float texW = resW;
            float texH = resH;
            if (texIdx >= 0 && texIdx < textures.size()) {
                texW = textures.get(texIdx).uvWidth();
                texH = textures.get(texIdx).uvHeight();
            }

            float nu1 = u1 / texW;
            float nv1 = v1 / texH;
            float nu2 = u2 / texW;
            float nv2 = v2 / texH;

            // Corner UVs in [TL, BL, BR, TR] order before face rotation
            float[] uvU = { nu1, nu1, nu2, nu2 };
            float[] uvV = { nv1, nv2, nv2, nv1 };
            int steps = Math.floorMod(uvRot / 90, 4);
            float fu0 = uvU[steps];
            float fv0 = uvV[steps];
            float fu1 = uvU[(1 + steps) % 4];
            float fv1 = uvV[(1 + steps) % 4];
            float fu2 = uvU[(2 + steps) % 4];
            float fv2 = uvV[(2 + steps) % 4];
            float fu3 = uvU[(3 + steps) % 4];
            float fv3 = uvV[(3 + steps) % 4];

            // 4 vertices in Blockbench Y-up CCW order: [TL, BL, BR, TR] + outward normal
            float[] pos = new float[12];
            float nx, ny, nz;
            switch (face) {
                case "north" -> { // -Z
                    setVerts(pos,
                            x2, y2, z1,
                            x2, y1, z1,
                            x1, y1, z1,
                            x1, y2, z1);
                    nx = 0; ny = 0; nz = -1;
                }
                case "south" -> { // +Z
                    setVerts(pos,
                            x1, y2, z2,
                            x1, y1, z2,
                            x2, y1, z2,
                            x2, y2, z2);
                    nx = 0; ny = 0; nz = 1;
                }
                case "east" -> { // +X
                    setVerts(pos,
                            x2, y2, z2,
                            x2, y1, z2,
                            x2, y1, z1,
                            x2, y2, z1);
                    nx = 1; ny = 0; nz = 0;
                }
                case "west" -> { // -X
                    setVerts(pos,
                            x1, y2, z1,
                            x1, y1, z1,
                            x1, y1, z2,
                            x1, y2, z2);
                    nx = -1; ny = 0; nz = 0;
                }
                case "up" -> { // +Y
                    setVerts(pos,
                            x1, y2, z1,
                            x1, y2, z2,
                            x2, y2, z2,
                            x2, y2, z1);
                    nx = 0; ny = 1; nz = 0;
                }
                default -> { // down (-Y)
                    setVerts(pos,
                            x1, y1, z2,
                            x1, y1, z1,
                            x2, y1, z1,
                            x2, y1, z2);
                    nx = 0; ny = -1; nz = 0;
                }
            }

            if (cubeMat != null) {
                float[] tmp = new float[3];
                for (int vi = 0; vi < 4; vi++) {
                    cubeMat.transformPoint(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2], tmp, 0);
                    pos[vi * 3] = tmp[0];
                    pos[vi * 3 + 1] = tmp[1];
                    pos[vi * 3 + 2] = tmp[2];
                }
                cubeMat.transformNormal(nx, ny, nz, tmp, 0);
                nx = tmp[0];
                ny = tmp[1];
                nz = tmp[2];
            }

            out.add(new BbModel.CompiledQuad(
                    pos[0], pos[1], pos[2], fu0, fv0,
                    pos[3], pos[4], pos[5], fu1, fv1,
                    pos[6], pos[7], pos[8], fu2, fv2,
                    pos[9], pos[10], pos[11], fu3, fv3,
                    nx, ny, nz,
                    texIdx,
                    shade
            ));
            counters[2]++;
        }
        return out;
    }

    private static boolean isZeroAreaFace(String face, float x1, float y1, float z1, float x2, float y2, float z2) {
        float dx = Math.abs(x2 - x1);
        float dy = Math.abs(y2 - y1);
        float dz = Math.abs(z2 - z1);
        final float eps = 1e-5F;
        return switch (face) {
            case "north", "south" -> dx < eps || dy < eps;
            case "east", "west" -> dz < eps || dy < eps;
            default -> dx < eps || dz < eps;
        };
    }

    /** Exact Minecraft / Blockbench box-UV rectangle [u1, v1, u2, v2] for each face. */
    private static float[] computeBoxUv(String face, float u, float v, float w, float h, float d, boolean mirror) {
        // Blockbench floors box UV dimensions for pixel-grid alignment
        float wf = (float) Math.floor(w + 1e-4F);
        float hf = (float) Math.floor(h + 1e-4F);
        float df = (float) Math.floor(d + 1e-4F);
        float[] r = switch (face) {
            case "north" -> new float[] { u + df, v + df, u + df + wf, v + df + hf };
            case "south" -> new float[] { u + df + wf + df, v + df, u + df + wf + df + wf, v + df + hf };
            case "east"  -> new float[] { u, v + df, u + df, v + df + hf };
            case "west"  -> new float[] { u + df + wf, v + df, u + df + wf + df, v + df + hf };
            case "up"    -> new float[] { u + df + wf, v + df, u + df, v };
            default      -> new float[] { u + df + wf + wf, v, u + df + wf, v + df };
        };
        if (mirror) {
            if ("east".equals(face)) {
                r = new float[] { u + df + wf + df, v + df, u + df + wf, v + df + hf };
            } else if ("west".equals(face)) {
                r = new float[] { u + df, v + df, u, v + df + hf };
            } else {
                float tmp = r[0];
                r[0] = r[2];
                r[2] = tmp;
            }
        }
        return r;
    }

    // ==================== MESHES (Figura-grade Blockbench Mesh Support!) ====================

    private static List<BbModel.CompiledQuad> compileMesh(
            JsonObject obj,
            List<BbModel.BbTexture> textures,
            int resW,
            int resH,
            int[] counters
    ) {
        if (!obj.has("vertices") || !obj.get("vertices").isJsonObject()
                || !obj.has("faces") || !obj.get("faces").isJsonObject()) {
            return List.of();
        }

        float[] origin = vec3(obj, "origin", 0.0F, 0.0F, 0.0F);
        float[] rot = vec3(obj, "rotation", 0.0F, 0.0F, 0.0F);
        boolean shade = bool(obj, "shade", true);

        // Mesh vertices are local to mesh origin!
        Mat4f meshMat = new Mat4f()
                .translate(origin[0], origin[1], origin[2])
                .rotateZYXDeg(rot[0], rot[1], rot[2]);

        Map<String, float[]> verts = new HashMap<>();
        JsonObject vertsObj = obj.getAsJsonObject("vertices");
        for (String vid : vertsObj.keySet()) {
            JsonElement ve = vertsObj.get(vid);
            if (!ve.isJsonArray()) continue;
            JsonArray va = ve.getAsJsonArray();
            if (va.size() < 3) continue;
            float vx = fltEl(va.get(0), 0.0F);
            float vy = fltEl(va.get(1), 0.0F);
            float vz = fltEl(va.get(2), 0.0F);
            float[] worldV = new float[3];
            meshMat.transformPoint(vx, vy, vz, worldV, 0);
            verts.put(vid, worldV);
        }

        int defaultTexIdx = findFirstNonEmissiveTex(textures);
        List<BbModel.CompiledQuad> out = new ArrayList<>();
        JsonObject facesObj = obj.getAsJsonObject("faces");

        for (String fid : facesObj.keySet()) {
            if (counters[2] >= MAX_QUADS) break;
            JsonElement fe = facesObj.get(fid);
            if (!fe.isJsonObject()) continue;
            JsonObject fObj = fe.getAsJsonObject();

            if (fObj.has("texture") && fObj.get("texture").isJsonNull()) continue;
            int texIdx = resolveTextureIndex(fObj.get("texture"), textures, defaultTexIdx);

            if (!fObj.has("vertices") || !fObj.get("vertices").isJsonArray()) continue;
            JsonArray fVerts = fObj.getAsJsonArray("vertices");
            int n = fVerts.size();
            if (n < 3) continue;

            float texW = resW;
            float texH = resH;
            if (texIdx >= 0 && texIdx < textures.size()) {
                texW = textures.get(texIdx).uvWidth();
                texH = textures.get(texIdx).uvHeight();
            }

            JsonObject uvObj = (fObj.has("uv") && fObj.get("uv").isJsonObject())
                    ? fObj.getAsJsonObject("uv")
                    : null;

            List<MeshVertex> poly = new ArrayList<>(n);
            for (int i = 0; i < n; i++) {
                String vid = fVerts.get(i).getAsString();
                float[] p = verts.get(vid);
                if (p == null) continue;
                float u = 0.0F, v = 0.0F;
                if (uvObj != null && uvObj.has(vid) && uvObj.get(vid).isJsonArray()) {
                    JsonArray uva = uvObj.getAsJsonArray(vid);
                    if (uva.size() >= 2) {
                        u = fltEl(uva.get(0), 0.0F) / texW;
                        v = fltEl(uva.get(1), 0.0F) / texH;
                    }
                }
                poly.add(new MeshVertex(p[0], p[1], p[2], u, v));
            }
            if (poly.size() < 3) continue;

            // Blockbench mesh face vertices can be unordered for quads — order them cleanly around centroid if 4+ verts
            if (poly.size() == 4) {
                orderQuadVertices(poly);
            }

            // Compute face normal from first triangle
            float[] norm = computeNormal(poly.get(0), poly.get(1), poly.get(2));

            if (poly.size() == 3) {
                MeshVertex a = poly.get(0), b = poly.get(1), c = poly.get(2);
                out.add(new BbModel.CompiledQuad(
                        a.x, a.y, a.z, a.u, a.v,
                        b.x, b.y, b.z, b.u, b.v,
                        c.x, c.y, c.z, c.u, c.v,
                        c.x, c.y, c.z, c.u, c.v,
                        norm[0], norm[1], norm[2],
                        texIdx, shade
                ));
                counters[2]++;
            } else if (poly.size() == 4) {
                MeshVertex a = poly.get(0), b = poly.get(1), c = poly.get(2), d = poly.get(3);
                out.add(new BbModel.CompiledQuad(
                        a.x, a.y, a.z, a.u, a.v,
                        b.x, b.y, b.z, b.u, b.v,
                        c.x, c.y, c.z, c.u, c.v,
                        d.x, d.y, d.z, d.u, d.v,
                        norm[0], norm[1], norm[2],
                        texIdx, shade
                ));
                counters[2]++;
            } else {
                // Triangle fan for n > 4
                MeshVertex a = poly.get(0);
                for (int i = 1; i + 1 < poly.size() && counters[2] < MAX_QUADS; i++) {
                    MeshVertex b = poly.get(i), c = poly.get(i + 1);
                    float[] triN = computeNormal(a, b, c);
                    out.add(new BbModel.CompiledQuad(
                            a.x, a.y, a.z, a.u, a.v,
                            b.x, b.y, b.z, b.u, b.v,
                            c.x, c.y, c.z, c.u, c.v,
                            c.x, c.y, c.z, c.u, c.v,
                            triN[0], triN[1], triN[2],
                            texIdx, shade
                    ));
                    counters[2]++;
                }
            }
        }
        return out;
    }

    private record MeshVertex(float x, float y, float z, float u, float v) {}

    /**
     * Blockbench stores mesh quad vertex IDs in insertion order (sometimes bowtie / hourglass).
     * Ensures the 4 vertices form a non-self-intersecting cyclic quad while preserving winding orientation.
     */
    private static void orderQuadVertices(List<MeshVertex> q) {
        MeshVertex v0 = q.get(0), v1 = q.get(1), v2 = q.get(2), v3 = q.get(3);
        float[] n012 = cross(v0, v1, v2);
        float[] n023 = cross(v0, v2, v3);
        float dot0 = n012[0] * n023[0] + n012[1] * n023[1] + n012[2] * n023[2];
        if (dot0 >= 0.0F) return; // Already convex / consistent

        // Try swapping v2 and v3 (fixes standard Blockbench Z-order bowtie: 0,1,3,2)
        float[] nA = cross(v0, v1, v3);
        float[] nB = cross(v0, v3, v2);
        if (nA[0] * nB[0] + nA[1] * nB[1] + nA[2] * nB[2] >= 0.0F) {
            q.set(2, v3);
            q.set(3, v2);
            return;
        }
        // Try swapping v1 and v2
        float[] nC = cross(v0, v2, v1);
        float[] nD = cross(v0, v1, v3);
        if (nC[0] * nD[0] + nC[1] * nD[1] + nC[2] * nD[2] >= 0.0F) {
            q.set(1, v2);
            q.set(2, v1);
        }
    }

    private static float[] cross(MeshVertex a, MeshVertex b, MeshVertex c) {
        float ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
        float vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
        return new float[] {
                uy * vz - uz * vy,
                uz * vx - ux * vz,
                ux * vy - uy * vx
        };
    }

    private static float[] computeNormal(MeshVertex a, MeshVertex b, MeshVertex c) {
        float[] cr = cross(a, b, c);
        float len = (float) Math.sqrt(cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]);
        if (len < 1e-6F) return new float[] { 0.0F, 1.0F, 0.0F };
        return new float[] { cr[0] / len, cr[1] / len, cr[2] / len };
    }

    // ==================== OUTLINER / BONES ====================

    private static BbModel.BbNode parseOutlinerNode(
            JsonObject outlinerObj,
            Map<String, JsonObject> groupObjectsByUuid,
            Map<String, List<BbModel.CompiledQuad>> quadsByElementUuid,
            Set<String> consumedElements,
            int[] boneCounter,
            boolean[] hasVanillaBinding,
            boolean inPet, int depth
    ) {
        if (depth > MAX_BONE_DEPTH) return null;

        String uuid = str(outlinerObj, "uuid", "");
        // Blockbench 5.0 can store group metadata in top-level `groups[]` referenced by uuid
        JsonObject meta = groupObjectsByUuid.getOrDefault(uuid, outlinerObj);

        if (!bool(meta, "export", true)) return null;
        boolean visible = bool(meta, "visibility", true);
        String name = str(meta, "name", str(outlinerObj, "name", "group"));
        float[] origin = vec3(meta, "origin", 0.0F, 0.0F, 0.0F);
        float[] rot = vec3(meta, "rotation", 0.0F, 0.0F, 0.0F);

        // A pet has its own hierarchy. A nested Head/Body must not jump to the player's skeleton.
        boolean petGroup = inPet || (depth == 0 && "PetRoot".equalsIgnoreCase(name));
        VanillaBone vanillaBone = petGroup ? null : VanillaBone.matchGroupName(name);
        if (vanillaBone != null && vanillaBone != VanillaBone.ROOT) {
            hasVanillaBinding[0] = true;
        }

        List<BbModel.CompiledQuad> ownQuads = new ArrayList<>();
        List<BbModel.BbNode> childNodes = new ArrayList<>();

        JsonArray children = outlinerObj.has("children") && outlinerObj.get("children").isJsonArray()
                ? outlinerObj.getAsJsonArray("children")
                : null;
        if (children != null) {
            for (JsonElement ce : children) {
                if (ce.isJsonPrimitive()) {
                    String elUuid = ce.getAsString();
                    List<BbModel.CompiledQuad> q = quadsByElementUuid.get(elUuid);
                    if (q != null) {
                        ownQuads.addAll(q);
                        consumedElements.add(elUuid);
                    }
                } else if (ce.isJsonObject()) {
                    BbModel.BbNode child = parseOutlinerNode(
                            ce.getAsJsonObject(),
                            groupObjectsByUuid,
                            quadsByElementUuid,
                            consumedElements,
                            boneCounter,
                            hasVanillaBinding,
                            petGroup, depth + 1
                    );
                    if (child != null) childNodes.add(child);
                }
            }
        }

        boneCounter[0]++;
        return new BbModel.BbNode(
                uuid.isBlank() ? ("bone_" + boneCounter[0]) : uuid,
                name,
                vanillaBone,
                origin[0], origin[1], origin[2],
                rot[0], rot[1], rot[2],
                visible,
                List.copyOf(ownQuads),
                List.copyOf(childNodes)
        );
    }

    // ==================== ANIMATIONS ====================

    private static List<BbModel.BbAnimation> parseAnimations(JsonObject root) {
        if (!root.has("animations") || !root.get("animations").isJsonArray()) {
            return List.of();
        }
        List<BbModel.BbAnimation> out = new ArrayList<>();
        for (JsonElement ae : root.getAsJsonArray("animations")) {
            if (!ae.isJsonObject()) continue;
            JsonObject a = ae.getAsJsonObject();
            String name = str(a, "name", "animation");
            String loopRaw = str(a, "loop", "once").toLowerCase(Locale.ROOT);
            BbModel.LoopMode loopMode = switch (loopRaw) {
                case "loop", "true" -> BbModel.LoopMode.LOOP;
                case "hold" -> BbModel.LoopMode.HOLD;
                default -> BbModel.LoopMode.ONCE;
            };
            float length = Math.max(0.0F, flt(a, "length", 0.0F));
            boolean overrideVanilla = bool(a, "override", false);

            Map<String, BbModel.BoneChannel> byUuid = new HashMap<>();
            Map<String, BbModel.BoneChannel> byName = new HashMap<>();

            if (a.has("animators") && a.get("animators").isJsonObject()) {
                JsonObject animators = a.getAsJsonObject("animators");
                for (String boneUuid : animators.keySet()) {
                    JsonElement anEl = animators.get(boneUuid);
                    if (!anEl.isJsonObject()) continue;
                    JsonObject anObj = anEl.getAsJsonObject();
                    String type = str(anObj, "type", "bone");
                    if (!"bone".equalsIgnoreCase(type)) continue;
                    String boneName = str(anObj, "name", "");

                    List<BbModel.Keyframe> rotKfs = new ArrayList<>();
                    List<BbModel.Keyframe> posKfs = new ArrayList<>();
                    List<BbModel.Keyframe> scaleKfs = new ArrayList<>();

                    if (anObj.has("keyframes") && anObj.get("keyframes").isJsonArray()) {
                        for (JsonElement ke : anObj.getAsJsonArray("keyframes")) {
                            if (!ke.isJsonObject()) continue;
                            JsonObject ko = ke.getAsJsonObject();
                            String channel = str(ko, "channel", "").toLowerCase(Locale.ROOT);
                            float time = Math.max(0.0F, flt(ko, "time", 0.0F));
                            if (time > length) length = time;

                            String interpStr = str(ko, "interpolation", "linear").toLowerCase(Locale.ROOT);
                            BbModel.InterpMode interp = switch (interpStr) {
                                case "catmullrom", "smooth" -> BbModel.InterpMode.CATMULLROM;
                                case "bezier" -> BbModel.InterpMode.BEZIER;
                                case "step" -> BbModel.InterpMode.STEP;
                                default -> BbModel.InterpMode.LINEAR;
                            };

                            float defVal = "scale".equals(channel) ? 1.0F : 0.0F;
                            MolangEvaluator.Expr ex = MolangEvaluator.constant(defVal);
                            MolangEvaluator.Expr ey = MolangEvaluator.constant(defVal);
                            MolangEvaluator.Expr ez = MolangEvaluator.constant(defVal);

                            if (ko.has("data_points") && ko.get("data_points").isJsonArray()) {
                                JsonArray dp = ko.getAsJsonArray("data_points");
                                if (!dp.isEmpty() && dp.get(0).isJsonObject()) {
                                    JsonObject pt = dp.get(0).getAsJsonObject();
                                    ex = parseMolangField(pt.get("x"), defVal);
                                    ey = parseMolangField(pt.get("y"), defVal);
                                    ez = parseMolangField(pt.get("z"), defVal);
                                }
                            }

                            float[] blt = vec3(ko, "bezier_left_time", -0.1F, -0.1F, -0.1F);
                            float[] blv = vec3(ko, "bezier_left_value", 0.0F, 0.0F, 0.0F);
                            float[] brt = vec3(ko, "bezier_right_time", 0.1F, 0.1F, 0.1F);
                            float[] brv = vec3(ko, "bezier_right_value", 0.0F, 0.0F, 0.0F);

                            BbModel.Keyframe kf = new BbModel.Keyframe(
                                    time, ex, ey, ez, interp,
                                    blt[0], blt[1], blt[2],
                                    blv[0], blv[1], blv[2],
                                    brt[0], brt[1], brt[2],
                                    brv[0], brv[1], brv[2]
                            );
                            switch (channel) {
                                case "rotation" -> rotKfs.add(kf);
                                case "position" -> posKfs.add(kf);
                                case "scale" -> scaleKfs.add(kf);
                                default -> {}
                            }
                        }
                    }

                    rotKfs.sort(Comparator.comparingDouble(BbModel.Keyframe::timeSec));
                    posKfs.sort(Comparator.comparingDouble(BbModel.Keyframe::timeSec));
                    scaleKfs.sort(Comparator.comparingDouble(BbModel.Keyframe::timeSec));

                    BbModel.BoneChannel ch = new BbModel.BoneChannel(
                            boneUuid,
                            boneName,
                            List.copyOf(rotKfs),
                            List.copyOf(posKfs),
                            List.copyOf(scaleKfs)
                    );
                    byUuid.put(boneUuid, ch);
                    if (!boneName.isBlank()) {
                        byName.put(boneName.toLowerCase(Locale.ROOT), ch);
                    }
                }
            }

            out.add(new BbModel.BbAnimation(
                    name,
                    loopMode,
                    length,
                    overrideVanilla,
                    Map.copyOf(byUuid),
                    Map.copyOf(byName)
            ));
        }
        return List.copyOf(out);
    }

    private static MolangEvaluator.Expr parseMolangField(JsonElement el, float defVal) {
        if (el == null || el.isJsonNull()) return MolangEvaluator.constant(defVal);
        if (el.isJsonPrimitive()) {
            if (el.getAsJsonPrimitive().isNumber()) {
                return MolangEvaluator.constant(el.getAsFloat());
            }
            return MolangEvaluator.compile(el.getAsString(), defVal);
        }
        return MolangEvaluator.constant(defVal);
    }

    // ==================== HELPERS ====================

    private static int findFirstNonEmissiveTex(List<BbModel.BbTexture> textures) {
        for (BbModel.BbTexture t : textures) {
            if (!t.emissiveOnly()) return t.index();
        }
        return textures.isEmpty() ? -1 : 0;
    }

    private static int resolveTextureIndex(JsonElement texEl, List<BbModel.BbTexture> textures, int fallback) {
        if (texEl == null || texEl.isJsonNull()) return fallback;
        if (texEl.isJsonPrimitive()) {
            if (texEl.getAsJsonPrimitive().isNumber()) {
                int idx = texEl.getAsInt();
                if (idx >= 0 && idx < textures.size()) return idx;
            } else {
                String raw = texEl.getAsString();
                try {
                    int idx = Integer.parseInt(raw);
                    if (idx >= 0 && idx < textures.size()) return idx;
                } catch (NumberFormatException ignored) {
                }
                for (BbModel.BbTexture t : textures) {
                    if (raw.equals(t.id()) || raw.equalsIgnoreCase(t.name())) return t.index();
                }
            }
        }
        return fallback;
    }

    private static void setVerts(
            float[] dst,
            float x0, float y0, float z0,
            float x1, float y1, float z1,
            float x2, float y2, float z2,
            float x3, float y3, float z3
    ) {
        dst[0] = x0; dst[1] = y0; dst[2] = z0;
        dst[3] = x1; dst[4] = y1; dst[5] = z1;
        dst[6] = x2; dst[7] = y2; dst[8] = z2;
        dst[9] = x3; dst[10] = y3; dst[11] = z3;
    }

    private static String str(JsonObject obj, String key, String def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try {
            return obj.get(key).getAsString();
        } catch (Throwable ignored) {
            return def;
        }
    }

    private static boolean bool(JsonObject obj, String key, boolean def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try {
            return obj.get(key).getAsBoolean();
        } catch (Throwable ignored) {
            return def;
        }
    }

    private static int integer(JsonObject obj, String key, int def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try {
            return obj.get(key).getAsInt();
        } catch (Throwable ignored) {
            return def;
        }
    }

    private static float flt(JsonObject obj, String key, float def) {
        if (!obj.has(key) || obj.get(key).isJsonNull()) return def;
        try {
            return obj.get(key).getAsFloat();
        } catch (Throwable ignored) {
            return def;
        }
    }

    private static float fltEl(JsonElement el, float def) {
        if (el == null || el.isJsonNull()) return def;
        try {
            return el.getAsFloat();
        } catch (Throwable ignored) {
            return def;
        }
    }

    private static float[] vec2(JsonObject obj, String key, float d0, float d1) {
        float[] out = { d0, d1 };
        if (obj.has(key) && obj.get(key).isJsonArray()) {
            JsonArray a = obj.getAsJsonArray(key);
            if (a.size() >= 1) out[0] = fltEl(a.get(0), d0);
            if (a.size() >= 2) out[1] = fltEl(a.get(1), d1);
        }
        return out;
    }

    private static float[] vec3(JsonObject obj, String key, float d0, float d1, float d2) {
        float[] out = { d0, d1, d2 };
        if (obj.has(key) && obj.get(key).isJsonArray()) {
            JsonArray a = obj.getAsJsonArray(key);
            if (a.size() >= 1) out[0] = fltEl(a.get(0), d0);
            if (a.size() >= 2) out[1] = fltEl(a.get(1), d1);
            if (a.size() >= 3) out[2] = fltEl(a.get(2), d2);
        }
        return out;
    }

    private static float[] vec4(JsonObject obj, String key, float d0, float d1, float d2, float d3) {
        float[] out = { d0, d1, d2, d3 };
        if (obj.has(key) && obj.get(key).isJsonArray()) {
            JsonArray a = obj.getAsJsonArray(key);
            if (a.size() >= 1) out[0] = fltEl(a.get(0), d0);
            if (a.size() >= 2) out[1] = fltEl(a.get(1), d1);
            if (a.size() >= 3) out[2] = fltEl(a.get(2), d2);
            if (a.size() >= 4) out[3] = fltEl(a.get(3), d3);
        }
        return out;
    }
}
