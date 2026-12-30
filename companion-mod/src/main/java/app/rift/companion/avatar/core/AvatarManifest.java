package app.rift.companion.avatar.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Optional sidecar metadata ({@code avatar.json} or {@code <name>.meta.json}) for a Blockbench asset.
 * Every field has sensible automatic defaults so raw {@code .bbmodel} files work with zero configuration.
 */
public record AvatarManifest(
        String name,
        String author,
        String description,
        String kind,            // "avatar" | "cosmetic" | "" (auto)
        String slot,            // "hat" | "ears" | "face" | "back" | "wings" | "tail" | "shoulder" | "pet" | "aura" | "other"
        String attachBone,      // optional explicit VanillaBone override
        boolean localOrigin,    // false = standard Blockbench player coords (feet=0, neck=24); true = local bone coords (0,0,0)
        float scale,
        float offsetX,
        float offsetY,
        float offsetZ,
        int tintArgb,
        VanillaPartMask hideVanilla,
        boolean hasExplicitHideVanilla,
        boolean firstPersonArm,
        AnimationGraph animationGraph,
        String wasmScriptPath
) {
    /** Backward-compatible constructor without animationGraph / wasmScriptPath. */
    public AvatarManifest(
            String name,
            String author,
            String description,
            String kind,
            String slot,
            String attachBone,
            boolean localOrigin,
            float scale,
            float offsetX,
            float offsetY,
            float offsetZ,
            int tintArgb,
            VanillaPartMask hideVanilla,
            boolean hasExplicitHideVanilla,
            boolean firstPersonArm
    ) {
        this(
                name, author, description, kind, slot, attachBone, localOrigin,
                scale, offsetX, offsetY, offsetZ, tintArgb,
                hideVanilla, hasExplicitHideVanilla, firstPersonArm,
                AnimationGraph.EMPTY, ""
        );
    }

    public static final AvatarManifest EMPTY = new AvatarManifest(
            "", "", "", "", "other", "", false,
            1.0F, 0.0F, 0.0F, 0.0F, 0xFFFFFFFF,
            VanillaPartMask.NONE, false, true,
            AnimationGraph.EMPTY, ""
    );

    public boolean hasWasmScript() {
        return wasmScriptPath != null && !wasmScriptPath.isBlank();
    }

    public VanillaBone resolveDefaultBone(WardrobeAsset.Kind resolvedKind) {
        if (attachBone != null && !attachBone.isBlank()) {
            VanillaBone b = VanillaBone.matchGroupName(attachBone);
            if (b != null) return b;
        }
        if (resolvedKind == WardrobeAsset.Kind.AVATAR) {
            return VanillaBone.ROOT;
        }
        return VanillaBone.defaultForSlot(slot);
    }

    public static AvatarManifest parseJson(String json) {
        if (json == null || json.isBlank()) return EMPTY;
        try {
            JsonObject obj = JsonParser.parseString(json).getAsJsonObject();
            String name = str(obj, "name", "");
            String author = str(obj, "author", "");
            String description = str(obj, "description", "");
            String kind = str(obj, "kind", str(obj, "type", "")).toLowerCase(Locale.ROOT);
            String slot = str(obj, "slot", "other").toLowerCase(Locale.ROOT);
            String attachBone = str(obj, "attach_bone", str(obj, "attachBone", str(obj, "bone", "")));
            String originMode = str(obj, "origin_mode", str(obj, "originMode", "player")).toLowerCase(Locale.ROOT);
            boolean localOrigin = "local".equals(originMode) || bool(obj, "local_origin", false);
            float scale = Math.clamp(flt(obj, "scale", 1.0F), 0.05F, 4.0F);
            float[] off = vec3(obj, "offset", 0.0F, 0.0F, 0.0F);
            int tint = parseTint(str(obj, "color", str(obj, "tint", "")));
            boolean fpArm = bool(obj, "first_person_arm", bool(obj, "firstPersonArm", true));

            boolean hasHide = obj.has("hide_vanilla") || obj.has("hideVanilla");
            VanillaPartMask mask = VanillaPartMask.NONE;
            JsonElement hideEl = obj.has("hide_vanilla") ? obj.get("hide_vanilla") : obj.get("hideVanilla");
            if (hideEl != null) {
                if (hideEl.isJsonPrimitive() && hideEl.getAsJsonPrimitive().isBoolean()) {
                    mask = hideEl.getAsBoolean() ? VanillaPartMask.ALL_BODY : VanillaPartMask.NONE;
                } else if (hideEl.isJsonPrimitive()) {
                    mask = VanillaPartMask.fromNames(List.of(hideEl.getAsString()));
                } else if (hideEl.isJsonArray()) {
                    List<String> names = new ArrayList<>();
                    for (JsonElement e : hideEl.getAsJsonArray()) {
                        if (e.isJsonPrimitive()) names.add(e.getAsString());
                    }
                    mask = VanillaPartMask.fromNames(names);
                }
            }

            AnimationGraph graph = AnimationGraph.parseJson(obj);
            String wasmScript = str(obj, "script", str(obj, "wasm_script", str(obj, "wasmScript", ""))).trim();

            return new AvatarManifest(
                    name, author, description, kind, slot, attachBone, localOrigin,
                    scale, off[0], off[1], off[2], tint, mask, hasHide, fpArm,
                    graph, wasmScript
            );
        } catch (Throwable ignored) {
            return EMPTY;
        }
    }

    private static int parseTint(String hex) {
        if (hex == null || hex.isBlank()) return 0xFFFFFFFF;
        String c = hex.trim();
        if (c.startsWith("#")) c = c.substring(1);
        try {
            if (c.length() == 6) return 0xFF000000 | Integer.parseInt(c, 16);
            if (c.length() == 8) return (int) Long.parseLong(c, 16);
        } catch (NumberFormatException ignored) {
        }
        return 0xFFFFFFFF;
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

    private static float[] vec3(JsonObject obj, String key, float d0, float d1, float d2) {
        float[] out = { d0, d1, d2 };
        if (obj.has(key) && obj.get(key).isJsonArray()) {
            JsonArray a = obj.getAsJsonArray(key);
            try {
                if (a.size() >= 1) out[0] = a.get(0).getAsFloat();
                if (a.size() >= 2) out[1] = a.get(1).getAsFloat();
                if (a.size() >= 3) out[2] = a.get(2).getAsFloat();
            } catch (Throwable ignored) {
            }
        }
        return out;
    }
}
