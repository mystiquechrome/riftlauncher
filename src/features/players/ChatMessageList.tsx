import { memo, useMemo, useState } from "react";
import { useLauncherStore, useT } from "@/app/store";
import { formatFileSize } from "@/shared/i18n";
import { getFixedMenuCoords } from "@/shared/zoom";
import { Check, CheckCheck, Clock, Layers, RefreshCw, Video } from "@/shared/ui/icons";
import type { LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { resolveRiftMediaUrl } from "./backendApi";
import { useSocialStore } from "./socialStore";
import { formatClockTime, formatDayDivider } from "./time";
import type { DirectMessage, PlayerProfile } from "./types";

export interface MsgContextMenu {
  key: string;
  x: number;
  y: number;
}

interface ChatMessageListProps {
  thread: DirectMessage[];
  peer: PlayerProfile;
  highlightedMsgId: string | null;
  onContextMenu: (menu: MsgContextMenu) => void;
  onLightbox: (lightbox: { images: LightboxImageItem[]; index: number }) => void;
}

export const ChatMessageList = memo(function ChatMessageList({
  thread, peer, highlightedMsgId, onContextMenu, onLightbox,
}: ChatMessageListProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);
  const players = useSocialStore((s) => s.players);
  const syncInstalledPack = useSocialStore((s) => s.syncInstalledPack);
  const openPackDetail = useSocialStore((s) => s.openPackDetail);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const [initialKeys] = useState(() => new Set(thread.map((m) => m.clientKey ?? m.id)));

  // Group messages with day dividers
  const renderedItems = useMemo(() => {
    const out: Array<
      | { kind: "day"; key: string; label: string }
      | { kind: "msg"; msg: DirectMessage; grouped: boolean }
    > = [];
    let lastDay = "";
    let prevMsg: DirectMessage | null = null;

    for (const msg of thread) {
      const dayKey = new Date(msg.createdAt).toDateString();
      if (dayKey !== lastDay) {
        out.push({
          kind: "day",
          key: `day-${msg.clientKey ?? msg.id}`,
          label: formatDayDivider(msg.createdAt, lang),
        });
        lastDay = dayKey;
        prevMsg = null;
      }
      const grouped =
        Boolean(prevMsg) &&
        prevMsg!.senderId === msg.senderId &&
        new Date(msg.createdAt).getTime() -
          new Date(prevMsg!.createdAt).getTime() <
          5 * 60 * 1000;
      out.push({ kind: "msg", msg, grouped });
      prevMsg = msg;
    }
    return out;
  }, [thread, lang]);

  const messagesById = useMemo(() => new Map(thread.map((m) => [m.id, m])), [thread]);

  return renderedItems.map((entry) => {
    if (entry.kind === "day") {
      return (
        <div
          key={entry.key}
          className="my-2 flex items-center justify-center"
        >
          <span className="px-2.5 py-0.5 rounded-full bg-white/[0.045] border border-white/[0.06] text-[10.5px] text-(color:--text-muted)">
            {entry.label}
          </span>
        </div>
      );
    }

    const { msg, grouped } = entry;
    const isOwn = msg.senderId === "me";
    const quoted = msg.replyToId
      ? messagesById.get(msg.replyToId) ?? null
      : null;
    const sharedPack = msg.sharedPackId
      ? packs.find((p) => p.id === msg.sharedPackId) ?? null
      : null;
    const sharedPost = msg.sharedPostId
      ? posts.find((p) => p.id === msg.sharedPostId) ?? null
      : null;
    const sharedPostAuthor = sharedPost
      ? sharedPost.authorId === "me"
        ? lang === "ru"
          ? "вы"
          : "you"
        : players.find((p) => p.id === sharedPost.authorId)?.username ??
          sharedPost.authorId
      : null;

    const packNeedsSync = Boolean(
      sharedPack &&
        sharedPack.syncedLocalInstanceId &&
        sharedPack.syncEnabled &&
        sharedPack.syncedRevision &&
        sharedPack.syncedRevision !== sharedPack.revision
    );

    return (
      <div
        key={msg.clientKey ?? msg.id}
        data-message-id={msg.id}
        className={`flex flex-col ${initialKeys.has(msg.clientKey ?? msg.id) ? "" : "motion-safe:animate-[viewFade_140ms_ease-out]"} ${
          isOwn ? "items-end" : "items-start"
        } ${grouped ? "mt-0.5" : "mt-2"}`}
      >
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            const { x, y } = getFixedMenuCoords(e, 172, 196);
            onContextMenu({ key: msg.clientKey ?? msg.id, x, y });
          }}
          className={`max-w-[min(460px,84%)] rounded-2xl px-3 py-2 border space-y-2 transition-shadow duration-300 ${
            highlightedMsgId === msg.id
              ? "ring-2 ring-accent/70"
              : ""
          } ${
            isOwn
              ? "bg-accent/[0.13] border-accent/25 text-(color:--text-primary) rounded-br-[6px]"
              : "bg-(--bg-recessed) border-white/[0.075] text-(color:--text-primary) rounded-bl-[6px]"
          }`}
        >
          {/* Quoted reply */}
          {quoted && (
            <div className="pl-2.5 border-l-2 border-accent/60 text-[11.5px] text-(color:--text-muted) truncate">
              <span className="font-medium text-(color:--text-secondary) mr-1.5">
                {quoted.senderId === "me"
                  ? lang === "ru"
                    ? "вы"
                    : "you"
                  : peer.username}
              </span>
              <span>
                {quoted.text ||
                  (quoted.sharedPackId
                    ? packs.find((p) => p.id === quoted.sharedPackId)
                        ?.name
                    : t("playersWallAttachImage"))}
              </span>
            </div>
          )}

          {/* Message text */}
          {msg.text && (
            <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words select-text">
              {msg.text}
            </p>
          )}

          {/* Attached image */}
          {msg.imageData && (
            <button
              type="button"
              onClick={() =>
                onLightbox({
                  images: [{ url: msg.imageData! }],
                  index: 0,
                })
              }
              className="block rounded-xl overflow-hidden border border-white/[0.1] cursor-pointer"
            >
              <img
                src={msg.imageData}
                alt=""
                className="max-h-[220px] max-w-full object-cover"
              />
            </button>
          )}

          {/* Attached video (up to 100 MB) */}
          {msg.videoUrl && (
            <div className="rounded-xl overflow-hidden border border-white/[0.1] bg-black max-w-[340px]">
              <video
                src={resolveRiftMediaUrl(msg.videoUrl)}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[240px] block bg-black"
              />
              {msg.videoMeta && (msg.videoMeta.fileName || msg.videoMeta.sizeBytes > 0) && (
                <div className="px-2.5 py-1 bg-(--bg-panel)/90 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[10.5px] text-(color:--text-muted)">
                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                    <Video className="w-3 h-3 text-accent-text shrink-0" />
                    <span className="truncate">
                      {msg.videoMeta.fileName || t("playersChatVideoLabel")}
                    </span>
                  </span>
                  {msg.videoMeta.sizeBytes > 0 && (
                    <span className="font-mono shrink-0 text-white/45">
                      {formatFileSize(msg.videoMeta.sizeBytes)}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Rich Interactive Modpack Card right inside chat */}
          {sharedPack ? (
            <div className="rounded-xl bg-(--bg-panel)/90 border border-white/[0.09] p-2.5 space-y-2 min-w-[min(240px,100%)]">
              <div className="flex items-center gap-2.5">
                <InstanceAvatar
                  instance={{
                    name: sharedPack.name,
                    loader: sharedPack.loader,
                    iconAccent: sharedPack.iconAccent,
                    iconData: sharedPack.iconData,
                  }}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-(color:--text-primary) truncate">
                      {sharedPack.name}
                    </span>
                    <span className="text-[10.5px] font-mono text-white/50 shrink-0">
                      v{sharedPack.revision}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-(color:--text-muted) truncate">
                    {sharedPack.mcVersion} · {sharedPack.loader} ·{" "}
                    {sharedPack.modCount} {t("mods")}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {packNeedsSync ? (
                  <button
                    type="button"
                    onClick={() => {
                      syncInstalledPack(sharedPack.id);
                      pushToast(
                        `${t("playersPackSyncedToast")} v${sharedPack.revision}`
                      );
                    }}
                    className="flex-1 h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>
                      {t("playersPackSyncNow")} v{sharedPack.revision}
                    </span>
                  </button>
                ) : sharedPack.syncedLocalInstanceId ? (
                  <span className="flex-1 h-7 px-2.5 rounded-lg bg-emerald-400/12 border border-emerald-400/20 text-emerald-300 text-[11.5px] font-medium flex items-center justify-center gap-1">
                    <Check className="w-3 h-3" />
                    <span>{t("playersPackSynced")}</span>
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={() => openPackDetail(sharedPack.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
                    sharedPack.syncedLocalInstanceId
                      ? "bg-white/[0.06] hover:bg-white/[0.12] text-(color:--text-primary)"
                      : "flex-1 bg-accent hover:bg-accent-hover text-on-accent btn-bevel font-semibold"
                  }`}
                >
                  {t("open")}
                </button>
              </div>
            </div>
          ) : msg.sharedPackId ? (
            <div className="rounded-xl bg-(--bg-panel)/75 border border-white/[0.08] px-3 py-2 flex items-center gap-2 text-[12px] text-(color:--text-muted)">
              <Layers className="w-3.5 h-3.5 text-accent-text shrink-0" />
              <span>{t("playersPacksSection")}</span>
            </div>
          ) : null}

          {/* Forwarded wall post */}
          {sharedPost && (
            <button
              type="button"
              onClick={() => openPlayerProfile(sharedPost.authorId)}
              className="w-full rounded-xl bg-(--bg-panel)/85 hover:bg-(--bg-panel) border border-white/[0.08] p-2.5 text-left space-y-1 transition-colors cursor-pointer"
            >
              <div className="text-[10.5px] font-medium text-accent-text">
                {t("playersWallSharedPost")} · {sharedPostAuthor}
              </div>
              <p className="text-[12px] text-(color:--text-secondary) line-clamp-2 leading-snug">
                {sharedPost.text}
              </p>
            </button>
          )}

          {/* Timestamp & read receipt */}
          <div className="flex items-center justify-end gap-1.5 text-[10px] text-white/40 tabular-nums -mt-0.5">
            {msg.edited && <span>{t("playersChatEdited")}</span>}
            <span>{formatClockTime(msg.createdAt, lang)}</span>
            {isOwn &&
              (msg.clientKey === msg.id ? (
                <Clock className="w-3 h-3" />
              ) : msg.read ? (
                <CheckCheck className="w-3 h-3 text-accent-text" />
              ) : (
                <Check className="w-3 h-3 text-white/40" />
              ))}
          </div>
        </div>
      </div>
    );
  });
});
