import { useCallback, useEffect, useMemo, useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Archive,
  Check,
  Copy,
  ExternalLink,
  Flame,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Loader2,
  Minus,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  formatFileSize,
  formatRelativeDate,
} from "@/shared/i18n";
import type {
  Account,
  InstalledMod,
  InstalledResourcePack,
  InstalledShaderPack,
  Instance,
  WorldSummary,
} from "@/shared/types";
import { launchInstanceSession } from "@/app/launch";
import { useLauncherStore, useT } from "@/app/store";
import { ModrinthMark } from "@/shared/ui/ModrinthMark";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  SolarFolderOpenIcon,
  SolarResourcePacksIcon,
  SolarShadersIcon,
  SolarUploadIcon,
  SolarWorldsIcon,
} from "@/shared/ui/SolarMenuIcons";
import { Switch } from "@/shared/ui/Switch";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { usePackSelection } from "@/features/panel/contentSelection";

// Fallback banner palettes for installed packs.
const PACK_THEMES = [
  {
    bg: "linear-gradient(135deg, rgba(251, 191, 36, 0.22) 0%, rgba(249, 115, 22, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    icon: "text-amber-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(56, 189, 248, 0.22) 0%, rgba(99, 102, 241, 0.12) 48%, rgba(24, 24, 27, 0.4) 100%)",
    icon: "text-sky-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(167, 139, 250, 0.22) 0%, rgba(236, 72, 153, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    icon: "text-violet-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(52, 211, 153, 0.20) 0%, rgba(20, 184, 166, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    icon: "text-emerald-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(251, 113, 133, 0.20) 0%, rgba(192, 132, 252, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    icon: "text-rose-300",
  },
];

function pickPackTheme(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PACK_THEMES[Math.abs(hash) % PACK_THEMES.length];
}

type InstalledPack = InstalledResourcePack | InstalledShaderPack;
type PackKind = "resourcepack" | "shader";

const emptyPacks: InstalledPack[] = [];

const PACK_ACTIONS = {
  resourcepack: {
    folder: "resourcepacks",
    key: "instance-resourcepacks",
    tab: "tabResourcepacks",
    empty: "resourcepacksEmpty",
    search: "resourcepacksSearchPlaceholder",
    drop: "resourcepacksDropHint",
    import: "resourcepacksImportZip",
    delete: "resourcepacksDeleteTitle",
    icon: SolarResourcePacksIcon,
    list: riftApi.listInstanceResourcepacks,
    toggle: riftApi.toggleInstanceResourcepack,
    remove: riftApi.deleteInstanceResourcepack,
    install: riftApi.installLocalResourcepacks,
  },
  shader: {
    folder: "shaderpacks",
    key: "instance-shaderpacks",
    tab: "tabShaders",
    empty: "shadersEmpty",
    search: "shadersSearchPlaceholder",
    drop: "shadersDropHint",
    import: "shadersImportZip",
    delete: "shadersDeleteTitle",
    icon: SolarShadersIcon,
    list: riftApi.listInstanceShaderpacks,
    toggle: riftApi.toggleInstanceShaderpack,
    remove: riftApi.deleteInstanceShaderpack,
    install: riftApi.installLocalShaderpacks,
  },
} as const;

const PACK_BUTTON = "h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11.5px] font-medium text-white/85 transition-colors cursor-pointer disabled:opacity-50";
const PACK_DELETE_BUTTON = "h-7 px-2.5 rounded-lg bg-danger hover:bg-danger-hover text-[11.5px] font-medium text-white transition-colors cursor-pointer disabled:opacity-50";

function getPackIcon(pack: InstalledPack) {
  return "iconData" in pack ? pack.iconData ?? pack.iconUrl : pack.iconUrl;
}

