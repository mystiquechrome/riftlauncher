import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Plus,
  RefreshCw,
  Trash2,
} from "@/shared/ui/icons";
import {
  SolarInstancesIcon,
  SolarPlayersIcon,
  SolarScreenshotsIcon,
  SolarSettingsIcon,
  SolarSkinsIcon,
  SolarUserIcon,
} from "@/shared/ui/SolarMenuIcons";
import { riftApi } from "@/shared/api/rift";
import type { Account } from "@/shared/types";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import {
  useLauncherStore,
  useT,
  type RightPanelMode,
} from "@/app/store";
import { AccountAvatar } from "@/shared/ui/AccountAvatar";
import { POPOVER_SURFACE } from "@/shared/ui/ui";
import {
  selectSocialNotificationCount,
  useSocialStore,
} from "@/features/players/socialStore";

interface NavRailProps {
  effectiveMode: RightPanelMode;
  accounts: Account[];
  activeAccount: Account | null;
  hasInstances: boolean;
  hasActiveImports: boolean;
  settingsShortcut: string;
  accountMenuOpen: boolean;
  setAccountMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function isInstancesSectionMode(mode: RightPanelMode): boolean {
  return (
    mode === "overview" ||
    mode === "add_mods" ||
    mode === "instance_settings" ||
    mode === "game_settings" ||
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
  const toggleProfileSettings = useLauncherStore(
    (s) => s.toggleProfileSettings
  );
  const pushToast = useLauncherStore((s) => s.pushToast);
  const socialNotifCount = useSocialStore(selectSocialNotificationCount);
  const queryClient = useQueryClient();

  const [accountMenuPos, setAccountMenuPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<
    string | null
  >(null);
  const [refreshingAccountId, setRefreshingAccountId] = useState<string | null>(
    null
  );
  const accountBtnRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const cancelDeleteAccountBtnRef = useRef<HTMLButtonElement>(null);

  const switchAccountMutation = useMutation({
    mutationFn: riftApi.setActiveAccount,
    onSuccess: (updated) => {
      queryClient.setQueryData(["accounts"], updated);
      setAccountMenuOpen(false);
      const next = updated.find((a) => a.isActive);
      if (next) pushToast(`${t("msSignedInAs")} ${next.username}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const removeAccountMutation = useMutation({
    mutationFn: riftApi.deleteAccount,
    onSuccess: (updated) => {
      setConfirmDeleteAccountId(null);
      queryClient.setQueryData(["accounts"], updated);
      if (updated.length === 0) {
        setAccountMenuOpen(false);
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleRefreshAccount = async (accountId: string) => {
    if (refreshingAccountId) return;
    setRefreshingAccountId(accountId);
    try {
      await riftApi.refreshMicrosoftAccount(accountId);
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast(t("msSessionRefreshed"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setRefreshingAccountId(null);
    }
  };

  const confirmingAccount = accountMenuOpen
    ? (accounts.find((a) => a.id === confirmDeleteAccountId) ?? null)
    : null;

  useConfirmShortcuts({
    active: confirmingAccount !== null,
    isModal: true,
    cancelRef: cancelDeleteAccountBtnRef,
    onConfirm: () => {
      if (!confirmingAccount || removeAccountMutation.isPending) return;
      removeAccountMutation.mutate(confirmingAccount.id);
    },
    onCancel: () => setConfirmDeleteAccountId(null),
  });

  useEffect(() => {
    if (!accountMenuOpen) {
      setConfirmDeleteAccountId(null);
      return;
    }

    const updatePos = () => {
      const el = accountBtnRef.current;
      if (!el) return;
      const rect = getFixedAnchorRect(el);
      const vp = getFixedViewportSize();
      setAccountMenuPos({
        left: rect.right + 10,
        bottom: Math.max(12, vp.height - rect.bottom),
      });
    };

    updatePos();

    const onDown = (e: MouseEvent) => {
      if (
        !accountBtnRef.current?.contains(e.target as Node) &&
        !accountMenuRef.current?.contains(e.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    const onResize = () => updatePos();

    window.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onResize);
    };
  }, [accountMenuOpen, setAccountMenuOpen]);

  const inInstances = isInstancesSectionMode(effectiveMode);
  const inSkins = effectiveMode === "skins";
  const inScreenshots = effectiveMode === "screenshots";
  const inPlayers = effectiveMode === "players";
  const inSettings = effectiveMode === "profile_settings";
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
    `relative w-9 h-9 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer ${
      active
        ? "bg-accent text-on-accent border border-transparent btn-bevel"
        : "bg-white/[0.03] border border-(--border-subtle) text-(color:--text-secondary) hover:bg-white/[0.08] hover:border-(--border-default) hover:text-(color:--text-primary)"
    }`;

  return (
    <nav
      aria-label="Primary navigation"
      className="w-[50px] shrink-0 h-full rounded-2xl bg-(--bg-panel) py-2 flex flex-col items-center justify-between"
    >
      {/* Top primary sections */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={handleOpenInstances}
          title={t("navInstances")}
          aria-label={t("navInstances")}
          aria-current={inInstances ? "page" : undefined}
          className={navBtnClass(inInstances)}
        >
          <SolarInstancesIcon active={inInstances} size={18} />
          {hasRunningSession && !inInstances && (
            <span className="w-2 h-2 rounded-full bg-accent-text ring-2 ring-(color:--bg-panel) absolute -top-0.5 -right-0.5" />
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
          onClick={() => {
            setAccountMenuOpen(false);
            setPanelMode("players");
          }}
          title={t("navPlayers")}
          aria-label={t("navPlayers")}
          aria-current={inPlayers ? "page" : undefined}
          className={navBtnClass(inPlayers)}
        >
          <SolarPlayersIcon active={inPlayers} size={18} />
          {socialNotifCount > 0 && !inPlayers && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-accent text-on-accent ring-2 ring-(color:--bg-panel) text-[9.5px] font-bold tabular-nums flex items-center justify-center absolute -top-1 -right-1 leading-none">
                {socialNotifCount > 9 ? "9+" : socialNotifCount}
              </span>
            )}
        </button>
      </div>

      {/* Bottom settings & account switcher */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setAccountMenuOpen(false);
            toggleProfileSettings();
          }}
          title={`${t("settings")} (${settingsShortcut})`}
          aria-label={t("settings")}
          aria-current={inSettings ? "page" : undefined}
          className={navBtnClass(inSettings)}
        >
          <SolarSettingsIcon active={inSettings} size={17} />
        </button>

        <button
          ref={accountBtnRef}
          type="button"
          onClick={() => setAccountMenuOpen((v) => !v)}
          aria-expanded={accountMenuOpen}
          aria-label={
            activeAccount ? activeAccount.username : t("accounts")
          }
          title={
            activeAccount
              ? `${activeAccount.username} — ${t("accounts")}`
              : t("noAccount")
          }
          className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer ${
            accountMenuOpen || effectiveMode === "add_account"
              ? "bg-(--bg-selected) border border-(--border-strong)"
              : "bg-white/[0.03] border border-(--border-subtle) hover:bg-white/[0.08] hover:border-(--border-default)"
          }`}
        >
          {activeAccount ? (
            <AccountAvatar
              account={activeAccount}
              size="sm"
              rounded="md"
              className="!w-[26px] !h-[26px] !rounded-[8px]"
            />
          ) : (
            <SolarUserIcon
              active={accountMenuOpen || effectiveMode === "add_account"}
              size={17}
              className="text-(color:--text-secondary)"
            />
          )}
        </button>
      </div>

      {/* Anchored accounts popover */}
      {accountMenuOpen &&
        accountMenuPos &&
        createPortal(
          <div
            ref={accountMenuRef}
            role="dialog"
            aria-label={t("accounts")}
            style={{
              left: accountMenuPos.left,
              bottom: accountMenuPos.bottom,
            }}
            className={`fixed z-50 w-[280px] max-w-[calc(100vw-80px)] p-1.5 ${POPOVER_SURFACE}`}
          >
            <div className="px-2 pt-1 pb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-(color:--text-muted)">
                {t("accounts")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setPanelMode("add_account");
                }}
                className="text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("addAccount")}</span>
              </button>
            </div>

            <div className="max-h-[260px] overflow-y-auto space-y-0.5">
              {accounts.map((acc) => {
                const isConfirming = confirmDeleteAccountId === acc.id;
                const isLast = accounts.length === 1;

                if (isConfirming) {
                  return (
                    <div
                      key={acc.id}
                      className="px-2.5 py-2 rounded-lg bg-red-500/[0.08] border border-red-400/20 space-y-2 view-enter"
                    >
                      <div className="text-[11.5px] text-red-200/95 leading-snug break-words">
                        <span className="font-medium text-white">
                          {acc.username}
                        </span>
                        <span className="text-red-300/75"> — </span>
                        {isLast
                          ? t("confirmRemoveLastAccount")
                          : acc.isActive
                            ? t("confirmRemoveActiveAccount")
                            : t("confirmRemoveAccount")}
                      </div>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          ref={cancelDeleteAccountBtnRef}
                          type="button"
                          onClick={() => setConfirmDeleteAccountId(null)}
                          className="h-6 px-2.5 rounded-md bg-(--bg-control) hover:bg-(--bg-selected) text-[11px] text-(color:--text-secondary) transition-colors cursor-pointer"
                        >
                          {t("cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={removeAccountMutation.isPending}
                          onClick={() => removeAccountMutation.mutate(acc.id)}
                          className="h-6 px-2.5 rounded-md bg-danger hover:bg-danger-hover disabled:opacity-50 text-[11px] font-medium text-white transition-colors cursor-pointer"
                        >
                          {t("delete")}
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={acc.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (!acc.isActive) switchAccountMutation.mutate(acc.id);
                      else setAccountMenuOpen(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (!acc.isActive) switchAccountMutation.mutate(acc.id);
                        else setAccountMenuOpen(false);
                      }
                    }}
                    className={`w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      acc.isActive
                        ? "bg-white/[0.06]"
                        : "hover:bg-(--bg-selected)"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AccountAvatar
                        account={acc}
                        size="sm"
                        rounded="full"
                      />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate leading-tight">
                          {acc.username}
                        </div>
                        <div
                          className={`text-[10.5px] leading-tight mt-0.5 ${
                            acc.kind === "microsoft"
                              ? "text-accent-text/85"
                              : "text-(color:--text-muted)"
                          }`}
                        >
                          {acc.kind === "microsoft"
                            ? t("licensed")
                            : t("offline")}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      {acc.isActive && (
                        <Check className="w-3.5 h-3.5 text-accent-text mr-1 shrink-0" />
                      )}
                      {acc.kind === "microsoft" && (
                        <button
                          type="button"
                          disabled={refreshingAccountId === acc.id}
                          onClick={() => void handleRefreshAccount(acc.id)}
                          title={t("msRefreshSession")}
                          aria-label={t("msRefreshSession")}
                          className="w-6 h-6 rounded-md flex items-center justify-center text-white/38 hover:text-white hover:bg-white/[0.08] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              refreshingAccountId === acc.id
                                ? "animate-spin"
                                : ""
                            }`}
                          />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccountId(acc.id)}
                        title={t("removeAccount")}
                        aria-label={`${t("removeAccount")} ${acc.username}`}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-white/32 hover:text-red-400 hover:bg-red-500/12 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </nav>
  );
}
