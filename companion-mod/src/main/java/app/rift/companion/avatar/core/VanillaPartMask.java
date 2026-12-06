package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;

/**
 * Immutable bitmask specifying which vanilla Minecraft player parts are hidden
 * when rendering a custom Blockbench model or cosmetic.
 */
public final class VanillaPartMask {
    public enum Part {
        HEAD(1 << 0, "head"),
        HAT(1 << 1, "hat"),
        BODY(1 << 2, "body"),
        JACKET(1 << 3, "jacket"),
        RIGHT_ARM(1 << 4, "right_arm"),
        RIGHT_SLEEVE(1 << 5, "right_sleeve"),
        LEFT_ARM(1 << 6, "left_arm"),
        LEFT_SLEEVE(1 << 7, "left_sleeve"),
        RIGHT_LEG(1 << 8, "right_leg"),
        RIGHT_PANTS(1 << 9, "right_pants"),
        LEFT_LEG(1 << 10, "left_leg"),
        LEFT_PANTS(1 << 11, "left_pants"),
        CAPE(1 << 12, "cape"),
        ELYTRA(1 << 13, "elytra"),
        ARMOR(1 << 14, "armor");

        public final int bit;
        public final String id;

        Part(int bit, String id) {
            this.bit = bit;
            this.id = id;
        }
    }

    public static final int ALL_BODY_BITS =
            Part.HEAD.bit | Part.HAT.bit
            | Part.BODY.bit | Part.JACKET.bit
            | Part.RIGHT_ARM.bit | Part.RIGHT_SLEEVE.bit
            | Part.LEFT_ARM.bit | Part.LEFT_SLEEVE.bit
            | Part.RIGHT_LEG.bit | Part.RIGHT_PANTS.bit
            | Part.LEFT_LEG.bit | Part.LEFT_PANTS.bit;

    public static final int ALL_OUTER_BITS =
            Part.HAT.bit | Part.JACKET.bit
            | Part.RIGHT_SLEEVE.bit | Part.LEFT_SLEEVE.bit
            | Part.RIGHT_PANTS.bit | Part.LEFT_PANTS.bit;

    public static final int ALL_BITS =
            ALL_BODY_BITS | Part.CAPE.bit | Part.ELYTRA.bit | Part.ARMOR.bit;

    public static final VanillaPartMask NONE = new VanillaPartMask(0);
    public static final VanillaPartMask ALL_BODY = new VanillaPartMask(ALL_BODY_BITS);
    public static final VanillaPartMask ALL = new VanillaPartMask(ALL_BITS);

    private final int bits;

    public VanillaPartMask(int bits) {
        this.bits = bits & ALL_BITS;
    }

    public int bits() {
        return bits;
    }

    public boolean isEmpty() {
        return bits == 0;
    }

    public boolean isHidden(Part part) {
        return (bits & part.bit) != 0;
    }

    public boolean hideHead()        { return isHidden(Part.HEAD); }
    public boolean hideHat()         { return isHidden(Part.HAT); }
    public boolean hideBody()        { return isHidden(Part.BODY); }
    public boolean hideJacket()      { return isHidden(Part.JACKET); }
    public boolean hideRightArm()    { return isHidden(Part.RIGHT_ARM); }
    public boolean hideRightSleeve() { return isHidden(Part.RIGHT_SLEEVE); }
    public boolean hideLeftArm()     { return isHidden(Part.LEFT_ARM); }
    public boolean hideLeftSleeve()  { return isHidden(Part.LEFT_SLEEVE); }
    public boolean hideRightLeg()    { return isHidden(Part.RIGHT_LEG); }
    public boolean hideRightPants()  { return isHidden(Part.RIGHT_PANTS); }
    public boolean hideLeftLeg()     { return isHidden(Part.LEFT_LEG); }
    public boolean hideLeftPants()   { return isHidden(Part.LEFT_PANTS); }
    public boolean hideCape()        { return isHidden(Part.CAPE); }
    public boolean hideElytra()      { return isHidden(Part.ELYTRA); }
    public boolean hideArmor()       { return isHidden(Part.ARMOR); }

    public boolean hidesAllBody() {
        return (bits & ALL_BODY_BITS) == ALL_BODY_BITS;
    }

    public boolean hidesOuterLayer() {
        return (bits & ALL_OUTER_BITS) == ALL_OUTER_BITS;
    }

