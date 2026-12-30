import { useRef } from "react";
import { AccountSwitcher } from "@/app/AccountSwitcher";
import {
  SolarFeedIcon,
  SolarInstancesIcon,
  SolarPlayersIcon,
  SolarScreenshotsIcon,
  SolarSettingsIcon,
  SolarSkinsIcon,
} from "@/shared/ui/SolarMenuIcons";
import type { Account } from "@/shared/types";
import {
  useLauncherStore,
  useT,
  type RightPanelMode,
} from "@/app/store";
import {
  selectSocialNotificationCount,
  useSocialStore,
} from "@/features/players/socialStore";
import { useInstanceDragStore } from "@/app/instanceDrag";

interface NavRailProps {
  effectiveMode: RightPanelMode;
  accounts: Account[];
  activeAccount: Account | null;
  hasInstances: boolean;
  hasActiveImports: boolean;
  settingsShortcut: string;
  accountMenuOpen: boolean;
  setAccountMenuOpen: (open: boolean) => void;
}

export function isInstancesSectionMode(mode: RightPanelMode): boolean {
  return (
    mode === "overview" ||
    mode === "add_mods" ||
    mode === "instance_settings" ||
    mode === "create_instance" ||
    mode === "modpack_import" ||
    mode === "console"
  );
}

