package app.rift.companion.avatar.mc;

import app.rift.companion.avatar.core.PlayerSnapshot;
import app.rift.companion.avatar.core.VanillaPartMask;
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
        String manualAnimationName,
        double manualAnimStartSec,
        Identifier playerSkinTexture
) {
    public static final RenderStateDataKey<RiftAvatarRenderData> KEY =
            RenderStateDataKey.create(() -> "riftcompanion:avatar_render_data");

    public boolean hasCustomGeometry() {
        return activeAvatar != null || (cosmetics != null && !cosmetics.isEmpty());
    }
}
