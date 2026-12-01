import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  CheckCheck,
  Copy,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Loader2,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Reply,
  Send,
  Trash2,
  User,
  UserPlus,
  Video,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import { getFixedMenuCoords } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { ImageLightbox, type LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_SECONDARY_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  POPOVER_SURFACE,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import {
  MAX_MEDIA_UPLOAD_BYTES,
  resolveRiftMediaUrl,
  riftBackendApi,
} from "@/features/players/backendApi";
import { processUploadedImage } from "@/features/players/demoArt";
import { useSocialStore } from "@/features/players/socialStore";
import {
  formatClockTime,
  formatDayDivider,
  formatShortRelativeTime,
} from "@/features/players/time";
import type {
  DirectMessage,
  MediaVideo,
  SharedModpack,
} from "@/features/players/types";

function formatSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

interface PlayerChatPanelProps {
  peerId: string;
  activeAccount: Account | null;
  localInstances: Instance[];
  attachmentsOpen: boolean;
  onAttachmentsOpenChange: (open: boolean) => void;
}

interface MsgContextMenu {
  msg: DirectMessage;
  x: number;
  y: number;
}

export function PlayerChatPanel({
  peerId,
  localInstances,
  attachmentsOpen,
  onAttachmentsOpenChange,
}: PlayerChatPanelProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const authToken = useSocialStore((s) => s.authToken);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);
  const messages = useSocialStore((s) => s.messages);
  const pinnedMessageByPeer = useSocialStore((s) => s.pinnedMessageByPeer);
  const typingPeerIds = useSocialStore((s) => s.typingPeerIds);

  const markConversationRead = useSocialStore((s) => s.markConversationRead);
  const sendTyping = useSocialStore((s) => s.sendTyping);
  const sendMessage = useSocialStore((s) => s.sendMessage);
  const editMessage = useSocialStore((s) => s.editMessage);
  const deleteMessage = useSocialStore((s) => s.deleteMessage);
  const togglePinMessage = useSocialStore((s) => s.togglePinMessage);
  const openPackDetail = useSocialStore((s) => s.openPackDetail);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const syncInstalledPack = useSocialStore((s) => s.syncInstalledPack);
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest);
  const publishLocalInstanceAsync = useSocialStore(
    (s) => s.publishLocalInstanceAsync
  );

  const peer = players.find((p) => p.id === peerId) ?? null;
  const isTyping = Boolean(typingPeerIds[peerId]);

  const thread = useMemo(
    () =>
      messages
        .filter((m) => m.peerId === peerId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [messages, peerId]
  );

  const [draft, setDraft] = useState("");
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [stagedPack, setStagedPack] = useState<SharedModpack | null>(null);
  const [stagingPackId, setStagingPackId] = useState<string | null>(null);
  const [stagedImageData, setStagedImageData] = useState<string | null>(null);
  const [stagedVideo, setStagedVideo] = useState<MediaVideo | null>(null);
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(
    null
  );
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [packPickerOpen, setPackPickerOpen] = useState(false);
  const [attachmentsTab, setAttachmentsTab] = useState<"packs" | "media">("packs");
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<MsgContextMenu | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const messageElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const pendingJumpRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const typingStopTimerRef = useRef<number | null>(null);

  const scrollToBottomNow = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    vp.scrollTop = vp.scrollHeight;
    lastScrollTopRef.current = vp.scrollTop;
    setShowScrollBottom(false);
    window.requestAnimationFrame(() => {
      const cur = viewportRef.current;
      if (!cur || !stickToBottomRef.current) return;
      cur.scrollTop = cur.scrollHeight;
      lastScrollTopRef.current = cur.scrollTop;
      setShowScrollBottom(false);
    });
  }, []);

  useEffect(() => {
    markConversationRead(peerId);
    setReplyToId(null);
    setEditingId(null);
    setStagedPack(null);
    setStagingPackId(null);
    setStagedImageData(null);
    setStagedVideo(null);
    setVideoUploadProgress(null);
    setAttachMenuOpen(false);
    setPackPickerOpen(false);
    onAttachmentsOpenChange(false);
    setHighlightedMsgId(null);
    setContextMenu(null);
    stickToBottomRef.current = true;
    return () => {
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (lastTypingSentAtRef.current > 0) {
        lastTypingSentAtRef.current = 0;
        sendTyping(peerId, false);
      }
    };
  }, [peerId, markConversationRead, onAttachmentsOpenChange, sendTyping]);

  // Mark incoming messages read while chat is open
  useEffect(() => {
    const hasUnread = thread.some((m) => m.senderId !== "me" && !m.read);
    if (hasUnread) {
      markConversationRead(peerId);
    }
  }, [thread, peerId, markConversationRead]);

  // Keep viewport pinned to bottom whenever new messages/typing arrive or layout grows
  const lastMsg = thread[thread.length - 1];
  useLayoutEffect(() => {
    if (attachmentsOpen) return;
    if (stickToBottomRef.current) {
      scrollToBottomNow();
    }
  }, [
    thread.length,
    lastMsg?.id,
    lastMsg?.text,
    isTyping,
    peerId,
    attachmentsOpen,
    scrollToBottomNow,
  ]);

  useEffect(() => {
    if (attachmentsOpen) return;
    const vp = viewportRef.current;
    if (!vp) return;

    if (pendingJumpRef.current) {
      pendingJumpRef.current = false;
      stickToBottomRef.current = false;
    } else {
      stickToBottomRef.current = true;
      scrollToBottomNow();
    }

    const onScroll = () => {
      const dist = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
      if (dist <= 32) {
        stickToBottomRef.current = true;
        setShowScrollBottom(false);
      } else if (vp.scrollTop < lastScrollTopRef.current - 2) {
        stickToBottomRef.current = false;
        setShowScrollBottom(dist > 120);
      } else if (!stickToBottomRef.current) {
        setShowScrollBottom(dist > 120);
      }
      lastScrollTopRef.current = vp.scrollTop;
    };

    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current) {
        vp.scrollTop = vp.scrollHeight;
        lastScrollTopRef.current = vp.scrollTop;
        setShowScrollBottom(false);
      }
    });
    ro.observe(vp);
    if (vp.firstElementChild) {
      ro.observe(vp.firstElementChild);
    }

    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      vp.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [peerId, attachmentsOpen, scrollToBottomNow]);

  useEffect(() => {
    if (!attachMenuOpen && !packPickerOpen && !contextMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (attachRef.current && !attachRef.current.contains(target)) {
        setAttachMenuOpen(false);
        setPackPickerOpen(false);
      }
      if (menuRef.current && !menuRef.current.contains(target)) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAttachMenuOpen(false);
        setPackPickerOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachMenuOpen, packPickerOpen, contextMenu]);

  // Allow Ctrl+V / Cmd+V screenshot paste anywhere while viewing an active chat
  useEffect(() => {
    if (!peer || peer.relation !== "friend" || attachmentsOpen) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target === inputRef.current) return;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processUploadedImage(file, {
              width: 1200,
              height: 800,
              fit: "contain",
            })
              .then((data) => {
                setStagedImageData(data);
                inputRef.current?.focus();
              })
              .catch((err) => pushToast(err, "error"));
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [peer, attachmentsOpen, pushToast]);

  const shareablePacks = useMemo(
    () =>
      packs.filter(
        (p) => p.ownerId === "me" || p.visibility === "public" || p.ownerId === peerId
      ),
    [packs, peerId]
  );

  const chatPackAttachments = useMemo(() => {
    const out: Array<{ msg: DirectMessage; pack: SharedModpack }> = [];
    for (let i = thread.length - 1; i >= 0; i--) {
      const msg = thread[i];
      if (!msg.sharedPackId) continue;
      const pack = packs.find((p) => p.id === msg.sharedPackId);
      if (pack) out.push({ msg, pack });
    }
    return out;
  }, [thread, packs]);

  const chatMediaAttachments = useMemo(
    () =>
      thread
        .filter((m) => Boolean(m.imageData || m.videoUrl))
        .slice()
        .reverse()
        .map((msg) => ({
          msg,
          kind: msg.videoUrl ? ("video" as const) : ("image" as const),
          url: msg.videoUrl ? resolveRiftMediaUrl(msg.videoUrl) : msg.imageData!,
        })),
    [thread]
  );

  const pinnedMsgId = pinnedMessageByPeer[peerId] ?? null;
  const pinnedMsg = pinnedMsgId
    ? thread.find((m) => m.id === pinnedMsgId) ?? null
    : null;
  const pinnedPack = pinnedMsg?.sharedPackId
    ? packs.find((p) => p.id === pinnedMsg.sharedPackId) ?? null
    : null;

  const jumpToMessage = (messageId: string) => {
    stickToBottomRef.current = false;
    pendingJumpRef.current = true;
    onAttachmentsOpenChange(false);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = messageElsRef.current[messageId];
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          setHighlightedMsgId(messageId);
          window.setTimeout(() => {
            setHighlightedMsgId((cur) => (cur === messageId ? null : cur));
          }, 1400);
        }
      });
    });
  };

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
          key: `day-${dayKey}`,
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

  if (!peer) return null;

  const isFriend = peer.relation === "friend";

  const handleDraftChange = (next: string) => {
    setDraft(next);
    if (editingId) return;
    if (!next.trim()) {
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (lastTypingSentAtRef.current > 0) {
        lastTypingSentAtRef.current = 0;
        sendTyping(peerId, false);
      }
      return;
    }
    const now = Date.now();
    if (now - lastTypingSentAtRef.current > 2000) {
      lastTypingSentAtRef.current = now;
      sendTyping(peerId, true);
    }
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      lastTypingSentAtRef.current = 0;
      sendTyping(peerId, false);
    }, 3000);
  };

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (editingId) {
      if (!trimmed) return;
      editMessage(editingId, trimmed);
      setEditingId(null);
      setDraft("");
      return;
    }
    if (videoUploadProgress !== null || stagingPackId !== null) return;
    if (!trimmed && !stagedPack && !stagedImageData && !stagedVideo) return;
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (lastTypingSentAtRef.current > 0) {
      lastTypingSentAtRef.current = 0;
      sendTyping(peerId, false);
    }

    // Resolve latest saved pack ID in case an optimistic temp ID was replaced by the server UUID
    let resolvedPackId: string | null = stagedPack?.id ?? null;
    if (
      resolvedPackId &&
      resolvedPackId.startsWith("pack_tmp_") &&
      stagedPack?.localInstanceId
    ) {
      const saved = packs.find(
        (p) =>
          p.ownerId === "me" &&
          p.localInstanceId === stagedPack.localInstanceId &&
          !p.id.startsWith("pack_tmp_")
      );
      if (saved) resolvedPackId = saved.id;
    }

    stickToBottomRef.current = true;
    sendMessage({
      peerId,
      text: trimmed,
      sharedPackId: resolvedPackId,
      imageData: stagedImageData ?? null,
      videoUrl: stagedVideo?.url ?? null,
      videoMeta: stagedVideo ?? null,
      replyToId,
      lang,
    });
    setDraft("");
    setStagedPack(null);
    setStagingPackId(null);
    setStagedImageData(null);
    setStagedVideo(null);
    setVideoUploadProgress(null);
    setReplyToId(null);
    onAttachmentsOpenChange(false);
    scrollToBottomNow();
  };

  const stageImageFile = async (file: File) => {
    try {
      const data = await processUploadedImage(file, {
        width: 1200,
        height: 800,
        fit: "contain",
      });
      setStagedImageData(data);
      setAttachMenuOpen(false);
      inputRef.current?.focus();
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const stageVideoFile = async (file: File) => {
    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      pushToast(
        lang === "ru"
          ? "Видео превышает лимит 100 МБ"
          : "Video exceeds 100 MB limit",
        "error"
      );
      return;
    }
    if (!authToken) {
      pushToast(
        lang === "ru"
          ? "Подключитесь к Rift для отправки видео"
          : "Connect to Rift to send video",
        "error"
      );
      return;
    }
    setAttachMenuOpen(false);
    setVideoUploadProgress(1);
    try {
      const uploaded = await riftBackendApi.uploadMediaFile(
        authToken,
        file,
        (pct) => setVideoUploadProgress(pct)
      );
      setStagedVideo({
        url: uploaded.mediaUrl,
        fileName: file.name,
        mimeType: uploaded.contentType,
        sizeBytes: uploaded.sizeBytes,
      });
      inputRef.current?.focus();
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setVideoUploadProgress(null);
    }
  };

  const handleAttachImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await stageImageFile(file);
  };

  const handleAttachVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await stageVideoFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void stageImageFile(file);
          return;
        }
      }
      if (item.type.startsWith("video/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void stageVideoFile(file);
          return;
        }
      }
    }
  };

  const handleStagePack = (pack: SharedModpack) => {
    setStagedPack(pack);
    setPackPickerOpen(false);
    setAttachMenuOpen(false);
    inputRef.current?.focus();
  };

  const handleSelectLocalInstance = async (inst: Instance) => {
    const existing = packs.find(
      (p) =>
        p.ownerId === "me" &&
        p.localInstanceId === inst.id &&
        !p.id.startsWith("pack_tmp_")
    );
    if (existing) {
      handleStagePack(existing);
      return;
    }
    setStagingPackId(inst.id);
    try {
      let modNames: Array<{ name: string; version: string; slug?: string }> = [];
      try {
        const mods = await riftApi.listInstanceMods(inst.id);
        modNames = mods.map((m) => ({
          name: m.displayName,
          version: m.version ?? "1.0",
          slug: m.projectId ?? undefined,
        }));
      } catch {
        modNames = [];
      }
      // Wait for real DB pack UUID before staging so sharedPackId is never a stale temp ID
      const pack = await publishLocalInstanceAsync(
        inst,
        modNames.length,
        modNames,
        "private"
      );
      handleStagePack(pack);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setStagingPackId(null);
    }
  };

  const replyTarget = replyToId
    ? thread.find((m) => m.id === replyToId) ?? null
    : null;
  const canSubmit =
    videoUploadProgress === null &&
    stagingPackId === null &&
    Boolean(draft.trim() || stagedPack || stagedImageData || stagedVideo);

  return (
    <div className="h-full flex flex-col min-h-0 relative">
      {/* Telegram-style Pinned Strip (only shown when a message is pinned) */}
      {pinnedMsg && !attachmentsOpen && (
        <div className="pb-2 mb-1 border-b border-white/[0.055] flex items-center gap-2 shrink-0">
          <div className="min-w-0 flex-1 flex items-center gap-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.06] px-2.5 py-1.5 transition-colors">
            <button
              type="button"
              onClick={() => jumpToMessage(pinnedMsg.id)}
              className="min-w-0 flex-1 flex items-center gap-2 text-left cursor-pointer"
            >
              <Pin className="w-3.5 h-3.5 text-accent-text shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-medium text-accent-text leading-tight">
                  {t("playersChatPinnedLabel")}
                </div>
                <div className="text-[12px] text-(color:--text-primary) truncate leading-tight mt-0.5">
                  {pinnedPack
                    ? `${pinnedPack.name} · v${pinnedPack.revision}`
                    : pinnedMsg.text || t("playersWallAttachImage")}
                </div>
              </div>
            </button>
            {pinnedPack && (
              <button
                type="button"
                onClick={() => openPackDetail(pinnedPack.id)}
                className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[11px] font-medium text-(color:--text-primary) shrink-0 cursor-pointer transition-colors"
              >
                {t("open")}
              </button>
            )}
            <button
              type="button"
              onClick={() => togglePinMessage(peerId, pinnedMsg.id)}
              title={t("playersChatUnpin")}
              aria-label={t("playersChatUnpin")}
              className="w-6 h-6 rounded-md text-white/35 hover:text-white hover:bg-white/[0.08] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Main Chat Area OR Telegram-style Shared Attachments Drawer */}
      {attachmentsOpen ? (
        <div className="flex-1 min-h-0 flex flex-col view-enter">
          <div className="py-2 flex items-center justify-center gap-2 shrink-0">
            <div className={SEGMENT_TRACK}>
              <button
                type="button"
                onClick={() => setAttachmentsTab("packs")}
                className={segmentTabClass(attachmentsTab === "packs")}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{t("playersChatAttachmentsPacks")}</span>
                <span className="text-[10.5px] font-mono tabular-nums opacity-65">
                  {chatPackAttachments.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setAttachmentsTab("media")}
                className={segmentTabClass(attachmentsTab === "media")}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{t("playersChatAttachmentsMedia")}</span>
                <span className="text-[10.5px] font-mono tabular-nums opacity-65">
                  {chatMediaAttachments.length}
                </span>
              </button>
            </div>
          </div>

          <ScrollArea
            className="flex-1 min-h-0"
            viewportClassName="pr-1.5"
            contentClassName="gap-2 py-1"
            fadeEdges
          >
            {attachmentsTab === "packs" ? (
              chatPackAttachments.length === 0 ? (
                <div className="py-12 text-center text-[12.5px] text-(color:--text-muted)">
                  {t("playersChatAttachmentsEmptyPacks")}
                </div>
              ) : (
                chatPackAttachments.map(({ msg, pack }) => {
                  const isPinned = pinnedMsgId === msg.id;
                  const packNeedsSync = Boolean(
                    pack.syncedLocalInstanceId &&
                      pack.syncEnabled &&
                      pack.syncedRevision &&
                      pack.syncedRevision !== pack.revision
                  );
                  const senderLabel =
                    msg.senderId === "me"
                      ? lang === "ru"
                        ? "вы"
                        : "you"
                      : peer.username;

                  return (
                    <div
                      key={msg.id}
                      className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <InstanceAvatar
                          instance={{
                            name: pack.name,
                            loader: pack.loader,
                            iconAccent: pack.iconAccent,
                            iconData: pack.iconData,
                          }}
                          size="md"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-semibold text-(color:--text-primary) truncate">
                              {pack.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[10.5px] font-mono text-white/65 shrink-0">
                              v{pack.revision}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-(color:--text-muted) truncate mt-0.5">
                            {pack.mcVersion} · {pack.loader} · {pack.modCount}{" "}
                            {t("mods")}
                          </div>
                          <div className="text-[11px] text-white/40 mt-0.5">
                            {senderLabel} ·{" "}
                            {formatShortRelativeTime(msg.createdAt, lang)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {packNeedsSync && (
                          <button
                            type="button"
                            onClick={() => {
                              syncInstalledPack(pack.id);
                              pushToast(
                                `${t("playersPackSyncedToast")} v${pack.revision}`
                              );
                            }}
                            className="h-7.5 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>
                              {t("playersPackSyncNow")} v{pack.revision}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openPackDetail(pack.id)}
                          className="h-7.5 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11.5px] font-medium text-(color:--text-primary) transition-colors cursor-pointer"
                        >
                          {t("open")}
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpToMessage(msg.id)}
                          title={t("playersChatJumpToMessage")}
                          className="w-7.5 h-7.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => togglePinMessage(peerId, msg.id)}
                          title={
                            isPinned ? t("playersChatUnpin") : t("playersChatPin")
                          }
                          className={`w-7.5 h-7.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                            isPinned
                              ? "bg-accent/18 text-accent-text"
                              : "bg-white/[0.04] hover:bg-white/[0.1] text-white/55 hover:text-white"
                          }`}
                        >
                          {isPinned ? (
                            <PinOff className="w-3.5 h-3.5" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )
            ) : chatMediaAttachments.length === 0 ? (
              <div className="py-12 text-center text-[12.5px] text-(color:--text-muted)">
                {t("playersChatAttachmentsEmptyMedia")}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {chatMediaAttachments.map((item) =>
                  item.kind === "video" ? (
                    <div
                      key={item.msg.id}
                      className="relative aspect-square rounded-xl overflow-hidden border border-white/[0.08] bg-black"
                    >
                      <video
                        src={item.url}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <button
                      key={item.msg.id}
                      type="button"
                      onClick={() => {
                        const imgs = chatMediaAttachments
                          .filter((m) => m.kind === "image")
                          .map((m) => ({ url: m.url }));
                        const idx = imgs.findIndex((m) => m.url === item.url);
                        setLightbox({
                          images: imgs,
                          index: Math.max(0, idx),
                        });
                      }}
                      className="group relative aspect-square rounded-xl overflow-hidden border border-white/[0.08] bg-(--bg-recessed) cursor-pointer"
                    >
                      <img
                        src={item.url}
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    </button>
                  )
                )}
              </div>
            )}
          </ScrollArea>
        </div>
      ) : (
        /* Messages timeline */
        <div className="flex-1 min-h-0 relative">
        <ScrollArea
          className="h-full"
          viewportRef={viewportRef}
          viewportClassName="pr-1.5"
          contentClassName="gap-1.5 py-2"
          fadeEdges
        >
          {thread.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
              <div className="max-w-[320px] w-full rounded-2xl bg-white/[0.025] border border-(--border-subtle) px-5 py-6 flex flex-col items-center">
                <PlayerAvatar
                  username={peer.username}
                  skinHeadData={peer.skinHeadData}
                  customAvatarData={peer.customAvatarData}
                  size="lg"
                  presence={peer.presence}
                  showPresenceDot
                  ringClass="ring-(color:--bg-panel)"
                />
                <div className="mt-3 text-[14.5px] font-semibold text-(color:--text-primary)">
                  {peer.username}
                </div>
                {peer.bio && (
                  <p className="mt-1 text-[12px] text-(color:--text-secondary) line-clamp-2 leading-relaxed">
                    {peer.bio}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => openPlayerProfile(peer.id)}
                  className={`mt-4 ${BTN_SECONDARY_SM}`}
                >
                  <User className="w-3.5 h-3.5 text-(color:--text-muted)" />
                  <span>{t("playersOpenProfile")}</span>
                </button>
              </div>
            </div>
          ) : (
            renderedItems.map((entry) => {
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
                ? thread.find((m) => m.id === msg.replyToId) ?? null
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
                  key={msg.id}
                  ref={(el) => {
                    messageElsRef.current[msg.id] = el;
                  }}
                  className={`flex flex-col ${
                    isOwn ? "items-end" : "items-start"
                  } ${grouped ? "mt-0.5" : "mt-2"}`}
                >
                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const { x, y } = getFixedMenuCoords(e, 172, 196);
                      setContextMenu({ msg, x, y });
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
                          setLightbox({
                            images: [{ url: msg.imageData! }],
                            index: 0,
                          })
                        }
                        className="block rounded-xl overflow-hidden border border-white/[0.1] cursor-pointer"
                      >
                        <img
                          src={msg.imageData}
                          alt=""
                          onLoad={() => {
                            if (stickToBottomRef.current) {
                              scrollToBottomNow();
                            }
                          }}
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
                          onLoadedMetadata={() => {
                            if (stickToBottomRef.current) {
                              scrollToBottomNow();
                            }
                          }}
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
                                {formatSizeMb(msg.videoMeta.sizeBytes)}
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
                        (msg.read ? (
                          <CheckCheck className="w-3 h-3 text-accent-text" />
                        ) : (
                          <Check className="w-3 h-3 text-white/40" />
                        ))}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {/* Typing indicator */}
          {isTyping && (
            <div className="flex items-start mt-1.5">
              <div className="rounded-2xl rounded-bl-[6px] bg-(--bg-recessed) border border-white/[0.075] px-3 py-2 flex items-center gap-1.5 text-[11.5px] text-(color:--text-muted)">
                <span>{peer.username}</span>
                <span>{t("playersTyping")}</span>
              </div>
            </div>
          )}
        </ScrollArea>

        {/* Scroll-to-bottom floating pill reusing Rift's console blur aesthetic */}
        {showScrollBottom && (
          <div className="pointer-events-none absolute bottom-0 inset-x-0 h-14 flex items-end justify-center pb-2 console-bottom-blur">
            <button
              type="button"
              onClick={() => {
                stickToBottomRef.current = true;
                setShowScrollBottom(false);
                if (viewportRef.current) {
                  viewportRef.current.scrollTo({
                    top: viewportRef.current.scrollHeight,
                    behavior: "smooth",
                  });
                }
              }}
              className="pointer-events-auto bottom-pill-enter console-bottom-pill h-7.5 px-3 rounded-full text-[11.5px] font-medium text-white/85 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5 text-accent-text" />
              <span>{t("playersChatScrollBottom")}</span>
            </button>
          </div>
        )}
      </div>
      )}

      {/* Composer / Not-friend gate */}
      {!isFriend ? (
        <div className="mt-2 pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[12px] text-(color:--text-muted)">
            {t("playersChatNotFriendHint")}
          </p>
          {peer.relation === "none" && (
            <button
              type="button"
              onClick={() => {
                sendFriendRequest(peer.id);
                pushToast(`${t("playersRequestSentToast")} ${peer.username}`);
              }}
              className="h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t("playersAddFriend")}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="mt-2 pt-2.5 border-t border-white/[0.06] shrink-0 space-y-2">
          {/* Reply or edit banner */}
          {(replyTarget || editingId) && (
            <div className="px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-between gap-2 text-[11.5px]">
              <div className="min-w-0 flex items-center gap-2">
                {editingId ? (
                  <Pencil className="w-3 h-3 text-accent-text shrink-0" />
                ) : (
                  <Reply className="w-3 h-3 text-accent-text shrink-0" />
                )}
                <span className="text-white/50 shrink-0">
                  {editingId
                    ? t("playersChatEdit")
                    : `${t("playersChatReplyingTo")} ${
                        replyTarget!.senderId === "me"
                          ? lang === "ru"
                            ? "себе"
                            : "yourself"
                          : peer.username
                      }:`}
                </span>
                {replyTarget && (
                  <span className="text-(color:--text-secondary) truncate">
                    {replyTarget.text || t("playersPacksSection")}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setReplyToId(null);
                  setEditingId(null);
                  setDraft("");
                }}
                className="text-white/40 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Video upload progress bar */}
          {videoUploadProgress !== null && !editingId && (
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="inline-flex items-center gap-1.5 text-(color:--text-secondary)">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-text" />
                  <span>{t("playersWallUploading")}…</span>
                </span>
                <span className="font-mono tabular-nums text-accent-text">
                  {videoUploadProgress}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-150"
                  style={{ width: `${videoUploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Telegram-style staged attachment preview (before sending) */}
          {(stagedPack || stagedImageData || stagedVideo) && !editingId && (
            <div className="flex flex-wrap items-center gap-2">
              {stagedPack && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.045] border border-white/[0.09] max-w-full">
                  <InstanceAvatar
                    instance={{
                      name: stagedPack.name,
                      loader: stagedPack.loader,
                      iconAccent: stagedPack.iconAccent,
                      iconData: stagedPack.iconData,
                    }}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-(color:--text-primary) truncate">
                      {stagedPack.name}
                    </div>
                    <div className="text-[10.5px] font-mono text-(color:--text-muted) truncate">
                      {stagedPack.mcVersion} · {stagedPack.loader} · v{stagedPack.revision}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStagedPack(null)}
                    className="w-5 h-5 rounded-md text-white/45 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {stagedVideo && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.045] border border-white/[0.09] max-w-full">
                  <Video className="w-4 h-4 text-accent-text shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-(color:--text-primary) truncate max-w-[180px]">
                      {stagedVideo.fileName || t("playersChatVideoLabel")}
                    </div>
                    <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                      {formatSizeMb(stagedVideo.sizeBytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStagedVideo(null)}
                    className="w-5 h-5 rounded-md text-white/45 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {stagedImageData && (
                <div className="relative w-14 h-12 rounded-xl overflow-hidden border border-white/[0.12]">
                  <img
                    src={stagedImageData}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setStagedImageData(null)}
                    className="absolute top-0.5 right-0.5 w-4.5 h-4.5 rounded-md bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex items-end gap-2">
            {/* Attachment paperclip button & popover */}
            <div ref={attachRef} className="relative shrink-0">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleAttachImage(e)}
                className="hidden"
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={(e) => void handleAttachVideo(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => {
                  setAttachMenuOpen((v) => !v);
                  setPackPickerOpen(false);
                }}
                title={t("playersChatAttachPack")}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                  attachMenuOpen || packPickerOpen
                    ? "bg-(--bg-selected) border-white/[0.16] text-(color:--text-primary)"
                    : "bg-(--bg-recessed) border-white/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary) hover:border-white/[0.14]"
                }`}
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {attachMenuOpen && !packPickerOpen && (
                <div className={`absolute bottom-11 left-0 z-40 w-[224px] ${POPOVER_SURFACE}`}>
                  <button
                    type="button"
                    onClick={() => setPackPickerOpen(true)}
                    className={MENU_ITEM}
                  >
                    <Layers className="w-3.5 h-3.5 text-accent-text" />
                    <span>{t("playersChatAttachPack")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      imageInputRef.current?.click();
                    }}
                    className={MENU_ITEM}
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-(color:--text-muted)" />
                    <span>{t("playersChatAttachImage")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      videoInputRef.current?.click();
                    }}
                    className={MENU_ITEM}
                  >
                    <Video className="w-3.5 h-3.5 text-accent-text" />
                    <span>{t("playersChatAttachVideo")}</span>
                  </button>
                </div>
              )}

              {packPickerOpen && (
                <div className={`absolute bottom-11 left-0 z-40 w-[min(270px,calc(100vw-40px))] p-2 space-y-1.5 ${POPOVER_SURFACE}`}>
                  <div className="px-1 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">
                      {t("playersChatAttachPack")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPackPickerOpen(false)}
                      className="text-white/40 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="max-h-[min(210px,42vh)] overflow-y-auto rift-scroll-viewport space-y-1">
                    {localInstances.map((inst) => (
                      <button
                        key={`loc-${inst.id}`}
                        type="button"
                        disabled={stagingPackId !== null}
                        onClick={() => void handleSelectLocalInstance(inst)}
                        className="w-full px-2 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-50 flex items-center gap-2 text-left transition-colors cursor-pointer"
                      >
                        <InstanceAvatar instance={inst} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] font-medium text-(color:--text-primary) truncate">
                            {inst.name}
                          </div>
                          <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                            {inst.mcVersion} · {inst.loader}
                          </div>
                        </div>
                        {stagingPackId === inst.id && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-text shrink-0" />
                        )}
                      </button>
                    ))}
                    {shareablePacks
                      .filter(
                        (p) =>
                          !p.localInstanceId ||
                          !localInstances.some((i) => i.id === p.localInstanceId)
                      )
                      .map((pack) => (
                        <button
                          key={pack.id}
                          type="button"
                          onClick={() => handleStagePack(pack)}
                          className="w-full px-2 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] flex items-center gap-2 text-left transition-colors cursor-pointer"
                        >
                          <InstanceAvatar
                            instance={{
                              name: pack.name,
                              loader: pack.loader,
                              iconAccent: pack.iconAccent,
                              iconData: pack.iconData,
                            }}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium text-(color:--text-primary) truncate">
                              {pack.name}
                            </div>
                            <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                              {pack.mcVersion} · {pack.loader}
                            </div>
                          </div>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Message textarea (supports Ctrl+V / Cmd+V screenshot & video paste) */}
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={t("playersChatPlaceholder")}
              className="flex-1 min-h-[36px] max-h-[112px] rounded-xl bg-(--bg-recessed) border border-white/[0.08] focus:border-white/22 px-3 py-2 text-[12.5px] text-(color:--text-primary) placeholder:text-white/32 focus:outline-none resize-none leading-snug"
            />

            {/* Send button */}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              aria-label={t("playersChatSend")}
              className="w-9 h-9 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-35 text-on-accent btn-bevel flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Right-click message context menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className={`fixed z-50 w-[172px] ${POPOVER_SURFACE}`}
          >
            <button
              type="button"
              onClick={() => {
                togglePinMessage(peerId, contextMenu.msg.id);
                setContextMenu(null);
              }}
              className={MENU_ITEM}
            >
              {pinnedMsgId === contextMenu.msg.id ? (
                <>
                  <PinOff className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("playersChatUnpin")}</span>
                </>
              ) : (
                <>
                  <Pin className="w-3.5 h-3.5 text-(color:--text-muted)" />
                  <span>{t("playersChatPin")}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setReplyToId(contextMenu.msg.id);
                setEditingId(null);
                setContextMenu(null);
                inputRef.current?.focus();
              }}
              className={MENU_ITEM}
            >
              <Reply className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("playersChatReply")}</span>
            </button>
            {contextMenu.msg.text && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(contextMenu.msg.text);
                  pushToast(t("copied"));
                  setContextMenu(null);
                }}
                className={MENU_ITEM}
              >
                <Copy className="w-3.5 h-3.5 text-(color:--text-muted)" />
                <span>{t("copy")}</span>
              </button>
            )}
            {contextMenu.msg.senderId === "me" && contextMenu.msg.text && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(contextMenu.msg.id);
                  setReplyToId(null);
                  setDraft(contextMenu.msg.text);
                  setContextMenu(null);
                  inputRef.current?.focus();
                }}
                className={MENU_ITEM}
              >
                <Pencil className="w-3.5 h-3.5 text-(color:--text-muted)" />
                <span>{t("playersChatEdit")}</span>
              </button>
            )}
            {contextMenu.msg.senderId === "me" && (
              <>
                <div className={MENU_DIVIDER} />
                <button
                  type="button"
                  onClick={() => {
                    deleteMessage(contextMenu.msg.id);
                    setContextMenu(null);
                  }}
                  className={MENU_ITEM_DANGER}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t("playersChatDelete")}</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          onIndexChange={(idx) =>
            setLightbox((prev) => (prev ? { ...prev, index: idx } : null))
          }
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
