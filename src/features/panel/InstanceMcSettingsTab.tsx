import { useCallback, useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Download,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type {
  GlobalMcOptionsPreset,
  Instance,
  InstanceMcOptionsState,
  McOptionsMode,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { MinecraftSettingsEditor } from "@/features/panel/MinecraftSettingsEditor";
import { serializeInstanceMcOptionsWrite } from "@/features/panel/instanceMcOptionsWriteQueue";
import { SEGMENT_TRACK, SURFACE_CARD, segmentTabClass } from "@/shared/ui/ui";

interface InstanceMcSettingsTabProps {
  instance: Instance;
}

export function InstanceMcSettingsTab({ instance }: InstanceMcSettingsTabProps) {
  const { t } = useT();
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const { data: globalPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });

  const { data: instanceState, refetch: refetchInstanceOptions } = useQuery({
    queryKey: ["instance-mc-options", instance.id],
    queryFn: () => riftApi.getInstanceMcOptions(instance.id),
  });

  const globalOptions = globalPreset?.options ?? {};
  const globalCount = Object.keys(globalOptions).length;

  const currentMode: McOptionsMode =
    instanceState?.mode ?? instance.mcOptionsMode ?? "off";
  const currentOptions = instanceState?.options ?? {};
  const fileExists = instanceState?.fileExists ?? false;

  // Serialize queued writes so rapid slider drags don't race
  const pendingUpdatesRef = useRef<Record<string, string>>({});
  const pendingRemovalsRef = useRef<Set<string>>(new Set());
  const pendingSwitchModeRef = useRef<McOptionsMode | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const flushUpdates = useCallback(async () => {
    const updates = pendingUpdatesRef.current;
    const removals = Array.from(pendingRemovalsRef.current);
    const switchMode = pendingSwitchModeRef.current;

    pendingUpdatesRef.current = {};
    pendingRemovalsRef.current = new Set();
    pendingSwitchModeRef.current = null;

    if (
      Object.keys(updates).length === 0 &&
      removals.length === 0 &&
      !switchMode
    ) {
      return;
    }

    try {
      await serializeInstanceMcOptionsWrite(instance.id, async () => {
        const updated = await riftApi.updateInstanceMcOptions({
          instanceId: instance.id,
          updates,
          removals,
          switchMode,
        });
        queryClient.setQueryData<InstanceMcOptionsState>(
          ["instance-mc-options", instance.id],
          updated
        );
        if (switchMode) {
          void queryClient.invalidateQueries({ queryKey: ["instances"] });
        }
      });
    } catch (err) {
      pushToast(err, "error");
      void queryClient.invalidateQueries({
        queryKey: ["instance-mc-options", instance.id],
      });
    }
  }, [instance.id, queryClient, pushToast]);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
    }
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      void flushUpdates();
    }, 220);
  }, [flushUpdates]);

  useEffect(() => {
    const onFocus = () => {
      if (
        flushTimerRef.current === null &&
        Object.keys(pendingUpdatesRef.current).length === 0 &&
        pendingRemovalsRef.current.size === 0
      ) {
        void refetchInstanceOptions();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetchInstanceOptions]);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      void flushUpdates();
    };
  }, [flushUpdates]);

  const modeMutation = useMutation({
    mutationFn: (mode: McOptionsMode) =>
      serializeInstanceMcOptionsWrite(instance.id, () =>
        riftApi.setInstanceMcOptionsMode(instance.id, mode, true)
      ),
    onSuccess: (updated, mode) => {
      queryClient.setQueryData<InstanceMcOptionsState>(
        ["instance-mc-options", instance.id],
        updated
      );
      void queryClient.invalidateQueries({ queryKey: ["instances"] });
      if (mode !== "off" && globalCount > 0) {
        pushToast(t("mcSettingsAppliedToInstanceToast"));
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const applyGlobalNowMutation = useMutation({
    mutationFn: () =>
      serializeInstanceMcOptionsWrite(instance.id, () =>
        riftApi.applyGlobalMcOptionsToInstance(instance.id)
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<InstanceMcOptionsState>(
        ["instance-mc-options", instance.id],
        updated
      );
      void queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast(t("mcSettingsAppliedToInstanceToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const saveToGlobalMutation = useMutation({
    mutationFn: () =>
      serializeInstanceMcOptionsWrite(instance.id, () =>
        riftApi.importMcOptionsFromInstance(instance.id, true)
      ),
    onSuccess: (updatedPreset) => {
      queryClient.setQueryData<GlobalMcOptionsPreset>(
        ["global-mc-options"],
        updatedPreset
      );
      pushToast(t("mcSettingsSavedToGlobalToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleSetOption = useCallback(
    (key: string, value: string) => {
      const isManagedByGlobal =
        currentMode === "sync" &&
        Object.prototype.hasOwnProperty.call(globalOptions, key);

      const nextSwitchMode = isManagedByGlobal ? "once" : null;

      // Optimistic local state update so sliders feel silky-smooth
      queryClient.setQueryData<InstanceMcOptionsState>(
        ["instance-mc-options", instance.id],
        (prev) => {
          const baseOptions =
            isManagedByGlobal
              ? { ...(prev?.options ?? {}), ...globalOptions }
              : { ...(prev?.options ?? {}) };
          baseOptions[key] = value;
          return {
            instanceId: instance.id,
            mode: nextSwitchMode ?? prev?.mode ?? currentMode,
            appliedOnce: isManagedByGlobal ? true : (prev?.appliedOnce ?? false),
            fileExists: true,
            options: baseOptions,
          };
        }
      );

      if (isManagedByGlobal) {
        // Persist all currently synced global keys alongside the user's custom edit
        pendingUpdatesRef.current = {
          ...globalOptions,
          ...pendingUpdatesRef.current,
          [key]: value,
        };
        pendingSwitchModeRef.current = "once";
        pushToast(t("mcSettingsSwitchedToOnceToast"));
      } else {
        pendingUpdatesRef.current[key] = value;
      }
      pendingRemovalsRef.current.delete(key);
      scheduleFlush();
    },
    [
      currentMode,
      globalOptions,
      instance.id,
      pushToast,
      queryClient,
      scheduleFlush,
      t,
    ]
  );

  const handleRemoveOption = useCallback(
    (key: string) => {
      const isManagedByGlobal =
        currentMode === "sync" &&
        Object.prototype.hasOwnProperty.call(globalOptions, key);

      queryClient.setQueryData<InstanceMcOptionsState>(
        ["instance-mc-options", instance.id],
        (prev) => {
          const nextOpts = { ...(prev?.options ?? {}) };
          delete nextOpts[key];
          return {
            instanceId: instance.id,
            mode: isManagedByGlobal ? "once" : (prev?.mode ?? currentMode),
            appliedOnce: prev?.appliedOnce ?? false,
            fileExists: prev?.fileExists ?? true,
            options: nextOpts,
          };
        }
      );

      delete pendingUpdatesRef.current[key];
      pendingRemovalsRef.current.add(key);
      if (isManagedByGlobal) {
        pendingSwitchModeRef.current = "once";
        pushToast(t("mcSettingsSwitchedToOnceToast"));
      }
      scheduleFlush();
    },
    [
      currentMode,
      globalOptions,
      instance.id,
      pushToast,
      queryClient,
      scheduleFlush,
      t,
    ]
  );

  const modeChoices: Array<{
    id: McOptionsMode;
    label: string;
    desc: string;
    icon: typeof RefreshCw;
  }> = [
    {
      id: "sync",
      label: t("mcSettingsModeSync"),
      desc: t("mcSettingsModeSyncDesc"),
      icon: RefreshCw,
    },
    {
      id: "once",
      label: t("mcSettingsModeOnce"),
      desc: t("mcSettingsModeOnceDesc"),
      icon: Sparkles,
    },
    {
      id: "off",
      label: t("mcSettingsModeOff"),
      desc: t("mcSettingsModeOffDesc"),
      icon: SlidersHorizontal,
    },
  ];

  const activeModeMeta =
    modeChoices.find((m) => m.id === currentMode) ?? modeChoices[2];

  const instanceOptionsCount = Object.keys(currentOptions).length;

  const modeControlCard = (
    <div className={`${SURFACE_CARD} p-3 space-y-2.5 shrink-0`}>
      <div
        data-smooth-reflow="flex"
        className="flex flex-col items-center gap-2.5 @[1000px]:flex-row @[1000px]:items-center @[1000px]:justify-between"
      >
        {/* 3-way segmented mode selector */}
        <div className={`${SEGMENT_TRACK} flex-wrap justify-center max-w-full`}>
          {modeChoices.map((choice) => {
            const Icon = choice.icon;
            const active = currentMode === choice.id;
            return (
              <button
                key={choice.id}
                type="button"
                disabled={modeMutation.isPending}
                title={choice.label}
                onClick={() => {
                  if (choice.id !== currentMode) {
                    if (flushTimerRef.current !== null) {
                      window.clearTimeout(flushTimerRef.current);
                      flushTimerRef.current = null;
                    }
                    void flushUpdates();
                    modeMutation.mutate(choice.id);
                  }
                }}
                className={`${segmentTabClass(active)} disabled:opacity-50`}
              >
                <Icon
                  className={`w-3 h-3 shrink-0 ${
                    active ? "text-accent-text" : "opacity-60"
                  }`}
                />
                <span>{choice.label}</span>
              </button>
            );
          })}
        </div>

        {/* Quick preset actions */}
        <div className="flex flex-wrap items-center justify-center @[1000px]:justify-end gap-1.5">
          {globalCount > 0 && currentMode !== "sync" && (
            <button
              type="button"
              disabled={applyGlobalNowMutation.isPending}
              onClick={() => {
                if (flushTimerRef.current !== null) {
                  window.clearTimeout(flushTimerRef.current);
                  flushTimerRef.current = null;
                }
                void flushUpdates();
                applyGlobalNowMutation.mutate();
              }}
              className="h-7 px-2.5 rounded-lg bg-accent/15 hover:bg-accent/25 border border-accent/30 text-[11.5px] font-medium text-accent-text flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3 h-3" />
              <span>
                {currentMode === "once"
                  ? t("mcSettingsReapplyPreset")
                  : t("mcSettingsApplyNow")}
              </span>
            </button>
          )}

          {fileExists && instanceOptionsCount > 0 && (
            <button
              type="button"
              disabled={saveToGlobalMutation.isPending}
              onClick={() => {
                if (flushTimerRef.current !== null) {
                  window.clearTimeout(flushTimerRef.current);
                  flushTimerRef.current = null;
                }
                void flushUpdates();
                saveToGlobalMutation.mutate();
              }}
              className="h-7 px-2.5 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.095] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3 h-3" />
              <span>{t("mcSettingsSaveToGlobal")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={openGameSettings}
            className="h-7 pl-2.5 pr-2 rounded-lg bg-ink/[0.045] hover:bg-ink/[0.095] border border-(--border-subtle) text-[11.5px] leading-none text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          >
            <span>{t("mcSettingsEditGlobal")}</span>
            {globalCount > 0 && (
              <span className="font-mono text-[10.5px] text-accent-text/90">
                ({globalCount})
              </span>
            )}
            <ArrowUpRight className="w-3 h-3 opacity-65 shrink-0" />
          </button>
        </div>
      </div>

      <div
        data-smooth-reflow="flex"
        className="flex flex-col items-center text-center @[1000px]:flex-row @[1000px]:items-center @[1000px]:justify-between @[1000px]:text-left gap-2 text-[11px] text-(color:--text-muted) leading-snug"
      >
        <span>{activeModeMeta.desc}</span>
        {currentMode === "sync" && globalCount > 0 && (
          <span className="hidden @[600px]:inline-flex items-center gap-1.5 text-accent-text/85 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-tone-success" />
            <span>
              {globalCount} {t("mcSettingsSidebarCount")}
            </span>
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Per-instance Minecraft settings & keybinds editor */}
      <MinecraftSettingsEditor
        scope="instance"
        options={currentOptions}
        globalPresetOptions={globalOptions}
        instanceMode={currentMode}
        fileExists={fileExists}
        topSlot={modeControlCard}
        onSetOption={handleSetOption}
        onRemoveOption={handleRemoveOption}
      />
    </div>
  );
}
