import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowDownUp,
  Box,
  Check,
  ChevronDown,
  Compass,
  Cpu,
  Download,
  Feather,
  FileArchive,
  Loader2,
  Package,
  RefreshCw,
  ScrollText,
  Search,
  Sparkles,
  Swords,
  Users,
  X,
  Zap,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { modrinthColorToHex } from "@/shared/color";
import {
  formatCompactNumber,
  formatFileSize,
  formatRelativeDate,
  type TranslationKey,
} from "@/shared/i18n";
import type {
  CatalogSource,
  MinecraftVersionSummary,
  ModLoader,
  ModrinthProjectDetails,
  ModrinthSearchHit,
  ModrinthSort,
  ModrinthVersion,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import {
  startCurseForgeModpackImport,
  startModrinthModpackImport,
} from "@/app/modpackImport";
import { LoaderIcon } from "@/shared/ui/LoaderIcon";
import { ModrinthMark } from "@/shared/ui/ModrinthMark";
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_PRIMARY,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_SURFACE,
  SEARCH_INPUT_SM,
  SEGMENT_TRACK,
  checkboxClass,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  CURSEFORGE_API_KEY_QUERY_KEY,
  CurseForgeApiKeySetup,
} from "@/features/panel/CurseForgeApiKeySetup";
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

interface ModpackCatalogViewProps {
  source?: CatalogSource;
  onSourceChange?: (next: CatalogSource) => void;
  versions: MinecraftVersionSummary[];
  onBack: () => void;
  onOpenLocalImport: () => void;
}

const PAGE_SIZE = 20;

const MODPACK_CATEGORIES: CatalogCategory[] = [
  { id: "optimization", labelKey: "catalogCatOptimization", icon: Zap },
  { id: "lightweight", labelKey: "modpackCatLightweight", icon: Feather },
  { id: "adventure", labelKey: "catalogCatAdventure", icon: Compass },
  { id: "technology", labelKey: "catalogCatTechnology", icon: Cpu },
  { id: "magic", labelKey: "catalogCatMagic", icon: Sparkles },
  { id: "quests", labelKey: "modpackCatQuests", icon: ScrollText },
  { id: "challenging", labelKey: "modpackCatChallenging", icon: Swords },
  { id: "multiplayer", labelKey: "modpackCatMultiplayer", icon: Users },
  { id: "kitchen-sink", labelKey: "modpackCatKitchenSink", icon: Package },
];

const SORT_OPTIONS: { id: ModrinthSort; labelKey: TranslationKey }[] = [
  { id: "downloads", labelKey: "catalogSortDownloads" },
  { id: "relevance", labelKey: "catalogSortRelevance" },
  { id: "updated", labelKey: "catalogSortUpdated" },
  { id: "newest", labelKey: "catalogSortNewest" },
  { id: "follows", labelKey: "catalogSortFollows" },
];

const LOADER_OPTIONS: { id: ModLoader; label: string }[] = [
  { id: "fabric", label: "fabric" },
  { id: "quilt", label: "quilt" },
  { id: "neoforge", label: "neoforge" },
  { id: "forge", label: "forge" },
];

const LOADER_IDS: ModLoader[] = ["fabric", "quilt", "neoforge", "forge"];

