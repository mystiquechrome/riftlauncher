import { prefersReducedMotion } from "@/shared/motion";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLauncherStore, useT } from "@/app/store";
import { riftApi } from "@/shared/api/rift";
import type { Account } from "@/shared/types";
import { AccountAvatar } from "@/shared/ui/AccountAvatar";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import { Check, Plus, RefreshCw, Trash2, X } from "@/shared/ui/icons";
import { SolarUserIcon } from "@/shared/ui/SolarMenuIcons";
import {
  getFixedAnchorRect,
  getFixedViewportSize,
  subscribeZoomFrame,
} from "@/shared/zoom";

interface AccountSwitcherProps {
  accounts: Account[];
  activeAccount: Account | null;
  open: boolean;
  addingAccount: boolean;
  railRef: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  onAddAccount: () => void;
}

interface ClosingSnapshot {
  otherAccounts: Account[];
  activeAccount: Account | null;
  switchingToId: string | null;
}

const CARD_WIDTH = 284;
const CLOSE_DURATION_MS = 160;
const MORPH_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

export function AccountSwitcher({
  accounts,
  activeAccount,
  open,
  addingAccount,
  railRef,
  onOpenChange,
  onAddAccount,
}: AccountSwitcherProps) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();
  const menuId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const avatarRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingSwitchOriginRef = useRef<{ accountId: string; dx: number; dy: number } | null>(null);
  const pendingGlideRef = useRef<{ dx: number; dy: number } | null>(null);
  const triggerAnimRef = useRef<Animation | null>(null);
  const closeCleanupTimerRef = useRef<number | null>(null);
  const [refreshingAccountId, setRefreshingAccountId] = useState<string | null>(null);
  const [closingSnapshot, setClosingSnapshot] = useState<ClosingSnapshot | null>(null);

  const closeMenu = () => {
    if (contentRef.current?.contains(document.activeElement)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    onOpenChange(false);
  };

  const switchAccount = useMutation({
    mutationFn: riftApi.setActiveAccount,
    onSuccess: (updated) => {
      const origin = pendingSwitchOriginRef.current;
      pendingSwitchOriginRef.current = null;
      setClosingSnapshot({
        otherAccounts: accounts.filter((account) => account.id !== activeAccount?.id),
        activeAccount,
        switchingToId: origin?.accountId ?? null,
      });
      pendingGlideRef.current = origin ? { dx: origin.dx, dy: origin.dy } : null;
      queryClient.setQueryData(["accounts"], updated);
      closeMenu();
      const next = updated.find((account) => account.isActive);
      if (next) pushToast(`${t("msSignedInAs")} ${next.username}`);
    },
    onError: (err) => {
      pendingSwitchOriginRef.current = null;
      pushToast(err, "error");
    },
  });

  const handleSelectAccount = (account: Account) => {
    if (accountChangePending) return;
    const avatarEl = avatarRefs.current.get(account.id);
    const surfaceEl = surfaceRef.current;
    if (avatarEl && surfaceEl) {
      const avatarRect = getFixedAnchorRect(avatarEl);
      const surfaceRect = getFixedAnchorRect(surfaceEl);
      const targetCenterX = surfaceRect.left + 18;
      const targetCenterY = surfaceRect.bottom - 18;
      const sourceCenterX = avatarRect.left + avatarRect.width / 2;
      const sourceCenterY = avatarRect.top + avatarRect.height / 2;
      const maxUpward = Math.max(0, surfaceRect.height - 36);
      const dx = sourceCenterX - targetCenterX;
      const dy = Math.max(-maxUpward, Math.min(0, sourceCenterY - targetCenterY));
      pendingSwitchOriginRef.current = { accountId: account.id, dx, dy };
    } else {
      pendingSwitchOriginRef.current = null;
    }
    switchAccount.mutate(account.id);
  };

  const removeAccount = useMutation({
    mutationFn: riftApi.deleteAccount,
    onSuccess: (updated) => {
      if (contentRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      queryClient.setQueryData(["accounts"], updated);
      if (updated.length === 0) onOpenChange(false);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleRefreshAccount = async (id: string) => {
    if (refreshingAccountId) return;
    setRefreshingAccountId(id);
    try {
      await riftApi.refreshMicrosoftAccount(id);
      await queryClient.invalidateQueries({ queryKey: ["accounts"] });
      pushToast(t("msSessionRefreshed"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setRefreshingAccountId(null);
    }
  };

  const accountChangePending = removeAccount.isPending || switchAccount.isPending;

  useLayoutEffect(() => {
    if (!open) return;
    const rail = railRef.current;
    const anchor = anchorRef.current;
    const surface = surfaceRef.current;
    const content = contentRef.current;
    if (!rail || !anchor || !surface || !content) return;

    const resizeCard = () => {
      const { left, bottom, width, height } = getFixedAnchorRect(anchor);
      const { top } = getFixedAnchorRect(rail);
      const { width: viewportWidth } = getFixedViewportSize();
      const maxWidth = Math.max(width, Math.floor(viewportWidth - left - 12));
      const maxHeight = Math.max(height, Math.floor(bottom - top - 8));
      surface.style.setProperty("--account-card-width", `${Math.min(CARD_WIDTH, maxWidth)}px`);
      surface.style.setProperty("--account-card-max-height", `${maxHeight}px`);
      // Measure the capped content. The surface changes height independently as it animates.
      surface.style.setProperty("--account-card-height", `${content.offsetHeight + 2}px`);
    };

    resizeCard();
    const observer = new ResizeObserver(resizeCard);
    observer.observe(rail);
    observer.observe(content);
    window.addEventListener("resize", resizeCard);
    const unsubZoom = subscribeZoomFrame(resizeCard);
    return () => {
      observer.disconnect();
      unsubZoom();
      window.removeEventListener("resize", resizeCard);
    };
  }, [open, railRef]);

  useLayoutEffect(() => {
    if (open) {
      triggerAnimRef.current?.cancel();
      triggerAnimRef.current = null;
      pendingGlideRef.current = null;
      return;
    }
    const glide = pendingGlideRef.current;
    const trigger = triggerRef.current;
    if (!glide || !trigger) return;
    pendingGlideRef.current = null;
    if (prefersReducedMotion()) return;

    triggerAnimRef.current?.cancel();
    const anim = trigger.animate(
      [
        { transform: `translate3d(${glide.dx}px, ${glide.dy}px, 0)` },
        { transform: "translate3d(0px, 0px, 0)" },
      ],
      {
        duration: CLOSE_DURATION_MS,
        easing: MORPH_EASE,
      }
    );
    triggerAnimRef.current = anim;
    anim.onfinish = () => {
      if (triggerAnimRef.current === anim) triggerAnimRef.current = null;
    };
    anim.oncancel = () => {
      if (triggerAnimRef.current === anim) triggerAnimRef.current = null;
    };
  }, [open, activeAccount?.id]);

  useEffect(() => {
    return () => {
      triggerAnimRef.current?.cancel();
      triggerAnimRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (closeCleanupTimerRef.current !== null) {
      window.clearTimeout(closeCleanupTimerRef.current);
      closeCleanupTimerRef.current = null;
    }
    if (open) {
      setClosingSnapshot(null);
    } else {
      closeCleanupTimerRef.current = window.setTimeout(() => {
        closeCleanupTimerRef.current = null;
        setClosingSnapshot(null);
      }, CLOSE_DURATION_MS + 25);
      return () => {
        if (closeCleanupTimerRef.current !== null) {
          window.clearTimeout(closeCleanupTimerRef.current);
          closeCleanupTimerRef.current = null;
        }
      };
    }

    const onOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !surfaceRef.current?.contains(event.target)) {
        onOpenChange(false);
      }
    };
    window.addEventListener("pointerdown", onOutsidePointerDown);
    return () => window.removeEventListener("pointerdown", onOutsidePointerDown);
  }, [open, onOpenChange]);

  const renderAccountIdentity = (account: Account) => (
    <span className="min-w-0 text-left">
      <span className="block truncate text-[12.5px] font-medium leading-tight text-(color:--text-primary)">
        {account.username}
      </span>
      <span className={`mt-0.5 block truncate text-[10.5px] leading-tight ${account.kind === "microsoft" ? "text-tone-success" : "text-(color:--text-muted)"}`}>
        {t(account.kind === "microsoft" ? "licensed" : "offline")}
      </span>
    </span>
  );

  const renderAccountActions = (account: Account) => (
    <div className="flex shrink-0 items-center gap-0.5">
      {account.kind === "microsoft" && (
        <button
          type="button"
          disabled={refreshingAccountId !== null || accountChangePending}
          onClick={() => void handleRefreshAccount(account.id)}
          title={t("msRefreshSession")}
          aria-label={t("msRefreshSession")}
          className="flex size-6 cursor-pointer items-center justify-center rounded-[7px] text-(color:--text-muted) transition-colors hover:bg-ink/[0.08] hover:text-(color:--text-primary) disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${refreshingAccountId === account.id ? "animate-spin" : ""}`} />
        </button>
      )}
      <ConfirmMorphIconButton
        onConfirm={() => {
          if (!accountChangePending) removeAccount.mutate(account.id);
        }}
        disabled={accountChangePending}
        title={t("removeAccount")}
        confirmTitle={t(
          accounts.length === 1
            ? "confirmRemoveLastAccount"
            : account.id === activeAccount?.id
              ? "confirmRemoveActiveAccount"
              : "confirmRemoveAccount"
        )}
        icon={<Trash2 className="size-3.5" />}
        sizeClass="size-6 rounded-[7px]"
        className="text-(color:--text-muted)/80 hover:bg-red-500/12 hover:text-tone-danger-icon"
        confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 scale-[1.04]"
      />
    </div>
  );

  const otherAccounts = accounts.filter((account) => account.id !== activeAccount?.id);
  const displayOtherAccounts = !open && closingSnapshot ? closingSnapshot.otherAccounts : otherAccounts;
  const displayActiveAccount = !open && closingSnapshot ? closingSnapshot.activeAccount : activeAccount;
  const switchingToId = !open && closingSnapshot ? closingSnapshot.switchingToId : null;

  return (
    <div
      ref={anchorRef}
      className="account-switcher"
      style={{ "--account-close-duration": `${CLOSE_DURATION_MS}ms` } as React.CSSProperties}
      data-open={open}
      data-adding={addingAccount}
      data-has-active={Boolean(activeAccount)}
    >
      <div
        ref={surfaceRef}
        className="account-switcher-surface"
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
            if (document.querySelector('[data-armed="true"]')) return;
            event.stopPropagation();
            closeMenu();
          }
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-controls={menuId}
          aria-expanded={open}
          aria-label={activeAccount ? `${t("accounts")} · ${activeAccount.username}` : t("accounts")}
          title={activeAccount ? `${activeAccount.username} — ${t("accounts")}` : t("noAccount")}
          className="account-switcher-trigger"
        >
          <span className="account-switcher-trigger-visual">
            {activeAccount ? (
              <AccountAvatar
                account={activeAccount}
                size="sm"
                rounded="md"
                className="!size-[28px] !rounded-[5px]"
              />
            ) : (
              <SolarUserIcon active={open || addingAccount} size={17} className="text-(color:--text-secondary)" />
            )}
          </span>
        </button>

        <div
          ref={contentRef}
          id={menuId}
          role="group"
          aria-label={t("accounts")}
          inert={!open}
          className="account-switcher-content"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-(--border-subtle) py-1.5 pl-3 pr-1.5">
            <span className="text-[12.5px] font-medium text-(color:--text-primary)">{t("accounts")}</span>
            <button
              type="button"
              onClick={closeMenu}
              aria-label={t("close")}
              title={t("close")}
              className="flex size-7 cursor-pointer items-center justify-center rounded-[9px] text-(color:--text-muted) transition-colors hover:bg-(--bg-selected) hover:text-(color:--text-primary)"
            >
              <X className="size-3.5" />
            </button>
          </div>
          {displayOtherAccounts.length > 0 && (
            <div className="account-switcher-list space-y-0.5">
              {displayOtherAccounts.map((account) => (
                <div key={account.id}>
                  <div
                    className={`flex items-center gap-1 rounded-[9px] pr-1 transition-colors ${
                      switchingToId === account.id ? "bg-(--bg-selected)" : "hover:bg-(--bg-selected)"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={accountChangePending}
                      onClick={() => handleSelectAccount(account)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-1.5 disabled:opacity-60"
                    >
                      <span
                        ref={(el) => {
                          if (el) avatarRefs.current.set(account.id, el);
                          else avatarRefs.current.delete(account.id);
                        }}
                        className={`shrink-0 ${switchingToId === account.id ? "opacity-0" : ""}`}
                      >
                        <AccountAvatar account={account} size="sm" rounded="md" className="!size-[28px] !rounded-[5px]" />
                      </span>
                      {renderAccountIdentity(account)}
                    </button>
                    {renderAccountActions(account)}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="shrink-0 px-1.5 py-1">
            <button
              type="button"
              onClick={() => {
                closeMenu();
                onAddAccount();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left text-[12px] text-(color:--text-secondary) transition-colors hover:bg-(--bg-selected) hover:text-(color:--text-primary)"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-[5px] border border-dashed border-(--border-default) bg-ink/[0.03] text-accent-text">
                <Plus className="size-3.5" />
              </span>
              <span>{t("addAccount")}</span>
            </button>
          </div>
          {displayActiveAccount && (
            <div role="group" aria-label={t("activeAccount")} className="account-switcher-current">
              {!open && closingSnapshot && (
                <span className="account-switcher-current-ghost-avatar" aria-hidden="true">
                  <AccountAvatar
                    account={displayActiveAccount}
                    size="sm"
                    rounded="md"
                    className="!size-[28px] !rounded-[5px]"
                  />
                </span>
              )}
              <button
                type="button"
                tabIndex={-1}
                onClick={closeMenu}
                className="flex min-w-0 flex-1 cursor-pointer items-center text-left"
              >
                {renderAccountIdentity(displayActiveAccount)}
              </button>
              <div className="ml-auto flex shrink-0 items-center gap-0.5">
                <Check className="mr-0.5 size-3.5 text-accent-text" aria-hidden="true" />
                {renderAccountActions(displayActiveAccount)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
