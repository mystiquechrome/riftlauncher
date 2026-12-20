import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLauncherStore, useT } from "@/app/store";
import { formatFileSize } from "@/shared/i18n";
import {
  getFixedAnchorRect,
  getFixedMenuCoords,
  getFixedViewportSize,
} from "@/shared/zoom";
import {
  Check,
  CheckCheck,
  Clock,
  Copy,
  Globe,
  Layers,
  MoreHorizontal,
  RefreshCw,
  Reply,
  Share2,
  Smile,
  Video,
} from "@/shared/ui/icons";
import type { LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { POPOVER_SURFACE } from "@/shared/ui/ui";
import { resolveRiftMediaUrl } from "./backendApi";
import { useSocialStore } from "./socialStore";
import { formatClockTime, formatDayDivider } from "./time";
import type { DirectMessage, PlayerProfile } from "./types";

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "👀", "💀"] as const;
const MAX_STACK_EMOJIS = 3;

export interface MsgContextMenu {
  key: string;
  x: number;
  y: number;
}

interface ChatMessageListProps {
  thread: DirectMessage[];
  peer: PlayerProfile;
  highlightedMsgId: string | null;
  firstUnreadId?: string | null;
  searchQuery?: string;
  onJumpToMessage: (messageId: string) => void;
  onReplyMessage: (messageId: string) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onContextMenu: (menu: MsgContextMenu) => void;
  onLightbox: (lightbox: { images: LightboxImageItem[]; index: number }) => void;
}

const URL_SPLIT_RE = /(https?:\/\/[^\s<>"']+)/gi;
const SERVER_INVITE_RE = /^(?:приглашаю на сервер:|join my server:)\s*(\S+)/i;

function parseServerInviteAddress(text?: string | null): string | null {
  if (!text) return null;
  const m = text.trim().match(SERVER_INVITE_RE);
  return m ? m[1] : null;
}

function renderFormattedText(text: string, highlightQuery?: string) {
  const q = highlightQuery?.trim().toLowerCase() ?? "";
  const parts = text.split(URL_SPLIT_RE);

  const renderHighlight = (segment: string, keyPrefix: string) => {
    if (!q) return segment;
    const lower = segment.toLowerCase();
    const out: React.ReactNode[] = [];
    let cursor = 0;
    let idx = lower.indexOf(q, cursor);
    let matchIdx = 0;
    while (idx !== -1) {
      if (idx > cursor) {
        out.push(segment.slice(cursor, idx));
      }
      out.push(
        <mark
          key={`${keyPrefix}-m-${matchIdx++}`}
          className="rounded px-0.5 bg-accent/35 text-(color:--text-primary)"
        >
          {segment.slice(idx, idx + q.length)}
        </mark>
      );
      cursor = idx + q.length;
      idx = lower.indexOf(q, cursor);
    }
    if (cursor < segment.length) {
      out.push(segment.slice(cursor));
    }
    return out;
  };

  return parts.map((part, i) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={`u-${i}`}
          href={part}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-accent-text underline decoration-accent/45 hover:decoration-accent underline-offset-2 break-all"
        >
          {renderHighlight(part, `u-${i}`)}
        </a>
      );
    }
    return <Fragment key={`t-${i}`}>{renderHighlight(part, `t-${i}`)}</Fragment>;
  });
}

