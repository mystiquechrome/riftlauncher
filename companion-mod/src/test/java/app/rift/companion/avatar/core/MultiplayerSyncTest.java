package app.rift.companion.avatar.core;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Pure-Java unit tests for multiplayer avatar sync, trust/complexity budgets,
 * nearby-emote reactive trigger detection, and TF2-style paired emote render alignment.
 */
class MultiplayerSyncTest {

    private static WardrobeAsset makeSyntheticAsset(String id, WardrobeAsset.Kind kind, int cubeCount, boolean builtIn) {
        StringBuilder elements = new StringBuilder();
        for (int i = 0; i < cubeCount; i++) {
            if (i > 0) elements.append(',');
            elements.append("""
                    {
                      "name": "c_%d", "uuid": "u_%d", "type": "cube",
                      "from": [-1, 0, -1], "to": [1, 2, 1], "origin": [0, 0, 0],
                      "faces": {
                        "north": {"uv": [0,0,2,2], "texture": 0},
                        "south": {"uv": [0,0,2,2], "texture": 0},
                        "east":  {"uv": [0,0,2,2], "texture": 0},
                        "west":  {"uv": [0,0,2,2], "texture": 0},
                        "up":    {"uv": [0,0,2,2], "texture": 0},
                        "down":  {"uv": [0,0,2,2], "texture": 0}
                      }
                    }
                    """.formatted(i, i));
        }
        String bb = """
                {
                  "name": "Synth",
                  "resolution": { "width": 64, "height": 64 },
                  "textures": [{ "id": "0", "name": "skin.png", "uv_width": 64, "uv_height": 64 }],
                  "elements": [%s],
                  "outliner": [{ "name": "Head", "uuid": "g_head", "origin": [0,24,0], "children": [%s] }]
                }
                """.formatted(
                elements,
                java.util.stream.IntStream.range(0, cubeCount)
                        .mapToObj(i -> "\"u_" + i + "\"")
                        .collect(java.util.stream.Collectors.joining(","))
        );
        BbModel model = BbModelParser.parse(bb, "Synth");
        return new WardrobeAsset(id, "Synth", kind, "model", model, AvatarManifest.EMPTY, builtIn, null, null, 1L);
    }

    @Test
    void trustPolicyEnforcesPresetsOverridesAndComplexityBudgets() {
        // 220 cubes = 1320 quads -> exceeds BALANCED stranger cap (1024), fits friend cap (4096)
        WardrobeAsset heavyModel = makeSyntheticAsset("remote:heavy", WardrobeAsset.Kind.AVATAR, 220, false);
        assertEquals(1320, heavyModel.model().stats().quadCount());

        AvatarTrustPolicy.Budget strangerBalanced = AvatarTrustPolicy.resolveBudget(
                AvatarTrustPolicy.Preset.BALANCED, AvatarTrustPolicy.PlayerOverride.DEFAULT, false, false
        );
        AvatarTrustPolicy.Budget friendBalanced = AvatarTrustPolicy.resolveBudget(
                AvatarTrustPolicy.Preset.BALANCED, AvatarTrustPolicy.PlayerOverride.DEFAULT, false, true
        );
        AvatarTrustPolicy.Budget hiddenFriend = AvatarTrustPolicy.resolveBudget(
                AvatarTrustPolicy.Preset.ALL, AvatarTrustPolicy.PlayerOverride.HIDDEN, false, true
        );
        AvatarTrustPolicy.Budget trustedStranger = AvatarTrustPolicy.resolveBudget(
                AvatarTrustPolicy.Preset.FRIENDS_ONLY, AvatarTrustPolicy.PlayerOverride.TRUSTED, false, false
        );

        assertFalse(AvatarTrustPolicy.checkAsset(strangerBalanced, heavyModel).allowed());
        assertEquals("quad_limit", AvatarTrustPolicy.checkAsset(strangerBalanced, heavyModel).rejectReason());
        assertTrue(AvatarTrustPolicy.checkAsset(friendBalanced, heavyModel).allowed());
        assertFalse(AvatarTrustPolicy.checkAsset(hiddenFriend, heavyModel).allowed());
        assertTrue(AvatarTrustPolicy.checkAsset(trustedStranger, heavyModel).allowed());

        // WASM trust respects friends/off/override
        assertFalse(AvatarTrustPolicy.allowWasmScripts(AvatarScriptRuntime.TrustPolicy.FRIENDS, AvatarTrustPolicy.PlayerOverride.DEFAULT, false, false));
        assertTrue(AvatarTrustPolicy.allowWasmScripts(AvatarScriptRuntime.TrustPolicy.FRIENDS, AvatarTrustPolicy.PlayerOverride.DEFAULT, false, true));
        assertFalse(AvatarTrustPolicy.allowWasmScripts(AvatarScriptRuntime.TrustPolicy.ALL, AvatarTrustPolicy.PlayerOverride.HIDDEN, false, true));
        assertFalse(AvatarTrustPolicy.allowWasmScripts(AvatarScriptRuntime.TrustPolicy.OFF, AvatarTrustPolicy.PlayerOverride.TRUSTED, false, true));
    }

