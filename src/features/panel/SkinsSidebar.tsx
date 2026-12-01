import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Download,
  Loader2,
  Plus,
  Shirt,
  Star,
  Trash2,
  Upload,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Account, SkinEntry, SkinProfileState } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { SkinPreviewThumb } from "@/shared/ui/SkinPreviewThumb";
import {
  SidebarHeader,
  SidebarIconButton,
  SidebarSearchInput,
  SidebarShell,
} from "@/shared/ui/SidebarPrimitives";
import {
  BTN_SECONDARY_SM,
  INPUT_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  POPOVER_SURFACE,
  sidebarItemClass,
} from "@/shared/ui/ui";
import {
  getFixedAnchorRect,
  getFixedMenuCoords,
  getFixedViewportSize,
} from "@/shared/zoom";

interface SkinsSidebarProps {
  activeAccount: Account | null;
}

interface ContextMenuState {
  skin: SkinEntry;
  x: number;
  y: number;
}

interface PopoverCoords {
  left: number;
  top: number;
}

function downloadSkinPng(skin: SkinEntry) {
  if (!skin.textureData) return;
  const a = document.createElement("a");
  a.href = skin.textureData;
  a.download = `${skin.name.replace(/[^a-zA-Z0-9_-]+/g, "_") || "skin"}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function SkinsSidebar({ activeAccount }: SkinsSidebarProps) {
  const { t } = useT();
  const selectedSkinId = useLauncherStore((s) => s.selectedSkinId);
  const selectSkin = useLauncherStore((s) => s.selectSkin);
  const triggerSkinUpload = useLauncherStore((s) => s.triggerSkinUpload);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [confirmMenuDelete, setConfirmMenuDelete] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addPos, setAddPos] = useState<PopoverCoords | null>(null);
  const [nickInput, setNickInput] = useState("");

  const menuRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const addPopoverRef = useRef<HTMLDivElement>(null);

  const accountId = activeAccount?.id ?? null;

  const { data: profileState, isLoading } = useQuery({
    queryKey: ["skins-profile", accountId],
    queryFn: () => riftApi.syncAccountSkins(accountId!),
    enabled: Boolean(accountId),
    networkMode: "always",
    staleTime: 1000 * 60 * 5,
  });

  const skins = profileState?.skins ?? [];

  // Keep selectedSkinId valid for the current account
  useEffect(() => {
    if (!accountId || !profileState) return;
    if (skins.length === 0) {
      if (selectedSkinId !== null) selectSkin(null);
      return;
    }
    if (!selectedSkinId || !skins.some((s) => s.id === selectedSkinId)) {
      const active = skins.find((s) => s.isActive) ?? skins[0];
      selectSkin(active.id);
    }
  }, [accountId, profileState, skins, selectedSkinId, selectSkin]);

  const hasFavorites = skins.some((s) => s.isFavorite);
  useEffect(() => {
    if (!hasFavorites && onlyFavorites) {
      setOnlyFavorites(false);
    }
  }, [hasFavorites, onlyFavorites]);

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setContextMenu(null);
        setConfirmMenuDelete(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        setConfirmMenuDelete(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  // Dismiss "+" add popover on outside click / Escape / resize
  useEffect(() => {
    if (!addOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !addPopoverRef.current?.contains(target) &&
        !addBtnRef.current?.contains(target)
      ) {
        setAddOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAddOpen(false);
    };
    const onResize = () => setAddOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [addOpen]);

  const toggleAddPopover = useCallback(() => {
    if (addOpen) {
      setAddOpen(false);
      return;
    }
    const btn = addBtnRef.current;
    if (btn) {
      const rect = getFixedAnchorRect(btn);
      const vp = getFixedViewportSize();
      const popW = 264;
      const left = Math.max(10, Math.min(rect.right - popW, vp.width - popW - 10));
      setAddPos({ left, top: rect.bottom + 6 });
    }
    setAddOpen(true);
  }, [addOpen]);

  const commitProfileState = useCallback(
    (next: SkinProfileState, focusNewest = false) => {
      queryClient.setQueryData(["skins-profile", next.account.id], next);
      queryClient.setQueryData<Account[]>(["accounts"], (prev) =>
        prev?.map((a) => (a.id === next.account.id ? next.account : a))
      );
      if (focusNewest && next.skins.length > 0) {
        const newest = [...next.skins].sort((a, b) =>
          b.lastUsedAt.localeCompare(a.lastUsedAt)
        )[0];
        if (newest) selectSkin(newest.id);
      }
    },
    [queryClient, selectSkin]
  );

  const applyMutation = useMutation({
    mutationFn: (skin: SkinEntry) =>
      riftApi.applySkin(skin.accountId, skin.id, skin.variant),
    onSuccess: (next) => {
      commitProfileState(next);
      pushToast(
        next.syncedFromMojang
          ? t("skinsAppliedMojangToast")
          : t("skinsAppliedToast")
      );
    },
    onError: (err) => pushToast(err, "error"),
  });

  const favoriteMutation = useMutation({
    mutationFn: (skin: SkinEntry) =>
      riftApi.updateSkin({ skinId: skin.id, isFavorite: !skin.isFavorite }),
    onSuccess: (updatedSkins) => {
      if (!accountId) return;
      queryClient.setQueryData<SkinProfileState>(
        ["skins-profile", accountId],
        (prev) => (prev ? { ...prev, skins: updatedSkins } : prev)
      );
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (skin: SkinEntry) => riftApi.deleteSkin(skin.accountId, skin.id),
    onSuccess: (updatedSkins, deleted) => {
      if (!accountId) return;
      queryClient.setQueryData<SkinProfileState>(
        ["skins-profile", accountId],
        (prev) => (prev ? { ...prev, skins: updatedSkins } : prev)
      );
      if (selectedSkinId === deleted.id) {
        selectSkin(updatedSkins[0]?.id ?? null);
      }
      setConfirmMenuDelete(false);
      pushToast(t("skinsDeletedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const importNickMutation = useMutation({
    mutationFn: (username: string) =>
      riftApi.importSkinByUsername(accountId!, username, false),
    onSuccess: (next, username) => {
      setNickInput("");
      setAddOpen(false);
      commitProfileState(next, true);
      pushToast(`${t("skinsSourceUsername")}: ${username}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleImportNickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nickInput.trim();
    if (!cleaned || !accountId || importNickMutation.isPending) return;
    importNickMutation.mutate(cleaned);
  };

  const visibleSkins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skins.filter((s) => {
      if (onlyFavorites && !s.isFavorite) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.variant.toLowerCase().includes(q)
      );
    });
  }, [skins, search, onlyFavorites]);

  const showSearch = skins.length >= 12 || search.length > 0;

  return (
    <SidebarShell>
      {/* Header */}
      <SidebarHeader
        title={t("skinsTitle")}
        count={skins.length > 0 ? skins.length : undefined}
        actions={
          <>
            {hasFavorites && (
              <SidebarIconButton
                activeTone={onlyFavorites ? "amber" : "none"}
                onClick={() => setOnlyFavorites((v) => !v)}
                title={t("skinsFilterFavorites")}
                aria-label={t("skinsFilterFavorites")}
                aria-pressed={onlyFavorites}
              >
                <Star
                  className={`w-3 h-3 ${onlyFavorites ? "fill-current" : ""}`}
                />
              </SidebarIconButton>
            )}
            <SidebarIconButton
              ref={addBtnRef}
              activeTone={addOpen ? "selected" : "none"}
              disabled={!accountId}
              onClick={toggleAddPopover}
              title={t("skinsAddBtn")}
              aria-label={t("skinsAddBtn")}
              aria-expanded={addOpen}
            >
              <Plus className="w-3.5 h-3.5" />
            </SidebarIconButton>
          </>
        }
      />

      {/* Minimal search (only when wardrobe grows large) */}
      {showSearch && (
        <SidebarSearchInput
          value={search}
          onChange={setSearch}
          placeholder={t("skinsSearchPlaceholder")}
        />
      )}

      {/* Wardrobe grid */}
      {isLoading ? (
        <div className="flex-1 grid grid-cols-2 gap-1.5 content-start animate-pulse">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-[132px] rounded-xl bg-white/[0.03] flex flex-col items-center justify-center gap-2 p-2"
            >
              <div className="w-11 h-22 rounded-lg bg-white/[0.05]" />
              <div className="h-2.5 w-12 rounded bg-white/[0.05]" />
            </div>
          ))}
        </div>
      ) : skins.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-6">
          <div className="w-10 h-10 rounded-xl bg-white/[0.04] flex items-center justify-center text-white/30 mb-2.5">
            <Shirt className="w-4.5 h-4.5" />
          </div>
          <div className="text-[12.5px] font-medium text-(color:--text-secondary)">
            {t("skinsEmptyTitle")}
          </div>
          <button
            type="button"
            disabled={!accountId}
            onClick={toggleAddPopover}
            className="mt-3.5 h-8 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-[12px] font-medium text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t("skinsAddBtn")}</span>
          </button>
        </div>
      ) : visibleSkins.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-3">
          <span className="text-[12px] text-(color:--text-muted)">
            {t("skinsNoMatches")}
          </span>
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setOnlyFavorites(false);
            }}
            className="mt-2 text-[11.5px] text-accent-text hover:underline cursor-pointer"
          >
            {t("resetFilter")}
          </button>
        </div>
      ) : (
        <ScrollArea
          className="flex-1 min-h-0"
          viewportClassName="pr-0.5"
          contentClassName="pb-1"
          fadeEdges
        >
          <div className="grid grid-cols-2 gap-1.5">
            {visibleSkins.map((skin) => {
              const isSelected = skin.id === selectedSkinId;

              return (
                <div
                  key={skin.id}
                  role="button"
                  tabIndex={0}
                  title={`${skin.name} · ${skin.variant}`}
                  onClick={() => selectSkin(skin.id)}
                  onDoubleClick={() => {
                    if (!skin.isActive && !applyMutation.isPending) {
                      applyMutation.mutate(skin);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setConfirmMenuDelete(false);
                    const { x, y } = getFixedMenuCoords(e, 184, 168);
                    setContextMenu({ skin, x, y });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectSkin(skin.id);
                    }
                  }}
                  className={`group relative pt-3 pb-2 px-1.5 flex flex-col items-center gap-1.5 ${sidebarItemClass(isSelected)}`}
                >
                  {/* Worn dot */}
                  {skin.isActive && (
                    <span
                      title={t("skinsWornBadge")}
                      className="w-1.5 h-1.5 rounded-full bg-accent-text shadow-[0_0_8px_var(--accent)] absolute top-2 left-2"
                    />
                  )}

                  {/* Favorite star (quiet on hover, pinned when favorited) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      favoriteMutation.mutate(skin);
                    }}
                    title={
                      skin.isFavorite
                        ? t("skinsUnfavorite")
                        : t("skinsFavorite")
                    }
                    aria-label={
                      skin.isFavorite
                        ? t("skinsUnfavorite")
                        : t("skinsFavorite")
                    }
                    className={`w-5 h-5 rounded-md flex items-center justify-center absolute top-1.5 right-1.5 transition-opacity cursor-pointer ${
                      skin.isFavorite
                        ? "opacity-100 text-amber-300"
                        : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-white/35 hover:text-white/80"
                    }`}
                  >
                    <Star
                      className={`w-3 h-3 ${skin.isFavorite ? "fill-current" : ""}`}
                    />
                  </button>

                  {/* Full-body skin miniature */}
                  <SkinPreviewThumb
                    textureData={skin.textureData}
                    variant={skin.variant}
                    mode="body"
                    size={44}
                    alt={skin.name}
                    className="pointer-events-none"
                  />

                  <span
                    className={`text-[11.5px] leading-tight truncate max-w-full px-0.5 ${
                      isSelected
                        ? "text-(color:--text-primary) font-medium"
                        : "text-(color:--text-secondary)"
                    }`}
                  >
                    {skin.name}
                  </span>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}

      {/* Unified "+" Add Skin popover */}
      {addOpen &&
        addPos &&
        createPortal(
          <div
            ref={addPopoverRef}
            style={{ left: addPos.left, top: addPos.top }}
            className={`fixed z-50 w-[264px] ${POPOVER_SURFACE}`}
          >
            <button
              type="button"
              onClick={() => {
                setAddOpen(false);
                triggerSkinUpload();
              }}
              className={`${MENU_ITEM} h-8.5`}
            >
              <Upload className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
              <span className="truncate">{t("skinsChooseFile")}</span>
              <span className="ml-auto text-[11px] text-(color:--text-muted)/60 shrink-0">
                {t("skinsOrDrop")}
              </span>
            </button>

            <div className={MENU_DIVIDER} />

            <div className="px-2.5 pt-1 pb-1 text-[11px] text-(color:--text-muted)">
              {t("skinsFromPlayerLabel")}
            </div>

            <form
              onSubmit={handleImportNickSubmit}
              className="px-1.5 pb-1.5 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={nickInput}
                onChange={(e) => setNickInput(e.target.value)}
                placeholder={t("skinsImportNickPlaceholder")}
                maxLength={16}
                className={`flex-1 min-w-0 ${INPUT_SM}`}
              />
              <button
                type="submit"
                disabled={
                  !accountId ||
                  nickInput.trim().length < 3 ||
                  importNickMutation.isPending
                }
                className={`${BTN_SECONDARY_SM} shrink-0`}
              >
                {importNickMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>{t("skinsImportNickBtn")}</span>
                )}
              </button>
            </form>
          </div>,
          document.body
        )}

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className={`fixed z-50 w-[184px] ${POPOVER_SURFACE}`}
          >
            {!contextMenu.skin.isActive && (
              <button
                type="button"
                onClick={() => {
                  const s = contextMenu.skin;
                  setContextMenu(null);
                  applyMutation.mutate(s);
                }}
                className={MENU_ITEM}
              >
                <Check className="w-3.5 h-3.5 text-accent-text" />
                <span>{t("skinsWear")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const s = contextMenu.skin;
                setContextMenu(null);
                favoriteMutation.mutate(s);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  contextMenu.skin.isFavorite
                    ? "text-amber-300 fill-amber-300"
                    : "text-(color:--text-muted)"
                }`}
              />
              <span>
                {contextMenu.skin.isFavorite
                  ? t("skinsUnfavorite")
                  : t("skinsFavorite")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const s = contextMenu.skin;
                setContextMenu(null);
                downloadSkinPng(s);
              }}
              className={MENU_ITEM}
            >
              <Download className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("skinsDownloadPng")}</span>
            </button>
            <div className={MENU_DIVIDER} />
            <button
              type="button"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!confirmMenuDelete) {
                  setConfirmMenuDelete(true);
                  return;
                }
                const s = contextMenu.skin;
                setContextMenu(null);
                setConfirmMenuDelete(false);
                deleteMutation.mutate(s);
              }}
              className={
                confirmMenuDelete
                  ? "w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-[12.5px] bg-red-500/22 text-red-100 transition-colors cursor-pointer text-left"
                  : MENU_ITEM_DANGER
              }
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {confirmMenuDelete ? t("skinsDeleteConfirm") : t("skinsDelete")}
              </span>
            </button>
          </div>,
          document.body
        )}
    </SidebarShell>
  );
}