function ModpackFilterSidebar({
  versions,
  selectedCategory,
  onSelectCategory,
  selectedLoader,
  onSelectLoader,
  selectedMcVersion,
  onSelectMcVersion,
  mcVerSearch,
  onMcVerSearchChange,
  showAllVersions,
  onToggleShowAllVersions,
  onResetFilters,
}: {
  versions: MinecraftVersionSummary[];
  selectedCategory: string | null;
  onSelectCategory: (category: string | null) => void;
  selectedLoader: ModLoader | null;
  onSelectLoader: (loader: ModLoader | null) => void;
  selectedMcVersion: string | null;
  onSelectMcVersion: (ver: string | null) => void;
  mcVerSearch: string;
  onMcVerSearchChange: (q: string) => void;
  showAllVersions: boolean;
  onToggleShowAllVersions: () => void;
  onResetFilters: () => void;
}) {
  const { t } = useT();
  const [loadersOpen, setLoadersOpen] = useState(true);
  const [versionsOpen, setVersionsOpen] = useState(true);

  const filteredVersions = useMemo(() => {
    const base = showAllVersions
      ? versions
      : versions.filter((v) => v.releaseType === "release");
    const q = mcVerSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((v) => v.id.toLowerCase().includes(q));
  }, [versions, showAllVersions, mcVerSearch]);

  const hasFilters = Boolean(selectedCategory || selectedLoader || selectedMcVersion);

  return (
    <div className="flex flex-col gap-3">
      <CatalogCategoryFilter
        categories={MODPACK_CATEGORIES}
        selectedCategory={selectedCategory}
        onSelectCategory={onSelectCategory}
      />

      {/* Loaders section */}
      <div className="space-y-1 border-t border-(--border-subtle) pt-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => setLoadersOpen((v) => !v)}
            className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted) hover:text-(color:--text-secondary) transition-colors cursor-pointer"
          >
            <ChevronDown
              className={`w-3 h-3 transition-transform duration-150 ${
                loadersOpen ? "" : "-rotate-90"
              }`}
            />
            <span>{t("modpackFilterLoaders")}</span>
          </button>
          {selectedLoader && (
            <button
              type="button"
              onClick={() => onSelectLoader(null)}
              className="text-[10.5px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("clear")}
            </button>
          )}
        </div>

        {loadersOpen && (
          <div className="space-y-0.5">
            {LOADER_OPTIONS.map((opt) => {
              const active = selectedLoader === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectLoader(active ? null : opt.id)}
                  className={`w-full h-7 px-2 rounded-lg flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                    active
                      ? "bg-ink/[0.09] text-(color:--text-primary) font-medium"
                      : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.045]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <LoaderIcon
                      loader={opt.id}
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? "text-(color:--text-primary)" : "text-(color:--text-muted)"
                      }`}
                    />
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {active && (
                    <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Game version section */}
      <div className="flex flex-col gap-1.5 border-t border-(--border-subtle) pt-2.5">
        <div className="flex items-center justify-between gap-2 px-1 shrink-0">
          <button
            type="button"
            onClick={() => setVersionsOpen((v) => !v)}
            className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted) hover:text-(color:--text-secondary) transition-colors cursor-pointer"
          >
            <ChevronDown
              className={`w-3 h-3 transition-transform duration-150 ${
                versionsOpen ? "" : "-rotate-90"
              }`}
            />
            <span>{t("modpackFilterGameVersion")}</span>
          </button>
          {selectedMcVersion && (
            <button
              type="button"
              onClick={() => onSelectMcVersion(null)}
              className="text-[10.5px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("clear")}
            </button>
          )}
        </div>

        {versionsOpen && (
          <>
            <div className="relative shrink-0">
              <Search className="w-3 h-3 text-(color:--text-muted)/70 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={mcVerSearch}
                onChange={(e) => onMcVerSearchChange(e.target.value)}
                placeholder={t("searchVersion")}
                className={`${SEARCH_INPUT_SM} w-full pl-7 pr-6 font-mono`}
              />
              {mcVerSearch && (
                <button
                  type="button"
                  onClick={() => onMcVerSearchChange("")}
                  aria-label={t("clear")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <ScrollArea
              className="h-36"
              viewportClassName="pr-2"
              trackInset={2}
              fadeEdges
            >
              {filteredVersions.length === 0 ? (
                <div className="py-4 text-center text-[11.5px] text-(color:--text-muted)">
                  {t("nothingFound")}
                </div>
              ) : (
                <div className="space-y-0.5 py-0.5">
                  {filteredVersions.map((ver) => {
                    const active = selectedMcVersion === ver.id;
                    return (
                      <button
                        key={ver.id}
                        type="button"
                        onClick={() =>
                          onSelectMcVersion(active ? null : ver.id)
                        }
                        className={`w-full h-7 px-2 rounded-lg flex items-center justify-between gap-2 text-[12px] font-mono tabular-nums transition-colors cursor-pointer ${
                          active
                            ? "bg-ink/[0.09] text-(color:--text-primary) font-medium"
                            : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.045]"
                        }`}
                      >
                        <span className="truncate">{ver.id}</span>
                        {active && (
                          <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            <button
              type="button"
              onClick={onToggleShowAllVersions}
              className="pt-1 flex items-center gap-2 px-1 text-left text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer shrink-0"
            >
              <span className={checkboxClass(showAllVersions)}>
                {showAllVersions && (
                  <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                )}
              </span>
              <span className="truncate">
                {t("modpackFilterShowAllVersions")}
              </span>
            </button>
          </>
        )}
      </div>

      {hasFilters && (
        <button
          type="button"
          onClick={onResetFilters}
          className="shrink-0 h-7 w-full rounded-lg bg-ink/[0.05] hover:bg-ink/[0.09] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <X className="w-3 h-3" />
          <span>{t("resetFilter")}</span>
        </button>
      )}
    </div>
  );
}

function ModpackIcon({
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

function getPreReleaseTone(vtype: string): string {
  if (vtype === "beta") {
    return "text-tone-warn bg-amber-500/12 border-amber-500/30";
  }
  if (vtype === "alpha") {
    return "text-tone-danger bg-red-500/12 border-red-500/25";
  }
  return "text-(color:--text-muted) bg-ink/[0.05] border-(--border-subtle)";
}

function extractLoaders(categories: string[]): ModLoader[] {
  const lower = new Set(categories.map((c) => c.toLowerCase()));
  return LOADER_IDS.filter((l) => lower.has(l));
}

function parseModrinthModpackUrl(raw: string): string | null {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?modrinth\.com\/modpack\/([a-zA-Z0-9_-]+)(?:[/?#].*)?$/i
  );
  return match ? match[1] : null;
}

function parseCurseForgeModpackUrl(raw: string): string | null {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?curseforge\.com\/minecraft\/modpacks\/([a-zA-Z0-9_-]+)(?:[/?#].*)?$/i
  );
  return match ? match[1] : null;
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

function pickLatestMcVersion(versions: string[]): string | null {
  for (let i = versions.length - 1; i >= 0; i--) {
    const v = versions[i];
    if (/^\d+\.\d+(?:\.\d+)?$/.test(v)) {
      return v;
    }
  }
  return versions[versions.length - 1] ?? null;
}

export function ModpackCatalogView({
  source = "modrinth",
  onSourceChange,
  versions,
  onBack,
  onOpenLocalImport,
}: ModpackCatalogViewProps) {
  const { t, lang } = useT();
  const isCurseForge = source === "curseforge";
  const pushToast = useLauncherStore((s) => s.pushToast);
  const draft = useLauncherStore((s) => s.createInstanceDraft);
  const updateDraft = useLauncherStore((s) => s.updateCreateInstanceDraft);
  const queryClient = useQueryClient();

  const { data: cfKeyStatus } = useQuery({
    queryKey: CURSEFORGE_API_KEY_QUERY_KEY,
    queryFn: riftApi.getCurseForgeApiKeyStatus,
    enabled: isCurseForge,
    staleTime: 60_000,
  });
  const cfReady = !isCurseForge || Boolean(cfKeyStatus?.configured);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const filterSidebarId = useId();

  const rawQuery = draft.modpackQuery;
  const setRawQuery = useCallback(
    (v: string) => updateDraft({ modpackQuery: v }),
    [updateDraft]
  );
  const [debouncedQuery, setDebouncedQuery] = useState(() =>
    draft.modpackQuery.trim()
  );
  const sort = draft.modpackSort;
  const setSort = useCallback(
    (v: ModrinthSort) => updateDraft({ modpackSort: v }),
    [updateDraft]
  );
  const sortTouched = draft.modpackSortTouched;
  const setSortTouched = useCallback(
    (v: boolean) => updateDraft({ modpackSortTouched: v }),
    [updateDraft]
  );
  const selectedCategory = draft.modpackCategory;
  const setSelectedCategory = useCallback(
    (v: string | null) => updateDraft({ modpackCategory: v }),
    [updateDraft]
  );
  const selectedLoader = draft.modpackLoader;
  const setSelectedLoader = useCallback(
    (v: ModLoader | null) => updateDraft({ modpackLoader: v }),
    [updateDraft]
  );
  const selectedMcVersion = draft.modpackMcVersion;
  const setSelectedMcVersion = useCallback(
    (v: string | null) => updateDraft({ modpackMcVersion: v }),
    [updateDraft]
  );

  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mcVerSearch, setMcVerSearch] = useState("");
  const [showAllMcVersions, setShowAllMcVersions] = useState(false);

  const [extraHits, setExtraHits] = useState<ModrinthSearchHit[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [resolvingUrl, setResolvingUrl] = useState(false);

  // Detail sub-view (persisted in draft across profile/navigation)
  const selectedHit = draft.modpackSelectedHit;
  const setSelectedHit = useCallback(
    (hit: ModrinthSearchHit | null) => updateDraft({ modpackSelectedHit: hit }),
    [updateDraft]
  );
  const detailTab = draft.modpackDetailTab;
  const setDetailTab = useCallback(
    (tab: ModrinthDetailTab) => updateDraft({ modpackDetailTab: tab }),
    [updateDraft]
  );
  const detailUseFilters = draft.modpackDetailUseFilters;
  const setDetailUseFilters = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) =>
      updateDraft((prev) => ({
        modpackDetailUseFilters:
          typeof next === "function" ? next(prev.modpackDetailUseFilters) : next,
      })),
    [updateDraft]
  );
  const lightboxOpenRef = useRef(false);

  const closeFilters = useCallback(() => {
    setFiltersOpen(false);
    filtersButtonRef.current?.focus();
  }, []);

  // Autofocus search input when on list view
  useEffect(() => {
    if (!selectedHit && !resolvingUrl) {
      searchInputRef.current?.focus();
    }
  }, [selectedHit, resolvingUrl]);

  // Debounce search text & detect pasted Modrinth/CurseForge modpack URLs
  useEffect(() => {
    const pastedModrinth = parseModrinthModpackUrl(rawQuery);
    const pastedCurseForge = parseCurseForgeModpackUrl(rawQuery);
    const pastedSlug = isCurseForge ? pastedCurseForge : pastedModrinth;
    if (pastedSlug && cfReady) {
      let cancelled = false;
      setResolvingUrl(true);
      const fetchFn = isCurseForge
        ? riftApi.getCurseForgeProject
        : riftApi.getModrinthProject;
      void fetchFn(pastedSlug)
        .then((details) => {
          if (cancelled) return;
          queryClient.setQueryData(
            [isCurseForge ? "curseforge-project" : "modrinth-project", details.id],
            details
          );
          updateDraft({
            modpackSelectedHit: hitFromProjectDetails(details),
            modpackDetailTab: "overview",
            modpackDetailUseFilters: false,
            modpackQuery: "",
          });
          setDebouncedQuery("");
        })
        .catch((err) => {
          if (!cancelled) pushToast(err, "error");
        })
        .finally(() => {
          if (!cancelled) setResolvingUrl(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(() => {
      const trimmed = rawQuery.trim();
      setDebouncedQuery(trimmed);
      if (!sortTouched) {
        const expected: ModrinthSort = trimmed ? "relevance" : "downloads";
        if (sort !== expected) {
          setSort(expected);
        }
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [
    rawQuery,
    sortTouched,
    sort,
    setSort,
    updateDraft,
    queryClient,
    pushToast,
    isCurseForge,
    cfReady,
  ]);

  // Close sort popover on outside click
  useEffect(() => {
    if (!sortMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!sortMenuRef.current?.contains(target)) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("mousedown", onDown);
    };
  }, [sortMenuOpen]);

  // Unified Escape navigation inside Modrinth modpack catalog
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxOpenRef.current) return;
      e.preventDefault();
      if (sortMenuOpen) {
        setSortMenuOpen(false);
        return;
      }
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLInputElement &&
        document.getElementById(filterSidebarId)?.contains(activeEl)
      ) {
        if (mcVerSearch) {
          setMcVerSearch("");
        } else {
          activeEl.blur();
        }
        return;
      }
      if (filtersOpen && !selectedHit && !resolvingUrl) {
        closeFilters();
        return;
      }
      if (selectedHit) {
        setSelectedHit(null);
        return;
      }
      onBack();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    sortMenuOpen,
    filterSidebarId,
    filtersOpen,
    closeFilters,
    mcVerSearch,
    selectedHit,
    resolvingUrl,
    setSelectedHit,
    onBack,
  ]);

  const activeFilterCount =
    (selectedCategory ? 1 : 0) + (selectedLoader ? 1 : 0) + (selectedMcVersion ? 1 : 0);

  const resetSideFilters = useCallback(() => {
    updateDraft({
      modpackCategory: null,
      modpackLoader: null,
      modpackMcVersion: null,
    });
    setMcVerSearch("");
  }, [updateDraft]);

  const {
    data: searchData,
    isLoading: isSearching,
    isFetching: isFetchingSearch,
    isError: isSearchError,
    error: searchError,
    refetch: refetchSearch,
  } = useQuery({
    queryKey: [
      isCurseForge ? "curseforge-modpacks-search" : "modrinth-modpacks-search",
      debouncedQuery,
      selectedMcVersion,
      selectedLoader,
      selectedCategory,
      sort,
    ],
    queryFn: () => {
      const params = {
        query: debouncedQuery,
        mcVersion: selectedMcVersion,
        loader: selectedLoader,
        categories: selectedCategory ? [selectedCategory] : [],
        sort,
        offset: 0,
        limit: PAGE_SIZE,
      };
      return isCurseForge
        ? riftApi.searchCurseForgeModpacks(params)
        : riftApi.searchModrinthModpacks(params);
    },
    enabled: cfReady,
    staleTime: 1000 * 60 * 3,
    retry: 1,
  });

  useEffect(() => {
    setExtraHits([]);
  }, [
    source,
    debouncedQuery,
    selectedMcVersion,
    selectedLoader,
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
    if (loadingMore || !canLoadMore || !cfReady) return;
    setLoadingMore(true);
    try {
      const params = {
        query: debouncedQuery,
        mcVersion: selectedMcVersion,
        loader: selectedLoader,
        categories: selectedCategory ? [selectedCategory] : [],
        sort,
        offset: allHits.length,
        limit: PAGE_SIZE,
      };
      const next = isCurseForge
        ? await riftApi.searchCurseForgeModpacks(params)
        : await riftApi.searchModrinthModpacks(params);
      setExtraHits((prev) => [...prev, ...next.hits]);
    } catch (err) {
      pushToast(err, "error");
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
    enabled: Boolean(selectedHit) && cfReady,
    staleTime: 1000 * 60 * 10,
  });

  const hasActiveDetailFilters = Boolean(selectedMcVersion || selectedLoader);
  const effectiveDetailMc = detailUseFilters ? selectedMcVersion : null;
  const effectiveDetailLoader = detailUseFilters ? selectedLoader : null;

  const {
    data: projectVersions = [],
    isLoading: loadingVersions,
    isError: versionsError,
  } = useQuery({
    queryKey: [
      isCurseForge
        ? "curseforge-modpack-versions"
        : "modrinth-modpack-versions",
      selectedHit?.projectId,
      effectiveDetailMc,
      effectiveDetailLoader,
    ],
    queryFn: () =>
      isCurseForge
        ? riftApi.getCurseForgeModpackVersions(
            selectedHit!.projectId,
            effectiveDetailMc,
            effectiveDetailLoader
          )
        : riftApi.getModrinthModpackVersions(
            selectedHit!.projectId,
            effectiveDetailMc,
            effectiveDetailLoader
          ),
    enabled: Boolean(selectedHit) && cfReady,
    staleTime: 1000 * 60 * 5,
  });

  const startInstall = (
    hit: ModrinthSearchHit,
    explicitVersion?: ModrinthVersion | null
  ) => {
    const verLoaders = explicitVersion
      ? extractLoaders(explicitVersion.loaders)
      : extractLoaders(hit.categories);
    const displayLoader =
      (explicitVersion
        ? verLoaders[0]
        : selectedLoader ?? verLoaders[0]) ?? null;
    const displayMc =
      explicitVersion?.gameVersions[0] ??
      selectedMcVersion ??
      pickLatestMcVersion(hit.versions);

    const subtitleParts: string[] = [];
    if (explicitVersion?.versionNumber) {
      subtitleParts.push(`v${explicitVersion.versionNumber}`);
    }
    if (displayMc) subtitleParts.push(displayMc);
    if (displayLoader) subtitleParts.push(displayLoader);

    const startFn = isCurseForge
      ? startCurseForgeModpackImport
      : startModrinthModpackImport;

    startFn(queryClient, {
      projectId: hit.projectId,
      versionId: explicitVersion?.id ?? null,
      mcVersion: explicitVersion ? null : selectedMcVersion,
      loader: explicitVersion ? null : selectedLoader,
      title: hit.title,
      subtitle: subtitleParts.length > 0 ? subtitleParts.join(" · ") : null,
      description: hit.description || null,
      iconUrl: hit.iconUrl,
      iconAccent: isCurseForge ? "#f16436" : modrinthColorToHex(hit.color),
      displayLoader,
    });
  };

  const currentSortLabel =
    SORT_OPTIONS.find((o) => o.id === sort)?.labelKey ?? "catalogSortDownloads";

  const openDetail = (hit: ModrinthSearchHit) => {
    updateDraft({
      modpackSelectedHit: hit,
      modpackDetailTab: "overview",
      modpackDetailUseFilters: hasActiveDetailFilters,
    });
  };

  const filterSidebarElement = (
    <ModpackFilterSidebar
      versions={versions}
      selectedCategory={selectedCategory}
      onSelectCategory={setSelectedCategory}
      selectedLoader={selectedLoader}
      onSelectLoader={setSelectedLoader}
      selectedMcVersion={selectedMcVersion}
      onSelectMcVersion={setSelectedMcVersion}
      mcVerSearch={mcVerSearch}
      onMcVerSearchChange={setMcVerSearch}
      showAllVersions={showAllMcVersions}
      onToggleShowAllVersions={() => setShowAllMcVersions((v) => !v)}
      onResetFilters={resetSideFilters}
    />
  );

  return (
    <div className="h-full flex flex-col gap-3 view-enter">
      {/* Top navigation bar */}
      <PanelHeader
        onBack={() => {
          if (selectedHit) {
            setSelectedHit(null);
          } else {
            onBack();
          }
        }}
        backTitle={t("back")}
        title={isCurseForge ? t("srcCurseforgeTitle") : t("srcModrinthTitle")}
        center={
          !selectedHit && onSourceChange ? (
            <div className={SEGMENT_TRACK}>
              <button
                type="button"
                aria-pressed={!isCurseForge}
                onClick={() => onSourceChange("modrinth")}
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
                onClick={() => onSourceChange("curseforge")}
                className={`${segmentTabClass(isCurseForge, "sm")} gap-1.5 whitespace-nowrap`}
              >
                <CurseForgeMark
                  className={`w-3 h-3 shrink-0 ${isCurseForge ? "text-[#f16436] light:text-[#d94d20]" : "opacity-55"}`}
                />
                <span>CurseForge</span>
              </button>
            </div>
          ) : undefined
        }
        actions={
          <button
            type="button"
            onClick={onOpenLocalImport}
            title={t("srcImportHint")}
            className={BTN_SECONDARY_SM}
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span className="hidden @[440px]:inline">.mrpack / .zip</span>
          </button>
        }
      />

      {isCurseForge && cfKeyStatus && !cfKeyStatus.configured ? (
        <CurseForgeApiKeySetup />
      ) : resolvingUrl ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 text-[12.5px] text-(color:--text-muted) view-enter">
          <Loader2 className="w-5 h-5 animate-spin text-(color:--text-muted)" />
          <span>{t("modpackLoading")}</span>
        </div>
      ) : selectedHit ? (
        /* DETAIL SUB-VIEW */
        <ModrinthProjectDetail
          source={source}
          projectType="modpack"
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
          actionSlot={
            <button
              type="button"
              disabled={!loadingVersions && projectVersions.length === 0}
              onClick={() => {
                const preferred =
                  projectVersions.find((v) => v.versionType === "release") ??
                  projectVersions[0] ??
                  null;
                void startInstall(
                  projectDetails
                    ? {
                        ...selectedHit,
                        title: projectDetails.title,
                        description: projectDetails.description,
                        iconUrl: projectDetails.iconUrl ?? selectedHit.iconUrl,
                      }
                    : selectedHit,
                  preferred
                );
              }}
              className={`${BTN_PRIMARY} disabled:opacity-40 disabled:pointer-events-none shrink-0`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{t("modpackInstall")}</span>
            </button>
          }
          versionsFilterSlot={
            hasActiveDetailFilters ? (
              <button
                type="button"
                onClick={() => setDetailUseFilters((v) => !v)}
                className={`h-7 px-2.5 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                  detailUseFilters
                    ? "bg-ink/[0.08] border-(--border-default) text-(color:--text-primary)"
                    : "bg-transparent border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
                }`}
              >
                {detailUseFilters
                  ? [selectedMcVersion, selectedLoader]
                      .filter(Boolean)
                      .join(" · ")
                  : t("catalogAllVersions")}
              </button>
            ) : undefined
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
                {detailUseFilters && hasActiveDetailFilters && (
                  <button
                    type="button"
                    onClick={() => setDetailUseFilters(false)}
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
                    ver.files.find(
                      (f) =>
                        f.primary &&
                        f.filename.toLowerCase().endsWith(".mrpack")
                    ) ??
                    ver.files.find((f) => f.primary) ??
                    ver.files[0];
                  const isPreRelease = ver.versionType !== "release";
                  const verLoaders = extractLoaders(ver.loaders);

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
                          <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[11px] text-(color:--text-muted) font-mono tabular-nums">
                            {verLoaders.map((l) => (
                              <span
                                key={l}
                                className="inline-flex items-center gap-1 text-(color:--text-secondary)"
                              >
                                <LoaderIcon
                                  loader={l}
                                  className="w-2.5 h-2.5"
                                />
                                <span>{l}</span>
                              </span>
                            ))}
                            {verLoaders.length > 0 && <span>·</span>}
                            <span>
                              {ver.gameVersions.slice(0, 3).join(", ")}
                              {ver.gameVersions.length > 3
                                ? ` +${ver.gameVersions.length - 3}`
                                : ""}
                            </span>
                            {primaryFile && (
                              <>
                                <span>·</span>
                                <span>
                                  {formatFileSize(primaryFile.size)}
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span>
                              {formatRelativeDate(ver.datePublished, lang)}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            void startInstall(
                              projectDetails
                                ? {
                                    ...selectedHit,
                                    title: projectDetails.title,
                                    description: projectDetails.description,
                                    iconUrl:
                                      projectDetails.iconUrl ??
                                      selectedHit.iconUrl,
                                  }
                                : selectedHit,
                              ver
                            )
                          }
                          className="h-7 px-3 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.15] text-[11.5px] font-medium text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          <Download className="w-3 h-3 shrink-0" />
                          <span>{t("modpackInstall")}</span>
                        </button>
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
        /* MAIN MODPACK CATALOG LIST */
        <>
          <div className="space-y-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <CatalogFiltersButton
                ref={filtersButtonRef}
                sidebarId={filterSidebarId}
                open={filtersOpen}
                count={activeFilterCount}
                onToggle={() => {
                  setFiltersOpen((v) => !v);
                  setSortMenuOpen(false);
                }}
              />

              {/* Unified search command bar with sort embedded on the right */}
              <div className="flex-1 min-w-0 h-9 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) flex items-center transition-colors">
                <Search className="w-3.5 h-3.5 text-(color:--text-muted)/75 ml-3 mr-2 shrink-0 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={rawQuery}
                  onChange={(e) => setRawQuery(e.target.value)}
                  placeholder={
                    isCurseForge
                      ? t("modpackSearchPlaceholderCf")
                      : t("modpackSearchPlaceholder")
                  }
                  className="flex-1 min-w-0 h-full bg-transparent text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus-visible:outline-none"
                />
                {rawQuery && (
                  <button
                    type="button"
                    onClick={() => setRawQuery("")}
                    aria-label={t("clear")}
                    className="w-6 h-6 mr-1 rounded-md flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                <div className="w-px h-4 bg-(--border-subtle) shrink-0" />

                <div ref={sortMenuRef} className="relative shrink-0 p-[3px]">
                  <button
                    type="button"
                    onClick={() => setSortMenuOpen((v) => !v)}
                    title={t(currentSortLabel)}
                    className={`h-7 px-2.5 rounded-lg text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                      sortMenuOpen
                        ? "bg-ink/[0.1] text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.06]"
                    }`}
                  >
                    <ArrowDownUp className="w-3 h-3 text-(color:--text-muted) shrink-0" />
                    <span className="hidden @[500px]:inline">
                      {t(currentSortLabel)}
                    </span>
                    <ChevronDown
                      className={`w-3 h-3 text-(color:--text-muted)/80 transition-transform ${
                        sortMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {sortMenuOpen && (
                    <div className={`absolute right-0 top-full mt-2 z-40 max-w-[calc(100cqw-16px)] ${MENU_SURFACE}`}>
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
                            <Check className="w-3.5 h-3.5 text-accent-text" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Compact active filter chips when sidebar is collapsed */}
            {!filtersOpen && (selectedLoader || selectedMcVersion) && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {selectedLoader && (
                  <button
                    type="button"
                    onClick={() => setSelectedLoader(null)}
                    className="h-6 pl-2 pr-1.5 rounded-md bg-ink/[0.06] hover:bg-ink/[0.1] border border-(--border-subtle) text-[11px] text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <LoaderIcon loader={selectedLoader} className="w-3 h-3" />
                    <span>{selectedLoader}</span>
                    <X className="w-3 h-3 text-(color:--text-muted)" />
                  </button>
                )}
                {selectedMcVersion && (
                  <button
                    type="button"
                    onClick={() => setSelectedMcVersion(null)}
                    className="h-6 pl-2 pr-1.5 rounded-md bg-ink/[0.06] hover:bg-ink/[0.1] border border-(--border-subtle) text-[11px] text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Box className="w-3 h-3 text-(color:--text-muted)" />
                    <span className="font-mono tabular-nums">
                      {selectedMcVersion}
                    </span>
                    <X className="w-3 h-3 text-(color:--text-muted)" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetSideFilters}
                  className="text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) px-1 transition-colors cursor-pointer"
                >
                  {t("resetFilter")}
                </button>
              </div>
            )}
          </div>

          <CatalogFilterLayout
            sidebarId={filterSidebarId}
            open={filtersOpen}
            onClose={closeFilters}
            sidebar={filterSidebarElement}
          >
            <ScrollArea
              className="flex-1 min-h-0"
              viewportClassName="pr-2.5"
              trackInset={5}
              fadeEdges
            >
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
                      <div className="w-20 h-7 rounded-lg bg-ink/[0.04] shrink-0" />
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
                    {t("modpackNoResults")}
                  </p>
                  {(rawQuery ||
                    selectedCategory ||
                    selectedLoader ||
                    selectedMcVersion) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRawQuery("");
                        resetSideFilters();
                      }}
                      className="mt-1 h-7 px-3 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                    >
                      {t("resetFilter")}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="divide-y divide-(--border-subtle)">
                    {allHits.map((hit) => {
                      const hitLoaders = extractLoaders(hit.categories);
                      const latestMc = pickLatestMcVersion(hit.versions);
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
                            c !== "quilt"
                        )
                        .slice(0, 2);

                      return (
                        <div
                          key={hit.projectId}
                          role="button"
                          tabIndex={0}
                          onClick={() => openDetail(hit)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openDetail(hit);
                            }
                          }}
                          className="group px-2 py-2.5 hover:bg-ink/[0.03] rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer"
                        >
                          <ModpackIcon
                            src={hit.iconUrl}
                            alt={hit.title}
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-1.5 min-w-0">
                              <span className="text-[13px] font-medium text-(color:--text-primary) truncate">
                                {hit.title}
                              </span>
                              <span className="text-[11px] text-(color:--text-muted)/80 truncate max-w-[40%] shrink">
                                {hit.author}
                              </span>
                            </div>

                            <p className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                              {hit.description}
                            </p>

                            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 mt-1 text-[10.5px] text-(color:--text-muted)">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-(color:--text-muted)">
                                <Download className="w-2.5 h-2.5" />
                                {formatCompactNumber(hit.downloads)}
                              </span>

                              {latestMc && (
                                <span className="font-mono tabular-nums text-(color:--text-muted)">
                                  {latestMc}
                                </span>
                              )}

                              {hitLoaders.map((l) => (
                                <span
                                  key={l}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-ink/[0.05] text-(color:--text-muted) leading-none"
                                >
                                  <LoaderIcon
                                    loader={l}
                                    className="w-2.5 h-2.5"
                                  />
                                  <span>{l}</span>
                                </span>
                              ))}

                              {visibleCats.map((cat) => (
                                <span
                                  key={cat}
                                  className="px-1.5 py-0.5 rounded bg-ink/[0.035] text-(color:--text-muted) leading-none"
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
                            <button
                              type="button"
                              onClick={() => void startInstall(hit, null)}
                              className="h-7 px-3 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.15] active:bg-ink/[0.12] text-(color:--text-primary) text-[11.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Download className="w-3 h-3 shrink-0" />
                              <span>{t("modpackInstall")}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Footer pagination */}
                  <div className="py-3 flex items-center justify-between gap-2 px-2">
                    <span className="text-[11px] text-(color:--text-muted)/80 font-mono tabular-nums">
                      {allHits.length} / {formatCompactNumber(totalHits)}{" "}
                      {t("modpackResultsCount")}
                      {isFetchingSearch && !isSearching ? " · …" : ""}
                    </span>

                    {canLoadMore && (
                      <button
                        type="button"
                        onClick={() => void handleLoadMore()}
                        disabled={loadingMore}
                        className="h-7 px-3 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] disabled:opacity-45 text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        {loadingMore && (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        )}
                        <span>{t("catalogLoadMore")}</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </ScrollArea>
          </CatalogFilterLayout>
        </>
      )}
    </div>
  );
}
