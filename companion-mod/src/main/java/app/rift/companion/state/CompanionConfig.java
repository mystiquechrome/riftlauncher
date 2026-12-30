package app.rift.companion.state;

import app.rift.companion.RiftCompanionClient;
import app.rift.companion.avatar.core.AvatarScriptRuntime;
import app.rift.companion.avatar.core.AvatarTrustPolicy;
import app.rift.companion.avatar.core.RemoteAvatarRegistry;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import net.fabricmc.loader.api.FabricLoader;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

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
    private String themeMode = "launcher";
    private String transparencyMode = "launcher";
    private boolean toastsEnabled = true;
    private boolean showServerPresence = true;
    private boolean showPauseMenuButton = true;
    private String avatarTrustPreset = "balanced";
    private String wasmScriptPolicy = "friends";
    private Map<String, String> playerTrustOverrides = new LinkedHashMap<>();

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
                    loaded.themeMode = normalizeThemeMode(loaded.themeMode);
                    loaded.transparencyMode = normalizeTransparencyMode(loaded.transparencyMode);
                    loaded.avatarTrustPreset = AvatarTrustPolicy.Preset.parse(loaded.avatarTrustPreset).id();
                    loaded.wasmScriptPolicy = AvatarScriptRuntime.TrustPolicy.parse(loaded.wasmScriptPolicy).id();
                    if (loaded.playerTrustOverrides == null) {
                        loaded.playerTrustOverrides = new LinkedHashMap<>();
                    }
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

    public static String normalizeThemeMode(String raw) {
        if (raw == null) return "launcher";
        return switch (raw.trim().toLowerCase(java.util.Locale.ROOT)) {
            case "dark" -> "dark";
            case "light" -> "light";
            default -> "launcher";
        };
    }

    public String getThemeMode() {
        return normalizeThemeMode(themeMode);
    }

    public void setThemeMode(String next) {
        String normalized = normalizeThemeMode(next);
        if (!normalized.equals(this.themeMode)) {
            this.themeMode = normalized;
            save();
        }
    }

    public boolean isLightTheme(CompanionState state) {
        String mode = getThemeMode();
        if ("light".equals(mode)) return true;
        if ("dark".equals(mode)) return false;
        return state != null && state.isLauncherLightTheme();
    }

    public static String normalizeTransparencyMode(String raw) {
        if (raw == null) return "launcher";
        return switch (raw.trim().toLowerCase(java.util.Locale.ROOT)) {
            case "on", "true" -> "on";
            case "off", "false" -> "off";
            default -> "launcher";
        };
    }

    public String getTransparencyMode() {
        return normalizeTransparencyMode(transparencyMode);
    }

    public void setTransparencyMode(String next) {
        String normalized = normalizeTransparencyMode(next);
        if (!normalized.equals(this.transparencyMode)) {
            this.transparencyMode = normalized;
            save();
        }
    }

    public boolean isWindowTransparent(CompanionState state) {
        String mode = getTransparencyMode();
        if ("on".equals(mode)) return true;
        if ("off".equals(mode)) return false;
        return state == null || state.isLauncherWindowTransparency();
    }

    public void setWindowTransparent(boolean enabled) {
        setTransparencyMode(enabled ? "on" : "off");
    }

    public AvatarTrustPolicy.Preset getAvatarTrustPreset() {
        return AvatarTrustPolicy.Preset.parse(avatarTrustPreset);
    }

    public void setAvatarTrustPreset(AvatarTrustPolicy.Preset preset) {
        String next = (preset != null ? preset : AvatarTrustPolicy.Preset.BALANCED).id();
        if (!next.equals(this.avatarTrustPreset)) {
            this.avatarTrustPreset = next;
            save();
        }
    }

    public AvatarTrustPolicy.PlayerOverride getPlayerTrustOverride(String rawUuid) {
        String key = RemoteAvatarRegistry.normalizeUuid(rawUuid);
        if (key.isEmpty() || playerTrustOverrides == null) {
            return AvatarTrustPolicy.PlayerOverride.DEFAULT;
        }
        return AvatarTrustPolicy.PlayerOverride.parse(playerTrustOverrides.get(key));
    }

    public synchronized void setPlayerTrustOverride(String rawUuid, AvatarTrustPolicy.PlayerOverride override) {
        String key = RemoteAvatarRegistry.normalizeUuid(rawUuid);
        if (key.isEmpty()) return;
        if (playerTrustOverrides == null) {
            playerTrustOverrides = new LinkedHashMap<>();
        }
        if (override == null || override == AvatarTrustPolicy.PlayerOverride.DEFAULT) {
            if (playerTrustOverrides.remove(key) != null) {
                save();
            }
        } else {
            String prev = playerTrustOverrides.put(key, override.id());
            if (!override.id().equals(prev)) {
                save();
            }
        }
    }

    public synchronized int getHiddenPlayersCount() {
        if (playerTrustOverrides == null) return 0;
        int count = 0;
        for (String v : playerTrustOverrides.values()) {
            if (AvatarTrustPolicy.PlayerOverride.parse(v) == AvatarTrustPolicy.PlayerOverride.HIDDEN) {
                count++;
            }
        }
        return count;
    }

    public synchronized void clearPlayerTrustOverrides() {
        if (playerTrustOverrides != null && !playerTrustOverrides.isEmpty()) {
            playerTrustOverrides.clear();
            save();
        }
    }

    public AvatarScriptRuntime.TrustPolicy getWasmTrustPolicy() {
        return AvatarScriptRuntime.TrustPolicy.parse(wasmScriptPolicy);
    }

    public void setWasmTrustPolicy(AvatarScriptRuntime.TrustPolicy policy) {
        String next = (policy != null ? policy : AvatarScriptRuntime.TrustPolicy.FRIENDS).id();
        if (!next.equals(this.wasmScriptPolicy)) {
            this.wasmScriptPolicy = next;
            save();
        }
    }
}
