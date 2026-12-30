package app.rift.companion.avatar.mc;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.WardrobeStorage;
import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
import net.minecraft.client.renderer.entity.RenderLayerParent;
import net.minecraft.client.renderer.entity.layers.RenderLayer;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;

/**
 * Custom Minecraft 26.3 {@link RenderLayer} attached to both Classic and Slim {@code AvatarRenderer}s
 * via Fabric's {@code LivingEntityRenderLayerRegistrationCallback}.
 */
public final class RiftAvatarRenderLayer extends RenderLayer<AvatarRenderState, PlayerModel> {
    public RiftAvatarRenderLayer(RenderLayerParent<AvatarRenderState, PlayerModel> parent) {
        super(parent);
    }

    @Override
    public void submit(
            PoseStack poseStack,
            SubmitNodeCollector collector,
            int packedLight,
            AvatarRenderState state,
            float yRot,
            float xRot
    ) {
        if (state.isInvisibleToPlayer || state.isSpectator) return;

        RiftAvatarRenderData data = state.getData(RiftAvatarRenderData.KEY);
        if (data == null || !data.hasCustomGeometry()) return;

        Minecraft mc = Minecraft.getInstance();
        WardrobeStorage storage = RiftCompanionClient.getWardrobe();
        AvatarTextureManager texMgr = RiftCompanionClient.getAvatarTextures();
        if (mc == null || storage == null || texMgr == null) return;

        int overlayCoords = LivingEntityRenderer.getOverlayCoords(state, 0.0F);
        AvatarGeometryRenderer.renderAll(
                mc,
                texMgr,
                storage.generation(),
                poseStack,
                collector,
                this.getParentModel(),
                state,
                data.activeAvatar(),
                data.cosmetics(),
                data.snapshot(),
                data.animator(),
                data.manualAnimationName(),
                data.manualAnimStartSec(),
                data.playerSkinTexture(),
                packedLight,
                overlayCoords
        );
    }
}
