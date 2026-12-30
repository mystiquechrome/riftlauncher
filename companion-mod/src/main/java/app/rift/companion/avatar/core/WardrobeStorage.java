package app.rift.companion.avatar.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.stream.Stream;

/**
 * Pure-Java wardrobe asset registry, local folder scanner, hot-reload watcher,
 * and persistent loadout manager ({@code <gameDir>/rift_wardrobe/}).
 * <p>
 * Folder layout (like Figura's {@code avatars/}):
 * - {@code rift_wardrobe/models/}    — custom full player models ({@code *.bbmodel} or subfolders)
 * - {@code rift_wardrobe/cosmetics/} — stackable cosmetics ({@code *.bbmodel} or subfolders)
 * - {@code rift_wardrobe/*.bbmodel}  — auto-classified by vanilla limb coverage
 * - {@code rift_wardrobe/loadout.json} — persisted active avatar, equipped cosmetics & vanilla part overrides
 */
public final class WardrobeStorage {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static final long HOT_RELOAD_INTERVAL_MS = 650L;

    public record LoadError(String fileName, String message) {}

    /** Saved outfit preset (base model + stacked cosmetics + optional vanilla body part override). */
    public record SavedLook(
            String id,
            String name,
            String avatarId,
            List<String> cosmeticIds,
            Integer vanillaMaskOverrideBits
    ) {}

    private final Path rootDir;
    private final Path modelsDir;
    private final Path cosmeticsDir;
    private final Path loadoutFile;

    private final List<WardrobeAsset> builtInAssets;
    private volatile List<WardrobeAsset> allAssets = List.of();
    private volatile Map<String, WardrobeAsset> assetsById = Map.of();
    private volatile List<LoadError> recentErrors = List.of();

    // Fingerprint map for lightweight hot-reload detection: filePath -> "mtime:size"
    private final Map<Path, String> fileFingerprints = new HashMap<>();
    private long lastPollMs = 0L;
    private final AtomicLong generation = new AtomicLong(1L);

    // Current local player wardrobe loadout
    private volatile String activeAvatarId = null; // null = vanilla player model
    private final Set<String> equippedCosmeticIds = Collections.synchronizedSet(new LinkedHashSet<>());
    private volatile Integer vanillaMaskOverrideBits = null; // null = auto from active avatar
    private volatile String manualAnimationName = null;
    private volatile double manualAnimStartSec = 0.0;
    private final List<SavedLook> savedLooks = Collections.synchronizedList(new ArrayList<>());

    private final CopyOnWriteArrayList<Consumer<String>> reloadListeners = new CopyOnWriteArrayList<>();
    private final CopyOnWriteArrayList<Runnable> loadoutListeners = new CopyOnWriteArrayList<>();

    public WardrobeStorage(Path rootDir) {
        this.rootDir = rootDir;
        this.modelsDir = rootDir.resolve("models");
        this.cosmeticsDir = rootDir.resolve("cosmetics");
        this.loadoutFile = rootDir.resolve("loadout.json");
        this.builtInAssets = BuiltInPresets.loadAll();
    }

    public Path rootDir() { return rootDir; }
    public Path modelsDir() { return modelsDir; }
    public Path cosmeticsDir() { return cosmeticsDir; }
    public long generation() { return generation.get(); }

    public void addReloadListener(Consumer<String> listener) {
        reloadListeners.addIfAbsent(listener);
    }

    public void removeReloadListener(Consumer<String> listener) {
        reloadListeners.remove(listener);
    }

    public void addLoadoutListener(Runnable listener) {
        if (listener != null) loadoutListeners.addIfAbsent(listener);
    }

    public void removeLoadoutListener(Runnable listener) {
        loadoutListeners.remove(listener);
    }

    private void notifyLoadoutListeners() {
        for (Runnable r : loadoutListeners) {
            try {
                r.run();
            } catch (Throwable ignored) {
            }
        }
    }

    /** Creates folder layout + helpful README and performs initial load of assets & saved loadout. */
    public synchronized void initialize() {
        ensureDirectoriesExist();
        reloadAllInternal(false);
        loadLoadout();
    }

