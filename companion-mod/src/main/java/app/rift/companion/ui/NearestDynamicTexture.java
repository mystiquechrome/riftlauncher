package app.rift.companion.ui;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.renderpearl.api.textures.FilterMode;
import net.minecraft.client.renderer.texture.DynamicTexture;

/**
 * DynamicTexture with strict nearest-neighbor sampling so Minecraft-style
 * pixel-art icons render crisp and 1:1 aligned with the Minecraft bitmap font.
 */
public final class NearestDynamicTexture extends DynamicTexture {
    public NearestDynamicTexture(String label, NativeImage pixels) {
        super(() -> label, pixels);
        this.sampler = RenderSystem.getSamplerCache().getClampToEdge(FilterMode.NEAREST);
    }
}
