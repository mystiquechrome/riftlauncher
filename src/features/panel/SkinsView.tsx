import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import * as MenuIcon from "@/shared/ui/menuIcons";
import {
  Check,
  Download,
  Loader2,
  Minus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Star,
  Upload,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import type {
  Account,
  MinecraftCape,
  SkinEntry,
  SkinProfileState,
  SkinVariant,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { SkinViewer3D, type SkinViewerCamera, type SkinViewerPose } from "@/shared/ui/SkinViewer3D";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { getSkinDisplayName, useSkinProfile } from "./skinProfile";
import {
  BTN_PRIMARY,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MENU_SURFACE,
  POPOVER_SURFACE,
  segmentTabClass,
} from "@/shared/ui/ui";

const SKIN_CONTROL_BTN =
  "h-9 px-3 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

const SKIN_ICON_BTN =
  "w-9 h-9 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:pointer-events-none";

const SKIN_ICON_BTN_SM =
  "w-8 h-8 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:pointer-events-none";

interface SkinsViewProps {
  activeAccount: Account | null;
}

type OpenPopover = "cape" | "more" | null;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read PNG file"));
    reader.readAsDataURL(file);
  });
}

function CapeThumbnail({ cape }: { cape: MinecraftCape }) {
  const [thumb, setThumb] = useState<string | null>(null);

  useEffect(() => {
    const src = cape.textureData ?? cape.url;
    if (!src) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 40;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 1, 1, 10, 16, 0, 0, 40, 64);
        setThumb(canvas.toDataURL("image/png"));
      } catch {
        setThumb(null);
      }
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [cape.textureData, cape.url]);

  if (!thumb) {
    return (
      <div className="w-5 h-8 rounded-[3px] bg-ink/[0.06] shrink-0" />
    );
  }
  return (
    <img
      src={thumb}
      alt={cape.alias}
      style={{ imageRendering: "pixelated" }}
      className="w-5 h-8 rounded-[3px] object-cover shrink-0"
    />
  );
}

