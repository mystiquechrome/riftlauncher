import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  ChevronUp,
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
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { MENU_ITEM } from "@/shared/ui/ui";

interface InstanceMcSettingsTabProps {
  instance: Instance;
  displayName?: string;
  titleId?: string;
  onClose?: () => void;
}

export function InstanceMcSettingsTab({
  instance,
  displayName,
  titleId,
  onClose,
}: InstanceMcSettingsTabProps) {
  const { t } = useT();
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const presetBtnRef = useRef<HTMLButtonElement>(null);
  const presetMenuRef = useRef<HTMLDivElement>(null);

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

  // Close preset popover on outside pointerdown or Escape (window capture beats modal Escape)
  useEffect(() => {
    if (!presetMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        presetBtnRef.current?.contains(target) ||
        presetMenuRef.current?.contains(target)
      ) {
        return;
      }
      setPresetMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setPresetMenuOpen(false);
        presetBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [presetMenuOpen]);

  const flushNow = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    void flushUpdates();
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
          const baseOptions = isManagedByGlobal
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
    shortLabel: string;
    desc: string;
    icon: typeof RefreshCw;
  }> = [
    {
      id: "sync",
      label: t("mcSettingsModeSync"),
      shortLabel: t("mcSettingsModeSyncShort"),
      desc: t("mcSettingsModeSyncDesc"),
      icon: RefreshCw,
    },
    {
      id: "once",
      label: t("mcSettingsModeOnce"),
      shortLabel: t("mcSettingsModeOnceShort"),
      desc: t("mcSettingsModeOnceDesc"),
      icon: Sparkles,
    },
    {
      id: "off",
      label: t("mcSettingsModeOff"),
      shortLabel: t("mcSettingsModeOffShort"),
      desc: t("mcSettingsModeOffDesc"),
      icon: SlidersHorizontal,
    },
  ];

  const activeModeMeta =
    modeChoices.find((m) => m.id === currentMode) ?? modeChoices[2];

  const instanceOptionsCount = Object.keys(currentOptions).length;

  const presetFooterTrigger = (
    <button
      ref={presetBtnRef}
      type="button"
      onClick={() => setPresetMenuOpen((v) => !v)}
      aria-expanded={presetMenuOpen}
      aria-haspopup="dialog"
      className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
        presetMenuOpen
          ? "bg-(--bg-selected) border-(--border-default)"
          : "bg-(--bg-control) hover:bg-(--bg-selected) border-(--border-subtle) hover:border-(--border-default)"
      }`}
    >
      <div className="min-w-0">
        <div className="text-[10.5px] leading-none text-(color:--text-muted)">
          {t("mcSettingsPresetLabel")}
        </div>
        <div className="mt-1 flex items-center gap-1.5 min-w-0 text-[12px] font-medium text-(color:--text-primary)">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              currentMode === "sync"
                ? "bg-tone-success"
                : currentMode === "once"
                  ? "bg-accent-text"
                  : "bg-ink/30"
            }`}
          />
          <span className="truncate">{activeModeMeta.shortLabel}</span>
          {currentMode === "sync" && globalCount > 0 && (
            <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted) shrink-0">
              {globalCount}
            </span>
          )}
        </div>
      </div>

      <ChevronUp
        className={`w-3.5 h-3.5 text-(color:--text-muted) shrink-0 transition-transform ${
          presetMenuOpen ? "rotate-180" : ""
        }`}
      />
    </button>
  );

  return (
    <div className="h-full flex flex-col min-h-0">
      <MinecraftSettingsEditor
        scope="instance"
        options={currentOptions}
        globalPresetOptions={globalOptions}
        instanceMode={currentMode}
        fileExists={fileExists}
        sidebarTitle={t("mcSettingsTabGame")}
        titleId={titleId}
        contextLabel={displayName ?? instance.name}
        sidebarFooter={presetFooterTrigger}
        onClose={onClose}
        onSetOption={handleSetOption}
        onRemoveOption={handleRemoveOption}
      />

      {presetMenuOpen &&
        createPortal(
          <FixedMenu
            ref={presetMenuRef}
            anchorRef={presetBtnRef}
            align="left"
            preferAbove
            role="dialog"
            className="z-[60] w-[280px] p-1.5 space-y-1.5"
          >
            <div className="space-y-0.5">
              {modeChoices.map((choice) => {
                const Icon = choice.icon;
                const active = currentMode === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    disabled={modeMutation.isPending}
                    onClick={() => {
                      setPresetMenuOpen(false);
                      if (choice.id !== currentMode) {
                        flushNow();
                        modeMutation.mutate(choice.id);
                      }
                    }}
                    className={`w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? "bg-(--bg-selected) text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                        active ? "text-accent-text" : "opacity-60"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-medium leading-tight">
                          {choice.label}
                        </span>
                        {active && (
                          <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-(color:--text-muted) leading-snug mt-0.5">
                        {choice.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-(--border-subtle) pt-1 space-y-0.5">
              {globalCount > 0 && currentMode !== "sync" && (
                <button
                  type="button"
                  disabled={applyGlobalNowMutation.isPending}
                  onClick={() => {
                    setPresetMenuOpen(false);
                    flushNow();
                    applyGlobalNowMutation.mutate();
                  }}
                  className={MENU_ITEM}
                >
                  <Download className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                  <span className="truncate">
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
                    setPresetMenuOpen(false);
                    flushNow();
                    saveToGlobalMutation.mutate();
                  }}
                  className={MENU_ITEM}
                >
                  <Upload className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                  <span className="truncate">{t("mcSettingsSaveToGlobal")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPresetMenuOpen(false);
                  openGameSettings();
                }}
                className={MENU_ITEM}
              >
                <ArrowUpRight className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                <span className="truncate flex-1">
                  {t("mcSettingsEditGlobal")}
                </span>
                {globalCount > 0 && (
                  <span className="font-mono text-[11px] text-(color:--text-muted) tabular-nums shrink-0">
                    {globalCount}
                  </span>
                )}
              </button>
            </div>
          </FixedMenu>,
          document.body
        )}
    </div>
  );
}
