package app.rift.companion.avatar.core;

import java.util.Locale;

/**
 * Pure-Java trust & complexity budget system for multiplayer avatars, cosmetics, emotes, and scripts.
 * <p>
 * Protects FPS and visual comfort on crowded servers without exposing complex slider matrices:
 * - {@link Preset#OFF}: remote players always render as vanilla Minecraft skins.
 * - {@link Preset#FRIENDS_ONLY}: only Rift friends render custom models, cosmetics &amp; emotes.
 * - {@link Preset#BALANCED} (default): friends get generous limits; strangers get tight polygon/texture caps.
 * - {@link Preset#ALL}: everyone renders up to high limits.
 * <p>
 * Individual players can also be overridden via {@link PlayerOverride} ({@code HIDDEN} / {@code TRUSTED}).
 */
public final class AvatarTrustPolicy {
    public enum Preset {
        OFF("off"),
        FRIENDS_ONLY("friends"),
        BALANCED("balanced"),
        ALL("all");

        private final String id;

        Preset(String id) {
            this.id = id;
        }

        public String id() {
            return id;
        }

        public static Preset parse(String raw) {
            if (raw == null) return BALANCED;
            return switch (raw.trim().toLowerCase(Locale.ROOT)) {
                case "off", "none", "disabled" -> OFF;
                case "friends", "friends_only" -> FRIENDS_ONLY;
                case "all", "max", "high" -> ALL;
                default -> BALANCED;
            };
        }
    }

    public enum PlayerOverride {
        DEFAULT("default"),
        TRUSTED("trusted"),
        HIDDEN("hidden");

        private final String id;

        PlayerOverride(String id) {
            this.id = id;
        }

        public String id() {
            return id;
        }

        public static PlayerOverride parse(String raw) {
            if (raw == null) return DEFAULT;
            return switch (raw.trim().toLowerCase(Locale.ROOT)) {
                case "trusted", "allow", "friend" -> TRUSTED;
                case "hidden", "blocked", "muted", "off" -> HIDDEN;
                default -> DEFAULT;
            };
        }
    }

    public record Budget(
            boolean allowModels,
            boolean allowCosmetics,
            boolean allowEmotes,
            int maxQuads,
            int maxBones,
            int maxTextureDim
    ) {
        public static final Budget NONE = new Budget(false, false, false, 0, 0, 0);
        public static final Budget STRANGER_SAFE = new Budget(true, true, true, 1024, 48, 512);
        public static final Budget FRIEND_GENEROUS = new Budget(true, true, true, 4096, 128, 1024);
        public static final Budget UNLIMITED_LOCAL = new Budget(true, true, true, BbModelParser.MAX_QUADS, 256, 1024);
        public static final Budget ALL_HIGH = new Budget(true, true, true, 8192, 256, 1024);
    }

    public record Evaluation(
            boolean allowed,
            String rejectReason,
            int assetQuads,
            int maxQuads
    ) {}

    private AvatarTrustPolicy() {}

    /** Resolves effective rendering & complexity budget for a player. */
    public static Budget resolveBudget(
            Preset preset,
            PlayerOverride override,
            boolean isLocal,
            boolean isFriend
    ) {
        if (isLocal) {
            return Budget.UNLIMITED_LOCAL;
        }
        PlayerOverride ov = override != null ? override : PlayerOverride.DEFAULT;
        if (ov == PlayerOverride.HIDDEN) {
            return Budget.NONE;
        }
        if (ov == PlayerOverride.TRUSTED) {
            return Budget.ALL_HIGH;
        }

        Preset p = preset != null ? preset : Preset.BALANCED;
        return switch (p) {
            case OFF -> Budget.NONE;
            case FRIENDS_ONLY -> isFriend ? Budget.FRIEND_GENEROUS : Budget.NONE;
            case BALANCED -> isFriend ? Budget.FRIEND_GENEROUS : Budget.STRANGER_SAFE;
            case ALL -> Budget.ALL_HIGH;
        };
    }

    /** Checks whether a specific avatar or cosmetic asset fits within the resolved budget. */
    public static Evaluation checkAsset(Budget budget, WardrobeAsset asset) {
        if (budget == null || asset == null || asset.model() == null) {
            return new Evaluation(false, "empty", 0, 0);
        }
        boolean kindAllowed = asset.kind() == WardrobeAsset.Kind.AVATAR
                ? budget.allowModels()
                : budget.allowCosmetics();
        if (!kindAllowed) {
            return new Evaluation(false, "policy_disabled", asset.model().stats().quadCount(), budget.maxQuads());
        }

        // Built-in Rift presets are lightweight, curated, and always allowed when the kind is enabled
        if (asset.builtIn()) {
            return new Evaluation(true, "", asset.model().stats().quadCount(), budget.maxQuads());
        }

        BbModel model = asset.model();
        BbModel.Stats stats = model.stats();
        if (stats.quadCount() > budget.maxQuads()) {
            return new Evaluation(false, "quad_limit", stats.quadCount(), budget.maxQuads());
        }
        if (stats.boneCount() > budget.maxBones()) {
            return new Evaluation(false, "bone_limit", stats.quadCount(), budget.maxQuads());
        }
        for (BbModel.BbTexture tex : model.textures()) {
            if (tex.uvWidth() > budget.maxTextureDim() || tex.uvHeight() > budget.maxTextureDim()) {
                return new Evaluation(false, "texture_limit", stats.quadCount(), budget.maxQuads());
            }
        }
        return new Evaluation(true, "", stats.quadCount(), budget.maxQuads());
    }

    /** Determines whether optional Layer-2 WASM scripts may run for a player. */
    public static boolean allowWasmScripts(
            AvatarScriptRuntime.TrustPolicy wasmPolicy,
            PlayerOverride override,
            boolean isLocal,
            boolean isFriend
    ) {
        AvatarScriptRuntime.TrustPolicy pol = wasmPolicy != null ? wasmPolicy : AvatarScriptRuntime.TrustPolicy.FRIENDS;
        if (pol == AvatarScriptRuntime.TrustPolicy.OFF) {
            return false;
        }
        if (isLocal) {
            return true;
        }
        PlayerOverride ov = override != null ? override : PlayerOverride.DEFAULT;
        if (ov == PlayerOverride.HIDDEN) {
            return false;
        }
        if (ov == PlayerOverride.TRUSTED) {
            return true;
        }
        return switch (pol) {
            case ALL -> true;
            case FRIENDS -> isFriend;
            case OFF -> false;
        };
    }
}
