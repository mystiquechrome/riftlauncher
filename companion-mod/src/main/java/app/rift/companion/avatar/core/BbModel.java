package app.rift.companion.avatar.core;

import java.util.List;
import java.util.Map;

/**
 * Compiled, platform-independent representation of a Blockbench {@code .bbmodel}.
 * <p>
 * All coordinates and normals are stored in Blockbench's right-handed Y-up pixel space
 * (16 pixels = 1 block, feet at Y=0, neck at Y=24, head top at Y=32, -Z = front/face).
 */
public final class BbModel {
    public record BbTexture(
            int index,
            String id,
            String name,
            int uvWidth,
            int uvHeight,
            byte[] pngBytes,
            String externalPath,
            boolean playerSkin,
            boolean emissiveOnly,
            int pairedEmissiveIndex
    ) {
        public boolean hasEmbeddedPng() {
            return pngBytes != null && pngBytes.length > 0;
        }
    }

    /**
     * Pre-compiled quad (triangles are encoded with v3 == v2) in Blockbench pixel coordinates
     * local to its owning {@link BbNode} (pre-baked with cube/mesh origin, rotation, and inflate).
     */
    public record CompiledQuad(
            float x0, float y0, float z0, float u0, float v0,
            float x1, float y1, float z1, float u1, float v1,
            float x2, float y2, float z2, float u2, float v2,
            float x3, float y3, float z3, float u3, float v3,
            float nx, float ny, float nz,
            int textureIndex,
            boolean shade
    ) {}

    /**
     * Recursive skeletal node (Blockbench group / bone).
     */
    public record BbNode(
            String uuid,
            String name,
            VanillaBone vanillaBone,
            float pivotX,
            float pivotY,
            float pivotZ,
            float rotX,
            float rotY,
            float rotZ,
            boolean visible,
            List<CompiledQuad> quads,
            List<BbNode> children
    ) {}

    public enum LoopMode {
        LOOP,
        HOLD,
        ONCE
    }

    public enum InterpMode {
        LINEAR,
        CATMULLROM,
        BEZIER,
        STEP
    }

    public record Keyframe(
            float timeSec,
            MolangEvaluator.Expr x,
            MolangEvaluator.Expr y,
            MolangEvaluator.Expr z,
            InterpMode interp,
            float bezLeftTimeX, float bezLeftTimeY, float bezLeftTimeZ,
            float bezLeftValX,  float bezLeftValY,  float bezLeftValZ,
            float bezRightTimeX, float bezRightTimeY, float bezRightTimeZ,
            float bezRightValX,  float bezRightValY,  float bezRightValZ
    ) {}

    public record BoneChannel(
            String boneUuid,
            String boneName,
            List<Keyframe> rotation,
            List<Keyframe> position,
            List<Keyframe> scale
    ) {}

    public record BbAnimation(
            String name,
            LoopMode loopMode,
            float lengthSec,
            boolean overrideVanilla,
            Map<String, BoneChannel> channelsByUuid,
            Map<String, BoneChannel> channelsByNameLower
    ) {}

    public record Stats(
            int cubeCount,
            int meshCount,
            int quadCount,
            int boneCount,
            int animationCount,
            int textureCount
    ) {}

    private final String name;
    private final int resolutionWidth;
    private final int resolutionHeight;
    private final List<BbTexture> textures;
    private final List<BbNode> roots;
    private final List<BbAnimation> animations;
    private final Stats stats;
    private final boolean hasVanillaBoneBindings;

    public BbModel(
            String name,
            int resolutionWidth,
            int resolutionHeight,
            List<BbTexture> textures,
            List<BbNode> roots,
            List<BbAnimation> animations,
            Stats stats,
            boolean hasVanillaBoneBindings
    ) {
        this.name = name;
        this.resolutionWidth = resolutionWidth;
        this.resolutionHeight = resolutionHeight;
        this.textures = List.copyOf(textures);
        this.roots = List.copyOf(roots);
        this.animations = List.copyOf(animations);
        this.stats = stats;
        this.hasVanillaBoneBindings = hasVanillaBoneBindings;
    }

    public String name() { return name; }
    public int resolutionWidth() { return resolutionWidth; }
    public int resolutionHeight() { return resolutionHeight; }
    public List<BbTexture> textures() { return textures; }
    public List<BbNode> roots() { return roots; }
    public List<BbAnimation> animations() { return animations; }
    public Stats stats() { return stats; }
    public boolean hasVanillaBoneBindings() { return hasVanillaBoneBindings; }

    public BbAnimation findAnimation(String animName) {
        if (animName == null || animName.isBlank()) return null;
        for (BbAnimation a : animations) {
            if (a.name().equalsIgnoreCase(animName)) return a;
        }
        return null;
    }
}
