import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import { useSocialStore } from "@/features/players/socialStore";
import { riftApi } from "@/shared/api/rift";
import { MC_KEYBINDS_CATALOG, MC_OPTIONS_CATALOG } from "@/shared/mcOptionsCatalog";
import type { Account, InstalledMod, Instance } from "@/shared/types";
import { Box, Camera, FolderOpen, MessageCircle, Play, Plus, Settings, Shirt, SlidersHorizontal, User, Users } from "@/shared/ui/icons";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { formatElapsed } from "@/shared/time";
import { launchInstanceSession } from "./launch";
import { createSearchSeam, type SearchSeam } from "./searchSeam";
import { useLauncherStore, useT } from "./store";

const settings = [
  "defaultMemory", "concurrentDownloads", "hideOnLaunch", "languageLabel",
  "themeLabel", "uiScaleLabel", "accentColorLabel", "javaManagerTitle",
  "javaPathGlobal", "storageTitle", "cfApiKeySettingsTitle",
] as const;
const gameSettings = [...MC_OPTIONS_CATALOG, ...MC_KEYBINDS_CATALOG];
const loaders = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt", vanilla: "Vanilla" };

// Reading mod metadata opens JARs. Reuse the instance query cache and limit concurrent scans.
function useModIndex(instances: Instance[], enabled: boolean) {
  const client = useQueryClient();
  const [index, setIndex] = useState(new Map<string, InstalledMod[]>());
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setIndex(new Map());
    setFailed(false);
    setPending(enabled);
    if (!enabled) return;
    let cancelled = false;
    const queue = instances.filter((item) => item.loader !== "vanilla");
    async function worker() {
      while (!cancelled && queue.length) {
        const { id } = queue.shift()!;
        try {
          const mods = await client.fetchQuery({
            queryKey: ["instance-mods", id],
            queryFn: () => riftApi.listInstanceMods(id),
            staleTime: 30_000,
          });
          if (!cancelled) setIndex((prev) => new Map(prev).set(id, mods));
        } catch {
          if (!cancelled) setFailed(true);
        }
      }
    }
    const timer = window.setTimeout(() => {
      void Promise.all([worker(), worker()]).then(() => {
        if (!cancelled) setPending(false);
      });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, instances, client]);
  return { index, failed, pending };
}

interface Result {
  id: string;
  group: string;
  title: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
  play?: () => void;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return formatElapsed(since, now);
}