    public VanillaPartMask with(Part part, boolean hidden) {
        int next = hidden ? (bits | part.bit) : (bits & ~part.bit);
        return next == bits ? this : new VanillaPartMask(next);
    }

    public VanillaPartMask withBits(int maskBits, boolean hidden) {
        int next = hidden ? (bits | (maskBits & ALL_BITS)) : (bits & ~maskBits);
        return next == bits ? this : new VanillaPartMask(next);
    }

    public VanillaPartMask toggle(Part part) {
        return new VanillaPartMask(bits ^ part.bit);
    }

    public VanillaPartMask or(VanillaPartMask other) {
        if (other == null || other.bits == 0) return this;
        return new VanillaPartMask(this.bits | other.bits);
    }

    /** Parses string identifiers like ["all"], ["head", "hat", "armor"], ["arms", "legs", "outer"]. */
    public static VanillaPartMask fromNames(Collection<String> names) {
        if (names == null || names.isEmpty()) return NONE;
        int acc = 0;
        for (String raw : names) {
            if (raw == null) continue;
            String k = raw.trim().toLowerCase(Locale.ROOT).replace("-", "_").replace(" ", "_");
            switch (k) {
                case "all", "vanilla", "player" -> acc |= ALL_BITS;
                case "all_body", "model", "skin" -> acc |= ALL_BODY_BITS;
                case "outer", "overlay", "layers" -> acc |= ALL_OUTER_BITS;
                case "head" -> acc |= Part.HEAD.bit | Part.HAT.bit;
                case "head_inner" -> acc |= Part.HEAD.bit;
                case "hat", "head_outer" -> acc |= Part.HAT.bit;
                case "body", "torso" -> acc |= Part.BODY.bit | Part.JACKET.bit;
                case "body_inner" -> acc |= Part.BODY.bit;
                case "jacket", "body_outer" -> acc |= Part.JACKET.bit;
                case "arms" -> acc |= Part.RIGHT_ARM.bit | Part.RIGHT_SLEEVE.bit | Part.LEFT_ARM.bit | Part.LEFT_SLEEVE.bit;
                case "right_arm", "rightarm" -> acc |= Part.RIGHT_ARM.bit | Part.RIGHT_SLEEVE.bit;
                case "right_arm_inner" -> acc |= Part.RIGHT_ARM.bit;
                case "right_sleeve", "rightsleeve" -> acc |= Part.RIGHT_SLEEVE.bit;
                case "left_arm", "leftarm" -> acc |= Part.LEFT_ARM.bit | Part.LEFT_SLEEVE.bit;
                case "left_arm_inner" -> acc |= Part.LEFT_ARM.bit;
                case "left_sleeve", "leftsleeve" -> acc |= Part.LEFT_SLEEVE.bit;
                case "legs" -> acc |= Part.RIGHT_LEG.bit | Part.RIGHT_PANTS.bit | Part.LEFT_LEG.bit | Part.LEFT_PANTS.bit;
                case "right_leg", "rightleg" -> acc |= Part.RIGHT_LEG.bit | Part.RIGHT_PANTS.bit;
                case "right_leg_inner" -> acc |= Part.RIGHT_LEG.bit;
                case "right_pants", "rightpants" -> acc |= Part.RIGHT_PANTS.bit;
                case "left_leg", "leftleg" -> acc |= Part.LEFT_LEG.bit | Part.LEFT_PANTS.bit;
                case "left_leg_inner" -> acc |= Part.LEFT_LEG.bit;
                case "left_pants", "leftpants" -> acc |= Part.LEFT_PANTS.bit;
                case "cape", "cloak" -> acc |= Part.CAPE.bit;
                case "elytra", "wings" -> acc |= Part.ELYTRA.bit;
                case "armor" -> acc |= Part.ARMOR.bit;
                default -> {}
            }
        }
        return new VanillaPartMask(acc);
    }

    public List<String> toNames() {
        List<String> out = new ArrayList<>();
        for (Part p : Part.values()) {
            if (isHidden(p)) out.add(p.id);
        }
        return out;
    }

    @Override
    public boolean equals(Object obj) {
        return obj instanceof VanillaPartMask other && other.bits == this.bits;
    }

    @Override
    public int hashCode() {
        return bits;
    }
}
