package app.rift.companion.avatar.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.EnumSet;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Pure-Java bone mask used to restrict animation layers, emotes, or reactive triggers
 * to specific subsets of bones (e.g. upper-body wave while running).
 */
public final class BoneMask {
    public static final BoneMask ALL = new BoneMask(Set.of(), Set.of(), EnumSet.noneOf(VanillaBone.class), EnumSet.noneOf(VanillaBone.class));

    public static final BoneMask UPPER_BODY = new BoneMask(
            Set.of(),
            Set.of(),
            EnumSet.of(
                    VanillaBone.HEAD,
                    VanillaBone.BODY,
                    VanillaBone.RIGHT_ARM,
                    VanillaBone.LEFT_ARM,
                    VanillaBone.CAPE,
                    VanillaBone.LEFT_ELYTRA,
                    VanillaBone.RIGHT_ELYTRA,
                    VanillaBone.RIGHT_ITEM_PIVOT,
                    VanillaBone.LEFT_ITEM_PIVOT
            ),
            EnumSet.noneOf(VanillaBone.class)
    );

    public static final BoneMask ARMS = new BoneMask(
            Set.of(),
            Set.of(),
            EnumSet.of(
                    VanillaBone.RIGHT_ARM,
                    VanillaBone.LEFT_ARM,
                    VanillaBone.RIGHT_ITEM_PIVOT,
                    VanillaBone.LEFT_ITEM_PIVOT
            ),
            EnumSet.noneOf(VanillaBone.class)
    );

    public static final BoneMask RIGHT_ARM_AND_HEAD = new BoneMask(
            Set.of(),
            Set.of(),
            EnumSet.of(VanillaBone.HEAD, VanillaBone.RIGHT_ARM, VanillaBone.RIGHT_ITEM_PIVOT),
            EnumSet.noneOf(VanillaBone.class)
    );

    public static final BoneMask HEAD_ONLY = new BoneMask(
            Set.of(),
            Set.of(),
            EnumSet.of(VanillaBone.HEAD),
            EnumSet.noneOf(VanillaBone.class)
    );

    private final Set<String> includeNamesLower;
    private final Set<String> excludeNamesLower;
    private final Set<VanillaBone> includeVanilla;
    private final Set<VanillaBone> excludeVanilla;
    private final boolean hasIncludes;

    public BoneMask(
            Set<String> includeNamesLower,
            Set<String> excludeNamesLower,
            Set<VanillaBone> includeVanilla,
            Set<VanillaBone> excludeVanilla
    ) {
        this.includeNamesLower = Set.copyOf(includeNamesLower);
        this.excludeNamesLower = Set.copyOf(excludeNamesLower);
        this.includeVanilla = includeVanilla.isEmpty() ? EnumSet.noneOf(VanillaBone.class) : EnumSet.copyOf(includeVanilla);
        this.excludeVanilla = excludeVanilla.isEmpty() ? EnumSet.noneOf(VanillaBone.class) : EnumSet.copyOf(excludeVanilla);
        this.hasIncludes = !this.includeNamesLower.isEmpty() || !this.includeVanilla.isEmpty();
    }

    public boolean isAll() {
        return !hasIncludes && excludeNamesLower.isEmpty() && excludeVanilla.isEmpty();
    }

    /**
     * Checks whether a bone (given its own name and its owning/inherited {@link VanillaBone})
     * is affected by this mask.
     */
    public boolean matches(String boneName, VanillaBone activeVanillaBone) {
        String lower = boneName != null ? boneName.toLowerCase(Locale.ROOT) : "";
        if (!lower.isEmpty() && excludeNamesLower.contains(lower)) return false;
        if (activeVanillaBone != null && excludeVanilla.contains(activeVanillaBone)) return false;

        if (!hasIncludes) return true;
        if (!lower.isEmpty() && includeNamesLower.contains(lower)) return true;
        return activeVanillaBone != null && includeVanilla.contains(activeVanillaBone);
    }

    public boolean matchesVanilla(VanillaBone bone) {
        if (bone == null) return !hasIncludes;
        if (excludeVanilla.contains(bone)) return false;
        if (!hasIncludes) return true;
        return includeVanilla.contains(bone);
    }

    /**
     * Parses a mask from JSON:
     * - String preset: {@code "all"}, {@code "full_body"}, {@code "upper_body"}, {@code "arms"}, {@code "right_arm_head"}, {@code "head"}
     * - Array of bone/vanilla names: {@code ["Head", "RightArm", "EarLeft"]}
     * - Object: {@code { "include": [...], "exclude": [...] }}
     */
    public static BoneMask parseJson(JsonElement el) {
        if (el == null || el.isJsonNull()) return ALL;
        if (el.isJsonPrimitive()) {
            String s = el.getAsString().trim().toLowerCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
            return switch (s) {
                case "", "all", "full", "full_body" -> ALL;
                case "upper", "upper_body", "torso_up" -> UPPER_BODY;
                case "arms", "hands" -> ARMS;
                case "right_arm_head", "wave" -> RIGHT_ARM_AND_HEAD;
                case "head", "face" -> HEAD_ONLY;
                default -> {
                    Set<String> incNames = new HashSet<>();
                    Set<VanillaBone> incVanilla = EnumSet.noneOf(VanillaBone.class);
                    addEntry(s, incNames, incVanilla);
                    yield new BoneMask(incNames, Set.of(), incVanilla, EnumSet.noneOf(VanillaBone.class));
                }
            };
        }
        Set<String> incNames = new HashSet<>();
        Set<String> excNames = new HashSet<>();
        Set<VanillaBone> incVanilla = EnumSet.noneOf(VanillaBone.class);
        Set<VanillaBone> excVanilla = EnumSet.noneOf(VanillaBone.class);

        if (el.isJsonArray()) {
            readList(el.getAsJsonArray(), incNames, incVanilla);
            return new BoneMask(incNames, excNames, incVanilla, excVanilla);
        }
        if (el.isJsonObject()) {
            JsonObject obj = el.getAsJsonObject();
            if (obj.has("preset") && obj.get("preset").isJsonPrimitive()) {
                BoneMask base = parseJson(obj.get("preset"));
                incNames.addAll(base.includeNamesLower);
                incVanilla.addAll(base.includeVanilla);
                excNames.addAll(base.excludeNamesLower);
                excVanilla.addAll(base.excludeVanilla);
            }
            if (obj.has("include") && obj.get("include").isJsonArray()) {
                readList(obj.getAsJsonArray("include"), incNames, incVanilla);
            }
            if (obj.has("exclude") && obj.get("exclude").isJsonArray()) {
                readList(obj.getAsJsonArray("exclude"), excNames, excVanilla);
            }
            return new BoneMask(incNames, excNames, incVanilla, excVanilla);
        }
        return ALL;
    }

    private static void readList(JsonArray arr, Set<String> names, Set<VanillaBone> vanilla) {
        for (JsonElement e : arr) {
            if (e.isJsonPrimitive()) {
                addEntry(e.getAsString(), names, vanilla);
            }
        }
    }

    private static void addEntry(String raw, Set<String> names, Set<VanillaBone> vanilla) {
        if (raw == null || raw.isBlank()) return;
        String clean = raw.trim();
        VanillaBone vb = VanillaBone.matchGroupName(clean);
        if (vb != null) {
            vanilla.add(vb);
        }
        names.add(clean.toLowerCase(Locale.ROOT));
    }
}
