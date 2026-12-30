package app.rift.companion.avatar.core;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Pure-Java per-entity {@link AvatarAnimator} registry with bounded idle eviction,
 * safe for both local player, Wardrobe 3D preview stage, and remote multiplayer players.
 */
public final class AvatarAnimatorRegistry {
    private static final int MAX_ENTRIES = 128;
    private static final long IDLE_EVICT_MS = 60_000L;

    private static final class Entry {
        final AvatarAnimator animator = new AvatarAnimator();
        long lastTouchedMs = System.currentTimeMillis();
    }

    private final Map<String, Entry> entries = new LinkedHashMap<>(16, 0.75F, true);
    private volatile AvatarScriptRuntime scriptRuntime = AvatarScriptRuntime.NOOP;

    public synchronized AvatarAnimator getOrCreate(String playerKey) {
        if (playerKey == null || playerKey.isBlank()) {
            playerKey = "__local__";
        }
        long now = System.currentTimeMillis();
        Entry entry = entries.get(playerKey);
        if (entry == null) {
            evictIfNeeded(now);
            entry = new Entry();
            entries.put(playerKey, entry);
        }
        entry.lastTouchedMs = now;
        return entry.animator;
    }

    public synchronized AvatarAnimator find(String playerKey) {
        if (playerKey == null || playerKey.isBlank()) return null;
        Entry e = entries.get(playerKey);
        return e != null ? e.animator : null;
    }

    public synchronized void clear(String playerKey) {
        if (playerKey != null) entries.remove(playerKey);
    }

    public synchronized void clearAll() {
        entries.clear();
    }

    public AvatarScriptRuntime getScriptRuntime() {
        return scriptRuntime;
    }

    public void setScriptRuntime(AvatarScriptRuntime runtime) {
        this.scriptRuntime = runtime != null ? runtime : AvatarScriptRuntime.NOOP;
    }

    private void evictIfNeeded(long now) {
        if (entries.size() < MAX_ENTRIES) return;
        Iterator<Map.Entry<String, Entry>> it = entries.entrySet().iterator();
        while (it.hasNext() && entries.size() >= MAX_ENTRIES) {
            Map.Entry<String, Entry> e = it.next();
            if (now - e.getValue().lastTouchedMs > IDLE_EVICT_MS || entries.size() >= MAX_ENTRIES) {
                it.remove();
            }
        }
    }
}
