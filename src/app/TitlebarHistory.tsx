import { useLayoutEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSocialStore } from "@/features/players/socialStore";
import { ChevronLeft, ChevronRight } from "@/shared/ui/icons";
import { setPendingNavMotion } from "@/shared/viewTransition";
import type { Instance } from "@/shared/types";
import { useLauncherStore, useT, type RightPanelMode } from "./store";

function useRoute(mode: RightPanelMode, instanceId: string | null) {
  const panel = useLauncherStore(useShallow((s) => ({
    panelMode: mode,
    selectedInstanceId: instanceId,
    selectedImportId: mode === "modpack_import" ? s.selectedImportId : null,
    instanceOverviewTab: s.instanceOverviewTab,
    catalogKind: s.catalogKind,
    catalogSource: s.catalogSource,
    previousModeBeforeConsole: s.previousModeBeforeConsole,
    previousModeBeforeProfile: s.previousModeBeforeProfile,
    previousImportIdBeforeProfile: s.previousImportIdBeforeProfile,
    previousModeBeforeGameSettings: s.previousModeBeforeGameSettings,
    feedPostId: mode === "feed" ? s.feedPostId : null,
  })));
  const social = useSocialStore(useShallow((s) => mode === "players" ? {
    subView: s.subView,
    selectedPlayerId: s.selectedPlayerId,
    selectedPackId: s.selectedPackId,
    previousSubViewBeforePack: s.previousSubViewBeforePack,
    selectedPostId: s.selectedPostId,
    previousSubViewBeforePost: s.previousSubViewBeforePost,
  } : null));
  const createStep = useLauncherStore((s) =>
    mode === "create_instance" ? s.createInstanceDraft.step : null
  );
  const destination: Partial<Record<RightPanelMode, unknown[]>> = {
    overview: [instanceId, panel.instanceOverviewTab],
    instance_settings: [instanceId],
    add_mods: [instanceId, panel.catalogKind, panel.catalogSource],
    console: [instanceId],
    modpack_import: [panel.selectedImportId],
    create_instance: [createStep],
    feed: [panel.feedPostId],
    players: [social?.subView, social?.selectedPlayerId, social?.selectedPackId, social?.selectedPostId],
  };
  const key = JSON.stringify([mode, destination[mode]]);
  return { panel, social, createStep, key };
}

type Route = ReturnType<typeof useRoute>;
type History = { entries: Route[]; index: number };

export function TitlebarHistory({ mode, instanceId, instances }: {
  mode: RightPanelMode;
  instanceId: string | null;
  instances: Instance[];
}) {
  const { t } = useT();
  const { panel, social, createStep, key } = useRoute(mode, instanceId);
  const imports = useLauncherStore((s) => s.modpackImports);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const [history, setHistory] = useState<History>({ entries: [], index: -1 });

  // Record committed screens only. Replaying a route moves the cursor first.
  useLayoutEffect(() => {
    setHistory((prev) => {
      if (prev.entries[prev.index]?.key === key) return prev;
      const entries = prev.entries.slice(0, prev.index + 1).slice(-49);
      entries.push({ panel, social, createStep, key });
      return { entries, index: entries.length - 1 };
    });
  }, [panel, social, createStep, key]);

  function findNext(step: number) {
    for (let i = history.index + step; history.entries[i]; i += step) {
      const route = history.entries[i];
      const { selectedInstanceId, selectedImportId, panelMode } = route.panel;
      if (route.key === key) continue;
      if (panelMode === "modpack_import" && (!selectedImportId || !imports[selectedImportId])) continue;
      if (["overview", "console", "add_mods", "instance_settings"].includes(panelMode) &&
          !instances.some((item) => item.id === selectedInstanceId)) continue;
      const peer = route.social;
      if (peer && peer.selectedPlayerId !== "me" &&
          !players.some((p) => p.id === peer.selectedPlayerId && (peer.subView !== "chat" || p.relation === "friend"))) continue;
      if (peer?.selectedPackId && !packs.some((pack) => pack.id === peer.selectedPackId)) continue;
      return i;
    }
    return -1;
  }

  function go(index: number) {
    const route = history.entries[index];
    if (!route) return;
    setPendingNavMotion(index < history.index ? "backward" : "forward");
    setHistory({ ...history, index });
    const id = route.panel.selectedInstanceId;
    useLauncherStore.setState((state) => ({
      ...route.panel,
      selectedInstanceId: instances.some((i) => i.id === id) ? id : instanceId,
      catalogTarget: null,
      searchTarget: null,
      ...(route.createStep
        ? {
            createInstanceDraft: {
              ...state.createInstanceDraft,
              step: route.createStep,
            },
          }
        : {}),
    }));
    if (route.social) {
      useSocialStore.setState(route.social);
      if (route.social.subView === "chat") {
        useSocialStore.getState().markConversationRead(route.social.selectedPlayerId);
      }
    }
  }

  const back = findNext(-1);
  const next = findNext(1);
  return (
    <div className="titlebar-history">
      <button type="button" className="titlebar-button" title={t("back")} aria-label={t("back")}
        disabled={back < 0} onClick={() => go(back)}><ChevronLeft /></button>
      <button type="button" className="titlebar-button" title={t("historyForward")} aria-label={t("historyForward")}
        disabled={next < 0} onClick={() => go(next)}><ChevronRight /></button>
    </div>
  );
}
