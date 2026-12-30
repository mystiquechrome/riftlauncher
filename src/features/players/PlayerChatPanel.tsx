import { scrollBehavior } from "@/shared/motion";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plane2Icon } from "@solar-icons/react/linear/plane-2";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  ArrowDown,
  ArrowUpRight,
  Image as ImageIcon,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Pin,
  PinOff,
  RefreshCw,
  Reply,
  Smile,
  User,
  UserPlus,
  Video,
  X,
} from "@/shared/ui/icons";
import type { Account, Instance } from "@/shared/types";
import { formatFileSize } from "@/shared/i18n";
import { ChatMessageList, type MsgContextMenu } from "./ChatMessageList";
import { useLauncherStore, useT } from "@/app/store";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { ImageLightbox, type LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { isZoomTransitionActive, subscribeZoomSettled } from "@/shared/zoom";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import {
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MENU_SURFACE,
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
import {
  extractClipboardMediaFiles,
  hasClipboardPlainText,
  isImageFile,
  isVideoFile,
  readClipboardImageFilesFallback,
} from "@/features/players/clipboardMedia";
import { useSocialStore } from "@/features/players/socialStore";
import { collectLocalPackContent } from "@/features/players/sharedPackSync";
import { formatModCount } from "@/features/players/socialText";
import { useInstanceDragStore } from "@/app/instanceDrag";
import {
  formatShortRelativeTime,
} from "@/features/players/time";
import type {
  DirectMessage,
  MediaVideo,
  SharedModpack,
} from "@/features/players/types";
import type { RecordedAudioResult } from "./audioUtils";
import { VoiceMicButton, VoiceRecorderBar } from "./VoiceRecorderBar";

const PASTE_SHORTCUT =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "⌘V" : "Ctrl+V";

const EMOJI_PICKER_LIST = [
  "😀", "😂", "😅", "😍", "😎", "🤔", "😢", "😡",
  "👍", "👎", "❤️", "🔥", "🎉", "👀", "💀", "🙏",
  "⚔️", "⛏️", "💎", "🛡️", "🏹", "🧱", "🌲", "📦",
];

interface PlayerChatPanelProps {
  peerId: string;
  activeAccount: Account | null;
  localInstances: Instance[];
  attachmentsOpen: boolean;
  onAttachmentsOpenChange: (open: boolean) => void;
  searchQuery?: string;
  activeSearchMatchId?: string | null;
  searchJumpTick?: number;
}

export function PlayerChatPanel({
  peerId,
  activeAccount,
  localInstances,
  attachmentsOpen,
  onAttachmentsOpenChange,
  searchQuery = "",
  activeSearchMatchId = null,
  searchJumpTick = 0,
}: PlayerChatPanelProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const authToken = useSocialStore((s) => s.authToken);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const messages = useSocialStore((s) => s.messages);
  const pinnedMessageByPeer = useSocialStore((s) => s.pinnedMessageByPeer);
  const draftsByPeer = useSocialStore((s) => s.draftsByPeer);
  const historyHasMoreByPeer = useSocialStore((s) => s.historyHasMoreByPeer);
  const loadingHistoryByPeer = useSocialStore((s) => s.loadingHistoryByPeer);

  const setStoreDraft = useSocialStore((s) => s.setDraft);
  const loadOlderMessages = useSocialStore((s) => s.loadOlderMessages);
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
  const draggingInstance = useInstanceDragStore((s) => s.draggingInstance);
  const dragHoverTarget = useInstanceDragStore((s) => s.hoverTarget);
  const pendingChatAttach = useInstanceDragStore((s) => s.pendingChatAttach);
  const clearPendingChatAttach = useInstanceDragStore(
    (s) => s.clearPendingChatAttach
  );

  const peer = players.find((p) => p.id === peerId) ?? null;

  const thread = useMemo(
    () => messages.filter((m) => m.peerId === peerId),
    [messages, peerId]
  );

  const [editDraft, setEditDraft] = useState("");
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [stagedPack, setStagedPack] = useState<SharedModpack | null>(null);
  const [stagingPackId, setStagingPackId] = useState<string | null>(null);
  const [stagedImages, setStagedImages] = useState<string[]>([]);
  const [stagedVideo, setStagedVideo] = useState<MediaVideo | null>(null);
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(
    null
  );
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [packPickerOpen, setPackPickerOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [chatDragOver, setChatDragOver] = useState(false);
  const [attachmentsTab, setAttachmentsTab] = useState<"packs" | "media">("packs");
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [menuPosition, setContextMenu] = useState<MsgContextMenu | null>(null);
  const [forwardMsg, setForwardMsg] = useState<DirectMessage | null>(null);
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
  const [unreadBelowCount, setUnreadBelowCount] = useState(0);
  const [lightbox, setLightbox] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const draft = editingId ? editDraft : (draftsByPeer[peerId] ?? "");
  const hasMoreHistory = historyHasMoreByPeer[peerId] !== false;
  const loadingHistory = Boolean(loadingHistoryByPeer[peerId]);

  const menuMessage = menuPosition && thread.find((m) => (m.clientKey ?? m.id) === menuPosition.key);
  const contextMenu = menuPosition && menuMessage ? { ...menuPosition, msg: menuMessage } : null;
  const menuPending = menuMessage && menuMessage.id === menuMessage.clientKey;

  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const pendingJumpRef = useRef(false);
  const prevThreadLenRef = useRef(thread.length);
  const lastTypingSentAtRef = useRef(0);
  const typingStopTimerRef = useRef<number | null>(null);
  const pasteSeqRef = useRef(0);
  const handledPasteSeqRef = useRef(-1);
  const lastPasteKeyDownAtRef = useRef(0);
  const pasteFallbackTimerRef = useRef<number | null>(null);

  const claimPasteEvent = useCallback(() => {
    if (pasteFallbackTimerRef.current !== null) {
      window.clearTimeout(pasteFallbackTimerRef.current);
      pasteFallbackTimerRef.current = null;
      handledPasteSeqRef.current = pasteSeqRef.current;
      return true;
    }
    if (
      Date.now() - lastPasteKeyDownAtRef.current < 450 &&
      handledPasteSeqRef.current === pasteSeqRef.current
    ) {
      return false;
    }
    pasteSeqRef.current += 1;
    handledPasteSeqRef.current = pasteSeqRef.current;
    return true;
  }, []);

  useEffect(() => {
    const firstUnread = useSocialStore
      .getState()
      .messages.find((m) => m.peerId === peerId && m.senderId !== "me" && !m.read);
    setFirstUnreadId(firstUnread?.id ?? null);
    setUnreadBelowCount(0);
    markConversationRead(peerId);
    setReplyToId(null);
    setEditingId(null);
    setEditDraft("");
    setStagedPack(null);
    setStagingPackId(null);
    setStagedImages([]);
    setStagedVideo(null);
    setVideoUploadProgress(null);
    setAttachMenuOpen(false);
    setPackPickerOpen(false);
    setEmojiPickerOpen(false);
    onAttachmentsOpenChange(false);
    setHighlightedMsgId(null);
    setContextMenu(null);
    stickToBottomRef.current = true;
    prevThreadLenRef.current = 0;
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

  // Auto-resize composer textarea
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, peerId]);

  // Track newly arrived messages while scrolled up for "Jump to bottom" counter
  useEffect(() => {
    if (thread.length > prevThreadLenRef.current && !stickToBottomRef.current) {
      const added = thread.slice(prevThreadLenRef.current);
      const incomingCount = added.filter((m) => m.senderId !== "me").length;
      if (incomingCount > 0) {
        setUnreadBelowCount((c) => c + incomingCount);
      }
    }
    prevThreadLenRef.current = thread.length;
  }, [thread]);

  // Mark incoming messages read while chat is open
  useEffect(() => {
    const hasUnread = thread.some((m) => m.senderId !== "me" && !m.read);
    if (hasUnread) {
      markConversationRead(peerId);
    }
  }, [thread, peerId, markConversationRead]);

  useLayoutEffect(() => {
    if (attachmentsOpen) return;
    const vp = viewportRef.current;
    if (!vp) return;

    if (pendingJumpRef.current) {
      pendingJumpRef.current = false;
    } else {
      stickToBottomRef.current = true;
      vp.scrollTop = vp.scrollHeight;
    }
    lastScrollTopRef.current = vp.scrollTop;
    let lastBottom = vp.scrollHeight - vp.clientHeight;

    const onScroll = () => {
      const dist = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
      if (dist <= 32) {
        stickToBottomRef.current = true;
        setShowScrollBottom(false);
        setUnreadBelowCount(0);
      } else if (vp.scrollTop < lastScrollTopRef.current - 2) {
        stickToBottomRef.current = false;
        setShowScrollBottom(dist > 120);
      } else if (!stickToBottomRef.current) {
        setShowScrollBottom(dist > 120);
      }
      if (vp.scrollTop < 64 && !stickToBottomRef.current) {
        const prevHeight = vp.scrollHeight;
        const prevTop = vp.scrollTop;
        void loadOlderMessages(peerId).then(() => {
          window.requestAnimationFrame(() => {
            if (viewportRef.current) {
              const delta = viewportRef.current.scrollHeight - prevHeight;
              if (delta > 0) {
                viewportRef.current.scrollTop = prevTop + delta;
              }
            }
          });
        });
      }
      lastScrollTopRef.current = vp.scrollTop;
    };

    let deferredStick = false;
    const ro = new ResizeObserver(() => {
      if (isZoomTransitionActive()) {
        deferredStick = true;
        return;
      }
      const bottom = vp.scrollHeight - vp.clientHeight;
      if (stickToBottomRef.current && bottom !== lastBottom) {
        vp.scrollTo({ top: bottom, behavior: scrollBehavior() });
      }
      lastBottom = bottom;
    });
    ro.observe(vp);
    if (vp.firstElementChild) {
      ro.observe(vp.firstElementChild);
    }

    const unsubZoom = subscribeZoomSettled(() => {
      if (!deferredStick) return;
      deferredStick = false;
      const bottom = vp.scrollHeight - vp.clientHeight;
      if (stickToBottomRef.current && bottom !== lastBottom) {
        vp.scrollTo({ top: bottom, behavior: "instant" });
      }
      lastBottom = bottom;
    });

    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      vp.removeEventListener("scroll", onScroll);
      ro.disconnect();
      unsubZoom();
    };
  }, [peerId, attachmentsOpen]);

  useEffect(() => {
    if (!attachMenuOpen && !packPickerOpen && !emojiPickerOpen && !menuPosition) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (attachRef.current && !attachRef.current.contains(target)) {
        setAttachMenuOpen(false);
        setPackPickerOpen(false);
      }
      if (emojiRef.current && !emojiRef.current.contains(target)) {
        setEmojiPickerOpen(false);
      }
      if (menuRef.current && !menuRef.current.contains(target)) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAttachMenuOpen(false);
        setPackPickerOpen(false);
        setEmojiPickerOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachMenuOpen, packPickerOpen, emojiPickerOpen, menuPosition]);

  // Allow Ctrl+V / Cmd+V screenshot paste anywhere while viewing an active chat
  useEffect(() => {
    if (!peer || peer.relation !== "friend" || attachmentsOpen) return;
    const pasteFallbackFiles = async () => {
      const files = await readClipboardImageFilesFallback();
      for (const file of files.slice(0, 6)) {
        try {
          const data = await processUploadedImage(file, {
            width: 1200,
            height: 800,
            fit: "contain",
          });
          setStagedImages((prev) => [...prev.slice(0, 5), data]);
          inputRef.current?.focus();
        } catch (err) {
          pushToast(err, "error");
        }
      }
    };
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
      if (!claimPasteEvent()) {
        e.preventDefault();
        return;
      }
      const mediaFiles = extractClipboardMediaFiles(e.clipboardData, {
        allowVideo: false,
      });
      if (mediaFiles.length > 0) {
        e.preventDefault();
        for (const file of mediaFiles.slice(0, 6)) {
          void processUploadedImage(file, {
            width: 1200,
            height: 800,
            fit: "contain",
          })
            .then((data) => {
              setStagedImages((prev) => [...prev.slice(0, 5), data]);
              inputRef.current?.focus();
            })
            .catch((err) => pushToast(err, "error"));
        }
        return;
      }
      if (!hasClipboardPlainText(e.clipboardData)) {
        void pasteFallbackFiles();
      }
    };
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey ||
        e.code !== "KeyV"
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target !== inputRef.current &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
      }
      const seq = (pasteSeqRef.current += 1);
      lastPasteKeyDownAtRef.current = Date.now();
      pasteFallbackTimerRef.current = window.setTimeout(() => {
        pasteFallbackTimerRef.current = null;
        if (handledPasteSeqRef.current === seq) return;
        handledPasteSeqRef.current = seq;
        void pasteFallbackFiles();
      }, 180);
    };
    window.addEventListener("paste", onWindowPaste);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
        pasteFallbackTimerRef.current = null;
      }
      window.removeEventListener("paste", onWindowPaste);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [peer, attachmentsOpen, pushToast, claimPasteEvent]);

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

  const jumpToMessage = useCallback(
    (messageId: string) => {
      stickToBottomRef.current = false;
      pendingJumpRef.current = attachmentsOpen;
      onAttachmentsOpenChange(false);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const el = viewportRef.current?.querySelector(
            `[data-message-id="${CSS.escape(messageId)}"]`
          );
          if (el) {
            el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
            setHighlightedMsgId(messageId);
            window.setTimeout(() => {
              setHighlightedMsgId((cur) => (cur === messageId ? null : cur));
            }, 1400);
          }
        });
      });
    },
    [attachmentsOpen, onAttachmentsOpenChange]
  );

  useEffect(() => {
    if (!activeSearchMatchId) return;
    jumpToMessage(activeSearchMatchId);
  }, [activeSearchMatchId, searchJumpTick, jumpToMessage]);

  const handleReplyFromList = useCallback((messageId: string) => {
    setReplyToId(messageId);
    setEditingId(null);
    inputRef.current?.focus();
  }, []);

  const handleStagePack = useCallback((pack: SharedModpack) => {
    setStagedPack(pack);
    setPackPickerOpen(false);
    setAttachMenuOpen(false);
    inputRef.current?.focus();
  }, []);

  const handleSelectLocalInstance = useCallback(async (inst: Instance) => {
    const existing = useSocialStore
      .getState()
      .packs.find(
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
      const content = await collectLocalPackContent(inst.id);
      // Wait for real DB pack UUID before staging so sharedPackId is never a stale temp ID
      const pack = await publishLocalInstanceAsync(
        inst,
        content.mods.length,
        content.mods,
        "private",
        undefined,
        {
          resourcepacks: content.resourcepacks,
          shaderpacks: content.shaderpacks,
        }
      );
      handleStagePack(pack);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setStagingPackId(null);
    }
  }, [handleStagePack, publishLocalInstanceAsync, pushToast]);

  // Consume an instance dropped onto this friend or chat panel
  useEffect(() => {
    if (!pendingChatAttach || pendingChatAttach.peerId !== peerId) return;
    if (!peer || peer.relation !== "friend") {
      clearPendingChatAttach(pendingChatAttach.seq);
      return;
    }
    const inst = pendingChatAttach.instance;
    clearPendingChatAttach(pendingChatAttach.seq);
    onAttachmentsOpenChange(false);
    void handleSelectLocalInstance(inst);
  }, [
    pendingChatAttach,
    peerId,
    peer,
    clearPendingChatAttach,
    onAttachmentsOpenChange,
    handleSelectLocalInstance,
  ]);

  if (!peer) return null;

  const isFriend = peer.relation === "friend";

  const handleDraftChange = (next: string) => {
    if (editingId) {
      setEditDraft(next);
      return;
    }
    setStoreDraft(peerId, next);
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
      setEditDraft("");
      return;
    }
    if (videoUploadProgress !== null || stagingPackId !== null) return;
    if (!trimmed && !stagedPack && stagedImages.length === 0 && !stagedVideo) return;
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

    if (!stickToBottomRef.current && viewportRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
    }
    stickToBottomRef.current = true;
    setUnreadBelowCount(0);

    const firstImg = stagedImages[0] ?? null;
    sendMessage({
      peerId,
      text: trimmed,
      sharedPackId: resolvedPackId,
      imageData: firstImg,
      videoUrl: stagedVideo?.url ?? null,
      videoMeta: stagedVideo ?? null,
      replyToId,
      lang,
    });
    for (let i = 1; i < stagedImages.length; i++) {
      sendMessage({
        peerId,
        text: "",
        imageData: stagedImages[i],
        lang,
      });
    }
    setStoreDraft(peerId, "");
    setStagedPack(null);
    setStagingPackId(null);
    setStagedImages([]);
    setStagedVideo(null);
    setVideoUploadProgress(null);
    setReplyToId(null);
    setEmojiPickerOpen(false);
    onAttachmentsOpenChange(false);
  };

  const stageImageFile = async (file: File) => {
    try {
      const data = await processUploadedImage(file, {
        width: 1200,
        height: 800,
        fit: "contain",
      });
      setStagedImages((prev) => [...prev.slice(0, 5), data]);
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
          ? "видео превышает лимит 100 МБ"
          : "video exceeds 100 MB limit",
        "error"
      );
      return;
    }
    if (!authToken) {
      pushToast(
        lang === "ru"
          ? "подключитесь к Rift для отправки видео"
          : "connect to Rift to send video",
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
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const file of files.slice(0, 6)) {
      await stageImageFile(file);
    }
  };

  const handleAttachVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await stageVideoFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!claimPasteEvent()) {
      e.preventDefault();
      return;
    }
    const mediaFiles = extractClipboardMediaFiles(e.clipboardData, {
      allowVideo: true,
    });
    if (mediaFiles.length > 0) {
      e.preventDefault();
      for (const file of mediaFiles.slice(0, 6)) {
        if (isImageFile(file)) {
          void stageImageFile(file);
        } else if (isVideoFile(file)) {
          void stageVideoFile(file);
          break;
        }
      }
      return;
    }
    if (!hasClipboardPlainText(e.clipboardData)) {
      void readClipboardImageFilesFallback().then((files) => {
        for (const file of files.slice(0, 6)) {
          void stageImageFile(file);
        }
      });
    }
  };

  const replyTarget = replyToId
    ? thread.find((m) => m.id === replyToId) ?? null
    : null;
  const handleSendVoiceMessage = useCallback(
    async (
      recorded: RecordedAudioResult,
      transcript: string | null,
      transcriptLang: string | null
    ) => {
      const localUrl = URL.createObjectURL(recorded.blob);
      let finalUrl = localUrl;
      let localOnly = false;

      if (authToken) {
        try {
          const uploaded = await riftBackendApi.uploadMediaFile(
            authToken,
            recorded.file
          );
          finalUrl = uploaded.mediaUrl;
        } catch (err) {
          localOnly = true;
          const detail = err instanceof Error ? err.message : String(err);
          pushToast(
            lang === "ru"
              ? `сервер пока не принимает аудио (${detail}) — сохранено локально`
              : `server rejected audio upload (${detail}) — kept locally`,
            "neutral"
          );
        }
      }

      const voiceMeta = {
        url: finalUrl,
        fileName: recorded.file.name,
        mimeType: recorded.mimeType,
        sizeBytes: recorded.file.size,
        durationSec: recorded.durationSec,
        waveform: recorded.waveform,
        transcript,
        transcriptLang,
      };

      if (localOnly) {
        const localId = `msg_voice_local_${Date.now()}`;
        useSocialStore.setState((state) => ({
          messages: [
            ...state.messages,
            {
              id: localId,
              peerId,
              senderId: "me",
              text: "",
              createdAt: new Date().toISOString(),
              read: false,
              replyToId: replyToId ?? null,
              voiceUrl: localUrl,
              voiceMeta,
            },
          ],
        }));
      } else {
        sendMessage({
          peerId,
          text: "",
          replyToId,
          voiceUrl: finalUrl,
          voiceMeta,
          lang,
        });
      }
      setReplyToId(null);
      setVoiceRecording(false);
    },
    [authToken, lang, peerId, pushToast, replyToId, sendMessage]
  );

  const canSubmit =
    videoUploadProgress === null &&
    stagingPackId === null &&
    Boolean(draft.trim() || stagedPack || stagedImages.length > 0 || stagedVideo);

  const isInstanceDropOver =
    isFriend &&
    draggingInstance !== null &&
    dragHoverTarget.kind === "chat_panel" &&
    dragHoverTarget.peerId === peerId;

  return (
    <div
      data-drop-target={isFriend ? "chat-panel" : undefined}
      data-peer-id={isFriend ? peerId : undefined}
      data-peer-username={isFriend ? peer.username : undefined}
      onDragOver={(e) => {
        if (!isFriend) return;
        e.preventDefault();
        if (!chatDragOver) setChatDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setChatDragOver(false);
      }}
      onDrop={(e) => {
        if (!isFriend) return;
        e.preventDefault();
        setChatDragOver(false);
        const files = Array.from(e.dataTransfer?.files ?? []);
        for (const f of files) {
          if (f.type.startsWith("image/")) {
            void stageImageFile(f);
          } else if (f.type.startsWith("video/")) {
            void stageVideoFile(f);
          }
        }
      }}
      className="@container h-full flex flex-col min-h-0 relative px-4 pb-4"
    >
      {/* Drag & Drop visual overlay (files or dragged Rift instance) */}
      {(chatDragOver || isInstanceDropOver) && (
        <div className="pointer-events-none absolute inset-0 z-40 rounded-2xl border-2 border-dashed border-accent/70 bg-accent/[0.08] backdrop-blur-[2px] flex items-center justify-center">
          <div className="px-4 py-2 rounded-xl bg-(--bg-elevated) border border-accent/40 text-[12.5px] font-medium text-(color:--text-primary)">
            {isInstanceDropOver && draggingInstance
              ? `${t("dragDropToChatWithName")} «${draggingInstance.name}»`
              : lang === "ru"
                ? "отпустите, чтобы прикрепить фото или видео"
                : "drop to attach photo or video"}
          </div>
        </div>
      )}

      {/* Telegram-style Pinned Strip (only shown when a message is pinned) */}
      {pinnedMsg && !attachmentsOpen && (
        <div className="pt-[68px] pb-2 mb-1 border-b border-(--border-subtle) flex items-center gap-2 shrink-0 mx-auto w-full max-w-[960px]">
          <div className="min-w-0 flex-1 flex items-center gap-2 rounded-xl bg-ink/[0.03] hover:bg-ink/[0.055] border border-(--border-subtle) px-2.5 py-1.5 transition-colors">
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
                className="h-6 px-2 rounded-md bg-ink/[0.07] hover:bg-ink/[0.13] text-[11px] font-medium text-(color:--text-primary) shrink-0 cursor-pointer transition-colors"
              >
                {t("open")}
              </button>
            )}
            <button
              type="button"
              onClick={() => togglePinMessage(peerId, pinnedMsg.id)}
              title={t("playersChatUnpin")}
              aria-label={t("playersChatUnpin")}
              className="w-6 h-6 rounded-md text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Main Chat Area OR Telegram-style Shared Attachments Drawer */}
      {attachmentsOpen ? (
        <div className="pt-[68px] flex-1 min-h-0 flex flex-col view-enter">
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
            className="flex-1 min-h-0 -mx-4"
            viewportClassName="px-4"
            contentClassName="gap-2 py-1"
            trackInsetTop={6}
            trackInsetBottom={8}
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
                      key={msg.clientKey ?? msg.id}
                      className="rounded-2xl bg-ink/[0.03] p-3 flex flex-wrap items-center justify-between gap-3"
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
                            <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.06] text-[10.5px] font-mono text-(color:--text-secondary) shrink-0">
                              v{pack.revision}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-(color:--text-muted) truncate mt-0.5">
                            {pack.mcVersion} · {LOADER_VISUALS[pack.loader]?.label ?? pack.loader} · {formatModCount(pack.modCount, lang)}
                          </div>
                          <div className="text-[11px] text-(color:--text-muted) mt-0.5">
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
                          className="h-7.5 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[11.5px] font-medium text-(color:--text-primary) transition-colors cursor-pointer"
                        >
                          {t("open")}
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpToMessage(msg.id)}
                          title={t("playersChatJumpToMessage")}
                          className="w-7.5 h-7.5 rounded-lg bg-ink/[0.04] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={msg.clientKey === msg.id}
                          onClick={() => togglePinMessage(peerId, msg.id)}
                          title={
                            isPinned ? t("playersChatUnpin") : t("playersChatPin")
                          }
                          className={`w-7.5 h-7.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                            isPinned
                              ? "bg-accent/18 text-accent-text"
                              : "bg-ink/[0.04] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary)"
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
              <div
                data-smooth-reflow="grid"
                className="grid grid-cols-3 @[680px]:grid-cols-4 @[980px]:grid-cols-5 @[1280px]:grid-cols-6 gap-2"
              >
                {chatMediaAttachments.map((item) =>
                  item.kind === "video" ? (
                    <div
                      key={item.msg.clientKey ?? item.msg.id}
                      className="relative aspect-square rounded-xl overflow-hidden border border-(--border-subtle) bg-black"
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
                      key={item.msg.clientKey ?? item.msg.id}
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
                      className="group relative aspect-square rounded-xl overflow-hidden border border-(--border-subtle) bg-(--bg-recessed) cursor-pointer"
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
        <div className="flex-1 min-h-0 relative -mx-4">
        <ScrollArea
          className="h-full"
          viewportRef={viewportRef}
          viewportClassName="px-4"
          contentClassName={`${pinnedMsg ? "py-2.5" : "pt-[76px] pb-2.5"} mx-auto w-full max-w-[960px] @container/thread`}
          trackInsetTop={pinnedMsg ? 8 : 68}
          trackInsetBottom={8}
          fadeEdges
          topFadeHeight={pinnedMsg ? 12 : 88}
        >
          {thread.length === 0 && (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
              <div className="max-w-[320px] w-full rounded-2xl bg-ink/[0.025] border border-(--border-subtle) px-5 py-6 flex flex-col items-center">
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
          )}
          {hasMoreHistory && thread.length >= 25 && (
            <div className="flex justify-center py-1.5">
              <button
                type="button"
                disabled={loadingHistory}
                onClick={() => void loadOlderMessages(peerId)}
                className="h-7 px-3 rounded-full bg-ink/[0.045] hover:bg-ink/[0.09] border border-(--border-subtle) text-[11px] text-(color:--text-secondary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {loadingHistory && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>
                  {lang === "ru" ? "загрузить ранние сообщения" : "load older messages"}
                </span>
              </button>
            </div>
          )}
          <ChatMessageList
            thread={thread}
            peer={peer}
            activeAccount={activeAccount}
            highlightedMsgId={highlightedMsgId}
            firstUnreadId={firstUnreadId}
            searchQuery={searchQuery || undefined}
            onJumpToMessage={jumpToMessage}
            onReplyMessage={handleReplyFromList}
            onContextMenu={setContextMenu}
            onLightbox={setLightbox}
          />
        </ScrollArea>

        {/* Scroll-to-bottom floating icon button */}
        {showScrollBottom && (
          <div className="pointer-events-none absolute bottom-0 inset-x-0 z-10 flex items-end justify-center pb-2.5">
            <div
              aria-hidden="true"
              className="console-bottom-blur pointer-events-none absolute bottom-0 left-0 right-0 mx-auto w-[120px] h-[58px]"
            />
            <button
              type="button"
              aria-label={t("playersChatScrollBottom")}
              title={t("playersChatScrollBottom")}
              onClick={() => {
                stickToBottomRef.current = true;
                setShowScrollBottom(false);
                setUnreadBelowCount(0);
                if (viewportRef.current) {
                  viewportRef.current.scrollTo({
                    top: viewportRef.current.scrollHeight,
                    behavior: scrollBehavior(),
                  });
                }
              }}
              className="group relative pointer-events-auto bottom-pill-enter w-8 h-8 rounded-full bg-(--bg-elevated) hover:bg-[color-mix(in_srgb,var(--bg-elevated)_94%,var(--ink))] border border-(--border-strong) shadow-[inset_0_1px_0_var(--bevel-top),var(--shadow-floating)] text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
            >
              <ArrowDown className="w-4 h-4 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0.5" />
              {unreadBelowCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-tone-info text-on-info text-[10px] font-semibold tabular-nums flex items-center justify-center shadow-sm">
                  {unreadBelowCount}
                </span>
              )}
            </button>
          </div>
        )}
      </div>
      )}

      {/* Composer / Not-friend gate */}
      {!isFriend ? (
        <div className="mt-2 pt-3 border-t border-(--border-subtle) flex flex-wrap items-center justify-between gap-3 shrink-0">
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
        <div className="mt-3 shrink-0 space-y-2 mx-auto w-full max-w-[960px]">
          {/* Reply or edit banner */}
          {(replyTarget || editingId) && (
            <div className="px-3 py-1.5 rounded-xl bg-ink/[0.04] flex items-center justify-between gap-2 text-[11.5px]">
              <div className="min-w-0 flex items-center gap-2">
                {editingId ? (
                  <Pencil className="w-3 h-3 text-accent-text shrink-0" />
                ) : (
                  <Reply className="w-3 h-3 text-accent-text shrink-0" />
                )}
                <span className="text-(color:--text-muted) shrink-0">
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
                  setEditDraft("");
                }}
                className="text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Video upload progress bar */}
          {videoUploadProgress !== null && !editingId && (
            <div className="rounded-xl bg-ink/[0.04] border border-(--border-subtle) px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="inline-flex items-center gap-1.5 text-(color:--text-secondary)">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-tone-info" />
                  <span>{t("playersWallUploading")}…</span>
                </span>
                <span className="font-mono tabular-nums text-tone-info">
                  {videoUploadProgress}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-ink/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-tone-info transition-all duration-150"
                  style={{ width: `${videoUploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Telegram-style staged attachment preview (before sending) */}
          {(stagedPack || stagedImages.length > 0 || stagedVideo) && !editingId && (
            <div className="flex flex-wrap items-center gap-2">
              {stagedPack && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-ink/[0.045] border border-(--border-subtle) max-w-full">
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
                    className="w-5 h-5 rounded-md text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {stagedVideo && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-ink/[0.045] border border-(--border-subtle) max-w-full">
                  <Video className="w-4 h-4 text-accent-text shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-(color:--text-primary) truncate max-w-[180px]">
                      {stagedVideo.fileName || t("playersChatVideoLabel")}
                    </div>
                    <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                      {formatFileSize(stagedVideo.sizeBytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStagedVideo(null)}
                    className="w-5 h-5 rounded-md text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {stagedImages.map((img, idx) => (
                <div
                  key={`${img.slice(0, 24)}-${idx}`}
                  className="relative w-14 h-12 rounded-xl overflow-hidden border border-(--border-default)"
                >
                  <img
                    src={img}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setStagedImages((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="absolute top-0.5 right-0.5 w-4.5 h-4.5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="relative @container/composer flex items-end gap-1 rounded-[17px] bg-(--bg-elevated) px-2 py-1 focus-within:bg-ink/[0.065] transition-colors">
            {voiceRecording ? (
              <VoiceRecorderBar
                onCancel={() => setVoiceRecording(false)}
                onSendText={(recognized) => {
                  sendMessage({
                    peerId,
                    text: recognized,
                    replyToId,
                    lang,
                  });
                  setReplyToId(null);
                  setVoiceRecording(false);
                }}
                onInsertText={(recognized) => {
                  const next = draft.trim()
                    ? `${draft.trim()} ${recognized}`
                    : recognized;
                  handleDraftChange(next);
                  setVoiceRecording(false);
                  window.requestAnimationFrame(() => inputRef.current?.focus());
                }}
                onSendVoice={handleSendVoiceMessage}
              />
            ) : (
            <>
            {/* Attachment button & popover */}
            <div ref={attachRef} className="shrink-0 mb-0.5">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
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
                title={t("playersChatAttachments")}
                aria-label={t("playersChatAttachments")}
                aria-expanded={attachMenuOpen || packPickerOpen}
                className="size-8 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] aria-expanded:text-accent-text transition-colors cursor-pointer"
              >
                <Plus className="size-5" />
              </button>

              {attachMenuOpen && !packPickerOpen && (
                <div className={`absolute bottom-full mb-2 left-0 z-40 max-w-[calc(100cqw-8px)] ${MENU_SURFACE}`}>
                  <button
                    type="button"
                    onClick={() => setPackPickerOpen(true)}
                    className={MENU_ITEM}
                  >
                    <MenuIcon.Layers className="text-(color:--text-muted)" />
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
                    <MenuIcon.ImagePlus className="text-(color:--text-muted)" />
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
                    <MenuIcon.Video className="text-(color:--text-muted)" />
                    <span>{t("playersChatAttachVideo")}</span>
                  </button>
                </div>
              )}

              {packPickerOpen && (
                <div className={`absolute bottom-full mb-2 left-0 z-40 w-[min(270px,calc(100cqw-8px))] space-y-1 ${POPOVER_SURFACE}`}>
                  <div className="px-1 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                      {t("playersChatAttachPack")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPackPickerOpen(false)}
                      className="text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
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
                        className="w-full px-2 py-1.5 rounded-[7px] bg-ink/[0.03] hover:bg-ink/[0.08] disabled:opacity-50 flex items-center gap-2 text-left transition-colors cursor-pointer"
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
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-tone-info shrink-0" />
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
                          className="w-full px-2 py-1.5 rounded-[7px] bg-ink/[0.03] hover:bg-ink/[0.08] flex items-center gap-2 text-left transition-colors cursor-pointer"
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

            <div className="flex flex-1 min-w-0 items-end gap-1">
              {/* Message textarea (auto-grow, Ctrl+V media, Up-arrow to edit last, Esc to cancel) */}
              <label className="flex-1 min-w-0 py-2 cursor-text">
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
                    } else if (e.key === "Escape" && (editingId || replyToId)) {
                      e.preventDefault();
                      setEditingId(null);
                      setEditDraft("");
                      setReplyToId(null);
                    } else if (
                      e.key === "ArrowUp" &&
                      !draft &&
                      !editingId
                    ) {
                      const lastMine = [...thread]
                        .reverse()
                        .find((m) => m.senderId === "me" && m.text && m.id !== m.clientKey);
                      if (lastMine) {
                        e.preventDefault();
                        setEditingId(lastMine.id);
                        setReplyToId(null);
                        setEditDraft(lastMine.text);
                      }
                    }
                  }}
                  aria-label={t("playersChatPlaceholder")}
                  placeholder={t("playersChatPlaceholder")}
                  title={`${t("playersChatPasteHint")} (${PASTE_SHORTCUT})`}
                  className="block w-full min-h-5 max-h-25 bg-transparent px-1 text-[14px] leading-5 text-(color:--text-primary) placeholder:text-(color:--text-muted) focus:outline-none resize-none overflow-y-auto rift-scroll-viewport"
                />
              </label>

              {/* Emoji picker button */}
              <div ref={emojiRef} className="shrink-0 mb-0.5">
                <button
                  type="button"
                  onClick={() => setEmojiPickerOpen((v) => !v)}
                  title={lang === "ru" ? "эмодзи" : "emoji"}
                  aria-expanded={emojiPickerOpen}
                  className="size-8 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] aria-expanded:text-accent-text transition-colors cursor-pointer"
                >
                  <Smile className="size-[19px]" />
                </button>

                {emojiPickerOpen && (
                  <div
                    className={`absolute bottom-full mb-2 right-0 z-40 w-[272px] max-w-[calc(100cqw-8px)] grid grid-cols-8 gap-1 ${POPOVER_SURFACE}`}
                  >
                    {EMOJI_PICKER_LIST.map((em) => (
                      <button
                        key={em}
                        type="button"
                        data-emoji-btn
                        onClick={() => {
                          const el = inputRef.current;
                          if (el) {
                            const start = el.selectionStart ?? draft.length;
                            const end = el.selectionEnd ?? draft.length;
                            const next =
                              draft.slice(0, start) + em + draft.slice(end);
                            handleDraftChange(next);
                            window.requestAnimationFrame(() => {
                              el.focus();
                              const pos = start + em.length;
                              el.setSelectionRange(pos, pos);
                            });
                          } else {
                            handleDraftChange(draft + em);
                          }
                        }}
                        className="w-7 h-7 rounded-[7px] hover:bg-ink/[0.1] flex items-center justify-center text-[15px] transition-transform hover:scale-110 cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Send button (or Mic when composer is empty — transcribe-first!) */}
              {canSubmit ? (
                <button
                  type="button"
                  onClick={handleSubmit}
                  aria-label={t("playersChatSend")}
                  className="size-8 mb-0.5 shrink-0 rounded-[10px] grid place-items-center text-accent-text hover:bg-accent/10 cursor-pointer transition-colors"
                >
                  <Plane2Icon className="size-[18px] rotate-45" strokeWidth={1.8} />
                </button>
              ) : (
                <VoiceMicButton
                  onClick={() => setVoiceRecording(true)}
                  title={
                    lang === "ru"
                      ? "записать голос (отправка текстом или голосовым)"
                      : "record voice (send as text or voice)"
                  }
                />
              )}
            </div>
            </>
            )}
          </div>
        </div>
      )}

      {/* Right-click message context menu */}
      {contextMenu &&
        createPortal(
          <FixedMenu ref={menuRef} point={contextMenu}>
            <button
              role="menuitem"
              type="button"
              disabled={Boolean(menuPending)}
              onClick={() => {
                togglePinMessage(peerId, contextMenu.msg.id);
                setContextMenu(null);
              }}
              className={MENU_ITEM}
            >
              {pinnedMsgId === contextMenu.msg.id ? (
                <>
                  <MenuIcon.PinOff className="text-(color:--text-muted)" />
                  <span>{t("playersChatUnpin")}</span>
                </>
              ) : (
                <>
                  <MenuIcon.Pin className="text-(color:--text-muted)" />
                  <span>{t("playersChatPin")}</span>
                </>
              )}
            </button>
            <button
              role="menuitem"
              type="button"
              disabled={Boolean(menuPending)}
              onClick={() => {
                setReplyToId(contextMenu.msg.id);
                setEditingId(null);
                setContextMenu(null);
                inputRef.current?.focus();
              }}
              className={MENU_ITEM}
            >
              <Reply className="text-(color:--text-muted)" />
              <span>{t("playersChatReply")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              disabled={Boolean(menuPending)}
              onClick={() => {
                setForwardMsg(contextMenu.msg);
                setContextMenu(null);
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.Share2 className="text-(color:--text-muted)" />
              <span>{lang === "ru" ? "переслать" : "forward"}</span>
            </button>
            {contextMenu.msg.text && (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(contextMenu.msg.text);
                  pushToast(t("copied"));
                  setContextMenu(null);
                }}
                className={MENU_ITEM}
              >
                <MenuIcon.Copy className="text-(color:--text-muted)" />
                <span>{t("copy")}</span>
              </button>
            )}
            {contextMenu.msg.senderId === "me" && contextMenu.msg.text && (
              <button
                role="menuitem"
                type="button"
                disabled={Boolean(menuPending)}
                onClick={() => {
                  setEditingId(contextMenu.msg.id);
                  setReplyToId(null);
                  setEditDraft(contextMenu.msg.text);
                  setContextMenu(null);
                  inputRef.current?.focus();
                }}
                className={MENU_ITEM}
              >
                <MenuIcon.Pencil className="text-(color:--text-muted)" />
                <span>{t("playersChatEdit")}</span>
              </button>
            )}
            {contextMenu.msg.senderId === "me" && (
              <ConfirmMorphMenuItem
                role="menuitem"
                disabled={Boolean(menuPending)}
                onConfirm={() => {
                  deleteMessage(contextMenu.msg.id);
                  setContextMenu(null);
                }}
                label={t("playersChatDelete")}
                confirmLabel={lang === "ru" ? "точно удалить?" : "confirm delete?"}
                icon={<MenuIcon.Trash2 />}
                className={MENU_ITEM_DANGER}
              />
            )}
          </FixedMenu>,
          document.body
        )}

      {/* Forward message modal */}
      {forwardMsg && (
        <ShareToFriendModal
          forwardMessage={{
            text: forwardMsg.text,
            fromUsername:
              forwardMsg.forwardedFromUsername ??
              (forwardMsg.senderId === "me"
                ? activeAccount?.username ?? "player"
                : peer.username),
            sharedPackId: forwardMsg.sharedPackId,
            sharedPostId: forwardMsg.sharedPostId,
            imageData: forwardMsg.imageData,
            videoUrl: forwardMsg.videoUrl,
            videoMeta: forwardMsg.videoMeta,
          }}
          title={
            forwardMsg.text.slice(0, 64) ||
            (forwardMsg.sharedPackId
              ? t("playersPacksSection")
              : t("playersWallAttachImage"))
          }
          onClose={() => setForwardMsg(null)}
        />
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
