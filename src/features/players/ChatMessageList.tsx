import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLauncherStore, useT } from "@/app/store";
import { formatFileSize } from "@/shared/i18n";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { getFixedPoint } from "@/shared/zoom";
import {
  Check,
  CheckCheck,
  ChevronRight,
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
import type { Account, ModLoader } from "@/shared/types";
import { PlayerAvatar } from "./PlayerAvatar";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { resolveRiftMediaUrl } from "./backendApi";
import { useSocialStore } from "./socialStore";
import { formatClockTime, formatDayDivider } from "./time";
import type { DirectMessage, PlayerProfile } from "./types";

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "👀", "💀"] as const;

const reactionTone = (selected: boolean) =>
  selected
    ? "bg-ink/[0.12] hover:bg-ink/[0.16] text-(color:--text-primary)"
    : "bg-ink/[0.06] hover:bg-ink/10 text-(color:--text-secondary)";
const MAX_STACK_EMOJIS = 3;
const loaderNames: Record<ModLoader, string> = {
  vanilla: "Vanilla",
  fabric: "Fabric",
  forge: "Forge",
  neoforge: "NeoForge",
  quilt: "Quilt",
};
const russianPlural = new Intl.PluralRules("ru");

function formatModCount(count: number, lang: string) {
  if (lang === "ru") {
    const form = russianPlural.select(count);
    return `${count} ${form === "one" ? "мод" : form === "few" ? "мода" : "модов"}`;
  }
  return `${count} ${count === 1 ? "mod" : "mods"}`;
}

export interface MsgContextMenu {
  key: string;
  x: number;
  y: number;
}

