package app.rift.companion.avatar.core;

/**
 * Platform-independent snapshot of a player's live animation and gameplay state,
 * passed from the thin Minecraft adapter into the pure-Java animation & Molang core.
 */
public record PlayerSnapshot(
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
    public static PlayerSnapshot preview(
            double lifeTimeSec,
            String pose,
            boolean slimArms
    ) {
        boolean walk = "walk".equalsIgnoreCase(pose);
        boolean sprint = "sprint".equalsIgnoreCase(pose);
        boolean crouch = "crouch".equalsIgnoreCase(pose);
        boolean fly = "elytra".equalsIgnoreCase(pose) || "glide".equalsIgnoreCase(pose);
        float swing = (walk || sprint) ? (float) (lifeTimeSec * (sprint ? 9.5 : 6.0)) : 0.0F;
        float swingAmt = sprint ? 0.95F : (walk ? 0.65F : 0.0F);
        float speed = sprint ? 5.6F : (walk ? 4.3F : 0.0F);
        return new PlayerSnapshot(
                lifeTimeSec,
                speed,
                0.0F,
                swing,
                swingAmt,
                0.0F,
                0.0F,
                crouch,
                sprint,
                !fly,
                false,
                false,
                fly,
                false,
                false,
                false,
                false,
                20.0F,
                20.0F,
                0.0F,
                0.0F,
                slimArms
        );
    }
}
