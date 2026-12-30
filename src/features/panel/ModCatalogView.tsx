import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDownUp,
  Check,
  Compass,
  Cpu,
  Download,
  Droplets,
  Eye,
  Globe,
  Grid2x2,
  Layers,
  LayoutGrid,
  Library,
  Loader2,
  Monitor,
  Moon,
  Package,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  Wrench,
  X,
  Zap,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { getFixedPoint } from "@/shared/zoom";
import {
  formatCompactNumber,
  formatFileSize,
  formatRelativeDate,
  translate,
  type TranslationKey,
} from "@/shared/i18n";
import type {
  CatalogSource,
  Instance,
  ModInstallProgress,
  ModrinthProjectDetails,
  ModrinthSearchHit,
  ModrinthSort,
  ModrinthVersion,
} from "@/shared/types";
import {
  useLauncherStore,
  useT,
  type ModrinthContentKind,
} from "@/app/store";
import { LoaderIcon } from "@/shared/ui/LoaderIcon";
import { ModrinthMark } from "@/shared/ui/ModrinthMark";
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_PRIMARY,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MENU_SURFACE,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  CatalogCategoryFilter,
  CatalogFilterLayout,
  CatalogFiltersButton,
  type CatalogCategory,
} from "@/features/panel/CatalogFilters";
import {
  ModrinthProjectDetail,
  VersionChangelogExpander,
  type ModrinthDetailTab,
} from "@/features/panel/ModrinthProjectDetail";
import { CatalogKindSwitcher } from "@/features/panel/CatalogKindSwitcher";
import { WorldCatalogView } from "@/features/panel/WorldCatalogView";

interface ModCatalogViewProps {
  instance: Instance;
}

const PAGE_SIZE = 20;

const MOD_CATEGORIES: CatalogCategory[] = [
  { id: "optimization", labelKey: "catalogCatOptimization", icon: Zap },
  { id: "utility", labelKey: "catalogCatUtility", icon: Wrench },
  { id: "decoration", labelKey: "catalogCatDecoration", icon: Palette },
  { id: "technology", labelKey: "catalogCatTechnology", icon: Cpu },
  { id: "magic", labelKey: "catalogCatMagic", icon: Sparkles },
  { id: "adventure", labelKey: "catalogCatAdventure", icon: Compass },
  { id: "worldgen", labelKey: "catalogCatWorldgen", icon: Globe },
  { id: "storage", labelKey: "catalogCatStorage", icon: Archive },
  { id: "library", labelKey: "catalogCatLibrary", icon: Library },
];

const RESOURCEPACK_CATEGORIES: CatalogCategory[] = [
  { id: "16x", labelKey: "catalogRpCat16x", icon: Grid2x2 },
  { id: "32x", labelKey: "catalogRpCat32x", icon: LayoutGrid },
  { id: "64x", labelKey: "catalogRpCat64x", icon: Layers },
  { id: "simplistic", labelKey: "catalogRpCatSimplistic", icon: Palette },
  { id: "realistic", labelKey: "catalogRpCatRealistic", icon: Eye },
  { id: "tweaks", labelKey: "catalogRpCatTweaks", icon: Wrench },
  { id: "gui", labelKey: "catalogRpCatGui", icon: Monitor },
  { id: "audio", labelKey: "catalogRpCatAudio", icon: Volume2 },
  { id: "vanilla-like", labelKey: "catalogRpCatVanillaLike", icon: Sparkles },
];

const SHADER_CATEGORIES: CatalogCategory[] = [
  { id: "atmospheric", labelKey: "catalogShaderCatAtmospheric", icon: Sun },
  { id: "realistic", labelKey: "catalogShaderCatRealistic", icon: Eye },
  { id: "semi-realistic", labelKey: "catalogShaderCatSemiRealistic", icon: Layers },
  { id: "fantasy", labelKey: "catalogShaderCatFantasy", icon: Sparkles },
  { id: "cartoon", labelKey: "catalogShaderCatCartoon", icon: Palette },
  { id: "vanilla-like", labelKey: "catalogShaderCatVanillaLike", icon: Compass },
  { id: "shadows", labelKey: "catalogShaderCatShadows", icon: Moon },
  { id: "reflections", labelKey: "catalogShaderCatReflections", icon: Droplets },
];

const CATEGORIES_BY_KIND: Record<ModrinthContentKind, CatalogCategory[]> = {
  mod: MOD_CATEGORIES,
  resourcepack: RESOURCEPACK_CATEGORIES,
  shader: SHADER_CATEGORIES,
};

interface InstalledCatalogEntry {
  fileName: string;
  displayName: string;
  source?: string | null;
  projectId: string | null;
  versionId: string | null;
  modId?: string | null;
}

const SORT_OPTIONS: { id: ModrinthSort; labelKey: TranslationKey }[] = [
  { id: "relevance", labelKey: "catalogSortRelevance" },
  { id: "downloads", labelKey: "catalogSortDownloads" },
  { id: "updated", labelKey: "catalogSortUpdated" },
  { id: "newest", labelKey: "catalogSortNewest" },
  { id: "follows", labelKey: "catalogSortFollows" },
];

function ModIcon({
  src,
  alt,
}: {
  src: string | null;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-12 h-12 rounded-xl object-cover border border-(--border-subtle) shrink-0 bg-(--bg-recessed)"
      />
    );
  }

  return (
    <div className="w-12 h-12 rounded-xl bg-ink/[0.04] border border-(--border-subtle) flex items-center justify-center shrink-0">
      <Package className="w-5 h-5 text-(color:--text-muted)" />
    </div>
  );
}

function hitFromProjectDetails(d: ModrinthProjectDetails): ModrinthSearchHit {
  return {
    projectId: d.id,
    slug: d.slug,
    title: d.title,
    description: d.description,
    author: "",
    iconUrl: d.iconUrl,
    color: d.color,
    featuredGallery: d.gallery.find((g) => g.featured)?.url ?? null,
    gallery: d.gallery.map((g) => g.url),
    downloads: d.downloads,
    follows: d.followers,
    categories: d.categories,
    displayCategories: d.categories,
    clientSide: d.clientSide,
    serverSide: d.serverSide,
    versions: d.gameVersions,
    dateModified: d.updated,
    latestVersion: null,
  };
}

function getPreReleaseTone(vtype: string): string {
  if (vtype === "beta") {
    return "text-tone-warn bg-amber-500/12 border-amber-500/30";
  }
  if (vtype === "alpha") {
    return "text-tone-danger bg-red-500/12 border-red-500/25";
  }
  return "text-(color:--text-muted) bg-ink/[0.05] border-(--border-subtle)";
}

interface CatalogActionButtonProps {
  installProgress?: ModInstallProgress;
  isInstalled: boolean;
  isDeleting: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  installLabel: string;
  installedLabel: string;
  removeLabel: string;
  onInstall: () => void;
  onRemove: () => void;
}