interface ChatMessageListProps {
  thread: DirectMessage[];
  peer: PlayerProfile;
  activeAccount: Account | null;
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
  activeAccount,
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
  const myAvatar = useSocialStore((s) => s.myProfile.customAvatarData);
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
  const [openReactionPopover, setOpenReactionPopover] = useState<{
    msgId: string;
    mode: "quick" | "stack";
    isOwn: boolean;
  } | null>(null);
  const reactionButtonRef = useRef<HTMLButtonElement>(null);
  const reactionPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openReactionPopover) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && reactionPopoverRef.current?.contains(target)) return;
      if (target && reactionButtonRef.current?.contains(target)) return;
      setOpenReactionPopover(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenReactionPopover(null);
    };
    const handleScroll = (event: Event) => {
      if (event.target !== reactionPopoverRef.current) setOpenReactionPopover(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [openReactionPopover]);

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
      }
      if (firstUnreadId && !unreadInserted && msg.id === firstUnreadId) {
        out.push({ kind: "unread", key: `unread-${msg.id}` });
        unreadInserted = true;
      }
      const lastEntry = out[out.length - 1];
      const afterDivider = lastEntry?.kind !== "msg";
      const groupedWithPrev =
        !afterDivider &&
        lastEntry.msg.senderId === msg.senderId &&
        Date.parse(msg.createdAt) - Date.parse(lastEntry.msg.createdAt) < 5 * 60 * 1000;
      out.push({
        kind: "msg",
        msg,
        groupedWithPrev,
        afterDivider,
      });
    }
    return out;
  }, [thread, lang, firstUnreadId]);

  const messagesById = useMemo(
    () => new Map(thread.map((m) => [m.id, m])),
    [thread]
  );

  const activePopoverMsg = openReactionPopover
    ? messagesById.get(openReactionPopover.msgId) ?? null
    : null;
  const activePopoverReactions = useMemo(() => {
    const raw = activePopoverMsg?.reactions ?? [];
    return raw.length > 1
      ? [...raw].sort((a, b) => b.userIds.length - a.userIds.length)
      : raw;
  }, [activePopoverMsg]);

  useEffect(() => {
    if (openReactionPopover && (!activePopoverMsg ||
      (openReactionPopover.mode === "stack" && activePopoverReactions.length < 2))) {
      setOpenReactionPopover(null);
    }
  }, [openReactionPopover, activePopoverMsg, activePopoverReactions.length]);

  const popoverPortal = (() => {
    if (!openReactionPopover || !activePopoverMsg) return null;
    return createPortal(
      <FixedMenu
        key={openReactionPopover.msgId + openReactionPopover.mode}
        ref={reactionPopoverRef}
        anchorRef={reactionButtonRef}
        align={openReactionPopover.isOwn ? "left" : "right"}
        preferAbove
        role="dialog"
        aria-label={lang === "ru" ? "реакции" : "reactions"}
      >
        <div className="flex flex-wrap items-center gap-1 max-w-[310px]">
          {openReactionPopover.mode === "quick" ? QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              data-emoji-btn
              onClick={() => {
                onToggleReaction(openReactionPopover.msgId, emoji);
                setOpenReactionPopover(null);
              }}
              className="size-7 rounded-lg hover:bg-ink/10 grid place-items-center text-[14px] hover:scale-110 transition-transform cursor-pointer"
            >
              {emoji}
            </button>
          )) : activePopoverReactions.map((r) => {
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
                  onToggleReaction(openReactionPopover.msgId, r.emoji);
                }}
                className={`h-6 px-2 rounded-full text-[11.5px] inline-flex items-center gap-1 transition-colors cursor-pointer ${reactionTone(reactedByMe)}`}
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
        </div>
      </FixedMenu>,
      document.body
    );
  })();

  return (
    <>
      {renderedItems.map((entry, index) => {
        if (entry.kind === "day") {
          return (
            <div
              key={entry.key}
              className="my-5 first:mt-1 text-center text-[11.5px] leading-4 text-(color:--text-muted)"
            >
              {entry.label}
            </div>
          );
        }

        if (entry.kind === "unread") {
          return (
            <div
              key={entry.key}
              className="my-3 text-center"
            >
              <span className="text-[10.5px] font-medium text-accent-text leading-tight">
                {lang === "ru" ? "новые сообщения" : "new messages"}
              </span>
            </div>
          );
        }

        const { msg, groupedWithPrev, afterDivider } = entry;
        const next = renderedItems[index + 1];
        const endsGroup = next?.kind !== "msg" || !next.groupedWithPrev;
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

        const spacingClass = afterDivider ? "mt-0" : groupedWithPrev ? "mt-1" : "mt-5";
        const username = isOwn ? activeAccount?.username ?? "player" : peer.username;
        const quickOpen = openReactionPopover?.msgId === msg.id && openReactionPopover.mode === "quick";
        const stackOpen = openReactionPopover?.msgId === msg.id && openReactionPopover.mode === "stack";
        const toggleReactions = (button: HTMLButtonElement, mode: "quick" | "stack") => {
          reactionButtonRef.current = button;
          setOpenReactionPopover((cur) =>
            cur?.msgId === msg.id && cur.mode === mode ? null : { msgId: msg.id, isOwn, mode }
          );
        };

        const openMenuFromEvent = (e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setOpenReactionPopover(null);
          const { x, y } = getFixedPoint(e);
          onContextMenu({ key: rowKey, x, y });
        };

        return (
          <div
            key={rowKey}
            data-message-id={msg.id}
            className={`group/msg flex w-full items-start gap-2 ${isOwn ? "flex-row-reverse" : ""} ${spacingClass} ${
              initialKeys.has(rowKey) ? "" : "motion-safe:animate-[viewFade_140ms_ease-out]"
            }`}
          >
            <div className={`flex h-0 w-[38px] shrink-0 items-start ${isOwn ? "justify-end" : ""}`}>
              {!groupedWithPrev && (
                <button
                  type="button"
                  className="flex rounded-[9px] cursor-pointer hover:opacity-85 transition-opacity"
                  onClick={() => openPlayerProfile(msg.senderId)}
                  title={username}
                  aria-label={`${t("playersOpenProfile")} · ${username}`}
                >
                  <PlayerAvatar
                    username={username}
                    account={isOwn ? activeAccount : null}
                    skinHeadData={isOwn ? null : peer.skinHeadData}
                    customAvatarData={isOwn ? myAvatar : peer.customAvatarData}
                    size="sm"
                    className="size-[34px]! border-0"
                  />
                </button>
              )}
            </div>

            <div
              onContextMenu={openMenuFromEvent}
              onDoubleClick={(e) => {
                const target = e.target as HTMLElement | null;
                if (target?.closest("button, a, video, input, textarea")) return;
                if (window.getSelection()?.toString()) return;
                if (!isPending) onReplyMessage(msg.id);
              }}
              className={`relative flex flex-col gap-1 min-w-0 max-w-[min(490px,calc(100%-80px))] @[460px]/thread:max-w-[min(490px,calc(100%-134px))] text-(color:--text-primary) rounded-lg transition-colors duration-300 ${
                isOwn ? "items-end" : "items-start"
              } ${highlightedMsgId === msg.id ? "bg-accent/10" : ""}`}
            >
              {/* Forwarded header */}
              {msg.forwardedFromUsername && (
                <div className="max-w-full flex items-center gap-1.5 text-[11px] font-medium text-(color:--text-muted) leading-tight">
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
                  className="w-fit max-w-full min-w-0 text-left px-2.5 py-1.5 rounded-xl bg-ink/[0.045] hover:bg-ink/[0.08] transition-colors cursor-pointer"
                >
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
                <div className="rounded-[14px] bg-(--bg-elevated) px-3 py-2 flex items-center justify-between gap-3 w-[274px] max-w-full">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-accent/15 text-accent-text flex items-center justify-center shrink-0">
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
                    className="h-7 px-2.5 rounded-md bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{t("copy")}</span>
                  </button>
                </div>
              ) : (
                msg.text && (
                  <p
                    title={endsGroup ? undefined : formatClockTime(msg.createdAt, lang)}
                    className="max-w-full text-[15px] leading-[22px] whitespace-pre-wrap [overflow-wrap:anywhere] select-text"
                  >
                    {renderFormattedText(msg.text, searchQuery)}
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
                  className="block max-w-full rounded-xl overflow-hidden cursor-pointer"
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
                <div className="rounded-xl overflow-hidden bg-black w-[340px] max-w-full">
                  <video
                    src={resolveRiftMediaUrl(msg.videoUrl)}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[240px] block bg-black"
                  />
                  {msg.videoMeta &&
                    (msg.videoMeta.fileName || msg.videoMeta.sizeBytes > 0) && (
                      <div className="px-2.5 py-1 bg-(--bg-panel)/90 border-t border-(--border-subtle) flex items-center justify-between gap-2 text-[10.5px] text-(color:--text-muted)">
                        <span className="inline-flex items-center gap-1 min-w-0 truncate">
                          <Video className="w-3 h-3 text-accent-text shrink-0" />
                          <span className="truncate">
                            {msg.videoMeta.fileName || t("playersChatVideoLabel")}
                          </span>
                        </span>
                        {msg.videoMeta.sizeBytes > 0 && (
                          <span className="font-mono shrink-0 text-(color:--text-muted)">
                            {formatFileSize(msg.videoMeta.sizeBytes)}
                          </span>
                        )}
                      </div>
                    )}
                </div>
              )}

              {sharedPack ? (
                <div className="w-[274px] max-w-full mt-1 rounded-[15px] bg-(--bg-elevated) overflow-hidden">
                  <button
                    type="button"
                    onClick={() => openPackDetail(sharedPack.id)}
                    aria-label={`${t("open")} · ${sharedPack.name}`}
                    title={sharedPack.name}
                    className="w-full flex items-center gap-2.5 py-2.5 px-3 text-left hover:bg-ink/[0.05] transition-colors cursor-pointer"
                  >
                    <InstanceAvatar instance={sharedPack} size="sm" />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-baseline gap-2">
                        <span className="text-[13.5px] font-semibold truncate">{sharedPack.name}</span>
                        <span className="text-[11px] text-(color:--text-muted) shrink-0">v{sharedPack.revision}</span>
                      </span>
                      <span className="block text-[11.5px] mt-0.5 text-(color:--text-muted) [overflow-wrap:anywhere]">
                        {sharedPack.mcVersion} · {loaderNames[sharedPack.loader]} ·{" "}
                        {formatModCount(sharedPack.modCount, lang)}
                      </span>
                    </span>
                    <ChevronRight className="size-4 text-(color:--text-muted)" />
                  </button>
                  {packNeedsSync ? (
                    <button
                      type="button"
                      onClick={() => {
                        syncInstalledPack(sharedPack.id);
                        pushToast(`${t("playersPackSyncedToast")} v${sharedPack.revision}`);
                      }}
                      className="w-full pb-2.5 px-3 flex items-center justify-center gap-1.5 text-[11.5px] text-accent-text hover:underline cursor-pointer"
                    >
                      <RefreshCw className="size-3" />
                      {t("playersPackSyncNow")} v{sharedPack.revision}
                    </button>
                  ) : sharedPack.syncedLocalInstanceId ? (
                    <span className="pb-2.5 px-3 flex items-center gap-1 text-tone-success text-[11.5px]">
                      <Check className="size-3" />
                      {t("playersPackSynced")}
                    </span>
                  ) : null}
                </div>
              ) : msg.sharedPackId ? (
                <div className="rounded-xl bg-(--bg-elevated) px-3 py-2 flex items-center gap-2 text-[12px] text-(color:--text-muted)">
                  <Layers className="size-3.5" />
                  <span>{t("playersPacksSection")}</span>
                </div>
              ) : null}

              {/* Forwarded wall post */}
              {sharedPost && (
                <button
                  type="button"
                  onClick={() => openPlayerProfile(sharedPost.authorId)}
                  className="w-[274px] max-w-full rounded-xl bg-(--bg-elevated) hover:bg-(--bg-selected) p-2.5 text-left space-y-1 transition-colors cursor-pointer"
                >
                  <div className="text-[10.5px] font-medium text-accent-text">
                    {t("playersWallSharedPost")} · {sharedPostAuthor}
                  </div>
                  <p className="text-[12px] text-(color:--text-secondary) line-clamp-2 leading-snug">
                    {sharedPost.text}
                  </p>
                </button>
              )}

              {(endsGroup || reactions.length > 0 || msg.edited || isPending) && (
                <div className="flex flex-wrap items-center gap-2 max-w-full min-h-4 text-[11px] text-(color:--text-muted) tabular-nums">
                  {reactions.length > 0 && (
                    <button
                      type="button"
                      data-emoji-btn
                      disabled={isPending}
                      aria-expanded={reactions.length > 1 ? stackOpen : undefined}
                      aria-pressed={reactions.length === 1 ? reactedByMeAny : undefined}
                      title={reactions.length === 1 ? reactions[0].emoji : lang === "ru" ? "все реакции" : "all reactions"}
                      onClick={(e) => {
                        if (reactions.length === 1) onToggleReaction(msg.id, reactions[0].emoji);
                        else toggleReactions(e.currentTarget, "stack");
                      }}
                      className={`h-[22px] px-1.5 rounded-full inline-flex items-center gap-1 leading-none transition-colors cursor-pointer ${reactionTone(reactedByMeAny)}`}
                    >
                      {stackPreview.map((r) => (
                        <span key={r.emoji} data-emoji className="text-[13px]">{r.emoji}</span>
                      ))}
                      {totalReactionsCount > 1 && <span>{totalReactionsCount}</span>}
                    </button>
                  )}
                  {msg.edited && <span>{t("playersChatEdited")}</span>}
                  {(endsGroup || isPending) && (
                    <span className="inline-flex items-center gap-1 select-none">
                      {endsGroup && <time dateTime={msg.createdAt}>{formatClockTime(msg.createdAt, lang)}</time>}
                      {isOwn && (isPending ? (
                        <Clock className="size-3" />
                      ) : msg.read ? (
                        <CheckCheck className="size-3.5 text-accent-text" />
                      ) : (
                        <Check className="size-3" />
                      ))}
                    </span>
                  )}
                </div>
              )}
            </div>

            {!isPending && (
              <div
                className={`flex items-center gap-0.5 transition-opacity shrink-0 ${
                  quickOpen ? "opacity-100" : "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100"
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => toggleReactions(e.currentTarget, "quick")}
                  aria-expanded={quickOpen}
                  title={lang === "ru" ? "реакция" : "react"}
                  className="hidden @[460px]/thread:flex size-6 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] items-center justify-center transition-colors cursor-pointer"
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
                  className="hidden @[460px]/thread:flex size-6 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] items-center justify-center transition-colors cursor-pointer"
                >
                  <Reply className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={openMenuFromEvent}
                  title={t("playersChatMore")}
                  className="w-6 h-6 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center transition-colors cursor-pointer"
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
