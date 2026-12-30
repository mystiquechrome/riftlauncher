package app.rift.companion.avatar.core;

import java.nio.file.Path;
import java.util.EnumSet;
import java.util.Set;

/**
 * A compiled, ready-to-render Blockbench wardrobe asset (either a full custom player model override
 * or a stackable cosmetic accessory).
 */
public final class WardrobeAsset {
    public enum Kind {
        /** Full or partial player model replacement (mutually exclusive — one active at a time). */
        AVATAR,
        /** Stackable 3D accessory (multiple cosmetics can be worn simultaneously). */
        COSMETIC
    }

    private final String id;
    private final String displayName;
    private final Kind kind;
    private final String slot;
    private final BbModel model;
    private final AvatarManifest manifest;
    private final AnimationGraph resolvedGraph;
    private final VanillaPartMask defaultVanillaMask;
    private final boolean builtIn;
    private final Path sourceFile;
    private final Path assetDir;
    private final long lastModifiedMs;

    public WardrobeAsset(
            String id,
            String displayName,
            Kind kind,
            String slot,
            BbModel model,
            AvatarManifest manifest,
            boolean builtIn,
            Path sourceFile,
            Path assetDir,
            long lastModifiedMs
    ) {
        this.id = id;
        this.displayName = displayName;
        this.kind = kind;
        // A single PetRoot group opts a raw Blockbench project into the floating pet
        // preset. Explicit sidecars always win, including for downloaded cosmetics.
        boolean usePetPreset = kind == Kind.COSMETIC && (manifest == null || manifest == AvatarManifest.EMPTY)
                && model != null && model.roots().size() == 1
                && "PetRoot".equalsIgnoreCase(model.roots().getFirst().name());
        this.slot = usePetPreset ? "pet" : slot;
        this.model = model;
        this.manifest = usePetPreset ? BuiltInPresets.PET_MANIFEST
                : (manifest != null ? manifest : AvatarManifest.EMPTY);
        AnimationGraph rawGraph = this.manifest.animationGraph() != null ? this.manifest.animationGraph() : AnimationGraph.EMPTY;
        this.resolvedGraph = rawGraph.resolveForModel(model);
        this.defaultVanillaMask = computeDefaultVanillaMask(kind, model, this.manifest);
        this.builtIn = builtIn;
        this.sourceFile = sourceFile;
        this.assetDir = assetDir;
        this.lastModifiedMs = lastModifiedMs;
    }

    public String id() { return id; }
    public String displayName() { return displayName; }
    public Kind kind() { return kind; }
    public String slot() { return slot; }
    public boolean isPet() { return kind == Kind.COSMETIC && "pet".equalsIgnoreCase(slot); }
    public BbModel model() { return model; }
    public AvatarManifest manifest() { return manifest; }
    public AnimationGraph resolvedGraph() { return resolvedGraph; }
    public VanillaPartMask defaultVanillaMask() { return defaultVanillaMask; }
    public boolean builtIn() { return builtIn; }
    public Path sourceFile() { return sourceFile; }
    public Path assetDir() { return assetDir; }
    public long lastModifiedMs() { return lastModifiedMs; }

    /**
     * Automatically infers which vanilla body parts to hide when an AVATAR model does not
     * specify {@code hideVanilla} explicitly (e.g., if the .bbmodel has Head/Body/Arms/Legs groups,
     * hide those exact vanilla parts just like Figura!).
     */
    private static VanillaPartMask computeDefaultVanillaMask(Kind kind, BbModel model, AvatarManifest manifest) {
        if (manifest.hasExplicitHideVanilla()) {
            return manifest.hideVanilla();
        }
        if (kind != Kind.AVATAR || model == null) {
            return VanillaPartMask.NONE;
        }
        Set<VanillaBone> used = EnumSet.noneOf(VanillaBone.class);
        collectUsedBones(model.roots(), used);
        if (used.isEmpty() || (used.size() == 1 && used.contains(VanillaBone.ROOT))) {
            return VanillaPartMask.ALL_BODY;
        }
        VanillaPartMask mask = VanillaPartMask.NONE;
        for (VanillaBone b : used) {
            mask = switch (b) {
                case HEAD -> mask.with(VanillaPartMask.Part.HEAD, true).with(VanillaPartMask.Part.HAT, true);
                case BODY -> mask.with(VanillaPartMask.Part.BODY, true).with(VanillaPartMask.Part.JACKET, true);
                case RIGHT_ARM -> mask.with(VanillaPartMask.Part.RIGHT_ARM, true).with(VanillaPartMask.Part.RIGHT_SLEEVE, true);
                case LEFT_ARM -> mask.with(VanillaPartMask.Part.LEFT_ARM, true).with(VanillaPartMask.Part.LEFT_SLEEVE, true);
                case RIGHT_LEG -> mask.with(VanillaPartMask.Part.RIGHT_LEG, true).with(VanillaPartMask.Part.RIGHT_PANTS, true);
                case LEFT_LEG -> mask.with(VanillaPartMask.Part.LEFT_LEG, true).with(VanillaPartMask.Part.LEFT_PANTS, true);
                case CAPE -> mask.with(VanillaPartMask.Part.CAPE, true);
                case LEFT_ELYTRA, RIGHT_ELYTRA -> mask.with(VanillaPartMask.Part.ELYTRA, true);
                default -> mask;
            };
        }
        return mask;
    }

    private static void collectUsedBones(java.util.List<BbModel.BbNode> nodes, Set<VanillaBone> out) {
        for (BbModel.BbNode n : nodes) {
            if (!n.visible()) continue;
            if (n.vanillaBone() != null && hasAnyGeometry(n)) {
                out.add(n.vanillaBone());
            }
            collectUsedBones(n.children(), out);
        }
    }

    private static boolean hasAnyGeometry(BbModel.BbNode node) {
        if (!node.quads().isEmpty()) return true;
        for (BbModel.BbNode c : node.children()) {
            if (hasAnyGeometry(c)) return true;
        }
        return false;
    }
}
