import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { useLauncherStore } from "@/app/store";
import { resolveBannerColor } from "@/features/players/demoArt";
import {
  resolveRiftMediaUrl,
  riftBackendApi,
  type LiveAvatarLoadout,
  type SyncedRemoteAsset,
  type WsServerEvent,
} from "@/features/players/backendApi";
import {
  sendCompanionWsMessage,
  subscribeCompanionEvents,
  subscribeCompanionWsOpen,
  useSocialStore,
} from "@/features/players/socialStore";
import type { Account, InstalledMod, Instance } from "@/shared/types";
import type { PlayerPresence } from "@/features/players/types";

type CompanionClientMessage =
  | {
      type: "presence_update";
      state: string;
      detail?: string | null;
      server_address?: string | null;
    }
  | {
      type: "send_message";
      peer_id: string;
      text: string;
      reply_to_id?: string | null;
      forwarded_from_username?: string | null;
      shared_pack_id?: string | null;
      shared_post_id?: string | null;
      image_data?: string | null;
    }
  | { type: "edit_message"; message_id: string; text: string }
  | { type: "delete_message"; message_id: string }
  | { type: "toggle_pin_message"; peer_id: string; message_id: string }
  | { type: "mark_read"; peer_id: string }
  | { type: "set_typing"; peer_id: string; is_typing: boolean }
  | { type: "set_presence_status"; status: string }
  | {
      type: "update_my_profile";
      bio?: string | null;
      banner_preset?: string | null;
      presence?: string | null;
    }
  | { type: "friend_action"; player_id: string; action: string }
  | { type: "search_players"; query: string }
  | {
      type: "create_wall_post";
      text: string;
      image_data?: string | null;
      attached_pack_id?: string | null;
      wall_owner_id?: string | null;
    }
  | { type: "edit_wall_post"; post_id: string; text: string }
  | { type: "delete_wall_post"; post_id: string }
  | { type: "toggle_post_like"; post_id: string }
  | {
      type: "add_post_comment";
      post_id: string;
      text: string;
      parent_id?: string | null;
      reply_to_id?: string | null;
    }
  | { type: "delete_post_comment"; post_id: string; comment_id: string }
  | { type: "toggle_comment_like"; post_id: string; comment_id: string }
  | { type: "toggle_pack_like"; pack_id: string }
  | { type: "open_launcher_page"; section: string; target_id?: string | null }
  | { type: "request_install_pack"; pack_id: string }
  | { type: "subscribe_nearby_uuids"; uuids: string[] }
  | {
      type: "sync_avatar_loadout";
      avatar_id?: string | null;
      avatar_url?: string | null;
      avatar_sha256?: string | null;
      cosmetic_ids?: string[];
      remote_assets?: SyncedRemoteAsset[];
      vanilla_mask_bits?: number | null;
    }
  | {
      type: "upload_avatar_asset";
      asset_id: string;
      name: string;
      kind: string;
      slot: string;
      sha256: string;
      model_json: string;
      manifest_json?: string | null;
    }
  | {
      type: "play_emote";
      emote_id: string;
      tags?: string[];
      looping?: boolean;
      sync_phase?: boolean;
      interactive?: boolean;
      interact_label?: string | null;
      interact_distance?: number;
    }
  | { type: "stop_emote" }
  | { type: "interact_emote"; target_uuid: string };

type CompanionBridgeEvent =
  | {
      kind: "connected";
      instance_id: string;
      instance_name: string;
      mod_version: string;
      mc_version: string;
    }
  | { kind: "disconnected"; instance_id: string }
  | {
      kind: "action";
      instance_id: string;
      message: CompanionClientMessage;
    };

function extractServerAddress(playingLabel?: string | null): string | null {
  if (!playingLabel) return null;
  const parts = playingLabel.split("·").map((s) => s.trim());
  if (parts.length < 2) return null;
  const candidate = parts[parts.length - 1];
  // Match domain.tld, IPv4, or localhost with optional :port
  if (
    /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d{1,5})?$/i.test(
      candidate
    )
  ) {
    return candidate;
  }
  return null;
}

function isValidPresence(value: string): value is PlayerPresence {
  return (
    value === "online" ||
    value === "in_game" ||
    value === "dnd" ||
    value === "offline"
  );
}

