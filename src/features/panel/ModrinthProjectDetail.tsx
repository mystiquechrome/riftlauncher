import { scrollBehavior } from "@/shared/motion";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  Maximize2,
  MessageCircle,
  Monitor,
  Package,
  Scale,
  Server,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import {
  buildBannerPalette,
  extractDominantColorFromImage,
  extractShowcaseImagesFromMarkdown,
  modrinthColorToHex,
} from "@/shared/color";
import {
  formatCompactNumber,
  formatRelativeDate,
} from "@/shared/i18n";
import type {
  CatalogSource,
  ModLoader,
  ModrinthGalleryImage,
  ModrinthProjectDetails,
  ModrinthSearchHit,
  ModrinthVersion,
} from "@/shared/types";
import { useT } from "@/app/store";
import { LoaderIcon } from "@/shared/ui/LoaderIcon";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { MarkdownBody } from "@/shared/ui/MarkdownBody";
import { SEGMENT_TRACK, segmentTabClass } from "@/shared/ui/ui";
import {
  ImageLightbox,
  type LightboxImageItem,
} from "@/shared/ui/ImageLightbox";

export type ModrinthDetailTab = "overview" | "gallery" | "versions";

const LOADER_IDS: ModLoader[] = ["fabric", "quilt", "neoforge", "forge"];

function formatLicenseId(raw: string): string {
  return raw.replace(/^LicenseRef-/i, "");
}

function extractSupportedLoaders(
  details: ModrinthProjectDetails | undefined,
  hit: ModrinthSearchHit
): ModLoader[] {
  const pool = new Set<string>();
  for (const l of details?.loaders ?? []) pool.add(l.toLowerCase());
  for (const c of details?.categories ?? []) pool.add(c.toLowerCase());
  for (const c of hit.categories ?? []) pool.add(c.toLowerCase());
  return LOADER_IDS.filter((l) => pool.has(l));
}

function extractDisplayCategories(
  details: ModrinthProjectDetails | undefined,
  hit: ModrinthSearchHit
): string[] {
  const raw =
    details?.categories && details.categories.length > 0
      ? details.categories
      : hit.displayCategories.length > 0
        ? hit.displayCategories
        : hit.categories;
  const loaderSet = new Set<string>(LOADER_IDS);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const cat of raw) {
    const low = cat.toLowerCase();
    if (loaderSet.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push(cat);
  }
  return out.slice(0, 6);
}

interface BannerCandidate {
  url: string;
  source: "gallery" | "changelog";
  galleryIndex?: number;
}

interface ModrinthProjectDetailProps {
  source?: CatalogSource;
  projectType: "mod" | "modpack" | "resourcepack" | "shader";
  hit: ModrinthSearchHit;
  details: ModrinthProjectDetails | undefined;
  loadingDetails: boolean;
  versions: ModrinthVersion[];
  loadingVersions: boolean;
  activeTab: ModrinthDetailTab;
  onTabChange: (tab: ModrinthDetailTab) => void;
  actionSlot: ReactNode;
  installStatusSlot?: ReactNode;
  noticeSlot?: ReactNode;
  versionsFilterSlot?: ReactNode;
  versionsSlot: ReactNode;
  onLightboxOpenChange?: (open: boolean) => void;
}

