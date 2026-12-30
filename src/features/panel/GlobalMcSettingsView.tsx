import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronUp,
  Download,
  FileText,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  POPOVER_SURFACE,
  checkboxClass,
} from "@/shared/ui/ui";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import type {
  GlobalMcOptionsPreset,
  Instance,
  McOptionsMode,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { MinecraftSettingsEditor } from "@/features/panel/MinecraftSettingsEditor";
import {
  enqueueGlobalMcOptionsSave,
  flushGlobalMcOptionsSave,
  getGlobalMcOptionsDraft,
  pendingGlobalMcOptionsSave,
  serializeGlobalMcOptions,
  shouldSaveGlobalMcOptions,
} from "@/features/panel/globalMcOptionsSave";

interface GlobalMcSettingsViewProps {
  instances: Instance[];
}

export function GlobalMcSettingsView({ instances }: GlobalMcSettingsViewProps) {
  const { t } = useT();
  const closeGameSettings = useLauncherStore((s) => s.closeGameSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const { data: preset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });

  const [defaultMode, setDefaultMode] = useState<McOptionsMode>("once");
  const [options, setOptions] = useState<Record<string, string>>({});
  const [hydrated, setHydrated] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [applyMenuOpen, setApplyMenuOpen] = useState(false);
  const [defaultModeMenuOpen, setDefaultModeMenuOpen] = useState(false);
  const [selectedApplyIds, setSelectedApplyIds] = useState<Set<string>>(
    () => new Set()
  );

  const importMenuRef = useRef<HTMLDivElement>(null);
  const applyMenuRef = useRef<HTMLDivElement>(null);
  const defaultModeBtnRef = useRef<HTMLButtonElement>(null);
  const defaultModeMenuRef = useRef<HTMLDivElement>(null);
  const browserFileInputRef = useRef<HTMLInputElement>(null);

  const confirmedJsonRef = useRef<string>("");
  const debounceTimerRef = useRef<number | null>(null);
  const savedFadeTimerRef = useRef<number | null>(null);

  const { mutateAsync: savePresetMutation } = useMutation({
    mutationFn: riftApi.saveGlobalMcOptions,
    scope: { id: "global-mc-options" },
  });

  useEffect(() => {
    if (!preset || hydrated) return;
    const draft = getGlobalMcOptionsDraft(
      preset,
      pendingGlobalMcOptionsSave.current
    );
    setDefaultMode(draft.defaultMode);
    setOptions(draft.options);
    confirmedJsonRef.current = serializeGlobalMcOptions(preset);
    setHydrated(true);
  }, [preset, hydrated]);

  const currentPayload = useMemo(
    () => ({ defaultMode, options }),
    [defaultMode, options]
  );
  const latestPayloadRef = useRef(currentPayload);
  const latestJsonRef = useRef(serializeGlobalMcOptions(currentPayload));
  latestPayloadRef.current = currentPayload;
  latestJsonRef.current = serializeGlobalMcOptions(currentPayload);

  const getConfirmedJson = useCallback(
    () => {
      const confirmed = queryClient.getQueryData<GlobalMcOptionsPreset>([
        "global-mc-options",
      ]);
      return confirmed
        ? serializeGlobalMcOptions(confirmed)
        : confirmedJsonRef.current;
    },
    [queryClient]
  );

  const cacheConfirmedPreset = useCallback(
    async (saved: GlobalMcOptionsPreset) => {
      await queryClient.cancelQueries({ queryKey: ["global-mc-options"] });
      confirmedJsonRef.current = serializeGlobalMcOptions(saved);
      queryClient.setQueryData<GlobalMcOptionsPreset>(
        ["global-mc-options"],
        saved
      );
    },
    [queryClient]
  );

  const persistPreset = useCallback(
    async (
      payload: { defaultMode: McOptionsMode; options: Record<string, string> },
      payloadJson: string
    ): Promise<void> => {
      const currentPending = pendingGlobalMcOptionsSave.current;
      if (currentPending?.json === payloadJson) {
        await currentPending.promise;
        return;
      }
      if (
        !shouldSaveGlobalMcOptions(
          payloadJson,
          getConfirmedJson(),
          currentPending
        )
      ) {
        return;
      }

      setSaveState("saving");
      try {
        const saved = await enqueueGlobalMcOptionsSave(
          payload,
          payloadJson,
          savePresetMutation,
          cacheConfirmedPreset
      );
        const savedJson = serializeGlobalMcOptions(saved);
        if (
          !pendingGlobalMcOptionsSave.current &&
          latestJsonRef.current === savedJson
        ) {
          setSaveState("saved");
          if (savedFadeTimerRef.current !== null) {
            window.clearTimeout(savedFadeTimerRef.current);
          }
          savedFadeTimerRef.current = window.setTimeout(() => {
            setSaveState("idle");
          }, 1500);
        }
      } catch (err) {
        if (
          !pendingGlobalMcOptionsSave.current &&
          latestJsonRef.current === payloadJson
        ) {
          setSaveState("idle");
        }
        throw err;
      }
    },
    [cacheConfirmedPreset, getConfirmedJson, savePresetMutation]
  );

  useEffect(() => {
    if (!hydrated) return;
    const nextJson = latestJsonRef.current;
    if (
      !shouldSaveGlobalMcOptions(
        nextJson,
        getConfirmedJson(),
        pendingGlobalMcOptionsSave.current
      )
    ) return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void persistPreset(latestPayloadRef.current, latestJsonRef.current).catch(
        (err) => {
          if (
            latestJsonRef.current === nextJson &&
            !pendingGlobalMcOptionsSave.current
          ) {
            pushToast(err, "error");
          }
        }
      );
    }, 300);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [currentPayload, getConfirmedJson, hydrated, persistPreset, pushToast]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (savedFadeTimerRef.current !== null) {
        window.clearTimeout(savedFadeTimerRef.current);
      }
      const pending = pendingGlobalMcOptionsSave.current;
      if (
        shouldSaveGlobalMcOptions(
          latestJsonRef.current,
          getConfirmedJson(),
          pending
        )
      ) {
        void persistPreset(
          latestPayloadRef.current,
          latestJsonRef.current
        ).catch((err) => pushToast(err, "error"));
      }
    };
  }, [getConfirmedJson, persistPreset, pushToast]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!importMenuOpen && !applyMenuOpen && !defaultModeMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (importMenuOpen && !importMenuRef.current?.contains(target)) {
        setImportMenuOpen(false);
      }
      if (applyMenuOpen && !applyMenuRef.current?.contains(target)) {
        setApplyMenuOpen(false);
      }
      if (
        defaultModeMenuOpen &&
        !defaultModeBtnRef.current?.contains(target) &&
        !defaultModeMenuRef.current?.contains(target)
      ) {
        setDefaultModeMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setImportMenuOpen(false);
        setApplyMenuOpen(false);
        setDefaultModeMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [importMenuOpen, applyMenuOpen, defaultModeMenuOpen]);

  const flushPendingNow = async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const latestJson = latestJsonRef.current;
    await flushGlobalMcOptionsSave(
      latestJsonRef.current,
      getConfirmedJson(),
      () => persistPreset(latestPayloadRef.current, latestJson)
    );
  };

  const applyImportedPreset = (updated: GlobalMcOptionsPreset) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setDefaultMode(updated.defaultMode);
    setOptions(updated.options);
    confirmedJsonRef.current = serializeGlobalMcOptions(updated);
    queryClient.setQueryData(["global-mc-options"], updated);
    pushToast(t("mcSettingsImportedToast"));
  };

  const importInstanceMutation = useMutation({
    mutationFn: async (instanceId: string) => {
      await flushPendingNow();
      return riftApi.importMcOptionsFromInstance(instanceId, true);
    },
    onSuccess: (updated) => {
      setImportMenuOpen(false);
      applyImportedPreset(updated);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleImportFromFile = async () => {
    setImportMenuOpen(false);
    if (!isTauriRuntime()) {
      browserFileInputRef.current?.click();
      return;
    }
    try {
      const picked = await riftApi.pickOptionsTxtFile();
      if (!picked) return;
      await flushPendingNow();
      const updated = await riftApi.importMcOptionsFromFile(picked, true);
      applyImportedPreset(updated);
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleBrowserFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: Record<string, string> = {};
      const volatile = new Set([
        "version",
        "lastServer",
        "resourcePacks",
        "incompatibleResourcePacks",
        "tutorialStep",
        "onboardAccessibility",
        "telemetryOptInExtra",
        "joinedFirstServer",
        "syncChunkWrites",
        "fullscreenResolution",
        "overrideWidth",
        "overrideHeight",
      ]);
      for (const line of text.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1);
        if (k && !volatile.has(k)) {
          parsed[k] = v;
        }
      }
      if (Object.keys(parsed).length === 0) {
        pushToast("No valid options.txt entries found", "error");
        return;
      }
      setOptions((prev) => ({ ...prev, ...parsed }));
      pushToast(t("mcSettingsImportedToast"));
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const applyToInstancesMutation = useMutation({
    mutationFn: async (ids: string[] | null) => {
      await flushPendingNow();
      return riftApi.applyGlobalMcOptionsToInstances(ids);
    },
    onSuccess: (summary) => {
      setApplyMenuOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["instances"] });
      void queryClient.invalidateQueries({ queryKey: ["instance-mc-options"] });
      pushToast(
        `${t("mcSettingsAppliedSummaryToast")} ${summary.affectedInstances} ${t("mcSettingsInstancesSuffix")}`
      );
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleSetOption = useCallback((key: string, value: string) => {
    setOptions((prev) => {
      if (prev[key] === value) return prev;
      return { ...prev, [key]: value };
    });
  }, []);

  const handleRemoveOption = useCallback((key: string) => {
    setOptions((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, key)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const handleClearAll = () => {
    setOptions({});
    pushToast(t("mcSettingsResetAllToast"));
  };

  const configuredCount = Object.keys(options).length;
  const syncedInstancesCount = useMemo(
    () => instances.filter((i) => i.mcOptionsMode === "sync").length,
    [instances]
  );

  const openApplyMenu = () => {
    if (!applyMenuOpen) {
      const initial = new Set(
        instances.filter((i) => i.mcOptionsMode !== "off").map((i) => i.id)
      );
      if (initial.size === 0 && instances.length > 0) {
        for (const inst of instances) initial.add(inst.id);
      }
      setSelectedApplyIds(initial);
    }
    setApplyMenuOpen((v) => !v);
    setImportMenuOpen(false);
  };

  const modeBadgeLabel = (mode: McOptionsMode) => {
    if (mode === "sync") return t("mcSettingsModeSyncShort");
    if (mode === "once") return t("mcSettingsModeOnceShort");
    return t("mcSettingsModeOffShort");
  };

  return (
    <div className="h-full flex flex-col gap-3 min-h-0">
      <input
        ref={browserFileInputRef}
        type="file"
        accept=".txt,text/plain"
        onChange={(e) => void handleBrowserFileSelected(e)}
        className="hidden"
      />

      {/* Top header */}
      <PanelHeader
        onBack={closeGameSettings}
        backTitle={`${t("back")} (Esc)`}
        title={t("mcSettingsTitle")}
        titleBadge={
          configuredCount > 0 ? (
            <span className="h-4.5 px-1.5 rounded-md bg-accent/15 text-accent-text text-[10.5px] font-mono tabular-nums inline-flex items-center shrink-0">
              {configuredCount}
            </span>
          ) : undefined
        }
        subtitle={t("mcSettingsGlobalSubtitle")}
        actions={
          <div className="flex items-center justify-end gap-1.5">
            <span
              className={`hidden @[760px]:inline-flex items-center gap-1.5 text-[11px] mr-1 transition-colors ${
                saveState === "saved"
                  ? "text-tone-success"
                  : saveState === "saving"
                    ? "text-(color:--text-secondary)"
                    : "text-(color:--text-muted)/60"
              }`}
            >
              {saveState === "saving" && (
                <span className="w-1.5 h-1.5 rounded-full bg-ink/45 animate-pulse" />
              )}
              {saveState === "saved" && (
                <span className="w-1.5 h-1.5 rounded-full bg-tone-success" />
              )}
              <span>
                {saveState === "saving"
                  ? t("saving")
                  : saveState === "saved"
                    ? t("savedStatus")
                    : t("autosaveLabel")}
              </span>
            </span>

            {/* Import popover */}
            <div ref={importMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setImportMenuOpen((v) => !v);
                  setApplyMenuOpen(false);
                }}
                title={t("mcSettingsImport")}
                aria-label={t("mcSettingsImport")}
                className={BTN_SECONDARY_SM}
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden @[500px]:inline">{t("mcSettingsImport")}</span>
              </button>

              {importMenuOpen && (
                <div
                  className={`absolute left-0 @[500px]:left-auto @[500px]:right-0 top-full mt-1.5 z-40 w-[250px] max-w-[calc(100cqw-16px)] space-y-1 ${POPOVER_SURFACE}`}
                >
                  <button
                    type="button"
                    onClick={() => void handleImportFromFile()}
                    className="w-full px-2.5 py-2 rounded-[7px] text-left hover:bg-(--bg-selected) text-[12px] text-(color:--text-primary) flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-accent-text shrink-0" />
                    <span className="truncate">{t("mcSettingsImportFromFile")}</span>
                  </button>

                  <div className="border-t border-(--border-subtle) pt-1">
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-(color:--text-muted)/70">
                      {t("mcSettingsImportFromInstance")}
                    </div>
                    {instances.length === 0 ? (
                      <div className="px-2 py-2 text-[11.5px] text-(color:--text-muted)/60">
                        {t("mcSettingsImportNoInstances")}
                      </div>
                    ) : (
                      <ScrollArea className="max-h-[190px]" viewportClassName="pr-2" trackInset={6} fadeEdges>
                        <div className="space-y-0.5">
                          {instances.map((inst) => (
                            <button
                              key={inst.id}
                              type="button"
                              disabled={importInstanceMutation.isPending}
                              onClick={() => importInstanceMutation.mutate(inst.id)}
                              className="w-full px-2 py-1.5 rounded-[7px] text-left hover:bg-(--bg-selected) flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-45"
                            >
                              <InstanceAvatar instance={inst} size="sm" />
                              <div className="min-w-0 flex-1">
                                <div className="text-[12px] text-(color:--text-primary) truncate leading-tight">
                                  {inst.name}
                                </div>
                                <div className="text-[10px] font-mono text-(color:--text-muted)/75 truncate">
                                  {inst.mcVersion} · {inst.loader}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </ScrollArea>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Apply to instances popover */}
            {instances.length > 0 && configuredCount > 0 && (
              <div ref={applyMenuRef} className="relative">
                <button
                  type="button"
                  onClick={openApplyMenu}
                  className={BTN_PRIMARY_SM}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{t("mcSettingsApplyToInstances")}</span>
                </button>

                {applyMenuOpen && (
                  <div
                    className={`absolute right-0 top-full mt-1.5 z-40 w-[278px] max-w-[calc(100cqw-16px)] space-y-1.5 ${POPOVER_SURFACE}`}
                  >
                    {syncedInstancesCount > 0 && (
                      <button
                        type="button"
                        disabled={applyToInstancesMutation.isPending}
                        onClick={() => applyToInstancesMutation.mutate(null)}
                        className="w-full h-8 px-2.5 rounded-[7px] bg-accent/15 hover:bg-accent/25 border border-accent/30 text-[12px] font-medium text-accent-text flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <span className="flex items-center gap-1.5">
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t("mcSettingsApplySyncedBtn")}</span>
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {syncedInstancesCount}
                        </span>
                      </button>
                    )}

                    <ScrollArea className="max-h-[190px]" viewportClassName="pr-2" trackInset={6} fadeEdges>
                      <div className="space-y-0.5">
                        {instances.map((inst) => {
                          const checked = selectedApplyIds.has(inst.id);
                          return (
                            <button
                              key={inst.id}
                              type="button"
                              onClick={() => {
                                setSelectedApplyIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(inst.id)) next.delete(inst.id);
                                  else next.add(inst.id);
                                  return next;
                                });
                              }}
                              className={`w-full px-2 py-1.5 rounded-[7px] flex items-center gap-2 text-left transition-colors cursor-pointer ${
                                checked
                                  ? "bg-ink/[0.06] text-(color:--text-primary)"
                                  : "hover:bg-ink/[0.04] text-(color:--text-secondary)"
                              }`}
                            >
                              <span className={checkboxClass(checked)}>
                                {checked && (
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                )}
                              </span>
                              <InstanceAvatar instance={inst} size="sm" />
                              <span className="text-[12px] truncate flex-1">
                                {inst.name}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-ink/[0.05] text-(color:--text-muted) shrink-0">
                                {modeBadgeLabel(inst.mcOptionsMode)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </ScrollArea>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-(--border-subtle)">
                      <button
                        type="button"
                        disabled={
                          selectedApplyIds.size === 0 ||
                          applyToInstancesMutation.isPending
                        }
                        onClick={() =>
                          applyToInstancesMutation.mutate(
                            Array.from(selectedApplyIds)
                          )
                        }
                        className="flex-1 h-7.5 px-3 rounded-[7px] bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[11.5px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.985] cursor-pointer btn-bevel disabled:opacity-45 disabled:pointer-events-none"
                      >
                        {t("mcSettingsApplySelectedBtn")} ({selectedApplyIds.size})
                      </button>
                      <button
                        type="button"
                        disabled={applyToInstancesMutation.isPending}
                        onClick={() =>
                          applyToInstancesMutation.mutate(
                            instances.map((i) => i.id)
                          )
                        }
                        className="h-7.5 px-2.5 rounded-[7px] bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) text-[11.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none shrink-0"
                      >
                        {t("mcSettingsApplyAllBtn")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Clear preset button */}
            {configuredCount > 0 && (
              <ConfirmMorphIconButton
                onConfirm={handleClearAll}
                title={t("mcSettingsResetAll")}
                confirmTitle={t("confirm")}
                icon={<Trash2 className="w-3.5 h-3.5" />}
                sizeClass="w-8 h-8 rounded-xl border"
                className="bg-(--bg-control) hover:bg-red-500/12 border-(--border-subtle) hover:border-red-500/25 text-(color:--text-muted) hover:text-tone-danger"
                confirmClassName="bg-red-500/18 border-red-500/40 text-tone-danger-strong hover:bg-red-500/26 scale-[1.04]"
              />
            )}
          </div>
        }
      />

      {/* Shared Minecraft settings & keybinds editor */}
      <MinecraftSettingsEditor
        scope="global"
        options={options}
        className="rounded-2xl bg-(--bg-canvas) p-2.5"
        sidebarFooter={
          <button
            ref={defaultModeBtnRef}
            type="button"
            onClick={() => {
              setDefaultModeMenuOpen((v) => !v);
              setImportMenuOpen(false);
              setApplyMenuOpen(false);
            }}
            aria-expanded={defaultModeMenuOpen}
            aria-haspopup="dialog"
            className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              defaultModeMenuOpen
                ? "bg-(--bg-selected) border-(--border-default)"
                : "bg-(--bg-control) hover:bg-(--bg-selected) border-(--border-subtle) hover:border-(--border-default)"
            }`}
          >
            <div className="min-w-0">
              <div className="text-[10.5px] leading-none text-(color:--text-muted) truncate">
                {t("mcSettingsDefaultForNew")}
              </div>
              <div className="mt-1 flex items-center gap-1.5 min-w-0 text-[12px] font-medium text-(color:--text-primary)">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    defaultMode === "sync"
                      ? "bg-tone-success"
                      : defaultMode === "once"
                        ? "bg-accent-text"
                        : "bg-ink/30"
                  }`}
                />
                <span className="truncate">
                  {defaultMode === "sync"
                    ? t("mcSettingsSyncModeChoice")
                    : defaultMode === "once"
                      ? t("mcSettingsOnceModeChoice")
                      : t("mcSettingsOffModeChoice")}
                </span>
              </div>
            </div>
            <ChevronUp
              className={`w-3.5 h-3.5 text-(color:--text-muted) shrink-0 transition-transform ${
                defaultModeMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>
        }
        onSetOption={handleSetOption}
        onRemoveOption={handleRemoveOption}
      />

      {defaultModeMenuOpen &&
        createPortal(
          <FixedMenu
            ref={defaultModeMenuRef}
            anchorRef={defaultModeBtnRef}
            align="left"
            preferAbove
            role="dialog"
            className="z-[60] w-[280px] p-1.5 space-y-0.5"
          >
            {(
              [
                {
                  id: "sync" as const,
                  label: t("mcSettingsSyncModeChoice"),
                  desc: t("mcSettingsModeSyncDesc"),
                  icon: RefreshCw,
                },
                {
                  id: "once" as const,
                  label: t("mcSettingsOnceModeChoice"),
                  desc: t("mcSettingsModeOnceDesc"),
                  icon: Sparkles,
                },
                {
                  id: "off" as const,
                  label: t("mcSettingsOffModeChoice"),
                  desc: t("mcSettingsModeOffDesc"),
                  icon: SlidersHorizontal,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = defaultMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setDefaultMode(item.id);
                    setDefaultModeMenuOpen(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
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
                        {item.label}
                      </span>
                      {active && (
                        <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-(color:--text-muted) leading-snug mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </FixedMenu>,
          document.body
        )}
    </div>
  );
}
