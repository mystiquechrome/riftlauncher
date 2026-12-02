package app.rift.companion.presence;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.ipc.RiftIpcClient;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.client.server.IntegratedServer;

import java.util.Objects;

/**
 * Watches client game state (menu / singleplayer world / multiplayer server)
 * and reports changes to Rift Launcher so friends see accurate live presence.
 */
public final class PresenceTracker {
    private final RiftIpcClient ipc;

    private String lastState = "";
    private String lastDetail = "";
    private String lastServerAddress = "";
    private int tickCounter = 0;

    public PresenceTracker(RiftIpcClient ipc) {
        this.ipc = ipc;
    }

    public void forcePush(Minecraft client) {
        lastState = "";
        lastDetail = "";
        lastServerAddress = "";
        checkAndPush(client);
    }

    public void tick(Minecraft client) {
        tickCounter++;
        if (tickCounter % 40 != 0) return; // Check every ~2 seconds
        checkAndPush(client);
    }

    private void checkAndPush(Minecraft client) {
        String state = "menu";
        String detail = "";
        String serverAddress = "";

        boolean shareDetails = RiftCompanionClient.getConfig() == null
                || RiftCompanionClient.getConfig().isShowServerPresence();

        if (client.level != null) {
            if (client.hasSingleplayerServer()) {
                state = "singleplayer";
                if (shareDetails) {
                    IntegratedServer server = client.getSingleplayerServer();
                    if (server != null && server.getWorldData() != null) {
                        detail = server.getWorldData().getLevelName();
                    }
                }
            } else {
                state = "multiplayer";
                if (shareDetails) {
                    ServerData data = client.getCurrentServer();
                    if (data != null) {
                        detail = data.name != null ? data.name : "";
                        serverAddress = data.ip != null ? data.ip : "";
                    }
                }
            }
        }

        if (!Objects.equals(state, lastState)
                || !Objects.equals(detail, lastDetail)
                || !Objects.equals(serverAddress, lastServerAddress)) {
            lastState = state;
            lastDetail = detail;
            lastServerAddress = serverAddress;
            ipc.sendPresenceUpdate(state, detail, serverAddress);
        }
    }
}