export function TitlebarSearch({ instances, selected, account, mac, open, hidden, onOpen, onClose }: {
  instances: Instance[];
  selected: Instance | null;
  account: Account;
  mac: boolean;
  open: boolean;
  hidden: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t, lang } = useT();
  const [value, setValue] = useState("");
  const [activeId, setActiveId] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const icon = useRef<HTMLSpanElement>(null);
  const hint = useRef<HTMLElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seam = useRef<SearchSeam | null>(null);
  const client = useQueryClient();
  const store = useLauncherStore.getState();
  const theme = useLauncherStore((s) => s.resolvedTheme);
  const accent = useLauncherStore((s) => s.accentColor);
  const loading = useLauncherStore((s) => {
    const task = Object.values(s.sessions).find((item) => item.status === "preparing")
      ?? Object.values(s.modpackImports)[0]?.progress;
    return task ? Math.min(100, Math.max(0, Math.round(task.progress))) : null;
  });
  const playingSince = useLauncherStore((s) =>
    Object.values(s.sessions).find((item) => item.status === "running")?.startedAt);
  const playing = playingSince !== undefined;
  const players = useSocialStore((s) => s.players);
  const query = value.trim().toLowerCase();
  const { index, failed, pending } = useModIndex(instances, open && !!query);
  const matches = (...words: string[]) => words.some((word) => word.toLowerCase().includes(query));

  useLayoutEffect(() => {
    const next = createSearchSeam({
      root: root.current!, canvas: canvas.current!, icon: icon.current!,
      hint: hint.current!, text: text.current!, input: input.current!,
    });
    seam.current = next;
    return () => next.destroy();
  }, []);

  useLayoutEffect(() => {
    seam.current?.setMode({ loading: loading === null ? null : loading / 100, playing, hidden });
  }, [loading, playing, hidden]);

  // Runs after App has applied the new theme and accent to the document.
  useEffect(() => { seam.current?.recolor(theme === "light"); }, [theme, accent]);

  useLayoutEffect(() => {
    seam.current?.setOpen(open);
    if (open) input.current?.focus({ preventScroll: true });
    else {
      input.current?.blur();
      setValue("");
      setActiveId("");
    }
  }, [open]);

  const results: Result[] = [];
  if (open) {
    const visible = query ? instances : [...instances].sort((a, b) =>
      (b.lastPlayedAt ?? "").localeCompare(a.lastPlayedAt ?? "") ||
      b.createdAt.localeCompare(a.createdAt)
    ).slice(0, 3);
    for (const item of visible) {
      if (!matches(item.name, item.mcVersion, item.loader)) continue;
      results.push({
        id: "instance/" + item.id,
        group: t(query ? "instancesHeading" : "recentInstances"),
        title: item.name, hint: loaders[item.loader] + " · " + item.mcVersion,
        icon: <InstanceAvatar instance={item} />,
        run: () => store.selectInstance(item.id),
        play: store.sessions[item.id] ? undefined : () => launchInstanceSession(item, account,
          client.getQueryData<InstalledMod[]>(["instance-mods", item.id])),
      });
    }

    const action = (id: string, title: string, icon: ReactNode, run: () => void, hint?: string) => {
      if (matches(title)) results.push({ id, group: t("quickActions"), title, icon, run, hint });
    };
    action("new", t("newInstance"), <Plus />, () => store.setPanelMode("create_instance"));
    if (selected) {
      action("folder", t("openInstanceFolder"), <FolderOpen />, () => {
        void riftApi.openFolder(selected.path).catch((err) => store.pushToast(err, "error"));
      }, selected.name);
    }
    action("game", t("mcSettingsTitle"), <SlidersHorizontal />, store.openGameSettings);
    if (query) {
      action("settings", t("settings"), <Settings />, () => store.setPanelMode("profile_settings"));
      action("skins", t("navSkins"), <Shirt />, () => store.setPanelMode("skins"));
      action("screenshots", t("navScreenshots"), <Camera />, () => store.setPanelMode("screenshots"));
      action("players", t("navPlayers"), <Users />, () => store.setPanelMode("players"));
      for (const player of players) {
        if (!matches(player.username)) continue;
        const show = (chat: boolean) => {
          store.setPanelMode("players");
          const social = useSocialStore.getState();
          if (chat) social.openPlayerChat(player.id);
          else social.openPlayerProfile(player.id);
        };
        results.push({ id: "profile/" + player.id, group: t("navPlayers"), icon: <User />,
          title: player.username, hint: t("playersTabProfile"), run: () => show(false) });
        if (player.relation === "friend") {
          results.push({ id: "chat/" + player.id, group: t("navPlayers"), icon: <MessageCircle />,
            title: player.username, hint: t("playersTabChat"), run: () => show(true) });
        }
      }
      for (const key of settings) {
        if (!matches(t(key), key)) continue;
        results.push({ id: key, group: t("settings"), title: t(key), icon: <Settings />,
          run: () => {
            store.setPanelMode("profile_settings");
            useLauncherStore.setState({ searchTarget: { view: "settings", value: key } });
          },
        });
      }
      for (const def of gameSettings) {
        if (!matches(def.label.ru, def.label.en, def.key)) continue;
        results.push({ id: "mc/" + def.key, group: t("mcSettingsTitle"),
          title: def.label[lang], icon: <SlidersHorizontal />,
          run: () => {
            store.openGameSettings();
            useLauncherStore.setState({ searchTarget: { view: "minecraft", value: def.label[lang] } });
          },
        });
      }
      let modCount = 0;
      modResults: for (const item of instances) {
        for (const mod of index.get(item.id) ?? []) {
          if (!matches(mod.displayName, mod.fileName, mod.modId ?? "")) continue;
          if (++modCount > 40) break modResults;
          results.push({
            id: "mod/" + item.id + "/" + mod.fileName, group: t("mods"),
            title: mod.displayName, hint: item.name, icon: <Box />,
            run: () => {
              store.selectInstance(item.id);
              useLauncherStore.setState({ instanceOverviewTab: "mods", searchTarget: { view: "mods", value: mod.displayName } });
            },
          });
        }
      }
      if (selected && selected.loader !== "vanilla") {
        results.push({
          id: "catalog", group: t("mods"), title: t("searchCatalogFor") + " «" + value.trim() + "»",
          hint: selected.name, icon: <MagnifierIcon />,
          run: () => {
            store.openContentCatalog("mod");
            useLauncherStore.setState({ searchTarget: { view: "catalog", value: value.trim() } });
          },
        });
      }
    }
  }
  const active = Math.max(0, results.findIndex((r) => r.id === activeId));
  const current = results[active];
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list.current || !row) return;
    if (active === 0) list.current.scrollTop = 0;
    else row.scrollIntoView({ block: "nearest" });
  }, [active, current?.id]);

  function execute(run: () => void) {
    onClose();
    run();
  }
  return (
    <div ref={root} className="titlebar-search" data-titlebar-tool="search" data-open={open} data-hidden={hidden}>
      <canvas ref={canvas} className="titlebar-seam" aria-hidden />
      {!open && (
        <button type="button" className="titlebar-trigger" title={t("searchRift")} aria-label={t("searchRift")}
          onPointerMove={(e) => seam.current?.hover(e)} onPointerLeave={() => seam.current?.hover(null)}
          onClick={(e) => {
            if (e.detail > 0) seam.current?.aimAt(e);
            onOpen();
          }} />
      )}
      <label className="titlebar-field" inert={!open}>
        <span ref={icon} className="titlebar-field-icon"><MagnifierIcon size={16} /></span>
        <span ref={text} className="titlebar-field-text">
          <input ref={input} value={value} role="combobox" aria-expanded={open} aria-label={t("searchRift")}
            aria-autocomplete="list" aria-controls={open ? "rift-results" : undefined}
            aria-activedescendant={current ? "rift-result-" + active : undefined}
            placeholder={t(mac ? "searchRift" : "search")} autoComplete="off" spellCheck={false}
            onChange={(e) => { setValue(e.target.value); setActiveId(""); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !current) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActiveId(results[(active + step + results.length) % results.length].id);
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute((e.ctrlKey || e.metaKey) && current.play ? current.play : current.run);
              }
            }}
          />
        </span>
        <kbd ref={hint}>
          {open ? "Esc" : loading !== null ? loading + "%"
            : playing ? <Elapsed since={playingSince} /> : mac ? "⌘ K" : "Ctrl K"}
        </kbd>
      </label>
      {open && (
        <div className="titlebar-popover popover-enter absolute left-0 w-full p-1.5">
          <div ref={list} id="rift-results" role="listbox" aria-label={t("searchRift")}
            className="max-h-[min(48vh,380px)] overflow-y-auto rift-scroll-viewport">
            {results.map((item, i) => (
              <div key={item.id}>
                {results[i - 1]?.group !== item.group && <h3 className="titlebar-group">{item.group}</h3>}
                <div id={"rift-result-" + i} role="option" aria-selected={i === active}
                  className="titlebar-result" onMouseDown={(e) => e.preventDefault()}
                  onClick={() => execute(item.run)}>
                  <span className="titlebar-glyph">{item.icon}</span>
                  <span className="truncate">{item.title}</span>
                  <span className="ml-auto truncate max-w-[42%] text-[11px] text-(color:--text-muted)">{item.hint}</span>
                  {item.play && <button type="button" className="titlebar-button" tabIndex={-1}
                    title={t("play") + (mac ? " (⌘↵)" : " (Ctrl+↵)")} aria-label={t("play") + " " + item.title}
                    onClick={(e) => { e.stopPropagation(); if (item.play) execute(item.play); }}>
                    <Play size={14} />
                  </button>}
                </div>
              </div>
            ))}
            {(pending || failed || !results.length) && <p className="py-3 text-center text-(color:--text-muted)">
              {t(pending ? "searchModsPending" : failed ? "searchModsFailed" : "nothingFound")}
            </p>}
          </div>
          <div className="flex items-center gap-1.5 border-t border-(--border-subtle) px-2 pt-2 pb-1 mt-1 text-[11px] text-(color:--text-muted)">
            <kbd>↑</kbd><kbd>↓</kbd>{t("searchSelect")}
            {current?.play && <><kbd className="ml-auto">{mac ? "⌘ ↵" : "Ctrl ↵"}</kbd>{t("play")}</>}
            <kbd className="ml-auto">↵</kbd>{t("open")}
          </div>
        </div>
      )}
    </div>
  );
}
