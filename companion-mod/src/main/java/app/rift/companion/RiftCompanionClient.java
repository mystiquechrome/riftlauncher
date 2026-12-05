package app.rift.companion;

import app.rift.companion.ipc.RiftIpcClient;
import app.rift.companion.presence.PresenceTracker;
import app.rift.companion.state.CompanionConfig;
import app.rift.companion.state.CompanionState;
import app.rift.companion.ui.RiftFlatButton;
import app.rift.companion.ui.RiftHubScreen;
import app.rift.companion.ui.RiftToast;
import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;

public final class RiftCompanionClient implements ClientModInitializer {
    public static final String MOD_ID = "riftcompanion";
    public static final String MOD_VERSION = "0.1.0";
    public static final Logger LOGGER = LoggerFactory.getLogger("RiftCompanion");

    private static CompanionConfig config;
    private static CompanionState state;
    private static RiftIpcClient ipcClient;
    private static PresenceTracker presenceTracker;
    private static KeyMapping openHubKey;

    private static volatile String lastToastPeerId = null;
    private static volatile String lastToastKind = null;
    private static volatile long lastToastExpiresMs = 0L;

    @Override
    public void onInitializeClient() {
        config = CompanionConfig.load();
        state = new CompanionState();

        ipcClient = new RiftIpcClient(
                state,
                this::handleIncomingToast,
                () -> {
                    Minecraft mc = Minecraft.getInstance();
                    if (mc != null && presenceTracker != null) {
                        mc.execute(() -> presenceTracker.forcePush(mc));
                    }
                }
        );
        presenceTracker = new PresenceTracker(ipcClient);

        // Register hotkey (default: R) in Controls -> Rift Companion
        KeyMapping.Category category = KeyMapping.Category.register(
                Identifier.fromNamespaceAndPath(MOD_ID, "main")
        );
        openHubKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
                "key.riftcompanion.open_hub",
                InputConstants.Type.KEYBOARD,
                InputConstants.KEY_R,
                category
        ));

        // Start local IPC client once Minecraft finishes booting
        ClientLifecycleEvents.CLIENT_STARTED.register(client -> ipcClient.start());
        ClientLifecycleEvents.CLIENT_STOPPING.register(client -> ipcClient.shutdown());

        // Tick: open Hub on hotkey + sync live presence (menu / singleplayer / multiplayer)
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            presenceTracker.tick(client);
            while (openHubKey.consumeClick()) {
                if (client.gui.screen() == null) {
                    String jumpPeerId = consumeToastJumpPeerId();
                    client.gui.setScreen(new RiftHubScreen(
                            null,
                            state,
                            ipcClient,
                            RiftHubScreen.Section.SOCIAL,
                            jumpPeerId
                    ));
                }
            }
        });

        // Attach sleek Rift button on Title Screen and (when enabled) Pause Screen
        ScreenEvents.AFTER_INIT.register((client, screen, scaledWidth, scaledHeight) -> {
            if (screen instanceof TitleScreen titleScreen) {
                attachMenuRiftButton(client, titleScreen, scaledWidth, scaledHeight, true);
            } else if (screen instanceof PauseScreen pauseScreen && pauseScreen.showsPauseMenu()) {
                if (config == null || config.isShowPauseMenuButton()) {
                    attachMenuRiftButton(client, pauseScreen, scaledWidth, scaledHeight, false);
                }
            }
        });

        LOGGER.info("Rift Companion {} initialized", MOD_VERSION);
    }

    private void attachMenuRiftButton(
            Minecraft client,
            Screen screen,
            int scaledWidth,
            int scaledHeight,
            boolean isTitle
    ) {
        List<AbstractWidget> widgets = Screens.getWidgets(screen);

        int btnW = 66;
        int btnH = 20;
        int btnX = scaledWidth / 2 + 104;
        int btnY = isTitle ? (scaledHeight / 4 + 48 + 24) : (scaledHeight / 4 + 24);

        for (AbstractWidget w : widgets) {
            if (w.getWidth() >= 198 && w.getWidth() <= 212
                    && Math.abs((w.getX() + w.getWidth() / 2) - scaledWidth / 2) <= 6) {
                btnX = w.getX() + w.getWidth() + 6;
                btnY = isTitle ? (w.getY() + 24) : w.getY();
                break;
            }
        }

        if (btnX + btnW > scaledWidth - 4) {
            btnX = scaledWidth - btnW - 8;
            btnY = 8;
        }

        RiftFlatButton riftButton = new RiftFlatButton(
                btnX,
                btnY,
                btnW,
                btnH,
                Component.translatable("riftcompanion.title_button"),
                RiftFlatButton.Variant.TITLE_RIFT,
                () -> state != null ? state.getAccentArgb() : 0xFFCFE391,
                () -> state != null ? (state.getTotalUnreadCount() + state.getIncomingRequestsCount()) : 0,
                () -> client.gui.setScreen(new RiftHubScreen(screen, state, ipcClient))
        );
        riftButton.setTooltip(Tooltip.create(Component.translatable("riftcompanion.hub.title")));
        widgets.add(riftButton);
    }

    private void handleIncomingToast(RiftIpcClient.ToastPayload payload) {
        if (config != null && !config.isToastsEnabled()) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return;
        mc.execute(() -> {
            if (mc.gui.screen() instanceof RiftHubScreen) return;
            if (payload.peerId() != null && !payload.peerId().isBlank()) {
                lastToastPeerId = payload.peerId();
                lastToastKind = payload.kind();
                lastToastExpiresMs = System.currentTimeMillis() + 8000L;
            }
            String keyLabel = openHubKey != null
                    ? KeyMappingHelper.getBoundKeyOf(openHubKey).getDisplayName().getString()
                    : "R";
            mc.gui.toastManager().addToast(new RiftToast(payload, keyLabel));
        });
    }

    private static String consumeToastJumpPeerId() {
        long now = System.currentTimeMillis();
        if (now <= lastToastExpiresMs && lastToastPeerId != null && !lastToastPeerId.isBlank()) {
            String kind = lastToastKind != null ? lastToastKind : "message";
            String target = "friend_request".equals(kind) ? null : lastToastPeerId;
            lastToastPeerId = null;
            lastToastKind = null;
            lastToastExpiresMs = 0L;
            return target;
        }
        return null;
    }

    public static boolean isOpenHubKey(KeyEvent event) {
        return openHubKey != null && KeyMappingHelper.isActiveAndMatches(openHubKey, event);
    }

    public static CompanionConfig getConfig() {
        return config;
    }

    public static CompanionState getState() {
        return state;
    }

    public static RiftIpcClient getIpcClient() {
        return ipcClient;
    }

    public static PresenceTracker getPresenceTracker() {
        return presenceTracker;
    }
}