    @Test
    void remoteBudgetRejectionNeverHidesVanillaBodyParts() {
        RemoteAssetCache cache = new RemoteAssetCache(null);
        WardrobeAsset heavyModel = makeSyntheticAsset("remote:heavy", WardrobeAsset.Kind.AVATAR, 220, false);
        cache.putInMemory("sha_heavy", heavyModel);

        RemoteAvatarRegistry registry = new RemoteAvatarRegistry(null, cache);
        String strangerUuid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
        registry.applyLoadoutUpdate(new RemoteAvatarRegistry.RemoteLoadout(
                "u2", strangerUuid, "remote:heavy", "https://cdn.example/heavy.bbmodel", "sha_heavy",
                List.of(),
                List.of(new RemoteAssetCache.SyncedAssetRef("remote:heavy", "avatar", "model", "Heavy", "https://cdn.example/heavy.bbmodel", null, "sha_heavy")),
                VanillaPartMask.ALL_BODY.bits(),
                1000L
        ));

        // Stranger under BALANCED gets rejected -> vanillaMask MUST stay NONE so player isn't invisible!
        RemoteAvatarRegistry.ResolvedRemoteLoadout strangerRes = registry.resolveRemoteLoadout(
                strangerUuid, AvatarTrustPolicy.Preset.BALANCED, AvatarTrustPolicy.PlayerOverride.DEFAULT, false
        );
        assertNull(strangerRes.activeAvatar());
        assertEquals(1, strangerRes.rejectedAssets());
        assertTrue(strangerRes.vanillaMask().isEmpty());

        // Same player as a friend passes budget and gets the custom avatar + vanilla mask!
        RemoteAvatarRegistry.ResolvedRemoteLoadout friendRes = registry.resolveRemoteLoadout(
                strangerUuid, AvatarTrustPolicy.Preset.BALANCED, AvatarTrustPolicy.PlayerOverride.DEFAULT, true
        );
        assertNotNull(friendRes.activeAvatar());
        assertEquals(0, friendRes.rejectedAssets());
        assertFalse(friendRes.vanillaMask().isEmpty());
    }