export function ModrinthProjectDetail({
  source = "modrinth",
  projectType,
  hit,
  details,
  loadingDetails,
  versions,
  loadingVersions,
  activeTab,
  onTabChange,
  actionSlot,
  installStatusSlot,
  noticeSlot,
  versionsFilterSlot,
  versionsSlot,
  onLightboxOpenChange,
}: ModrinthProjectDetailProps) {
  const { t, lang } = useT();
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const galleryRailRef = useRef<HTMLDivElement>(null);

  const [iconFailed, setIconFailed] = useState(false);
  const [extractedHex, setExtractedHex] = useState<string | null>(null);
  const [bannerCandidateIdx, setBannerCandidateIdx] = useState(0);
  const [bannerLoadedUrl, setBannerLoadedUrl] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [railScrollState, setRailScrollState] = useState({
    left: false,
    right: false,
  });

  const iconUrl = details?.iconUrl ?? hit.iconUrl ?? null;
  const title = details?.title ?? hit.title;
  const summary = details?.description ?? hit.description;
  const slug = details?.slug ?? hit.slug;
  const downloads = details?.downloads ?? hit.downloads;
  const followers = details?.followers ?? hit.follows;
  const updatedAt = details?.updated || hit.dateModified;
  const clientSide = details?.clientSide || hit.clientSide;
  const serverSide = details?.serverSide || hit.serverSide;

  useEffect(() => {
    setIconFailed(false);
  }, [iconUrl]);

  // Reset scroll position & transient media state when switching projects
  useEffect(() => {
    scrollViewportRef.current?.scrollTo({ top: 0 });
    setBannerCandidateIdx(0);
    setBannerLoadedUrl(null);
    setLightboxState(null);
  }, [hit.projectId]);

  useEffect(() => {
    onLightboxOpenChange?.(lightboxState !== null);
    return () => onLightboxOpenChange?.(false);
  }, [lightboxState, onLightboxOpenChange]);

  // Extract dominant accent color from avatar image when Modrinth's API color is absent
  const apiAccentHex = useMemo(
    () => modrinthColorToHex(details?.color ?? hit.color),
    [details?.color, hit.color]
  );

  useEffect(() => {
    if (apiAccentHex || !iconUrl) {
      setExtractedHex(null);
      return;
    }
    let cancelled = false;
    void extractDominantColorFromImage(iconUrl).then((hex) => {
      if (!cancelled) setExtractedHex(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [apiAccentHex, iconUrl]);

  const palette = useMemo(
    () => buildBannerPalette(apiAccentHex ?? extractedHex),
    [apiAccentHex, extractedHex]
  );

  // Unified gallery screenshots (prefer rich project details gallery, fall back to search hit URLs while loading)
  const galleryItems = useMemo<ModrinthGalleryImage[]>(() => {
    if (details?.gallery && details.gallery.length > 0) {
      return details.gallery;
    }
    const fallbackUrls: string[] = [];
    if (hit.featuredGallery) fallbackUrls.push(hit.featuredGallery);
    for (const url of hit.gallery ?? []) {
      if (url && !fallbackUrls.includes(url)) fallbackUrls.push(url);
    }
    return fallbackUrls.map((url, i) => ({
      url,
      rawUrl: null,
      featured: i === 0 && Boolean(hit.featuredGallery),
      title: null,
      description: null,
      created: "",
      ordering: i,
    }));
  }, [details?.gallery, hit.featuredGallery, hit.gallery]);

  // If user was on gallery tab and switched to a project with no screenshots, jump back to overview
  useEffect(() => {
    if (activeTab === "gallery" && !loadingDetails && galleryItems.length === 0) {
      onTabChange("overview");
    }
  }, [activeTab, loadingDetails, galleryItems.length, onTabChange]);

  // Candidate banner images:
  // 1) Featured gallery screenshot
  // 2) First gallery screenshot
  // 3) Showcase image from latest version changelogs (validated by dimensions on load)
  const bannerCandidates = useMemo<BannerCandidate[]>(() => {
    const list: BannerCandidate[] = [];
    const seen = new Set<string>();

    const add = (candidate: BannerCandidate) => {
      if (!candidate.url || seen.has(candidate.url)) return;
      seen.add(candidate.url);
      list.push(candidate);
    };

    const featuredIdx = galleryItems.findIndex((g) => g.featured);
    if (featuredIdx >= 0) {
      add({
        url: galleryItems[featuredIdx].url,
        source: "gallery",
        galleryIndex: featuredIdx,
      });
    }
    if (galleryItems.length > 0) {
      add({
        url: galleryItems[0].url,
        source: "gallery",
        galleryIndex: 0,
      });
    }

    // Only look into version changelogs when no gallery images are available
    if (list.length === 0 && versions.length > 0) {
      for (const ver of versions.slice(0, 6)) {
        if (!ver.changelog) continue;
        const imgs = extractShowcaseImagesFromMarkdown(ver.changelog);
        for (const url of imgs) {
          add({ url, source: "changelog" });
          if (list.length >= 3) break;
        }
        if (list.length >= 3) break;
      }
    }

    return list;
  }, [galleryItems, versions]);

  useEffect(() => {
    setBannerCandidateIdx(0);
  }, [bannerCandidates]);

  const activeBanner = bannerCandidates[bannerCandidateIdx] ?? null;
  const isBannerImageVisible = Boolean(
    activeBanner && bannerLoadedUrl === activeBanner.url
  );

  const loaders = useMemo(
    () => extractSupportedLoaders(details, hit),
    [details, hit]
  );
  const categories = useMemo(
    () => extractDisplayCategories(details, hit),
    [details, hit]
  );

  const environmentLabel = useMemo(() => {
    const c = clientSide?.toLowerCase();
    const s = serverSide?.toLowerCase();
    const clientOk = c === "required" || c === "optional";
    const serverOk = s === "required" || s === "optional";
    if (clientOk && serverOk) {
      return {
        label: t("catalogClientAndServer"),
        icon: "both" as const,
      };
    }
    if (clientOk) {
      return { label: t("catalogClientOnly"), icon: "client" as const };
    }
    if (serverOk) {
      return { label: t("catalogServerOnly"), icon: "server" as const };
    }
    return null;
  }, [clientSide, serverSide, t]);

  const openGalleryLightbox = (startIndex: number) => {
    if (galleryItems.length === 0) return;
    setLightboxState({
      images: galleryItems.map((g) => ({
        url: g.url,
        rawUrl: g.rawUrl,
        title: g.title,
        description: g.description,
      })),
      index: Math.max(0, Math.min(galleryItems.length - 1, startIndex)),
    });
  };

  const openSingleImageLightbox = (image: {
    url: string;
    title?: string | null;
  }) => {
    const matchingIdx = galleryItems.findIndex(
      (g) => g.url === image.url || g.rawUrl === image.url
    );
    if (matchingIdx >= 0) {
      openGalleryLightbox(matchingIdx);
      return;
    }
    setLightboxState({
      images: [{ url: image.url, title: image.title ?? null }],
      index: 0,
    });
  };

  // Sync horizontal screenshot strip scroll buttons
  const syncRailScroll = () => {
    const el = galleryRailRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setRailScrollState({
      left: el.scrollLeft > 4,
      right: max > 4 && el.scrollLeft < max - 4,
    });
  };

  useEffect(() => {
    if (activeTab !== "overview" || galleryItems.length < 3) return;
    const el = galleryRailRef.current;
    if (!el) return;
    syncRailScroll();
    const ro = new ResizeObserver(syncRailScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab, galleryItems.length]);

  const scrollGalleryRail = (dir: -1 | 1) => {
    const el = galleryRailRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(260, el.clientWidth * 0.72), behavior: scrollBehavior() });
  };

  const externalPageUrl = useMemo(() => {
    if (source === "curseforge") {
      if (details?.websiteUrl) return details.websiteUrl;
      const cfSection =
        projectType === "modpack"
          ? "modpacks"
          : projectType === "resourcepack"
            ? "texture-packs"
            : projectType === "shader"
              ? "shaders"
              : "mc-mods";
      return `https://www.curseforge.com/minecraft/${cfSection}/${slug}`;
    }
    return `https://modrinth.com/${projectType}/${slug}`;
  }, [source, details?.websiteUrl, projectType, slug]);
  const externalPageLabel =
    source === "curseforge"
      ? t("catalogOpenCurseforge")
      : t("catalogOpenModrinth");
  const markdownContent = details?.body?.trim() || summary?.trim() || "";

  const tabs: Array<{
    id: ModrinthDetailTab;
    label: string;
    count?: number;
  }> = [
    { id: "overview", label: t("catalogTabOverview") },
    ...(galleryItems.length > 0
      ? [
          {
            id: "gallery" as const,
            label: t("catalogTabGallery"),
            count: galleryItems.length,
          },
        ]
      : []),
    {
      id: "versions",
      label: t("catalogTabVersions"),
      count: !loadingVersions && versions.length > 0 ? versions.length : undefined,
    },
  ];

  return (
    <div
      data-view-motion="drill-in"
      className="flex-1 min-h-0 flex flex-col -mr-3"
    >
      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="pr-3"
        contentClassName="mx-auto w-full max-w-[1040px]"
        viewportRef={scrollViewportRef}
        trackInsetTop={10}
        trackInsetBottom={10}
        fadeEdges={false}
      >
        {/* HERO BANNER + OVERLAPPING LARGE ICON */}
        <div className="shrink-0">
          {/* Banner Canvas */}
          <div
            className="relative h-[clamp(136px,calc(136px+(100cqw-460px)*0.12),148px)] w-full rounded-2xl overflow-hidden border border-(--border-subtle) bg-(--bg-recessed) select-none"
            style={{
              backgroundImage: `
                radial-gradient(ellipse 75% 115% at 18% 15%, rgba(${palette.primaryRgb}, 0.42) 0%, rgba(${palette.primaryRgb}, 0.14) 48%, transparent 80%),
                radial-gradient(ellipse 68% 105% at 84% 20%, rgba(${palette.secondaryRgb}, 0.34) 0%, transparent 74%),
                linear-gradient(160deg, rgba(${palette.primaryRgb}, 0.16) 0%, color-mix(in srgb, var(--bg-recessed) 92%, transparent) 68%, var(--bg-panel) 100%)
              `,
            }}
          >
            {/* Subtle atmospheric icon echo for accent-only banners */}
            {iconUrl && !iconFailed && !isBannerImageVisible && (
              <img
                src={iconUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute -right-8 -top-10 w-64 h-64 object-cover opacity-[0.22] blur-[36px] saturate-[1.45] scale-125"
              />
            )}

            {/* Fine atmospheric dot texture on accent banners */}
            {!isBannerImageVisible && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-[0.22]"
                style={{
                  backgroundImage:
                    "radial-gradient(color-mix(in srgb, var(--ink) 22%, transparent) 0.75px, transparent 0.75px)",
                  backgroundSize: "16px 16px",
                  maskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.25) 65%, transparent 100%)",
                  WebkitMaskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.25) 65%, transparent 100%)",
                }}
              />
            )}

            {/* Banner showcase image (featured screenshot -> first screenshot -> changelog showcase image) */}
            {activeBanner && (
              <img
                key={activeBanner.url}
                src={activeBanner.url}
                alt=""
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (activeBanner.source === "changelog") {
                    const ratio =
                      el.naturalHeight > 0
                        ? el.naturalWidth / el.naturalHeight
                        : 0;
                    const validBanner =
                      el.naturalWidth >= 400 &&
                      el.naturalHeight >= 150 &&
                      ratio >= 1.15 &&
                      ratio <= 4.5;
                    if (!validBanner) {
                      setBannerCandidateIdx((prev) => prev + 1);
                      return;
                    }
                  }
                  setBannerLoadedUrl(activeBanner.url);
                }}
                onError={() => {
                  setBannerCandidateIdx((prev) => prev + 1);
                }}
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                  isBannerImageVisible ? "opacity-100" : "opacity-0"
                }`}
              />
            )}

            {/* Top edge sheen + bottom dark scrim into panel */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background: isBannerImageVisible
                  ? "linear-gradient(to bottom, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.34) 52%, color-mix(in srgb, var(--bg-panel) 94%, transparent) 100%)"
                  : "linear-gradient(to bottom, rgba(255,255,255,0.035) 0%, transparent 32%, color-mix(in srgb, var(--bg-panel) 88%, transparent) 100%)",
              }}
            />

            {/* Subtle click-to-expand pill when banner comes from screenshots */}
            {isBannerImageVisible &&
              activeBanner?.source === "gallery" &&
              typeof activeBanner.galleryIndex === "number" && (
                <button
                  type="button"
                  onClick={() => openGalleryLightbox(activeBanner.galleryIndex!)}
                  title={t("catalogScreenshots")}
                  className="absolute top-2 right-2 h-7 px-2.5 rounded-[7px] bg-[#1c1c1c]/65 hover:bg-[#1c1c1c]/85 backdrop-blur-md border border-white/[0.12] text-[11px] text-white/80 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-3 h-3" />
                  <span className="font-mono tabular-nums">
                    {galleryItems.length}
                  </span>
                  <Maximize2 className="w-2.5 h-2.5 opacity-70" />
                </button>
              )}
          </div>

          {/* Overlapping Large Icon + Title/Stats + Primary CTA */}
          <div
            data-smooth-reflow="flex"
            className="px-3.5 @[520px]:px-4 -mt-10 relative z-10 flex flex-col @[460px]:flex-row @[460px]:items-start @[460px]:justify-between gap-x-4 gap-y-2.5"
          >
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              {/* Large 84x84 project icon */}
              <div className="relative shrink-0 rounded-[20px] ring-[4px] ring-(color:--bg-panel) bg-(--bg-panel) shadow-(--shadow-card)">
                {iconUrl && !iconFailed ? (
                  <img
                    src={iconUrl}
                    alt={title}
                    onError={() => setIconFailed(true)}
                    className="size-[clamp(68px,calc(68px+(100cqw-420px)*0.16),84px)] rounded-[20px] object-cover border border-(--border-default) bg-(--bg-control) block"
                  />
                ) : (
                  <div
                    className="size-[clamp(68px,calc(68px+(100cqw-420px)*0.16),84px)] rounded-[20px] border border-(--border-default) flex items-center justify-center"
                    style={{
                      backgroundColor: `rgba(${palette.primaryRgb}, 0.16)`,
                      color: palette.primary,
                    }}
                  >
                    <Package className="size-[clamp(32px,calc(32px+(100cqw-420px)*0.04),36px)]" />
                  </div>
                )}
              </div>

              {/* Title + Author + Compact Stats (aligned cleanly below banner bottom alongside icon) */}
              <div className="min-w-0 flex-1 pt-[clamp(30px,calc(30px+(100cqw-420px)*0.14),44px)]">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <h2 className="text-[18px] font-semibold tracking-tight text-(color:--text-primary) leading-tight">
                    {title}
                  </h2>
                  {hit.author && (
                    <span className="text-[12px] text-(color:--text-muted)">
                      {t("catalogByAuthor")} {hit.author}
                    </span>
                  )}
                </div>

                {/* Quantitative & compatibility stats */}
                <div className="relative mt-1.5">
                  <div className={`flex items-center flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-(color:--text-muted) ${installStatusSlot ? "invisible" : ""}`}>
                    {(details || downloads > 0) && (
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-(color:--text-secondary)">
                        <Download className="w-3 h-3 text-(color:--text-muted)" />
                        {formatCompactNumber(downloads)}
                      </span>
                    )}
                    {followers > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-(color:--text-secondary)">
                        <Heart className="w-3 h-3 text-(color:--text-muted)" />
                        {formatCompactNumber(followers)}
                      </span>
                    )}
                    {updatedAt && (
                      <span
                        title={t("catalogUpdated")}
                        className="inline-flex items-center gap-1 text-(color:--text-muted)"
                      >
                        <Clock className="w-3 h-3 text-(color:--text-muted)/80" />
                        <span>{formatRelativeDate(updatedAt, lang)}</span>
                      </span>
                    )}
                    {environmentLabel && (
                      <span className="inline-flex items-center gap-1 text-(color:--text-muted)">
                        {environmentLabel.icon === "server" ? (
                          <Server className="w-3 h-3 text-(color:--text-muted)/80" />
                        ) : (
                          <Monitor className="w-3 h-3 text-(color:--text-muted)/80" />
                        )}
                        <span>{environmentLabel.label}</span>
                      </span>
                    )}
                    {details?.licenseId && (
                      <span className="inline-flex items-center gap-1 font-mono text-(color:--text-muted)">
                        <Scale className="w-3 h-3 text-(color:--text-muted)/75" />
                        <span>{formatLicenseId(details.licenseId)}</span>
                      </span>
                    )}
                  </div>
                  {installStatusSlot && (
                    <div className="absolute inset-x-0 top-0">{installStatusSlot}</div>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0 pt-0 @[460px]:pt-[46px] self-end @[460px]:self-auto @[460px]:ml-auto">{actionSlot}</div>
          </div>

          {/* Summary, Loaders/Categories & External Links */}
          <div className="px-3.5 @[520px]:px-4 pt-3 pb-3.5 space-y-2.5">
            {summary && (
              <p className="text-[12.5px] text-(color:--text-secondary) leading-relaxed">
                {summary}
              </p>
            )}

            {/* Tags + External links */}
            <div className="flex items-center justify-between gap-x-3 gap-y-2 flex-wrap">
              <div className="flex items-center flex-wrap gap-1.5">
                {loaders.map((l) => (
                  <span
                    key={l}
                    className="h-6 px-2 rounded-md bg-ink/[0.06] border border-(--border-subtle) text-[10.5px] font-medium text-(color:--text-secondary) inline-flex items-center gap-1"
                  >
                    <LoaderIcon loader={l} className="w-2.5 h-2.5" />
                    <span>{l}</span>
                  </span>
                ))}
                {categories.map((cat) => (
                  <span
                    key={cat}
                    className="h-6 px-2 rounded-md bg-ink/[0.035] border border-(--border-subtle) text-[10.5px] text-(color:--text-muted) inline-flex items-center"
                  >
                    {cat}
                  </span>
                ))}
              </div>

              <div className="flex items-center flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void riftApi.openUrl(externalPageUrl)}
                  className="h-6 px-2 rounded-md bg-ink/[0.045] hover:bg-ink/[0.09] border border-(--border-subtle) text-[11px] text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <span>{externalPageLabel}</span>
                  <ExternalLink className="w-2.5 h-2.5 opacity-65" />
                </button>
                {details?.sourceUrl && (
                  <button
                    type="button"
                    onClick={() => void riftApi.openUrl(details.sourceUrl!)}
                    className="h-6 px-2 rounded-md bg-ink/[0.035] hover:bg-ink/[0.08] border border-(--border-subtle) text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>{t("catalogSourceCode")}</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                  </button>
                )}
                {details?.wikiUrl && (
                  <button
                    type="button"
                    onClick={() => void riftApi.openUrl(details.wikiUrl!)}
                    className="h-6 px-2 rounded-md bg-ink/[0.035] hover:bg-ink/[0.08] border border-(--border-subtle) text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>{t("catalogWiki")}</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                  </button>
                )}
                {details?.issuesUrl && (
                  <button
                    type="button"
                    onClick={() => void riftApi.openUrl(details.issuesUrl!)}
                    className="h-6 px-2 rounded-md bg-ink/[0.035] hover:bg-ink/[0.08] border border-(--border-subtle) text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>{t("catalogIssues")}</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                  </button>
                )}
                {details?.discordUrl && (
                  <button
                    type="button"
                    onClick={() => void riftApi.openUrl(details.discordUrl!)}
                    className="h-6 px-2 rounded-md bg-ink/[0.035] hover:bg-ink/[0.08] border border-(--border-subtle) text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-2.5 h-2.5 opacity-70" />
                    <span>{t("catalogDiscord")}</span>
                  </button>
                )}
              </div>
            </div>

            {noticeSlot}
          </div>
        </div>

        {/* STICKY TABS BAR (Overview FIRST) */}
        <div className="sticky top-0 z-20 bg-(--bg-panel)/92 backdrop-blur-md border-y border-(--border-subtle) py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <div className={SEGMENT_TRACK}>
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`${segmentTabClass(active, "sm")} inline-flex items-center gap-1.5`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && (
                    <span
                      className={`text-[10.5px] font-mono tabular-nums ${
                        active ? "text-(color:--text-secondary)" : "text-(color:--text-muted)/70"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeTab === "versions" && versionsFilterSlot}
        </div>

        {/* TAB CONTENT */}
        <div className="pt-4 pb-5">
          {activeTab === "overview" ? (
            <div className="space-y-5">
              {/* Inline Screenshots Showcase */}
              {galleryItems.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-(color:--text-muted)">
                        {t("catalogScreenshots")}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)/70">
                        {galleryItems.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {galleryItems.length >= 3 && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!railScrollState.left}
                            onClick={() => scrollGalleryRail(-1)}
                            aria-label={t("catalogPrevImage")}
                            className="w-6 h-6 rounded-md bg-ink/[0.04] hover:bg-ink/[0.1] disabled:opacity-25 disabled:pointer-events-none text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!railScrollState.right}
                            onClick={() => scrollGalleryRail(1)}
                            aria-label={t("catalogNextImage")}
                            className="w-6 h-6 rounded-md bg-ink/[0.04] hover:bg-ink/[0.1] disabled:opacity-25 disabled:pointer-events-none text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {galleryItems.length > 2 && (
                        <button
                          type="button"
                          onClick={() => onTabChange("gallery")}
                          className="h-6 px-2 rounded-md hover:bg-ink/[0.06] text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                        >
                          {t("catalogViewAll")}
                        </button>
                      )}
                    </div>
                  </div>

                  {galleryItems.length === 1 ? (
                    <button
                      type="button"
                      onClick={() => openGalleryLightbox(0)}
                      className="group relative block w-full max-w-[460px] aspect-[16/9] rounded-xl overflow-hidden border border-(--border-subtle) hover:border-(--border-strong) bg-(--bg-recessed) text-left cursor-pointer transition-colors"
                    >
                      <img
                        src={galleryItems[0].url}
                        alt={galleryItems[0].title || title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.025] transition-transform duration-300"
                      />
                      <span className="absolute top-1.5 right-1.5 w-6.5 h-6.5 rounded-[5px] bg-[#1c1c1c]/70 border border-white/[0.12] text-white/85 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </span>
                      {galleryItems[0].title && (
                        <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent">
                          <span className="text-[11.5px] font-medium text-white/92 truncate block">
                            {galleryItems[0].title}
                          </span>
                        </div>
                      )}
                    </button>
                  ) : galleryItems.length === 2 ? (
                    <div data-smooth-reflow="grid" className="grid grid-cols-1 @[480px]:grid-cols-2 gap-2.5">
                      {galleryItems.map((img, i) => (
                        <button
                          key={`${img.url}-${i}`}
                          type="button"
                          onClick={() => openGalleryLightbox(i)}
                          className="group relative aspect-[16/10] rounded-xl overflow-hidden border border-(--border-subtle) hover:border-(--border-strong) bg-(--bg-recessed) text-left cursor-pointer transition-colors"
                        >
                          <img
                            src={img.url}
                            alt={img.title || title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                          <span className="absolute top-1.5 right-1.5 w-6.5 h-6.5 rounded-[5px] bg-[#1c1c1c]/70 border border-white/[0.12] text-white/85 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Maximize2 className="w-3.5 h-3.5" />
                          </span>
                          {img.title && (
                            <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent">
                              <span className="text-[11px] font-medium text-white/90 truncate block">
                                {img.title}
                              </span>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div
                      ref={galleryRailRef}
                      onScroll={syncRailScroll}
                      className="flex gap-2.5 overflow-x-auto rift-scroll-viewport snap-x snap-mandatory pb-0.5"
                    >
                      {galleryItems.map((img, i) => (
                        <button
                          key={`${img.url}-${i}`}
                          type="button"
                          onClick={() => openGalleryLightbox(i)}
                          className="group relative w-[236px] @[520px]:w-[258px] aspect-[16/10] rounded-xl overflow-hidden border border-(--border-subtle) hover:border-(--border-strong) bg-(--bg-recessed) shrink-0 snap-start text-left cursor-pointer transition-colors"
                        >
                          <img
                            src={img.url}
                            alt={img.title || title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                          <span className="absolute top-1.5 right-1.5 w-6.5 h-6.5 rounded-[5px] bg-[#1c1c1c]/70 border border-white/[0.12] text-white/85 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Maximize2 className="w-3.5 h-3.5" />
                          </span>
                          {img.title && (
                            <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 bg-gradient-to-t from-black/82 via-black/45 to-transparent">
                              <span className="text-[11px] font-medium text-white/90 truncate block">
                                {img.title}
                              </span>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Rich Markdown Body */}
              {loadingDetails && !details?.body ? (
                <div className="space-y-3 animate-pulse pt-1">
                  <div className="h-4 w-44 rounded bg-ink/[0.05]" />
                  <div className="h-3.5 w-full rounded bg-ink/[0.035]" />
                  <div className="h-3.5 w-11/12 rounded bg-ink/[0.035]" />
                  <div className="h-3.5 w-3/4 rounded bg-ink/[0.03]" />
                  <div className="h-24 w-full rounded-xl bg-ink/[0.025] mt-2" />
                </div>
              ) : markdownContent ? (
                <div className="px-0.5 max-w-[820px]">
                  <MarkdownBody
                    markdown={markdownContent}
                    onImageClick={openSingleImageLightbox}
                  />
                </div>
              ) : (
                <div className="py-8 text-center text-[12px] text-(color:--text-muted)">
                  {t("catalogNoDescription")}
                </div>
              )}
            </div>
          ) : activeTab === "gallery" ? (
            /* FULL SCREENSHOTS GRID TAB */
            <div data-smooth-reflow="grid" className="grid grid-cols-1 @[480px]:grid-cols-2 @[880px]:grid-cols-3 gap-3 view-enter">
              {galleryItems.map((img, i) => (
                <button
                  key={`${img.url}-${i}`}
                  type="button"
                  onClick={() => openGalleryLightbox(i)}
                  className="group rounded-xl overflow-hidden bg-ink/[0.025] border border-(--border-subtle) hover:border-(--border-strong) flex flex-col text-left transition-colors cursor-pointer"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-(--bg-recessed)">
                    <img
                      src={img.url}
                      alt={img.title || title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                    <span className="absolute top-1.5 right-1.5 w-6.5 h-6.5 rounded-[5px] bg-[#1c1c1c]/72 border border-white/[0.12] text-white/85 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  {(img.title || img.description) && (
                    <div className="p-2.5 space-y-0.5">
                      {img.title && (
                        <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                          {img.title}
                        </div>
                      )}
                      {img.description && (
                        <p className="text-[11.5px] text-(color:--text-muted) line-clamp-2 leading-relaxed">
                          {img.description}
                        </p>
                      )}
                    </div>
                  )}
                </button>
              ))}
            </div>
          ) : (
            /* VERSIONS TAB */
            <div className="view-enter">{versionsSlot}</div>
          )}
        </div>
      </ScrollArea>

      {/* Fullscreen Screenshot Lightbox */}
      {lightboxState && (
        <ImageLightbox
          images={lightboxState.images}
          index={lightboxState.index}
          onIndexChange={(nextIdx) =>
            setLightboxState((prev) =>
              prev ? { ...prev, index: nextIdx } : null
            )
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}

/** Subtle expandable changelog button + Markdown preview for version rows. */
export function VersionChangelogExpander({
  changelog,
}: {
  changelog: string | null | undefined;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);

  const trimmed = changelog?.trim();
  if (!trimmed) return null;

  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[11px] text-(color:--text-muted) hover:text-(color:--text-secondary) transition-colors cursor-pointer"
      >
        <ChevronDown
          className={`w-3 h-3 transition-transform duration-150 ${
            open ? "rotate-180" : "-rotate-90"
          }`}
        />
        <span>{t("catalogChangelog")}</span>
      </button>
      {open && (
        <div className="mt-2 p-3 rounded-xl bg-ink/[0.025] border border-(--border-subtle) view-enter">
          <MarkdownBody markdown={trimmed} compact />
        </div>
      )}
    </div>
  );
}