export function SkinsView({ activeAccount }: SkinsViewProps) {
  const { t } = useT();
  const selectedSkinId = useLauncherStore((s) => s.selectedSkinId);
  const selectSkin = useLauncherStore((s) => s.selectSkin);
  const skinAddTrigger = useLauncherStore((s) => s.skinAddTrigger);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastHandledTriggerRef = useRef(skinAddTrigger);
  const topRightControlsRef = useRef<HTMLDivElement>(null);

  const [pose, setPose] = useState<SkinViewerPose>("idle");
  const [showOuterLayer, setShowOuterLayer] = useState(true);
  const cameraRef = useRef<SkinViewerCamera>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [renaming, setRenaming] = useState(false);

  // Editable draft controls for the currently previewed skin
  const [draftName, setDraftName] = useState("");
  const [draftVariant, setDraftVariant] = useState<SkinVariant>("classic");

  const accountId = activeAccount?.id ?? null;

  const {
    data: profileState,
    isFetching: isSyncingQuery,
    isError: profileError,
    refetch: refetchProfile,
  } = useSkinProfile(activeAccount);
  const waitingForProfile = Boolean(accountId && !profileState && isSyncingQuery);
  const [showLoading, setShowLoading] = useState(false);

  useEffect(() => {
    setShowLoading(false);
    if (!waitingForProfile) return;
    const timer = window.setTimeout(() => setShowLoading(true), 500);
    return () => window.clearTimeout(timer);
  }, [accountId, waitingForProfile]);

  const skins = profileState?.skins ?? [];
  const capes = profileState?.capes ?? [];

  const selectedSkin: SkinEntry | null = useMemo(() => {
    if (skins.length === 0) return null;
    return (
      skins.find((s) => s.id === selectedSkinId) ??
      skins.find((s) => s.isActive) ??
      skins[0]
    );
  }, [skins, selectedSkinId]);

  const activeCape = useMemo(
    () => capes.find((c) => c.isActive) ?? null,
    [capes]
  );

  // Sync the controls and rig before painting the newly selected skin.
  useLayoutEffect(() => {
    if (selectedSkin) {
      setDraftName(selectedSkin.name);
      setDraftVariant(selectedSkin.variant);
    } else {
      setDraftName("");
      setDraftVariant("classic");
    }
    setRenaming(false);
  }, [selectedSkin?.id, selectedSkin?.name, selectedSkin?.variant]);

  // Dismiss top-right popovers on outside click / Escape
  useEffect(() => {
    if (!openPopover) return;
    const onDown = (e: MouseEvent) => {
      if (!topRightControlsRef.current?.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPopover(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openPopover]);

  const commitProfileState = useCallback(
    (
      next: SkinProfileState,
      focusMode: "none" | "active" | "newest" = "none"
    ) => {
      queryClient.setQueryData(["skins-profile", next.account.id], next);
      queryClient.setQueryData<Account[]>(["accounts"], (prev) =>
        prev?.map((a) => (a.id === next.account.id ? next.account : a))
      );
      if (focusMode !== "none" && next.skins.length > 0) {
        if (focusMode === "active") {
          const active = next.skins.find((s) => s.isActive);
          if (active) {
            selectSkin(active.id);
            return;
          }
        }
        const newest = [...next.skins].sort((a, b) =>
          b.lastUsedAt.localeCompare(a.lastUsedAt)
        )[0];
        if (newest) selectSkin(newest.id);
      }
    },
    [queryClient, selectSkin]
  );

  const syncMutation = useMutation({
    mutationFn: () => riftApi.syncAccountSkins(accountId!),
    onSuccess: (next) => {
      commitProfileState(next);
      if (next.syncedFromMojang) {
        pushToast(t("skinsSyncedToast"));
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const uploadMutation = useMutation({
    mutationFn: riftApi.uploadSkin,
    onSuccess: (next) => {
      commitProfileState(next, "active");
      pushToast(
        next.syncedFromMojang
          ? t("skinsAppliedMojangToast")
          : t("skinsAppliedToast")
      );
    },
    onError: (err) => pushToast(err, "error"),
  });

  const applyMutation = useMutation({
    mutationFn: ({
      skinId,
      variant,
    }: {
      skinId: string;
      variant: SkinVariant;
    }) => riftApi.applySkin(accountId!, skinId, variant),
    onSuccess: (next) => {
      commitProfileState(next, "active");
      pushToast(
        next.syncedFromMojang
          ? t("skinsAppliedMojangToast")
          : t("skinsAppliedToast")
      );
    },
    onError: (err) => pushToast(err, "error"),
  });

  const updateMetaMutation = useMutation({
    mutationFn: riftApi.updateSkin,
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
    mutationFn: (skinId: string) => riftApi.deleteSkin(accountId!, skinId),
    onSuccess: (updatedSkins, deletedId) => {
      if (!accountId) return;
      queryClient.setQueryData<SkinProfileState>(
        ["skins-profile", accountId],
        (prev) => (prev ? { ...prev, skins: updatedSkins } : prev)
      );
      if (selectedSkinId === deletedId) {
        selectSkin(updatedSkins[0]?.id ?? null);
      }
      setOpenPopover(null);
      pushToast(t("skinsDeletedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const resetMutation = useMutation({
    mutationFn: () => riftApi.resetActiveSkin(accountId!),
    onSuccess: (next) => {
      setOpenPopover(null);
      commitProfileState(next);
      pushToast(t("skinsResetToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const capeMutation = useMutation({
    mutationFn: (capeId: string | null) =>
      riftApi.setActiveCape(accountId!, capeId),
    onSuccess: (next, capeId) => {
      commitProfileState(next);
      setOpenPopover(null);
      pushToast(capeId ? t("skinsCapeAppliedToast") : t("skinsCapeHiddenToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const uploadPngPath = useCallback(
    (filePath: string) => {
      if (!accountId) return;
      if (!filePath.toLowerCase().endsWith(".png")) {
        pushToast(t("skinsInvalidFile"), "error");
        return;
      }
      uploadMutation.mutate({
        accountId,
        variant: draftVariant,
        filePath,
        applyNow: true,
      });
    },
    [accountId, draftVariant, pushToast, t, uploadMutation]
  );

  const uploadPngFile = useCallback(
    async (file: File) => {
      if (!accountId) return;
      if (
        !file.name.toLowerCase().endsWith(".png") &&
        file.type !== "image/png"
      ) {
        pushToast(t("skinsInvalidFile"), "error");
        return;
      }
      try {
        const dataUrl = await fileToDataUrl(file);
        const cleanName = file.name.replace(/\.png$/i, "").trim();
        uploadMutation.mutate({
          accountId,
          name: cleanName || undefined,
          variant: draftVariant,
          pngBase64: dataUrl,
          applyNow: true,
        });
      } catch (err) {
        pushToast(err, "error");
      }
    },
    [accountId, draftVariant, pushToast, t, uploadMutation]
  );

  const handlePickSkinFile = useCallback(async () => {
    if (!accountId || uploadMutation.isPending) return;
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const picked = await riftApi.pickSkinFile();
      if (picked) {
        uploadPngPath(picked);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  }, [accountId, pushToast, uploadMutation.isPending, uploadPngPath]);

  // Listen to sidebar "+" file picker trigger
  useEffect(() => {
    if (skinAddTrigger === lastHandledTriggerRef.current) return;
    lastHandledTriggerRef.current = skinAddTrigger;
    void handlePickSkinFile();
  }, [skinAddTrigger, handlePickSkinFile]);

  // Native Tauri drag-and-drop listener for .png skins
  useEffect(() => {
    if (!isTauriRuntime() || !accountId) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setIsDraggingFile(true);
        } else if (event.payload.type === "leave") {
          setIsDraggingFile(false);
        } else if (event.payload.type === "drop") {
          setIsDraggingFile(false);
          const pngPath = event.payload.paths.find((p) =>
            p.toLowerCase().endsWith(".png")
          );
          if (pngPath) {
            uploadPngPath(pngPath);
          } else if (event.payload.paths.length > 0) {
            pushToast(t("skinsInvalidFile"), "error");
          }
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [accountId, pushToast, t, uploadPngPath]);

  const handleCommitName = () => {
    const trimmed = draftName.trim();
    if (!selectedSkin || !trimmed) return;
    setRenaming(false);
    setOpenPopover(null);
    if (trimmed !== selectedSkin.name) {
      updateMetaMutation.mutate({
        skinId: selectedSkin.id,
        name: trimmed,
      });
    }
  };

  const handleDownloadPng = () => {
    if (!selectedSkin?.textureData) return;
    const a = document.createElement("a");
    a.href = selectedSkin.textureData;
    a.download = `${selectedSkin.name.replace(/[^a-zA-Z0-9_-]+/g, "_") || "skin"}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setOpenPopover(null);
  };

  const isBusy =
    uploadMutation.isPending ||
    applyMutation.isPending ||
    resetMutation.isPending ||
    capeMutation.isPending;

  const isMicrosoft = activeAccount?.kind === "microsoft";
  const isSyncing = syncMutation.isPending || isSyncingQuery;
  const previewTexture =
    selectedSkin?.textureData || activeAccount?.skinUrl || null;
  const canPreview = Boolean(accountId && profileState);
  const variantChangedOnActive =
    Boolean(selectedSkin?.isActive) &&
    selectedSkin?.variant !== draftVariant;

  const togglePopover = (next: Exclude<OpenPopover, null>) => {
    setRenaming(false);
    setOpenPopover((prev) => (prev === next ? null : next));
  };

  return (
    <div
      className="relative h-full min-h-0 rounded-2xl bg-(--bg-recessed) overflow-hidden flex flex-col [container-type:size]"
      onDragOver={(e) => {
        if (!isTauriRuntime()) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (
          !isTauriRuntime() &&
          !e.currentTarget.contains(e.relatedTarget as Node)
        ) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void uploadPngFile(file);
      }}
    >
      {canPreview && profileError && !isSyncing && (
        <span role="status" className="absolute top-4.5 left-3 z-10 text-[12px] text-(color:--text-muted)">
          {t("skinsLoadFailed")}
        </span>
      )}
      <div ref={topRightControlsRef} className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
        {selectedSkin ? (
          !(selectedSkin.isActive && !variantChangedOnActive) && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                applyMutation.mutate({
                  skinId: selectedSkin.id,
                  variant: draftVariant,
                })
              }
              className={BTN_PRIMARY}
            >
              {applyMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : variantChangedOnActive ? (
                <RefreshCw className="w-3.5 h-3.5" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {applyMutation.isPending
                  ? t("skinsApplying")
                  : variantChangedOnActive
                    ? t("skinsUpdateModel")
                    : t("skinsWear")}
              </span>
            </button>
          )
        ) : profileState ? (
          <button
            type="button"
            disabled={!accountId || uploadMutation.isPending}
            onClick={() => void handlePickSkinFile()}
            className={BTN_PRIMARY}
          >
            {uploadMutation.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{t("skinsUploadPng")}</span>
          </button>
        ) : null}

        {isMicrosoft && capes.length > 0 && (
          <div className="relative">
            <button
              type="button"
              disabled={capeMutation.isPending}
              onClick={() => togglePopover("cape")}
              title={t("skinsCapesHeading")}
              aria-expanded={openPopover === "cape"}
              className={`${SKIN_CONTROL_BTN} ${
                openPopover === "cape" ? "bg-(--bg-selected) text-(color:--text-primary)" : ""
              }`}
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden @[520px]:inline truncate max-w-[110px]">
                {activeCape ? activeCape.alias : t("skinsCapeNoneShort")}
              </span>
            </button>

            {openPopover === "cape" && (
              <div className={`absolute top-10.5 right-0 z-30 w-[248px] max-w-[calc(100cqw-16px)] ${POPOVER_SURFACE}`}>
                <div className="px-2 pt-1 pb-1.5 text-[11px] text-(color:--text-muted)">
                  {t("skinsCapeShort")}
                </div>
                <div className="grid grid-cols-4 gap-1 max-h-[min(240px,calc(100cqh-6rem))] overflow-y-auto rift-scroll-viewport">
                  <button
                    type="button"
                    disabled={capeMutation.isPending}
                    onClick={() => {
                      if (activeCape) capeMutation.mutate(null);
                      else setOpenPopover(null);
                    }}
                    className={`rounded-lg py-2 px-1 flex flex-col items-center gap-1.5 text-[11px] transition-colors cursor-pointer ${
                      !activeCape
                        ? "bg-ink/[0.09] text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:bg-ink/[0.05]"
                    }`}
                  >
                    <span className="w-5 h-8 rounded-[3px] bg-ink/[0.06] shrink-0" />
                    <span className="truncate max-w-full">
                      {t("skinsCapeNoneShort")}
                    </span>
                  </button>

                  {capes.map((cape) => (
                    <button
                      key={cape.id}
                      type="button"
                      disabled={capeMutation.isPending}
                      onClick={() => {
                        if (!cape.isActive) capeMutation.mutate(cape.id);
                        else setOpenPopover(null);
                      }}
                      title={cape.alias}
                      className={`rounded-lg py-2 px-1 flex flex-col items-center gap-1.5 text-[11px] transition-colors cursor-pointer ${
                        cape.isActive
                          ? "bg-ink/[0.09] text-(color:--text-primary)"
                          : "text-(color:--text-secondary) hover:bg-ink/[0.05]"
                      }`}
                    >
                      <CapeThumbnail cape={cape} />
                      <span className="truncate max-w-full">{cape.alias}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {isMicrosoft && (
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => syncMutation.mutate()}
            title={t("skinsSyncMojang")}
            aria-label={t("skinsSyncMojang")}
            className={`${SKIN_ICON_BTN} hidden @[560px]:inline-flex`}
          >
            <RefreshCw
              className={`w-4 h-4 ${isSyncing ? "animate-spin text-tone-info" : ""}`}
            />
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover("more")}
            title={t("skinsMore")}
            aria-label={t("skinsMore")}
            aria-expanded={openPopover === "more"}
            className={`${SKIN_ICON_BTN} ${
              openPopover === "more" ? "bg-(--bg-selected) text-(color:--text-primary)" : ""
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {openPopover === "more" && (
            <div className={`absolute top-10.5 right-0 z-30 max-w-[calc(100cqw-16px)] max-h-[calc(100cqh-4rem)] overflow-y-auto rift-scroll-viewport ${MENU_SURFACE}`}>
              {selectedSkin && (
                <>
                  {renaming ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(event) => {
                        event.preventDefault();
                        handleCommitName();
                      }}
                    >
                      <input
                        autoFocus
                        aria-label={t("skinsRename")}
                        placeholder={t("skinsNamePlaceholder")}
                        value={draftName}
                        maxLength={48}
                        spellCheck={false}
                        onChange={(event) => setDraftName(event.target.value)}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={!draftName.trim()}
                        aria-label={t("save")}
                        title={t("save")}
                        className="w-8 h-8 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:pointer-events-none"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const label = getSkinDisplayName(
                          selectedSkin,
                          activeAccount?.username ?? "",
                          t("skinsFromProfile")
                        );
                        setDraftName(label === selectedSkin.name ? label : "");
                        setRenaming(true);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.Pencil className="text-(color:--text-muted) shrink-0" />
                      <span>{t("skinsRename")}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      updateMetaMutation.mutate({
                        skinId: selectedSkin.id,
                        isFavorite: !selectedSkin.isFavorite,
                      });
                    }}
                    className={MENU_ITEM}
                  >
                    <Star
                      className={`shrink-0 ${
                        selectedSkin.isFavorite
                          ? "text-tone-warn fill-current"
                          : "text-(color:--text-muted)"
                      }`}
                    />
                    <span>
                      {selectedSkin.isFavorite
                        ? t("skinsUnfavorite")
                        : t("skinsFavorite")}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!selectedSkin.textureData}
                    onClick={handleDownloadPng}
                    className={MENU_ITEM}
                  >
                    <Download className="text-(color:--text-muted) shrink-0" />
                    <span>{t("skinsDownloadPng")}</span>
                  </button>

                  <ConfirmMorphMenuItem
                    onConfirm={() => deleteMutation.mutate(selectedSkin.id)}
                    disabled={deleteMutation.isPending}
                    label={t("skinsDelete")}
                    confirmLabel={t("skinsDeleteConfirm")}
                    icon={<MenuIcon.Trash2 />}
                    className={MENU_ITEM_DANGER}
                  />

                </>
              )}

              {/* View controls */}
              <div className="px-2.5 pt-1 pb-1 text-[11px] text-(color:--text-muted)">
                {t("skinsViewSection")}
              </div>

              <div className="pb-1">
                <div className="w-full grid grid-cols-3 items-center p-0.5 rounded-lg bg-(--bg-recessed)">
                  {(
                    [
                      { id: "idle", label: t("skinsPoseIdle") },
                      { id: "walk", label: t("skinsPoseWalk") },
                      { id: "spin", label: t("skinsPoseSpin") },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPose(item.id)}
                      className={`h-6.5 px-2 text-[11.5px] leading-none rounded-[4px] font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
                        pose === item.id
                          ? "bg-(--bg-selected) text-(color:--text-primary) shadow-[inset_0_1px_0_var(--bevel-subtle)]"
                          : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowOuterLayer((v) => !v)}
                className={MENU_ITEM}
              >
                <MenuIcon.Layers className="text-(color:--text-muted) shrink-0" />
                <span>{t("skinsOuterLayer")}</span>
                <span className="ml-auto text-[11.5px] text-(color:--text-muted)/70">
                  {showOuterLayer ? t("skinsOn") : t("skinsOff")}
                </span>
              </button>

              {(isMicrosoft || activeAccount?.skinUrl) && (
                <>

                  {isMicrosoft && (
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => {
                        setOpenPopover(null);
                        syncMutation.mutate();
                      }}
                      className={MENU_ITEM}
                    >
                      <RefreshCw
                        className={`text-(color:--text-muted) shrink-0 ${
                          isSyncing ? "animate-spin" : ""
                        }`}
                      />
                      <span>{t("skinsSyncMojang")}</span>
                    </button>
                  )}

                  {activeAccount?.skinUrl && (
                    <ConfirmMorphMenuItem
                      onConfirm={() => resetMutation.mutate()}
                      disabled={resetMutation.isPending}
                      label={t("skinsReset")}
                      confirmLabel={t("skinsResetConfirm")}
                      icon={<RotateCcw className="text-(color:--text-muted) shrink-0" />}
                      className={MENU_ITEM}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".png,image/png"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploadPngFile(file);
        }}
      />

      {/* Drag-and-drop PNG overlay */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-40 rounded-2xl bg-(--bg-panel)/88 backdrop-blur-sm border-2 border-dashed border-accent/65 flex flex-col items-center justify-center gap-2.5 pointer-events-none view-enter">
          <div className="w-12 h-12 rounded-2xl bg-accent/15 text-accent-text flex items-center justify-center">
            <Upload className="w-5 h-5" />
          </div>
          <div className="text-[14px] font-medium text-(color:--text-primary)">
            {t("skinsDropHint")}
          </div>
        </div>
      )}

      {/* Subtle studio lighting aura */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 56% 52% at 50% 50%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 72%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 light:opacity-25"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 54% 26% at 50% 96%, rgba(0, 0, 0, 0.36), transparent 78%)",
        }}
      />

      <div className="relative flex-1 min-h-0 w-full h-full">
        {canPreview && (
          <SkinViewer3D
            key={accountId}
            ref={cameraRef}
            skinSource={previewTexture}
            capeSource={activeCape?.textureData ?? activeCape?.url ?? null}
            variant={draftVariant}
            pose={pose}
            showOuterLayer={showOuterLayer}
            label={t("skinsPreview")}
            controlsHint={t("skinsDragHint")}
          />
        )}

        {!canPreview && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-[13px] text-(color:--text-muted)">
            <span role="status">
              {waitingForProfile && showLoading
                ? t("skinsLoading")
                : profileError && !isSyncing ? t("skinsLoadFailed") : ""}
            </span>
            {profileError && !isSyncing && (
              <button
                type="button"
                className={SKIN_CONTROL_BTN}
                onClick={() => void refetchProfile()}
              >
                {t("skinsRetry")}
              </button>
            )}
          </div>
        )}
      </div>

      {canPreview && (
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
          <div role="group" aria-label={t("skinsModelLabel")} className="pointer-events-auto inline-flex items-center p-0.5 rounded-xl bg-(--bg-recessed)">
            {(["classic", "slim"] as const).map((v) => {
              const active = draftVariant === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setDraftVariant(v);
                    if (selectedSkin && !selectedSkin.isActive) {
                      updateMetaMutation.mutate({
                        skinId: selectedSkin.id,
                        variant: v,
                      });
                    }
                  }}
                  aria-pressed={active}
                  className={segmentTabClass(active, "sm")}
                >
                  {v === "classic"
                    ? t("skinsVariantClassic")
                    : t("skinsVariantSlim")}
                </button>
              );
            })}
          </div>
          <div className="pointer-events-auto flex items-center gap-1" role="group" aria-label={t("skinsViewSection")}>
            <button
              type="button"
              className={SKIN_ICON_BTN_SM}
              title={t("skinsZoomOut")}
              aria-label={t("skinsZoomOut")}
              onClick={() => cameraRef.current?.zoomBy(1 / 1.1)}
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              className={SKIN_ICON_BTN_SM}
              title={t("skinsZoomIn")}
              aria-label={t("skinsZoomIn")}
              onClick={() => cameraRef.current?.zoomBy(1.1)}
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              className={SKIN_ICON_BTN_SM}
              title={t("skinsResetCamera")}
              aria-label={t("skinsResetCamera")}
              onClick={() => cameraRef.current?.reset()}
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
