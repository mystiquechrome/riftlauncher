import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  Check,
  Download,
  Loader2,
  Plus,
  Shirt,
  Star,
  Upload,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Account, SkinEntry, SkinProfileState } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { SkinPreviewThumb } from "@/shared/ui/SkinPreviewThumb";
import { getSkinDisplayName, useSkinProfile } from "./skinProfile";
import {
  SidebarSearchInput,
  SidebarShell,
} from "@/shared/ui/SidebarPrimitives";
import {
  MENU_ITEM,
  MENU_ITEM_DANGER,
  sidebarItemClass,
} from "@/shared/ui/ui";
import { getFixedPoint } from "@/shared/zoom";

interface SkinsSidebarProps {
  activeAccount: Account | null;
}

interface ContextMenuState {
  skin: SkinEntry;
  x: number;
  y: number;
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
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [nickInput, setNickInput] = useState("");

  const menuRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const addPopoverRef = useRef<HTMLDivElement>(null);

  const accountId = activeAccount?.id ?? null;

  const { data: profileState } = useSkinProfile(activeAccount);

  const skins = profileState?.skins ?? [];
  const username = activeAccount?.username ?? "";
  const fromProfile = t("skinsFromProfile");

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

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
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
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        getSkinDisplayName(s, username, fromProfile).toLowerCase().includes(q) ||
        s.variant.toLowerCase().includes(q)
      );
    });
  }, [skins, search, username, fromProfile]);

  const showSearch = skins.length >= 12 || search.length > 0;
  const forceShowAddButton = addOpen || (Boolean(profileState) && skins.length === 0);
  const showAddButton = Boolean(accountId) && (forceShowAddButton || sidebarHovered);

  return (
    <SidebarShell
      onPointerEnter={() => setSidebarHovered(true)}
      onPointerLeave={() => setSidebarHovered(false)}
    >
      {/* Minimal search (only when wardrobe grows large) */}
      {showSearch && (
        <SidebarSearchInput
          value={search}
          onChange={setSearch}
          placeholder={t("skinsSearchPlaceholder")}
        />
      )}

      {/* Wardrobe grid */}
      {accountId && !profileState ? (
        <div className="flex-1" />
      ) : skins.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-6">
          <div className="w-10 h-10 rounded-xl bg-ink/[0.04] flex items-center justify-center text-(color:--text-subtle) mb-2.5">
            <Shirt className="w-4.5 h-4.5" />
          </div>
          <div className="text-[12.5px] font-medium text-(color:--text-secondary)">
            {t("skinsEmptyTitle")}
          </div>
          <button
            ref={addBtnRef}
            type="button"
            disabled={!accountId}
            onClick={() => setAddOpen((open) => !open)}
            title={t("skinsAddBtn")}
            aria-label={t("skinsAddBtn")}
            aria-expanded={addOpen}
            className={`mt-4 w-full max-w-[116px] min-h-[84px] rounded-xl px-2 py-3 flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
              addOpen
                ? "bg-(--bg-selected) text-(color:--text-primary)"
                : "bg-ink/[0.035] text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary)"
            }`}
          >
            <Plus className="size-5 shrink-0" />
            <span className="text-[11px] leading-tight truncate max-w-full">
              {t("skinsAddBtn")}
            </span>
          </button>
        </div>
      ) : visibleSkins.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-3">
          <span className="text-[12px] text-(color:--text-muted)">
            {t("skinsNoMatches")}
          </span>
          <button
            type="button"
            onClick={() => setSearch("")}
            className="mt-2 text-[11.5px] text-accent-text hover:underline cursor-pointer"
          >
            {t("resetFilter")}
          </button>
        </div>
      ) : (
        <ScrollArea
          className="flex-1 min-h-0 -mr-1.5"
          viewportClassName="pr-1.5"
          contentClassName="pb-1"
          trackInsetTop={4}
          trackInsetBottom={10}
          fadeEdges
        >
          <div className="grid grid-cols-2 gap-1.5">
            {visibleSkins.map((skin) => {
              const isSelected = skin.id === selectedSkinId;
              const label = getSkinDisplayName(skin, username, fromProfile);

              return (
                <div
                  key={skin.id}
                  role="button"
                  tabIndex={0}
                  title={`${label} · ${skin.variant}`}
                  aria-label={skin.isActive ? `${label} · ${t("skinsWornBadge")}` : label}
                  onClick={() => selectSkin(skin.id)}
                  onDoubleClick={() => {
                    if (!skin.isActive && !applyMutation.isPending) {
                      applyMutation.mutate(skin);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const { x, y } = getFixedPoint(e);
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
                  {skin.isActive && (
                    <Check
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-accent-text absolute top-2 left-2"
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
                    className={`w-5 h-5 rounded-[5px] flex items-center justify-center absolute top-1.5 right-1.5 transition-opacity cursor-pointer ${
                      skin.isFavorite
                        ? "opacity-100 text-tone-warn"
                        : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-(color:--text-muted)/70 hover:text-(color:--text-primary)"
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
                    alt=""
                    className="pointer-events-none"
                  />

                  <span
                    className={`text-[11.5px] leading-tight truncate max-w-full px-0.5 ${
                      isSelected
                        ? "text-(color:--text-primary) font-medium"
                        : "text-(color:--text-secondary)"
                    }`}
                  >
                    {label}
                  </span>
                </div>
              );
            })}

            {/* Add skin grid tile — matches skin card rectangle */}
            <button
              ref={addBtnRef}
              type="button"
              data-visible={showAddButton ? "true" : "false"}
              disabled={!accountId}
              onClick={() => setAddOpen((open) => !open)}
              title={t("skinsAddBtn")}
              aria-label={t("skinsAddBtn")}
              aria-expanded={addOpen}
              style={
                showAddButton
                  ? { opacity: 1, transform: "translate3d(0, 0, 0)" }
                  : { opacity: 0, transform: "translate3d(0, 4px, 0)" }
              }
              className={`min-h-[82px] rounded-xl px-1.5 py-2.5 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-[opacity,transform,background-color,color] duration-150 ease-out motion-reduce:transition-none motion-reduce:transform-none focus-visible:opacity-100! focus-visible:translate-y-0! focus-visible:pointer-events-auto! disabled:pointer-events-none ${
                showAddButton ? "pointer-events-auto" : "pointer-events-none"
              } ${
                addOpen
                  ? "bg-(--bg-selected) text-(color:--text-primary)"
                  : "bg-ink/[0.03] text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary)"
              }`}
            >
              <Plus className="size-5 shrink-0" />
              <span className="text-[11px] leading-tight truncate max-w-full">
                {t("skinsAddBtn")}
              </span>
            </button>
          </div>
        </ScrollArea>
      )}

      {/* Unified "+" Add Skin popover */}
      {addOpen &&
        createPortal(
          <FixedMenu
            ref={addPopoverRef}
            anchorRef={addBtnRef}
            align="left"
            role="group"
            className="z-50 w-[248px] max-w-full"
          >
            <button
              type="button"
              onClick={() => {
                setAddOpen(false);
                triggerSkinUpload();
              }}
              className={`${MENU_ITEM} h-8.5`}
            >
              <Upload className="text-(color:--text-muted) shrink-0" />
              <span>{t("skinsChooseFile")}</span>
              <span className="ml-auto text-[11px] text-(color:--text-muted)/60 shrink-0">
                {t("skinsOrDrop")}
              </span>
            </button>

            <div className="px-2.5 pt-1 pb-1 text-[11px] text-(color:--text-muted)">
              {t("skinsFromPlayerLabel")}
            </div>

            <form
              onSubmit={handleImportNickSubmit}
              className="pt-0.5 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={nickInput}
                onChange={(e) => setNickInput(e.target.value)}
                placeholder={t("skinsImportNickPlaceholder")}
                maxLength={16}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors"
              />
              <button
                type="submit"
                disabled={
                  !accountId ||
                  nickInput.trim().length < 3 ||
                  importNickMutation.isPending
                }
                className="h-8 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none shrink-0"
              >
                {importNickMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>{t("skinsImportNickBtn")}</span>
                )}
              </button>
            </form>
          </FixedMenu>,
          document.body
        )}

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <FixedMenu ref={menuRef} point={contextMenu}>
            {!contextMenu.skin.isActive && (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  const s = contextMenu.skin;
                  setContextMenu(null);
                  applyMutation.mutate(s);
                }}
                className={MENU_ITEM}
              >
                <Check className="text-(color:--text-muted)" />
                <span>{t("skinsWear")}</span>
              </button>
            )}
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const s = contextMenu.skin;
                setContextMenu(null);
                favoriteMutation.mutate(s);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={
                  contextMenu.skin.isFavorite
                    ? "text-tone-warn fill-current"
                    : "text-(color:--text-muted)"
                }
              />
              <span>
                {contextMenu.skin.isFavorite
                  ? t("skinsUnfavorite")
                  : t("skinsFavorite")}
              </span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const s = contextMenu.skin;
                setContextMenu(null);
                downloadSkinPng(s);
              }}
              className={MENU_ITEM}
            >
              <Download className="text-(color:--text-muted)" />
              <span>{t("skinsDownloadPng")}</span>
            </button>
            <ConfirmMorphMenuItem
              role="menuitem"
              onConfirm={() => {
                const s = contextMenu.skin;
                setContextMenu(null);
                deleteMutation.mutate(s);
              }}
              disabled={deleteMutation.isPending}
              label={t("skinsDelete")}
              confirmLabel={t("skinsDeleteConfirm")}
              icon={<MenuIcon.Trash2 />}
              className={MENU_ITEM_DANGER}
            />
          </FixedMenu>,
          document.body
        )}
    </SidebarShell>
  );
}
