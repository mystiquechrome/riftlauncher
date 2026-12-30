package app.rift.companion.avatar.core;

import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java Service Provider Interface (SPI) for optional sandboxed WebAssembly (WASM)
 * avatar scripts (Layer 2 on top of the State Machine + Molang base layer).
 * <p>
 * When a player disables WASM scripts or untrusted scripts are skipped according to
 * {@link TrustPolicy}, evaluation gracefully degrades to the base State Machine + Molang layer.
 */
public interface AvatarScriptRuntime {
    enum TrustPolicy {
        ALL,
        FRIENDS,
        OFF;

        public static TrustPolicy parse(String raw) {
            if (raw == null) return FRIENDS;
            return switch (raw.trim().toLowerCase(Locale.ROOT)) {
                case "all", "everyone" -> ALL;
                case "off", "none", "disabled" -> OFF;
                default -> FRIENDS;
            };
        }

        public String id() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /**
     * Sink through which a sandboxed script can apply procedural bone overrides/additives
     * (e.g. IK, custom physics, dynamic visibility) after Molang &amp; State Machine evaluation.
     */
    interface BoneTransformSink {
        void addRotation(String boneName, float rxDeg, float ryDeg, float rzDeg);
        void setRotation(String boneName, float rxDeg, float ryDeg, float rzDeg);
        void addPosition(String boneName, float px, float py, float pz);
        void setScale(String boneName, float sx, float sy, float sz);
        void setVisible(String boneName, boolean visible);
    }

    /** Default fuel/instruction cap per frame to guarantee smooth FPS. */
    int DEFAULT_FRAME_FUEL_LIMIT = 50_000;

    /** No-op runtime used when no WASM engine is enabled or a script is blocked by trust policy. */
    AvatarScriptRuntime NOOP = new AvatarScriptRuntime() {
        @Override
        public boolean isAvailable() {
            return false;
        }

        @Override
        public void evaluateFrame(
                String scriptKey,
                PlayerSnapshot snapshot,
                Map<String, Float> molangVars,
                BoneTransformSink sink,
                int fuelLimit
        ) {
            // Graceful degradation: base State Machine + Molang layer handles animation.
        }
    };

    boolean isAvailable();

    void evaluateFrame(
            String scriptKey,
            PlayerSnapshot snapshot,
            Map<String, Float> molangVars,
            BoneTransformSink sink,
            int fuelLimit
    );
}