function CatalogActionButton({
  installProgress,
  isInstalled,
  isDeleting,
  disabled = false,
  size = "sm",
  installLabel,
  installedLabel,
  removeLabel,
  onInstall,
  onRemove,
}: CatalogActionButtonProps) {
  const { t } = useT();
  const dimClass =
    size === "md"
      ? "h-9 w-[126px] rounded-xl text-[12.5px]"
      : "h-7 w-[108px] rounded-lg text-[11.5px]";

  if (installProgress) {
    const pct = Math.max(0, Math.min(100, Math.round(installProgress.progress)));
    return (
      <div
        role="progressbar"
        aria-label={t("catalogInstalling")}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className={`relative overflow-hidden ${dimClass} shrink-0 select-none border border-(--border-subtle) bg-ink/[0.04] flex items-center justify-center`}
      >
        <div
          className="absolute inset-y-0 left-0 bg-tone-info/14 motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out"
          style={{ width: `${pct}%` }}
        />
        <span className="relative flex items-center gap-1.5 whitespace-nowrap leading-none font-medium text-(color:--text-primary) tabular-nums">
          <Loader2 aria-hidden="true" className="w-3 h-3 shrink-0 text-tone-info motion-safe:animate-spin" />
          <span className="w-[4ch] text-center">{pct}%</span>
        </span>
      </div>
    );
  }

  if (isInstalled) {
    return (
      <button
        type="button"
        disabled={isDeleting}
        onClick={onRemove}
        title={removeLabel}
        className={`group/btn ${dimClass} bg-tone-success/12 hover:bg-red-500/16 border border-tone-success/20 hover:border-red-500/30 font-medium text-tone-success hover:text-tone-danger flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0`}
      >
        <span className="flex items-center gap-1.5 group-hover/btn:hidden">
          <Check className="w-3 h-3 shrink-0" />
          <span>{installedLabel}</span>
        </span>
        <span className="hidden items-center gap-1.5 group-hover/btn:flex">
          {isDeleting ? (
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          ) : (
            <Trash2 className="w-3 h-3 shrink-0" />
          )}
          <span>{removeLabel}</span>
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onInstall}
      className={`${
        size === "md"
          ? `${BTN_PRIMARY}`
          : `${dimClass} bg-ink/[0.08] hover:bg-ink/[0.15] active:bg-ink/[0.12] text-(color:--text-primary) font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0`
      } disabled:opacity-40 disabled:pointer-events-none shrink-0`}
    >
      <Download className={size === "md" ? "w-3.5 h-3.5 shrink-0" : "w-3 h-3 shrink-0"} />
      <span>{installLabel}</span>
    </button>
  );
}

function CatalogDependencyStatus({ name }: { name: string }) {
  const { t } = useT();
  const label = t("catalogDownloadingDependency");

  return (
    <span
      role="status"
      title={`${label} ${name}`}
      className="flex min-w-0 items-center gap-1.5 leading-4 text-[11.5px] text-(color:--text-secondary)"
    >
      <Library aria-hidden="true" className="w-3 h-3 shrink-0 text-tone-info/75" />
      <span className="truncate">{t("catalogDependency")} · {name}</span>
    </span>
  );
}

export function ModCatalogView({ instance }: ModCatalogViewProps) {
  const catalogKind = useLauncherStore((s) => s.catalogKind);
  return catalogKind === "world"
    ? <WorldCatalogView key={instance.id} instance={instance} />
    : <ModrinthCatalogView instance={instance} catalogKind={catalogKind} />;
}

