package app.rift.companion.avatar.mc;

import app.rift.companion.avatar.core.AvatarAnimator;
import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.RemoteAvatarRegistry;
import app.rift.companion.avatar.core.VanillaPartMask;
import app.rift.companion.avatar.core.VanillaPoseOverrides;
import app.rift.companion.avatar.core.WardrobeAsset;
import net.fabricmc.fabric.api.client.rendering.v1.RenderStateDataKey;
import net.minecraft.resources.Identifier;

import java.util.List;

/**
 * Per-frame avatar rendering payload attached to Minecraft 26.3's {@code AvatarRenderState}
 * via Fabric's {@link RenderStateDataKey}.
 */
public record RiftAvatarRenderData(
        WardrobeAsset activeAvatar,
        List<WardrobeAsset> cosmetics,
        VanillaPartMask vanillaMask,
        PlayerSnapshot snapshot,
        AvatarAnimator animator,
        VanillaPoseOverrides vanillaOverrides,
        String manualAnimationName,
        double manualAnimStartSec,
        Identifier playerSkinTexture,
        RemoteAvatarRegistry.RenderAlignment renderAlignment
) {
    public RiftAvatarRenderData(
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            VanillaPartMask vanillaMask,
            PlayerSnapshot snapshot,
            AvatarAnimator animator,
            VanillaPoseOverrides vanillaOverrides,
            String manualAnimationName,
            double manualAnimStartSec,
            Identifier playerSkinTexture
    ) {
        this(
                activeAvatar,
                cosmetics,
                vanillaMask,
                snapshot,
                animator,
                vanillaOverrides,
                manualAnimationName,
                manualAnimStartSec,
                playerSkinTexture,
                RemoteAvatarRegistry.RenderAlignment.NONE
        );
    }

    public static final RenderStateDataKey<RiftAvatarRenderData> KEY =
            RenderStateDataKey.create(() -> "riftcompanion:avatar_render_data");

    public boolean hasCustomGeometry() {
        return activeAvatar != null || (cosmetics != null && !cosmetics.isEmpty());
    }

    public boolean hasVanillaOverrides() {
        return vanillaOverrides != null && !vanillaOverrides.isEmpty();
    }

    public boolean hasRenderAlignment() {
        return renderAlignment != null && renderAlignment.active();
    }
}
