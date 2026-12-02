package app.rift.companion.ui;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.renderpearl.api.textures.FilterMode;
import net.minecraft.client.renderer.texture.DynamicTexture;

/**
 * DynamicTexture configured with hardware linear filtering and clamp-to-edge addressing
 * so Rift's rounded UI primitives, SDF icons, and screenshot thumbnails look crisp at every scale.
 */
public final class LinearDynamicTexture extends DynamicTexture {
    public LinearDynamicTexture(String label, NativeImage pixels) {
        super(() -> label, pixels);
        this.sampler = RenderSystem.getSamplerCache().getClampToEdge(FilterMode.LINEAR);
    }
}
