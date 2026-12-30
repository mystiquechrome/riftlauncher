import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Globe,
  Heart,
  Image as ImageIcon,
  Link2Off,
  Loader2,
  Package,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Users,
} from "@/shared/ui/icons";
import {
  SolarModsIcon,
  SolarResourcePacksIcon,
  SolarShadersIcon,
} from "@/shared/ui/SolarMenuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  BTN_PRIMARY_SM,
  INPUT_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  checkboxClass,
} from "@/shared/ui/ui";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InlineSearchMorph } from "@/shared/ui/SearchMorph";
import { useSlidingIndicator } from "@/shared/ui/useSlidingIndicator";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { formatModCount } from "@/features/players/socialText";
import {
  countMissingSharedItems,
  installSharedPackContent,
  type SharedPackInstallProgress,
} from "@/features/players/sharedPackSync";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import type {
  PackVisibility,
  SharedModItem,
  SharedModpackDiff,
} from "@/features/players/types";

type SharedPackTab = "mods" | "resourcepacks" | "shaders" | "changelog";

// In-memory cache of resolved Modrinth project icons keyed by slug/projectId
const modrinthIconCache = new Map<string, string | null>();

function useModrinthIcons(items: SharedModItem[]): Record<string, string> {
  const [resolved, setResolved] = useState<Record<string, string>>({});

  const slugsKey = useMemo(() => {
    const missing = new Set<string>();
    for (const item of items) {
      if (item.iconUrl || !item.slug) continue;
      const key = item.slug.trim();
      if (!key) continue;
      if (!modrinthIconCache.has(key)) missing.add(key);
    }
    return Array.from(missing).sort().join(",");
  }, [items]);

  useEffect(() => {
    const cachedSnapshot: Record<string, string> = {};
    for (const item of items) {
      if (item.slug && modrinthIconCache.get(item.slug)) {
        cachedSnapshot[item.slug] = modrinthIconCache.get(item.slug)!;
      }
    }
    if (Object.keys(cachedSnapshot).length > 0) {
      setResolved((prev) => ({ ...cachedSnapshot, ...prev }));
    }

    if (!slugsKey) return;
    let cancelled = false;
    const ids = slugsKey.split(",").filter(Boolean);

    const fetchBatch = async (chunk: string[]) => {
      try {
        const url = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(
          JSON.stringify(chunk)
        )}`;
        const resp = await fetch(url);
        if (!resp.ok) return;
        const projects = (await resp.json()) as Array<{
          id?: string;
          slug?: string;
          icon_url?: string | null;
        }>;
        const found = new Map<string, string | null>();
        for (const p of projects) {
          const icon = p.icon_url ?? null;
          if (p.slug) found.set(p.slug, icon);
          if (p.id) found.set(p.id, icon);
        }
        const updates: Record<string, string> = {};
        for (const key of chunk) {
          const icon = found.get(key) ?? null;
          modrinthIconCache.set(key, icon);
          if (icon) updates[key] = icon;
        }
        if (!cancelled && Object.keys(updates).length > 0) {
          setResolved((prev) => ({ ...prev, ...updates }));
        }
      } catch {
        // Leave fallback icon if offline / rate-limited
      }
    };

    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 40) {
      chunks.push(ids.slice(i, i + 40));
    }
    void Promise.all(chunks.map(fetchBatch));

    return () => {
      cancelled = true;
    };
  }, [slugsKey, items]);

  return resolved;
}

function SharedContentIcon({
  item,
  resolvedIcons,
  kind,
}: {
  item: SharedModItem;
  resolvedIcons: Record<string, string>;
  kind: "mod" | "resourcepack" | "shader";
}) {
  const [failed, setFailed] = useState(false);
  const src = item.iconUrl || (item.slug ? resolvedIcons[item.slug] : null) || null;

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
        className="w-9 h-9 rounded-xl object-cover bg-ink/[0.045] shrink-0"
      />
    );
  }

  const FallbackIcon =
    kind === "resourcepack"
      ? ImageIcon
      : kind === "shader"
        ? Sparkles
        : Package;

  return (
    <div className="w-9 h-9 rounded-xl bg-ink/[0.045] flex items-center justify-center shrink-0 text-(color:--text-muted)/70">
      <FallbackIcon className="w-4 h-4" />
    </div>
  );
}

interface ChangelogPostItem {
  id: string;
  revision: string | null;
  text: string;
  createdAt: string;
  diff: SharedModpackDiff | null;
  isLatest: boolean;
  isUpdateAvailable: boolean;
  likes: number;
  likedByMe: boolean;
  postId: string | null;
}

interface SharedPackDetailProps {
  packId: string;
  activeAccount: Account | null;
  localInstances: Instance[];
}

export function SharedPackDetail({
  packId,
  activeAccount,
  localInstances,
}: SharedPackDetailProps) {
  const { t, lang } = useT();
  const queryClient = useQueryClient();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);

  const { data: globalMcPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });
  const globalMcCount = Object.keys(globalMcPreset?.options ?? {}).length;

  const packs = useSocialStore((s) => s.packs);
  const players = useSocialStore((s) => s.players);
  const posts = useSocialStore((s) => s.posts);
  const myProfile = useSocialStore((s) => s.myProfile);

  const closePackDetail = useSocialStore((s) => s.closePackDetail);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openPostDetail = useSocialStore((s) => s.openPostDetail);
  const togglePackLike = useSocialStore((s) => s.togglePackLike);
  const togglePostLike = useSocialStore((s) => s.togglePostLike);
  const markPackInstalled = useSocialStore((s) => s.markPackInstalled);
  const syncInstalledPack = useSocialStore((s) => s.syncInstalledPack);
  const detachSyncedPack = useSocialStore((s) => s.detachSyncedPack);
  const updatePackVisibility = useSocialStore((s) => s.updatePackVisibility);
  const publishPackRevision = useSocialStore((s) => s.publishPackRevision);
  const unpublishPack = useSocialStore((s) => s.unpublishPack);

  const pack = packs.find((p) => p.id === packId) ?? null;

  const [activeTab, setActiveTab] = useState<SharedPackTab>("mods");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [applyPreset, setApplyPreset] = useState(true);
  const [isInstalling, setIsInstalling] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [installProgress, setInstallProgress] =
    useState<SharedPackInstallProgress | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [updateNote, setUpdateNote] = useState("");
  const [alsoPostWall, setAlsoPostWall] = useState(true);

  const actionMenuBtnRef = useRef<HTMLButtonElement>(null);
  const actionMenuRef = useRef<HTMLDivElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);

  const tabPill = useSlidingIndicator(tabListRef, { activeKey: activeTab });

  useEffect(() => {
    setActiveTab("mods");
    setSearchOpen(false);
    setSearchQuery("");
    setActionMenuOpen(false);
  }, [packId]);

  useEffect(() => {
    if (!actionMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !actionMenuBtnRef.current?.contains(target) &&
        !actionMenuRef.current?.contains(target)
      ) {
        setActionMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setActionMenuOpen(false);
        actionMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [actionMenuOpen]);

  const resourcepacks = useMemo(() => pack?.resourcepacks ?? [], [pack?.resourcepacks]);
  const shaderpacks = useMemo(() => pack?.shaderpacks ?? [], [pack?.shaderpacks]);

  const allContentItems = useMemo(
    () => [...(pack?.mods ?? []), ...resourcepacks, ...shaderpacks],
    [pack?.mods, resourcepacks, shaderpacks]
  );
  const resolvedIcons = useModrinthIcons(allContentItems);

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  const isOwn = pack?.ownerId === "me";

  const matchedLocalInstance = useMemo(() => {
    if (!pack || isOwn) return null;
    if (pack.syncedLocalInstanceId) {
      const exact = localInstances.find(
        (i) => i.id === pack.syncedLocalInstanceId
      );
      if (exact) return exact;
    }
    const targetName = pack.name.trim().toLowerCase();
    return (
      localInstances.find(
        (i) =>
          i.name.trim().toLowerCase() === targetName &&
          i.mcVersion === pack.mcVersion &&
          i.loader === pack.loader
      ) ?? null
    );
  }, [pack, isOwn, localInstances]);

  const realLocalInstance = isOwn
    ? pack?.localInstanceId
      ? localInstances.find((i) => i.id === pack.localInstanceId) ?? null
      : null
    : matchedLocalInstance;

  const isInstalled = Boolean(!isOwn && realLocalInstance);
  const isSynced = Boolean(isInstalled && pack?.syncEnabled);
  const needsUpdate = Boolean(
    isSynced && pack?.syncedRevision && pack.syncedRevision !== pack.revision
  );

  const derivedDiff = useMemo<SharedModpackDiff | null>(() => {
    if (!pack) return null;
    if (pack.pendingDiff) return pack.pendingDiff;
    const added = pack.mods.filter((m) => m.status === "added").map((m) => m.name);
    const updated = pack.mods.filter((m) => m.status === "updated").map((m) => m.name);
    const removed = pack.mods.filter((m) => m.status === "removed").map((m) => m.name);
    if (added.length === 0 && updated.length === 0 && removed.length === 0) {
      return null;
    }
    return { added, updated, removed };
  }, [pack]);

  const changelogPosts = useMemo<ChangelogPostItem[]>(() => {
    if (!pack) return [];
    const items: ChangelogPostItem[] = [];

    // 1. Explicit revision entries if provided by backend
    if (pack.changelogEntries && pack.changelogEntries.length > 0) {
      pack.changelogEntries.forEach((entry, idx) => {
        items.push({
          id: entry.id,
          revision: entry.revision,
          text: entry.text,
          createdAt: entry.createdAt,
          diff: entry.diff ?? (idx === 0 ? derivedDiff : null),
          isLatest: idx === 0,
          isUpdateAvailable: idx === 0 && needsUpdate,
          likes: 0,
          likedByMe: false,
          postId: null,
        });
      });
      return items;
    }

    // 2. Real wall posts linked to this modpack as release updates
    const linkedPosts = posts
      .filter((p) => p.attachedPackId === pack.id && p.sourceKind === "pack_update")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (linkedPosts.length > 0) {
      linkedPosts.forEach((p, idx) => {
        items.push({
          id: p.id,
          revision: idx === 0 ? pack.revision : null,
          text: p.text,
          createdAt: p.createdAt,
          diff: idx === 0 ? derivedDiff : null,
          isLatest: idx === 0,
          isUpdateAvailable: idx === 0 && needsUpdate,
          likes: p.likes,
          likedByMe: p.likedByMe,
          postId: p.id,
        });
      });
      return items;
    }

    // 3. Fallback single entry from pack.changelog
    if (pack.changelog?.trim()) {
      items.push({
        id: `rev-${pack.id}-${pack.revision}`,
        revision: pack.revision,
        text: pack.changelog.trim(),
        createdAt: pack.updatedAt,
        diff: derivedDiff,
        isLatest: true,
        isUpdateAvailable: needsUpdate,
        likes: 0,
        likedByMe: false,
        postId: null,
      });
    }

    return items;
  }, [pack, posts, derivedDiff, needsUpdate]);

  const filterList = (list: SharedModItem[]) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.category?.toLowerCase().includes(q) ?? false) ||
        m.version.toLowerCase().includes(q)
    );
  };

  const visibleMods = useMemo(
    () => filterList(pack?.mods ?? []),
    [pack?.mods, searchQuery]
  );
  const visibleResourcepacks = useMemo(
    () => filterList(resourcepacks),
    [resourcepacks, searchQuery]
  );
  const visibleShaders = useMemo(
    () => filterList(shaderpacks),
    [shaderpacks, searchQuery]
  );

  // Persist the recovered binding if we matched an already-installed local instance
  useEffect(() => {
    if (
      !pack ||
      isOwn ||
      !matchedLocalInstance ||
      pack.syncedLocalInstanceId === matchedLocalInstance.id
    ) {
      return;
    }
    markPackInstalled(pack.id, matchedLocalInstance.id, true);
  }, [pack, isOwn, matchedLocalInstance, markPackInstalled]);

  const { data: localModsData } = useQuery({
    queryKey: ["instance-mods", realLocalInstance?.id ?? "__none__"],
    queryFn: () => riftApi.listInstanceMods(realLocalInstance!.id),
    enabled: Boolean(!isOwn && realLocalInstance),
  });
  const { data: localRpsData } = useQuery({
    queryKey: ["instance-resourcepacks", realLocalInstance?.id ?? "__none__"],
    queryFn: () => riftApi.listInstanceResourcepacks(realLocalInstance!.id),
    enabled: Boolean(!isOwn && realLocalInstance),
  });
  const { data: localShadersData } = useQuery({
    queryKey: ["instance-shaderpacks", realLocalInstance?.id ?? "__none__"],
    queryFn: () => riftApi.listInstanceShaderpacks(realLocalInstance!.id),
    enabled: Boolean(!isOwn && realLocalInstance),
  });

  const missingModsCount = useMemo(() => {
    if (!pack || isOwn || !realLocalInstance || !localModsData) return 0;
    return countMissingSharedItems(
      pack,
      localModsData,
      localRpsData ?? [],
      localShadersData ?? []
    );
  }, [pack, isOwn, realLocalInstance, localModsData, localRpsData, localShadersData]);

  if (!pack) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-center p-6">
        <p className="text-[13.5px] font-medium text-(color:--text-secondary)">
          {t("playersNoPacksOther")}
        </p>
        <button
          type="button"
          onClick={closePackDetail}
          className="h-8 px-3.5 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-[12px] leading-none font-medium text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          {t("back")}
        </button>
      </div>
    );
  }

  const owner = isOwn ? null : players.find((p) => p.id === pack.ownerId) ?? null;
  const ownerName = isOwn
    ? activeAccount?.username ?? "player"
    : owner?.username ?? pack.ownerId;
  const loaderLabel = LOADER_VISUALS[pack.loader]?.label ?? pack.loader;

  const invalidateInstanceQueries = async (instanceId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["instances"] }),
      queryClient.invalidateQueries({ queryKey: ["instance-mods", instanceId] }),
      queryClient.invalidateQueries({
        queryKey: ["instance-resourcepacks", instanceId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["instance-shaderpacks", instanceId],
      }),
    ]);
  };

  const handleInstall = async (withSync: boolean) => {
    if (isInstalling || isSyncing) return;
    setActionMenuOpen(false);
    setIsInstalling(true);
    setInstallProgress({
      done: 0,
      total: pack.mods.length + resourcepacks.length + shaderpacks.length,
      currentName: "",
    });
    try {
      const resolvedMcMode = applyPreset
        ? globalMcPreset?.defaultMode === "sync"
          ? "sync"
          : "once"
        : "off";
      const created = await riftApi.createInstance({
        name: pack.name,
        mcVersion: pack.mcVersion,
        loader: pack.loader,
        loaderVersion: pack.loaderVersion ?? null,
        iconAccent: pack.iconAccent,
        iconData: pack.iconData,
        description: pack.description,
        mcOptionsMode: resolvedMcMode,
      });
      markPackInstalled(pack.id, created.id, withSync);
      await queryClient.invalidateQueries({ queryKey: ["instances"] });

      const result = await installSharedPackContent(
        created.id,
        pack,
        setInstallProgress
      );
      await invalidateInstanceQueries(created.id);

      if (result.failed.length > 0) {
        pushToast(
          lang === "ru"
            ? `установлено ${result.installed}, не удалось: ${result.failed.slice(0, 3).join(", ")}`
            : `installed ${result.installed}, failed: ${result.failed.slice(0, 3).join(", ")}`,
          "error"
        );
      } else {
        pushToast(`${t("playersPackInstalledToast")} ${pack.name}`);
      }
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setIsInstalling(false);
      setInstallProgress(null);
    }
  };

  const handleSync = async () => {
    if (isSyncing || isInstalling || !realLocalInstance) return;
    setActionMenuOpen(false);
    setIsSyncing(true);
    setInstallProgress({
      done: 0,
      total: missingModsCount || pack.mods.length,
      currentName: "",
    });
    try {
      const result = await installSharedPackContent(
        realLocalInstance.id,
        pack,
        setInstallProgress
      );
      await invalidateInstanceQueries(realLocalInstance.id);
      syncInstalledPack(pack.id);

      if (result.failed.length > 0) {
        pushToast(
          lang === "ru"
            ? `установлено ${result.installed}, не удалось: ${result.failed.slice(0, 3).join(", ")}`
            : `installed ${result.installed}, failed: ${result.failed.slice(0, 3).join(", ")}`,
          "error"
        );
      } else {
        pushToast(
          result.installed > 0
            ? lang === "ru"
              ? `докачано ${formatModCount(result.installed, lang)} · v${pack.revision}`
              : `installed ${formatModCount(result.installed, lang)} · v${pack.revision}`
            : `${t("playersPackSyncedToast")} v${pack.revision}`
        );
      }
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setIsSyncing(false);
      setInstallProgress(null);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(`rift://pack/${ownerName}/${pack.id}`);
      pushToast(t("playersPackLinkCopied"));
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  const visibilityOptions: Array<{
    value: PackVisibility;
    label: string;
    icon: typeof Globe;
  }> = [
    { value: "private", label: t("playersPackVisibilityPrivate"), icon: EyeOff },
    { value: "selected", label: t("playersPackVisibilitySelected"), icon: UserCheck },
    { value: "friends", label: t("playersPackVisibilityFriends"), icon: Users },
    { value: "public", label: t("playersPackVisibilityPublic"), icon: Globe },
  ];

  const tabDefs: Array<{
    id: SharedPackTab;
    label: string;
    count: number;
    icon: "mods" | "resourcepacks" | "shaders" | "changelog";
  }> = [
    { id: "mods", label: t("tabMods"), count: pack.modCount, icon: "mods" },
    {
      id: "resourcepacks",
      label: lang === "ru" ? "ресурс-паки" : t("tabResourcepacks"),
      count: resourcepacks.length,
      icon: "resourcepacks",
    },
    { id: "shaders", label: t("tabShaders"), count: shaderpacks.length, icon: "shaders" },
    {
      id: "changelog",
      label: lang === "ru" ? "изменения" : "changelog",
      count: changelogPosts.length,
      icon: "changelog",
    },
  ];

  const renderTabIcon = (
    icon: "mods" | "resourcepacks" | "shaders" | "changelog",
    active: boolean
  ) => {
    if (icon === "mods") return <SolarModsIcon active={active} size={14} />;
    if (icon === "resourcepacks")
      return <SolarResourcePacksIcon active={active} size={14} />;
    if (icon === "shaders") return <SolarShadersIcon active={active} size={14} />;
    return <FileText className="w-3.5 h-3.5 shrink-0" />;
  };

  const renderContentGrid = (
    items: SharedModItem[],
    kind: "mod" | "resourcepack" | "shader",
    emptyLabel: string
  ) => {
    if (items.length === 0) {
      return (
        <div className="py-14 text-center text-[13px] text-(color:--text-muted)">
          {searchQuery.trim() ? t("nothingFound") : emptyLabel}
        </div>
      );
    }

    const modrinthSection =
      kind === "resourcepack"
        ? "resourcepack"
        : kind === "shader"
          ? "shader"
          : "mod";

    return (
      <div
        data-smooth-reflow="grid"
        className="grid grid-cols-1 @[560px]:grid-cols-2 gap-x-2.5 gap-y-0.5"
      >
        {items.map((item) => (
          <div
            key={`${kind}-${item.slug ?? item.name}-${item.version}`}
            className="group px-2 py-2 rounded-xl hover:bg-ink/[0.04] flex items-center gap-3 min-w-0 transition-colors"
          >
            <SharedContentIcon
              item={item}
              resolvedIcons={resolvedIcons}
              kind={kind}
            />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-medium text-(color:--text-primary) truncate">
                  {item.name}
                </span>
                {item.status === "added" && (
                  <span className="h-4.5 px-1.5 rounded bg-emerald-500/12 text-tone-success text-[10px] font-medium inline-flex items-center shrink-0 leading-none">
                    +{t("playersPackDiffAdded")}
                  </span>
                )}
                {item.status === "updated" && (
                  <span className="h-4.5 px-1.5 rounded bg-sky-500/12 text-tone-info text-[10px] font-medium inline-flex items-center shrink-0 leading-none">
                    ~{t("playersPackDiffUpdated")}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] font-mono text-(color:--text-muted) truncate mt-0.5">
                {item.version}
                {item.category ? ` · ${item.category}` : ""}
              </div>
            </div>

            {item.slug && (
              <button
                type="button"
                onClick={() =>
                  void riftApi.openUrl(
                    `https://modrinth.com/${modrinthSection}/${item.slug}`
                  )
                }
                title={t("catalogOpenModrinth")}
                aria-label={`${t("catalogOpenModrinth")} · ${item.name}`}
                className="w-7 h-7 rounded-lg text-(color:--text-muted)/65 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-all cursor-pointer shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    );
  };

  // Primary split button label & action (Variant A)
  const hasMissingMods = Boolean(!isOwn && realLocalInstance && missingModsCount > 0);
  const progressText =
    installProgress && installProgress.total > 0
      ? `${installProgress.done}/${installProgress.total}`
      : null;

  const primaryLabel =
    isInstalling || isSyncing
      ? progressText
        ? `${lang === "ru" ? "установка" : "installing"} ${progressText}`
        : lang === "ru"
          ? "установка..."
          : "installing..."
      : needsUpdate
        ? `${lang === "ru" ? "обновить" : "update"} v${pack.revision}`
        : hasMissingMods
          ? `${lang === "ru" ? "докачать" : "download"} (${missingModsCount})`
          : isInstalled
            ? t("playersPackOpenLocal")
            : lang === "ru"
              ? "установить"
              : "install";

  const handlePrimaryAction = () => {
    if (needsUpdate || hasMissingMods) {
      void handleSync();
    } else if (isInstalled) {
      if (realLocalInstance) selectInstance(realLocalInstance.id);
    } else {
      void handleInstall(true);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0 px-4 pt-4">
      {/* Variant A single clean header bar (no back button, everything gathered on one line) */}
      <header className="shrink-0 space-y-2.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-[44px]">
          {/* Left: pack identity */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <InstanceAvatar
              instance={{
                name: pack.name,
                loader: pack.loader,
                iconAccent: pack.iconAccent,
                iconData: pack.iconData,
              }}
              size="md"
            />

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 min-w-0">
                <h1 className="text-[18px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-tight">
                  {pack.name}
                </h1>
                <span className="text-[12px] font-mono text-(color:--text-muted) shrink-0">
                  v{pack.revision}
                </span>
              </div>

              <div className="mt-0.5 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[12px] text-(color:--text-muted) leading-tight">
                <button
                  type="button"
                  onClick={() => openPlayerProfile(pack.ownerId)}
                  className="inline-flex items-center gap-1.5 text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  <PlayerAvatar
                    username={ownerName}
                    account={isOwn ? activeAccount : null}
                    skinHeadData={owner?.skinHeadData}
                    customAvatarData={
                      isOwn ? myProfile.customAvatarData : owner?.customAvatarData
                    }
                    size="2xs"
                  />
                  <span className="font-medium">{ownerName}</span>
                </button>
                <span className="opacity-40">·</span>
                <span className="text-(color:--text-secondary)">
                  {loaderLabel}{" "}
                  <span className="font-mono tabular-nums">{pack.mcVersion}</span>
                </span>
                <span className="opacity-40">·</span>
                <span className="tabular-nums">
                  {formatModCount(pack.modCount, lang)}
                </span>
                <span className="opacity-40">·</span>
                <span>{formatShortRelativeTime(pack.updatedAt, lang)}</span>
                {isInstalled && !needsUpdate && !hasMissingMods && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="inline-flex items-center gap-1 text-tone-success font-medium">
                      <Check className="w-3 h-3" />
                      {isSynced ? t("playersPackSynced") : t("playersPackCopyInstalled")}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right: tight icon cluster + single split primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="overview-control-group">
              <button
                type="button"
                onClick={() => togglePackLike(pack.id)}
                title={lang === "ru" ? "нравится" : "like"}
                aria-label={lang === "ru" ? "нравится" : "like"}
                aria-pressed={pack.likedByMe}
                className={`h-8 px-2 rounded-lg text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  pack.likedByMe
                    ? "dark:bg-[#f2a7b8]/14 dark:text-[#f2a7b8] light:bg-[#c95c78]/12 light:text-[#a83e59]"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06]"
                }`}
              >
                <Heart
                  className={`w-3.5 h-3.5 ${pack.likedByMe ? "fill-current" : ""}`}
                />
                <span className="tabular-nums">{pack.likes}</span>
              </button>

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                title={t("playersPackShareInChat")}
                aria-label={t("playersPackShareInChat")}
                className="w-8 h-8 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void handleCopyLink()}
                title={t("playersPackCopyLink")}
                aria-label={t("playersPackCopyLink")}
                className="w-8 h-8 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>

            {isOwn ? (
              <div className="inline-flex items-stretch rounded-xl overflow-hidden bg-(--bg-control) text-(color:--text-primary) text-[12.5px] leading-none font-medium">
                {realLocalInstance ? (
                  <button
                    type="button"
                    onClick={() => selectInstance(realLocalInstance.id)}
                    className="h-8.5 px-3 hover:bg-ink/[0.07] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t("playersPackOpenLocal")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab("changelog")}
                    className="h-8.5 px-3 hover:bg-ink/[0.07] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {lang === "ru" ? "управление" : "manage"}
                  </button>
                )}
                <button
                  ref={actionMenuBtnRef}
                  type="button"
                  onClick={() => setActionMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={actionMenuOpen}
                  aria-label={lang === "ru" ? "настройки сборки" : "pack options"}
                  className="h-8.5 w-8 border-l border-(--border-subtle) hover:bg-ink/[0.07] inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="inline-flex items-stretch rounded-xl overflow-hidden bg-play text-on-play border border-(--play-border) shadow-(--play-shadow) hover:shadow-(--play-shadow-hover) text-[12.5px] leading-none font-semibold transition-shadow">
                <button
                  type="button"
                  disabled={
                    isInstalling ||
                    isSyncing ||
                    (isInstalled && !needsUpdate && !realLocalInstance)
                  }
                  onClick={handlePrimaryAction}
                  className="h-8.5 px-3.5 hover:bg-play-hover active:bg-(--play-active) disabled:opacity-55 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isInstalling || isSyncing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : needsUpdate ? (
                    <RefreshCw className="w-3.5 h-3.5" />
                  ) : null}
                  <span>{primaryLabel}</span>
                </button>
                <button
                  ref={actionMenuBtnRef}
                  type="button"
                  onClick={() => setActionMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={actionMenuOpen}
                  aria-label={lang === "ru" ? "ещё действия" : "more actions"}
                  className="h-8.5 w-7.5 border-l border-on-play/15 hover:bg-play-hover active:bg-(--play-active) inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Short description */}
        {pack.description && (
          <p className="text-[12.5px] text-(color:--text-muted) leading-[1.52] max-w-[760px]">
            {pack.description}
          </p>
        )}
      </header>

      {/* Tabs row (matches InstanceOverview sliding pill tabs) + morph search */}
      <div className="shrink-0 flex items-center justify-between gap-3 pb-2.5 border-b border-(--border-subtle)">
        <div
          ref={tabListRef}
          role="tablist"
          className="relative flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-w-0"
        >
          <div
            aria-hidden="true"
            data-animate={tabPill.animate ? "true" : undefined}
            className="sliding-pill rounded-lg overview-tab-pill"
            style={tabPill.style}
          />
          {tabDefs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-pill-key={tab.id}
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative z-[1] h-8 px-2.5 rounded-lg text-[12px] font-medium leading-none inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer select-none ${
                  active
                    ? `text-accent-text${tabPill.showFallback ? " overview-tab-pill" : ""}`
                    : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                {renderTabIcon(tab.icon, active)}
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="font-mono text-[11px] tabular-nums opacity-65">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {activeTab !== "changelog" && (
          <InlineSearchMorph
            open={searchOpen}
            onOpenChange={setSearchOpen}
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={
              activeTab === "resourcepacks"
                ? lang === "ru"
                  ? "поиск ресурс-паков..."
                  : "search resource packs..."
                : activeTab === "shaders"
                  ? lang === "ru"
                    ? "поиск шейдеров..."
                    : "search shaders..."
                  : t("modsSearchPlaceholder")
            }
            size="sm"
            variant="ghost"
            expandedWidth="min(230px, 44cqw)"
          />
        )}
      </div>

      {/* Tab content */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pt-3 pb-6"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        {activeTab === "mods" &&
          renderContentGrid(
            visibleMods,
            "mod",
            lang === "ru" ? "в сборке нет модов" : "no mods in this pack"
          )}

        {activeTab === "resourcepacks" &&
          renderContentGrid(
            visibleResourcepacks,
            "resourcepack",
            lang === "ru"
              ? "в сборке нет ресурс-паков"
              : "no resource packs in this pack"
          )}

        {activeTab === "shaders" &&
          renderContentGrid(
            visibleShaders,
            "shader",
            lang === "ru" ? "в сборке нет шейдеров" : "no shaders in this pack"
          )}

        {activeTab === "changelog" && (
          <div className="mx-auto w-full max-w-[640px] space-y-3">
            {/* Author release composer */}
            {isOwn && (
              <div className="rounded-2xl bg-ink/[0.025] p-3.5 space-y-2.5">
                {pack.visibility === "selected" && friends.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    <span className="text-[11px] text-(color:--text-muted) mr-1">
                      {t("playersPackSelectFriendsHint")}:
                    </span>
                    {friends.map((f) => {
                      const checked = Boolean(pack.allowedFriendIds?.includes(f.id));
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            const current = pack.allowedFriendIds ?? [];
                            const next = checked
                              ? current.filter((id) => id !== f.id)
                              : [...current, f.id];
                            updatePackVisibility(pack.id, "selected", next);
                          }}
                          className={`h-6.5 px-2 rounded-lg text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                            checked
                              ? "bg-accent/[0.15] text-(color:--text-primary)"
                              : "bg-ink/[0.04] text-(color:--text-secondary) hover:bg-ink/[0.08]"
                          }`}
                        >
                          <PlayerAvatar
                            username={f.username}
                            skinHeadData={f.skinHeadData}
                            customAvatarData={f.customAvatarData}
                            size="2xs"
                          />
                          <span>{f.username}</span>
                          {checked && <Check className="w-2.5 h-2.5 text-accent-text" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={updateNote}
                    onChange={(e) => setUpdateNote(e.target.value)}
                    placeholder={t("playersPackUpdateNotePlaceholder")}
                    className={`flex-1 min-w-[180px] ${INPUT_SM}`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      publishPackRevision(pack.id, updateNote, alsoPostWall);
                      setUpdateNote("");
                      pushToast(`${t("playersPackPublishedToast")} ${pack.name}`);
                    }}
                    className={`${BTN_PRIMARY_SM} shrink-0`}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t("playersPackPublishUpdate")}</span>
                  </button>
                </div>
                <label className="inline-flex items-center gap-2 text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-secondary) transition-colors cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alsoPostWall}
                    onChange={(e) => setAlsoPostWall(e.target.checked)}
                    className="sr-only"
                  />
                  <span className={checkboxClass(alsoPostWall)}>
                    {alsoPostWall && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span>{t("playersPackAlsoPostWall")}</span>
                </label>
              </div>
            )}

            {changelogPosts.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-(color:--text-muted)">
                {lang === "ru"
                  ? "записей об обновлениях пока нет"
                  : "no update posts yet"}
              </div>
            ) : (
              changelogPosts.map((entry) => (
                <article
                  key={entry.id}
                  className={`rounded-2xl p-4 space-y-2.5 transition-colors ${
                    entry.isUpdateAvailable
                      ? "bg-tone-info/[0.08]"
                      : "bg-ink/[0.028]"
                  }`}
                >
                  {/* Post header matching ProfileWallPostCard */}
                  <div className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(pack.ownerId)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
                    >
                      <PlayerAvatar
                        username={ownerName}
                        account={isOwn ? activeAccount : null}
                        skinHeadData={owner?.skinHeadData}
                        customAvatarData={
                          isOwn ? myProfile.customAvatarData : owner?.customAvatarData
                        }
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13px] font-semibold text-(color:--text-primary) group-hover:underline truncate">
                            {ownerName}
                          </span>
                          {entry.revision && (
                            <span className="h-4.5 px-1.5 rounded-md bg-ink/[0.07] font-mono text-[10.5px] text-(color:--text-secondary) inline-flex items-center shrink-0">
                              v{entry.revision}
                            </span>
                          )}
                          {entry.isUpdateAvailable && (
                            <span className="h-4.5 px-1.5 rounded-md bg-tone-info/18 text-tone-info text-[10.5px] font-medium inline-flex items-center shrink-0">
                              {lang === "ru" ? "новая версия" : "new version"}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-(color:--text-muted) leading-tight mt-0.5">
                          {formatShortRelativeTime(entry.createdAt, lang)}
                        </div>
                      </div>
                    </button>

                    {entry.isUpdateAvailable && (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={handleSync}
                        className={`${BTN_PRIMARY_SM} shrink-0`}
                      >
                        {isSyncing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>{lang === "ru" ? "обновить" : "update"}</span>
                      </button>
                    )}
                  </div>

                  {/* Post body */}
                  <p className="text-[14px] text-(color:--text-primary)/95 leading-[1.52] whitespace-pre-line">
                    {entry.text}
                  </p>

                  {/* Diff pills */}
                  {entry.diff && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {entry.diff.added.map((item) => (
                        <span
                          key={`a-${item}`}
                          className="h-5.5 px-2 rounded-md bg-emerald-500/12 text-[11px] font-medium text-tone-success inline-flex items-center"
                        >
                          + {item}
                        </span>
                      ))}
                      {entry.diff.updated.map((item) => (
                        <span
                          key={`u-${item}`}
                          className="h-5.5 px-2 rounded-md bg-sky-500/12 text-[11px] font-medium text-tone-info inline-flex items-center"
                        >
                          ~ {item}
                        </span>
                      ))}
                      {entry.diff.removed.map((item) => (
                        <span
                          key={`r-${item}`}
                          className="h-5.5 px-2 rounded-md bg-red-500/12 text-[11px] font-medium text-tone-danger inline-flex items-center"
                        >
                          − {item}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Footer reactions when backed by a real wall post */}
                  {entry.postId && (
                    <div className="pt-1 flex items-center justify-between gap-2 text-[11.5px] text-(color:--text-muted)">
                      <button
                        type="button"
                        onClick={() => togglePostLike(entry.postId!)}
                        className={`h-7 px-2 -ml-2 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          entry.likedByMe
                            ? "dark:bg-[#f2a7b8]/14 dark:text-[#f2a7b8] light:bg-[#c95c78]/12 light:text-[#a83e59]"
                            : "hover:text-(color:--text-primary) hover:bg-ink/[0.06]"
                        }`}
                      >
                        <Heart
                          className={`w-3.5 h-3.5 ${entry.likedByMe ? "fill-current" : ""}`}
                        />
                        {entry.likes > 0 && (
                          <span className="tabular-nums">{entry.likes}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openPostDetail(entry.postId!)}
                        className="h-7 px-2 rounded-lg hover:bg-ink/[0.06] hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>{lang === "ru" ? "открыть пост" : "open post"}</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </article>
              ))
            )}
          </div>
        )}
      </ScrollArea>

      {/* Split button dropdown menu */}
      {actionMenuOpen &&
        createPortal(
          <FixedMenu
            ref={actionMenuRef}
            anchorRef={actionMenuBtnRef}
            align="right"
            aria-label={lang === "ru" ? "действия со сборкой" : "pack actions"}
          >
            {isOwn ? (
              <>
                {visibilityOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = pack.visibility === opt.value;
                  return (
                    <button
                      key={opt.value}
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        updatePackVisibility(
                          pack.id,
                          opt.value,
                          opt.value === "selected"
                            ? (pack.allowedFriendIds?.length
                                ? pack.allowedFriendIds
                                : friends.slice(0, 1).map((f) => f.id))
                            : undefined
                        );
                        setActionMenuOpen(false);
                      }}
                      className={MENU_ITEM}
                    >
                      <Icon className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span className="flex-1">{opt.label}</span>
                      {active && <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />}
                    </button>
                  );
                })}
                <div className="my-1 border-t border-(--border-subtle)" />
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setActionMenuOpen(false);
                    unpublishPack(pack.id);
                    closePackDetail();
                  }}
                  className={MENU_ITEM_DANGER}
                >
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("playersPackHideFromProfile")}</span>
                </button>
              </>
            ) : (
              <>
                {!isInstalled && (
                  <>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => void handleInstall(true)}
                      className={MENU_ITEM}
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span>{t("playersPackInstallSync")}</span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => void handleInstall(false)}
                      className={MENU_ITEM}
                    >
                      <Download className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span>{t("playersPackInstallCopy")}</span>
                    </button>
                    <div className="my-1 border-t border-(--border-subtle)" />
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => setApplyPreset((v) => !v)}
                      className={MENU_ITEM}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span className="flex-1">{t("playersPackApplyGameOpts")}</span>
                      {globalMcCount > 0 && (
                        <span className="font-mono text-[10.5px] text-(color:--text-muted)">
                          {globalMcCount}
                        </span>
                      )}
                      {applyPreset && (
                        <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                      )}
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setActionMenuOpen(false);
                        openGameSettings();
                      }}
                      className={MENU_ITEM}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span>{t("mcSettingsConfigure")}</span>
                    </button>
                  </>
                )}
                  {isInstalled && (
                  <>
                    {realLocalInstance && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setActionMenuOpen(false);
                          selectInstance(realLocalInstance.id);
                        }}
                        className={MENU_ITEM}
                      >
                        <ArrowUpRight className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                        <span>{t("playersPackOpenLocal")}</span>
                      </button>
                    )}
                    {realLocalInstance && (
                      <button
                        role="menuitem"
                        type="button"
                        disabled={isSyncing || isInstalling}
                        onClick={() => void handleSync()}
                        className={MENU_ITEM}
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                        <span>
                          {lang === "ru"
                            ? "проверить и докачать моды"
                            : "check & download mods"}
                        </span>
                      </button>
                    )}
                    {isSynced && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setActionMenuOpen(false);
                          detachSyncedPack(pack.id);
                          pushToast(t("playersPackDetachedToast"));
                        }}
                        className={MENU_ITEM}
                      >
                        <Link2Off className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                        <span>{t("playersPackDetach")}</span>
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </FixedMenu>,
          document.body
        )}

      {shareOpen && (
        <ShareToFriendModal
          packId={pack.id}
          title={`${pack.name} · ${pack.mcVersion} ${loaderLabel}`}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
}