export const ChatMessageList = memo(function ChatMessageList({
  thread,
  peer,
  highlightedMsgId,
  firstUnreadId,
  searchQuery,
  onJumpToMessage,
  onReplyMessage,
  onToggleReaction,
  onContextMenu,
  onLightbox,
}: ChatMessageListProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const myUserId = useSocialStore((s) => s.myUserId);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);
  const players = useSocialStore((s) => s.players);
  const syncInstalledPack = useSocialStore((s) => s.syncInstalledPack);
  const openPackDetail = useSocialStore((s) => s.openPackDetail);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const [initialKeys] = useState(
    () => new Set(thread.map((m) => m.clientKey ?? m.id))
  );
  const [reactionBarKey, setReactionBarKey] = useState<string | null>(null);
  const [openStackPopover, setOpenStackPopover] = useState<{
    msgId: string;
    rect: {
      top: number;
      bottom: number;
      left: number;
      right: number;
      width: number;
      height: number;
    };
    isOwn: boolean;
  } | null>(null);
  const stackPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openStackPopover) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && stackPopoverRef.current?.contains(target)) return;
      if (target?.closest(`[data-reaction-stack-btn="${openStackPopover.msgId}"]`)) {
        return;
      }
      setOpenStackPopover(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenStackPopover(null);
    };
    const handleScroll = () => setOpenStackPopover(null);
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [openStackPopover]);

  // Group messages with day dividers and consecutive-message metadata
  const renderedItems = useMemo(() => {
    type RenderedItem =
      | { kind: "day"; key: string; label: string }
      | { kind: "unread"; key: string }
      | {
          kind: "msg";
          msg: DirectMessage;
          groupedWithPrev: boolean;
          afterDivider: boolean;
        };

    const out: RenderedItem[] = [];
    let lastDay = "";
    let prevMsg: DirectMessage | null = null;
    let unreadInserted = false;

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
      if (firstUnreadId && !unreadInserted && msg.id === firstUnreadId) {
        out.push({ kind: "unread", key: `unread-${msg.id}` });
        unreadInserted = true;
        prevMsg = null;
      }
      const groupedWithPrev =
        Boolean(prevMsg) &&
        prevMsg!.senderId === msg.senderId &&
        new Date(msg.createdAt).getTime() -
          new Date(prevMsg!.createdAt).getTime() <
          5 * 60 * 1000;
      const lastEntry = out[out.length - 1];
      const afterDivider = !lastEntry || lastEntry.kind !== "msg";
      out.push({
        kind: "msg",
        msg,
        groupedWithPrev,
        afterDivider,
      });
      prevMsg = msg;
    }
    return out;
  }, [thread, lang, firstUnreadId]);

  const messagesById = useMemo(
    () => new Map(thread.map((m) => [m.id, m])),
    [thread]
  );

  const activePopoverMsg = openStackPopover
    ? messagesById.get(openStackPopover.msgId) ?? null
    : null;
  const activePopoverReactions = useMemo(() => {
    const raw = activePopoverMsg?.reactions ?? [];
    return raw.length > 1
      ? [...raw].sort((a, b) => b.userIds.length - a.userIds.length)
      : raw;
  }, [activePopoverMsg]);

  useEffect(() => {
    if (openStackPopover && activePopoverReactions.length < 2) {
      setOpenStackPopover(null);
    }
  }, [openStackPopover, activePopoverReactions.length]);

  const popoverPortal = (() => {
    if (!openStackPopover || activePopoverReactions.length < 2) return null;
    const { width: vw, height: vh } = getFixedViewportSize();
    const estW = Math.min(
      300,
      Math.max(120, activePopoverReactions.length * 46 + 16)
    );
    const left = openStackPopover.isOwn
      ? Math.max(12, Math.min(openStackPopover.rect.left, vw - estW - 12))
      : Math.max(12, Math.min(openStackPopover.rect.right - estW, vw - estW - 12));
    const openAbove = openStackPopover.rect.top >= 76;
    const posStyle: React.CSSProperties = openAbove
      ? { left, bottom: vh - openStackPopover.rect.top + 6 }
      : { left, top: openStackPopover.rect.bottom + 6 };

    return createPortal(
      <div
        ref={stackPopoverRef}
        role="dialog"
        aria-label={lang === "ru" ? "реакции" : "reactions"}
        style={posStyle}
        className={`fixed z-50 flex flex-wrap items-center gap-1 p-1.5 max-w-[min(320px,calc(100vw-24px))] ${POPOVER_SURFACE}`}
      >
        {activePopoverReactions.map((r) => {
          const reactedByMe = Boolean(
            r.userIds.includes("me") || (myUserId && r.userIds.includes(myUserId))
          );
          return (
            <button
              key={r.emoji}
              type="button"
              data-emoji-btn
              onClick={(e) => {
                e.stopPropagation();
                onToggleReaction(openStackPopover.msgId, r.emoji);
              }}
              className={`h-6 px-2 rounded-full text-[11.5px] inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                reactedByMe
                  ? "bg-accent/20 border-accent/45 text-(color:--text-primary)"
                  : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-(color:--text-secondary)"
              }`}
            >
              <span data-emoji className="leading-none">
                {r.emoji}
              </span>
              <span className="text-[10.5px] font-mono tabular-nums">
                {r.userIds.length}
              </span>
            </button>
          );
        })}
      </div>,
      document.body
    );
  })();

  return (
    <>
      {renderedItems.map((entry) => {
    if (entry.kind === "day") {
      return (
        <div
          key={entry.key}
          className="my-3 first:mt-0.5 flex items-center justify-center"
        >
          <span className="px-2.5 py-[3px] rounded-full bg-white/[0.045] border border-white/[0.06] text-[10.5px] leading-tight text-(color:--text-muted)">
            {entry.label}
          </span>
        </div>
      );
    }

    if (entry.kind === "unread") {
      return (
        <div
          key={entry.key}
          className="my-3 flex items-center gap-2.5 px-2"
        >
          <div className="h-px flex-1 bg-accent/35" />
          <span className="text-[10.5px] font-medium text-accent-text leading-tight">
            {lang === "ru" ? "новые сообщения" : "new messages"}
          </span>
          <div className="h-px flex-1 bg-accent/35" />
        </div>
      );
    }

    const { msg, groupedWithPrev, afterDivider } = entry;
    const rowKey = msg.clientKey ?? msg.id;
    const isOwn = msg.senderId === "me";
    const isPending = msg.clientKey === msg.id;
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
    const inviteAddr = parseServerInviteAddress(msg.text);
    const reactions = msg.reactions ?? [];
    const sortedReactions =
      reactions.length > 1
        ? [...reactions].sort((a, b) => b.userIds.length - a.userIds.length)
        : reactions;
    const stackPreview = sortedReactions.slice(0, MAX_STACK_EMOJIS);
    const totalReactionsCount = reactions.reduce(
      (sum, r) => sum + r.userIds.length,
      0
    );
    const reactedByMeAny = reactions.some(
      (r) =>
        r.userIds.includes("me") || Boolean(myUserId && r.userIds.includes(myUserId))
    );

    const packNeedsSync = Boolean(
      sharedPack &&
        sharedPack.syncedLocalInstanceId &&
        sharedPack.syncEnabled &&
        sharedPack.syncedRevision &&
        sharedPack.syncedRevision !== sharedPack.revision
    );

    const canInlineMeta = Boolean(
      msg.text &&
        !inviteAddr &&
        !msg.imageData &&
        !msg.videoUrl &&
        !sharedPack &&
        !msg.sharedPackId &&
        !sharedPost
    );

    const inlineMetaSpacerPx =
      (isOwn ? 54 : 40) + (msg.edited ? 36 : 0);

    const spacingClass = afterDivider
      ? "mt-0"
      : groupedWithPrev
        ? "mt-[3px]"
        : "mt-2.5";

    const bubbleRadiusClass = isOwn
      ? groupedWithPrev
        ? "rounded-[15px] rounded-tr-[5px] rounded-br-[5px]"
        : "rounded-[15px] rounded-br-[5px]"
      : groupedWithPrev
        ? "rounded-[15px] rounded-tl-[5px] rounded-bl-[5px]"
        : "rounded-[15px] rounded-bl-[5px]";

    const openMenuFromEvent = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setReactionBarKey(null);
      const { x, y } = getFixedMenuCoords(e, 196, 250);
      onContextMenu({ key: rowKey, x, y });
    };

    const timestampMeta = (
      <>
        {msg.edited && <span>{t("playersChatEdited")}</span>}
        <span>{formatClockTime(msg.createdAt, lang)}</span>
        {isOwn &&
          (isPending ? (
            <Clock className="w-3 h-3 shrink-0" />
          ) : msg.read ? (
            <CheckCheck className="w-3 h-3 shrink-0 text-accent-text" />
          ) : (
            <Check className="w-3 h-3 shrink-0 text-white/45" />
          ))}
      </>
    );

    return (
      <div
        key={rowKey}
        data-message-id={msg.id}
        onMouseLeave={() => {
          if (reactionBarKey === rowKey) setReactionBarKey(null);
        }}
        className={`group/msg flex w-full items-end gap-1.5 ${
          isOwn ? "flex-row-reverse" : "flex-row"
        } ${
          initialKeys.has(rowKey)
            ? ""
            : "motion-safe:animate-[viewFade_140ms_ease-out]"
        } ${spacingClass} ${reactions.length > 0 ? "mb-[11px]" : ""}`}
      >
        {/* Bubble */}
        <div
          onContextMenu={openMenuFromEvent}
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest("button, a, video, input, textarea")) return;
            if (window.getSelection()?.toString()) return;
            if (!isPending) onReplyMessage(msg.id);
          }}
          className={`relative min-w-0 max-w-[min(440px,78%)] px-3 py-[7px] border flex flex-col gap-1.5 transition-shadow duration-300 ${bubbleRadiusClass} ${
            highlightedMsgId === msg.id ? "ring-2 ring-accent/75" : ""
          } ${
            isOwn
              ? "bg-accent/[0.13] border-accent/25 text-(color:--text-primary)"
              : "bg-(--bg-recessed) border-white/[0.075] text-(color:--text-primary)"
          }`}
        >
          {/* Forwarded header */}
          {msg.forwardedFromUsername && (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-accent-text/90 leading-tight">
              <Share2 className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {lang === "ru" ? "переслано от" : "forwarded from"}{" "}
                {msg.forwardedFromUsername}
              </span>
            </div>
          )}

          {/* Clickable Quoted Reply */}
          {quoted && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onJumpToMessage(quoted.id);
              }}
              className={`relative w-full min-w-0 text-left pl-2.5 pr-2 py-1 rounded-[8px] overflow-hidden transition-colors cursor-pointer ${
                isOwn
                  ? "bg-black/[0.16] hover:bg-black/[0.24]"
                  : "bg-white/[0.045] hover:bg-white/[0.08]"
              }`}
            >
              <span
                aria-hidden="true"
                className="absolute left-0 inset-y-0 w-[2.5px] bg-accent/80"
              />
              <div className="text-[10.5px] font-semibold text-accent-text leading-tight truncate">
                {quoted.senderId === "me"
                  ? lang === "ru"
                    ? "вы"
                    : "you"
                  : peer.username}
              </div>
              <div className="text-[11.5px] text-(color:--text-secondary) leading-tight truncate mt-0.5">
                {quoted.text ||
                  (quoted.sharedPackId
                    ? packs.find((p) => p.id === quoted.sharedPackId)?.name
                    : quoted.videoUrl
                      ? t("playersChatVideoLabel")
                      : t("playersWallAttachImage"))}
              </div>
            </button>
          )}

          {/* Rich Server Invite Card (compatible with Companion Mod invites) */}
          {inviteAddr ? (
            <div className="rounded-xl bg-(--bg-panel)/90 border border-accent/25 px-3 py-2 flex items-center justify-between gap-3 min-w-[min(210px,100%)]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-accent/15 text-accent-text flex items-center justify-center shrink-0">
                  <Globe className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10.5px] font-medium text-accent-text">
                    {lang === "ru"
                      ? "приглашение на сервер"
                      : "server invite"}
                  </div>
                  <div className="text-[12.5px] font-mono font-semibold text-(color:--text-primary) truncate">
                    {inviteAddr}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void navigator.clipboard?.writeText(inviteAddr);
                  pushToast(`${t("copied")}: ${inviteAddr}`);
                }}
                className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <Copy className="w-3 h-3" />
                <span>{t("copy")}</span>
              </button>
            </div>
          ) : (
            msg.text && (
              <p className="text-[13px] leading-[18px] whitespace-pre-wrap break-words select-text">
                {renderFormattedText(msg.text, searchQuery)}
                {canInlineMeta && (
                  <>
                    <wbr />
                    <span
                      aria-hidden="true"
                      className="inline-block h-[10px] align-bottom select-none pointer-events-none"
                      style={{ width: `${inlineMetaSpacerPx}px` }}
                    />
                  </>
                )}
              </p>
            )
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

          {/* Attached video */}
          {msg.videoUrl && (
            <div className="rounded-xl overflow-hidden border border-white/[0.1] bg-black w-full max-w-[min(340px,100%)]">
              <video
                src={resolveRiftMediaUrl(msg.videoUrl)}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[240px] block bg-black"
              />
              {msg.videoMeta &&
                (msg.videoMeta.fileName || msg.videoMeta.sizeBytes > 0) && (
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

          {/* Rich Interactive Modpack Card */}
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

              <div className="flex flex-wrap items-center gap-1.5">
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

          {/* Inline timestamp (pure text messages) OR Footer row */}
          {canInlineMeta ? (
            <div className="pointer-events-none select-none absolute right-2.5 bottom-[5.5px] h-[18px] flex items-center gap-1 text-[10px] leading-none text-white/45 tabular-nums">
              {timestampMeta}
            </div>
          ) : (
            <div className="flex items-center justify-end gap-1 text-[10px] leading-none text-white/45 tabular-nums pt-0.5">
              {timestampMeta}
            </div>
          )}

          {/* Borderless reactions anchored to the bubble corner (bare emoji for 1, frosted strip for 2+) */}
          {reactions.length > 0 &&
            (reactions.length === 1 && totalReactionsCount === 1 ? (
              <button
                type="button"
                data-emoji-btn
                data-reaction-stack-btn={msg.id}
                disabled={isPending}
                title={reactions[0].emoji}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleReaction(msg.id, reactions[0].emoji);
                }}
                style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.75))" }}
                className={`absolute -bottom-[9px] ${
                  isOwn ? "-left-[5px]" : "-right-[5px]"
                } z-10 inline-flex items-center justify-center transition-transform hover:scale-115 cursor-pointer`}
              >
                <span data-emoji className="text-[15px] leading-none">
                  {reactions[0].emoji}
                </span>
              </button>
            ) : (
              <button
                type="button"
                data-emoji-btn
                data-reaction-stack-btn={msg.id}
                disabled={isPending}
                aria-expanded={
                  reactions.length >= 2
                    ? openStackPopover?.msgId === msg.id
                    : undefined
                }
                title={
                  reactions.length === 1
                    ? reactions[0].emoji
                    : lang === "ru"
                      ? "все реакции"
                      : "all reactions"
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (reactions.length === 1) {
                    onToggleReaction(msg.id, reactions[0].emoji);
                    return;
                  }
                  const rect = getFixedAnchorRect(e.currentTarget);
                  setOpenStackPopover((cur) =>
                    cur?.msgId === msg.id ? null : { msgId: msg.id, rect, isOwn }
                  );
                }}
                style={{
                  backgroundColor: "rgba(24, 24, 24, 0.82)",
                  backdropFilter: "blur(8px)",
                  WebkitBackdropFilter: "blur(8px)",
                  boxShadow: "0 2px 8px rgba(0, 0, 0, 0.45)",
                }}
                className={`absolute -bottom-[10px] ${
                  isOwn ? "-left-[4px]" : "-right-[4px]"
                } z-10 h-[19px] px-1.5 rounded-full inline-flex items-center gap-1 transition-transform hover:scale-[1.04] cursor-pointer`}
              >
                {stackPreview.map((r) => (
                  <span
                    key={r.emoji}
                    data-emoji
                    className="text-[11.5px] leading-none"
                  >
                    {r.emoji}
                  </span>
                ))}
                <span
                  className={`text-[10px] font-mono tabular-nums leading-none pl-0.5 ${
                    reactedByMeAny ? "text-accent-text" : "text-white/75"
                  }`}
                >
                  {totalReactionsCount}
                </span>
              </button>
            ))}
        </div>

        {/* Hover quick-action cluster (Telegram-style: React / Reply / More) */}
        {!isPending && (
          <div
            className={`relative flex items-center gap-0.5 transition-opacity shrink-0 pb-[5px] ${
              reactionBarKey === rowKey
                ? "opacity-100"
                : "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100"
            }`}
          >
            {reactionBarKey === rowKey && (
              <div
                className={`absolute bottom-7 ${
                  isOwn ? "left-0" : "right-0"
                } z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-(--bg-elevated) border border-white/[0.12] shadow-lg`}
              >
                {QUICK_REACTIONS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    data-emoji-btn
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleReaction(msg.id, em);
                      setReactionBarKey(null);
                    }}
                    className="w-6 h-6 rounded-full hover:bg-white/[0.12] flex items-center justify-center text-[13px] transition-transform hover:scale-115 cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setReactionBarKey((cur) => (cur === rowKey ? null : rowKey));
              }}
              title={lang === "ru" ? "реакция" : "react"}
              className="w-6 h-6 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Smile className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReplyMessage(msg.id);
              }}
              title={t("playersChatReply")}
              className="w-6 h-6 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Reply className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={openMenuFromEvent}
              title={t("playersChatMore")}
              className="w-6 h-6 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  })}
      {popoverPortal}
    </>
  );
});
