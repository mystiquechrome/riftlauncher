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
import { Check, Plus, RefreshCw, Trash2, X } from "@/shared/ui/icons";
import { SolarUserIcon } from "@/shared/ui/SolarMenuIcons";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";

interface AccountSwitcherProps {
  accounts: Account[];
  activeAccount: Account | null;
  open: boolean;
  addingAccount: boolean;
  railRef: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  onAddAccount: () => void;
}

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
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const cancelDeleteButtonRef = useRef<HTMLButtonElement>(null);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);
  const [refreshingAccountId, setRefreshingAccountId] = useState<string | null>(null);

  const closeMenu = () => {
    if (contentRef.current?.contains(document.activeElement)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    onOpenChange(false);
  };

  const switchAccount = useMutation({
    mutationFn: riftApi.setActiveAccount,
    onSuccess: (updated) => {
      queryClient.setQueryData(["accounts"], updated);
      closeMenu();
      const next = updated.find((account) => account.isActive);
      if (next) pushToast(`${t("msSignedInAs")} ${next.username}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const removeAccount = useMutation({
    mutationFn: riftApi.deleteAccount,
    onSuccess: (updated) => {
      if (contentRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      setConfirmDeleteAccountId(null);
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

  const confirmingAccount = open
    ? accounts.find((account) => account.id === confirmDeleteAccountId)
    : undefined;
  const confirmationId = confirmingAccount?.id;
  const accountChangePending = removeAccount.isPending || switchAccount.isPending;

  const cancelRemove = () => {
    setConfirmDeleteAccountId(null);
    deleteButtonRef.current?.focus({ preventScroll: true });
  };

  const confirmRemove = () => {
    if (confirmingAccount && !accountChangePending) {
      removeAccount.mutate(confirmingAccount.id);
    }
  };

  useConfirmShortcuts({
    active: Boolean(confirmingAccount),
    isModal: true,
    cancelRef: cancelDeleteButtonRef,
    onConfirm: confirmRemove,
    onCancel: cancelRemove,
  });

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
      surface.style.setProperty("--account-card-width", `${Math.min(288, maxWidth)}px`);
      surface.style.setProperty("--account-card-max-height", `${maxHeight}px`);
      // Measure the capped content. The surface changes height independently as it animates.
      surface.style.setProperty("--account-card-height", `${content.offsetHeight + 2}px`);
    };

    resizeCard();
    const observer = new ResizeObserver(resizeCard);
    observer.observe(rail);
    observer.observe(content);
    window.addEventListener("resize", resizeCard);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resizeCard);
    };
  }, [open, railRef]);

  useLayoutEffect(() => {
    if (confirmationId) cancelDeleteButtonRef.current?.focus();
  }, [confirmationId]);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteAccountId(null);
      return;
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
      <span className={`mt-0.5 block truncate text-[10.5px] leading-tight ${account.kind === "microsoft" ? "text-accent-text/85" : "text-(color:--text-muted)"}`}>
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
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-white/45 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${refreshingAccountId === account.id ? "animate-spin" : ""}`} />
        </button>
      )}
      <button
        type="button"
        disabled={accountChangePending}
        onClick={(event) => {
          deleteButtonRef.current = event.currentTarget;
          setConfirmDeleteAccountId(account.id);
        }}
        title={t("removeAccount")}
        aria-label={`${t("removeAccount")} ${account.username}`}
        className="flex size-6 cursor-pointer items-center justify-center rounded-md text-white/40 transition-colors hover:bg-red-500/12 hover:text-red-400 disabled:opacity-50"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );

  const renderConfirmation = (account: Account) => (
    <div className="space-y-2 rounded-lg border border-red-400/20 bg-red-500/[0.08] px-2.5 py-2">
      <div className="break-words text-[11.5px] leading-snug text-red-200/95">
        <span className="font-medium text-white">{account.username}</span>
        <span className="text-red-300/75"> — </span>
        {t(accounts.length === 1
          ? "confirmRemoveLastAccount"
          : account.id === activeAccount?.id
            ? "confirmRemoveActiveAccount"
            : "confirmRemoveAccount")}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          ref={cancelDeleteButtonRef}
          type="button"
          onClick={cancelRemove}
          className="h-6 cursor-pointer rounded-md bg-(--bg-control) px-2.5 text-[11px] text-(color:--text-secondary) transition-colors hover:bg-(--bg-selected)"
        >
          {t("cancel")}
        </button>
        <button
          type="button"
          disabled={accountChangePending}
          onClick={confirmRemove}
          className="h-6 cursor-pointer rounded-md bg-danger px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-danger-hover disabled:opacity-50"
        >
          {t("delete")}
        </button>
      </div>
    </div>
  );

  const otherAccounts = accounts.filter((account) => account.id !== activeAccount?.id);

  return (
    <div ref={anchorRef} className="account-switcher" data-open={open} data-adding={addingAccount}>
      <div
        ref={surfaceRef}
        className="account-switcher-surface"
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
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
          {activeAccount ? (
            <AccountAvatar
              account={activeAccount}
              size="sm"
              rounded="md"
              className="!size-[26px] !rounded-[8px]"
            />
          ) : (
            <SolarUserIcon active={open || addingAccount} size={17} className="text-(color:--text-secondary)" />
          )}
        </button>

        <div
          ref={contentRef}
          id={menuId}
          role="group"
          aria-label={t("accounts")}
          inert={!open}
          className="account-switcher-content"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-(--border-subtle) py-0.5 pl-2.5 pr-1.5">
            <span className="text-[12.5px] font-medium text-(color:--text-primary)">{t("accounts")}</span>
            <button
              type="button"
              onClick={closeMenu}
              aria-label={t("close")}
              title={t("close")}
              className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-(color:--text-muted) transition-colors hover:bg-(--bg-selected) hover:text-(color:--text-primary)"
            >
              <X className="size-3.5" />
            </button>
          </div>
          {(otherAccounts.length > 0 || confirmingAccount) && (
            <div className="account-switcher-list space-y-0.5">
              {otherAccounts.map((account) => (
                <div key={account.id}>
                  <div className="flex items-center gap-1 rounded-lg pr-1 hover:bg-(--bg-selected)">
                    <button
                      type="button"
                      disabled={accountChangePending || Boolean(confirmingAccount)}
                      onClick={() => switchAccount.mutate(account.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 disabled:opacity-60"
                    >
                      <AccountAvatar account={account} size="sm" rounded="md" className="shrink-0" />
                      {renderAccountIdentity(account)}
                    </button>
                    {renderAccountActions(account)}
                  </div>
                  {confirmationId === account.id && renderConfirmation(account)}
                </div>
              ))}
              {activeAccount && confirmationId === activeAccount.id && renderConfirmation(activeAccount)}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              closeMenu();
              onAddAccount();
            }}
            className="mx-1.5 flex min-h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[12px] text-(color:--text-secondary) transition-colors hover:bg-(--bg-selected) hover:text-(color:--text-primary)"
          >
            <Plus className="size-3.5 shrink-0 text-accent-text" />
            <span>{t("addAccount")}</span>
          </button>
          {activeAccount && (
            <div role="group" aria-label={t("activeAccount")} className="account-switcher-current">
              {renderAccountIdentity(activeAccount)}
              <div className="ml-auto flex shrink-0 items-center gap-0.5">
                <Check className="mr-0.5 size-3.5 text-accent-text" aria-hidden="true" />
                {renderAccountActions(activeAccount)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
