package app.rift.companion.ui;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.toasts.Toast;
import net.minecraft.client.gui.components.toasts.ToastManager;
import net.minecraft.network.chat.Component;

import java.util.UUID;

/**
 * Pixel-rounded Rift graphite toast notification synchronized with the active theme.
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
        CompanionConfig cfg = RiftCompanionClient.getConfig();
        CompanionState st = RiftCompanionClient.getState();
        RiftUiTextures.setLightTheme(cfg != null && cfg.isLightTheme(st));
        RiftTheme t = RiftUiTextures.theme();

        int w = width();
        int h = height();

        boolean isInvite = "server_invite".equals(kind);
        boolean isRequest = "friend_request".equals(kind);
        int bg = RiftUiTextures.withAlpha(t.bgElevated(), 0xF5);
        int border = (isInvite || isRequest)
                ? RiftUiTextures.withAlpha(t.toneInfo(), 0x99)
                : t.borderDefault();
        RiftUiTextures.drawRoundedPanel(g, 0, 0, w, h, 2, bg, border);

        Minecraft mc = Minecraft.getInstance();
        if (senderUuid != null) {
            RiftUiTextures.drawPlayerHead(g, mc, senderUuid, senderUsername, 9, 10, 20, "online", bg);
        } else {
            RiftUiTextures.drawRoundedRect(g, 9, 10, 21, 21, 1, t.bgControl());
            RiftIcons.drawCentered(g, RiftIcons.Icon.RIFT_LOGO, 9, 10, 21, 21, t.textPrimary());
        }

        int textX = 36;
        String keyBadge = "[" + openKeyLabel + "]";
        int badgeW = font.width(keyBadge) + 6;
        int maxTitleW = w - textX - badgeW - 10;
        String clippedTitle = font.plainSubstrByWidth(title, Math.max(30, maxTitleW));
        String line2 = body.isBlank()
                ? Component.translatable("riftcompanion.toast.open_hint", openKeyLabel).getString()
                : font.plainSubstrByWidth(body, w - textX - 8);

        g.text(font, clippedTitle, textX, 8, t.textPrimary(), false);
        RiftUiTextures.drawRoundedRect(g, w - badgeW - 6, 7, badgeW, 11, 1, t.bgRecessed());
        RiftUiTextures.drawTextCentered(g, font, keyBadge, w - badgeW - 6, 7, badgeW, 11, t.textSecondary());
        g.text(font, line2, textX, 22, isInvite ? t.toneInfo() : t.textSecondary(), false);

        // Remaining-time bar along bottom edge (pistachio for server invite, info otherwise)
        float remaining = 1.0F - Math.max(0.0F, Math.min(1.0F, (float) visibleTimeMs / (float) effectiveDurationMs));
        int barMaxW = w - 4;
        int barW = Math.round(barMaxW * remaining);
        if (barW > 0) {
            int barColor = isInvite ? t.play() : t.toneInfo();
            RiftUiTextures.drawRect(g, 2, h - 3, barW, 2, barColor);
        }
    }
}
