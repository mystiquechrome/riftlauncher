import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Check,
  Download,
  Layers,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Shield,
  Star,
  Trash2,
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
import { SkinViewer3D, type SkinViewerPose } from "@/shared/ui/SkinViewer3D";
import { SkinPreviewThumb } from "@/shared/ui/SkinPreviewThumb";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  POPOVER_SURFACE,
  SEGMENT_TRACK,
  SEGMENT_TRACK_SURFACE,
  segmentTabClass,
} from "@/shared/ui/ui";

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
      <div className="w-5 h-8 rounded-[3px] bg-white/[0.06] border border-white/[0.08] shrink-0" />
    );
  }
  return (
    <img
      src={thumb}
      alt={cape.alias}
      style={{ imageRendering: "pixelated" }}
      className="w-5 h-8 rounded-[3px] object-cover border border-white/[0.10] shrink-0"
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
  const [cameraResetTick, setCameraResetTick] = useState(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // Editable draft controls for the currently previewed skin
  const [draftName, setDraftName] = useState("");
  const [draftVariant, setDraftVariant] = useState<SkinVariant>("classic");

  const accountId = activeAccount?.id ?? null;

  const {
    data: profileState,
    isPending: profilePending,
    isFetching: isSyncingQuery,
  } = useQuery({
    queryKey: ["skins-profile", accountId],
    queryFn: () => riftApi.syncAccountSkins(accountId!),
    enabled: Boolean(accountId),
    networkMode: "always",
    staleTime: 1000 * 60 * 5,
  });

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
    setConfirmDelete(false);
    setConfirmReset(false);
  }, [selectedSkin?.id, selectedSkin?.name, selectedSkin?.variant]);

  // Dismiss top-right popovers on outside click / Escape
  useEffect(() => {
    if (!openPopover) return;
    const onDown = (e: MouseEvent) => {
      if (!topRightControlsRef.current?.contains(e.target as Node)) {
        setOpenPopover(null);
        setConfirmDelete(false);
        setConfirmReset(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPopover(null);
        setConfirmDelete(false);
        setConfirmReset(false);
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
      setConfirmDelete(false);
      setOpenPopover(null);
      pushToast(t("skinsDeletedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const resetMutation = useMutation({
    mutationFn: () => riftApi.resetActiveSkin(accountId!),
    onSuccess: (next) => {
      setConfirmReset(false);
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
    if (!selectedSkin) return;
    const trimmed = draftName.trim();
    if (!trimmed) {
      setDraftName(selectedSkin.name);
      return;
    }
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
  const previewTexture = profilePending ? null :
    selectedSkin?.textureData ?? activeAccount?.skinUrl ?? null;
  const variantChangedOnActive =
    Boolean(selectedSkin?.isActive) &&
    selectedSkin?.variant !== draftVariant;

  const togglePopover = (next: Exclude<OpenPopover, null>) => {
    setConfirmDelete(false);
    setConfirmReset(false);
    setOpenPopover((prev) => (prev === next ? null : next));
  };

  return (
    <div className="h-full flex flex-col">
      <PanelHeader
        leading={
          previewTexture ? (
            <SkinPreviewThumb
              textureData={previewTexture}
              variant={draftVariant}
              mode="head"
              size={44}
              alt={selectedSkin?.name ?? activeAccount?.username ?? t("skinsTitle")}
              className="rounded-xl border border-(--border-subtle)"
            />
          ) : undefined
        }
        title={selectedSkin?.name ?? t(profilePending ? "skinsTitle" : "skinsDefaultName")}
        titleBadge={
          selectedSkin?.isActive ? (
            <span className="h-5 px-2 rounded-md bg-accent/14 border border-accent/30 text-accent-text text-[11px] font-medium inline-flex items-center gap-1 shrink-0">
              <Check className="w-3 h-3" />
              <span>{t("skinsWornBadge")}</span>
            </span>
          ) : undefined
        }
        subtitle={
          activeAccount ? (
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isMicrosoft
                    ? "bg-accent-text shadow-[0_0_8px_var(--accent)]"
                    : "bg-(color:--text-muted)/50"
                }`}
              />
              <span className="truncate">{activeAccount.username}</span>
              <span className="text-(color:--text-muted)/50">·</span>
              <span className="text-(color:--text-muted)/75">
                {isMicrosoft ? "Mojang" : t("offline")}
              </span>
            </span>
          ) : (
            t("skinsTitle")
          )
        }
        actions={
          <div ref={topRightControlsRef} className="flex items-center gap-1.5">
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
            ) : (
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
            )}

            {isMicrosoft && capes.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  disabled={capeMutation.isPending}
                  onClick={() => togglePopover("cape")}
                  title={t("skinsCapesHeading")}
                  aria-expanded={openPopover === "cape"}
                  className={`${BTN_SECONDARY} ${
                    openPopover === "cape" ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary)" : ""
                  }`}
                >
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[110px]">
                    {activeCape ? activeCape.alias : t("skinsCapeNoneShort")}
                  </span>
                </button>

                {openPopover === "cape" && (
                  <div className={`absolute top-10.5 right-0 z-30 w-[248px] p-1.5 ${POPOVER_SURFACE}`}>
                    <div className="px-2 pt-1 pb-1.5 text-[11px] text-(color:--text-muted)">
                      {t("skinsCapeShort")}
                    </div>
                    <div className="grid grid-cols-4 gap-1 max-h-[240px] overflow-y-auto rift-scroll-viewport">
                      <button
                        type="button"
                        disabled={capeMutation.isPending}
                        onClick={() => {
                          if (activeCape) capeMutation.mutate(null);
                          else setOpenPopover(null);
                        }}
                        className={`rounded-lg py-2 px-1 flex flex-col items-center gap-1.5 text-[11px] border transition-colors cursor-pointer ${
                          !activeCape
                            ? "border-accent/45 bg-white/[0.05] text-(color:--text-primary)"
                            : "border-transparent text-(color:--text-secondary) hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="w-5 h-8 rounded-[3px] border border-dashed border-white/20 shrink-0" />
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
                          className={`rounded-lg py-2 px-1 flex flex-col items-center gap-1.5 text-[11px] border transition-colors cursor-pointer ${
                            cape.isActive
                              ? "border-accent/45 bg-white/[0.05] text-(color:--text-primary)"
                              : "border-transparent text-(color:--text-secondary) hover:bg-white/[0.05]"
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
                className={BTN_ICON}
              >
                <RefreshCw
                  className={`w-4 h-4 ${isSyncing ? "animate-spin text-accent-text" : ""}`}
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
                className={`${BTN_ICON} ${
                  openPopover === "more" ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary)" : ""
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {openPopover === "more" && (
                <div className={`absolute top-10.5 right-0 z-30 w-[232px] ${POPOVER_SURFACE}`}>
                  {selectedSkin && (
                    <>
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
                          className={`w-3.5 h-3.5 shrink-0 ${
                            selectedSkin.isFavorite
                              ? "text-amber-300 fill-amber-300"
                              : "text-(color:--text-muted)"
                          }`}
                        />
                        <span className="truncate">
                          {selectedSkin.isFavorite
                            ? t("skinsUnfavorite")
                            : t("skinsFavorite")}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={!selectedSkin.textureData}
                        onClick={handleDownloadPng}
                        className={`${MENU_ITEM} disabled:opacity-40`}
                      >
                        <Download className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                        <span className="truncate">{t("skinsDownloadPng")}</span>
                      </button>

                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (!confirmDelete) {
                            setConfirmDelete(true);
                            return;
                          }
                          deleteMutation.mutate(selectedSkin.id);
                        }}
                        className={
                          confirmDelete
                            ? "w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-[12.5px] bg-red-500/22 text-red-100 transition-colors cursor-pointer text-left"
                            : MENU_ITEM_DANGER
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {confirmDelete
                            ? t("skinsDeleteConfirm")
                            : t("skinsDelete")}
                        </span>
                      </button>

                      <div className={MENU_DIVIDER} />
                    </>
                  )}

                  {/* View controls */}
                  <div className="px-2.5 pt-1 pb-1 text-[11px] text-(color:--text-muted)">
                    {t("skinsViewSection")}
                  </div>

                  <div className="px-1.5 pb-1.5">
                    <div className={`w-full grid grid-cols-3 items-center ${SEGMENT_TRACK_SURFACE}`}>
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
                          className={segmentTabClass(pose === item.id, "sm")}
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
                    <Layers className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                    <span className="truncate">{t("skinsOuterLayer")}</span>
                    <span className="ml-auto text-[11.5px] text-(color:--text-muted)/70">
                      {showOuterLayer ? t("skinsOn") : t("skinsOff")}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCameraResetTick((n) => n + 1);
                      setOpenPopover(null);
                    }}
                    className={MENU_ITEM}
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                    <span className="truncate">{t("skinsResetCamera")}</span>
                  </button>

                  {(isMicrosoft || activeAccount?.skinUrl) && (
                    <>
                      <div className={MENU_DIVIDER} />

                      {isMicrosoft && (
                        <button
                          type="button"
                          disabled={isSyncing}
                          onClick={() => {
                            setOpenPopover(null);
                            syncMutation.mutate();
                          }}
                          className={`${MENU_ITEM} disabled:opacity-45`}
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 text-(color:--text-muted) shrink-0 ${
                              isSyncing ? "animate-spin" : ""
                            }`}
                          />
                          <span className="truncate">{t("skinsSyncMojang")}</span>
                        </button>
                      )}

                      {activeAccount?.skinUrl && (
                        <button
                          type="button"
                          disabled={resetMutation.isPending}
                          onClick={() => {
                            if (!confirmReset) {
                              setConfirmReset(true);
                              return;
                            }
                            resetMutation.mutate();
                          }}
                          className={
                            confirmReset
                              ? "w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-[12.5px] bg-red-500/22 text-red-100 transition-colors cursor-pointer text-left"
                              : MENU_ITEM
                          }
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                          <span className="truncate">
                            {confirmReset
                              ? t("skinsResetConfirm")
                              : t("skinsReset")}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        }
      />

      {/* Recessed 3D studio stage */}
      <div
        className="mt-3 relative flex-1 min-h-0 rounded-2xl bg-(--bg-recessed) border border-(--border-subtle) overflow-hidden flex flex-col"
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
          <div className="absolute inset-0 z-30 rounded-2xl bg-(--bg-panel)/88 backdrop-blur-sm border-2 border-dashed border-accent/65 flex flex-col items-center justify-center gap-2.5 pointer-events-none view-enter">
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
              "radial-gradient(ellipse 56% 52% at 50% 40%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 72%), radial-gradient(ellipse 54% 26% at 50% 96%, rgba(0, 0, 0, 0.36), transparent 78%)",
          }}
        />

        {/* Subtle studio floor shadow */}
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-[18%] left-1/2 -translate-x-1/2 w-36 h-6 rounded-full bg-black/45 blur-md"
        />

        {/* Full-bleed Interactive WebGL 3D Canvas (double-click resets camera) */}
        <div
          className="relative flex-1 min-h-0"
          onDoubleClick={() => setCameraResetTick((n) => n + 1)}
        >
          {accountId && !profilePending && (
            <SkinViewer3D
              key={accountId}
              skinSource={previewTexture}
              capeSource={activeCape?.textureData ?? activeCape?.url ?? null}
              variant={draftVariant}
              pose={pose}
              showOuterLayer={showOuterLayer}
              resetSignal={cameraResetTick}
            />
          )}
        </div>

        {/* Bottom floating studio bar: Name · Classic/Slim · Reset Camera */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 max-w-[calc(100%-24px)] pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-1.5 p-1.5 rounded-2xl bg-(--bg-elevated)/88 backdrop-blur-md border border-(--border-default) shadow-[0_8px_28px_rgba(0,0,0,0.48)]">
            {selectedSkin ? (
              <input
                type="text"
                value={draftName}
                maxLength={48}
                spellCheck={false}
                title={t("skinsRenameHint")}
                placeholder={t("skinsNamePlaceholder")}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={handleCommitName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    setDraftName(selectedSkin.name);
                    e.currentTarget.blur();
                  }
                }}
                className={`${INPUT_SM} w-[132px] @[520px]:w-[168px] h-7.5 font-medium truncate`}
              />
            ) : (
              <span className="h-7.5 px-2.5 text-[12.5px] text-(color:--text-muted) flex items-center truncate max-w-[140px]">
                {profilePending ? "…" : t("skinsDefaultName")}
              </span>
            )}

            <span className="w-px h-4.5 bg-(--border-subtle) shrink-0" />

            {/* Classic / Slim toggle */}
            <div className={`${SEGMENT_TRACK} shrink-0`}>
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
                    className={segmentTabClass(active, "sm")}
                  >
                    {v === "classic"
                      ? t("skinsVariantClassic")
                      : t("skinsVariantSlim")}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
