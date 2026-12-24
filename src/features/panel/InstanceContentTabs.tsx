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
} from "@/shared/ui/ConfirmMorphButton";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { usePackSelection } from "@/features/panel/contentSelection";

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
        className={`${sizeClass} rounded-xl object-cover border border-(--border-default) bg-(--bg-recessed) shadow-(--shadow-floating) shrink-0`}
        style={resource && pack.iconData ? { imageRendering: "pixelated" } : undefined}
      />
    );
  }

  return (
    <div className={`${sizeClass} rounded-xl bg-ink/[0.045] border border-(--border-subtle) flex items-center justify-center shrink-0`}>
      <FallbackIcon className={`w-4.5 h-4.5 ${theme.icon}`} />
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
  sectionActions: ContentSectionActions;
  search: string;
  onClearSearch: () => void;
}

export function InstalledPacksTab({
  instance,
  kind,
  mods,
  sectionActions,
  search,
  onClearSearch,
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
          <ScrollArea className="flex-1 min-h-0 -mr-3" viewportClassName="pr-3 pt-3 pb-2" trackInset={4} fadeEdges>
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
            trackInset={4}
            fadeEdges
          >
            {packs.length === 0 ? (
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
                <button type="button" onClick={onClearSearch} className={PACK_BUTTON}>
                  {t("resetFilter")}
                </button>
              </div>
            ) : (
              <div
                data-smooth-reflow="grid"
                onMouseDown={selection.handleMouseDown}
                onClickCapture={selection.handleClickCapture}
                className="grid grid-cols-1 @[560px]:grid-cols-2 @[920px]:grid-cols-3 @[1280px]:grid-cols-4 gap-2.5 select-none"
              >
                {filtered.map((pack) => {
                  const baseFileName = pack.fileName.replace(/\.disabled$/i, "");
                  const cardKey =
                    (packBaseKeyCounts.get(baseFileName) ?? 0) > 1
                      ? pack.fileName
                      : baseFileName;
                  const isSelected = selection.files.has(pack.fileName);
                  const thumbnail = (
                    <button
                      type="button"
                      data-pack-details
                      onClick={() => openDetails(pack)}
                      aria-label={`${pack.displayName} — ${t("catalogTabOverview")}`}
                      className={`rounded-xl shrink-0 cursor-pointer hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-(--focus-ring) ${
                        pack.enabled ? "" : "opacity-55"
                      }`}
                    >
                      <PackThumbnail pack={pack} sizeClass="w-11 h-11" />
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
                          : "border-(--border-strong) bg-(--bg-recessed)/80 text-transparent hover:border-ink/60"
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </button>
                  );

                  return (
                    <article
                      key={cardKey}
                      data-pack-card={pack.fileName}
                      className={`group relative overflow-hidden rounded-2xl border flex flex-col transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-accent/8 border-accent-text/50"
                          : pack.enabled
                            ? "bg-ink/[0.032] border-(--border-subtle) hover:border-(--border-default)"
                            : "bg-ink/[0.018] border-(--border-subtle) hover:border-(--border-default)"
                      }`}
                    >
                      <PackBanner pack={pack} className="h-[68px] px-3.5 pt-3">
                        <div className="relative flex items-center gap-2.5">
                          {thumbnail}
                          {pack.enabled && (
                            <span
                              title={t("modsFilterEnabled")}
                              className="w-2 h-2 rounded-full bg-tone-success ring-2 ring-(color:--bg-panel)/60"
                            />
                          )}
                        </div>
                        <div className="absolute top-3 right-3.5 flex items-center gap-2">
                          {togglePack(pack)}
                          {checkbox}
                        </div>
                      </PackBanner>

                      <div className="px-3.5 pt-1.5 pb-3 flex flex-col gap-2.5 flex-1 justify-between">
                        <div className="min-w-0">
                          <button
                            type="button"
                            data-pack-details
                            onClick={() => openDetails(pack)}
                            title={pack.displayName}
                            className={`block max-w-full text-left text-[13.5px] font-semibold hover:underline decoration-ink/30 underline-offset-2 truncate cursor-pointer focus-visible:outline-none focus-visible:underline ${
                              pack.enabled ? "text-(color:--text-primary)" : "text-(color:--text-muted) line-through"
                            }`}
                          >
                            {pack.displayName}
                          </button>
                          {"description" in pack && pack.description ? (
                            <p className="text-[11.5px] leading-[1.45] text-(color:--text-muted) line-clamp-2 mt-1">{pack.description}</p>
                          ) : (
                            <p className="text-[11px] font-mono text-(color:--text-muted) truncate mt-0.5">{pack.fileName}</p>
                          )}
                        </div>

                        <div className="pt-2 border-t border-(--border-subtle) flex items-center justify-between gap-2">
                          <PackMetadata pack={pack} />
                          <div className="flex items-center gap-1 shrink-0">
                            {pack.projectId && (
                              <button
                                type="button"
                                onClick={() => void riftApi.openUrl(`https://modrinth.com/${kind}/${pack.projectId}`)}
                                title={t("catalogOpenModrinth")}
                                aria-label={t("catalogOpenModrinth")}
                                className="w-6 h-6 rounded-md text-(color:--text-muted)/70 hover:text-(color:--text-primary) hover:bg-ink/[0.07] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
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
                              className="text-(color:--text-muted)/70 hover:text-tone-danger-icon hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 opacity-100 scale-[1.04]"
                            />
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
  onClearSearch: () => void;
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
        className: "bg-red-500/12 border-red-500/25 text-tone-danger",
        isHardcore: true,
      };
    case "creative":
      return {
        label: t("worldsModeCreative"),
        className: "bg-sky-500/12 border-sky-500/25 text-tone-info",
        isHardcore: false,
      };
    case "adventure":
      return {
        label: t("worldsModeAdventure"),
        className: "bg-violet-500/12 border-violet-500/25 text-violet-300 light:text-violet-700",
        isHardcore: false,
      };
    case "spectator":
      return {
        label: t("worldsModeSpectator"),
        className: "bg-ink/[0.08] border-(--border-default) text-(color:--text-secondary)",
        isHardcore: false,
      };
    default:
      return {
        label: t("worldsModeSurvival"),
        className: "bg-tone-success/14 border-tone-success/22 text-tone-success",
        isHardcore: false,
      };
  }
}

export function WorldsTab({
  instance,
  activeAccount,
  mods,
  sectionActions,
  search,
  onClearSearch,
}: WorldsTabProps) {
  const { t, lang } = useT();
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [backingUpFolder, setBackingUpFolder] = useState<string | null>(null);
  const [copiedSeedFolder, setCopiedSeedFolder] = useState<string | null>(null);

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
        trackInset={4}
        fadeEdges
      >
        {worlds.length === 0 ? (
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
          <div
            data-smooth-reflow="grid"
            className="grid grid-cols-1 @[600px]:grid-cols-2 @[1040px]:grid-cols-3 gap-3"
          >
            {filtered.map((world) => {
              const modeBadge = getWorldModeBadge(world, t);
              const lastPlayedIso = world.lastPlayedMs
                ? new Date(world.lastPlayedMs).toISOString()
                : null;
              const isBackingUp = backingUpFolder === world.folderName;
              const seedCopied = copiedSeedFolder === world.folderName;

              return (
                <div
                  key={world.folderName}
                  className="@container group relative overflow-hidden rounded-2xl bg-ink/[0.03] border border-(--border-subtle) hover:border-(--border-default) hover:bg-ink/[0.045] p-3.5 flex flex-col justify-between gap-3 transition-all duration-150"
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
                        className="w-[74px] h-[74px] rounded-xl object-cover border border-(--border-default) shadow-(--shadow-floating) shrink-0 bg-(--bg-recessed)"
                      />
                    ) : (
                      <div
                        className="w-[74px] h-[74px] rounded-xl border border-(--border-subtle) shrink-0 flex flex-col items-center justify-center relative overflow-hidden"
                        style={{
                          background: modeBadge.isHardcore
                            ? "linear-gradient(155deg, rgba(239,68,68,0.22) 0%, color-mix(in srgb, var(--bg-recessed) 90%, transparent) 100%)"
                            : "linear-gradient(155deg, rgba(70,201,127,0.16) 0%, color-mix(in srgb, var(--bg-recessed) 92%, transparent) 100%)",
                        }}
                      >
                        <Globe className="w-6 h-6 text-(color:--text-muted)/60" />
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
                          <span className="h-5 px-1.5 rounded-md bg-ink/[0.05] border border-(--border-subtle) text-[10.5px] font-mono tabular-nums text-(color:--text-secondary) inline-flex items-center leading-none">
                            {world.versionName}
                          </span>
                        )}

                        {world.cheatsEnabled && (
                          <span className="h-5 px-1.5 rounded-md bg-ink/[0.045] border border-(--border-subtle) text-[10.5px] text-(color:--text-muted) inline-flex items-center gap-1 leading-none">
                            <Terminal className="w-2.5 h-2.5 opacity-70" />
                            <span>{t("worldsCheats")}</span>
                          </span>
                        )}

                        {world.datapackCount > 0 && (
                          <span className="h-5 px-1.5 rounded-md bg-ink/[0.045] border border-(--border-subtle) text-[10.5px] text-(color:--text-muted) inline-flex items-center gap-1 leading-none font-mono tabular-nums">
                            <Layers className="w-2.5 h-2.5 opacity-70" />
                            <span>{world.datapackCount}</span>
                          </span>
                        )}
                      </div>

                      {/* Secondary metadata line */}
                      <div className="mt-2 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-(color:--text-muted)/80 tabular-nums">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <HardDrive className="w-2.5 h-2.5 opacity-70" />
                          {formatFileSize(world.sizeBytes)}
                        </span>
                        {lastPlayedIso && (
                          <>
                            <span className="text-(color:--text-subtle)">·</span>
                            <span>{formatRelativeDate(lastPlayedIso, lang)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bottom action bar */}
                  <div className="relative pt-2.5 border-t border-(--border-subtle) flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={Boolean(activeSession)}
                      onClick={() => handleQuickPlay(world)}
                      className="h-7.5 px-3 rounded-lg btn-play text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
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
                        className="h-7.5 px-2.5 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                      >
                        {isBackingUp ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Archive className="w-3 h-3 text-(color:--text-muted)" />
                        )}
                        <span className="hidden @[340px]:inline">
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
                          className="w-7.5 h-7.5 rounded-lg bg-ink/[0.04] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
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
                        className="w-7.5 h-7.5 rounded-lg bg-ink/[0.04] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>

                      <ConfirmMorphIconButton
                        onConfirm={() => deleteMutation.mutate(world.folderName)}
                        disabled={deleteMutation.isPending}
                        title={t("worldsDeleteTitle")}
                        confirmTitle={t("worldsDeleteConfirm")}
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        sizeClass="w-7.5 h-7.5 rounded-lg"
                        className="bg-ink/[0.04] hover:bg-red-500/12 text-(color:--text-muted)/75 hover:text-tone-danger-icon"
                        confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 scale-[1.04]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
