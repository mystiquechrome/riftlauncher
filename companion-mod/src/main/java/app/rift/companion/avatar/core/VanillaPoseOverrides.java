package app.rift.companion.avatar.core;

import java.util.EnumMap;
import java.util.Map;

/**
 * Per-frame evaluated animation overrides for Minecraft's vanilla humanoid skeleton
 * ({@code Head}, {@code Body}, {@code RightArm}, {@code LeftArm}, {@code RightLeg}, {@code LeftLeg}),
 * produced by {@link AvatarAnimator} in Blockbench Y-up degrees/pixels and applied by the thin
 * Minecraft {@code PlayerModelMixin}.
 */
public final class VanillaPoseOverrides {
    public static final VanillaPoseOverrides EMPTY = new VanillaPoseOverrides(Map.of());

    public record BoneOverride(
            float rotXDeg,
            float rotYDeg,
            float rotZDeg,
            float posX,
            float posY,
            float posZ,
            float scaleX,
            float scaleY,
            float scaleZ,
            float overrideWeight, // 0 = pure additive on top of vanilla; 1 = replace vanilla pose
            boolean active
    ) {
        public static final BoneOverride NONE = new BoneOverride(0, 0, 0, 0, 0, 0, 1, 1, 1, 0, false);
    }

    private final Map<VanillaBone, BoneOverride> overrides;

    public VanillaPoseOverrides(Map<VanillaBone, BoneOverride> overrides) {
        if (overrides == null || overrides.isEmpty()) {
            this.overrides = Map.of();
        } else {
            this.overrides = new EnumMap<>(overrides);
        }
    }

    public boolean isEmpty() {
        return overrides.isEmpty();
    }

    public BoneOverride get(VanillaBone bone) {
        if (bone == null || overrides.isEmpty()) return BoneOverride.NONE;
        return overrides.getOrDefault(bone, BoneOverride.NONE);
    }
}