function isServerInviteText(text?: string | null): boolean {
  if (!text) return false;
  return /^(?:приглашаю на сервер:|join my server:)\s*\S+/i.test(text.trim());
}

/**
 * Bridges live Rift Launcher state (socialStore, active account, current instance, mods, language)
 * with any connected Rift Companion Mod instances over the local Rust WebSocket IPC server.
 */
export function useCompanionBridge(
  activeAccount: Account | null,
  instances: Instance[]
) {
  const connectedIdsRef = useRef<Set<string>>(new Set());
  const modsByInstanceRef = useRef<Record<string, InstalledMod[]>>({});
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const seenIncomingRequestIdsRef = useRef<Set<string>>(new Set());
  const initializedMessagesRef = useRef(false);
  const lastSubscribedUuidsRef = useRef<string[]>([]);
  const lastLoadoutPayloadRef = useRef<Record<string, unknown> | null>(null);
  const uploadedBundlesByShaRef = useRef<
    Map<string, { modelUrl: string; manifestUrl: string | null }>
  >(new Map());
  const instancesRef = useRef(instances);
  const activeAccountRef = useRef(activeAccount);

  instancesRef.current = instances;
  activeAccountRef.current = activeAccount;

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let pushTimer: number | null = null;
    let disposed = false;

    const buildSnapshotJson = (targetInstanceId: string | null): string => {
      const social = useSocialStore.getState();
      const launcher = useLauncherStore.getState();
      const account = activeAccountRef.current;

      const connectedId =
        targetInstanceId ?? Array.from(connectedIdsRef.current)[0] ?? null;
      const inst =
        (connectedId
          ? instancesRef.current.find((i) => i.id === connectedId)
          : null) ?? null;
      const mods = connectedId ? (modsByInstanceRef.current[connectedId] ?? []) : [];

      const packById = new Map(social.packs.map((p) => [p.id, p]));
      const playerById = new Map(social.players.map((p) => [p.id, p]));

      const friendsCount = social.players.filter(
        (p) => p.relation === "friend"
      ).length;

      const myPacksCount = social.packs.filter(
        (p) => p.ownerId === "me" && p.visibility !== "private"
      ).length;

      const myMediaCount = social.posts.reduce((acc, post) => {
        if (post.wallOwnerId === "me" || post.authorId === "me") {
          return acc + post.images.length + (post.videos?.length ?? 0);
        }
        return acc;
      }, 0);

      const safeInlineMedia = (url?: string | null, maxLen = 450_000): string | null => {
        if (!url) return null;
        const resolved = resolveRiftMediaUrl(url);
        if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
          return resolved;
        }
        return resolved.length <= maxLen ? resolved : null;
      };

      const resolveAuthorMeta = (uid: string): { name: string; uuid: string; avatar: string | null } => {
        if (uid === "me" || (social.myUserId && uid === social.myUserId)) {
          return {
            name: account?.username ?? "Player",
            uuid: account?.uuid ?? "",
            avatar: safeInlineMedia(social.myProfile.customAvatarData, 200_000),
          };
        }
        const found = playerById.get(uid);
        return {
          name: found?.username ?? uid,
          uuid: found?.uuid ?? "",
          avatar: safeInlineMedia(found?.customAvatarData, 200_000),
        };
      };

      const mapPlayerPayload = (p: (typeof social.players)[number]) => {
        const peerMsgs = social.messages.filter((m) => m.peerId === p.id);
        const unreadCount = peerMsgs.filter(
          (m) => m.senderId !== "me" && !m.read
        ).length;
        const lastMsg = peerMsgs[peerMsgs.length - 1] ?? null;
        return {
          id: p.id,
          username: p.username,
          uuid: p.uuid,
          bio: p.bio,
          banner_color: resolveBannerColor(p.bannerPreset),
          banner_url: safeInlineMedia(p.bannerData, 360_000),
          custom_avatar_url: safeInlineMedia(p.customAvatarData, 200_000),
          presence: p.presence,
          playing_label: p.playingLabel ?? null,
          server_address:
            p.presence === "in_game"
              ? extractServerAddress(p.playingLabel)
              : null,
          last_seen_at: p.lastSeenAt,
          playtime_hours: p.playtimeHours,
          friends_count: p.friendsCount,
          mutual_friend_ids: p.mutualFriendIds ?? [],
          relation: p.relation,
          is_favorite: p.isFavorite,
          is_muted: p.isMuted,
          unread_count: unreadCount,
          typing: Boolean(social.typingPeerIds[p.id]),
          last_message_preview: lastMsg
            ? lastMsg.text ||
              (lastMsg.sharedPackId
                ? `[Modpack] ${packById.get(lastMsg.sharedPackId)?.name ?? ""}`
                : lastMsg.sharedPostId
                  ? "[Post]"
                  : "[Media]")
            : "",
          last_message_at: lastMsg?.createdAt ?? null,
          last_message_mine: lastMsg ? lastMsg.senderId === "me" : false,
          last_message_read: lastMsg ? Boolean(lastMsg.read) : true,
        };
      };

      const friends = social.players
        .filter(
          (p) =>
            p.relation === "friend" ||
            p.relation === "incoming" ||
            p.relation === "outgoing"
        )
        .map(mapPlayerPayload);

      const discoverPlayers = social.players
        .filter((p) => p.relation === "none" || p.relation === "outgoing")
        .slice(0, 32)
        .map(mapPlayerPayload);

      // Keep up to 60 recent messages PER peer so one noisy conversation never evicts others
      const perPeerBuckets = new Map<string, (typeof social.messages)[number][]>();
      for (const m of social.messages) {
        let bucket = perPeerBuckets.get(m.peerId);
        if (!bucket) {
          bucket = [];
          perPeerBuckets.set(m.peerId, bucket);
        }
        bucket.push(m);
      }

      const recentMessages: Array<Record<string, unknown>> = [];
      for (const bucket of perPeerBuckets.values()) {
        const sliced = bucket.slice(-60);
        // Include inline image URL/data for the most recent 10 image messages per peer
        let remainingImages = 10;
        const includeImageIds = new Set<string>();
        for (let i = sliced.length - 1; i >= 0 && remainingImages > 0; i--) {
          const img = sliced[i].imageData;
          if (img && (img.startsWith("http") || img.length <= 520_000)) {
            includeImageIds.add(sliced[i].id);
            remainingImages--;
          }
        }
        for (const m of sliced) {
          const sharedPack = m.sharedPackId
            ? packById.get(m.sharedPackId) ?? null
            : null;
          recentMessages.push({
            id: m.id,
            peer_id: m.peerId,
            sender_id: m.senderId,
            text: m.text,
            created_at: m.createdAt,
            read: m.read,
            edited: Boolean(m.edited),
            reply_to_id: m.replyToId ?? null,
            forwarded_from_username: m.forwardedFromUsername ?? null,
            shared_pack_id: m.sharedPackId ?? null,
            shared_pack_name: sharedPack?.name ?? null,
            shared_post_id: m.sharedPostId ?? null,
            has_image: Boolean(m.imageData),
            image_url: includeImageIds.has(m.id) ? (m.imageData ?? null) : null,
            has_video: Boolean(m.videoUrl),
          });
        }
      }

      const packs = social.packs.map((p) => {
        const ownerName =
          p.ownerId === "me"
            ? (account?.username ?? "You")
            : (playerById.get(p.ownerId)?.username ?? "Player");
        return {
          id: p.id,
          owner_id: p.ownerId,
          owner_name: ownerName,
          name: p.name,
          description: p.description ?? "",
          mc_version: p.mcVersion,
          loader: p.loader,
          mod_count: p.modCount,
          revision: p.revision,
          visibility: p.visibility,
          likes: p.likes ?? 0,
          liked_by_me: Boolean(p.likedByMe),
          installed: Boolean(p.syncedLocalInstanceId || p.localInstanceId),
          update_available: Boolean(
            p.syncedRevision && p.syncedRevision !== p.revision
          ),
        };
      });

      let remainingPostImages = 24;
      const wallPosts = social.posts.slice(0, 60).map((post) => {
        const imgs: string[] = [];
        for (const img of post.images ?? []) {
          if (remainingPostImages <= 0) break;
          const u = safeInlineMedia(img.url, 320_000);
          if (u) {
            imgs.push(u);
            remainingPostImages--;
          }
        }
        const postAuthor = resolveAuthorMeta(post.authorId);
        return {
          id: post.id,
          author_id: post.authorId,
          author_name: postAuthor.name,
          author_uuid: postAuthor.uuid,
          author_avatar_url: postAuthor.avatar,
          wall_owner_id: post.wallOwnerId ?? post.authorId,
          created_at: post.createdAt,
          text: post.text,
          edited: Boolean(post.edited),
          images: imgs,
          video_count: (post.videos ?? []).length,
          attached_pack_id: post.attachedPackId ?? null,
          likes: post.likes ?? 0,
          liked_by_me: Boolean(post.likedByMe),
          comments: (post.comments ?? []).slice(-100).map((c) => {
            const cAuthor = resolveAuthorMeta(c.authorId);
            return {
              id: c.id,
              author_id: c.authorId,
              author_name: cAuthor.name,
              author_uuid: cAuthor.uuid,
              author_avatar_url: cAuthor.avatar,
              text: c.text,
              created_at: c.createdAt,
              likes: c.likes ?? 0,
              liked_by_me: Boolean(c.likedByMe),
              parent_id: c.parentId ?? null,
              reply_to_id: c.replyToId ?? null,
            };
          }),
        };
      });

      const linkedPack = inst
        ? social.packs.find(
            (p) =>
              p.localInstanceId === inst.id ||
              p.syncedLocalInstanceId === inst.id
          ) ?? null
        : null;

      const myPlaytimeHours = Math.round(
        (instancesRef.current.reduce(
          (sum, i) => sum + (i.playtimeSeconds || 0),
          0
        ) /
          3600) *
          10
      ) / 10;

      const socialNotifications = (social.notifications ?? [])
        .slice(0, 25)
        .map((n) => {
          const actor = resolveAuthorMeta(n.actorId);
          return {
            id: n.id,
            actor_id: n.actorId,
            actor_name: actor.name,
            actor_uuid: actor.uuid,
            actor_avatar_url: actor.avatar,
            kind: n.kind,
            post_id: n.postId ?? null,
            excerpt: n.excerpt ?? null,
            read: Boolean(n.read),
            created_at: n.createdAt,
          };
        });

      return JSON.stringify({
        type: "state_snapshot",
        // Older Companion builds default to lime when this field is absent.
        accent_color: "#e6e6e6",
        theme: launcher.resolvedTheme,
        window_transparency: launcher.windowTransparency,
        language: launcher.language,
        social_connected: social.connectionStatus === "connected",
        me: {
          id: social.myUserId ?? "me",
          username: account?.username ?? "Player",
          uuid: account?.uuid ?? "",
          bio: social.myProfile.bio,
          banner_preset: social.myProfile.bannerPreset,
          banner_color: resolveBannerColor(social.myProfile.bannerPreset),
          banner_url: safeInlineMedia(social.myProfile.bannerData, 360_000),
          custom_avatar_url: safeInlineMedia(social.myProfile.customAvatarData, 200_000),
          presence: social.myProfile.presence,
          playtime_hours: myPlaytimeHours,
          friends_count: friendsCount,
          packs_count: myPacksCount,
          media_count: myMediaCount,
        },
        instance: inst
          ? {
              id: inst.id,
              name: inst.name,
              mc_version: inst.mcVersion,
              loader: inst.loader,
              loader_version: inst.loaderVersion ?? null,
              mod_count: mods.length,
              playtime_seconds: inst.playtimeSeconds,
              published_pack_id: linkedPack?.id ?? null,
              published_pack_name: linkedPack?.name ?? null,
              mods: mods.slice(0, 200).map((m) => ({
                file_name: m.fileName,
                name: m.displayName || m.fileName,
                version: m.version || "",
                enabled: m.enabled,
              })),
            }
          : null,
        friends,
        discover_players: discoverPlayers,
        messages: recentMessages,
        pinned_messages: social.pinnedMessageByPeer,
        packs,
        posts: wallPosts,
        social_notifications: socialNotifications,
      });
    };

    const schedulePush = () => {
      if (disposed) return;
      if (pushTimer !== null) window.clearTimeout(pushTimer);
      pushTimer = window.setTimeout(() => {
        pushTimer = null;
        if (disposed) return;
        const ids = Array.from(connectedIdsRef.current);
        if (ids.length === 0) {
          const snapshotJson = buildSnapshotJson(null);
          void invoke("companion_push_snapshot", {
            instanceId: null,
            snapshotJson,
          }).catch(() => {});
          return;
        }
        for (const id of ids) {
          const snapshotJson = buildSnapshotJson(id);
          void invoke("companion_push_snapshot", {
            instanceId: id,
            snapshotJson,
          }).catch(() => {});
        }
      }, 60);
    };

    const loadInstanceMods = async (instanceId: string) => {
      try {
        const mods = await riftApi.listInstanceMods(instanceId);
        modsByInstanceRef.current[instanceId] = mods;
        schedulePush();
      } catch {
        // ignore if instance has no mods dir
      }
    };

    // Seed already-known messages & incoming friend requests so we only toast newly arriving ones
    const initialState = useSocialStore.getState();
    for (const msg of initialState.messages) {
      seenMessageIdsRef.current.add(msg.id);
    }
    for (const p of initialState.players) {
      if (p.relation === "incoming") {
        seenIncomingRequestIdsRef.current.add(p.id);
      }
    }
    initializedMessagesRef.current = true;

    const unsubSocial = useSocialStore.subscribe((state) => {
      // Detect newly received DMs & incoming friend requests -> send native MC toast
      if (initializedMessagesRef.current && connectedIdsRef.current.size > 0) {
        const lang = useLauncherStore.getState().language;
        for (const msg of state.messages) {
          if (seenMessageIdsRef.current.has(msg.id)) continue;
          seenMessageIdsRef.current.add(msg.id);
          if (msg.senderId !== "me" && !msg.read) {
            const peer = state.players.find((p) => p.id === msg.peerId);
            if (peer && !peer.isMuted) {
              const isInvite = isServerInviteText(msg.text);
              const toastJson = JSON.stringify({
                type: "toast",
                kind: isInvite ? "server_invite" : "message",
                title: peer.username,
                body:
                  msg.text ||
                  (msg.sharedPackId
                    ? lang === "ru"
                      ? "поделился модпаком"
                      : "shared a modpack"
                    : msg.imageData
                      ? lang === "ru"
                        ? "отправил скриншот"
                        : "sent a screenshot"
                      : lang === "ru"
                        ? "новое сообщение"
                        : "new message"),
                peer_id: peer.id,
                sender_username: peer.username,
                sender_uuid: peer.uuid,
              });
              void invoke("companion_send_toast", {
                instanceId: null,
                toastJson,
              }).catch(() => {});
            }
          }
        }

        for (const p of state.players) {
          if (p.relation === "incoming") {
            if (!seenIncomingRequestIdsRef.current.has(p.id)) {
              seenIncomingRequestIdsRef.current.add(p.id);
              const toastJson = JSON.stringify({
                type: "toast",
                kind: "friend_request",
                title: p.username,
                body:
                  lang === "ru"
                    ? "заявка в друзья"
                    : "sent you a friend request",
                peer_id: p.id,
                sender_username: p.username,
                sender_uuid: p.uuid,
              });
              void invoke("companion_send_toast", {
                instanceId: null,
                toastJson,
              }).catch(() => {});
            }
          } else {
            seenIncomingRequestIdsRef.current.delete(p.id);
          }
        }
      } else {
        for (const msg of state.messages) {
          seenMessageIdsRef.current.add(msg.id);
        }
        for (const p of state.players) {
          if (p.relation === "incoming") {
            seenIncomingRequestIdsRef.current.add(p.id);
          }
        }
      }

      if (connectedIdsRef.current.size > 0) {
        schedulePush();
      }
    });

    const unsubLauncher = useLauncherStore.subscribe(() => {
      if (connectedIdsRef.current.size > 0) {
        schedulePush();
      }
    });

    const resolveLoadoutUrls = (loadout: LiveAvatarLoadout): LiveAvatarLoadout => ({
      ...loadout,
      avatarUrl: loadout.avatarUrl
        ? resolveRiftMediaUrl(loadout.avatarUrl)
        : loadout.avatarUrl,
      remoteAssets: (loadout.remoteAssets ?? []).map((a) => ({
        ...a,
        modelUrl: resolveRiftMediaUrl(a.modelUrl),
        manifestUrl: a.manifestUrl ? resolveRiftMediaUrl(a.manifestUrl) : null,
      })),
    });

    const forwardWsEventToMod = (event: WsServerEvent) => {
      if (connectedIdsRef.current.size === 0) return;
      let normalized: WsServerEvent = event;
      if (event.type === "companion:players_state") {
        normalized = {
          ...event,
          payload: {
            ...event.payload,
            players: event.payload.players.map((p) => ({
              ...p,
              loadout: p.loadout ? resolveLoadoutUrls(p.loadout) : null,
            })),
          },
        };
      } else if (event.type === "companion:loadout_updated") {
        normalized = {
          ...event,
          payload: {
            ...event.payload,
            loadout: resolveLoadoutUrls(event.payload.loadout),
          },
        };
      }
      void invoke("companion_send_toast", {
        instanceId: null,
        toastJson: JSON.stringify(normalized),
      }).catch(() => {});
    };

    const unsubCompanionEvents = subscribeCompanionEvents(forwardWsEventToMod);

    const unsubCompanionWsOpen = subscribeCompanionWsOpen(() => {
      if (connectedIdsRef.current.size === 0) return;
      if (lastLoadoutPayloadRef.current) {
        sendCompanionWsMessage(
          "companion:loadout_update",
          lastLoadoutPayloadRef.current
        );
      }
      if (lastSubscribedUuidsRef.current.length > 0) {
        sendCompanionWsMessage("companion:subscribe_uuids", {
          uuids: lastSubscribedUuidsRef.current,
        });
      }
    });

    const unlistenPromise = listen<CompanionBridgeEvent>(
      "rift://companion-event",
      ({ payload }) => {
        if (payload.kind === "connected") {
          connectedIdsRef.current.add(payload.instance_id);
          void loadInstanceMods(payload.instance_id);
          schedulePush();
          return;
        }

        if (payload.kind === "disconnected") {
          connectedIdsRef.current.delete(payload.instance_id);
          // Restore online presence when last companion disconnects
          if (connectedIdsRef.current.size === 0) {
            const social = useSocialStore.getState();
            if (social.myProfile.presence === "in_game") {
              social.publishPresence("online", null, null);
            }
          }
          return;
        }

        if (payload.kind === "action") {
          const social = useSocialStore.getState();
          const launcher = useLauncherStore.getState();
          const msg = payload.message;

          switch (msg.type) {
            case "send_message": {
              const text = (msg.text ?? "").trim();
              const sharedPackId = msg.shared_pack_id ?? null;
              const sharedPostId = msg.shared_post_id ?? null;
              const imageData = msg.image_data ?? null;
              if (text || sharedPackId || sharedPostId || imageData) {
                social.sendMessage({
                  peerId: msg.peer_id,
                  text,
                  replyToId: msg.reply_to_id ?? null,
                  forwardedFromUsername: msg.forwarded_from_username ?? null,
                  sharedPackId,
                  sharedPostId,
                  imageData,
                  lang: launcher.language,
                });
              }
              break;
            }
            case "edit_message": {
              if (msg.message_id && msg.text?.trim()) {
                social.editMessage(msg.message_id, msg.text.trim());
              }
              break;
            }
            case "delete_message": {
              if (msg.message_id) {
                social.deleteMessage(msg.message_id);
              }
              break;
            }
            case "toggle_pin_message": {
              if (msg.peer_id && msg.message_id) {
                social.togglePinMessage(msg.peer_id, msg.message_id);
              }
              break;
            }
            case "mark_read": {
              social.markConversationRead(msg.peer_id);
              break;
            }
            case "set_typing": {
              social.sendTyping(msg.peer_id, msg.is_typing);
              break;
            }
            case "set_presence_status": {
              if (isValidPresence(msg.status)) {
                social.publishPresence(msg.status);
              }
              break;
            }
            case "update_my_profile": {
              const patch: Record<string, unknown> = {};
              if (typeof msg.bio === "string") patch.bio = msg.bio;
              if (typeof msg.banner_preset === "string" && msg.banner_preset.trim()) {
                patch.bannerPreset = msg.banner_preset.trim();
                patch.bannerData = null;
              }
              if (typeof msg.presence === "string" && isValidPresence(msg.presence)) {
                patch.presence = msg.presence;
              }
              if (Object.keys(patch).length > 0) {
                social.updateMyProfile(patch);
              }
              break;
            }
            case "presence_update": {
              const inst = instancesRef.current.find(
                (i) => i.id === payload.instance_id
              );
              const baseName = inst?.name ?? "Minecraft";
              let label = baseName;
              if (msg.state === "multiplayer" && msg.server_address) {
                label = `${baseName} · ${msg.server_address}`;
              } else if (msg.state === "singleplayer" && msg.detail) {
                label = `${baseName} · ${msg.detail}`;
              }
              const publishedPack = social.packs.find(
                (p) =>
                  p.localInstanceId === payload.instance_id ||
                  p.syncedLocalInstanceId === payload.instance_id
              );
              const currentStatus = social.myProfile.presence;
              if (currentStatus !== "dnd" && currentStatus !== "offline") {
                social.publishPresence(
                  "in_game",
                  publishedPack?.id ?? null,
                  label
                );
              }
              break;
            }
            case "friend_action": {
              if (msg.action === "accept") {
                social.acceptFriendRequest(msg.player_id);
              } else if (msg.action === "decline") {
                social.declineFriendRequest(msg.player_id);
              } else if (msg.action === "cancel") {
                social.cancelFriendRequest(msg.player_id);
              } else if (msg.action === "remove") {
                social.removeFriend(msg.player_id);
              } else if (msg.action === "send_request") {
                social.sendFriendRequest(msg.player_id);
              } else if (msg.action === "favorite") {
                social.toggleFavoritePlayer(msg.player_id);
              } else if (msg.action === "mute") {
                social.toggleMutePlayer(msg.player_id);
              }
              break;
            }
            case "search_players": {
              void social.searchPlayersRemote(msg.query ?? "");
              break;
            }
            case "create_wall_post": {
              const text = (msg.text ?? "").trim();
              const img = msg.image_data;
              const packId = msg.attached_pack_id ?? null;
              if (text || img || packId) {
                social.createWallPost({
                  text,
                  images: img ? [{ url: img }] : [],
                  videos: [],
                  attachedPackId: packId,
                  wallOwnerId: msg.wall_owner_id || "me",
                });
              }
              break;
            }
            case "edit_wall_post": {
              if (msg.post_id && msg.text?.trim()) {
                social.editWallPost(msg.post_id, msg.text.trim());
              }
              break;
            }
            case "delete_wall_post": {
              if (msg.post_id) {
                social.deleteWallPost(msg.post_id);
              }
              break;
            }
            case "toggle_post_like": {
              if (msg.post_id) {
                social.togglePostLike(msg.post_id);
              }
              break;
            }
            case "add_post_comment": {
              if (msg.post_id && msg.text?.trim()) {
                social.addPostComment(msg.post_id, msg.text.trim(), {
                  parentId: msg.parent_id ?? null,
                  replyToId: msg.reply_to_id ?? null,
                });
              }
              break;
            }
            case "delete_post_comment": {
              if (msg.post_id && msg.comment_id) {
                social.deletePostComment(msg.post_id, msg.comment_id);
              }
              break;
            }
            case "toggle_comment_like": {
              if (msg.post_id && msg.comment_id) {
                social.toggleCommentLike(msg.post_id, msg.comment_id);
              }
              break;
            }
            case "toggle_pack_like": {
              if (msg.pack_id) {
                social.togglePackLike(msg.pack_id);
              }
              break;
            }
            case "open_launcher_page": {
              if (msg.section === "mark_notifications_read") {
                if (msg.target_id) {
                  social.markSocialNotificationsRead([msg.target_id]);
                } else {
                  social.markSocialNotificationsRead();
                }
              } else if (msg.section === "skins") {
                launcher.setPanelMode("skins");
              } else if (msg.section === "screenshots") {
                launcher.setPanelMode("screenshots");
              } else if (msg.section === "players") {
                launcher.setPanelMode("players");
                if (msg.target_id) {
                  social.openPlayerProfile(msg.target_id);
                }
              } else if (msg.section === "instance") {
                if (msg.target_id) {
                  launcher.selectInstance(msg.target_id);
                }
                launcher.setPanelMode("overview");
              }
              break;
            }
            case "request_install_pack": {
              launcher.setPanelMode("players");
              social.openPackDetail(msg.pack_id);
              break;
            }
            case "subscribe_nearby_uuids": {
              const uuids = Array.isArray(msg.uuids) ? msg.uuids.slice(0, 256) : [];
              lastSubscribedUuidsRef.current = uuids;
              sendCompanionWsMessage("companion:subscribe_uuids", { uuids });
              break;
            }
            case "sync_avatar_loadout": {
              const wsPayload: Record<string, unknown> = {
                avatarId: msg.avatar_id ?? null,
                avatarUrl: msg.avatar_url ?? null,
                avatarSha256: msg.avatar_sha256 ?? null,
                cosmeticIds: msg.cosmetic_ids ?? [],
                remoteAssets: msg.remote_assets ?? [],
                vanillaMaskBits: msg.vanilla_mask_bits ?? null,
              };
              lastLoadoutPayloadRef.current = wsPayload;
              sendCompanionWsMessage("companion:loadout_update", wsPayload);
              break;
            }
            case "upload_avatar_asset": {
              const token = social.authToken;
              if (!token || !msg.sha256 || !msg.model_json) break;
              const cached = uploadedBundlesByShaRef.current.get(msg.sha256);
              if (cached) {
                void invoke("companion_send_toast", {
                  instanceId: payload.instance_id,
                  toastJson: JSON.stringify({
                    type: "companion:asset_uploaded",
                    payload: {
                      assetId: msg.asset_id,
                      sha256: msg.sha256,
                      modelUrl: cached.modelUrl,
                      manifestUrl: cached.manifestUrl,
                    },
                  }),
                }).catch(() => {});
                break;
              }
              void riftBackendApi
                .uploadCompanionAvatarBundle(
                  token,
                  msg.model_json,
                  msg.manifest_json ?? null
                )
                .then((res) => {
                  const fullModelUrl = resolveRiftMediaUrl(res.modelUrl);
                  const fullManifestUrl = res.manifestUrl
                    ? resolveRiftMediaUrl(res.manifestUrl)
                    : null;
                  uploadedBundlesByShaRef.current.set(msg.sha256, {
                    modelUrl: fullModelUrl,
                    manifestUrl: fullManifestUrl,
                  });
                  void invoke("companion_send_toast", {
                    instanceId: payload.instance_id,
                    toastJson: JSON.stringify({
                      type: "companion:asset_uploaded",
                      payload: {
                        assetId: msg.asset_id,
                        sha256: res.sha256 || msg.sha256,
                        modelUrl: fullModelUrl,
                        manifestUrl: fullManifestUrl,
                      },
                    }),
                  }).catch(() => {});
                })
                .catch(() => {
                  // Offline or S3 unconfigured — built-in presets & emotes still sync over WS
                });
              break;
            }
            case "play_emote": {
              if (!msg.emote_id) break;
              sendCompanionWsMessage("companion:emote_play", {
                emoteId: msg.emote_id,
                tags: msg.tags ?? [],
                looping: Boolean(msg.looping),
                syncPhase: Boolean(msg.sync_phase),
                interactive: Boolean(msg.interactive),
                interactLabel: msg.interact_label ?? null,
                interactDistance: msg.interact_distance ?? 1.35,
              });
              break;
            }
            case "stop_emote": {
              sendCompanionWsMessage("companion:emote_stop", {});
              break;
            }
            case "interact_emote": {
              if (!msg.target_uuid) break;
              sendCompanionWsMessage("companion:emote_interact", {
                targetUuid: msg.target_uuid,
              });
              break;
            }
          }
        }
      }
    );

    // Sync any already-connected companion instances on mount (e.g. HMR reload)
    void invoke<string[]>("companion_connected_instances")
      .then((ids) => {
        for (const id of ids) {
          connectedIdsRef.current.add(id);
          void loadInstanceMods(id);
        }
        if (ids.length > 0) schedulePush();
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (pushTimer !== null) window.clearTimeout(pushTimer);
      unsubSocial();
      unsubLauncher();
      unsubCompanionEvents();
      unsubCompanionWsOpen();
      void unlistenPromise.then((fn) => fn());
    };
  }, []);
}