    private void ensureDirectoriesExist() {
        try {
            Files.createDirectories(modelsDir);
            Files.createDirectories(cosmeticsDir);
            Path readme = rootDir.resolve("README.txt");
            if (!Files.exists(readme)) {
                String guide = """
                        Rift Wardrobe — Blockbench (.bbmodel) Models & Cosmetics
                        ========================================================

                        Drop Blockbench .bbmodel files (or folders containing a .bbmodel + textures + optional avatar.json):
                          - models/     -> Full custom player models (replaces vanilla body parts)
                          - cosmetics/  -> Stackable 3D accessories (hats, ears, wings, tails, pets)

                        Floating pets:
                          Put all parts in a single PetRoot group with feet at (0, 0, 0).
                          Save the .bbmodel in cosmetics/ without a sidecar to use the default movement.
                          Use PetHead and PetBody instead of vanilla bindings like Head and Body.
                          Optional groups: PetEyes, PetEarL/R, PetAntennaL/R, PetPawL/R, PetTail.
                          Use the + card in Cosmetics > Pets to get an editable example with avatar.json.

                        Figura-compatible bone names:
                          Head, Body, RightArm, LeftArm, RightLeg, LeftLeg, Cape, LeftElytra, RightElytra, World

                        Textures:
                          - Embedded PNGs inside .bbmodel work automatically
                          - Name a texture "skin" / "player_skin" to wrap the player's live Minecraft skin
                          - Add a matching "<name>_e.png" texture for fullbright emissive glow

                        Live Hot-Reload:
                          Save your .bbmodel in Blockbench (Ctrl+S / Cmd+S) and Rift reloads it automatically!
                        """;
                Files.writeString(readme, guide, StandardCharsets.UTF_8);
            }
        } catch (IOException ignored) {
        }
    }

    /** Extract an independent editable project. Never overwrite an author's work. */
    public synchronized Path createPetTemplate() throws IOException {
        Files.createDirectories(cosmeticsDir);
        String model = BuiltInPresets.resource("zip/zip.bbmodel");
        JsonObject manifest = JsonParser.parseString(BuiltInPresets.resource("zip/avatar.json")).getAsJsonObject();
        for (int i = 1; ; i++) {
            Path folder = cosmeticsDir.resolve("zip-" + i);
            try {
                Files.createDirectory(folder);
            } catch (FileAlreadyExistsException exists) {
                continue;
            }
            manifest.addProperty("name", "Zip " + i);
            Files.writeString(folder.resolve("avatar.json"), GSON.toJson(manifest), StandardOpenOption.CREATE_NEW);
            Files.writeString(folder.resolve("zip.bbmodel"), model, StandardOpenOption.CREATE_NEW);
            reloadNow();
            return folder;
        }
    }

    /** Forces a full rescan of disk models & cosmetics. */
    public synchronized void reloadNow() {
        ensureDirectoriesExist();
        String changed = reloadAllInternal(true);
        notifyReloadListeners(changed);
    }

    /**
     * Lightweight poll called from client tick. Checks file timestamps/sizes every ~650ms
     * and automatically hot-reloads any modified/added/removed {@code .bbmodel}, {@code avatar.json}, or {@code .png}.
     */
    public void pollHotReload() {
        long now = System.currentTimeMillis();
        if (now - lastPollMs < HOT_RELOAD_INTERVAL_MS) return;
        lastPollMs = now;

        Map<Path, String> current = scanFingerprints();
        if (current.equals(fileFingerprints)) return;

        synchronized (this) {
            if (current.equals(fileFingerprints)) return;
            String changedLabel = findFirstChangedName(fileFingerprints, current);
            reloadAllInternal(true);
            notifyReloadListeners(changedLabel);
        }
    }

    private void notifyReloadListeners(String changedLabel) {
        for (Consumer<String> listener : reloadListeners) {
            try {
                listener.accept(changedLabel);
            } catch (Throwable ignored) {
            }
        }
    }

    private Map<Path, String> scanFingerprints() {
        Map<Path, String> fp = new HashMap<>();
        scanFingerprintsIn(rootDir, 0, fp);
        return fp;
    }