export function NavRail({
  effectiveMode,
  accounts,
  activeAccount,
  hasInstances,
  hasActiveImports,
  settingsShortcut,
  accountMenuOpen,
  setAccountMenuOpen,
}: NavRailProps) {
  const { t } = useT();
  const sessions = useLauncherStore((s) => s.sessions);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const bumpFeedScrollTop = useLauncherStore((s) => s.bumpFeedScrollTop);
  const toggleProfileSettings = useLauncherStore(
    (s) => s.toggleProfileSettings
  );
  const socialNotifCount = useSocialStore(selectSocialNotificationCount);
  const feedHasUnread = useSocialStore((s) => s.feedHasUnread);
  const draggingInstance = useInstanceDragStore((s) => s.draggingInstance);
  const dragHoverTarget = useInstanceDragStore((s) => s.hoverTarget);
  const railRef = useRef<HTMLElement>(null);

  const isDraggingInstance = draggingInstance !== null;
  const isHoveringPlayersDrop = dragHoverTarget.kind === "nav_players";
  const isHoveringInstancesDrop = dragHoverTarget.kind === "nav_instances";

  const inInstances = isInstancesSectionMode(effectiveMode);
  const inSkins = effectiveMode === "skins";
  const inScreenshots = effectiveMode === "screenshots";
  const inPlayers = effectiveMode === "players";
  const inFeed = effectiveMode === "feed";
  const inSettings = effectiveMode === "profile_settings" || effectiveMode === "game_settings";
  const hasRunningSession = Object.keys(sessions).length > 0;

  const handleOpenInstances = () => {
    setAccountMenuOpen(false);
    if (hasInstances) {
      setPanelMode("overview");
    } else if (hasActiveImports) {
      setPanelMode("modpack_import");
    } else {
      setPanelMode("create_instance");
    }
  };

  const navBtnClass = (active: boolean) =>
    `relative w-9 h-9 shrink-0 rounded-[9px] flex items-center justify-center transition-colors duration-150 cursor-pointer ${
      active
        ? "bg-ink/10 text-(color:--text-primary)"
        : "text-(color:--text-secondary) hover:bg-ink/[0.05] hover:text-(color:--text-primary)"
    }`;

  return (
    <nav
      ref={railRef}
      aria-label="Primary navigation"
      className="w-[50px] shrink-0 h-full py-[7px] flex flex-col items-center justify-between gap-2"
    >
      {/* Top primary sections */}
      <div className="-my-1 flex min-h-0 w-full flex-col items-center gap-1.5 overflow-y-auto py-1 rift-scroll-viewport">
        <button
          type="button"
          data-drop-target="nav-instances"
          onClick={handleOpenInstances}
          title={t("navInstances")}
          aria-label={t("navInstances")}
          aria-current={inInstances ? "page" : undefined}
          className={`${navBtnClass(inInstances)} transition-[color,background-color,transform,box-shadow] ${
            isHoveringInstancesDrop && !inInstances
              ? "!bg-accent/20 !text-accent-text ring-2 ring-accent/70 scale-[1.06]"
              : ""
          }`}
        >
          <SolarInstancesIcon active={inInstances} size={18} />
          {hasRunningSession && !inInstances && (
            <span className="w-2 h-2 rounded-full bg-tone-success ring-2 ring-(color:--bg-panel) absolute -top-0.5 -right-0.5" />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setAccountMenuOpen(false);
            setPanelMode("skins");
          }}
          title={t("navSkins")}
          aria-label={t("navSkins")}
          aria-current={inSkins ? "page" : undefined}
          className={navBtnClass(inSkins)}
        >
          <SolarSkinsIcon active={inSkins} size={18} />
        </button>

        <button
          type="button"
          onClick={() => {
            setAccountMenuOpen(false);
            setPanelMode("screenshots");
          }}
          title={t("navScreenshots")}
          aria-label={t("navScreenshots")}
          aria-current={inScreenshots ? "page" : undefined}
          className={navBtnClass(inScreenshots)}
        >
          <SolarScreenshotsIcon active={inScreenshots} size={18} />
        </button>

        <button
          type="button"
          data-drop-target="nav-players"
          onClick={() => {
            setAccountMenuOpen(false);
            setPanelMode("players");
          }}
          title={t("navPlayers")}
          aria-label={t("navPlayers")}
          aria-current={inPlayers ? "page" : undefined}
          className={`${navBtnClass(inPlayers)} transition-[color,background-color,transform,box-shadow] ${
            isHoveringPlayersDrop
              ? "!bg-accent/20 !text-accent-text ring-2 ring-accent/75 scale-[1.06]"
              : isDraggingInstance && !inPlayers
                ? "ring-1 ring-accent/45 !bg-accent/[0.08] !text-accent-text"
                : ""
          }`}
        >
          <SolarPlayersIcon active={inPlayers} size={18} />
          {socialNotifCount > 0 && !inPlayers && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-tone-info text-on-info ring-2 ring-(color:--bg-panel) text-[9.5px] font-bold tabular-nums flex items-center justify-center absolute -top-1 -right-1 leading-none">
                {socialNotifCount > 9 ? "9+" : socialNotifCount}
              </span>
            )}
        </button>

        <button
          type="button"
          onClick={() => {
            setAccountMenuOpen(false);
            if (inFeed) {
              bumpFeedScrollTop();
            } else {
              setPanelMode("feed");
            }
          }}
          title={t("navFeed")}
          aria-label={t("navFeed")}
          aria-current={inFeed ? "page" : undefined}
          className={navBtnClass(inFeed)}
        >
          <SolarFeedIcon active={inFeed} size={18} />
          {feedHasUnread && !inFeed && (
            <span className="w-2 h-2 rounded-full bg-accent ring-2 ring-(color:--bg-panel) absolute -top-0.5 -right-0.5" />
          )}
        </button>
      </div>

      {/* Bottom settings & account switcher */}
      <div className="flex shrink-0 flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setAccountMenuOpen(false);
            toggleProfileSettings();
          }}
          inert={accountMenuOpen}
          title={`${t("settings")} (${settingsShortcut})`}
          aria-label={t("settings")}
          aria-current={inSettings ? "page" : undefined}
          className={navBtnClass(inSettings)}
        >
          <SolarSettingsIcon active={inSettings} size={17} />
        </button>

        <AccountSwitcher
          accounts={accounts}
          activeAccount={activeAccount}
          open={accountMenuOpen}
          addingAccount={effectiveMode === "add_account"}
          railRef={railRef}
          onOpenChange={setAccountMenuOpen}
          onAddAccount={() => setPanelMode("add_account")}
        />
      </div>
    </nav>
  );
}
