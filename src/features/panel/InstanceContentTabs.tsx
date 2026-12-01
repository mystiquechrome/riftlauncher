import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

// Deterministic atmospheric gradient pair for shader cards without external artwork
const SHADER_THEMES = [
  {
    bg: "linear-gradient(135deg, rgba(251, 191, 36, 0.22) 0%, rgba(249, 115, 22, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    glow: "rgba(251, 191, 36, 0.34)",
    icon: "text-amber-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(56, 189, 248, 0.22) 0%, rgba(99, 102, 241, 0.12) 48%, rgba(24, 24, 27, 0.4) 100%)",
    glow: "rgba(56, 189, 248, 0.34)",
    icon: "text-sky-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(167, 139, 250, 0.22) 0%, rgba(236, 72, 153, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    glow: "rgba(167, 139, 250, 0.34)",
    icon: "text-violet-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(52, 211, 153, 0.20) 0%, rgba(20, 184, 166, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    glow: "rgba(52, 211, 153, 0.32)",
    icon: "text-emerald-300",
  },
  {
    bg: "linear-gradient(135deg, rgba(251, 113, 133, 0.20) 0%, rgba(192, 132, 252, 0.10) 48%, rgba(24, 24, 27, 0.4) 100%)",
    glow: "rgba(251, 113, 133, 0.32)",
    icon: "text-rose-300",
  },
];

function pickShaderTheme(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return SHADER_THEMES[Math.abs(hash) % SHADER_THEMES.length];
}

function PackThumb({
  iconData,
  iconUrl,
  alt,
  pixelated = false,
  sizeClass = "w-13 h-13",
  fallback,
}: {
  iconData?: string | null;
  iconUrl?: string | null;
  alt: string;
  pixelated?: boolean;
  sizeClass?: string;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = iconData ?? iconUrl ?? null;

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        style={
          pixelated && iconData ? { imageRendering: "pixelated" } : undefined
        }
        className={`${sizeClass} rounded-xl object-cover border border-white/[0.10] bg-black/30 shadow-[0_6px_18px_rgba(0,0,0,0.35)] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-xl bg-white/[0.045] border border-white/[0.075] flex items-center justify-center shrink-0`}
    >
      {fallback}
    </div>
  );
}

// ============================================================================
// RESOURCE PACKS TAB
// ============================================================================

interface ResourcePacksTabProps {
  instance: Instance;
}

