import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  User,
  WifiOff,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import type { MicrosoftDeviceCode } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  INPUT_BASE,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";

interface AuthViewProps {
  /** True when the user has zero accounts and must authenticate to enter Rift. */
  isInitial: boolean;
  /** Called when the user backs out (only used when !isInitial). */
  onCancel?: () => void;
  /** Called right after an account is successfully added/authenticated. */
  onAuthenticated?: () => void;
}

type AuthStep = "choose" | "microsoft" | "offline";
type MsAuthMethod = "device" | "browser";

function MicrosoftLogo({
  className = "w-4 h-4",
  monochrome = false,
}: {
  className?: string;
  monochrome?: boolean;
}) {
  return (
    <svg viewBox="0 0 21 21" fill="none" className={className} aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" rx="1.2" fill={monochrome ? "currentColor" : "#f25022"} />
      <rect x="11" y="1" width="9" height="9" rx="1.2" fill={monochrome ? "currentColor" : "#7fba00"} />
      <rect x="1" y="11" width="9" height="9" rx="1.2" fill={monochrome ? "currentColor" : "#00a4ef"} />
      <rect x="11" y="11" width="9" height="9" rx="1.2" fill={monochrome ? "currentColor" : "#ffb900"} />
    </svg>
  );
}

export function AuthView({
  isInitial,
  onCancel,
  onAuthenticated,
}: AuthViewProps) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [step, setStep] = useState<AuthStep>("choose");

  // Offline state
  const [username, setUsername] = useState("");
  const trimmedUsername = username.trim();
  const isUsernameLengthOk =
    trimmedUsername.length >= 3 && trimmedUsername.length <= 16;
  const isUsernameCharsOk =
    trimmedUsername.length === 0 || /^[a-zA-Z0-9_]+$/.test(trimmedUsername);
  const canSubmitOffline = isUsernameLengthOk && isUsernameCharsOk;

  // Microsoft OAuth state
  const { data: clientIdStatus, refetch: refetchClientIdStatus } = useQuery({
    queryKey: ["ms-client-id-status"],
    queryFn: riftApi.getMicrosoftClientIdStatus,
    staleTime: 30_000,
  });

  const isClientIdConfigured = Boolean(clientIdStatus?.configured);

  const [msMethod, setMsMethod] = useState<MsAuthMethod>("device");
  const [editingClientId, setEditingClientId] = useState(false);
  const [customClientId, setCustomClientId] = useState("");
  const [activeClientId, setActiveClientId] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<MicrosoftDeviceCode | null>(null);
  const [msStatus, setMsStatus] = useState<
    "idle" | "starting" | "polling" | "browser_waiting" | "expired" | "declined" | "error"
  >("idle");
  const [msError, setMsError] = useState<string | null>(null);
  const [browserAuthUrl, setBrowserAuthUrl] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const authAttemptRef = useRef(0);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<string>("rift://ms-browser-auth-url", (event) => {
      if (!cancelled && typeof event.payload === "string") {
        setBrowserAuthUrl(event.payload);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (clientIdStatus?.savedClientId && !customClientId) {
      setCustomClientId(clientIdStatus.savedClientId);
    }
  }, [clientIdStatus?.savedClientId]);

  const stopPendingMicrosoftAuth = () => {
    authAttemptRef.current += 1;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    void riftApi.cancelMicrosoftBrowserAuth();
  };

  useEffect(() => {
    return () => stopPendingMicrosoftAuth();
  }, []);

  const beginDeviceCodeFlow = async (clientIdOverride?: string | null) => {
    stopPendingMicrosoftAuth();
    const attempt = authAttemptRef.current;
    setEditingClientId(false);
    setMsError(null);
    setDeviceCode(null);
    setMsStatus("starting");

    const cid = clientIdOverride?.trim() || null;
    setActiveClientId(cid);

    try {
      const code = await riftApi.startMicrosoftAuth(cid);
      if (attempt !== authAttemptRef.current) return;
      void refetchClientIdStatus();
      setDeviceCode(code);
      setMsStatus("polling");

      let intervalMs = Math.max(2, code.interval) * 1000;

      const schedulePoll = () => {
        pollTimerRef.current = window.setTimeout(async () => {
          if (attempt !== authAttemptRef.current) return;
          try {
            const res = await riftApi.pollMicrosoftAuth(code.deviceCode, cid);
            if (attempt !== authAttemptRef.current) return;

            if (res.status === "pending") {
              schedulePoll();
            } else if (res.status === "slow_down") {
              intervalMs += 2000;
              schedulePoll();
            } else if (res.status === "expired") {
              setMsStatus("expired");
              setMsError(t("msCodeExpired"));
            } else if (res.status === "declined") {
              setMsStatus("declined");
              setMsError(t("msSignInDeclined"));
            } else if (res.status === "authorized") {
              stopPendingMicrosoftAuth();
              void queryClient.invalidateQueries({ queryKey: ["accounts"] });
              pushToast(`${t("msSignedInAs")} ${res.account.username}`);
              onAuthenticated?.();
            }
          } catch (err) {
            if (attempt !== authAttemptRef.current) return;
            setMsStatus("error");
            setMsError(String(err));
          }
        }, intervalMs);
      };

      schedulePoll();
    } catch (err) {
      if (attempt !== authAttemptRef.current) return;
      setMsStatus("error");
      setMsError(String(err));
    }
  };

  const beginBrowserFlow = async (clientIdOverride?: string | null) => {
    stopPendingMicrosoftAuth();
    const attempt = authAttemptRef.current;
    setEditingClientId(false);
    setMsError(null);
    setDeviceCode(null);
    setBrowserAuthUrl(null);
    setMsStatus("browser_waiting");

    const cid = clientIdOverride?.trim() || null;
    setActiveClientId(cid);

    try {
      const account = await riftApi.authenticateMicrosoftBrowser(cid);
      if (attempt !== authAttemptRef.current) return;
      void refetchClientIdStatus();
      void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast(`${t("msSignedInAs")} ${account.username}`);
      onAuthenticated?.();
    } catch (err) {
      if (attempt !== authAttemptRef.current) return;
      const msg = String(err);
      if (msg.toLowerCase().includes("cancelled")) {
        setMsStatus("idle");
        return;
      }
      setMsStatus("error");
      setMsError(msg);
    }
  };

  const beginSelectedMicrosoftFlow = (
    method: MsAuthMethod,
    clientIdOverride?: string | null
  ) => {
    if (method === "browser") {
      void beginBrowserFlow(clientIdOverride);
    } else {
      void beginDeviceCodeFlow(clientIdOverride);
    }
  };

  const openMicrosoftStep = () => {
    setStep("microsoft");
    setEditingClientId(false);
    if (isClientIdConfigured) {
      beginSelectedMicrosoftFlow(msMethod, null);
    } else {
      setMsStatus("idle");
      setMsError(null);
      setDeviceCode(null);
    }
  };

  const switchMsMethod = (next: MsAuthMethod) => {
    if (next === msMethod) return;
    stopPendingMicrosoftAuth();
    setMsMethod(next);
    setMsError(null);
    setDeviceCode(null);
    if (isClientIdConfigured && !editingClientId) {
      beginSelectedMicrosoftFlow(next, activeClientId);
    } else {
      setMsStatus("idle");
    }
  };

  const goBackToChoose = () => {
    stopPendingMicrosoftAuth();
    setDeviceCode(null);
    setMsStatus("idle");
    setMsError(null);
    setEditingClientId(false);
    setStep("choose");
  };

  const handleCopyCode = async () => {
    if (!deviceCode) return;
    try {
      await navigator.clipboard.writeText(deviceCode.userCode);
      setCopiedCode(true);
      pushToast(t("msCodeCopied"));
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      pushToast(t("msCodeCopyFailed"), "error");
    }
  };

  const handleOpenVerificationUrl = async () => {
    if (!deviceCode) return;
    try {
      await riftApi.openUrl(deviceCode.verificationUri);
    } catch (err) {
      pushToast(String(err), "error");
    }
  };

  const addOffline = useMutation({
    mutationFn: riftApi.createOfflineAccount,
    onSuccess: async (acc) => {
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      setUsername("");
      pushToast(`${t("msSignedInAs")} ${acc.username}`);
      onAuthenticated?.();
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleOfflineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitOffline || addOffline.isPending) return;
    addOffline.mutate(trimmedUsername);
  };

  const showTopBack = step !== "choose" || (!isInitial && Boolean(onCancel));
  const showClientIdForm =
    editingClientId || (msStatus === "idle" && !isClientIdConfigured);

  return (
    <div className="h-full flex flex-col">
      {showTopBack && (
        <PanelHeader
          className="mb-2"
          onBack={step === "choose" ? onCancel : goBackToChoose}
          backTitle={t("back")}
          title={
            step === "microsoft"
              ? t("microsoft")
              : step === "offline"
                ? t("offline")
                : t("addAccount")
          }
        />
      )}

      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pl-4 pr-7 py-2"
        contentClassName="items-center justify-center"
        trackInset={10}
      >
        <div key={step} className="w-full max-w-[420px] view-enter">
          {step === "choose" && (
            <div className="w-full max-w-[296px] mx-auto space-y-6">
              <div className="text-center">
                <h1 className="text-[20px] font-semibold tracking-tight text-(color:--text-primary)">
                  {isInitial ? t("signInTitle") : t("addAccount")}
                </h1>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={openMicrosoftStep}
                  className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[13.5px] font-medium btn-bevel flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <MicrosoftLogo monochrome className="w-4 h-4 shrink-0" />
                  <span>{t("microsoft")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep("offline")}
                  className="w-full h-11 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-primary) text-[13.5px] font-medium flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <WifiOff className="w-4 h-4 text-(color:--text-muted) shrink-0" />
                  <span>{t("offline")}</span>
                </button>
              </div>
            </div>
          )}

          {step === "microsoft" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <MicrosoftLogo className="w-4 h-4 shrink-0" />
                  <h2 className="text-[15px] font-medium text-(color:--text-primary) truncate">
                    {t("msSignInTitle")}
                  </h2>
                </div>

                {/* Auth method toggle: Device Code vs Browser PKCE */}
                <div className={`${SEGMENT_TRACK} shrink-0`}>
                  <button
                    type="button"
                    onClick={() => switchMsMethod("device")}
                    className={segmentTabClass(msMethod === "device", "sm")}
                  >
                    {t("msModeDevice")}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMsMethod("browser")}
                    className={segmentTabClass(msMethod === "browser", "sm")}
                  >
                    {t("msModeBrowser")}
                  </button>
                </div>
              </div>

              {!showClientIdForm && msStatus === "starting" && (
                <div className="rounded-xl bg-ink/[0.03] border border-(--border-subtle) p-6 flex flex-col items-center justify-center gap-2.5 text-(color:--text-secondary)">
                  <Loader2 className="w-5 h-5 animate-spin text-(color:--text-primary)" />
                  <span className="text-[12.5px]">
                    {t("msRequestingCode")}
                  </span>
                </div>
              )}

              {!showClientIdForm && msStatus === "browser_waiting" && (
                <div className="rounded-xl bg-ink/[0.03] border border-(--border-subtle) p-6 flex flex-col items-center justify-center gap-3 text-center">
                  <div className="w-10 h-10 rounded-full bg-ink/[0.06] flex items-center justify-center">
                    <Globe className="w-5 h-5 text-(color:--text-primary) animate-pulse" />
                  </div>
                  <div className="text-[13px] font-medium text-(color:--text-primary)">
                    {t("msWaitingBrowser")}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {browserAuthUrl && (
                      <>
                        <button
                          type="button"
                          onClick={() => void riftApi.openUrl(browserAuthUrl)}
                          className={BTN_SECONDARY_SM}
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{t("msBrowserAuthOpenAgain")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(browserAuthUrl);
                              pushToast(t("msBrowserAuthCopied"));
                            } catch {
                              pushToast(t("failedToCopy"), "error");
                            }
                          }}
                          className={BTN_SECONDARY_SM}
                        >
                          <Copy className="w-3 h-3" />
                          <span>{t("msBrowserAuthCopyLink")}</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        stopPendingMicrosoftAuth();
                        setMsStatus("idle");
                      }}
                      className={BTN_SECONDARY_SM}
                    >
                      {t("msCancelAuth")}
                    </button>
                  </div>
                </div>
              )}

              {!showClientIdForm &&
                msStatus === "idle" &&
                isClientIdConfigured && (
                  <button
                    type="button"
                    onClick={() =>
                      beginSelectedMicrosoftFlow(msMethod, activeClientId)
                    }
                    className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[13px] font-medium btn-bevel flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {msMethod === "browser" ? (
                      <>
                        <Globe className="w-4 h-4" />
                        <span>{t("msOpenBrowserBtn")}</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-4 h-4" />
                        <span>{t("msContinueMicrosoft")}</span>
                      </>
                    )}
                  </button>
                )}

              {!showClientIdForm &&
                deviceCode &&
                (msStatus === "polling" ||
                  msStatus === "expired" ||
                  msStatus === "declined") && (
                  <div className="space-y-3.5">
                    <div className="rounded-xl bg-(--bg-recessed) border border-(--border-default) p-4 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-(color:--text-muted) mb-1">
                          {t("msEnterCodeHint")}
                        </div>
                        <div className="text-[22px] font-mono font-semibold tracking-[0.14em] text-(color:--text-primary) select-text">
                          {deviceCode.userCode}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleCopyCode}
                        className={`${BTN_SECONDARY} shrink-0`}
                      >
                        {copiedCode ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-tone-success" />
                            <span>{t("msCopiedBtn")}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{t("copy")}</span>
                          </>
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleOpenVerificationUrl}
                      className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[13px] font-medium btn-bevel flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>
                        {t("msOpenPage")}{" "}
                        {deviceCode.verificationUri.replace(/^https?:\/\//, "")}
                      </span>
                    </button>

                    {msStatus === "polling" && (
                      <div className="flex items-center justify-center gap-2 text-[12px] text-(color:--text-muted) pt-0.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{t("msWaitingAuth")}</span>
                      </div>
                    )}
                  </div>
                )}

              {showClientIdForm && (
                <div className="space-y-3">
                  <div className="rounded-xl bg-ink/[0.03] border border-(--border-subtle) p-3.5 space-y-1.5">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-(color:--text-primary)">
                      <KeyRound className="w-3.5 h-3.5 text-(color:--text-muted)" />
                      <span>{t("msClientIdRequired")}</span>
                    </div>
                    <p className="text-[12px] text-(color:--text-muted) leading-relaxed">
                      {t("msClientIdHint")}
                    </p>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customClientId.trim()) return;
                      beginSelectedMicrosoftFlow(msMethod, customClientId.trim());
                    }}
                    className="space-y-2.5"
                  >
                    <input
                      type="text"
                      value={customClientId}
                      onChange={(e) => setCustomClientId(e.target.value)}
                      placeholder={t("msClientIdPlaceholder")}
                      spellCheck={false}
                      className={`${INPUT_BASE} font-mono text-[12.5px]`}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={!customClientId.trim()}
                        className={`${BTN_PRIMARY} flex-1 justify-center disabled:opacity-35`}
                      >
                        {t("msContinueMicrosoft")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingClientId && isClientIdConfigured) {
                            setEditingClientId(false);
                          } else {
                            setStep("offline");
                          }
                        }}
                        className={BTN_SECONDARY}
                      >
                        {editingClientId && isClientIdConfigured
                          ? t("cancel")
                          : t("msUseOffline")}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {msError && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2 text-[12px] text-tone-danger leading-relaxed min-w-0 break-words">
                      <AlertCircle className="w-3.5 h-3.5 text-tone-danger-icon shrink-0 mt-0.5" />
                      <span>{msError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        beginSelectedMicrosoftFlow(msMethod, activeClientId)
                      }
                      className="h-7 px-2.5 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] text-[11.5px] text-(color:--text-primary) flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{t("msRetry")}</span>
                    </button>
                  </div>
                  {(msError.includes("AADSTS50011") ||
                    msError.toLowerCase().includes("redirect")) && (
                    <p className="text-[11px] text-tone-danger/80 pl-5.5 leading-relaxed">
                      {t("msBrowserRedirectHint")}
                    </p>
                  )}
                </div>
              )}

              {isClientIdConfigured &&
                clientIdStatus?.source !== "builtin" &&
                !showClientIdForm && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        stopPendingMicrosoftAuth();
                        setMsError(null);
                        setEditingClientId(true);
                      }}
                      className="text-[11px] text-(color:--text-muted)/80 hover:text-(color:--text-primary) transition-colors cursor-pointer"
                    >
                      {t("msChangeClientId")}
                    </button>
                  </div>
                )}
            </div>
          )}

          {step === "offline" && (
            <form
              onSubmit={handleOfflineSubmit}
              className="w-full max-w-[340px] mx-auto space-y-5"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-ink/[0.07] border border-(--border-default) flex items-center justify-center text-[13px] font-semibold text-(color:--text-primary) shrink-0">
                  {trimmedUsername ? (
                    trimmedUsername.slice(0, 2).toUpperCase()
                  ) : (
                    <User className="w-4 h-4 text-(color:--text-muted)" />
                  )}
                </div>
                <h2 className="text-[15px] font-medium text-(color:--text-primary)">
                  {t("offlineAccountTitle")}
                </h2>
              </div>

              <div className="space-y-1.5">
                <input
                  type="text"
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Steve"
                  maxLength={16}
                  className="w-full h-10 px-3.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[13.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/55 focus:outline-none focus:border-(--border-strong) transition-colors"
                />
                <div className="flex items-center justify-between text-[11px] pt-0.5">
                  <span
                    className={
                      !isUsernameCharsOk ? "text-tone-danger-icon" : "text-(color:--text-muted)"
                    }
                  >
                    {!isUsernameCharsOk
                      ? t("usernameCharsError")
                      : t("usernameHint")}
                  </span>
                  <span className="font-mono tabular-nums text-(color:--text-muted)/75">
                    {trimmedUsername.length}/16
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={openMicrosoftStep}
                  className="text-[12px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  {t("haveLicense")}
                </button>

                <button
                  type="submit"
                  disabled={!canSubmitOffline || addOffline.isPending}
                  className={`${BTN_PRIMARY} text-[13px] disabled:opacity-35`}
                >
                  {addOffline.isPending && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>{isInitial ? t("continueBtn") : t("addAccount")}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
