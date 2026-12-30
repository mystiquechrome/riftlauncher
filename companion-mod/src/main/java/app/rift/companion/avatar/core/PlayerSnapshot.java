package app.rift.companion.avatar.core;

import java.util.Locale;

/**
 * Platform-independent snapshot of a player's live animation and gameplay state,
 * passed from the thin Minecraft adapter into the pure-Java animation, state machine,
 * Molang, and reactive trigger core.
 */
public record PlayerSnapshot(
        double lifeTimeSec,
        float deltaTimeSec,
        float groundSpeed,
        float verticalSpeed,
        float forwardSpeed,
        float strafeSpeed,
        float limbSwing,
        float limbSwingAmount,
        float headYawDeg,
        float headPitchDeg,
        float bodyYawDeg,
        float yawVelocityDegPerSec,
        boolean sneaking,
        boolean sprinting,
        boolean onGround,
        boolean inWater,
        boolean swimming,
        boolean gliding,
        boolean riding,
        boolean sleeping,
        boolean usingItem,
        boolean eating,
        boolean blocking,
        boolean climbing,
        boolean inRain,
        boolean onFire,
        boolean holdingMainHand,
        boolean holdingOffHand,
        boolean guiOpen,
        boolean firstPerson,
        float health,
        float maxHealth,
        float hurtTime,
        float swingProgress,
        float timeOfDay,
        boolean slimArms,
        String nearbyEmoteTag,
        float nearbyEmoteDistance
) {
    /**
     * Backward-compatible 22-argument constructor for existing callers and tests.
     */
    public PlayerSnapshot(
            double lifeTimeSec,
            float groundSpeed,
            float verticalSpeed,
            float limbSwing,
            float limbSwingAmount,
            float headYawDeg,
            float headPitchDeg,
            boolean sneaking,
            boolean sprinting,
            boolean onGround,
            boolean inWater,
            boolean swimming,
            boolean gliding,
            boolean riding,
            boolean sleeping,
            boolean usingItem,
            boolean firstPerson,
            float health,
            float maxHealth,
            float hurtTime,
            float swingProgress,
            boolean slimArms
    ) {
        this(
                lifeTimeSec,
                1.0F / 60.0F,
                groundSpeed,
                verticalSpeed,
                groundSpeed,
                0.0F,
                limbSwing,
                limbSwingAmount,
                headYawDeg,
                headPitchDeg,
                0.0F,
                0.0F,
                sneaking,
                sprinting,
                onGround,
                inWater,
                swimming,
                gliding,
                riding,
                sleeping,
                usingItem,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                firstPerson,
                health,
                maxHealth,
                hurtTime,
                swingProgress,
                0.25F,
                slimArms,
                "",
                Float.POSITIVE_INFINITY
        );
    }

    public boolean hasNearbyEmote() {
        return nearbyEmoteTag != null && !nearbyEmoteTag.isBlank() && Float.isFinite(nearbyEmoteDistance);
    }

    public boolean nearbyEmoteHasTag(String tag) {
        if (tag == null || tag.isBlank() || nearbyEmoteTag == null || nearbyEmoteTag.isBlank()) {
            return false;
        }
        String needle = tag.trim().toLowerCase(Locale.ROOT);
        if (needle.startsWith("#")) needle = needle.substring(1);
        String hay = nearbyEmoteTag.trim().toLowerCase(Locale.ROOT);
        if (hay.equals(needle) || hay.equals("#" + needle)) return true;
        // Support comma/space-separated tag strings
        for (String part : hay.split("[,\\s]+")) {
            String clean = part.startsWith("#") ? part.substring(1) : part;
            if (clean.equals(needle)) return true;
        }
        return false;
    }

    public float healthRatio() {
        return maxHealth > 1e-4F ? Math.clamp(health / maxHealth, 0.0F, 1.0F) : 1.0F;
    }

    public boolean isMoving() {
        return groundSpeed > 0.15F || limbSwingAmount > 0.08F;
    }

    public static PlayerSnapshot preview(
            double lifeTimeSec,
            String pose,
            boolean slimArms
    ) {
        return preview(lifeTimeSec, 1.0F / 60.0F, pose, slimArms);
    }

    public static PlayerSnapshot preview(
            double lifeTimeSec,
            float deltaTimeSec,
            String pose,
            boolean slimArms
    ) {
        boolean walk = "walk".equalsIgnoreCase(pose);
        boolean sprint = "sprint".equalsIgnoreCase(pose);
        boolean crouch = "crouch".equalsIgnoreCase(pose);
        boolean fly = "elytra".equalsIgnoreCase(pose) || "glide".equalsIgnoreCase(pose);
        boolean swim = "swim".equalsIgnoreCase(pose);
        boolean jump = "jump".equalsIgnoreCase(pose);
        float swing = (walk || sprint) ? (float) (lifeTimeSec * (sprint ? 9.5 : 6.0)) : 0.0F;
        float swingAmt = sprint ? 0.95F : (walk ? 0.65F : 0.0F);
        float speed = sprint ? 5.6F : (walk ? 4.3F : 0.0F);
        float vSpeed = jump ? 0.35F : 0.0F;
        return builder()
                .lifeTimeSec(lifeTimeSec)
                .deltaTimeSec(deltaTimeSec)
                .groundSpeed(speed)
                .forwardSpeed(speed)
                .verticalSpeed(vSpeed)
                .limbSwing(swing)
                .limbSwingAmount(swingAmt)
                .sneaking(crouch)
                .sprinting(sprint)
                .onGround(!fly && !jump && !swim)
                .inWater(swim)
                .swimming(swim)
                .gliding(fly)
                .slimArms(slimArms)
                .build();
    }

    public static Builder builder() {
        return new Builder();
    }

    public static final class Builder {
        private double lifeTimeSec = 0.0;
        private float deltaTimeSec = 1.0F / 60.0F;
        private float groundSpeed = 0.0F;
        private float verticalSpeed = 0.0F;
        private float forwardSpeed = 0.0F;
        private float strafeSpeed = 0.0F;
        private float limbSwing = 0.0F;
        private float limbSwingAmount = 0.0F;
        private float headYawDeg = 0.0F;
        private float headPitchDeg = 0.0F;
        private float bodyYawDeg = 0.0F;
        private float yawVelocityDegPerSec = 0.0F;
        private boolean sneaking = false;
        private boolean sprinting = false;
        private boolean onGround = true;
        private boolean inWater = false;
        private boolean swimming = false;
        private boolean gliding = false;
        private boolean riding = false;
        private boolean sleeping = false;
        private boolean usingItem = false;
        private boolean eating = false;
        private boolean blocking = false;
        private boolean climbing = false;
        private boolean inRain = false;
        private boolean onFire = false;
        private boolean holdingMainHand = false;
        private boolean holdingOffHand = false;
        private boolean guiOpen = false;
        private boolean firstPerson = false;
        private float health = 20.0F;
        private float maxHealth = 20.0F;
        private float hurtTime = 0.0F;
        private float swingProgress = 0.0F;
        private float timeOfDay = 0.25F;
        private boolean slimArms = false;
        private String nearbyEmoteTag = "";
        private float nearbyEmoteDistance = Float.POSITIVE_INFINITY;

        public Builder lifeTimeSec(double v) { this.lifeTimeSec = v; return this; }
        public Builder deltaTimeSec(float v) { this.deltaTimeSec = Math.clamp(v, 0.0F, 0.1F); return this; }
        public Builder groundSpeed(float v) { this.groundSpeed = v; return this; }
        public Builder verticalSpeed(float v) { this.verticalSpeed = v; return this; }
        public Builder forwardSpeed(float v) { this.forwardSpeed = v; return this; }
        public Builder strafeSpeed(float v) { this.strafeSpeed = v; return this; }
        public Builder limbSwing(float v) { this.limbSwing = v; return this; }
        public Builder limbSwingAmount(float v) { this.limbSwingAmount = v; return this; }
        public Builder headYawDeg(float v) { this.headYawDeg = v; return this; }
        public Builder headPitchDeg(float v) { this.headPitchDeg = v; return this; }
        public Builder bodyYawDeg(float v) { this.bodyYawDeg = v; return this; }
        public Builder yawVelocityDegPerSec(float v) { this.yawVelocityDegPerSec = v; return this; }
        public Builder sneaking(boolean v) { this.sneaking = v; return this; }
        public Builder sprinting(boolean v) { this.sprinting = v; return this; }
        public Builder onGround(boolean v) { this.onGround = v; return this; }
        public Builder inWater(boolean v) { this.inWater = v; return this; }
        public Builder swimming(boolean v) { this.swimming = v; return this; }
        public Builder gliding(boolean v) { this.gliding = v; return this; }
        public Builder riding(boolean v) { this.riding = v; return this; }
        public Builder sleeping(boolean v) { this.sleeping = v; return this; }
        public Builder usingItem(boolean v) { this.usingItem = v; return this; }
        public Builder eating(boolean v) { this.eating = v; return this; }
        public Builder blocking(boolean v) { this.blocking = v; return this; }
        public Builder climbing(boolean v) { this.climbing = v; return this; }
        public Builder inRain(boolean v) { this.inRain = v; return this; }
        public Builder onFire(boolean v) { this.onFire = v; return this; }
        public Builder holdingMainHand(boolean v) { this.holdingMainHand = v; return this; }
        public Builder holdingOffHand(boolean v) { this.holdingOffHand = v; return this; }
        public Builder guiOpen(boolean v) { this.guiOpen = v; return this; }
        public Builder firstPerson(boolean v) { this.firstPerson = v; return this; }
        public Builder health(float v) { this.health = v; return this; }
        public Builder maxHealth(float v) { this.maxHealth = v; return this; }
        public Builder hurtTime(float v) { this.hurtTime = v; return this; }
        public Builder swingProgress(float v) { this.swingProgress = v; return this; }
        public Builder timeOfDay(float v) { this.timeOfDay = v; return this; }
        public Builder slimArms(boolean v) { this.slimArms = v; return this; }
        public Builder nearbyEmote(String tag, float distance) {
            this.nearbyEmoteTag = tag != null ? tag : "";
            this.nearbyEmoteDistance = distance;
            return this;
        }

        public PlayerSnapshot build() {
            return new PlayerSnapshot(
                    lifeTimeSec, deltaTimeSec,
                    groundSpeed, verticalSpeed, forwardSpeed, strafeSpeed,
                    limbSwing, limbSwingAmount,
                    headYawDeg, headPitchDeg, bodyYawDeg, yawVelocityDegPerSec,
                    sneaking, sprinting, onGround, inWater, swimming, gliding, riding, sleeping,
                    usingItem, eating, blocking, climbing, inRain, onFire,
                    holdingMainHand, holdingOffHand, guiOpen, firstPerson,
                    health, maxHealth, hurtTime, swingProgress, timeOfDay,
                    slimArms, nearbyEmoteTag, nearbyEmoteDistance
            );
        }
    }
}