function ModrinthCatalogView({ instance, catalogKind }: ModCatalogViewProps & {
  catalogKind: ModrinthContentKind;
}) {
  const { t, lang } = useT();
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const catalogSource = useLauncherStore((s) => s.catalogSource);
  const setCatalogSource = useLauncherStore((s) => s.setCatalogSource);
  const catalogTarget = useLauncherStore((s) => s.catalogTarget);
  const clearCatalogTarget = useLauncherStore((s) => s.clearCatalogTarget);
  const activeInstalls = useLauncherStore((s) => s.modInstalls[instance.id]);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const isCurseForge = catalogSource === "curseforge";
  const isPackKind = catalogKind !== "mod";
  const activeCategories = CATEGORIES_BY_KIND[catalogKind];

  const searchInputRef = useRef<HTMLInputElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const filterSidebarId = useId();

  const [rawQuery, setRawQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<ModrinthSort>("downloads");
  const [sortTouched, setSortTouched] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [filterByMcVersion, setFilterByMcVersion] = useState(true);
  const [extraHits, setExtraHits] = useState<ModrinthSearchHit[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchScopeRef = useRef("");
  const [isDraggingMods, setIsDraggingMods] = useState(false);

  const [deletingFiles, setDeletingFiles] = useState<Record<string, boolean>>(
    {}
  );
  const [catalogContextMenu, setCatalogContextMenu] = useState<{
    hit: ModrinthSearchHit;
    x: number;
    y: number;
  } | null>(null);
  const catalogContextMenuRef = useRef<HTMLDivElement>(null);

  // Inline detail sub-view
  const [selectedHit, setSelectedHit] = useState<ModrinthSearchHit | null>(null);
  const [detailTab, setDetailTab] = useState<ModrinthDetailTab>("overview");
  const [detailFilterVersion, setDetailFilterVersion] = useState(true);
  const [detailNoExactNotice, setDetailNoExactNotice] = useState(false);
  const [openedFromOverview, setOpenedFromOverview] = useState(false);
  const [resolvingTarget, setResolvingTarget] = useState(false);
  const lightboxOpenRef = useRef(false);

  const closeFilters = useCallback(() => {
    setFiltersOpen(false);
    filtersButtonRef.current?.focus();
  }, []);

  const handleSourceChange = useCallback(
    (next: CatalogSource) => {
      if (next === catalogSource) return;
      setCatalogSource(next);
      setSelectedCategory(null);
      setSelectedHit(null);
      setExtraHits([]);
      setDetailNoExactNotice(false);
      setOpenedFromOverview(false);
      setResolvingTarget(false);
      setCatalogContextMenu(null);
    },
    [catalogSource, setCatalogSource]
  );

  // Reset search state when switching instances or catalog content kind
  useEffect(() => {
    setRawQuery("");
    setDebouncedQuery("");
    setSort("downloads");
    setSortTouched(false);
    setFiltersOpen(false);
    setSelectedCategory(null);
    setFilterByMcVersion(true);
    setSelectedHit(null);
    setExtraHits([]);
    setDetailNoExactNotice(false);
    setOpenedFromOverview(false);
    setResolvingTarget(false);
    setCatalogContextMenu(null);
  }, [instance.id, catalogKind]);

  const searchTarget = useLauncherStore((s) => s.searchTarget);
  useEffect(() => {
    if (searchTarget?.view !== "catalog") return;
    setSelectedHit(null);
    setResolvingTarget(false);
    setSelectedCategory(null);
    setExtraHits([]);
    setRawQuery(searchTarget.value);
    setDebouncedQuery(searchTarget.value);
    setSort("relevance");
    setSortTouched(false);
    useLauncherStore.setState({ searchTarget: null });
  }, [searchTarget]);

  // Open the catalog detail from the instance's installed content tab.
  useEffect(() => {
    if (!catalogTarget || catalogTarget.instanceId !== instance.id) {
      return;
    }
    const target = catalogTarget;
    clearCatalogTarget();
    if (target.projectId) {
      setResolvingTarget(false);
      setOpenedFromOverview(true);
      setDetailTab(target.tab ?? "overview");
      setDetailFilterVersion(true);
      setDetailNoExactNotice(false);
      setSelectedHit({
        projectId: target.projectId,
        slug: target.modId ?? target.projectId,
        title: target.displayName,
        description: target.description ?? "",
        author: "",
        iconUrl: target.iconUrl ?? target.iconData,
        color: null,
        featuredGallery: null,
        gallery: [],
        downloads: 0,
        follows: 0,
        categories: [],
        displayCategories: [],
        clientSide: "",
        serverSide: "",
        versions: [],
        dateModified: "",
        latestVersion: null,
      });
      return;
    }

    let cancelled = false;
    setResolvingTarget(true);
    setOpenedFromOverview(true);
    setSelectedHit(null);
    setDetailNoExactNotice(false);

    const resolveTarget = async () => {
      const candidates: string[] = [];
      if (target.modId) {
        const clean = target.modId.trim().toLowerCase();
        if (clean) {
          candidates.push(clean);
          const hyphenated = clean.replace(/_/g, "-");
          if (hyphenated !== clean) candidates.push(hyphenated);
        }
      }

      for (const candidate of candidates) {
        try {
          const details = await riftApi.getModrinthProject(candidate);
          if (cancelled) return;
          queryClient.setQueryData(["modrinth-project", details.id], details);
          setSelectedHit(hitFromProjectDetails(details));
          setDetailTab(target.tab ?? "overview");
          setDetailFilterVersion(true);
          setResolvingTarget(false);
          return;
        } catch {
          // try next candidate or fall back to search
        }
      }

      try {
        const loader = instance.loader === "vanilla" ? null : instance.loader;
        const searchQuery = target.modId || target.displayName;
        const res = await riftApi.searchModrinthMods({
          query: searchQuery,
          mcVersion: instance.mcVersion,
          loader,
          sort: "relevance",
          offset: 0,
          limit: 6,
        });
        if (cancelled) return;

        const titleLower = target.displayName.trim().toLowerCase();
        const exact = res.hits.find(
          (h) =>
            candidates.includes(h.slug.toLowerCase()) ||
            h.title.trim().toLowerCase() === titleLower
        );
        if (exact) {
          setSelectedHit(exact);
          setDetailTab(target.tab ?? "overview");
          setDetailFilterVersion(true);
          setResolvingTarget(false);
          return;
        }
      } catch {
        // fall through to search view
      }

      if (cancelled) return;
      setOpenedFromOverview(false);
      setResolvingTarget(false);
      setSort("relevance");
      setSortTouched(true);
      setRawQuery(target.displayName);
      setDebouncedQuery(target.displayName);
    };

    void resolveTarget();
    return () => {
      cancelled = true;
    };
  }, [
    catalogTarget,
    instance.id,
    instance.mcVersion,
    instance.loader,
    clearCatalogTarget,
    queryClient,
  ]);

  // Close catalog context menu on outside click / Escape
  useEffect(() => {
    if (!catalogContextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!catalogContextMenuRef.current?.contains(e.target as Node)) {
        setCatalogContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setCatalogContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [catalogContextMenu]);

  // Autofocus search input on open
  useEffect(() => {
    if (!selectedHit && !resolvingTarget) {
      searchInputRef.current?.focus();
    }
  }, [selectedHit, resolvingTarget]);

  // Debounce search text & auto-switch default sort between downloads/relevance
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = rawQuery.trim();
      setDebouncedQuery(trimmed);
      if (!sortTouched) {
        setSort(trimmed ? "relevance" : "downloads");
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [rawQuery, sortTouched]);

  // Close sort dropdown on outside click
  useEffect(() => {
    if (!sortMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!sortMenuRef.current?.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSortMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [sortMenuOpen]);

  useEffect(() => {
    if (!filtersOpen || selectedHit || resolvingTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sortMenuOpen && !catalogContextMenu) {
        e.preventDefault();
        closeFilters();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [filtersOpen, selectedHit, resolvingTarget, sortMenuOpen, catalogContextMenu, closeFilters]);

  // Intercept Escape when inside mod detail view so it pops back to catalog list
  useEffect(() => {
    if (!selectedHit || openedFromOverview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxOpenRef.current) return;
        e.preventDefault();
        setSelectedHit(null);
        setDetailNoExactNotice(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selectedHit, openedFromOverview]);

  const { data: installedMods = [] } = useQuery({
    queryKey: ["instance-mods", instance.id],
    queryFn: () => riftApi.listInstanceMods(instance.id),
    enabled: catalogKind === "mod",
  });

  const { data: installedResourcepacks = [] } = useQuery({
    queryKey: ["instance-resourcepacks", instance.id],
    queryFn: () => riftApi.listInstanceResourcepacks(instance.id),
    enabled: catalogKind === "resourcepack",
  });

  const { data: installedShaders = [] } = useQuery({
    queryKey: ["instance-shaderpacks", instance.id],
    queryFn: () => riftApi.listInstanceShaderpacks(instance.id),
    enabled: catalogKind === "shader",
  });

  const installedItems: InstalledCatalogEntry[] =
    catalogKind === "resourcepack"
      ? installedResourcepacks
      : catalogKind === "shader"
        ? installedShaders
        : installedMods;

  const installedByProjectId = useMemo(() => {
    const map = new Map<string, InstalledCatalogEntry>();
    for (const m of installedItems) {
      if (!m.projectId) continue;
      const itemSource = m.source === "curseforge" ? "curseforge" : "modrinth";
      if (itemSource === catalogSource) {
        map.set(m.projectId, m);
      }
    }
    return map;
  }, [installedItems, catalogSource]);

  const installedByModId = useMemo(() => {
    const map = new Map<string, InstalledCatalogEntry>();
    for (const m of installedItems) {
      if (m.modId) map.set(m.modId.toLowerCase(), m);
    }
    return map;
  }, [installedItems]);

  const findInstalledForHit = (
    hit: ModrinthSearchHit
  ): InstalledCatalogEntry | null =>
    installedByProjectId.get(hit.projectId) ??
    installedByModId.get(hit.slug.toLowerCase()) ??
    null;

  const loaderFilter =
    catalogKind === "mod" && instance.loader !== "vanilla"
      ? instance.loader
      : null;
  const mcVersionFilter = filterByMcVersion ? instance.mcVersion : null;
  const searchScope = JSON.stringify([
    catalogSource,
    catalogKind,
    debouncedQuery,
    mcVersionFilter,
    loaderFilter,
    selectedCategory,
    sort,
  ]);
  searchScopeRef.current = searchScope;

  const executeCatalogSearch = useCallback(
    (offset: number) => {
      const params = {
        query: debouncedQuery,
        mcVersion: mcVersionFilter,
        loader: loaderFilter,
        categories: selectedCategory ? [selectedCategory] : [],
        sort,
        offset,
        limit: PAGE_SIZE,
      };
      if (isCurseForge) {
        if (catalogKind === "resourcepack") {
          return riftApi.searchCurseForgeResourcepacks(params);
        }
        if (catalogKind === "shader") {
          return riftApi.searchCurseForgeShaders(params);
        }
        return riftApi.searchCurseForgeMods(params);
      }
      if (catalogKind === "resourcepack") {
        return riftApi.searchModrinthResourcepacks(params);
      }
      if (catalogKind === "shader") {
        return riftApi.searchModrinthShaders(params);
      }
      return riftApi.searchModrinthMods(params);
    },
    [
      isCurseForge,
      catalogKind,
      debouncedQuery,
      mcVersionFilter,
      loaderFilter,
      selectedCategory,
      sort,
    ]
  );

  const {
    data: searchData,
    isLoading: isSearching,
    isFetching: isFetchingSearch,
    isError: isSearchError,
    error: searchError,
    refetch: refetchSearch,
  } = useQuery({
    queryKey: [
      isCurseForge ? "curseforge-search" : "modrinth-search",
      catalogKind,
      debouncedQuery,
      mcVersionFilter,
      loaderFilter,
      selectedCategory,
      sort,
    ],
    queryFn: () => executeCatalogSearch(0),
    staleTime: 1000 * 60 * 3,
    retry: 1,
  });

  useEffect(() => {
    setExtraHits([]);
  }, [
    catalogSource,
    catalogKind,
    debouncedQuery,
    mcVersionFilter,
    loaderFilter,
    selectedCategory,
    sort,
  ]);

  const allHits = useMemo(() => {
    const base = searchData?.hits ?? [];
    if (extraHits.length === 0) return base;
    const seen = new Set(base.map((h) => h.projectId));
    return [...base, ...extraHits.filter((h) => !seen.has(h.projectId))];
  }, [searchData?.hits, extraHits]);

  const totalHits = searchData?.totalHits ?? 0;
  const canLoadMore = allHits.length < totalHits;

  const handleLoadMore = async () => {
    if (loadingMore || !canLoadMore) return;
    const requestedScope = searchScopeRef.current;
    setLoadingMore(true);
    try {
      const next = await executeCatalogSearch(allHits.length);
      if (searchScopeRef.current !== requestedScope) return;
      setExtraHits((prev) => [...prev, ...next.hits]);
    } catch (err) {
      if (searchScopeRef.current === requestedScope) {
        pushToast(err, "error");
      }
    } finally {
      setLoadingMore(false);
    }
  };

  // Detail queries
  const { data: projectDetails, isLoading: loadingDetails } = useQuery({
    queryKey: [
      isCurseForge ? "curseforge-project" : "modrinth-project",
      selectedHit?.projectId,
    ],
    queryFn: () =>
      isCurseForge
        ? riftApi.getCurseForgeProject(selectedHit!.projectId)
        : riftApi.getModrinthProject(selectedHit!.projectId),
    enabled: Boolean(selectedHit),
    staleTime: 1000 * 60 * 10,
  });

  const {
    data: projectVersions = [],
    isLoading: loadingVersions,
    isError: versionsError,
  } = useQuery({
    queryKey: [
      isCurseForge ? "curseforge-versions" : "modrinth-versions",
      catalogKind,
      selectedHit?.projectId,
      detailFilterVersion ? instance.mcVersion : null,
      loaderFilter,
    ],
    queryFn: () => {
      if (isCurseForge) {
        return catalogKind === "mod"
          ? riftApi.getCurseForgeProjectVersions(
              selectedHit!.projectId,
              detailFilterVersion ? instance.mcVersion : null,
              loaderFilter
            )
          : riftApi.getCurseForgeContentVersions(
              selectedHit!.projectId,
              detailFilterVersion ? instance.mcVersion : null
            );
      }
      return catalogKind === "mod"
        ? riftApi.getModrinthProjectVersions(
            selectedHit!.projectId,
            detailFilterVersion ? instance.mcVersion : null,
            loaderFilter
          )
        : riftApi.getModrinthContentVersions(
            selectedHit!.projectId,
            detailFilterVersion ? instance.mcVersion : null
          );
    },
    enabled: Boolean(selectedHit),
    staleTime: 1000 * 60 * 5,
  });

  // Local .jar / .zip import mutation
  const installLocalFilesMutation = useMutation({
    mutationFn: async (filePaths: string[]) => {
      if (catalogKind === "resourcepack") {
        const updated = await riftApi.installLocalResourcepacks(
          instance.id,
          filePaths
        );
        queryClient.setQueryData(
          ["instance-resourcepacks", instance.id],
          updated
        );
      } else if (catalogKind === "shader") {
        const updated = await riftApi.installLocalShaderpacks(
          instance.id,
          filePaths
        );
        queryClient.setQueryData(
          ["instance-shaderpacks", instance.id],
          updated
        );
      } else {
        const updated = await riftApi.installInstanceMods(
          instance.id,
          filePaths
        );
        queryClient.setQueryData(["instance-mods", instance.id], updated);
      }
    },
    onSuccess: () => {
      pushToast(t("saved"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const matchesLocalDropExt = useCallback(
    (p: string) => {
      const lower = p.toLowerCase();
      if (catalogKind === "mod") {
        return lower.endsWith(".jar") || lower.endsWith(".jar.disabled");
      }
      return lower.endsWith(".zip") || lower.endsWith(".zip.disabled");
    },
    [catalogKind]
  );

  // Drag-and-drop .jar / .zip support inside the catalog view
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let mounted = true;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDraggingMods(true);
        } else if (payload.type === "leave") {
          setIsDraggingMods(false);
        } else if (payload.type === "drop") {
          setIsDraggingMods(false);
          const matching = payload.paths.filter(matchesLocalDropExt);
          if (matching.length > 0) {
            installLocalFilesMutation.mutate(matching);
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
  }, [instance.id, matchesLocalDropExt]);

  const handleImportLocalFile = async () => {
    try {
      const paths =
        catalogKind === "mod"
          ? await riftApi.pickModFiles()
          : await riftApi.pickZipFiles(
              catalogKind === "resourcepack"
                ? t("resourcepacksImportZip")
                : t("shadersImportZip")
            );
      if (paths.length > 0) {
        installLocalFilesMutation.mutate(paths);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const openModDetail = (
    hit: ModrinthSearchHit,
    options?: { showAllBuilds?: boolean; noExactNotice?: boolean }
  ) => {
    setOpenedFromOverview(false);
    setSelectedHit(hit);
    setDetailTab(options?.noExactNotice ? "versions" : "overview");
    setDetailFilterVersion(
      options?.showAllBuilds ? false : filterByMcVersion
    );
    setDetailNoExactNotice(Boolean(options?.noExactNotice));
  };

  const installCatalogItem = async (
    hit: ModrinthSearchHit,
    explicitVersionId?: string | null
  ) => {
    if (
      !explicitVersionId &&
      !filterByMcVersion &&
      hit.versions.length > 0 &&
      !hit.versions.includes(instance.mcVersion)
    ) {
      openModDetail(hit, { showAllBuilds: true, noExactNotice: true });
      return;
    }

    const { modInstalls, setModInstall } = useLauncherStore.getState();
    const { projectId } = hit;
    const instanceId = instance.id;
    const versionId = explicitVersionId ?? null;
    if (modInstalls[instanceId]?.[projectId]) return;
    setModInstall(instanceId, projectId, {
      title: hit.title,
      versionId,
      progress: { progress: 4, dependency: null },
    });
    let notified = false;
    let finished = false;

    try {
      if (catalogKind === "mod") {
        const installModFn = isCurseForge
          ? riftApi.installCurseForgeMod
          : riftApi.installModrinthMod;
        const res = await installModFn({
          instanceId,
          projectId,
          versionId,
          slug: hit.slug,
          title: hit.title,
          iconUrl: hit.iconUrl,
          onProgress: (progress) => {
            if (finished) return;
            setModInstall(instanceId, projectId, { title: hit.title, versionId, progress });
            if (progress.dependency && !notified) {
              notified = true;
              const { language } = useLauncherStore.getState();
              pushToast(
                `${translate(language, "catalogDownloadingDependency")} ${progress.dependency}`
              );
            }
          },
        });

        queryClient.setQueryData(["instance-mods", instanceId], res.mods);

        if (res.installedDependencies.length === 1) {
          pushToast(
            `${t("catalogInstalledToast")} ${hit.title} (+1 ${t("catalogDepSuffix")}: ${res.installedDependencies[0]})`
          );
        } else if (res.installedDependencies.length > 1) {
          pushToast(
            `${t("catalogInstalledToast")} ${hit.title} (+${res.installedDependencies.length} ${t("catalogDepsSuffix")})`
          );
        } else {
          pushToast(`${t("catalogInstalledToast")} ${hit.title}`);
        }
      } else {
        const installPackFn = isCurseForge
          ? riftApi.installCurseForgeContentPack
          : riftApi.installModrinthContentPack;
        await installPackFn(
          {
            instanceId,
            kind: catalogKind,
            projectId,
            versionId,
            slug: hit.slug,
            title: hit.title,
            iconUrl: hit.iconUrl,
          },
          (progress) => {
            if (finished) return;
            setModInstall(instanceId, projectId, { title: hit.title, versionId, progress });
          }
        );

        await queryClient.invalidateQueries({
          queryKey: [
            catalogKind === "resourcepack"
              ? "instance-resourcepacks"
              : "instance-shaderpacks",
            instanceId,
          ],
        });
        pushToast(`${t("catalogInstalledToast")} ${hit.title}`);
      }
    } catch (err) {
      pushToast(err, "error");
    } finally {
      finished = true;
      setModInstall(instanceId, projectId, null);
    }
  };

  const removeInstalledItem = async (
    item: InstalledCatalogEntry,
    displayTitle?: string
  ) => {
    if (deletingFiles[item.fileName]) return;
    setDeletingFiles((prev) => ({ ...prev, [item.fileName]: true }));
    try {
      if (catalogKind === "resourcepack") {
        const updated = await riftApi.deleteInstanceResourcepack(
          instance.id,
          item.fileName
        );
        queryClient.setQueryData(
          ["instance-resourcepacks", instance.id],
          updated
        );
      } else if (catalogKind === "shader") {
        const updated = await riftApi.deleteInstanceShaderpack(
          instance.id,
          item.fileName
        );
        queryClient.setQueryData(
          ["instance-shaderpacks", instance.id],
          updated
        );
      } else {
        const updated = await riftApi.deleteInstanceMod(
          instance.id,
          item.fileName
        );
        queryClient.setQueryData(["instance-mods", instance.id], updated);
      }
      pushToast(`${t("deletedToast")} ${displayTitle ?? item.displayName}`);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setDeletingFiles((prev) => {
        const next = { ...prev };
        delete next[item.fileName];
        return next;
      });
    }
  };

  const openCatalogContextMenu = (
    e: React.MouseEvent,
    hit: ModrinthSearchHit
  ) => {
    e.preventDefault();
    const { x, y } = getFixedPoint(e);
    setCatalogContextMenu({ hit, x, y });
  };

  const currentSortLabel =
    SORT_OPTIONS.find((o) => o.id === sort)?.labelKey ?? "catalogSortDownloads";

  const selectedInstalled = selectedHit
    ? findInstalledForHit(selectedHit)
    : null;
  const selectedInstall = selectedHit
    ? activeInstalls?.[selectedHit.projectId]
    : undefined;
  const selectedDependency = selectedInstall?.progress.dependency;
  const showDependencyInVersion = detailTab === "versions" &&
    !loadingVersions && !versionsError &&
    projectVersions.some((version) => version.id === selectedInstall?.versionId);

  const dropHintText =
    catalogKind === "resourcepack"
      ? t("resourcepacksDropHint")
      : catalogKind === "shader"
        ? t("shadersDropHint")
        : t("dropModsHint");

  const importLocalLabel =
    catalogKind === "resourcepack"
      ? t("resourcepacksImportZip")
      : catalogKind === "shader"
        ? t("shadersImportZip")
        : t("importJar");

  const searchPlaceholder =
    catalogKind === "resourcepack"
      ? t("catalogSearchResourcepacks")
      : catalogKind === "shader"
        ? t("catalogSearchShaders")
        : t("catalogSearchPlaceholder");

  const resultsUnitLabel =
    catalogKind === "resourcepack"
      ? t("catalogTitleResourcepacks")
      : catalogKind === "shader"
        ? t("catalogTitleShaders")
        : t("catalogResultsCount");

  const catalogKindSwitcher =
    !selectedHit && (instance.loader !== "vanilla" || isPackKind) ? (
      <CatalogKindSwitcher vanilla={instance.loader === "vanilla"} />
    ) : undefined;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingMods(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingMods(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingMods(false);
        const files = Array.from(e.dataTransfer.files);
        const paths = files
          .map((f) => (f as File & { path?: string }).path ?? f.name)
          .filter(matchesLocalDropExt);
        if (paths.length > 0) {
          installLocalFilesMutation.mutate(paths);
        }
      }}
      className="relative h-full flex flex-col gap-3"
    >
      {isDraggingMods && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-(--border-strong) bg-(--bg-panel)/90 flex flex-col items-center justify-center gap-2 text-(color:--text-primary)">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">{dropHintText}</span>
        </div>
      )}

      {/* Top navigation bar */}
      <PanelHeader
        onBack={() => {
          if (openedFromOverview) {
            setPanelMode("overview");
          } else if (selectedHit) {
            setSelectedHit(null);
            setDetailNoExactNotice(false);
          } else {
            setPanelMode("overview");
          }
        }}
        backTitle={t("back")}
        title={
          selectedHit ? (
            isCurseForge ? "CurseForge" : "Modrinth"
          ) : (
            <div className={SEGMENT_TRACK}>
              <button
                type="button"
                aria-pressed={!isCurseForge}
                onClick={() => handleSourceChange("modrinth")}
                className={`${segmentTabClass(!isCurseForge, "sm")} gap-1.5 whitespace-nowrap`}
              >
                <ModrinthMark
                  className={`w-3 h-3 shrink-0 ${!isCurseForge ? "text-[#1bd96a] light:text-[#0f9d4c]" : "opacity-55"}`}
                />
                <span>Modrinth</span>
              </button>
              <button
                type="button"
                aria-pressed={isCurseForge}
                onClick={() => handleSourceChange("curseforge")}
                className={`${segmentTabClass(isCurseForge, "sm")} gap-1.5 whitespace-nowrap`}
              >
                <CurseForgeMark
                  className={`w-3 h-3 shrink-0 ${isCurseForge ? "text-[#f16436] light:text-[#d94d20]" : "opacity-55"}`}
                />
                <span>CurseForge</span>
              </button>
            </div>
          )
        }
        subtitle={
          selectedHit || instance.loader === "vanilla" ? (
            catalogKind === "resourcepack" ? (
              t("catalogTitleResourcepacks")
            ) : catalogKind === "shader" ? (
              t("catalogTitleShaders")
            ) : instance.loader !== "vanilla" ? (
              <span className="inline-flex items-center gap-1">
                <LoaderIcon loader={instance.loader} className="w-3 h-3" />
                <span>{instance.loader}</span>
              </span>
            ) : undefined
          ) : undefined
        }
        center={catalogKindSwitcher}
        bottom={
          catalogKindSwitcher ? (
            <div className="flex justify-center">
              {catalogKindSwitcher}
            </div>
          ) : undefined
        }
        bottomClassName="@xl:hidden"
        actions={
          isTauriRuntime() ? (
            <button
              type="button"
              onClick={() => void handleImportLocalFile()}
              disabled={installLocalFilesMutation.isPending}
              title={importLocalLabel}
              className={`${BTN_SECONDARY_SM} disabled:opacity-50`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden @[560px]:inline">{importLocalLabel}</span>
            </button>
          ) : undefined
        }
      />

      {/* Quiet vanilla notice (only for mods) */}
      {catalogKind === "mod" && instance.loader === "vanilla" && (
        <div className="rounded-xl bg-amber-500/12 border border-amber-500/30 px-3 py-2 flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 text-tone-warn-icon shrink-0" />
          <span className="text-[11.5px] text-tone-warn truncate">
            {t("catalogVanillaNotice")}
          </span>
        </div>
      )}

      {/* DETAIL SUB-VIEW */}
      {resolvingTarget ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 text-[12.5px] text-(color:--text-muted) view-enter">
          <Loader2 className="w-5 h-5 animate-spin text-(color:--text-muted)" />
          <span>{t("catalogLoading")}</span>
        </div>
      ) : selectedHit ? (
        <ModrinthProjectDetail
          source={catalogSource}
          projectType={catalogKind}
          hit={selectedHit}
          details={projectDetails}
          loadingDetails={loadingDetails}
          versions={projectVersions}
          loadingVersions={loadingVersions}
          activeTab={detailTab}
          onTabChange={setDetailTab}
          onLightboxOpenChange={(open) => {
            lightboxOpenRef.current = open;
          }}
          installStatusSlot={selectedDependency && !showDependencyInVersion ? (
            <CatalogDependencyStatus name={selectedDependency} />
          ) : undefined}
          actionSlot={
            <CatalogActionButton
              size="md"
              installProgress={selectedInstall?.progress}
              isInstalled={Boolean(selectedInstalled)}
              isDeleting={Boolean(
                selectedInstalled && deletingFiles[selectedInstalled.fileName]
              )}
              disabled={!loadingVersions && projectVersions.length === 0}
              installLabel={t("catalogInstall")}
              installedLabel={t("catalogInstalled")}
              removeLabel={t("catalogRemove")}
              onInstall={() => {
                const preferred =
                  projectVersions.find((v) => v.versionType === "release") ??
                  projectVersions[0];
                void installCatalogItem(
                  selectedHit,
                  preferred ? preferred.id : null
                );
              }}
              onRemove={() => {
                if (selectedInstalled) {
                  void removeInstalledItem(selectedInstalled, selectedHit.title);
                }
              }}
            />
          }
          noticeSlot={
            detailNoExactNotice ? (
              <div className="rounded-xl bg-amber-500/12 border border-amber-500/30 px-3 py-1.5 text-[11.5px] text-tone-warn">
                {t("catalogNoExactBuild")}
              </div>
            ) : undefined
          }
          versionsFilterSlot={
            <button
              type="button"
              onClick={() => setDetailFilterVersion((v) => !v)}
              className={`h-7 px-2.5 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                detailFilterVersion
                  ? "bg-ink/[0.08] border-(--border-default) text-(color:--text-primary)"
                  : "bg-transparent border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
              }`}
            >
              {detailFilterVersion
                ? `${t("catalogOnlyVersion")} ${instance.mcVersion}`
                : t("catalogAllVersions")}
            </button>
          }
          versionsSlot={
            loadingVersions ? (
              <div className="py-1 space-y-2 animate-pulse">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-12 rounded-lg bg-ink/[0.03]"
                  />
                ))}
              </div>
            ) : versionsError ? (
              <div className="py-10 px-4 text-center text-[12px] text-(color:--text-muted)">
                {t("catalogError")}
              </div>
            ) : projectVersions.length === 0 ? (
              <div className="py-10 px-4 flex flex-col items-center justify-center gap-2.5 text-center">
                <span className="text-[12.5px] text-(color:--text-muted)">
                  {t("catalogVersionsEmpty")}
                </span>
                {detailFilterVersion && (
                  <button
                    type="button"
                    onClick={() => setDetailFilterVersion(false)}
                    className="h-7 px-3 rounded-lg bg-ink/[0.07] hover:bg-ink/[0.12] border border-(--border-subtle) text-[11.5px] text-(color:--text-primary) transition-colors cursor-pointer"
                  >
                    {t("catalogShowAllBuilds")}
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-(--border-subtle)">
                {projectVersions.map((ver: ModrinthVersion) => {
                  const primaryFile =
                    ver.files.find((f) => f.primary) ?? ver.files[0];
                  const isThisInstalled =
                    selectedInstalled?.versionId === ver.id;
                  const isThisInstalling = selectedInstall?.versionId === ver.id;
                  const dependency = isThisInstalling ? selectedDependency : null;
                  const isPreRelease = ver.versionType !== "release";
                  return (
                    <div
                      key={ver.id}
                      className="py-2.5 px-1.5 hover:bg-ink/[0.025] rounded-lg transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                              {ver.name || ver.versionNumber}
                            </span>
                            {isPreRelease && (
                              <span
                                className={`text-[10px] font-medium px-1.5 py-0.5 rounded border leading-none shrink-0 ${getPreReleaseTone(
                                  ver.versionType
                                )}`}
                              >
                                {ver.versionType}
                              </span>
                            )}
                          </div>
                          <div className="relative mt-1">
                            <div className={`flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-(color:--text-muted) font-mono tabular-nums ${dependency ? "invisible" : ""}`}>
                              <span className="truncate max-w-[180px]">
                                {ver.versionNumber}
                              </span>
                              <span>·</span>
                              <span>
                                {ver.gameVersions.slice(0, 3).join(", ")}
                                {ver.gameVersions.length > 3
                                  ? ` +${ver.gameVersions.length - 3}`
                                  : ""}
                              </span>
                              {primaryFile && (
                                <>
                                  <span>·</span>
                                  <span>{formatFileSize(primaryFile.size)}</span>
                                </>
                              )}
                              <span>·</span>
                              <span>
                                {formatRelativeDate(ver.datePublished, lang)}
                              </span>
                            </div>
                            {dependency && (
                              <div className="absolute inset-x-0 top-0">
                                <CatalogDependencyStatus name={dependency} />
                              </div>
                            )}
                          </div>
                        </div>

                        <CatalogActionButton
                          size="sm"
                          installProgress={isThisInstalling ? selectedInstall.progress : undefined}
                          disabled={Boolean(selectedInstall) && !isThisInstalling}
                          isInstalled={isThisInstalled}
                          isDeleting={Boolean(
                            selectedInstalled &&
                              deletingFiles[selectedInstalled.fileName]
                          )}
                          installLabel={t("catalogInstall")}
                          installedLabel={t("catalogInstalled")}
                          removeLabel={t("catalogRemove")}
                          onInstall={() => void installCatalogItem(selectedHit, ver.id)}
                          onRemove={() => {
                            if (selectedInstalled) {
                              void removeInstalledItem(
                                selectedInstalled,
                                selectedHit.title
                              );
                            }
                          }}
                        />
                      </div>

                      <VersionChangelogExpander changelog={ver.changelog} />
                    </div>
                  );
                })}
              </div>
            )
          }
        />
      ) : (
        /* MAIN CATALOG LIST VIEW */
        <>
          {/* Filters + Search + Compatibility toggle + Sort */}
          <div className="flex items-center gap-1.5 shrink-0">
            <CatalogFiltersButton
              ref={filtersButtonRef}
              sidebarId={filterSidebarId}
              open={filtersOpen}
              count={selectedCategory ? 1 : 0}
              onToggle={() => {
                setFiltersOpen((v) => !v);
                setSortMenuOpen(false);
              }}
            />
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-(color:--text-muted)/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={rawQuery}
                onChange={(e) => setRawQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-9 pl-8 pr-7 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none transition-colors"
              />
              {rawQuery && (
                <button
                  type="button"
                  onClick={() => setRawQuery("")}
                  aria-label={t("clear")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* MC Version compatibility filter toggle — quiet neutral active */}
            <button
              type="button"
              onClick={() => setFilterByMcVersion((v) => !v)}
              title={
                filterByMcVersion
                  ? `${t("catalogOnlyVersion")} ${instance.mcVersion}`
                  : t("catalogAllVersions")
              }
              className={`h-9 px-2.5 rounded-xl border text-[11.5px] font-mono tabular-nums transition-colors cursor-pointer shrink-0 ${
                filterByMcVersion
                  ? "bg-ink/[0.1] border-(--border-default) text-(color:--text-primary)"
                  : "bg-transparent border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
              }`}
            >
              {filterByMcVersion ? instance.mcVersion : t("catalogAllVersions")}
            </button>

            {/* Sort selector popover */}
            <div ref={sortMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setSortMenuOpen((v) => !v)}
                title={t(currentSortLabel)}
                aria-label={t(currentSortLabel)}
                className={`h-9 px-2.5 rounded-xl border text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                  sortMenuOpen
                    ? "bg-ink/[0.09] border-(--border-default) text-(color:--text-primary)"
                    : "bg-transparent hover:bg-ink/[0.05] border-(--border-subtle) text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                <ArrowDownUp className="w-3 h-3 text-(color:--text-muted)" />
                <span className="hidden @[500px]:inline">{t(currentSortLabel)}</span>
              </button>

              {sortMenuOpen && (
                <div className={`absolute right-0 top-full mt-1.5 z-40 max-w-[calc(100cqw-16px)] ${MENU_SURFACE}`}>
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSort(opt.id);
                        setSortTouched(true);
                        setSortMenuOpen(false);
                      }}
                      className={`${MENU_ITEM} justify-between`}
                    >
                      <span>{t(opt.labelKey)}</span>
                      {sort === opt.id && (
                        <Check className="w-3.5 h-3.5 text-(color:--text-primary)" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <CatalogFilterLayout
            sidebarId={filterSidebarId}
            open={filtersOpen}
            onClose={closeFilters}
            sidebar={
              <CatalogCategoryFilter
                categories={activeCategories}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
              />
            }
          >
            <ScrollArea className="flex-1 min-h-0" viewportClassName="pr-3.5" trackInsetTop={6} trackInsetBottom={10} fadeEdges>
              {isSearching ? (
                <div className="py-3 space-y-2 animate-pulse">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-[64px] rounded-2xl bg-ink/[0.025] px-2 flex items-center gap-3"
                    >
                      <div className="w-12 h-12 rounded-xl bg-ink/[0.04] shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-40 rounded bg-ink/[0.05]" />
                        <div className="h-3 w-72 max-w-full rounded bg-ink/[0.03]" />
                      </div>
                      <div className="w-16 h-7 rounded-lg bg-ink/[0.04] shrink-0" />
                    </div>
                  ))}
                </div>
              ) : isSearchError ? (
                <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-8 gap-2.5">
                  <AlertCircle className="w-5 h-5 text-tone-danger-icon" />
                  <p className="text-[13px] text-(color:--text-secondary)">
                    {t("catalogError")}
                  </p>
                  <p className="text-[11px] text-(color:--text-muted) max-w-[320px] truncate">
                    {searchError instanceof Error
                      ? searchError.message
                      : String(searchError)}
                  </p>
                  <button
                    type="button"
                    onClick={() => void refetchSearch()}
                    className="mt-1 h-7 px-3 rounded-lg bg-ink/[0.07] hover:bg-ink/[0.12] border border-(--border-subtle) text-[12px] text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{t("catalogRetry")}</span>
                  </button>
                </div>
              ) : allHits.length === 0 ? (
                <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-8 gap-2">
                  <div className="w-9 h-9 rounded-xl bg-ink/[0.04] border border-(--border-subtle) flex items-center justify-center text-(color:--text-muted) mb-1">
                    <Package className="w-4 h-4" />
                  </div>
                  <p className="text-[13px] text-(color:--text-secondary)">
                    {filterByMcVersion && !debouncedQuery && !selectedCategory
                      ? `${t("catalogNoVersionHint")} ${instance.mcVersion}`
                      : t("catalogNoResults")}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    {filterByMcVersion && (
                      <button
                        type="button"
                        onClick={() => setFilterByMcVersion(false)}
                        className="h-7 px-3 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] border border-(--border-default) text-[11.5px] text-(color:--text-primary) transition-colors cursor-pointer"
                      >
                        {t("catalogShowAllVersions")}
                      </button>
                    )}
                    {(rawQuery || selectedCategory) && (
                      <button
                        type="button"
                        onClick={() => {
                          setRawQuery("");
                          setSelectedCategory(null);
                        }}
                        className="h-7 px-3 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                      >
                        {t("resetFilter")}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-(--border-subtle)">
                    {allHits.map((hit) => {
                      const installed = findInstalledForHit(hit);
                      const progress = activeInstalls?.[hit.projectId]?.progress;
                      const previewImg = isPackKind
                        ? (hit.featuredGallery ?? hit.gallery?.[0] ?? null)
                        : null;
                      const visibleCats = (
                        hit.displayCategories.length > 0
                          ? hit.displayCategories
                          : hit.categories
                      )
                        .filter(
                          (c) =>
                            c !== "fabric" &&
                            c !== "neoforge" &&
                            c !== "forge" &&
                            c !== "quilt" &&
                            c !== "iris" &&
                            c !== "optifine"
                        )
                        .slice(0, 3);

                      return (
                        <div
                          key={hit.projectId}
                          role="button"
                          tabIndex={0}
                          onClick={() => openModDetail(hit)}
                          onContextMenu={(e) => openCatalogContextMenu(e, hit)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openModDetail(hit);
                            }
                          }}
                          className="group px-2 py-2.5 hover:bg-ink/[0.03] rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer"
                        >
                          {previewImg ? (
                            <div className="relative w-[92px] h-[54px] rounded-xl overflow-hidden border border-(--border-subtle) bg-(--bg-recessed) shrink-0">
                              <img
                                src={previewImg}
                                alt={hit.title}
                                loading="lazy"
                                className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-200"
                              />
                              {hit.iconUrl && (
                                <img
                                  src={hit.iconUrl}
                                  alt=""
                                  aria-hidden="true"
                                  className="w-5 h-5 rounded-[7px] object-cover border border-white/25 shadow absolute bottom-1 left-1 bg-black/40"
                                />
                              )}
                            </div>
                          ) : (
                            <ModIcon src={hit.iconUrl} alt={hit.title} />
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-1.5 min-w-0">
                              <span className="text-[13px] font-medium text-(color:--text-primary) truncate">
                                {hit.title}
                              </span>
                              <span className="text-[11px] text-(color:--text-muted)/80 truncate max-w-[40%] shrink">
                                {hit.author}
                              </span>
                            </div>

                            <div className="h-4 mt-0.5">
                              {progress?.dependency ? (
                                <CatalogDependencyStatus name={progress.dependency} />
                              ) : (
                                <p className="truncate leading-4 text-[11.5px] text-(color:--text-muted)">
                                  {hit.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 mt-1 text-[10.5px] text-(color:--text-muted)">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-(color:--text-muted)">
                                <Download className="w-2.5 h-2.5" />
                                {formatCompactNumber(hit.downloads)}
                              </span>
                              {visibleCats.map((cat) => (
                                <span
                                  key={cat}
                                  className="px-1.5 py-0.5 rounded bg-ink/[0.04] text-(color:--text-muted) leading-none"
                                >
                                  {cat}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div
                            className="shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <CatalogActionButton
                              size="sm"
                              installProgress={progress}
                              isInstalled={Boolean(installed)}
                              isDeleting={Boolean(
                                installed && deletingFiles[installed.fileName]
                              )}
                              installLabel={t("catalogInstall")}
                              installedLabel={t("catalogInstalled")}
                              removeLabel={t("catalogRemove")}
                              onInstall={() => void installCatalogItem(hit)}
                              onRemove={() => {
                                if (installed) {
                                  void removeInstalledItem(installed, hit.title);
                                }
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {canLoadMore && (
                    <div className="py-3 flex justify-center border-t border-(--border-subtle)">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMore()}
                        className="h-8 px-4 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] border border-(--border-subtle) text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {loadingMore && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>{t("catalogLoadMore")}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </ScrollArea>
          </CatalogFilterLayout>

          {/* Quiet status footer */}
          <div className="pt-1.5 border-t border-(--border-subtle) flex items-center justify-between gap-3 text-[11px] text-(color:--text-muted)/80 shrink-0">
            <span className="font-mono tabular-nums truncate">
              {isFetchingSearch && !isSearching
                ? t("catalogLoading")
                : `${formatCompactNumber(totalHits)} ${resultsUnitLabel} · ${isCurseForge ? "CurseForge" : "Modrinth"}`}
            </span>
            <span className="font-mono tabular-nums truncate">
              {installedItems.length} {t("catalogInstalled")}
            </span>
          </div>
        </>
      )}

      {/* Right-click context menu for catalog items */}
      {catalogContextMenu &&
        createPortal(
          (() => {
            const hit = catalogContextMenu.hit;
            const installed = findInstalledForHit(hit);
            const isInstalling = Boolean(activeInstalls?.[hit.projectId]);
            return (
              <FixedMenu ref={catalogContextMenuRef} point={catalogContextMenu}>
                {!installed && !isInstalling && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setCatalogContextMenu(null);
                      void installCatalogItem(hit);
                    }}
                    className={MENU_ITEM}
                  >
                    <Download className="text-(color:--text-secondary)" />
                    <span>{t("catalogInstall")}</span>
                  </button>
                )}

                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setCatalogContextMenu(null);
                    openModDetail(hit);
                  }}
                  className={MENU_ITEM}
                >
                  <MenuIcon.Package className="text-(color:--text-muted)" />
                  <span>{t("details")}</span>
                </button>

                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setCatalogContextMenu(null);
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(hit.title);
                        pushToast(t("copied"));
                      } catch {
                        pushToast(t("failedToCopy"), "error");
                      }
                    })();
                  }}
                  className={MENU_ITEM}
                >
                  <MenuIcon.Copy className="text-(color:--text-muted)" />
                  <span>{t("copyName")}</span>
                </button>

                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setCatalogContextMenu(null);
                    const cfSection =
                      catalogKind === "resourcepack"
                        ? "texture-packs"
                        : catalogKind === "shader"
                          ? "shaders"
                          : "mc-mods";
                    const targetUrl = isCurseForge
                      ? `https://www.curseforge.com/minecraft/${cfSection}/${hit.slug}`
                      : `https://modrinth.com/${catalogKind}/${hit.slug}`;
                    void riftApi.openUrl(targetUrl);
                  }}
                  className={MENU_ITEM}
                >
                  <MenuIcon.ExternalLink className="text-(color:--text-muted)" />
                  <span>
                    {isCurseForge
                      ? t("catalogOpenCurseforge")
                      : t("catalogOpenModrinth")}
                  </span>
                </button>

                {installed && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setCatalogContextMenu(null);
                      void removeInstalledItem(installed, hit.title);
                    }}
                    className={MENU_ITEM_DANGER}
                  >
                    <MenuIcon.Trash2 />
                    <span>{t("delete")}</span>
                  </button>
                )}
              </FixedMenu>
            );
          })(),
          document.body
        )}
    </div>
  );
}
