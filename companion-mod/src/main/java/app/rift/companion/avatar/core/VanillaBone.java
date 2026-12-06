package app.rift.companion.avatar.core;

import java.util.Locale;

/**
 * Figura-compatible vanilla Minecraft player bone bindings.
 * <p>
 * Each bone specifies its exact rest pivot in Blockbench player coordinates
 * (Y-up, feet at Y=0, neck at Y=24, head top at Y=32, -Z = front/face).
 */
public enum VanillaBone {
    /** Player root anchored at feet (0, 0, 0). Follows player body yaw, not head pitch. */
    ROOT(0.0F, 0.0F, 0.0F, 0.0F, 0.0F, 0.0F),
    /** Player head anchored at neck (0, 24, 0). */
    HEAD(0.0F, 24.0F, 0.0F, 0.0F, 24.0F, 0.0F),
    /** Player torso anchored at upper chest/neck (0, 24, 0). */
    BODY(0.0F, 24.0F, 0.0F, 0.0F, 24.0F, 0.0F),
    /** Player right arm anchored at right shoulder (-5, 22, 0) classic or (-5, 21.5, 0) slim. */
    RIGHT_ARM(-5.0F, 22.0F, 0.0F, -5.0F, 21.5F, 0.0F),
    /** Player left arm anchored at left shoulder (+5, 22, 0) classic or (+5, 21.5, 0) slim. */
    LEFT_ARM(5.0F, 22.0F, 0.0F, 5.0F, 21.5F, 0.0F),
    /** Player right leg anchored at right hip (-1.9, 12, 0). */
    RIGHT_LEG(-1.9F, 12.0F, 0.0F, -1.9F, 12.0F, 0.0F),
    /** Player left leg anchored at left hip (+1.9, 12, 0). */
    LEFT_LEG(1.9F, 12.0F, 0.0F, 1.9F, 12.0F, 0.0F),
    /** Cape attachment anchored at upper back (0, 24, 2). */
    CAPE(0.0F, 24.0F, 2.0F, 0.0F, 24.0F, 2.0F),
    /** Left elytra wing anchored at upper-left back (5, 24, 2). */
    LEFT_ELYTRA(5.0F, 24.0F, 2.0F, 5.0F, 24.0F, 2.0F),
    /** Right elytra wing anchored at upper-right back (-5, 24, 2). */
    RIGHT_ELYTRA(-5.0F, 24.0F, 2.0F, -5.0F, 24.0F, 2.0F),
    /** Right hand item pivot (-6, 14, -2). */
    RIGHT_ITEM_PIVOT(-6.0F, 14.0F, -2.0F, -5.5F, 14.0F, -2.0F),
    /** Left hand item pivot (+6, 14, -2). */
    LEFT_ITEM_PIVOT(6.0F, 14.0F, -2.0F, 5.5F, 14.0F, -2.0F);

    private final float pivotX;
    private final float pivotY;
    private final float pivotZ;
    private final float slimPivotX;
    private final float slimPivotY;
    private final float slimPivotZ;

    VanillaBone(float px, float py, float pz, float spx, float spy, float spz) {
        this.pivotX = px;
        this.pivotY = py;
        this.pivotZ = pz;
        this.slimPivotX = spx;
        this.slimPivotY = spy;
        this.slimPivotZ = spz;
    }

    public float pivotX(boolean slim) {
        return slim ? slimPivotX : pivotX;
    }

    public float pivotY(boolean slim) {
        return slim ? slimPivotY : pivotY;
    }

    public float pivotZ(boolean slim) {
        return slim ? slimPivotZ : pivotZ;
    }

    /**
     * Resolves Figura-style Blockbench group names to a vanilla player bone binding.
     * Supports standard Figura keywords (e.g. {@code Head}, {@code Body}, {@code RightArm},
     * {@code LeftArm}, {@code RightLeg}, {@code LeftLeg}, {@code Cape}, {@code World},
     * {@code LeftElytra}, {@code RightElytra}, {@code RightItemPivot}, {@code LeftItemPivot})
     * as well as underscore/camel variants and common prefixes/suffixes (like {@code Head_Ears} or {@code Hat}).
     *
     * @return matched {@link VanillaBone}, or {@code null} if this group is a normal child bone.
     */
    public static VanillaBone matchGroupName(String rawName) {
        if (rawName == null || rawName.isBlank()) return null;
        String clean = rawName.trim();
        // Normalize separators & case: "Right_Arm" -> "rightarm"
        String norm = clean.toLowerCase(Locale.ROOT)
                .replace("_", "")
                .replace("-", "")
                .replace(" ", "");

        // Exact Figura / Bedrock / Minecraft bone names first
        return switch (norm) {
            case "head", "helmet", "skull", "headpivot", "hat" -> HEAD;
            case "body", "torso", "chest", "chestplate", "jacket", "bodypivot" -> BODY;
            case "rightarm", "rarm", "rightsleeve", "armright" -> RIGHT_ARM;
            case "leftarm", "larm", "leftsleeve", "armleft" -> LEFT_ARM;
            case "rightleg", "rleg", "rightpants", "legright", "rightboot" -> RIGHT_LEG;
            case "leftleg", "lleg", "leftpants", "legleft", "leftboot" -> LEFT_LEG;
            case "cape", "cloak" -> CAPE;
            case "leftelytra", "elytraleft", "leftwing" -> LEFT_ELYTRA;
            case "rightelytra", "elytraright", "rightwing" -> RIGHT_ELYTRA;
            case "rightitempivot", "rightitem", "righthand" -> RIGHT_ITEM_PIVOT;
            case "leftitempivot", "leftitem", "lefthand" -> LEFT_ITEM_PIVOT;
            case "root", "world", "player", "base", "model" -> ROOT;
            default -> matchByPrefix(clean);
        };
    }

    private static VanillaBone matchByPrefix(String clean) {
        // Figura also supports keyword prefixes/suffixes like "HeadCosmetic", "Body_Wings", "RightArmPivot"
        String lower = clean.toLowerCase(Locale.ROOT);
        if (lower.startsWith("head_") || lower.startsWith("head.")) return HEAD;
        if (lower.startsWith("body_") || lower.startsWith("body.") || lower.startsWith("torso_")) return BODY;
        if (lower.startsWith("rightarm_") || lower.startsWith("right_arm_")) return RIGHT_ARM;
        if (lower.startsWith("leftarm_") || lower.startsWith("left_arm_")) return LEFT_ARM;
        if (lower.startsWith("rightleg_") || lower.startsWith("right_leg_")) return RIGHT_LEG;
        if (lower.startsWith("leftleg_") || lower.startsWith("left_leg_")) return LEFT_LEG;
        if (lower.startsWith("cape_")) return CAPE;
        if (lower.startsWith("world_") || lower.startsWith("root_")) return ROOT;
        return null;
    }

    /** Maps a cosmetic slot string to its natural default vanilla bone if the model has no explicit bone group. */
    public static VanillaBone defaultForSlot(String slot) {
        if (slot == null) return HEAD;
        return switch (slot.trim().toLowerCase(Locale.ROOT)) {
            case "hat", "ears", "face", "head", "glasses", "horns", "halo" -> HEAD;
            case "back", "wings", "tail", "cape", "body", "backpack" -> BODY;
            case "shoulder", "pet" -> BODY;
            case "right_arm", "right_hand", "weapon" -> RIGHT_ARM;
            case "left_arm", "left_hand", "shield" -> LEFT_ARM;
            case "aura", "ground", "root", "feet" -> ROOT;
            default -> BODY;
        };
    }
}
