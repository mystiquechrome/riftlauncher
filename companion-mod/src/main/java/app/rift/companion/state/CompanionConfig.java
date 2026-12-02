package app.rift.companion.state;

import app.rift.companion.RiftCompanionClient;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import net.fabricmc.loader.api.FabricLoader;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Persistent local settings for Rift Companion (stored in config/riftcompanion.json).
 * Scale is stored as an integer step offset relative to the display's crisp default integer
 * physical scale so Minecraft's bitmap font always renders on exact pixel boundaries.
 */
public final class CompanionConfig {
    public static final int MIN_SCALE_OFFSET = -4;
    public static final int MAX_SCALE_OFFSET = 4;
    public static final int DEFAULT_SCALE_OFFSET = 0;

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    private int scaleOffset = DEFAULT_SCALE_OFFSET;
    private boolean toastsEnabled = true;
    private boolean showServerPresence = true;
    private boolean showPauseMenuButton = true;

    private static Path configPath() {
        return FabricLoader.getInstance().getConfigDir().resolve("riftcompanion.json");
    }

    public static CompanionConfig load() {
        Path path = configPath();
        if (Files.isRegularFile(path)) {
            try {
                String raw = Files.readString(path, StandardCharsets.UTF_8);
                CompanionConfig loaded = GSON.fromJson(raw, CompanionConfig.class);
                if (loaded != null) {
                    loaded.scaleOffset = clampScaleOffset(loaded.scaleOffset);
                    return loaded;
                }
            } catch (Throwable err) {
                RiftCompanionClient.LOGGER.warn("Failed to read riftcompanion.json, using defaults: {}", err.getMessage());
            }
        }
        return new CompanionConfig();
    }

    public synchronized void save() {
        try {
            Path path = configPath();
            Files.createDirectories(path.getParent());
            Files.writeString(path, GSON.toJson(this), StandardCharsets.UTF_8);
        } catch (Throwable err) {
            RiftCompanionClient.LOGGER.warn("Failed to save riftcompanion.json: {}", err.getMessage());
        }
    }

    public static int clampScaleOffset(int value) {
        return Math.max(MIN_SCALE_OFFSET, Math.min(MAX_SCALE_OFFSET, value));
    }

    public int getScaleOffset() {
        return clampScaleOffset(scaleOffset);
    }

    public boolean setScaleOffset(int next) {
        int normalized = clampScaleOffset(next);
        if (normalized == this.scaleOffset) {
            return false;
        }
        this.scaleOffset = normalized;
        save();
        return true;
    }

    public boolean resetScaleOffset() {
        return setScaleOffset(DEFAULT_SCALE_OFFSET);
    }

    public boolean isToastsEnabled() {
        return toastsEnabled;
    }

    public void setToastsEnabled(boolean enabled) {
        this.toastsEnabled = enabled;
        save();
    }

    public boolean isShowServerPresence() {
        return showServerPresence;
    }

    public void setShowServerPresence(boolean enabled) {
        this.showServerPresence = enabled;
        save();
    }

    public boolean isShowPauseMenuButton() {
        return showPauseMenuButton;
    }

    public void setShowPauseMenuButton(boolean enabled) {
        this.showPauseMenuButton = enabled;
        save();
    }
}
