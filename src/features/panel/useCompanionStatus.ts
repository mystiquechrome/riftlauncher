import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { riftApi } from "@/shared/api/rift";
import { useLauncherStore, useT } from "@/app/store";
import type { CompanionInstanceStatus } from "@/shared/types";

export const COMPANION_OVERVIEW_QUERY_KEY = ["companion-overview"] as const;

const NOTIFIED_SHA_STORAGE_KEY = "rift.companion.notifiedSha256";
const DISMISSED_UPDATE_SHA_PREFIX = "rift.companion.dismissedUpdateSha.";
const DISMISSED_INSTALL_PROMPT_PREFIX = "rift.companion.dismissedInstall.";

export function useCompanionOverview() {
  return useQuery({
    queryKey: COMPANION_OVERVIEW_QUERY_KEY,
    queryFn: () => riftApi.getCompanionOverview(),
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
    staleTime: 5_000,
  });
}

export function useInstanceCompanionStatus(instanceId: string | null | undefined) {
  const overview = useCompanionOverview();
  const status: CompanionInstanceStatus | null =
    instanceId && overview.data ? (overview.data.instances[instanceId] ?? null) : null;
  return {
    ...overview,
    status,
    supportedMcVersions: overview.data?.supportedMcVersions ?? [],
    bundledVersion: overview.data?.bundledVersion ?? null,
    bundledSha256: overview.data?.bundledSha256 ?? null,
  };
}

export function formatCompanionVersionDiff(
  status: CompanionInstanceStatus,
  newBuildLabel: string
): string {
  const installed = status.installedVersion?.trim();
  const bundled = status.bundledVersion?.trim();
  if (installed && bundled && installed !== bundled) {
    return `${installed} → ${bundled}`;
  }
  if (bundled) {
    return `${bundled} · ${newBuildLabel}`;
  }
  return newBuildLabel;
}

export function isCompanionUpdateDismissed(
  instanceId: string,
  bundledSha256: string | null
): boolean {
  if (!bundledSha256) return false;
  try {
    return (
      localStorage.getItem(`${DISMISSED_UPDATE_SHA_PREFIX}${instanceId}`) ===
      bundledSha256
    );
  } catch {
    return false;
  }
}

export function dismissCompanionUpdateForBuild(
  instanceId: string,
  bundledSha256: string | null
) {
  if (!bundledSha256) return;
  try {
    localStorage.setItem(
      `${DISMISSED_UPDATE_SHA_PREFIX}${instanceId}`,
      bundledSha256
    );
  } catch {
    // ignore storage errors
  }
}

export function isCompanionInstallPromptDismissed(instanceId: string): boolean {
  try {
    return (
      localStorage.getItem(`${DISMISSED_INSTALL_PROMPT_PREFIX}${instanceId}`) === "1"
    );
  } catch {
    return false;
  }
}

export function dismissCompanionInstallPrompt(instanceId: string) {
  try {
    localStorage.setItem(`${DISMISSED_INSTALL_PROMPT_PREFIX}${instanceId}`, "1");
  } catch {
    // ignore storage errors
  }
}

export function useCompanionMutations() {
  const queryClient = useQueryClient();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const { t } = useT();

  const invalidateAfterChange = (instanceId?: string) => {
    void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["instances"] });
    if (instanceId) {
      void queryClient.invalidateQueries({
        queryKey: ["instance-mods", instanceId],
      });
    } else {
      void queryClient.invalidateQueries({ queryKey: ["instance-mods"] });
    }
  };

  const installOrUpdateMutation = useMutation({
    mutationFn: (instanceId: string) => riftApi.installOrUpdateCompanion(instanceId),
    onSuccess: (res, instanceId) => {
      invalidateAfterChange(instanceId);
      if (res.wasUpdate) {
        pushToast(t("companionUpdatedToast"));
      } else if (res.fabricApiError) {
        pushToast(t("companionFapiWarnToast"), "error");
      } else if (res.fabricApiInstalled) {
        pushToast(t("companionInstalledWithFapiToast"));
      } else {
        pushToast(t("companionInstalledToast"));
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const updateAllMutation = useMutation({
    mutationFn: () => riftApi.updateAllOutdatedCompanions(),
    onSuccess: (res) => {
      invalidateAfterChange();
      if (res.updated.length > 0) {
        pushToast(`${t("companionUpdatedAllToast")} ${res.updated.length}`);
      }
      if (res.failed.length > 0) {
        pushToast(res.failed[0].error, "error");
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const removeMutation = useMutation({
    mutationFn: (instanceId: string) => riftApi.removeCompanion(instanceId),
    onSuccess: (_res, instanceId) => {
      invalidateAfterChange(instanceId);
      pushToast(t("companionRemovedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  return {
    installOrUpdateMutation,
    updateAllMutation,
    removeMutation,
  };
}

/**
 * Watches bundled Companion JAR SHA-256 globally; whenever a newer build is detected
 * while one or more instances have an outdated Companion installed, pushes a single
 * non-intrusive toast/notification for that build.
 */
export function useCompanionUpdateNotifier() {
  const { data: overview } = useCompanionOverview();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const { t } = useT();
  const lastAlertedRef = useRef<string | null>(null);

  useEffect(() => {
    const sha = overview?.bundledSha256;
    const outdatedCount = overview?.outdatedInstanceIds.length ?? 0;
    if (!sha || outdatedCount === 0) return;

    if (lastAlertedRef.current === sha) return;
    try {
      const saved = localStorage.getItem(NOTIFIED_SHA_STORAGE_KEY);
      if (saved === sha) {
        lastAlertedRef.current = sha;
        return;
      }
      localStorage.setItem(NOTIFIED_SHA_STORAGE_KEY, sha);
    } catch {
      // ignore storage errors
    }
    lastAlertedRef.current = sha;

    pushToast(
      `${t("companionUpdateBannerTitle")} (${outdatedCount})`,
      "neutral"
    );
  }, [overview?.bundledSha256, overview?.outdatedInstanceIds.length, pushToast, t]);
}
