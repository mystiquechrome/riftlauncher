import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Search, Send, X } from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Instance } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { PlayerAvatar, PRESENCE } from "@/features/players/PlayerAvatar";
import { useSocialStore } from "@/features/players/socialStore";
import {
  BTN_PRIMARY,
  INPUT_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEARCH_INPUT_SM,
} from "@/shared/ui/ui";

import type { MediaVideo } from "@/features/players/types";

interface ForwardMessagePayload {
  text: string;
  fromUsername: string;
  sharedPackId?: string | null;
  sharedPostId?: string | null;
  imageData?: string | null;
  videoUrl?: string | null;
  videoMeta?: MediaVideo | null;
}

interface ShareToFriendModalProps {
  packId?: string | null;
  postId?: string | null;
  localInstance?: Instance | null;
  forwardMessage?: ForwardMessagePayload | null;
  title: string;
  onClose: () => void;
}

export function ShareToFriendModal({
  packId,
  postId,
  localInstance,
  forwardMessage,
  title,
  onClose,
}: ShareToFriendModalProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const sendMessage = useSocialStore((s) => s.sendMessage);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const publishLocalInstanceAsync = useSocialStore(
    (s) => s.publishLocalInstanceAsync
  );

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [search, setSearch] = useState("");
  const [sending, setSending] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const visibleFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter((f) => f.username.toLowerCase().includes(q));
  }, [friends, search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const toggleFriend = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSend = async () => {
    if (selectedIds.length === 0 || sending) return;
    const pickedFriends = friends.filter((f) => selectedIds.includes(f.id));
    let resolvedPackId = packId ?? null;

    if (!resolvedPackId && localInstance) {
      const existing = packs.find(
        (p) =>
          p.ownerId === "me" &&
          p.localInstanceId === localInstance.id &&
          !p.id.startsWith("pack_tmp_")
      );
      if (existing) {
        resolvedPackId = existing.id;
      } else {
        setSending(true);
        try {
          let modNames: Array<{ name: string; version: string; slug?: string }> =
            [];
          try {
            const mods = await riftApi.listInstanceMods(localInstance.id);
            modNames = mods.map((m) => ({
              name: m.displayName,
              version: m.version ?? "1.0",
              slug: m.projectId ?? undefined,
            }));
          } catch {
            modNames = [];
          }
          const published = await publishLocalInstanceAsync(
            localInstance,
            modNames.length,
            modNames,
            "private"
          );
          resolvedPackId = published.id;
        } catch (err) {
          pushToast(err, "error");
          setSending(false);
          return;
        } finally {
          setSending(false);
        }
      }
    }

    for (const friend of pickedFriends) {
      if (forwardMessage) {
        if (caption.trim()) {
          sendMessage({ peerId: friend.id, text: caption.trim(), lang });
        }
        sendMessage({
          peerId: friend.id,
          text: forwardMessage.text,
          forwardedFromUsername: forwardMessage.fromUsername,
          sharedPackId: forwardMessage.sharedPackId ?? null,
          sharedPostId: forwardMessage.sharedPostId ?? null,
          imageData: forwardMessage.imageData ?? null,
          videoUrl: forwardMessage.videoUrl ?? null,
          videoMeta: forwardMessage.videoMeta ?? null,
          lang,
        });
      } else {
        sendMessage({
          peerId: friend.id,
          text: caption.trim(),
          sharedPackId: resolvedPackId,
          sharedPostId: postId ?? null,
          lang,
        });
      }
    }
    const names = pickedFriends.map((f) => f.username).join(", ");
    pushToast(
      forwardMessage
        ? `${lang === "ru" ? "переслано:" : "forwarded to:"} ${names}`
        : `${resolvedPackId ? t("playersChatSentPackToast") : t("playersChatSentPostToast")} ${names}`
    );
    onClose();
    if (pickedFriends.length === 1) {
      openPlayerChat(pickedFriends[0].id);
    }
  };

  return createPortal(
    <div
      onClick={onClose}
      className={MODAL_BACKDROP}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`${MODAL_CARD} w-full max-w-[360px] max-h-full flex flex-col p-4 gap-3 popover-enter`}
      >
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-semibold text-(color:--text-primary) truncate">
              {t("playersChatSendToFriend")}
            </h3>
            <p className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
              {title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {friends.length >= 4 && (
          <div className="relative shrink-0">
            <Search className="w-3.5 h-3.5 text-(color:--text-muted)/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("playersSearchPlaceholder")}
              className={`w-full ${SEARCH_INPUT_SM} pl-8 pr-3`}
            />
          </div>
        )}

        {friends.length === 0 ? (
          <p className="text-[12px] text-(color:--text-muted) py-4 text-center">
            {t("playersNoFriendsTitle")}
          </p>
        ) : (
          <>
            <div className="flex-1 min-h-0 space-y-1.5 max-h-[min(220px,calc(42vh/var(--app-preview-ratio,1)))] overflow-y-auto rift-scroll-viewport">
              {visibleFriends.map((friend) => {
                const selected = selectedIds.includes(friend.id);
                return (
                  <button
                    key={friend.id}
                    type="button"
                    onClick={() => toggleFriend(friend.id)}
                    className={`w-full rounded-xl px-2.5 py-2 border flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? "bg-accent/[0.12] border-accent/35"
                        : "bg-ink/[0.03] hover:bg-ink/[0.08] border-(--border-subtle) hover:border-(--border-default)"
                    }`}
                  >
                    <PlayerAvatar
                      username={friend.username}
                      skinHeadData={friend.skinHeadData}
                      customAvatarData={friend.customAvatarData}
                      size="sm"
                      presence={friend.presence}
                      showPresenceDot
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                        {friend.username}
                      </div>
                      <div className={`text-[11px] truncate ${PRESENCE[friend.presence].text}`}>
                        {(friend.presence === "in_game" && friend.playingLabel?.split("·")[0].trim()) ||
                          t(PRESENCE[friend.presence].label)}
                      </div>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                        selected
                          ? "bg-accent border-accent text-on-accent"
                          : "border-(--border-strong) bg-transparent"
                      }`}
                    >
                      {selected && <Check className="w-3 h-3 stroke-[2.6]" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-1 border-t border-(--border-subtle) space-y-2.5">
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && selectedIds.length > 0) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={t("playersChatAttachCaptionPlaceholder")}
                className={`w-full ${INPUT_SM}`}
              />
              <button
                type="button"
                disabled={selectedIds.length === 0 || sending}
                onClick={() => void handleSend()}
                className={`w-full ${BTN_PRIMARY}`}
              >
                {sending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {t("playersChatSend")}
                  {selectedIds.length > 0 ? ` (${selectedIds.length})` : ""}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
