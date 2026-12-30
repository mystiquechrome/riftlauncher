package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.BuiltInEmotes;
import app.rift.companion.avatar.core.RemoteAvatarRegistry;
import app.rift.companion.avatar.mc.NearbyPlayerTracker;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

/**
 * Unobtrusive Rift-styled HUD pill below the crosshair for TF2-style paired emotes:
 * - Shows {@code [G] high five · PlayerName} when near a player waiting in an interactive emote.
 * - Shows {@code waiting for partner...} when the local player is waiting for someone to join.
 */
public final class EmoteInteractHud {
    private EmoteInteractHud() {}

    public static void extractRenderState(GuiGraphicsExtractor g, DeltaTracker deltaTracker) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null) return;
        if (mc.gui.hud.isHidden() || mc.gui.screen() != null) return;

        NearbyPlayerTracker tracker = RiftCompanionClient.getNearbyTracker();
        RemoteAvatarRegistry remote = RiftCompanionClient.getRemoteAvatars();
        if (tracker == null || remote == null) return;

        RemoteAvatarRegistry.InteractCandidate cand = tracker.getCurrentInteractCandidate();
        String localUuid = RemoteAvatarRegistry.normalizeUuid(mc.player.getUUID().toString());
        boolean localWaiting = cand == null && remote.isLocalWaitingInteractive(localUuid);
        if (cand == null && !localWaiting) return;

        CompanionConfig cfg = RiftCompanionClient.getConfig();
        CompanionState state = RiftCompanionClient.getState();
        boolean light = cfg != null && cfg.isLightTheme(state);
        RiftTheme t = light ? RiftTheme.LIGHT : RiftTheme.DARK;
        Font font = mc.font;

        String text;
        if (cand != null) {
            String keyLbl = RiftCompanionClient.getEmoteInteractKeyLabel();
            String actionLabel = resolveEmoteLabel(cand.emoteId(), cand.label());
            String playerName = cand.targetName() != null && !cand.targetName().isBlank()
                    ? cand.targetName()
                    : "player";
            text = Component.translatable("riftcompanion.emote.interact_prompt", keyLbl, actionLabel, playerName).getString();
        } else {
            text = Component.translatable("riftcompanion.emote.waiting_partner").getString();
        }

        int sw = mc.getWindow().getGuiScaledWidth();
        int sh = mc.getWindow().getGuiScaledHeight();

        int padX = 10;
        int pillH = 20;
        int pillW = font.width(text) + padX * 2;
        int x = (sw - pillW) / 2;
        int y = sh / 2 + 24;

        int bg = light ? 0xD8F2F2F2 : 0xD618181A;
        RiftUiTextures.drawRoundedRect(g, x, y, pillW, pillH, 2, bg);
        g.fill(x + 1, y, x + pillW - 1, y + 1, t.borderDefault());
        g.fill(x + 1, y + pillH - 1, x + pillW - 1, y + pillH, t.borderDefault());
        g.fill(x, y + 1, x + 1, y + pillH - 1, t.borderDefault());
        g.fill(x + pillW - 1, y + 1, x + pillW, y + pillH - 1, t.borderDefault());

        RiftUiTextures.drawTextCentered(g, font, text, x, y, pillW, pillH, t.textPrimary());
    }

    private static String resolveEmoteLabel(String emoteId, String fallback) {
        BuiltInEmotes.BuiltInEmote builtIn = BuiltInEmotes.findById(emoteId);
        if (builtIn != null && builtIn.translationKey() != null) {
            return Component.translatable(builtIn.translationKey()).getString();
        }
        return (fallback != null && !fallback.isBlank()) ? fallback : emoteId;
    }
}