    @Test
    void nearbyEmoteDetectionAndInteractPromptWork() {
        RemoteAvatarRegistry registry = new RemoteAvatarRegistry(null, null);
        long now = 10_000L;
        String selfUuid = "11111111111111111111111111111111";
        String friendUuid = "22222222222222222222222222222222";

        registry.recordPlayerTransform(selfUuid, "Alice", 0.0, 64.0, 0.0, 0.0F, now);
        registry.recordPlayerTransform(friendUuid, "Bob", 0.0, 64.0, 2.0, 180.0F, now);

        registry.applyEmoteStarted(new RemoteAvatarRegistry.RemoteEmote(
                "u2", friendUuid, "builtin:high_five", List.of("high_five", "interactive"),
                now, true, false, true, "High Five", 1.25F, true, null, null, null, null, null, 0L
        ), now, now);

        RemoteAvatarRegistry.NearbyEmote nearby = registry.findNearestEmote(selfUuid, 0.0, 64.0, 0.0, 8.0F, now);
        assertEquals("high_five", nearby.primaryTag());
        assertEquals(2.0F, nearby.distance(), 0.05F);

        // Looking toward +Z (Bob's direction) finds Bob as interactive candidate
        RemoteAvatarRegistry.InteractCandidate cand = registry.findInteractableEmote(
                selfUuid, 0.0, 64.0, 0.0, 0.0, 1.0, now
        );
        assertNotNull(cand);
        assertEquals(friendUuid, cand.targetUuid());
        assertEquals("Bob", cand.targetName());
        assertEquals("High Five", cand.label());
    }

    @Test
    void pairedEmoteAlignmentSnapsVisuallyAndPlaysClimaxClip() {
        RemoteAvatarRegistry registry = new RemoteAvatarRegistry(null, null);
        long t0 = 50_000L;
        String initUuid = "11111111111111111111111111111111";
        String partUuid = "22222222222222222222222222222222";

        // 2.0 blocks apart along Z axis
        registry.recordPlayerTransform(initUuid, "Alice", 0.0, 64.0, 0.0, 45.0F, t0);
        registry.recordPlayerTransform(partUuid, "Bob", 0.0, 64.0, 2.0, 45.0F, t0);

        registry.applyPairStart(
                "pair_1", "builtin:high_five", initUuid, partUuid,
                t0 + 100L, 42L, 1.20F, t0, t0
        );

        // At t0 + 300ms (fully eased in), both players should visually move inward toward midpoint z=1.0
        // and face directly toward each other (Alice -> yaw 0 facing +Z, Bob -> yaw 180 facing -Z)
        long tMid = t0 + 300L;
        registry.recordPlayerTransform(initUuid, "Alice", 0.0, 64.0, 0.0, 45.0F, tMid);
        registry.recordPlayerTransform(partUuid, "Bob", 0.0, 64.0, 2.0, 45.0F, tMid);

        RemoteAvatarRegistry.RenderAlignment initAlign = registry.computeRenderAlignment(initUuid, tMid);
        RemoteAvatarRegistry.RenderAlignment partAlign = registry.computeRenderAlignment(partUuid, tMid);

        assertTrue(initAlign.active());
        assertTrue(partAlign.active());
        assertEquals(1.0F, initAlign.blendWeight(), 0.05F);
        // Desired separation 1.20 -> Alice moves from z=0 to z=0.4 (+0.4), Bob from z=2.0 to z=1.6 (-0.4)
        assertEquals(0.40F, initAlign.offsetZ(), 0.05F);
        assertEquals(-0.40F, partAlign.offsetZ(), 0.05F);
        assertEquals(0.0F, initAlign.targetBodyYawDeg(), 1.0F);
        assertEquals(180.0F, Math.abs(partAlign.targetBodyYawDeg()), 1.0F);

        // Syncing animators starts the one-shot climax clip on both players
        AvatarAnimator initAnim = new AvatarAnimator();
        AvatarAnimator partAnim = new AvatarAnimator();
        registry.syncAnimatorEmote(initUuid, true, initAnim, null, List.of(), true, tMid);
        registry.syncAnimatorEmote(partUuid, false, partAnim, null, List.of(), true, tMid);
        assertTrue(initAnim.isEmoting());
        assertTrue(partAnim.isEmoting());
        assertEquals("builtin:high_five:pair", initAnim.getActiveEmoteId());
        assertEquals("builtin:high_five:pair", partAnim.getActiveEmoteId());

        // Walking too far apart (> 3.6 blocks) cancels visual snap immediately
        registry.recordPlayerTransform(partUuid, "Bob", 0.0, 64.0, 5.0, 45.0F, tMid);
        assertFalse(registry.computeRenderAlignment(initUuid, tMid).active());
    }
}
