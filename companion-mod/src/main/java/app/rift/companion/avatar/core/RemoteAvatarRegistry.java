package app.rift.companion.avatar.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Pure-Java multiplayer avatar, emote, proximity, and paired-emote alignment coordinator.
 * <p>
 * Responsibilities (zero Minecraft client dependencies):
 * <ul>
 *   <li>Stores synchronized remote player loadouts &amp; active emotes keyed by normalized UUID</li>
 *   <li>Estimates server-to-client clock offset so beat-synced &amp; paired emotes stay tightly aligned</li>
 *   <li>Resolves remote models/cosmetics via local {@link WardrobeStorage} (built-ins) + {@link RemoteAssetCache}
 *       while enforcing {@link AvatarTrustPolicy} polygon/texture budgets</li>
 *   <li>Scans nearby emoting players to feed {@link PlayerSnapshot#nearbyEmoteTag()} for reactive triggers</li>
 *   <li>Finds nearby waiting interactive emotes for the in-world {@code [G] Interact} prompt</li>
 *   <li>Computes smooth render-space alignment offsets &amp; facing yaw for TF2-style paired emotes
 *       without ever teleporting server hitboxes</li>
 * </ul>
 */
public final class RemoteAvatarRegistry {
    public static final float MAX_PAIR_ALIGN_DISTANCE = 3.6F;
    private static final float MAX_RENDER_OFFSET_BLOCKS = 1.25F;
    private static final long PAIR_ALIGN_IN_MS = 180L;
    private static final long PAIR_ALIGN_OUT_MS = 220L;
    private static final long DEFAULT_PAIR_DURATION_MS = 1550L;
    private static final long POSITION_STALE_MS = 2500L;

    public record RemoteLoadout(
            String playerId,
            String uuid,
            String avatarId,
            String avatarUrl,
            String avatarSha256,
            List<String> cosmeticIds,
            List<RemoteAssetCache.SyncedAssetRef> remoteAssets,
            Integer vanillaMaskBits,
            long updatedAtMs
    ) {}

    public record RemoteEmote(
            String playerId,
            String uuid,
            String emoteId,
            List<String> tags,
            long startedAtMs,
            boolean looping,
            boolean syncPhase,
            boolean interactive,
            String interactLabel,
            float interactDistance,
            boolean waitingForPartner,
            String partnerUuid,
            String pairSessionId,
            String pairRole,
            Long pairStartAtMs,
            Long pairSeed,
            long revision
    ) {}

    public record PlayerStateSnapshot(
            String uuid,
            String playerId,
            RemoteLoadout loadout,
            RemoteEmote emote
    ) {}

    public record PlayerTransform(
            String uuid,
            String username,
            double x,
            double y,
            double z,
            float bodyYawDeg,
            long updatedAtMs
    ) {}

    public record ActivePair(
            String sessionId,
            String emoteId,
            String initiatorUuid,
            String partnerUuid,
            long serverStartAtMs,
            long localStartAtMs,
            long seed,
            float desiredDistance,
            long revision
    ) {
        public String otherUuid(String selfNormUuid) {
            if (selfNormUuid == null) return null;
            if (selfNormUuid.equals(initiatorUuid)) return partnerUuid;
            if (selfNormUuid.equals(partnerUuid)) return initiatorUuid;
            return null;
        }

        public boolean isInitiator(String selfNormUuid) {
            return selfNormUuid != null && selfNormUuid.equals(initiatorUuid);
        }
    }

    public record ResolvedRemoteLoadout(
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            VanillaPartMask vanillaMask,
            AvatarTrustPolicy.Budget budget,
            int rejectedAssets
    ) {
        public static final ResolvedRemoteLoadout EMPTY = new ResolvedRemoteLoadout(
                null, List.of(), VanillaPartMask.NONE, AvatarTrustPolicy.Budget.NONE, 0
        );

        public boolean hasCustomVisuals() {
            return activeAvatar != null || !cosmetics.isEmpty() || !vanillaMask.isEmpty();
        }
    }

    public record NearbyEmote(String primaryTag, float distance) {
        public static final NearbyEmote NONE = new NearbyEmote("", 999.0F);
    }

    public record InteractCandidate(
            String targetUuid,
            String targetName,
            String emoteId,
            String label,
            float distance
    ) {}

    /**
     * Smooth render-space alignment delta applied ONLY to rendering (never entity hitbox):
     * {@code offsetX/Y/Z} in world blocks, {@code targetBodyYawDeg} in Minecraft yaw degrees,
     * {@code blendWeight} in {@code [0, 1]}.
     */
    public record RenderAlignment(
            float offsetX,
            float offsetY,
            float offsetZ,
            float targetBodyYawDeg,
            float blendWeight
    ) {
        public static final RenderAlignment NONE = new RenderAlignment(0.0F, 0.0F, 0.0F, 0.0F, 0.0F);

        public boolean active() {
            return blendWeight > 1e-4F;
        }
    }

    private final WardrobeStorage localWardrobe;
    private final RemoteAssetCache assetCache;
    private final AtomicLong revisionCounter = new AtomicLong(1L);

    private final Map<String, RemoteLoadout> loadoutsByUuid = new ConcurrentHashMap<>();
    private final Map<String, RemoteEmote> emotesByUuid = new ConcurrentHashMap<>();
    private final Map<String, ActivePair> pairsByUuid = new ConcurrentHashMap<>();
    private final Map<String, PlayerTransform> transformsByUuid = new ConcurrentHashMap<>();
    private final Map<String, Long> appliedEmoteRevByUuid = new ConcurrentHashMap<>();

    // Uploaded local custom assets cache: sha256 -> (modelUrl, manifestUrl)
    public record UploadedAssetUrl(String assetId, String sha256, String modelUrl, String manifestUrl) {}
    private final Map<String, UploadedAssetUrl> uploadedLocalAssetsBySha = new ConcurrentHashMap<>();

    private volatile boolean clockSynced = false;
    private volatile long serverClockOffsetMs = 0L; // serverMs - localMs

    public RemoteAvatarRegistry(WardrobeStorage localWardrobe, RemoteAssetCache assetCache) {
        this.localWardrobe = localWardrobe;
        this.assetCache = assetCache;
    }

    public static String normalizeUuid(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(32);
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c != '-' && !Character.isWhitespace(c)) {
                sb.append(Character.toLowerCase(c));
            }
        }
        return sb.toString();
    }

    public void updateServerClock(long serverTimeMs, long localNowMs) {
        if (serverTimeMs <= 0L) return;
        long sample = serverTimeMs - localNowMs;
        if (!clockSynced) {
            serverClockOffsetMs = sample;
            clockSynced = true;
        } else {
            // Smooth EMA to absorb jitter while staying accurate within a few milliseconds
            serverClockOffsetMs = Math.round(serverClockOffsetMs * 0.75 + sample * 0.25);
        }
    }

    public long estimatedServerTimeMs(long localNowMs) {
        return localNowMs + serverClockOffsetMs;
    }

    public void recordUploadedLocalAsset(String assetId, String sha256, String modelUrl, String manifestUrl) {
        if (sha256 == null || sha256.isBlank() || modelUrl == null || modelUrl.isBlank()) return;
        String key = sha256.trim().toLowerCase(Locale.ROOT);
        uploadedLocalAssetsBySha.put(key, new UploadedAssetUrl(assetId, key, modelUrl, manifestUrl));
    }

    public UploadedAssetUrl findUploadedLocalAsset(String sha256) {
        if (sha256 == null || sha256.isBlank()) return null;
        return uploadedLocalAssetsBySha.get(sha256.trim().toLowerCase(Locale.ROOT));
    }

    // ==================== INCOMING SERVER SYNC EVENTS ====================

    public void applyPlayersState(long serverTimeMs, List<PlayerStateSnapshot> players, long localNowMs) {
        updateServerClock(serverTimeMs, localNowMs);
        if (players == null) return;
        for (PlayerStateSnapshot p : players) {
            if (p == null) continue;
            String uuid = normalizeUuid(p.uuid());
            if (uuid.isEmpty()) continue;
            if (p.loadout() != null) {
                loadoutsByUuid.put(uuid, p.loadout());
            }
            if (p.emote() != null) {
                long rev = revisionCounter.incrementAndGet();
                RemoteEmote e = p.emote();
                emotesByUuid.put(uuid, new RemoteEmote(
                        e.playerId(), uuid, e.emoteId(), e.tags(), e.startedAtMs(),
                        e.looping(), e.syncPhase(), e.interactive(), e.interactLabel(),
                        e.interactDistance(), e.waitingForPartner(),
                        e.partnerUuid() != null ? normalizeUuid(e.partnerUuid()) : null,
                        e.pairSessionId(), e.pairRole(), e.pairStartAtMs(), e.pairSeed(), rev
                ));
            }
        }
    }

    public void applyLoadoutUpdate(RemoteLoadout loadout) {
        if (loadout == null) return;
        String uuid = normalizeUuid(loadout.uuid());
        if (uuid.isEmpty()) return;
        loadoutsByUuid.put(uuid, loadout);
    }

    public void applyEmoteStarted(RemoteEmote emote, long serverTimeMs, long localNowMs) {
        updateServerClock(serverTimeMs, localNowMs);
        if (emote == null) return;
        String uuid = normalizeUuid(emote.uuid());
        if (uuid.isEmpty()) return;
        long rev = revisionCounter.incrementAndGet();
        pairsByUuid.remove(uuid);
        emotesByUuid.put(uuid, new RemoteEmote(
                emote.playerId(), uuid, emote.emoteId(), emote.tags(), emote.startedAtMs(),
                emote.looping(), emote.syncPhase(), emote.interactive(), emote.interactLabel(),
                emote.interactDistance(), emote.waitingForPartner(),
                emote.partnerUuid() != null ? normalizeUuid(emote.partnerUuid()) : null,
                emote.pairSessionId(), emote.pairRole(), emote.pairStartAtMs(), emote.pairSeed(), rev
        ));
    }

    public void applyEmoteStopped(String rawUuid, String pairSessionId) {
        String uuid = normalizeUuid(rawUuid);
        if (!uuid.isEmpty()) {
            emotesByUuid.remove(uuid);
            ActivePair pair = pairsByUuid.remove(uuid);
            if (pair != null && (pairSessionId == null || pairSessionId.equals(pair.sessionId()))) {
                String other = pair.otherUuid(uuid);
                if (other != null) {
                    pairsByUuid.remove(other);
                    RemoteEmote otherEmote = emotesByUuid.get(other);
                    if (otherEmote != null && pair.sessionId().equals(otherEmote.pairSessionId())) {
                        emotesByUuid.remove(other);
                    }
                }
            }
            appliedEmoteRevByUuid.remove(uuid);
        }
    }

    public void applyPairStart(
            String sessionId,
            String emoteId,
            String rawInitiatorUuid,
            String rawPartnerUuid,
            long startAtMs,
            long seed,
            float distance,
            long serverTimeMs,
            long localNowMs
    ) {
        updateServerClock(serverTimeMs, localNowMs);
        String initUuid = normalizeUuid(rawInitiatorUuid);
        String partUuid = normalizeUuid(rawPartnerUuid);
        if (initUuid.isEmpty() || partUuid.isEmpty() || emoteId == null || emoteId.isBlank()) return;

        float dist = (distance > 0.25F && distance <= 3.0F) ? distance : 1.25F;
        long delayMs = Math.max(0L, startAtMs - serverTimeMs);
        long localStartAt = localNowMs + Math.min(delayMs, 500L);
        long rev = revisionCounter.incrementAndGet();

        ActivePair pair = new ActivePair(sessionId, emoteId, initUuid, partUuid, startAtMs, localStartAt, seed, dist, rev);
        pairsByUuid.put(initUuid, pair);
        pairsByUuid.put(partUuid, pair);

        // Update emote entries for both players so both show as actively paired (no longer waiting)
        RemoteEmote initPrev = emotesByUuid.get(initUuid);
        List<String> tags = initPrev != null ? initPrev.tags() : List.of("interactive");
        String label = initPrev != null ? initPrev.interactLabel() : "";

        emotesByUuid.put(initUuid, new RemoteEmote(
                initPrev != null ? initPrev.playerId() : "", initUuid, emoteId, tags, startAtMs,
                false, false, true, label, dist, false, partUuid, sessionId, "initiator", startAtMs, seed, rev
        ));
        emotesByUuid.put(partUuid, new RemoteEmote(
                "", partUuid, emoteId, tags, startAtMs,
                false, false, true, label, dist, false, initUuid, sessionId, "partner", startAtMs, seed, rev
        ));
    }

    public void clearAll() {
        loadoutsByUuid.clear();
        emotesByUuid.clear();
        pairsByUuid.clear();
        transformsByUuid.clear();
        appliedEmoteRevByUuid.clear();
    }

    public void pruneAbsentPlayers(java.util.Set<String> presentNormalizedUuids) {
        if (presentNormalizedUuids == null) return;
        transformsByUuid.keySet().removeIf(u -> !presentNormalizedUuids.contains(u));
    }

    // ==================== SPATIAL TRACKING & PROXIMITY ====================

    public void recordPlayerTransform(
            String rawUuid,
            String username,
            double x,
            double y,
            double z,
            float bodyYawDeg,
            long nowMs
    ) {
        String uuid = normalizeUuid(rawUuid);
        if (uuid.isEmpty()) return;
        transformsByUuid.put(uuid, new PlayerTransform(uuid, username != null ? username : "", x, y, z, bodyYawDeg, nowMs));
    }

    /**
     * Finds the nearest OTHER emoting player within {@code maxRadius} blocks so reactive triggers
     * ({@code ON_NEARBY_EMOTE} and {@code q.nearby_emote_has_tag(...)}) fire live in multiplayer.
     */
    public NearbyEmote findNearestEmote(String rawSelfUuid, double sx, double sy, double sz, float maxRadius, long nowMs) {
        String selfUuid = normalizeUuid(rawSelfUuid);
        float bestDist = maxRadius;
        String bestTag = "";

        for (Map.Entry<String, RemoteEmote> entry : emotesByUuid.entrySet()) {
            String otherUuid = entry.getKey();
            if (otherUuid.equals(selfUuid)) continue;
            RemoteEmote em = entry.getValue();
            if (em == null || em.tags().isEmpty()) continue;

            PlayerTransform tf = transformsByUuid.get(otherUuid);
            if (tf == null || (nowMs - tf.updatedAtMs()) > POSITION_STALE_MS) continue;

            double dx = tf.x() - sx;
            double dy = tf.y() - sy;
            double dz = tf.z() - sz;
            float dist = (float) Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < bestDist) {
                bestDist = dist;
                bestTag = em.tags().get(0);
            }
        }
        return bestTag.isEmpty() ? NearbyEmote.NONE : new NearbyEmote(bestTag, bestDist);
    }

    /**
     * Finds the best nearby player currently waiting in an interactive TF2-style emote
     * so the HUD can display {@code [G] High Five · PlayerName}.
     */
    public InteractCandidate findInteractableEmote(
            String rawSelfUuid,
            double sx,
            double sy,
            double sz,
            double lookDirX,
            double lookDirZ,
            long nowMs
    ) {
        String selfUuid = normalizeUuid(rawSelfUuid);
        InteractCandidate best = null;
        double bestScore = Double.MAX_VALUE;

        for (Map.Entry<String, RemoteEmote> entry : emotesByUuid.entrySet()) {
            String otherUuid = entry.getKey();
            if (otherUuid.equals(selfUuid)) continue;
            RemoteEmote em = entry.getValue();
            if (em == null || !em.interactive() || !em.waitingForPartner() || em.partnerUuid() != null) continue;

            PlayerTransform tf = transformsByUuid.get(otherUuid);
            if (tf == null || (nowMs - tf.updatedAtMs()) > POSITION_STALE_MS) continue;

            double dx = tf.x() - sx;
            double dy = tf.y() - sy;
            double dz = tf.z() - sz;
            if (Math.abs(dy) > 1.8) continue;
            double horizDist = Math.hypot(dx, dz);
            float maxDist = Math.max(2.4F, em.interactDistance() + 1.5F);
            if (horizDist > maxDist) continue;

            // Slight preference for players you are facing toward
            double facingBonus = 0.0;
            if (horizDist > 0.05) {
                double dot = (dx * lookDirX + dz * lookDirZ) / horizDist;
                facingBonus = (1.0 - Math.clamp(dot, -1.0, 1.0)) * 0.75;
            }
            double score = horizDist + facingBonus;
            if (score < bestScore) {
                bestScore = score;
                String label = (em.interactLabel() != null && !em.interactLabel().isBlank())
                        ? em.interactLabel()
                        : em.emoteId();
                best = new InteractCandidate(otherUuid, tf.username(), em.emoteId(), label, (float) horizDist);
            }
        }
        return best;
    }

    public boolean isLocalWaitingInteractive(String rawLocalUuid) {
        String u = normalizeUuid(rawLocalUuid);
        RemoteEmote em = emotesByUuid.get(u);
        return em != null && em.interactive() && em.waitingForPartner() && em.partnerUuid() == null;
    }

    // ==================== PAIRED EMOTE RENDER-SPACE ALIGNMENT ====================

    /**
     * Computes smooth visual render offset &amp; facing yaw for a player in an active paired emote.
     * Never teleports server hitboxes — purely visual, smoothly eased in/out, and automatically
     * suppressed if the two players walk further than {@value #MAX_PAIR_ALIGN_DISTANCE} blocks apart.
     */
    public RenderAlignment computeRenderAlignment(String rawUuid, long nowMs) {
        String uuid = normalizeUuid(rawUuid);
        ActivePair pair = pairsByUuid.get(uuid);
        if (pair == null) return RenderAlignment.NONE;

        long elapsedMs = nowMs - pair.localStartAtMs();
        if (elapsedMs > DEFAULT_PAIR_DURATION_MS) {
            pairsByUuid.remove(uuid, pair);
            return RenderAlignment.NONE;
        }

        String otherUuid = pair.otherUuid(uuid);
        PlayerTransform selfTf = transformsByUuid.get(uuid);
        PlayerTransform otherTf = otherUuid != null ? transformsByUuid.get(otherUuid) : null;
        if (selfTf == null || otherTf == null) return RenderAlignment.NONE;
        if ((nowMs - selfTf.updatedAtMs()) > POSITION_STALE_MS || (nowMs - otherTf.updatedAtMs()) > POSITION_STALE_MS) {
            return RenderAlignment.NONE;
        }

        double dx = otherTf.x() - selfTf.x();
        double dy = otherTf.y() - selfTf.y();
        double dz = otherTf.z() - selfTf.z();
        double horizDist = Math.hypot(dx, dz);
        if (horizDist < 0.01 || horizDist > MAX_PAIR_ALIGN_DISTANCE || Math.abs(dy) > 1.6) {
            return RenderAlignment.NONE;
        }

        // Compute blend weight: ease-in starting 120ms before start_at, hold, ease-out before completion
        float inT = Math.clamp((elapsedMs + 120.0F) / (float) PAIR_ALIGN_IN_MS, 0.0F, 1.0F);
        float outT = Math.clamp((DEFAULT_PAIR_DURATION_MS - elapsedMs) / (float) PAIR_ALIGN_OUT_MS, 0.0F, 1.0F);
        float weight = smoothstep01(Math.min(inT, outT));
        if (weight <= 1e-4F) return RenderAlignment.NONE;

        double dirX = dx / horizDist;
        double dirZ = dz / horizDist;
        double midX = (selfTf.x() + otherTf.x()) * 0.5;
        double midZ = (selfTf.z() + otherTf.z()) * 0.5;

        double halfDist = pair.desiredDistance() * 0.5;
        double desiredX = midX - dirX * halfDist;
        double desiredZ = midZ - dirZ * halfDist;

        float offX = (float) Math.clamp(desiredX - selfTf.x(), -MAX_RENDER_OFFSET_BLOCKS, MAX_RENDER_OFFSET_BLOCKS) * weight;
        float offZ = (float) Math.clamp(desiredZ - selfTf.z(), -MAX_RENDER_OFFSET_BLOCKS, MAX_RENDER_OFFSET_BLOCKS) * weight;

        // Minecraft yaw: 0 faces +Z, 90 faces -X => atan2(-dirX, dirZ)
        float targetYaw = (float) Math.toDegrees(Math.atan2(-dirX, dirZ));
        return new RenderAlignment(offX, 0.0F, offZ, targetYaw, weight);
    }

    // ==================== LOADOUT & EMOTE RESOLUTION ====================

    public RemoteLoadout getRemoteLoadout(String rawUuid) {
        return loadoutsByUuid.get(normalizeUuid(rawUuid));
    }

    public RemoteEmote getRemoteEmote(String rawUuid) {
        return emotesByUuid.get(normalizeUuid(rawUuid));
    }

    public ActivePair getActivePair(String rawUuid) {
        return pairsByUuid.get(normalizeUuid(rawUuid));
    }

    /**
     * Resolves a remote player's avatar, cosmetics, and effective vanilla mask,
     * strictly enforcing {@link AvatarTrustPolicy} complexity budgets.
     */
    public ResolvedRemoteLoadout resolveRemoteLoadout(
            String rawUuid,
            AvatarTrustPolicy.Preset trustPreset,
            AvatarTrustPolicy.PlayerOverride override,
            boolean isFriend
    ) {
        AvatarTrustPolicy.Budget budget = AvatarTrustPolicy.resolveBudget(trustPreset, override, false, isFriend);
        if (!budget.allowModels() && !budget.allowCosmetics()) {
            return new ResolvedRemoteLoadout(null, List.of(), VanillaPartMask.NONE, budget, 0);
        }

        String uuid = normalizeUuid(rawUuid);
        RemoteLoadout loadout = loadoutsByUuid.get(uuid);
        if (loadout == null) {
            return new ResolvedRemoteLoadout(null, List.of(), VanillaPartMask.NONE, budget, 0);
        }

        Map<String, RemoteAssetCache.SyncedAssetRef> refById = new HashMap<>();
        if (loadout.remoteAssets() != null) {
            for (RemoteAssetCache.SyncedAssetRef ref : loadout.remoteAssets()) {
                if (ref != null && ref.id() != null) {
                    refById.put(ref.id(), ref);
                }
            }
        }

        int rejected = 0;
        WardrobeAsset resolvedAvatar = null;
        if (loadout.avatarId() != null && !loadout.avatarId().isBlank()) {
            WardrobeAsset candidate = resolveSingleAsset(loadout.avatarId(), loadout.avatarUrl(), loadout.avatarSha256(), "avatar", "model", refById);
            if (candidate != null) {
                AvatarTrustPolicy.Evaluation eval = AvatarTrustPolicy.checkAsset(budget, candidate);
                if (eval.allowed()) {
                    resolvedAvatar = candidate;
                } else {
                    rejected++;
                }
            }
        }

        List<WardrobeAsset> resolvedCosmetics = new ArrayList<>();
        if (loadout.cosmeticIds() != null) {
            for (String cid : loadout.cosmeticIds()) {
                if (cid == null || cid.isBlank()) continue;
                WardrobeAsset candidate = resolveSingleAsset(cid, null, null, "cosmetic", "other", refById);
                if (candidate != null) {
                    AvatarTrustPolicy.Evaluation eval = AvatarTrustPolicy.checkAsset(budget, candidate);
                    if (eval.allowed()) {
                        resolvedCosmetics.add(candidate);
                    } else {
                        rejected++;
                    }
                }
            }
        }

        // Only apply vanilla body-part hiding if the remote avatar itself is rendered!
        // Never leave a player invisible when their custom model is still downloading or rejected by budget.
        VanillaPartMask mask = VanillaPartMask.NONE;
        if (resolvedAvatar != null) {
            mask = loadout.vanillaMaskBits() != null
                    ? new VanillaPartMask(loadout.vanillaMaskBits())
                    : resolvedAvatar.defaultVanillaMask();
        }

        return new ResolvedRemoteLoadout(
                resolvedAvatar,
                resolvedCosmetics.isEmpty() ? List.of() : Collections.unmodifiableList(resolvedCosmetics),
                mask,
                budget,
                rejected
        );
    }

    private WardrobeAsset resolveSingleAsset(
            String id,
            String directUrl,
            String directSha,
            String fallbackKind,
            String fallbackSlot,
            Map<String, RemoteAssetCache.SyncedAssetRef> refById
    ) {
        if (localWardrobe != null) {
            WardrobeAsset local = localWardrobe.findById(id);
            if (local != null) return local;
        }
        if (assetCache == null) return null;
        RemoteAssetCache.SyncedAssetRef ref = refById.get(id);
        if (ref == null && directUrl != null && !directUrl.isBlank()) {
            ref = new RemoteAssetCache.SyncedAssetRef(id, fallbackKind, fallbackSlot, id, directUrl, null, directSha);
        }
        return ref != null ? assetCache.getOrFetchAsync(ref) : null;
    }

    /**
     * Synchronizes a player's {@link AvatarAnimator} with the latest server-authoritative emote
     * or paired-emote event (safe to call every frame; only triggers when revision changes).
     */
    public void syncAnimatorEmote(
            String rawUuid,
            boolean isLocal,
            AvatarAnimator animator,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            boolean allowEmotes,
            long localNowMs
    ) {
        if (animator == null) return;
        String uuid = normalizeUuid(rawUuid);
        if (uuid.isEmpty()) return;

        // 1. Check for synchronized paired emote first (applies to BOTH local and remote participants!)
        ActivePair pair = pairsByUuid.get(uuid);
        if (pair != null) {
            Long applied = appliedEmoteRevByUuid.get(uuid);
            if (applied == null || applied != pair.revision()) {
                // Start paired animation right when localStartAtMs arrives (or immediately if within 30ms)
                if (localNowMs >= pair.localStartAtMs() - 30L) {
                    if (allowEmotes || isLocal) {
                        startPairedEmoteOnAnimator(animator, pair, activeAvatar, cosmetics, pair.isInitiator(uuid));
                    }
                    appliedEmoteRevByUuid.put(uuid, pair.revision());
                }
            }
            return;
        }

        // For local player, non-paired emotes are driven locally by the wheel / Wardrobe;
        // do not overwrite local emote playback with remote echo!
        if (isLocal) {
            return;
        }

        RemoteEmote remote = emotesByUuid.get(uuid);
        if (remote == null || !allowEmotes) {
            if (appliedEmoteRevByUuid.remove(uuid) != null && animator.isEmoting()) {
                animator.stopEmote();
            }
            return;
        }

        Long applied = appliedEmoteRevByUuid.get(uuid);
        if (applied != null && applied == remote.revision()) {
            return;
        }

        appliedEmoteRevByUuid.put(uuid, remote.revision());
        startRemoteEmoteOnAnimator(animator, remote, activeAvatar, cosmetics, estimatedServerTimeMs(localNowMs));
    }

    private void startRemoteEmoteOnAnimator(
            AvatarAnimator animator,
            RemoteEmote remote,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            long serverNowMs
    ) {
        // 1. Try built-in emotes first
        BuiltInEmotes.BuiltInEmote builtIn = BuiltInEmotes.findById(remote.emoteId());
        if (builtIn != null) {
            animator.playEmote(builtIn.def(), builtIn.clip(), serverNowMs);
            return;
        }
        // 2. Try matching custom emote declared on the remote player's avatar or cosmetics
        EmoteMatch custom = findCustomEmote(remote.emoteId(), activeAvatar, cosmetics);
        if (custom != null) {
            animator.playEmote(custom.def(), custom.clip(), serverNowMs);
        }
    }

    private void startPairedEmoteOnAnimator(
            AvatarAnimator animator,
            ActivePair pair,
            WardrobeAsset activeAvatar,
            List<WardrobeAsset> cosmetics,
            boolean isInitiator
    ) {
        BuiltInEmotes.BuiltInEmote builtIn = BuiltInEmotes.findById(pair.emoteId());
        if (builtIn != null) {
            AnimationGraph.EmoteDef baseDef = builtIn.def();
            String clipName = baseDef.interactive() != null && !baseDef.interactive().partnerAnimation().isBlank()
                    ? baseDef.interactive().partnerAnimation()
                    : baseDef.animationName();
            BbModel.BbAnimation pairClip = BuiltInEmotes.findClipByName(clipName);
            if (pairClip == null) pairClip = builtIn.clip();
            AnimationGraph.EmoteDef pairDef = new AnimationGraph.EmoteDef(
                    baseDef.id() + ":pair",
                    baseDef.displayName(),
                    pairClip.name(),
                    false, // One-shot climax animation!
                    false,
                    true,
                    true,
                    0.10F,
                    0.20F,
                    baseDef.mask(),
                    baseDef.tags(),
                    baseDef.interactive()
            );
            animator.playEmote(pairDef, pairClip, pair.serverStartAtMs());
            return;
        }

        EmoteMatch custom = findCustomEmote(pair.emoteId(), activeAvatar, cosmetics);
        if (custom != null) {
            AnimationGraph.EmoteDef baseDef = custom.def();
            BbModel.BbAnimation clip = custom.clip();
            if (baseDef.interactive() != null && custom.ownerAsset() != null && custom.ownerAsset().model() != null) {
                String clipName = isInitiator
                        ? (baseDef.interactive().partnerAnimation().isBlank() ? baseDef.animationName() : baseDef.interactive().partnerAnimation())
                        : baseDef.interactive().partnerAnimation();
                BbModel.BbAnimation found = custom.ownerAsset().model().findAnimation(clipName);
                if (found != null) clip = found;
            }
            AnimationGraph.EmoteDef pairDef = new AnimationGraph.EmoteDef(
                    baseDef.id() + ":pair",
                    baseDef.displayName(),
                    clip.name(),
                    false,
                    false,
                    true,
                    baseDef.overrideVanilla(),
                    0.10F,
                    0.20F,
                    baseDef.mask(),
                    baseDef.tags(),
                    baseDef.interactive()
            );
            animator.playEmote(pairDef, clip, pair.serverStartAtMs());
        }
    }

    private record EmoteMatch(AnimationGraph.EmoteDef def, BbModel.BbAnimation clip, WardrobeAsset ownerAsset) {}

    private static EmoteMatch findCustomEmote(String emoteId, WardrobeAsset activeAvatar, List<WardrobeAsset> cosmetics) {
        EmoteMatch m = matchAssetEmote(emoteId, activeAvatar);
        if (m != null) return m;
        if (cosmetics != null) {
            for (WardrobeAsset cos : cosmetics) {
                m = matchAssetEmote(emoteId, cos);
                if (m != null) return m;
            }
        }
        return null;
    }

    private static EmoteMatch matchAssetEmote(String emoteId, WardrobeAsset asset) {
        if (emoteId == null || asset == null || asset.model() == null) return null;
        for (AnimationGraph.EmoteDef ed : asset.resolvedGraph().emotes()) {
            if (emoteId.equalsIgnoreCase(ed.id())) {
                BbModel.BbAnimation clip = asset.model().findAnimation(ed.animationName());
                if (clip != null) return new EmoteMatch(ed, clip, asset);
            }
        }
        // Match auto-exposed "model:<assetId>:emote_*" suffix
        int lastColon = emoteId.lastIndexOf(':');
        String suffix = lastColon >= 0 ? emoteId.substring(lastColon + 1) : emoteId;
        BbModel.BbAnimation anim = asset.model().findAnimation(suffix);
        if (anim != null) {
            AnimationGraph.EmoteDef autoDef = new AnimationGraph.EmoteDef(
                    emoteId, anim.name(), anim.name(),
                    anim.loopMode() == BbModel.LoopMode.LOOP,
                    false, true, anim.overrideVanilla(),
                    0.14F, 0.18F, BoneMask.ALL, List.of(), null
            );
            return new EmoteMatch(autoDef, anim, asset);
        }
        return null;
    }

    private static float smoothstep01(float t) {
        float c = Math.clamp(t, 0.0F, 1.0F);
        return c * c * (3.0F - 2.0F * c);
    }
}
