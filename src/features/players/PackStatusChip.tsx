import { Check, EyeOff, Globe, RefreshCw, UserCheck, Users } from "@/shared/ui/icons";
import { useT } from "@/app/store";
import type { SharedModpack } from "@/features/players/types";

interface PackStatusChipProps {
  pack: SharedModpack;
  isOwnPack?: boolean;
}

export function PackStatusChip({ pack, isOwnPack }: PackStatusChipProps) {
  const { t } = useT();
  const own = isOwnPack ?? pack.ownerId === "me";

  if (own) {
    const VisIcon =
      pack.visibility === "public"
        ? Globe
        : pack.visibility === "selected"
          ? UserCheck
          : pack.visibility === "friends"
            ? Users
            : EyeOff;
    return (
      <span className="h-5 px-2 rounded-md bg-ink/[0.06] text-[10.5px] text-(color:--text-secondary) inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
        <VisIcon className="w-2.5 h-2.5 shrink-0" />
        <span>
          {pack.visibility === "public"
            ? t("playersPackVisibilityPublic")
            : pack.visibility === "selected"
              ? `${t("playersPackVisibilitySelected")} · ${pack.allowedFriendIds?.length ?? 0}`
              : pack.visibility === "friends"
                ? t("playersPackVisibilityFriends")
                : t("playersPackVisibilityPrivate")}
        </span>
      </span>
    );
  }

  const isSynced = Boolean(pack.syncedLocalInstanceId && pack.syncEnabled);
  const hasUpdate =
    isSynced &&
    Boolean(pack.syncedRevision && pack.syncedRevision !== pack.revision);

  if (hasUpdate) {
    return (
      <span className="h-5 px-2 rounded-md bg-tone-info/14 text-[10.5px] font-medium text-tone-info inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
        <RefreshCw className="w-2.5 h-2.5 shrink-0" />
        <span className="font-mono">v{pack.revision}</span>
      </span>
    );
  }
  if (isSynced) {
    return (
      <span className="h-5 px-2 rounded-md bg-emerald-500/12 text-[10.5px] font-medium text-tone-success inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
        <Check className="w-2.5 h-2.5 shrink-0" />
        <span>{t("playersPackSynced")}</span>
      </span>
    );
  }
  if (pack.syncedLocalInstanceId) {
    return (
      <span className="h-5 px-2 rounded-md bg-ink/[0.06] text-[10.5px] text-(color:--text-secondary) inline-flex items-center shrink-0 whitespace-nowrap">
        {t("playersPackCopyInstalled")}
      </span>
    );
  }
  return (
    <span className="h-5 px-2 rounded-md bg-ink/[0.05] text-[10.5px] font-mono text-(color:--text-muted) inline-flex items-center shrink-0 whitespace-nowrap">
      v{pack.revision}
    </span>
  );
}
