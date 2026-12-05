package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.toasts.Toast;
import net.minecraft.client.gui.components.toasts.ToastManager;
import net.minecraft.network.chat.Component;

import java.util.UUID;

/**
 * Crisp square Rift graphite toast notification with player avatar and accent duration bar.
 */
public final class RiftToast implements Toast {
    private static final long DISPLAY_DURATION_MS = 4500L;

    private final String kind;
    private final String title;
    private final String body;
    private final String senderUsername;
    private final UUID senderUuid;
    private final String openKeyLabel;
    private long effectiveDurationMs = DISPLAY_DURATION_MS;
    private Toast.Visibility wantedVisibility = Toast.Visibility.SHOW;

    public RiftToast(RiftIpcClient.ToastPayload payload, String openKeyLabel) {
        this.kind = payload.kind() != null ? payload.kind() : "info";
        this.title = payload.title() != null && !payload.title().isBlank() ? payload.title() : "Rift";
        this.body = payload.body() != null ? payload.body() : "";
        this.senderUsername = payload.senderUsername() != null ? payload.senderUsername() : "";
        this.senderUuid = (payload.senderUuid() != null && !payload.senderUuid().isBlank())
                ? CompanionState.tryParseUuid(payload.senderUuid(), this.senderUsername)
                : null;
        this.openKeyLabel = openKeyLabel;
    }

    @Override
    public int width() {
        return 204;
    }

    @Override
    public int height() {
        return 42;
    }

    @Override
    public Toast.Visibility getWantedVisibility() {
        return wantedVisibility;
    }

    @Override
    public void update(ToastManager manager, long visibleTimeMs) {
        double mult = manager.getNotificationDisplayTimeMultiplier();
        this.effectiveDurationMs = Math.max(1000L, (long) (DISPLAY_DURATION_MS * mult));
        if (visibleTimeMs >= this.effectiveDurationMs) {
            this.wantedVisibility = Toast.Visibility.HIDE;
        }
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, Font font, long visibleTimeMs) {
        int w = width();
        int h = height();
        int accent = RiftCompanionClient.getState() != null
                ? RiftCompanionClient.getState().getAccentArgb()
                : 0xFFCFE391;

        boolean isInvite = "server_invite".equals(kind);
        boolean isRequest = "friend_request".equals(kind);
        int border = (isInvite || isRequest)
                ? RiftUiTextures.withAlpha(accent, 0x99)
                : RiftUiTextures.BORDER_DEFAULT;
        RiftUiTextures.drawPanel(g, 0, 0, w, h, 0xF5212121, border);

        Minecraft mc = Minecraft.getInstance();
        if (senderUuid != null) {
            RiftUiTextures.drawPlayerHead(g, mc, senderUuid, senderUsername, 9, 10, 20, "online", RiftUiTextures.BG_PANEL);
        } else {
            RiftUiTextures.drawPanel(g, 9, 10, 21, 21, RiftUiTextures.BG_CONTROL, RiftUiTextures.BORDER_SUBTLE);
            RiftIcons.drawCentered(g, RiftIcons.Icon.RIFT_LOGO, 9, 10, 21, 21, accent);
        }

        int textX = 36;
        String keyBadge = "[" + openKeyLabel + "]";
        int badgeW = font.width(keyBadge) + 6;
        int maxTitleW = w - textX - badgeW - 10;
        String clippedTitle = font.plainSubstrByWidth(title, Math.max(30, maxTitleW));
        String line2 = body.isBlank()
                ? Component.translatable("riftcompanion.toast.open_hint", openKeyLabel).getString()
                : font.plainSubstrByWidth(body, w - textX - 8);

        g.text(font, clippedTitle, textX, 8, RiftUiTextures.TEXT_PRIMARY, false);
        RiftUiTextures.drawPanel(g, w - badgeW - 6, 7, badgeW, 11, RiftUiTextures.BG_RECESSED, RiftUiTextures.BORDER_SUBTLE);
        RiftUiTextures.drawTextCentered(g, font, keyBadge, w - badgeW - 6, 7, badgeW, 11, accent);
        g.text(font, line2, textX, 22, isInvite ? accent : RiftUiTextures.TEXT_SECONDARY, false);

        // Crisp square remaining-time bar along bottom edge
        float remaining = 1.0F - Math.max(0.0F, Math.min(1.0F, (float) visibleTimeMs / (float) effectiveDurationMs));
        int barMaxW = w - 2;
        int barW = Math.round(barMaxW * remaining);
        if (barW > 0) {
            RiftUiTextures.drawRect(g, 1, h - 3, barW, 2, RiftUiTextures.withAlpha(accent, 0xD0));
        }
    }
}