    private void scanFingerprintsIn(Path dir, int depth, Map<Path, String> out) {
        if (depth > 3 || !Files.isDirectory(dir)) return;
        try (Stream<Path> stream = Files.list(dir)) {
            stream.forEach(p -> {
                try {
                    String name = p.getFileName().toString();
                    if (name.startsWith(".")) return;
                    if (Files.isDirectory(p)) {
                        scanFingerprintsIn(p, depth + 1, out);
                    } else if (isWatchableFile(name)) {
                        long mtime = Files.getLastModifiedTime(p).toMillis();
                        long size = Files.size(p);
                        out.put(p, mtime + ":" + size);
                    }
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static boolean isWatchableFile(String fileName) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        return lower.endsWith(".bbmodel")
                || lower.endsWith(".png")
                || lower.equals("avatar.json")
                || lower.endsWith(".meta.json");
    }

    private static String findFirstChangedName(Map<Path, String> oldFp, Map<Path, String> newFp) {
        for (Map.Entry<Path, String> e : newFp.entrySet()) {
            String prev = oldFp.get(e.getKey());
            if (!e.getValue().equals(prev)) {
                return e.getKey().getFileName().toString();
            }
        }
        return null;
    }

    private String reloadAllInternal(boolean bumpGen) {
        fileFingerprints.clear();
        fileFingerprints.putAll(scanFingerprints());

        List<WardrobeAsset> localModels = new ArrayList<>();
        List<WardrobeAsset> localCosmetics = new ArrayList<>();
        List<LoadError> errors = new ArrayList<>();

        // 1. Scan models/ (forced AVATAR unless manifest explicitly says cosmetic)
        scanFolder(modelsDir, WardrobeAsset.Kind.AVATAR, localModels, localCosmetics, errors);
        // 2. Scan cosmetics/ (forced COSMETIC unless manifest explicitly says avatar)
        scanFolder(cosmeticsDir, WardrobeAsset.Kind.COSMETIC, localModels, localCosmetics, errors);
        // 3. Scan top-level loose .bbmodel files directly in rift_wardrobe/ (auto-classified)
        scanLooseRootFiles(localModels, localCosmetics, errors);

        Comparator<WardrobeAsset> byName = Comparator.comparing(WardrobeAsset::displayName, String.CASE_INSENSITIVE_ORDER);
        localModels.sort(byName);
        localCosmetics.sort(byName);

        List<WardrobeAsset> combined = new ArrayList<>();
        combined.addAll(localModels);
        combined.addAll(localCosmetics);
        combined.addAll(builtInAssets);

        Map<String, WardrobeAsset> map = new LinkedHashMap<>();
        for (WardrobeAsset a : combined) {
            map.putIfAbsent(a.id(), a);
        }

        this.allAssets = List.copyOf(map.values());
        this.assetsById = Collections.unmodifiableMap(map);
        this.recentErrors = List.copyOf(errors);

        // Clean up active IDs if a local file was deleted
        if (activeAvatarId != null && !map.containsKey(activeAvatarId)) {
            activeAvatarId = null;
        }
        synchronized (equippedCosmeticIds) {
            equippedCosmeticIds.removeIf(id -> !map.containsKey(id));
        }

        if (bumpGen) {
            generation.incrementAndGet();
        }
        return null;
    }

    private void scanLooseRootFiles(
            List<WardrobeAsset> modelsOut,
            List<WardrobeAsset> cosmeticsOut,
            List<LoadError> errors
    ) {
        if (!Files.isDirectory(rootDir)) return;
        try (Stream<Path> s = Files.list(rootDir)) {
            s.forEach(p -> {
                if (!Files.isRegularFile(p)) return;
                String name = p.getFileName().toString();
                if (name.toLowerCase(Locale.ROOT).endsWith(".bbmodel")) {
                    loadSingleBbmodel(p, rootDir, null, modelsOut, cosmeticsOut, errors);
                }
            });
        } catch (IOException ignored) {
        }
    }

    private void scanFolder(
            Path dir,
            WardrobeAsset.Kind defaultKind,
            List<WardrobeAsset> modelsOut,
            List<WardrobeAsset> cosmeticsOut,
            List<LoadError> errors
    ) {
        if (!Files.isDirectory(dir)) return;
        try (Stream<Path> s = Files.list(dir)) {
            s.forEach(entry -> {
                String name = entry.getFileName().toString();
                if (name.startsWith(".")) return;
                if (Files.isRegularFile(entry) && name.toLowerCase(Locale.ROOT).endsWith(".bbmodel")) {
                    loadSingleBbmodel(entry, dir, defaultKind, modelsOut, cosmeticsOut, errors);
                } else if (Files.isDirectory(entry)) {
                    // Figura-style subfolder: find first .bbmodel inside it + avatar.json
                    Path bb = findBbmodelInSubfolder(entry);
                    if (bb != null) {
                        loadSingleBbmodel(bb, entry, defaultKind, modelsOut, cosmeticsOut, errors);
                    }
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static Path findBbmodelInSubfolder(Path folder) {
        try (Stream<Path> s = Files.list(folder)) {
            return s.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".bbmodel"))
                    .sorted(Comparator.comparing(p -> p.getFileName().toString()))
                    .findFirst()
                    .orElse(null);
        } catch (IOException ignored) {
            return null;
        }
    }

    private void loadSingleBbmodel(
            Path bbFile,
            Path assetDir,
            WardrobeAsset.Kind folderKind,
            List<WardrobeAsset> modelsOut,
            List<WardrobeAsset> cosmeticsOut,
            List<LoadError> errors
    ) {
        String fileName = bbFile.getFileName().toString();
        String baseName = fileName.substring(0, fileName.length() - ".bbmodel".length());
        try {
            byte[] bytes = Files.readAllBytes(bbFile);
            long mtime = Files.getLastModifiedTime(bbFile).toMillis();

            // Read optional sidecar manifest: "<baseName>.meta.json" or subfolder "avatar.json"
            AvatarManifest manifest = AvatarManifest.EMPTY;
            Path sidecar = bbFile.resolveSibling(baseName + ".meta.json");
            if (Files.isRegularFile(sidecar)) {
                manifest = AvatarManifest.parseJson(Files.readString(sidecar, StandardCharsets.UTF_8));
            } else if (!assetDir.equals(rootDir) && !assetDir.equals(modelsDir) && !assetDir.equals(cosmeticsDir)) {
                Path folderMeta = assetDir.resolve("avatar.json");
                if (Files.isRegularFile(folderMeta)) {
                    manifest = AvatarManifest.parseJson(Files.readString(folderMeta, StandardCharsets.UTF_8));
                }
            }

            BbModel model = BbModelParser.parse(bytes, prettifyName(baseName));

            WardrobeAsset.Kind resolvedKind;
            if ("avatar".equals(manifest.kind()) || "model".equals(manifest.kind())) {
                resolvedKind = WardrobeAsset.Kind.AVATAR;
            } else if ("cosmetic".equals(manifest.kind()) || "accessory".equals(manifest.kind())) {
                resolvedKind = WardrobeAsset.Kind.COSMETIC;
            } else if (folderKind != null) {
                resolvedKind = folderKind;
            } else {
                resolvedKind = inferKindFromModel(model);
            }

            String displayName = !manifest.name().isBlank()
                    ? manifest.name()
                    : (!model.name().isBlank() && !"Model".equals(model.name()) ? model.name() : prettifyName(baseName));

            String slot = resolvedKind == WardrobeAsset.Kind.AVATAR
                    ? "model"
                    : (!"other".equals(manifest.slot()) ? manifest.slot() : inferSlotFromModel(model));

            String relId = "local:" + rootDir.relativize(bbFile).toString().replace('\\', '/');
            WardrobeAsset asset = new WardrobeAsset(
                    relId, displayName, resolvedKind, slot, model, manifest,
                    false, bbFile, assetDir, mtime
            );

            if (resolvedKind == WardrobeAsset.Kind.AVATAR) {
                modelsOut.add(asset);
            } else {
                cosmeticsOut.add(asset);
            }
        } catch (Throwable err) {
            errors.add(new LoadError(fileName, err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName()));
        }
    }

    private static WardrobeAsset.Kind inferKindFromModel(BbModel model) {
        Set<VanillaBone> limbs = EnumSet.noneOf(VanillaBone.class);
        collectBones(model.roots(), limbs);
        int coreLimbs = 0;
        if (limbs.contains(VanillaBone.HEAD)) coreLimbs++;
        if (limbs.contains(VanillaBone.BODY)) coreLimbs++;
        if (limbs.contains(VanillaBone.RIGHT_ARM) || limbs.contains(VanillaBone.LEFT_ARM)) coreLimbs++;
        if (limbs.contains(VanillaBone.RIGHT_LEG) || limbs.contains(VanillaBone.LEFT_LEG)) coreLimbs++;
        return coreLimbs >= 3 ? WardrobeAsset.Kind.AVATAR : WardrobeAsset.Kind.COSMETIC;
    }

    private static String inferSlotFromModel(BbModel model) {
        Set<VanillaBone> bones = EnumSet.noneOf(VanillaBone.class);
        collectBones(model.roots(), bones);
        if (bones.contains(VanillaBone.HEAD)) return "hat";
        if (bones.contains(VanillaBone.LEFT_ELYTRA) || bones.contains(VanillaBone.RIGHT_ELYTRA)) return "wings";
        if (bones.contains(VanillaBone.CAPE)) return "cape";
        if (bones.contains(VanillaBone.BODY)) return "back";
        if (bones.contains(VanillaBone.RIGHT_ARM) || bones.contains(VanillaBone.LEFT_ARM)) return "arm";
        return "other";
    }

    private static void collectBones(List<BbModel.BbNode> nodes, Set<VanillaBone> out) {
        for (BbModel.BbNode n : nodes) {
            if (n.vanillaBone() != null) out.add(n.vanillaBone());
            collectBones(n.children(), out);
        }
    }

    private static String prettifyName(String raw) {
        if (raw == null || raw.isBlank()) return "Model";
        String spaced = raw.replace('_', ' ').replace('-', ' ').trim();
        if (spaced.isEmpty()) return "Model";
        return Character.toUpperCase(spaced.charAt(0)) + spaced.substring(1);
    }

    // ==================== QUERIES ====================

    public List<WardrobeAsset> getModels() {
        List<WardrobeAsset> out = new ArrayList<>();
        for (WardrobeAsset a : allAssets) {
            if (a.kind() == WardrobeAsset.Kind.AVATAR) out.add(a);
        }
        return out;
    }

    public List<WardrobeAsset> getCosmetics() {
        List<WardrobeAsset> out = new ArrayList<>();
        for (WardrobeAsset a : allAssets) {
            if (a.kind() == WardrobeAsset.Kind.COSMETIC) out.add(a);
        }
        return out;
    }

    public List<WardrobeAsset> getAllAssets() {
        return allAssets;
    }

    public WardrobeAsset findById(String id) {
        return id != null ? assetsById.get(id) : null;
    }

    public List<LoadError> getRecentErrors() {
        return recentErrors;
    }

    // ==================== ACTIVE LOADOUT ====================

    public String getActiveAvatarId() {
        return activeAvatarId;
    }

    public WardrobeAsset getActiveAvatar() {
        return activeAvatarId != null ? assetsById.get(activeAvatarId) : null;
    }

    public void setActiveAvatar(String id) {
        if (id != null && !assetsById.containsKey(id)) return;
        this.activeAvatarId = id;
        // Reset per-part override when switching base avatar so the new avatar's own mask applies cleanly
        this.vanillaMaskOverrideBits = null;
        this.manualAnimationName = null;
        saveLoadout();
    }

    public boolean isCosmeticEquipped(String id) {
        return id != null && equippedCosmeticIds.contains(id);
    }

    public List<WardrobeAsset> getEquippedCosmetics() {
        List<WardrobeAsset> out = new ArrayList<>();
        synchronized (equippedCosmeticIds) {
            for (String id : equippedCosmeticIds) {
                WardrobeAsset a = assetsById.get(id);
                if (a != null) out.add(a);
            }
        }
        return out;
    }

    public int getEquippedCosmeticsCount() {
        return equippedCosmeticIds.size();
    }

    public boolean toggleCosmetic(String id) {
        WardrobeAsset selected = findById(id);
        if (selected == null || selected.kind() != WardrobeAsset.Kind.COSMETIC) return false;
        boolean added;
        synchronized (equippedCosmeticIds) {
            if (equippedCosmeticIds.contains(id)) {
                equippedCosmeticIds.remove(id);
                added = false;
            } else {
                if (selected.isPet()) {
                    equippedCosmeticIds.removeIf(previous -> {
                        WardrobeAsset asset = findById(previous);
                        return asset != null && asset.isPet();
                    });
                }
                equippedCosmeticIds.add(id);
                added = true;
            }
        }
        saveLoadout();
        return added;
    }

    public void clearAllCosmetics() {
        equippedCosmeticIds.clear();
        saveLoadout();
    }

    /** Computes the effective vanilla body part hide mask (active avatar + cosmetics + manual user toggles). */
    public VanillaPartMask getEffectiveVanillaMask() {
        return computeEffectiveMask(getActiveAvatar(), getEquippedCosmetics(), true);
    }

    /**
     * Computes effective vanilla body mask for arbitrary avatar + cosmetics (used by hover preview & 3D thumbnails
     * without mutating the active loadout).
     */
    public VanillaPartMask computeEffectiveMask(
            WardrobeAsset avatar,
            List<WardrobeAsset> cosmetics,
            boolean includeManualOverride
    ) {
        if (includeManualOverride && vanillaMaskOverrideBits != null) {
            return new VanillaPartMask(vanillaMaskOverrideBits);
        }
        VanillaPartMask mask = VanillaPartMask.NONE;
        if (avatar != null) {
            mask = mask.or(avatar.defaultVanillaMask());
        }
        if (cosmetics != null) {
            for (WardrobeAsset cos : cosmetics) {
                mask = mask.or(cos.defaultVanillaMask());
            }
        }
        return mask;
    }

    // ==================== SAVED LOOKS (OUTFIT PRESETS) ====================

    public List<SavedLook> getSavedLooks() {
        synchronized (savedLooks) {
            return List.copyOf(savedLooks);
        }
    }

    public SavedLook saveCurrentLook(String preferredName) {
        String id = "look_" + System.currentTimeMillis();
        List<String> cosCopy;
        synchronized (equippedCosmeticIds) {
            cosCopy = List.copyOf(equippedCosmeticIds);
        }
        String name;
        synchronized (savedLooks) {
            if (preferredName != null && !preferredName.isBlank()) {
                name = preferredName.trim();
            } else {
                WardrobeAsset av = getActiveAvatar();
                String base = av != null ? av.displayName() : "Vanilla";
                name = base + " #" + (savedLooks.size() + 1);
            }
            SavedLook look = new SavedLook(id, name, activeAvatarId, cosCopy, vanillaMaskOverrideBits);
            savedLooks.add(0, look);
            saveLoadout();
            return look;
        }
    }

    public boolean applyLook(String lookId) {
        if (lookId == null) return false;
        SavedLook found = null;
        synchronized (savedLooks) {
            for (SavedLook l : savedLooks) {
                if (lookId.equals(l.id())) {
                    found = l;
                    break;
                }
            }
        }
        if (found == null) return false;
        this.activeAvatarId = (found.avatarId() != null && assetsById.containsKey(found.avatarId()))
                ? found.avatarId()
                : null;
        synchronized (equippedCosmeticIds) {
            equippedCosmeticIds.clear();
            for (String cid : found.cosmeticIds()) {
                if (assetsById.containsKey(cid)) {
                    equippedCosmeticIds.add(cid);
                }
            }
        }
        this.vanillaMaskOverrideBits = found.vanillaMaskOverrideBits();
        this.manualAnimationName = null;
        saveLoadout();
        return true;
    }

    public boolean deleteLook(String lookId) {
        if (lookId == null) return false;
        boolean removed;
        synchronized (savedLooks) {
            removed = savedLooks.removeIf(l -> lookId.equals(l.id()));
        }
        if (removed) saveLoadout();
        return removed;
    }

    public boolean isLookActive(SavedLook look) {
        if (look == null) return false;
        if (activeAvatarId == null ? look.avatarId() != null : !activeAvatarId.equals(look.avatarId())) {
            return false;
        }
        synchronized (equippedCosmeticIds) {
            if (equippedCosmeticIds.size() != look.cosmeticIds().size()) return false;
            return equippedCosmeticIds.containsAll(look.cosmeticIds());
        }
    }

    // ==================== STUDIO INSPECTOR METRICS ====================

    /** Collects distinct vanilla/Figura bones bound inside the asset's model tree. */
    public static Set<VanillaBone> collectBoundBones(WardrobeAsset asset) {
        Set<VanillaBone> out = EnumSet.noneOf(VanillaBone.class);
        if (asset != null && asset.model() != null) {
            collectBones(asset.model().roots(), out);
        }
        return out;
    }

    /** Lightweight complexity score (quads + bone overhead) for Creator Studio budgeting. */
    public static int computeComplexity(WardrobeAsset asset) {
        if (asset == null || asset.model() == null) return 0;
        BbModel.Stats s = asset.model().stats();
        return s.quadCount() + s.boneCount() * 2;
    }

    public boolean hasManualMaskOverride() {
        return vanillaMaskOverrideBits != null;
    }

    public void toggleVanillaPartHidden(VanillaPartMask.Part part) {
        VanillaPartMask next = getEffectiveVanillaMask().toggle(part);
        this.vanillaMaskOverrideBits = next.bits();
        saveLoadout();
    }

    public void setVanillaMaskOverride(VanillaPartMask mask) {
        this.vanillaMaskOverrideBits = mask != null ? mask.bits() : null;
        saveLoadout();
    }

    public void resetVanillaMaskOverride() {
        this.vanillaMaskOverrideBits = null;
        saveLoadout();
    }

    public String getManualAnimationName() {
        return manualAnimationName;
    }

    public double getManualAnimStartSec() {
        return manualAnimStartSec;
    }

    public void setManualAnimation(String name, double currentLifeTimeSec) {
        this.manualAnimationName = (name == null || name.isBlank()) ? null : name;
        this.manualAnimStartSec = currentLifeTimeSec;
    }

    /** Emote entry available to the player (built-in or authored on active avatar/cosmetics). */
    public record EmoteEntry(
            AnimationGraph.EmoteDef def,
            BbModel.BbAnimation clip,
            String translationKey,
            boolean builtIn
    ) {}

    /** Collects all playable emotes: custom emotes from active avatar/cosmetics followed by built-in emotes. */
    public List<EmoteEntry> getAvailableEmotes() {
        List<EmoteEntry> out = new ArrayList<>();
        Set<String> seenIds = new LinkedHashSet<>();

        WardrobeAsset avatar = getActiveAvatar();
        collectAssetEmotes(avatar, seenIds, out);
        for (WardrobeAsset cos : getEquippedCosmetics()) {
            collectAssetEmotes(cos, seenIds, out);
        }
        for (BuiltInEmotes.BuiltInEmote b : BuiltInEmotes.all()) {
            if (seenIds.add(b.def().id())) {
                out.add(new EmoteEntry(b.def(), b.clip(), b.translationKey(), true));
            }
        }
        return out;
    }

    private static void collectAssetEmotes(WardrobeAsset asset, Set<String> seenIds, List<EmoteEntry> out) {
        if (asset == null || asset.model() == null) return;
        for (AnimationGraph.EmoteDef ed : asset.resolvedGraph().emotes()) {
            BbModel.BbAnimation clip = asset.model().findAnimation(ed.animationName());
            if (clip != null && seenIds.add(ed.id())) {
                out.add(new EmoteEntry(ed, clip, null, false));
            }
        }
        // Also auto-expose Blockbench animations prefixed with "emote." or "emote_" if not explicitly declared
        for (BbModel.BbAnimation anim : asset.model().animations()) {
            String lower = anim.name().toLowerCase(Locale.ROOT);
            if (lower.startsWith("emote.") || lower.startsWith("emote_")) {
                String cleanName = anim.name().substring(6).replace('_', ' ');
                String id = "model:" + asset.id() + ":" + lower;
                if (seenIds.add(id)) {
                    AnimationGraph.EmoteDef autoDef = new AnimationGraph.EmoteDef(
                            id,
                            cleanName.isBlank() ? anim.name() : cleanName,
                            anim.name(),
                            anim.loopMode() == BbModel.LoopMode.LOOP,
                            false,
                            true,
                            anim.overrideVanilla(),
                            0.14F,
                            0.18F,
                            BoneMask.ALL,
                            List.of(),
                            null
                    );
                    out.add(new EmoteEntry(autoDef, anim, null, false));
                }
            }
        }
    }

    /** Collects all distinct animation names across active avatar + equipped cosmetics. */
    public List<String> getAvailableAnimations() {
        Set<String> names = new LinkedHashSet<>();
        WardrobeAsset avatar = getActiveAvatar();
        if (avatar != null && avatar.model() != null) {
            for (BbModel.BbAnimation a : avatar.model().animations()) {
                names.add(a.name());
            }
        }
        for (WardrobeAsset cos : getEquippedCosmetics()) {
            if (cos.model() != null) {
                for (BbModel.BbAnimation a : cos.model().animations()) {
                    names.add(a.name());
                }
            }
        }
        return new ArrayList<>(names);
    }

    // ==================== PERSISTENCE ====================

    private void loadLoadout() {
        if (!Files.isRegularFile(loadoutFile)) return;
        try {
            JsonObject obj = JsonParser.parseString(Files.readString(loadoutFile, StandardCharsets.UTF_8)).getAsJsonObject();
            if (obj.has("active_avatar") && !obj.get("active_avatar").isJsonNull()) {
                String av = obj.get("active_avatar").getAsString();
                if (assetsById.containsKey(av)) {
                    activeAvatarId = av;
                }
            }
            if (obj.has("cosmetics") && obj.get("cosmetics").isJsonArray()) {
                synchronized (equippedCosmeticIds) {
                    equippedCosmeticIds.clear();
                    for (JsonElement el : obj.getAsJsonArray("cosmetics")) {
                        if (el.isJsonPrimitive()) {
                            String id = el.getAsString();
                            if (assetsById.containsKey(id)) {
                                equippedCosmeticIds.add(id);
                            }
                        }
                    }
                }
            }
            if (obj.has("vanilla_mask_override") && obj.get("vanilla_mask_override").isJsonArray()) {
                List<String> names = new ArrayList<>();
                for (JsonElement el : obj.getAsJsonArray("vanilla_mask_override")) {
                    if (el.isJsonPrimitive()) names.add(el.getAsString());
                }
                vanillaMaskOverrideBits = VanillaPartMask.fromNames(names).bits();
            }
            if (obj.has("looks") && obj.get("looks").isJsonArray()) {
                synchronized (savedLooks) {
                    savedLooks.clear();
                    for (JsonElement el : obj.getAsJsonArray("looks")) {
                        if (!el.isJsonObject()) continue;
                        JsonObject lo = el.getAsJsonObject();
                        String lid = lo.has("id") ? lo.get("id").getAsString() : null;
                        String lname = lo.has("name") ? lo.get("name").getAsString() : "Look";
                        if (lid == null || lid.isBlank()) continue;
                        String lav = (lo.has("avatar_id") && !lo.get("avatar_id").isJsonNull())
                                ? lo.get("avatar_id").getAsString()
                                : null;
                        List<String> lcos = new ArrayList<>();
                        if (lo.has("cosmetics") && lo.get("cosmetics").isJsonArray()) {
                            for (JsonElement ce : lo.getAsJsonArray("cosmetics")) {
                                if (ce.isJsonPrimitive()) lcos.add(ce.getAsString());
                            }
                        }
                        Integer lmask = null;
                        if (lo.has("vanilla_mask_override") && lo.get("vanilla_mask_override").isJsonArray()) {
                            List<String> mnames = new ArrayList<>();
                            for (JsonElement me : lo.getAsJsonArray("vanilla_mask_override")) {
                                if (me.isJsonPrimitive()) mnames.add(me.getAsString());
                            }
                            lmask = VanillaPartMask.fromNames(mnames).bits();
                        }
                        savedLooks.add(new SavedLook(lid, lname, lav, List.copyOf(lcos), lmask));
                    }
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void saveLoadout() {
        try {
            Files.createDirectories(rootDir);
            JsonObject obj = new JsonObject();
            if (activeAvatarId != null) {
                obj.addProperty("active_avatar", activeAvatarId);
            }
            JsonArray cosArr = new JsonArray();
            synchronized (equippedCosmeticIds) {
                for (String id : equippedCosmeticIds) {
                    cosArr.add(id);
                }
            }
            obj.add("cosmetics", cosArr);
            if (vanillaMaskOverrideBits != null) {
                JsonArray maskArr = new JsonArray();
                for (String name : new VanillaPartMask(vanillaMaskOverrideBits).toNames()) {
                    maskArr.add(name);
                }
                obj.add("vanilla_mask_override", maskArr);
            }
            synchronized (savedLooks) {
                if (!savedLooks.isEmpty()) {
                    JsonArray looksArr = new JsonArray();
                    for (SavedLook l : savedLooks) {
                        JsonObject lo = new JsonObject();
                        lo.addProperty("id", l.id());
                        lo.addProperty("name", l.name());
                        if (l.avatarId() != null) lo.addProperty("avatar_id", l.avatarId());
                        JsonArray lc = new JsonArray();
                        for (String cid : l.cosmeticIds()) lc.add(cid);
                        lo.add("cosmetics", lc);
                        if (l.vanillaMaskOverrideBits() != null) {
                            JsonArray lm = new JsonArray();
                            for (String mn : new VanillaPartMask(l.vanillaMaskOverrideBits()).toNames()) lm.add(mn);
                            lo.add("vanilla_mask_override", lm);
                        }
                        looksArr.add(lo);
                    }
                    obj.add("looks", looksArr);
                }
            }
            Files.writeString(loadoutFile, GSON.toJson(obj), StandardCharsets.UTF_8);
        } catch (IOException ignored) {
        }
        notifyLoadoutListeners();
    }
}
