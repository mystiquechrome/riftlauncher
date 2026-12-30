import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Archive,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Minus,
  MoreHorizontal,
  Play,
  SlidersHorizontal,
  Sparkles,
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
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  SolarFolderOpenIcon,
  SolarResourcePacksIcon,
  SolarShadersIcon,
  SolarWorldsIcon,
} from "@/shared/ui/SolarMenuIcons";
import { Switch } from "@/shared/ui/Switch";
import {
  ConfirmMorphButton,
  ConfirmMorphIconButton,
  ConfirmMorphMenuItem,
} from "@/shared/ui/ConfirmMorphButton";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { MENU_ITEM, MENU_ITEM_DANGER } from "@/shared/ui/ui";
import { usePackSelection } from "@/features/panel/contentSelection";

export type ModsViewMode = "list" | "compact" | "grid";
export type PacksViewMode = "list" | "compact" | "grid";
export type ShadersViewMode = "list" | "grid";
export type WorldsViewMode = "list" | "tiles" | "hero";

// Fallback banner palettes for installed packs.
const PACK_THEMES = [
  {
    bg: "linear-gradient(135deg, rgba(251, 191, 36, 0.22) 0%, rgba(249, 115, 22, 0.10) 48%, color-mix(in srgb, var(--bg-recessed) 40%, transparent) 100%)",
    icon: "text-tone-warn",
  },
  {
    bg: "linear-gradient(135deg, rgba(56, 189, 248, 0.22) 0%, rgba(99, 102, 241, 0.12) 48%, color-mix(in srgb, var(--bg-recessed) 40%, transparent) 100%)",
    icon: "text-tone-info",
  },
  {
    bg: "linear-gradient(135deg, rgba(167, 139, 250, 0.22) 0%, rgba(236, 72, 153, 0.10) 48%, color-mix(in srgb, var(--bg-recessed) 40%, transparent) 100%)",
    icon: "text-violet-300 light:text-violet-700",
  },
  {
    bg: "linear-gradient(135deg, rgba(52, 211, 153, 0.20) 0%, rgba(20, 184, 166, 0.10) 48%, color-mix(in srgb, var(--bg-recessed) 40%, transparent) 100%)",
    icon: "text-tone-success",
  },
  {
    bg: "linear-gradient(135deg, rgba(251, 113, 133, 0.20) 0%, rgba(192, 132, 252, 0.10) 48%, color-mix(in srgb, var(--bg-recessed) 40%, transparent) 100%)",
    icon: "text-rose-300 light:text-rose-700",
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
const emptyWorlds: WorldSummary[] = [];

const PACK_ACTIONS = {
  resourcepack: {
    key: "instance-resourcepacks",
    tab: "tabResourcepacks",
    empty: "resourcepacksEmpty",
    drop: "resourcepacksDropHint",
    delete: "resourcepacksDeleteTitle",
    icon: SolarResourcePacksIcon,
    list: riftApi.listInstanceResourcepacks,
    toggle: riftApi.toggleInstanceResourcepack,
    remove: riftApi.deleteInstanceResourcepack,
    install: riftApi.installLocalResourcepacks,
  },
  shader: {
    key: "instance-shaderpacks",
    tab: "tabShaders",
    empty: "shadersEmpty",
    drop: "shadersDropHint",
    delete: "shadersDeleteTitle",
    icon: SolarShadersIcon,
    list: riftApi.listInstanceShaderpacks,
    toggle: riftApi.toggleInstanceShaderpack,
    remove: riftApi.deleteInstanceShaderpack,
    install: riftApi.installLocalShaderpacks,
  },
} as const;

const PACK_BUTTON = "h-7 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[11.5px] font-medium text-(color:--text-primary) transition-colors cursor-pointer disabled:opacity-50";

export interface ContentSectionActions {
  browseLabel: string;
  folderLabel: string;
  openCatalog: () => void;
  openFolder: () => void;
}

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
          className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 opacity-[0.26] blur-[6px]"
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
      {pack.source === "curseforge" && (
        <span
          title="CurseForge"
          className="h-5 px-1.5 rounded-md bg-[#f16436]/12 border border-[#f16436]/25 text-[#f16436] inline-flex items-center"
        >
          <CurseForgeMark className="w-2.5 h-2.5" />
        </span>
      )}
      {"packFormat" in pack && pack.packFormat !== null && (
        <span className="h-5 px-1.5 rounded-md bg-ink/[0.045] border border-(--border-subtle) text-[10.5px] font-mono tabular-nums text-(color:--text-muted) inline-flex items-center">
          {t("resourcepacksFormatLabel")} {pack.packFormat}
        </span>
      )}
      {"hasConfig" in pack && pack.hasConfig && (
        <span className="h-5 px-1.5 rounded-md bg-accent/14 border border-accent-text/22 text-accent-text text-[10.5px] font-medium inline-flex items-center gap-1">
          <SlidersHorizontal className="w-2.5 h-2.5" />
          {t("shadersConfiguredBadge")}
        </span>
      )}
      <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)">
        {formatFileSize(pack.sizeBytes)}
      </span>
      {"packFormat" in pack && pack.isDirectory && (
        <span className="h-5 px-1.5 rounded-md bg-ink/[0.04] text-[10px] text-(color:--text-muted) inline-flex items-center">
          {t("folder")}
        </span>
      )}
    </div>
  );
}