function PackBanner({
  pack,
  className,
  children,
}: {
  pack: InstalledPack;
  className: string;
  children?: React.ReactNode;
}) {
  const resource = "iconData" in pack;
  const theme = pickPackTheme(pack.displayName);
  const icon = getPackIcon(pack);

  return (
    <div className={`relative overflow-hidden ${className}`} style={{ backgroundImage: theme.bg }}>
      {icon && (
        <img
          key={icon}
          src={icon}
          alt=""
          aria-hidden="true"
          draggable={false}
          className={`pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 ${
            resource ? "opacity-30 blur-[10px]" : "opacity-[0.26] blur-[18px]"
          }`}
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/5 via-transparent to-(--bg-panel)/95"
      />
      {children}
    </div>
  );
}

function PackMetadata({ pack }: { pack: InstalledPack }) {
  const { t } = useT();
  return (
    <div className="flex items-center flex-wrap gap-1.5 min-w-0">
      {pack.source === "modrinth" && (
        <span
          title="Modrinth"
          className="h-5 px-1.5 rounded-md bg-[#1bd96a]/10 border border-[#1bd96a]/20 text-[#1bd96a] inline-flex items-center"
        >
          <ModrinthMark className="w-2.5 h-2.5" />
        </span>
      )}
      {"packFormat" in pack && pack.packFormat !== null && (
        <span className="h-5 px-1.5 rounded-md bg-white/[0.045] border border-white/[0.06] text-[10.5px] font-mono tabular-nums text-white/50 inline-flex items-center">
          {t("resourcepacksFormatLabel")} {pack.packFormat}
        </span>
      )}
      {"hasConfig" in pack && pack.hasConfig && (
        <span className="h-5 px-1.5 rounded-md bg-accent/14 border border-accent-text/22 text-accent-text text-[10.5px] font-medium inline-flex items-center gap-1">
          <SlidersHorizontal className="w-2.5 h-2.5" />
          {t("shadersConfiguredBadge")}
        </span>
      )}
      <span className="text-[10.5px] font-mono tabular-nums text-white/38">
        {formatFileSize(pack.sizeBytes)}
      </span>
      {"packFormat" in pack && pack.isDirectory && (
        <span className="h-5 px-1.5 rounded-md bg-white/[0.04] text-[10px] text-white/40 inline-flex items-center">
          {t("folder")}
        </span>
      )}
    </div>
  );
}

function PackThumbnail({ pack, sizeClass }: { pack: InstalledPack; sizeClass: string }) {
  const resource = "iconData" in pack;
  const theme = pickPackTheme(pack.displayName);
  const src = getPackIcon(pack);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        onError={() => setFailedSrc(src)}
        className={`${sizeClass} rounded-xl object-cover border border-white/[0.10] bg-black/30 shadow-[0_6px_18px_rgba(0,0,0,0.35)] shrink-0`}
        style={resource && pack.iconData ? { imageRendering: "pixelated" } : undefined}
      />
    );
  }

  return (
    <div className={`${sizeClass} rounded-xl bg-white/[0.045] border border-white/[0.075] flex items-center justify-center shrink-0`}>
      {resource
        ? <ImageIcon className="w-5 h-5 text-white/30" />
        : <Sparkles className={`w-4.5 h-4.5 ${theme.icon}`} />}
    </div>
  );
}

type PackOperation =
  | { type: "install"; paths: string[] }
  | { type: "toggle" | "delete"; packs: InstalledPack[] };

interface InstalledPacksTabProps {
  instance: Instance;
  kind: PackKind;
  mods: InstalledMod[];
}