export function ResourcePacksTab({ instance }: ResourcePacksTabProps) {
  const { t } = useT();
  const openContentCatalog = useLauncherStore((s) => s.openContentCatalog);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(
    null
  );
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    setSearch("");
    setConfirmDeleteFile(null);
  }, [instance.id]);

  const { data: packs = [], refetch } = useQuery({
    queryKey: ["instance-resourcepacks", instance.id],
    queryFn: () => riftApi.listInstanceResourcepacks(instance.id),
  });

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  const toggleMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.toggleInstanceResourcepack(instance.id, fileName),
    onMutate: async (fileName) => {
      await queryClient.cancelQueries({
        queryKey: ["instance-resourcepacks", instance.id],
      });
      const previous = queryClient.getQueryData<InstalledResourcePack[]>([
        "instance-resourcepacks",
        instance.id,
      ]);
      if (previous) {
        queryClient.setQueryData<InstalledResourcePack[]>(
          ["instance-resourcepacks", instance.id],
          previous.map((p) => {
            if (p.fileName !== fileName) return p;
            const nextEnabled = !p.enabled;
            return {
              ...p,
              enabled: nextEnabled,
              fileName: nextEnabled
                ? p.fileName.replace(/\.disabled$/, "")
                : `${p.fileName}.disabled`,
            };
          })
        );
      }
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-resourcepacks", instance.id], updated);
    },
    onError: (err, _fileName, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(
          ["instance-resourcepacks", instance.id],
          ctx.previous
        );
      }
      pushToast(err, "error");
    },
  });

  const installLocalMutation = useMutation({
    mutationFn: (filePaths: string[]) =>
      riftApi.installLocalResourcepacks(instance.id, filePaths),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-resourcepacks", instance.id], updated);
      pushToast(t("saved"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.deleteInstanceResourcepack(instance.id, fileName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-resourcepacks", instance.id], updated);
      setConfirmDeleteFile(null);
    },
    onError: (err) => pushToast(err, "error"),
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let mounted = true;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDragging(true);
        } else if (payload.type === "leave") {
          setIsDragging(false);
        } else if (payload.type === "drop") {
          setIsDragging(false);
          const zipPaths = payload.paths.filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith(".zip") || lower.endsWith(".zip.disabled");
          });
          if (zipPaths.length > 0) {
            installLocalMutation.mutate(zipPaths);
          }
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [instance.id]);

  const handleImportZip = async () => {
    try {
      const paths = await riftApi.pickZipFiles(t("resourcepacksImportZip"));
      if (paths.length > 0) {
        installLocalMutation.mutate(paths);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packs;
    return packs.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.fileName.toLowerCase().includes(q) ||
        (p.description?.toLowerCase().includes(q) ?? false)
    );
  }, [packs, search]);

  const enabledCount = useMemo(
    () => packs.filter((p) => p.enabled).length,
    [packs]
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => (f as File & { path?: string }).path ?? f.name)
          .filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith(".zip") || lower.endsWith(".zip.disabled");
          });
        if (paths.length > 0) {
          installLocalMutation.mutate(paths);
        }
      }}
      className="relative flex-1 min-h-0 flex flex-col pt-3 view-enter"
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-accent-text/60 bg-(--bg-panel)/95 flex flex-col items-center justify-center gap-2 text-accent-text">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">
            {t("resourcepacksDropHint")}
          </span>
        </div>
      )}

      {/* Toolbar */}
      {packs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12.5px] font-medium text-white/70">
              {t("tabResourcepacks")}
            </span>
            <span className="text-[11.5px] text-white/32 font-mono tabular-nums">
              {enabledCount}/{packs.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 justify-end ml-auto">
            {(packs.length >= 3 || search.length > 0) && (
              <div className="relative w-[132px] @[460px]:w-[176px]">
                <Search className="w-3 h-3 text-white/28 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("resourcepacksSearchPlaceholder")}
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
              onClick={() =>
                void riftApi.openFolder(`${instance.path}/resourcepacks`)
              }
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
                disabled={installLocalMutation.isPending}
                title={t("importLocal")}
                aria-label={t("importLocal")}
                className="w-7 h-7 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45"
              >
                <SolarUploadIcon size={14} />
              </button>
            )}

            <button
              type="button"
              onClick={() => openContentCatalog("resourcepack")}
              className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white/90 hover:text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("addShort")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pb-2"
        trackInset={4}
        fadeEdges
      >
        {packs.length === 0 ? (
          <ContentEmptyState
            icon={<SolarResourcePacksIcon active size={28} />}
            title={t("resourcepacksEmpty")}
            primaryLabel={t("browseCatalog")}
            onPrimaryAction={() => openContentCatalog("resourcepack")}
            onImportLocal={
              isTauriRuntime() ? () => void handleImportZip() : undefined
            }
            importLocalLabel={t("importLocal")}
            importLocalPending={installLocalMutation.isPending}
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
          <div className="grid grid-cols-1 @[600px]:grid-cols-2 gap-2.5">
            {filtered.map((pack) => {
              const isConfirming = confirmDeleteFile === pack.fileName;
              const modrinthUrl = pack.projectId
                ? `https://modrinth.com/resourcepack/${pack.projectId}`
                : null;

              return (
                <div
                  key={pack.fileName}
                  className={`group relative overflow-hidden rounded-2xl border p-3 flex flex-col justify-between gap-2.5 transition-all duration-150 ${
                    pack.enabled
                      ? "bg-white/[0.032] border-white/[0.08] hover:border-white/[0.15] hover:bg-white/[0.048]"
                      : "bg-white/[0.018] border-white/[0.05] opacity-60 hover:opacity-85"
                  }`}
                >
                  {/* Subtle ambient icon bleed when enabled */}
                  {pack.enabled && (pack.iconData || pack.iconUrl) && (
                    <img
                      src={pack.iconData ?? pack.iconUrl ?? undefined}
                      alt=""
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-10 -left-8 w-36 h-36 object-cover opacity-[0.12] blur-2xl scale-125"
                    />
                  )}

                  <div className="relative flex items-start gap-3 min-w-0">
                    <PackThumb
                      iconData={pack.iconData}
                      iconUrl={pack.iconUrl}
                      alt={pack.displayName}
                      pixelated
                      sizeClass="w-[54px] h-[54px]"
                      fallback={<ImageIcon className="w-5 h-5 text-white/30" />}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {modrinthUrl ? (
                            <button
                              type="button"
                              onClick={() => void riftApi.openUrl(modrinthUrl)}
                              className="text-left text-[13.5px] font-semibold text-(color:--text-primary) hover:text-white hover:underline decoration-white/30 underline-offset-2 truncate max-w-full block cursor-pointer"
                            >
                              {pack.displayName}
                            </button>
                          ) : (
                            <h3 className="text-[13.5px] font-semibold text-(color:--text-primary) truncate">
                              {pack.displayName}
                            </h3>
                          )}
                        </div>

                        <Switch
                          checked={pack.enabled}
                          tone="subtle"
                          onChange={() => toggleMutation.mutate(pack.fileName)}
                          ariaLabel={`Toggle ${pack.displayName}`}
                        />
                      </div>

                      {pack.description ? (
                        <p className="text-[11.5px] leading-[1.45] text-white/52 line-clamp-2 mt-1">
                          {pack.description}
                        </p>
                      ) : (
                        <p className="text-[11px] font-mono text-white/30 truncate mt-1">
                          {pack.fileName}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Metadata & actions footer */}
                  <div className="relative pt-2 border-t border-white/[0.055] flex items-center justify-between gap-2">
                    <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                      {pack.source === "modrinth" && (
                        <span
                          title="Modrinth"
                          className="h-5 px-1.5 rounded-md bg-[#1bd96a]/10 border border-[#1bd96a]/20 text-[#1bd96a] inline-flex items-center gap-1 text-[10px] font-medium"
                        >
                          <ModrinthMark className="w-2.5 h-2.5" />
                        </span>
                      )}
                      {pack.packFormat !== null && (
                        <span className="h-5 px-1.5 rounded-md bg-white/[0.045] border border-white/[0.06] text-[10.5px] font-mono tabular-nums text-white/50 inline-flex items-center">
                          {t("resourcepacksFormatLabel")} {pack.packFormat}
                        </span>
                      )}
                      <span className="text-[10.5px] font-mono tabular-nums text-white/35">
                        {formatFileSize(pack.sizeBytes)}
                      </span>
                      {pack.isDirectory && (
                        <span className="h-5 px-1.5 rounded-md bg-white/[0.04] text-[10px] text-white/40 inline-flex items-center">
                          dir
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFile(null)}
                            className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-white/80 cursor-pointer"
                          >
                            {t("cancel")}
                          </button>
                          <button
                            type="button"
                            disabled={deleteMutation.isPending}
                            onClick={() => deleteMutation.mutate(pack.fileName)}
                            className="h-6 px-2 rounded-md bg-danger hover:bg-danger-hover text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                          >
                            {t("delete")}
                          </button>
                        </>
                      ) : (
                        <>
                          {modrinthUrl && (
                            <button
                              type="button"
                              onClick={() => void riftApi.openUrl(modrinthUrl)}
                              title={t("catalogOpenModrinth")}
                              className="w-6 h-6 rounded-md text-white/30 hover:text-white/80 hover:bg-white/[0.07] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFile(pack.fileName)}
                            title={t("resourcepacksDeleteTitle")}
                            aria-label={t("resourcepacksDeleteTitle")}
                            className="w-6 h-6 rounded-md text-white/30 hover:text-red-400 hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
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

// ============================================================================
// SHADERS TAB
// ============================================================================

interface ShadersTabProps {
  instance: Instance;
  mods: InstalledMod[];
}

export function ShadersTab({ instance, mods }: ShadersTabProps) {
  const { t } = useT();
  const openContentCatalog = useLauncherStore((s) => s.openContentCatalog);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(
    null
  );
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    setSearch("");
    setConfirmDeleteFile(null);
  }, [instance.id]);

  const { data: shaders = [], refetch } = useQuery({
    queryKey: ["instance-shaderpacks", instance.id],
    queryFn: () => riftApi.listInstanceShaderpacks(instance.id),
  });

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  const hasShaderEngine = useMemo(() => {
    return mods.some((m) => {
      if (!m.enabled) return false;
      const haystack = `${m.modId ?? ""} ${m.displayName} ${m.fileName}`.toLowerCase();
      return (
        haystack.includes("iris") ||
        haystack.includes("oculus") ||
        haystack.includes("optifine") ||
        haystack.includes("optifabric")
      );
    });
  }, [mods]);

  const toggleMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.toggleInstanceShaderpack(instance.id, fileName),
    onMutate: async (fileName) => {
      await queryClient.cancelQueries({
        queryKey: ["instance-shaderpacks", instance.id],
      });
      const previous = queryClient.getQueryData<InstalledShaderPack[]>([
        "instance-shaderpacks",
        instance.id,
      ]);
      if (previous) {
        queryClient.setQueryData<InstalledShaderPack[]>(
          ["instance-shaderpacks", instance.id],
          previous.map((s) => {
            if (s.fileName !== fileName) return s;
            const nextEnabled = !s.enabled;
            return {
              ...s,
              enabled: nextEnabled,
              fileName: nextEnabled
                ? s.fileName.replace(/\.disabled$/, "")
                : `${s.fileName}.disabled`,
            };
          })
        );
      }
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-shaderpacks", instance.id], updated);
    },
    onError: (err, _fileName, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(
          ["instance-shaderpacks", instance.id],
          ctx.previous
        );
      }
      pushToast(err, "error");
    },
  });

  const installLocalMutation = useMutation({
    mutationFn: (filePaths: string[]) =>
      riftApi.installLocalShaderpacks(instance.id, filePaths),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-shaderpacks", instance.id], updated);
      pushToast(t("saved"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.deleteInstanceShaderpack(instance.id, fileName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-shaderpacks", instance.id], updated);
      setConfirmDeleteFile(null);
    },
    onError: (err) => pushToast(err, "error"),
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let mounted = true;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDragging(true);
        } else if (payload.type === "leave") {
          setIsDragging(false);
        } else if (payload.type === "drop") {
          setIsDragging(false);
          const zipPaths = payload.paths.filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith(".zip") || lower.endsWith(".zip.disabled");
          });
          if (zipPaths.length > 0) {
            installLocalMutation.mutate(zipPaths);
          }
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [instance.id]);

  const handleImportZip = async () => {
    try {
      const paths = await riftApi.pickZipFiles(t("shadersImportZip"));
      if (paths.length > 0) {
        installLocalMutation.mutate(paths);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return shaders;
    return shaders.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.fileName.toLowerCase().includes(q)
    );
  }, [shaders, search]);

  const enabledCount = useMemo(
    () => shaders.filter((s) => s.enabled).length,
    [shaders]
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => (f as File & { path?: string }).path ?? f.name)
          .filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith(".zip") || lower.endsWith(".zip.disabled");
          });
        if (paths.length > 0) {
          installLocalMutation.mutate(paths);
        }
      }}
      className="relative flex-1 min-h-0 flex flex-col pt-3 view-enter"
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-accent-text/60 bg-(--bg-panel)/95 flex flex-col items-center justify-center gap-2 text-accent-text">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">{t("shadersDropHint")}</span>
        </div>
      )}

      {/* Toolbar */}
      {shaders.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12.5px] font-medium text-white/70">
              {t("tabShaders")}
            </span>
            <span className="text-[11.5px] text-white/32 font-mono tabular-nums">
              {enabledCount}/{shaders.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 justify-end ml-auto">
            {(shaders.length >= 3 || search.length > 0) && (
              <div className="relative w-[132px] @[460px]:w-[176px]">
                <Search className="w-3 h-3 text-white/28 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("shadersSearchPlaceholder")}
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
              onClick={() =>
                void riftApi.openFolder(`${instance.path}/shaderpacks`)
              }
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
                disabled={installLocalMutation.isPending}
                title={t("importLocal")}
                aria-label={t("importLocal")}
                className="w-7 h-7 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45"
              >
                <SolarUploadIcon size={14} />
              </button>
            )}

            <button
              type="button"
              onClick={() => openContentCatalog("shader")}
              className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white/90 hover:text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("addShort")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Quiet inline Iris / Oculus reminder only once shader packs are installed */}
      {shaders.length > 0 && !hasShaderEngine && instance.loader !== "vanilla" && (
        <div className="mb-2.5 pb-2 border-b border-white/[0.06] flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SolarShadersIcon
              active
              size={14}
              className="text-amber-300/80 shrink-0"
            />
            <span className="text-[11.5px] text-white/55 truncate">
              {t("shadersNoEngineHint")}
            </span>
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

      {/* Shader gallery cards */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pb-2"
        trackInset={4}
        fadeEdges
      >
        {shaders.length === 0 ? (
          <ContentEmptyState
            icon={<SolarShadersIcon active size={28} />}
            title={t("shadersEmpty")}
            primaryLabel={t("browseCatalog")}
            onPrimaryAction={() => openContentCatalog("shader")}
            onImportLocal={
              isTauriRuntime() ? () => void handleImportZip() : undefined
            }
            importLocalLabel={t("importLocal")}
            importLocalPending={installLocalMutation.isPending}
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
          <div className="grid grid-cols-1 @[560px]:grid-cols-2 gap-2.5">
            {filtered.map((shader) => {
              const theme = pickShaderTheme(shader.displayName);
              const isConfirming = confirmDeleteFile === shader.fileName;
              const modrinthUrl = shader.projectId
                ? `https://modrinth.com/shader/${shader.projectId}`
                : null;

              return (
                <div
                  key={shader.fileName}
                  className={`group relative overflow-hidden rounded-2xl border flex flex-col transition-all duration-150 ${
                    shader.enabled
                      ? "bg-white/[0.03] border-white/[0.085] hover:border-white/[0.16]"
                      : "bg-white/[0.018] border-white/[0.05] opacity-60 hover:opacity-85"
                  }`}
                >
                  {/* Atmospheric prism header strip */}
                  <div
                    className="relative h-[68px] px-3.5 pt-3 flex items-start justify-between overflow-hidden"
                    style={{ backgroundImage: theme.bg }}
                  >
                    {shader.iconUrl && (
                      <img
                        src={shader.iconUrl}
                        alt=""
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.26] blur-[18px] scale-125"
                      />
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/5 via-transparent to-(--bg-panel)/95"
                    />

                    {/* Shader emblem */}
                    <div className="relative flex items-center gap-2.5 min-w-0">
                      <PackThumb
                        iconUrl={shader.iconUrl}
                        alt={shader.displayName}
                        sizeClass="w-11 h-11"
                        fallback={
                          <Sparkles className={`w-4.5 h-4.5 ${theme.icon}`} />
                        }
                      />
                      {shader.enabled && (
                        <span
                          className="w-2 h-2 rounded-full bg-accent-text shadow-[0_0_10px_var(--accent)] shrink-0"
                          title={t("modsFilterEnabled")}
                        />
                      )}
                    </div>

                    <div className="relative shrink-0">
                      <Switch
                        checked={shader.enabled}
                        tone="subtle"
                        onChange={() => toggleMutation.mutate(shader.fileName)}
                        ariaLabel={`Toggle ${shader.displayName}`}
                      />
                    </div>
                  </div>

                  {/* Body */}
                  <div className="px-3.5 pt-1.5 pb-3 flex flex-col gap-2.5 flex-1 justify-between">
                    <div className="min-w-0">
                      {modrinthUrl ? (
                        <button
                          type="button"
                          onClick={() => void riftApi.openUrl(modrinthUrl)}
                          className="text-left text-[13.5px] font-semibold text-(color:--text-primary) hover:text-white hover:underline decoration-white/30 underline-offset-2 truncate max-w-full block cursor-pointer"
                        >
                          {shader.displayName}
                        </button>
                      ) : (
                        <h3 className="text-[13.5px] font-semibold text-(color:--text-primary) truncate">
                          {shader.displayName}
                        </h3>
                      )}
                      <div className="text-[11px] font-mono text-white/34 truncate mt-0.5">
                        {shader.fileName}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-white/[0.055] flex items-center justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                        {shader.source === "modrinth" && (
                          <span
                            title="Modrinth"
                            className="h-5 px-1.5 rounded-md bg-[#1bd96a]/10 border border-[#1bd96a]/20 text-[#1bd96a] inline-flex items-center"
                          >
                            <ModrinthMark className="w-2.5 h-2.5" />
                          </span>
                        )}
                        {shader.hasConfig && (
                          <span className="h-5 px-1.5 rounded-md bg-accent/14 border border-accent-text/22 text-accent-text text-[10.5px] font-medium inline-flex items-center gap-1">
                            <SlidersHorizontal className="w-2.5 h-2.5" />
                            <span>{t("shadersConfiguredBadge")}</span>
                          </span>
                        )}
                        <span className="text-[10.5px] font-mono tabular-nums text-white/38">
                          {formatFileSize(shader.sizeBytes)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFile(null)}
                              className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-white/80 cursor-pointer"
                            >
                              {t("cancel")}
                            </button>
                            <button
                              type="button"
                              disabled={deleteMutation.isPending}
                              onClick={() =>
                                deleteMutation.mutate(shader.fileName)
                              }
                              className="h-6 px-2 rounded-md bg-danger hover:bg-danger-hover text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                            >
                              {t("delete")}
                            </button>
                          </>
                        ) : (
                          <>
                            {modrinthUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  void riftApi.openUrl(modrinthUrl)
                                }
                                title={t("catalogOpenModrinth")}
                                className="w-6 h-6 rounded-md text-white/30 hover:text-white/80 hover:bg-white/[0.07] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteFile(shader.fileName)
                              }
                              title={t("shadersDeleteTitle")}
                              aria-label={t("shadersDeleteTitle")}
                              className="w-6 h-6 rounded-md text-white/30 hover:text-red-400 hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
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