function PackThumbnail({ pack, sizeClass }: { pack: InstalledPack; sizeClass: string }) {
  const resource = "iconData" in pack;
  const FallbackIcon = resource ? ImageIcon : Sparkles;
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
        className={`${sizeClass} rounded-xl object-cover bg-(--bg-recessed) shrink-0`}
        style={resource && pack.iconData ? { imageRendering: "pixelated" } : undefined}
      />
    );
  }

  return (
    <div className={`${sizeClass} rounded-xl bg-ink/[0.045] flex items-center justify-center shrink-0`}>
      <FallbackIcon className={`w-4.5 h-4.5 ${theme.icon}`} />
    </div>
  );
}

type PackOperation =
  | { type: "install"; paths: string[] }
  | { type: "toggle" | "delete"; packs: InstalledPack[] };

export type ContentFilter = "all" | "enabled" | "disabled";

interface InstalledPacksTabProps {
  instance: Instance;
  kind: PackKind;
  mods: InstalledMod[];
  sectionActions: ContentSectionActions;
  search: string;
  filter: ContentFilter;
  viewMode: PacksViewMode;
  onResetFilter: () => void;
}

export function InstalledPacksTab({
  instance,
  kind,
  mods,
  sectionActions,
  search,
  filter,
  viewMode,
  onResetFilter,
}: InstalledPacksTabProps) {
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

  const [detailFile, setDetailFile] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const {
    data: packsData,
    isPending: isLoadingPacksQuery,
    refetch,
  } = useQuery<InstalledPack[]>({
    queryKey,
    queryFn: () => actions.list(instance.id),
  });
  const packs = packsData ?? emptyPacks;
  const isLoadingPacks = isLoadingPacksQuery && packsData === undefined;
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return packs.filter((pack) => {
      if (filter === "enabled" && !pack.enabled) return false;
      if (filter === "disabled" && pack.enabled) return false;
      if (!query) return true;
      return [pack.displayName, pack.fileName, "description" in pack ? pack.description : null]
        .some((value) => value?.toLowerCase().includes(query));
    });
  }, [packs, search, filter]);

  const packBaseKeyCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pack of filtered) {
      const base = pack.fileName.replace(/\.disabled$/i, "");
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    return counts;
  }, [filtered]);

  const selection = usePackSelection(filtered);
  const { clear: clearSelection } = selection;
  const selected = packs.filter((pack) => selection.files.has(pack.fileName));
  const allVisibleSelected = filtered.length > 0 &&
    filtered.every((pack) => selection.files.has(pack.fileName));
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
      if (detail) setDetailFile(null);
      else if (selected.length > 0) clearSelection();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [detail, selected.length, clearSelection]);

  const openDetails = (pack: InstalledPack) => {
    if (!pack.projectId) {
      setDetailFile(pack.fileName);
      return;
    }
    openProjectInCatalog(kind, {
      instanceId: instance.id,
      source: pack.source === "curseforge" ? "curseforge" : "modrinth",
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
      className="relative flex-1 min-h-0 flex flex-col pt-3"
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
          <ScrollArea className="flex-1 min-h-0 -mr-3" viewportClassName="pr-3 pt-3 pb-2" trackInsetTop={6} trackInsetBottom={10} fadeEdges>
            <div className="rounded-2xl overflow-hidden border border-(--border-subtle) bg-ink/[0.03]">
              <PackBanner pack={detail} className="min-h-28 flex items-end px-4 py-3">
                <div className="relative">
                  <PackThumbnail pack={detail} sizeClass="w-16 h-16" />
                </div>
              </PackBanner>
              <div className="px-4 pb-4 flex flex-col gap-2.5">
                <p className="text-[12px] text-(color:--text-muted) font-mono break-all">{detail.fileName}</p>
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
          {needsShaderEngine && (
            <div className="mb-2.5 pb-2 border-b border-(--border-subtle) flex items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <SolarShadersIcon active size={14} className="text-tone-warn-icon shrink-0" />
                <span className="text-[11.5px] text-(color:--text-muted) truncate">{t("shadersNoEngineHint")}</span>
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
            trackInsetTop={6}
            trackInsetBottom={10}
            fadeEdges
          >
            {isLoadingPacks ? null : packs.length === 0 ? (
              <ContentEmptyState
                icon={<ListIcon active size={28} />}
                title={t(actions.empty)}
                primaryLabel={sectionActions.browseLabel}
                iconOnly
                onPrimaryAction={sectionActions.openCatalog}
                secondaryAction={{
                  icon: <SolarFolderOpenIcon size={15} />,
                  label: sectionActions.folderLabel,
                  onClick: sectionActions.openFolder,
                }}
              />
            ) : filtered.length === 0 ? (
              <div className="min-h-[160px] flex flex-col items-center justify-center gap-2 text-[12px] text-(color:--text-muted) py-6">
                <span>{t("nothingFound")}</span>
                <button type="button" onClick={onResetFilter} className={PACK_BUTTON}>
                  {t("resetFilter")}
                </button>
              </div>
            ) : (
              <div
                data-smooth-reflow={viewMode === "grid" ? "grid" : undefined}
                onMouseDown={selection.handleMouseDown}
                onClickCapture={selection.handleClickCapture}
                className={
                  viewMode === "grid"
                    ? shader
                      ? "grid grid-cols-1 @[520px]:grid-cols-2 @[920px]:grid-cols-3 gap-2.5 select-none pb-2"
                      : "grid grid-cols-2 @[640px]:grid-cols-3 @[980px]:grid-cols-4 gap-2.5 select-none pb-2"
                    : "flex flex-col gap-0.5 select-none pb-2"
                }
              >
                {filtered.map((pack) => {
                  const baseFileName = pack.fileName.replace(/\.disabled$/i, "");
                  const cardKey =
                    (packBaseKeyCounts.get(baseFileName) ?? 0) > 1
                      ? pack.fileName
                      : baseFileName;
                  const isSelected = selection.files.has(pack.fileName);
                  const description =
                    "description" in pack && pack.description
                      ? pack.description
                      : null;
                  const isConfiguredShader =
                    "hasConfig" in pack && pack.hasConfig;

                  const rowActions = (
                    <div className="flex items-center gap-0.5 shrink-0">
                      {pack.projectId && (
                        <button
                          type="button"
                          onClick={() => void riftApi.openUrl(`https://modrinth.com/${kind}/${pack.projectId}`)}
                          title={t("catalogOpenModrinth")}
                          aria-label={t("catalogOpenModrinth")}
                          className="w-6 h-6 rounded-md text-(color:--text-muted)/65 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                      <ConfirmMorphIconButton
                        onConfirm={() => run({ type: "delete", packs: [pack] })}
                        disabled={busy}
                        title={t(actions.delete)}
                        confirmTitle={t("delete")}
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        sizeClass="w-6 h-6 rounded-md"
                        className="text-(color:--text-muted)/65 hover:text-tone-danger-icon hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 opacity-100 scale-[1.04]"
                      />
                    </div>
                  );

                  if (viewMode === "compact" && !shader) {
                    return (
                      <article
                        key={cardKey}
                        data-pack-card={pack.fileName}
                        title={pack.fileName}
                        className={`group px-2 h-10 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-ink/[0.09] hover:bg-ink/[0.11]"
                            : "hover:bg-ink/[0.04]"
                        }`}
                      >
                        <button
                          type="button"
                          data-pack-details
                          onClick={() => openDetails(pack)}
                          aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                          className={`rounded-md shrink-0 cursor-pointer hover:opacity-85 ${
                            pack.enabled ? "" : "opacity-50"
                          }`}
                        >
                          <PackThumbnail pack={pack} sizeClass="w-7 h-7" />
                        </button>

                        <button
                          type="button"
                          data-pack-details
                          onClick={() => openDetails(pack)}
                          className={`text-left text-[12.5px] font-medium truncate shrink-0 max-w-[46%] cursor-pointer hover:underline decoration-ink/30 underline-offset-2 ${
                            pack.enabled
                              ? "text-(color:--text-primary)"
                              : "text-(color:--text-muted) line-through"
                          }`}
                        >
                          {pack.displayName}
                        </button>

                        {description ? (
                          <span className="hidden @[540px]:inline text-[11.5px] text-(color:--text-muted) truncate flex-1 min-w-0">
                            {description}
                          </span>
                        ) : (
                          <span className="flex-1" />
                        )}
                        <span className="flex-1 @[540px]:hidden" />

                        {rowActions}
                        {togglePack(pack)}
                      </article>
                    );
                  }

                  if (viewMode === "grid") {
                    if (shader) {
                      return (
                        <article
                          key={cardKey}
                          data-pack-card={pack.fileName}
                          title={pack.fileName}
                          className={`group relative rounded-2xl p-3 flex items-center gap-3 transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-ink/[0.09] hover:bg-ink/[0.11]"
                              : pack.enabled
                                ? "bg-ink/[0.036] hover:bg-ink/[0.06]"
                                : "bg-ink/[0.02] hover:bg-ink/[0.045]"
                          }`}
                        >
                          <button
                            type="button"
                            data-pack-details
                            onClick={() => openDetails(pack)}
                            aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                            className={`rounded-xl shrink-0 cursor-pointer hover:opacity-85 ${
                              pack.enabled ? "" : "opacity-55"
                            }`}
                          >
                            <PackThumbnail pack={pack} sizeClass="w-11 h-11" />
                          </button>

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              data-pack-details
                              onClick={() => openDetails(pack)}
                              className={`block max-w-full text-left text-[13px] font-semibold truncate cursor-pointer hover:underline decoration-ink/30 underline-offset-2 ${
                                pack.enabled
                                  ? "text-(color:--text-primary)"
                                  : "text-(color:--text-muted)"
                              }`}
                            >
                              {pack.displayName}
                            </button>
                            {isConfiguredShader ? (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-(color:--text-muted)">
                                <SlidersHorizontal className="w-2.5 h-2.5" />
                                <span>{t("shadersConfiguredBadge")}</span>
                              </div>
                            ) : (
                              <div className="mt-0.5 text-[11px] text-(color:--text-muted)/60 truncate">
                                {t("worldsDefaultMode")}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <ConfirmMorphIconButton
                              onConfirm={() => run({ type: "delete", packs: [pack] })}
                              disabled={busy}
                              title={t(actions.delete)}
                              confirmTitle={t("delete")}
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              sizeClass="w-6 h-6 rounded-md"
                              className="text-(color:--text-muted)/60 hover:text-tone-danger-icon hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 opacity-100 scale-[1.04]"
                            />
                            {togglePack(pack)}
                          </div>
                        </article>
                      );
                    }

                    return (
                      <article
                        key={cardKey}
                        data-pack-card={pack.fileName}
                        title={pack.fileName}
                        className={`group relative rounded-2xl p-3 flex flex-col gap-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-ink/[0.09] hover:bg-ink/[0.11]"
                            : pack.enabled
                              ? "bg-ink/[0.036] hover:bg-ink/[0.06]"
                              : "bg-ink/[0.02] hover:bg-ink/[0.045]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            data-pack-details
                            onClick={() => openDetails(pack)}
                            aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                            className={`rounded-xl shrink-0 cursor-pointer hover:opacity-85 ${
                              pack.enabled ? "" : "opacity-55"
                            }`}
                          >
                            <PackThumbnail pack={pack} sizeClass="w-11 h-11" />
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <ConfirmMorphIconButton
                              onConfirm={() => run({ type: "delete", packs: [pack] })}
                              disabled={busy}
                              title={t(actions.delete)}
                              confirmTitle={t("delete")}
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              sizeClass="w-6 h-6 rounded-md"
                              className="text-(color:--text-muted)/60 hover:text-tone-danger-icon hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 opacity-100 scale-[1.04]"
                            />
                            {togglePack(pack)}
                          </div>
                        </div>

                        <div className="min-w-0">
                          <button
                            type="button"
                            data-pack-details
                            onClick={() => openDetails(pack)}
                            className={`block max-w-full text-left text-[13px] font-semibold truncate cursor-pointer hover:underline decoration-ink/30 underline-offset-2 ${
                              pack.enabled
                                ? "text-(color:--text-primary)"
                                : "text-(color:--text-muted) line-through"
                            }`}
                          >
                            {pack.displayName}
                          </button>
                          {description ? (
                            <p className="text-[11.5px] leading-[1.4] text-(color:--text-muted) line-clamp-2 mt-0.5">
                              {description}
                            </p>
                          ) : (
                            <p className="text-[11px] font-mono text-(color:--text-muted)/70 truncate mt-0.5">
                              {pack.fileName}
                            </p>
                          )}
                        </div>
                      </article>
                    );
                  }

                  // Default flat list (borderless, no banner, no metadata footer)
                  return (
                    <article
                      key={cardKey}
                      data-pack-card={pack.fileName}
                      title={pack.fileName}
                      className={`group px-2 py-2 rounded-lg flex items-center gap-3 transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-ink/[0.08] hover:bg-ink/[0.1]"
                          : "hover:bg-ink/[0.035]"
                      }`}
                    >
                      <button
                        type="button"
                        data-pack-details
                        onClick={() => openDetails(pack)}
                        aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                        className={`rounded-xl shrink-0 cursor-pointer hover:opacity-85 ${
                          pack.enabled ? "" : "opacity-55"
                        }`}
                      >
                        <PackThumbnail pack={pack} sizeClass={shader ? "w-9 h-9" : "w-10 h-10"} />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            data-pack-details
                            onClick={() => openDetails(pack)}
                            className={`text-left text-[13.5px] font-medium truncate cursor-pointer hover:underline decoration-ink/30 underline-offset-2 ${
                              pack.enabled
                                ? "text-(color:--text-primary)"
                                : shader
                                  ? "text-(color:--text-muted)"
                                  : "text-(color:--text-muted) line-through"
                            }`}
                          >
                            {pack.displayName}
                          </button>
                          {isConfiguredShader && (
                            <span className="h-5 px-2 rounded-md bg-ink/[0.06] text-(color:--text-muted) text-[11px] font-medium inline-flex items-center gap-1 shrink-0">
                              <SlidersHorizontal className="w-2.5 h-2.5" />
                              <span>{t("shadersConfiguredBadge")}</span>
                            </span>
                          )}
                        </div>
                        {description && (
                          <p className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                            {description}
                          </p>
                        )}
                      </div>

                      {rowActions}
                      {togglePack(pack)}
                    </article>
                  );
                })}
              </div>
            )}
          </ScrollArea>

          {selected.length > 0 && (
            <div className="mt-2 pt-2 border-t border-(--border-subtle) flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={filtered.length === 0}
                  aria-label={t("selectAllMods")}
                  aria-pressed={allVisibleSelected}
                  onClick={selection.toggleAllVisible}
                  className={`w-4 h-4 rounded-[5px] border flex items-center justify-center cursor-pointer disabled:opacity-40 ${
                    allVisibleSelected ? "bg-accent border-accent text-on-accent" : "border-(--border-strong) text-(color:--text-primary)"
                  }`}
                >
                  {allVisibleSelected ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : <Minus className="w-2.5 h-2.5 stroke-[3]" />}
                </button>
                <span className="text-[12px] font-medium text-(color:--text-primary) tabular-nums">{selected.length} {t("selectedModsLabel")}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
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
                <ConfirmMorphButton
                  onConfirm={() => run({ type: "delete", packs: selected })}
                  disabled={busy}
                  label={t("delete")}
                  confirmLabel={`${t("delete")} (${selected.length})`}
                  icon={<Trash2 className="w-3 h-3 shrink-0" />}
                />
                <button
                  type="button"
                  onClick={clearSelection}
                  title={t("clearSelection")}
                  aria-label={t("clearSelection")}
                  className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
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
  sectionActions: ContentSectionActions;
  search: string;
  viewMode: WorldsViewMode;
  onClearSearch: () => void;
}

function getWorldModeMeta(
  world: WorldSummary,
  t: ReturnType<typeof useT>["t"]
): { label: string; textClass: string; dotClass: string; isHardcore: boolean } {
  const mode = world.hardcore ? "hardcore" : world.gameType.toLowerCase();
  switch (mode) {
    case "hardcore":
      return {
        label: t("worldsModeHardcore"),
        textClass: "text-tone-danger",
        dotClass: "bg-tone-danger",
        isHardcore: true,
      };
    case "creative":
      return {
        label: t("worldsModeCreative"),
        textClass: "text-tone-info",
        dotClass: "bg-tone-info",
        isHardcore: false,
      };
    case "adventure":
      return {
        label: t("worldsModeAdventure"),
        textClass: "text-violet-300 light:text-violet-700",
        dotClass: "bg-violet-400 light:bg-violet-600",
        isHardcore: false,
      };
    case "spectator":
      return {
        label: t("worldsModeSpectator"),
        textClass: "text-(color:--text-secondary)",
        dotClass: "bg-(color:--text-muted)",
        isHardcore: false,
      };
    default:
      return {
        label: t("worldsModeSurvival"),
        textClass: "text-tone-success",
        dotClass: "bg-tone-success",
        isHardcore: false,
      };
  }
}

function WorldThumb({
  world,
  sizeClass,
  isHardcore,
}: {
  world: WorldSummary;
  sizeClass: string;
  isHardcore: boolean;
}) {
  if (world.iconData) {
    return (
      <img
        src={world.iconData}
        alt={world.displayName}
        className={`${sizeClass} rounded-xl object-cover shrink-0 bg-(--bg-recessed)`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-xl shrink-0 flex items-center justify-center`}
      style={{
        background: isHardcore
          ? "linear-gradient(145deg, rgba(239,68,68,0.22) 0%, color-mix(in srgb, var(--bg-recessed) 90%, transparent) 100%)"
          : "linear-gradient(145deg, rgba(70,201,127,0.18) 0%, color-mix(in srgb, var(--bg-recessed) 92%, transparent) 100%)",
      }}
    >
      <Globe className="w-5 h-5 text-(color:--text-muted)/60" />
    </div>
  );
}

export function WorldsTab({
  instance,
  activeAccount,
  mods,
  sectionActions,
  search,
  viewMode,
  onClearSearch,
}: WorldsTabProps) {
  const { t, lang } = useT();
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [backingUpFolder, setBackingUpFolder] = useState<string | null>(null);
  const [copiedSeedFolder, setCopiedSeedFolder] = useState<string | null>(null);
  const [menuFolder, setMenuFolder] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuAnchorRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuFolder) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || menuAnchorRef.current?.contains(target)) {
        return;
      }
      setMenuFolder(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuFolder(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuFolder]);

  const {
    data: worldsData,
    isPending: isLoadingWorldsQuery,
    refetch,
  } = useQuery({
    queryKey: ["instance-worlds", instance.id],
    queryFn: () => riftApi.listInstanceWorlds(instance.id),
  });
  const worlds = worldsData ?? emptyWorlds;
  const isLoadingWorlds = isLoadingWorldsQuery && worldsData === undefined;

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

  return (
    <div className="flex-1 min-h-0 flex flex-col pt-3">
      {/* World Showcase Cards */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pb-2"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        {isLoadingWorlds ? null : worlds.length === 0 ? (
          <ContentEmptyState
            icon={<SolarWorldsIcon active size={28} />}
            title={t("worldsEmpty")}
            primaryLabel={sectionActions.browseLabel}
            iconOnly
            onPrimaryAction={sectionActions.openCatalog}
            secondaryAction={{
              icon: <SolarFolderOpenIcon size={15} />,
              label: sectionActions.folderLabel,
              onClick: sectionActions.openFolder,
            }}
          />
        ) : filtered.length === 0 ? (
          <div className="min-h-[160px] flex flex-col items-center justify-center gap-2 text-[12px] text-(color:--text-muted) py-6">
            <span>{t("nothingFound")}</span>
            <button
              type="button"
              onClick={onClearSearch}
              className="h-7 px-2.5 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("resetFilter")}
            </button>
          </div>
        ) : (
          (() => {
            const renderWorldMetaText = (world: WorldSummary, includeDatapacks = true) => {
              const lastPlayedIso = world.lastPlayedMs
                ? new Date(world.lastPlayedMs).toISOString()
                : null;
              const parts: string[] = [];
              if (world.versionName) parts.push(world.versionName);
              if (lastPlayedIso) parts.push(formatRelativeDate(lastPlayedIso, lang));
              parts.push(formatFileSize(world.sizeBytes));
              if (includeDatapacks && world.datapackCount > 0) {
                parts.push(`${t("worldsDatapacks")}: ${world.datapackCount}`);
              }
              return parts.join(" · ");
            };

            const openWorldMenu = (e: React.MouseEvent<HTMLButtonElement>, folderName: string) => {
              menuAnchorRef.current = e.currentTarget;
              setMenuFolder((prev) => (prev === folderName ? null : folderName));
            };

            const menuWorld = menuFolder
              ? filtered.find((w) => w.folderName === menuFolder) ?? null
              : null;

            const renderWorldMenuButton = (world: WorldSummary) => (
              <button
                type="button"
                onClick={(e) => openWorldMenu(e, world.folderName)}
                title={t("contentMoreActions")}
                aria-label={t("contentMoreActions")}
                aria-expanded={menuFolder === world.folderName}
                aria-haspopup="menu"
                className="w-8 h-8 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            );

            const menuPortal =
              menuWorld &&
              createPortal(
                <FixedMenu ref={menuRef} anchorRef={menuAnchorRef} align="right">
                  {menuWorld.seed && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void handleCopySeed(menuWorld);
                        setMenuFolder(null);
                      }}
                      className={MENU_ITEM}
                    >
                      <Copy className="w-3.5 h-3.5 text-(color:--text-muted)" />
                      <span>{t("worldsCopySeed")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void riftApi.openFolder(`${instance.path}/saves/${menuWorld.folderName}`);
                      setMenuFolder(null);
                    }}
                    className={MENU_ITEM}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-(color:--text-muted)" />
                    <span>{t("worldsOpenFolder")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(backingUpFolder)}
                    onClick={() => {
                      void handleBackupWorld(menuWorld);
                      setMenuFolder(null);
                    }}
                    className={MENU_ITEM}
                  >
                    <Archive className="w-3.5 h-3.5 text-(color:--text-muted)" />
                    <span>{t("worldsBackup")}</span>
                  </button>
                  <ConfirmMorphMenuItem
                    onConfirm={() => {
                      deleteMutation.mutate(menuWorld.folderName);
                      setMenuFolder(null);
                    }}
                    disabled={deleteMutation.isPending}
                    label={t("worldsDeleteTitle")}
                    confirmLabel={t("delete")}
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    className={MENU_ITEM_DANGER}
                  />
                </FixedMenu>,
                document.body
              );

            if (viewMode === "list") {
              return (
                <>
                  <div className="flex flex-col gap-0.5 pb-2">
                    {filtered.map((world) => {
                      const mode = getWorldModeMeta(world, t);
                      const isBackingUp = backingUpFolder === world.folderName;
                      return (
                        <div
                          key={world.folderName}
                          className="group px-2 py-2 rounded-xl hover:bg-ink/[0.038] flex items-center gap-3 transition-colors"
                        >
                          <WorldThumb world={world} sizeClass="w-12 h-12" isHardcore={mode.isHardcore} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <h3 className="text-[13.5px] font-semibold tracking-tight text-(color:--text-primary) truncate">
                                {world.displayName}
                              </h3>
                              <span className={`inline-flex items-center gap-1.5 text-[11.5px] font-medium shrink-0 ${mode.textClass}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${mode.dotClass}`} />
                                <span>{mode.label}</span>
                              </span>
                            </div>
                            <p className="text-[11.5px] text-(color:--text-muted) tabular-nums truncate mt-0.5">
                              {renderWorldMetaText(world)}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={Boolean(activeSession)}
                              onClick={() => handleQuickPlay(world)}
                              className="h-8 px-3 rounded-lg btn-play text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span className="hidden @[540px]:inline">{t("worldsQuickPlay")}</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(backingUpFolder)}
                              onClick={() => void handleBackupWorld(world)}
                              title={t("worldsBackup")}
                              aria-label={t("worldsBackup")}
                              className="w-8 h-8 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
                            >
                              {isBackingUp ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Archive className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {renderWorldMenuButton(world)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {menuPortal}
                </>
              );
            }

            if (viewMode === "hero") {
              const [featured, ...rest] = filtered;
              const featuredMode = getWorldModeMeta(featured, t);
              const featuredBackingUp = backingUpFolder === featured.folderName;
              return (
                <>
                  <div className="flex flex-col gap-3 pb-2">
                    <div className="rounded-2xl bg-ink/[0.036] hover:bg-ink/[0.05] p-4 flex flex-col @[560px]:flex-row @[560px]:items-center gap-4 transition-colors">
                      <WorldThumb
                        world={featured}
                        sizeClass="w-20 h-20"
                        isHardcore={featuredMode.isHardcore}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <h3 className="text-[16px] font-semibold tracking-tight text-(color:--text-primary) truncate">
                            {featured.displayName}
                          </h3>
                          <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium shrink-0 ${featuredMode.textClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${featuredMode.dotClass}`} />
                            <span>{featuredMode.label}</span>
                          </span>
                        </div>
                        <p className="text-[12px] text-(color:--text-muted) tabular-nums">
                          {renderWorldMetaText(featured)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(activeSession)}
                          onClick={() => handleQuickPlay(featured)}
                          className="h-9 px-4 rounded-xl btn-play text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{t("worldsQuickPlay")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(backingUpFolder)}
                          onClick={() => void handleBackupWorld(featured)}
                          title={t("worldsBackup")}
                          className="h-9 px-3 rounded-xl bg-ink/[0.055] hover:bg-ink/[0.1] text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                        >
                          {featuredBackingUp ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                          <span className="hidden @[720px]:inline">
                            {featuredBackingUp ? t("worldsBackingUp") : t("worldsBackup")}
                          </span>
                        </button>
                        {renderWorldMenuButton(featured)}
                      </div>
                    </div>

                    {rest.length > 0 && (
                      <div
                        data-smooth-reflow="grid"
                        className="grid grid-cols-1 @[560px]:grid-cols-2 @[980px]:grid-cols-3 gap-2.5"
                      >
                        {rest.map((world) => {
                          const mode = getWorldModeMeta(world, t);
                          return (
                            <div
                              key={world.folderName}
                              className="group rounded-2xl bg-ink/[0.032] hover:bg-ink/[0.055] p-3 flex items-center gap-3 transition-colors"
                            >
                              <WorldThumb world={world} sizeClass="w-12 h-12" isHardcore={mode.isHardcore} />
                              <div className="min-w-0 flex-1">
                                <h3 className="text-[13px] font-semibold text-(color:--text-primary) truncate">
                                  {world.displayName}
                                </h3>
                                <p className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5 tabular-nums">
                                  <span className={mode.textClass}>{mode.label}</span>
                                  {world.lastPlayedMs
                                    ? ` · ${formatRelativeDate(new Date(world.lastPlayedMs).toISOString(), lang)}`
                                    : ""}
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={Boolean(activeSession)}
                                  onClick={() => handleQuickPlay(world)}
                                  title={t("worldsQuickPlay")}
                                  aria-label={t("worldsQuickPlay")}
                                  className="w-8 h-8 rounded-lg btn-play flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                                >
                                  <Play className="w-3.5 h-3.5 fill-current" />
                                </button>
                                {renderWorldMenuButton(world)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {menuPortal}
                </>
              );
            }

            // Redesigned borderless soft tiles
            return (
              <div
                data-smooth-reflow="grid"
                className="grid grid-cols-1 @[580px]:grid-cols-2 @[1040px]:grid-cols-3 gap-2.5 pb-2"
              >
                {filtered.map((world) => {
                  const mode = getWorldModeMeta(world, t);
                  const isBackingUp = backingUpFolder === world.folderName;
                  const seedCopied = copiedSeedFolder === world.folderName;

                  return (
                    <div
                      key={world.folderName}
                      className="@container group rounded-2xl bg-ink/[0.032] hover:bg-ink/[0.055] p-3.5 flex flex-col justify-between gap-3 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <WorldThumb world={world} sizeClass="w-14 h-14" isHardcore={mode.isHardcore} />
                        <div className="min-w-0 flex-1">
                          <h3 className="text-[14px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-snug">
                            {world.displayName}
                          </h3>
                          <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11.5px] text-(color:--text-muted) tabular-nums">
                            <span className={`inline-flex items-center gap-1.5 font-medium ${mode.textClass}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${mode.dotClass}`} />
                              <span>{mode.label}</span>
                            </span>
                            {world.versionName && <span>{world.versionName}</span>}
                            <span>{formatFileSize(world.sizeBytes)}</span>
                          </div>
                          {(world.lastPlayedMs || world.datapackCount > 0) && (
                            <div className="mt-0.5 flex items-center flex-wrap gap-x-2 text-[11px] text-(color:--text-muted)/75 tabular-nums">
                              {world.lastPlayedMs && (
                                <span>{formatRelativeDate(new Date(world.lastPlayedMs).toISOString(), lang)}</span>
                              )}
                              {world.datapackCount > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="w-2.5 h-2.5 opacity-70" />
                                  {world.datapackCount}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={Boolean(activeSession)}
                          onClick={() => handleQuickPlay(world)}
                          className="h-8 px-3 rounded-lg btn-play text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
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
                            aria-label={t("worldsBackup")}
                            className="w-8 h-8 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
                          >
                            {isBackingUp ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {world.seed && (
                            <button
                              type="button"
                              onClick={() => void handleCopySeed(world)}
                              title={`${t("worldsCopySeed")}: ${world.seed}`}
                              aria-label={t("worldsCopySeed")}
                              className="w-8 h-8 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                            >
                              {seedCopied ? (
                                <Check className="w-3.5 h-3.5 text-tone-success" />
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
                            className="w-8 h-8 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>

                          <ConfirmMorphIconButton
                            onConfirm={() => deleteMutation.mutate(world.folderName)}
                            disabled={deleteMutation.isPending}
                            title={t("worldsDeleteTitle")}
                            confirmTitle={t("worldsDeleteConfirm")}
                            icon={<Trash2 className="w-3.5 h-3.5" />}
                            sizeClass="w-8 h-8 rounded-lg"
                            className="bg-ink/[0.045] hover:bg-red-500/12 text-(color:--text-muted)/75 hover:text-tone-danger-icon"
                            confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 scale-[1.04]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
      </ScrollArea>
    </div>
  );
}