export function InstalledPacksTab({ instance, kind, mods }: InstalledPacksTabProps) {
  const { t } = useT();
  const openContentCatalog = useLauncherStore((s) => s.openContentCatalog);
  const openProjectInCatalog = useLauncherStore((s) => s.openProjectInCatalog);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();
  const actions = PACK_ACTIONS[kind];
  const queryKey = [actions.key, instance.id];
  const mutationKey = useMemo(
    () => ["manage-instance-packs", actions.key, instance.id],
    [actions.key, instance.id]
  );
  const ListIcon = actions.icon;
  const shader = kind === "shader";

  const [search, setSearch] = useState("");
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(null);
  const [confirmDeleteSelection, setConfirmDeleteSelection] = useState(false);
  const [detailFile, setDetailFile] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const { data: packs = emptyPacks, refetch } = useQuery<InstalledPack[]>({
    queryKey,
    queryFn: () => actions.list(instance.id),
  });
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return packs;
    return packs.filter((pack) =>
      [pack.displayName, pack.fileName, "description" in pack ? pack.description : null]
        .some((value) => value?.toLowerCase().includes(query))
    );
  }, [packs, search]);

  const selection = usePackSelection(filtered, () => {
    setConfirmDeleteFile(null);
    setConfirmDeleteSelection(false);
  });
  const { clear: clearSelection } = selection;
  const selected = packs.filter((pack) => selection.files.has(pack.fileName));
  const allVisibleSelected = filtered.length > 0 &&
    filtered.every((pack) => selection.files.has(pack.fileName));
  const enabledCount = packs.filter((pack) => pack.enabled).length;
  const selectedEnabled = selected.filter((pack) => pack.enabled);
  const selectedDisabled = selected.filter((pack) => !pack.enabled);
  const detail = packs.find((pack) => pack.fileName === detailFile);

  const needsShaderEngine = shader && packs.length > 0 && instance.loader !== "vanilla" &&
    !mods.some((mod) => mod.enabled && /iris|oculus|optifine|optifabric/i.test(
      `${mod.modId ?? ""} ${mod.displayName} ${mod.fileName}`
    ));

  const mutation = useMutation({
    mutationKey,
    onMutate: () => queryClient.cancelQueries({ queryKey, exact: true }),
    mutationFn: async (operation: PackOperation) => {
      const changes = new Map<string, string | null>();
      const errors: unknown[] = [];
      if (operation.type === "install") {
        const updated = await actions.install(instance.id, operation.paths);
        return { updated, changes, errors };
      }

      let updated: InstalledPack[] | undefined;
      for (const { fileName } of operation.packs) {
        try {
          if (operation.type === "delete") {
            updated = await actions.remove(instance.id, fileName);
            changes.set(fileName, null);
          } else {
            updated = await actions.toggle(instance.id, fileName);
            changes.set(fileName, fileName.endsWith(".disabled")
              ? fileName.slice(0, -".disabled".length)
              : `${fileName}.disabled`);
          }
        } catch (error) {
          errors.push(error);
        }
      }
      return { updated, changes, errors };
    },
    onSuccess: async ({ updated, changes, errors }, operation) => {
      if (updated) {
        await queryClient.cancelQueries({ queryKey, exact: true });
        selection.applyFileChanges(changes);
        setDetailFile((name) => name && changes.has(name) ? changes.get(name) ?? null : name);
        queryClient.setQueryData(queryKey, updated);
      }
      if (operation.type === "install") pushToast(t("saved"));
      if (operation.type === "delete") {
        setConfirmDeleteFile(null);
        setConfirmDeleteSelection(false);
      }
      if (errors.length > 0) {
        pushToast(errors[0], "error");
        await queryClient.invalidateQueries({ queryKey, exact: true });
      }
    },
    onError: (error) => {
      pushToast(error, "error");
      return queryClient.invalidateQueries({ queryKey, exact: true });
    },
  });
  const busy = useIsMutating({ mutationKey, exact: true }) > 0;

  const { mutate } = mutation;
  const run = useCallback((operation: PackOperation) => {
    if (queryClient.isMutating({ mutationKey, exact: true }) === 0) {
      mutate(operation);
    }
  }, [mutate, mutationKey, queryClient]);

  const importDroppedFiles = useCallback((paths: string[]) => {
    const zips = paths.filter((path) => /\.zip(?:\.disabled)?$/i.test(path));
    if (zips.length > 0) run({ type: "install", paths: zips });
  }, [run]);

  useEffect(() => {
    const onFocus = () => {
      if (!queryClient.isMutating({ mutationKey, exact: true })) void refetch();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch, mutationKey, queryClient]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (disposed) return;
      setIsDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") importDroppedFiles(payload.paths);
    }).then((listener) => {
      if (disposed) listener();
      else unlisten = listener;
    }).catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [importDroppedFiles]);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (confirmDeleteFile) setConfirmDeleteFile(null);
      else if (confirmDeleteSelection) setConfirmDeleteSelection(false);
      else if (detail) setDetailFile(null);
      else if (selected.length > 0) clearSelection();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [confirmDeleteFile, confirmDeleteSelection, detail, selected.length, clearSelection]);

  const handleImportZip = async () => {
    try {
      const paths = await riftApi.pickZipFiles(t(actions.import));
      if (paths.length > 0) run({ type: "install", paths });
    } catch (error) {
      pushToast(error, "error");
    }
  };

  const openDetails = (pack: InstalledPack) => {
    setConfirmDeleteFile(null);
    setConfirmDeleteSelection(false);
    if (!pack.projectId) {
      setDetailFile(pack.fileName);
      return;
    }
    openProjectInCatalog(kind, {
      instanceId: instance.id,
      projectId: pack.projectId,
      modId: null,
      displayName: pack.displayName,
      description: "description" in pack ? pack.description : null,
      iconUrl: pack.iconUrl,
      iconData: "iconData" in pack ? pack.iconData : null,
    });
  };

  const togglePack = (pack: InstalledPack) => (
    <Switch
      checked={pack.enabled}
      disabled={busy}
      tone="subtle"
      onChange={() => run({ type: "toggle", packs: [pack] })}
      ariaLabel={`${t(pack.enabled ? "disableMod" : "enableMod")} ${pack.displayName}`}
    />
  );

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        importDroppedFiles(Array.from(event.dataTransfer.files)
          .map((file) => (file as File & { path?: string }).path ?? file.name));
      }}
      className="relative flex-1 min-h-0 flex flex-col pt-3 view-enter"
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-accent-text/60 bg-(--bg-panel)/95 flex flex-col items-center justify-center gap-2 text-accent-text">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">{t(actions.drop)}</span>
        </div>
      )}

      {detail ? (
        <>
          <PanelHeader
            title={detail.displayName}
            subtitle={t(actions.tab)}
            onBack={() => setDetailFile(null)}
            backTitle={t("back")}
            actions={togglePack(detail)}
          />
          <ScrollArea className="flex-1 min-h-0 -mr-3" viewportClassName="pr-3 pt-3 pb-2" trackInset={4} fadeEdges>
            <div className="rounded-2xl overflow-hidden border border-white/[0.08] bg-white/[0.03]">
              <PackBanner pack={detail} className="min-h-28 flex items-end px-4 py-3">
                <div className="relative">
                  <PackThumbnail pack={detail} sizeClass="w-16 h-16" />
                </div>
              </PackBanner>
              <div className="px-4 pb-4 flex flex-col gap-2.5">
                <p className="text-[12px] text-white/55 font-mono break-all">{detail.fileName}</p>
                {"description" in detail && detail.description && (
                  <p className="text-[13px] leading-relaxed text-(color:--text-secondary) whitespace-pre-line">{detail.description}</p>
                )}
                <PackMetadata pack={detail} />
              </div>
            </div>
          </ScrollArea>
        </>
      ) : (
        <>
          {packs.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[12.5px] font-medium text-white/70">{t(actions.tab)}</span>
                <span className="text-[11.5px] text-white/32 font-mono tabular-nums">{enabledCount}/{packs.length}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 justify-end ml-auto">
                {(packs.length >= 3 || search.length > 0) && (
                  <div className="relative w-[132px] @[460px]:w-[176px]">
                    <Search className="w-3 h-3 text-white/28 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t(actions.search)}
                      className="w-full h-7 pl-7 pr-6 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] text-(color:--text-primary) placeholder:text-white/28 focus:outline-none focus:border-(--border-strong) transition-colors"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label={t("clear")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-white/35 hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void riftApi.openFolder(`${instance.path}/${actions.folder}`)}
                  title={t("folder")}
                  aria-label={t("folder")}
                  className="w-7 h-7 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-white/50 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <SolarFolderOpenIcon size={14} />
                </button>
                {isTauriRuntime() && (
                  <button
                    type="button"
                    onClick={() => void handleImportZip()}
                    disabled={busy}
                    title={t("importLocal")}
                    aria-label={t("importLocal")}
                    className="w-7 h-7 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45"
                  >
                    <SolarUploadIcon size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openContentCatalog(kind)}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white/90 hover:text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("addShort")}</span>
                </button>
              </div>
            </div>
          )}

          {needsShaderEngine && (
            <div className="mb-2.5 pb-2 border-b border-white/[0.06] flex items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <SolarShadersIcon active size={14} className="text-amber-300/80 shrink-0" />
                <span className="text-[11.5px] text-white/55 truncate">{t("shadersNoEngineHint")}</span>
              </div>
              <button
                type="button"
                onClick={() => openContentCatalog("mod")}
                className="text-[11.5px] font-medium text-accent-text/85 hover:text-accent-text transition-colors cursor-pointer shrink-0"
              >
                {t("browseCatalog")}
              </button>
            </div>
          )}

          <ScrollArea
            className="flex-1 min-h-0 -mr-3"
            viewportClassName="pr-3 pb-2"
            viewportRef={selection.viewportRef}
            trackInset={4}
            fadeEdges
          >
            {packs.length === 0 ? (
              <ContentEmptyState
                icon={<ListIcon active size={28} />}
                title={t(actions.empty)}
                primaryLabel={t("browseCatalog")}
                onPrimaryAction={() => openContentCatalog(kind)}
                onImportLocal={isTauriRuntime() ? () => void handleImportZip() : undefined}
                importLocalLabel={t("importLocal")}
                importLocalPending={busy}
              />
            ) : filtered.length === 0 ? (
              <div className="min-h-[160px] flex flex-col items-center justify-center gap-2 text-[12px] text-white/40 py-6">
                <span>{t("nothingFound")}</span>
                <button type="button" onClick={() => setSearch("")} className={PACK_BUTTON}>
                  {t("resetFilter")}
                </button>
              </div>
            ) : (
              <div
                onMouseDown={selection.handleMouseDown}
                onClickCapture={selection.handleClickCapture}
                className={`grid grid-cols-1 gap-2.5 select-none ${shader ? "@[560px]:grid-cols-2" : "@[600px]:grid-cols-2"}`}
              >
                {filtered.map((pack) => {
                  const isSelected = selection.files.has(pack.fileName);
                  const isConfirming = confirmDeleteFile === pack.fileName;
                  const thumbnail = (
                    <button
                      type="button"
                      data-pack-details
                      onClick={() => openDetails(pack)}
                      aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                      className="rounded-xl shrink-0 cursor-pointer hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                    >
                      <PackThumbnail pack={pack} sizeClass={shader ? "w-11 h-11" : "w-[54px] h-[54px]"} />
                    </button>
                  );
                  const checkbox = (
                    <button
                      type="button"
                      onClick={(event) => selection.toggle(pack.fileName, event.shiftKey)}
                      aria-label={`${t(isSelected ? "deselectMod" : "selectMod")} ${pack.displayName}`}
                      aria-pressed={isSelected}
                      className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-accent border-accent text-on-accent"
                          : "border-white/30 bg-black/20 text-transparent hover:border-white/60"
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </button>
                  );

                  return (
                    <article
                      key={pack.fileName}
                      data-pack-card={pack.fileName}
                      className={`group relative overflow-hidden rounded-2xl border flex flex-col transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-accent/8 border-accent-text/50"
                          : pack.enabled
                            ? "bg-white/[0.032] border-white/[0.085] hover:border-white/[0.16]"
                            : "bg-white/[0.018] border-white/[0.05] opacity-60 hover:opacity-85"
                      }`}
                    >
                      <PackBanner
                        pack={pack}
                        className={shader ? "h-[68px] px-3.5 pt-3" : "h-[38px] px-3.5 pt-2.5"}
                      >
                        {shader && (
                          <div className="relative flex items-center gap-2.5">
                            {thumbnail}
                            {pack.enabled && (
                              <span
                                title={t("modsFilterEnabled")}
                                className="w-2 h-2 rounded-full bg-accent-text shadow-[0_0_10px_var(--accent)]"
                              />
                            )}
                          </div>
                        )}
                        <div className="absolute top-3 right-3.5 flex items-center gap-2">
                          {shader && togglePack(pack)}
                          {checkbox}
                        </div>
                      </PackBanner>

                      <div className="px-3.5 pt-1.5 pb-3 flex flex-col gap-2.5 flex-1 justify-between">
                        <div className="flex items-start gap-3 min-w-0">
                          {!shader && thumbnail}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                data-pack-details
                                onClick={() => openDetails(pack)}
                                title={pack.displayName}
                                className="text-left text-[13.5px] font-semibold text-(color:--text-primary) hover:text-white hover:underline decoration-white/30 underline-offset-2 truncate min-w-0 cursor-pointer focus-visible:outline-none focus-visible:underline"
                              >
                                {pack.displayName}
                              </button>
                              {!shader && togglePack(pack)}
                            </div>
                            {"description" in pack && pack.description ? (
                              <p className="text-[11.5px] leading-[1.45] text-white/52 line-clamp-2 mt-1">{pack.description}</p>
                            ) : (
                              <p className="text-[11px] font-mono text-white/34 truncate mt-0.5">{pack.fileName}</p>
                            )}
                          </div>
                        </div>

                        <div className="pt-2 border-t border-white/[0.055] flex items-center justify-between gap-2">
                          <PackMetadata pack={pack} />
                          <div className="flex items-center gap-1 shrink-0">
                            {isConfirming ? (
                              <>
                                <button type="button" className={PACK_BUTTON} onClick={() => setConfirmDeleteFile(null)}>{t("cancel")}</button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  className={PACK_DELETE_BUTTON}
                                  onClick={() => run({ type: "delete", packs: [pack] })}
                                >
                                  {t("delete")}
                                </button>
                              </>
                            ) : (
                              <>
                                {pack.projectId && (
                                  <button
                                    type="button"
                                    onClick={() => void riftApi.openUrl(`https://modrinth.com/${kind}/${pack.projectId}`)}
                                    title={t("catalogOpenModrinth")}
                                    aria-label={t("catalogOpenModrinth")}
                                    className="w-6 h-6 rounded-md text-white/30 hover:text-white/80 hover:bg-white/[0.07] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteSelection(false);
                                    setConfirmDeleteFile(pack.fileName);
                                  }}
                                  disabled={busy}
                                  title={t(actions.delete)}
                                  aria-label={t(actions.delete)}
                                  className="w-6 h-6 rounded-md text-white/30 hover:text-red-400 hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </ScrollArea>

          {selected.length > 0 && (
            <div className="mt-2 pt-2 border-t border-white/[0.065] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={filtered.length === 0}
                  aria-label={t("selectAllMods")}
                  aria-pressed={allVisibleSelected}
                  onClick={selection.toggleAllVisible}
                  className={`w-4 h-4 rounded-[5px] border flex items-center justify-center cursor-pointer disabled:opacity-40 ${
                    allVisibleSelected ? "bg-accent border-accent text-on-accent" : "border-white/30 text-white/80"
                  }`}
                >
                  {allVisibleSelected ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : <Minus className="w-2.5 h-2.5 stroke-[3]" />}
                </button>
                <span className="text-[12px] font-medium text-white/80 tabular-nums">{selected.length} {t("selectedModsLabel")}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {confirmDeleteSelection ? (
                  <>
                    <button type="button" className={PACK_BUTTON} onClick={() => setConfirmDeleteSelection(false)}>
                      {t("cancel")}
                    </button>
                    <button
                      type="button"
                      className={PACK_DELETE_BUTTON}
                      disabled={busy}
                      onClick={() => run({ type: "delete", packs: selected })}
                    >
                      {t("delete")} ({selected.length})
                    </button>
                  </>
                ) : (
                  <>
                    {selectedDisabled.length > 0 && (
                      <button type="button" className={PACK_BUTTON} disabled={busy} onClick={() => run({ type: "toggle", packs: selectedDisabled })}>
                        {t("enableMod")}
                      </button>
                    )}
                    {selectedEnabled.length > 0 && (
                      <button type="button" className={PACK_BUTTON} disabled={busy} onClick={() => run({ type: "toggle", packs: selectedEnabled })}>
                        {t("disableMod")}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmDeleteFile(null);
                        setConfirmDeleteSelection(true);
                      }}
                      className={`${PACK_BUTTON} text-red-300 bg-red-500/14 hover:bg-red-500/24`}
                    >
                      {t("delete")}
                    </button>
                    <button
                      type="button"
                      onClick={clearSelection}
                      title={t("clearSelection")}
                      aria-label={t("clearSelection")}
                      className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ============================================================================
// WORLDS TAB
// ============================================================================

interface WorldsTabProps {
  instance: Instance;
  activeAccount: Account | null;
  mods: InstalledMod[];
}

function getWorldModeBadge(
  world: WorldSummary,
  t: ReturnType<typeof useT>["t"]
): { label: string; className: string; isHardcore: boolean } {
  const mode = world.hardcore ? "hardcore" : world.gameType.toLowerCase();
  switch (mode) {
    case "hardcore":
      return {
        label: t("worldsModeHardcore"),
        className: "bg-red-500/14 border-red-400/28 text-red-300",
        isHardcore: true,
      };
    case "creative":
      return {
        label: t("worldsModeCreative"),
        className: "bg-sky-500/14 border-sky-400/25 text-sky-300",
        isHardcore: false,
      };
    case "adventure":
      return {
        label: t("worldsModeAdventure"),
        className: "bg-violet-500/14 border-violet-400/25 text-violet-300",
        isHardcore: false,
      };
    case "spectator":
      return {
        label: t("worldsModeSpectator"),
        className: "bg-white/[0.08] border-white/[0.12] text-white/65",
        isHardcore: false,
      };
    default:
      return {
        label: t("worldsModeSurvival"),
        className: "bg-accent/14 border-accent-text/22 text-accent-text",
        isHardcore: false,
      };
  }
}

export function WorldsTab({ instance, activeAccount, mods }: WorldsTabProps) {
  const { t, lang } = useT();
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(
    null
  );
  const [backingUpFolder, setBackingUpFolder] = useState<string | null>(null);
  const [copiedSeedFolder, setCopiedSeedFolder] = useState<string | null>(null);

  useEffect(() => {
    setSearch("");
    setConfirmDeleteFolder(null);
  }, [instance.id]);

  const { data: worlds = [], refetch } = useQuery({
    queryKey: ["instance-worlds", instance.id],
    queryFn: () => riftApi.listInstanceWorlds(instance.id),
  });

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  const deleteMutation = useMutation({
    mutationFn: (folderName: string) =>
      riftApi.deleteInstanceWorld(instance.id, folderName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-worlds", instance.id], updated);
      setConfirmDeleteFolder(null);
      pushToast(t("deletedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleBackupWorld = async (world: WorldSummary) => {
    if (backingUpFolder) return;
    setBackingUpFolder(world.folderName);
    try {
      const res = await riftApi.backupInstanceWorld(
        instance.id,
        world.folderName
      );
      pushToast(
        `${t("worldsBackupToast")} ${res.fileName} (${formatFileSize(res.sizeBytes)})`
      );
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setBackingUpFolder(null);
    }
  };

  const handleCopySeed = async (world: WorldSummary) => {
    if (!world.seed) return;
    try {
      await navigator.clipboard.writeText(world.seed);
      setCopiedSeedFolder(world.folderName);
      pushToast(t("worldsSeedCopied"));
      window.setTimeout(() => {
        setCopiedSeedFolder((prev) =>
          prev === world.folderName ? null : prev
        );
      }, 1500);
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  const handleQuickPlay = (world: WorldSummary) => {
    if (activeSession) return;
    launchInstanceSession(instance, activeAccount, mods, true, {
      quickPlaySingleplayer: world.folderName,
    });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return worlds;
    return worlds.filter(
      (w) =>
        w.displayName.toLowerCase().includes(q) ||
        w.folderName.toLowerCase().includes(q) ||
        (w.versionName?.toLowerCase().includes(q) ?? false)
    );
  }, [worlds, search]);

  const totalSize = useMemo(
    () => worlds.reduce((acc, w) => acc + w.sizeBytes, 0),
    [worlds]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col pt-3 view-enter">
      {/* Toolbar */}
      {worlds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12.5px] font-medium text-white/70">
              {t("tabWorlds")}
            </span>
            <span className="text-[11.5px] text-white/32 font-mono tabular-nums">
              {worlds.length} · {formatFileSize(totalSize)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 justify-end ml-auto">
            {(worlds.length >= 3 || search.length > 0) && (
              <div className="relative w-[132px] @[460px]:w-[176px]">
                <Search className="w-3 h-3 text-white/28 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("worldsSearchPlaceholder")}
                  className="w-full h-7 pl-7 pr-6 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] text-(color:--text-primary) placeholder:text-white/28 focus:outline-none focus:border-(--border-strong) transition-colors"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label={t("clear")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-white/35 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => void riftApi.openFolder(`${instance.path}/saves`)}
              title={t("openSaves")}
              aria-label={t("openSaves")}
              className="h-7 px-2.5 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-[11.5px] text-white/60 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <SolarFolderOpenIcon size={14} />
              <span className="hidden @[500px]:inline">{t("openSaves")}</span>
            </button>
          </div>
        </div>
      )}

      {/* World Showcase Cards */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pb-2"
        trackInset={4}
        fadeEdges
      >
        {worlds.length === 0 ? (
          <ContentEmptyState
            icon={<SolarWorldsIcon active size={28} />}
            title={t("worldsEmpty")}
            primaryLabel={t("openSaves")}
            primaryVariant="folder"
            onPrimaryAction={() =>
              void riftApi.openFolder(`${instance.path}/saves`)
            }
          />
        ) : filtered.length === 0 ? (
          <div className="min-h-[160px] flex flex-col items-center justify-center gap-2 text-[12px] text-white/40 py-6">
            <span>{t("nothingFound")}</span>
            <button
              type="button"
              onClick={() => setSearch("")}
              className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11.5px] text-white/75 hover:text-white transition-colors cursor-pointer"
            >
              {t("resetFilter")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 @[600px]:grid-cols-2 gap-3">
            {filtered.map((world) => {
              const modeBadge = getWorldModeBadge(world, t);
              const lastPlayedIso = world.lastPlayedMs
                ? new Date(world.lastPlayedMs).toISOString()
                : null;
              const isBackingUp = backingUpFolder === world.folderName;
              const isConfirming = confirmDeleteFolder === world.folderName;
              const seedCopied = copiedSeedFolder === world.folderName;

              return (
                <div
                  key={world.folderName}
                  className="group relative overflow-hidden rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/[0.16] hover:bg-white/[0.042] p-3.5 flex flex-col justify-between gap-3 transition-all duration-150"
                >
                  {/* Soft ambient world icon glow */}
                  {world.iconData && (
                    <img
                      src={world.iconData}
                      alt=""
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-10 -left-10 w-44 h-44 object-cover opacity-[0.14] blur-3xl scale-125"
                    />
                  )}

                  {/* Top identity block */}
                  <div className="relative flex items-start gap-3.5 min-w-0">
                    {/* World icon */}
                    {world.iconData ? (
                      <img
                        src={world.iconData}
                        alt={world.displayName}
                        className="w-[74px] h-[74px] rounded-xl object-cover border border-white/[0.12] shadow-[0_8px_22px_rgba(0,0,0,0.45)] shrink-0 bg-black/30"
                      />
                    ) : (
                      <div
                        className="w-[74px] h-[74px] rounded-xl border border-white/[0.09] shrink-0 flex flex-col items-center justify-center relative overflow-hidden"
                        style={{
                          background: modeBadge.isHardcore
                            ? "linear-gradient(155deg, rgba(239,68,68,0.22) 0%, rgba(28,28,28,0.9) 100%)"
                            : "linear-gradient(155deg, rgba(70,201,127,0.16) 0%, rgba(28,28,28,0.92) 100%)",
                        }}
                      >
                        <Globe className="w-6 h-6 text-white/32" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[14.5px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-snug">
                          {world.displayName}
                        </h3>
                      </div>

                      {/* Badges strip */}
                      <div className="mt-1.5 flex items-center flex-wrap gap-1.5">
                        <span
                          className={`h-5 px-2 rounded-md border text-[10.5px] font-medium inline-flex items-center gap-1 leading-none ${modeBadge.className}`}
                        >
                          {modeBadge.isHardcore && (
                            <Flame className="w-2.5 h-2.5" />
                          )}
                          <span>{modeBadge.label}</span>
                        </span>

                        {world.versionName && (
                          <span className="h-5 px-1.5 rounded-md bg-white/[0.05] border border-white/[0.06] text-[10.5px] font-mono tabular-nums text-white/58 inline-flex items-center leading-none">
                            {world.versionName}
                          </span>
                        )}

                        {world.cheatsEnabled && (
                          <span className="h-5 px-1.5 rounded-md bg-white/[0.045] border border-white/[0.06] text-[10.5px] text-white/48 inline-flex items-center gap-1 leading-none">
                            <Terminal className="w-2.5 h-2.5 opacity-70" />
                            <span>{t("worldsCheats")}</span>
                          </span>
                        )}

                        {world.datapackCount > 0 && (
                          <span className="h-5 px-1.5 rounded-md bg-white/[0.045] border border-white/[0.06] text-[10.5px] text-white/50 inline-flex items-center gap-1 leading-none font-mono tabular-nums">
                            <Layers className="w-2.5 h-2.5 opacity-70" />
                            <span>{world.datapackCount}</span>
                          </span>
                        )}
                      </div>

                      {/* Secondary metadata line */}
                      <div className="mt-2 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-white/38 tabular-nums">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <HardDrive className="w-2.5 h-2.5 opacity-70" />
                          {formatFileSize(world.sizeBytes)}
                        </span>
                        {lastPlayedIso && (
                          <>
                            <span className="text-white/20">·</span>
                            <span>{formatRelativeDate(lastPlayedIso, lang)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bottom action bar / delete confirmation */}
                  {isConfirming ? (
                    <div className="relative pt-2.5 border-t border-red-400/18 flex items-center justify-between gap-2 view-enter">
                      <span className="text-[11px] text-red-200/85 truncate">
                        {t("worldsDeleteConfirm")}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFolder(null)}
                          className="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11.5px] text-white/80 cursor-pointer"
                        >
                          {t("cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={deleteMutation.isPending}
                          onClick={() =>
                            deleteMutation.mutate(world.folderName)
                          }
                          className="h-7 px-2.5 rounded-lg bg-danger hover:bg-danger-hover text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-50"
                        >
                          {t("delete")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="relative pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={Boolean(activeSession)}
                        onClick={() => handleQuickPlay(world)}
                        className="h-7.5 px-3 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[12px] font-medium btn-bevel flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{t("worldsQuickPlay")}</span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(backingUpFolder)}
                          onClick={() => void handleBackupWorld(world)}
                          title={t("worldsBackup")}
                          className="h-7.5 px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.065] text-[11.5px] text-white/75 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                        >
                          {isBackingUp ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Archive className="w-3 h-3 text-white/55" />
                          )}
                          <span className="hidden @[440px]:inline">
                            {isBackingUp
                              ? t("worldsBackingUp")
                              : t("worldsBackup")}
                          </span>
                        </button>

                        {world.seed && (
                          <button
                            type="button"
                            onClick={() => void handleCopySeed(world)}
                            title={`${t("worldsCopySeed")}: ${world.seed}`}
                            aria-label={t("worldsCopySeed")}
                            className="w-7.5 h-7.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-white/48 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                          >
                            {seedCopied ? (
                              <Check className="w-3.5 h-3.5 text-accent-text" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            void riftApi.openFolder(
                              `${instance.path}/saves/${world.folderName}`
                            )
                          }
                          title={t("worldsOpenFolder")}
                          aria-label={t("worldsOpenFolder")}
                          className="w-7.5 h-7.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-white/48 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteFolder(world.folderName)
                          }
                          title={t("worldsDeleteTitle")}
                          aria-label={t("worldsDeleteTitle")}
                          className="w-7.5 h-7.5 rounded-xl bg-white/[0.04] hover:bg-red-500/14 text-white/35 hover:text-red-400 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
