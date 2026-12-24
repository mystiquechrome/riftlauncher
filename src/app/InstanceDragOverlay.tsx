import { createPortal } from "react-dom";
import { Loader2, Star, Upload } from "@/shared/ui/icons";
import { isTauriRuntime } from "@/shared/api/rift";
import { useT } from "@/app/store";
import {
  registerInstanceDragGhost,
  useInstanceDragStore,
} from "@/app/instanceDrag";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";

export function InstanceDragOverlay() {
  const { t } = useT();
  const draggingInstance = useInstanceDragStore((s) => s.draggingInstance);
  const dragCardWidth = useInstanceDragStore((s) => s.dragCardWidth);
  const hoverTarget = useInstanceDragStore((s) => s.hoverTarget);
  const preparingExport = useInstanceDragStore((s) => s.preparingExport);
  const pendingShareModalInstance = useInstanceDragStore(
    (s) => s.pendingShareModalInstance
  );
  const closePendingShareModal = useInstanceDragStore(
    (s) => s.closePendingShareModal
  );

  const hintLabel = (() => {
    if (!draggingInstance) return null;
    if (hoverTarget.kind === "outside_export" || preparingExport) {
      return t("dragExportPreparing");
    }
    if (hoverTarget.kind === "nav_players") {
      return t("dragOpenFriends");
    }
    if (hoverTarget.kind === "nav_instances") {
      return t("dragOpenInstances");
    }
    if (
      hoverTarget.kind === "friend_row" ||
      hoverTarget.kind === "friend_profile"
    ) {
      return `${t("dragDropToFriend")} ${hoverTarget.username}`;
    }
    if (hoverTarget.kind === "chat_panel") {
      return t("dragDropToChat");
    }
    if (hoverTarget.kind === "none" && isTauriRuntime()) {
      return t("dragExportHint");
    }
    return null;
  })();

  const isActionTarget =
    hoverTarget.kind === "nav_players" ||
    hoverTarget.kind === "friend_row" ||
    hoverTarget.kind === "chat_panel" ||
    hoverTarget.kind === "friend_profile" ||
    hoverTarget.kind === "outside_export";

  return (
    <>
      {draggingInstance &&
        createPortal(
          <div
            ref={registerInstanceDragGhost}
            aria-hidden="true"
            style={{ width: `${dragCardWidth}px` }}
            className="pointer-events-none fixed left-0 top-0 z-[120] will-change-transform select-none"
          >
            <div
              className={`h-[54px] px-2.5 rounded-xl flex items-center gap-2.5 bg-(--bg-elevated)/95 backdrop-blur-md border shadow-(--shadow-floating) transition-[border-color,transform] duration-150 ${
                isActionTarget
                  ? "border-accent/65 scale-[1.02]"
                  : "border-(--border-strong) scale-[1.015]"
              }`}
            >
              <div className="shrink-0">
                <InstanceAvatar instance={draggingInstance} size="sm" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium text-(color:--text-primary) truncate leading-tight">
                    {draggingInstance.name}
                  </span>
                  {draggingInstance.isFavorite && (
                    <Star className="w-2.5 h-2.5 text-tone-warn-icon/85 fill-tone-warn-icon/85 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
                  {!draggingInstance.name.includes(draggingInstance.mcVersion)
                    ? `${draggingInstance.mcVersion} · ${LOADER_VISUALS[draggingInstance.loader].label}`
                    : LOADER_VISUALS[draggingInstance.loader].label}
                </div>
              </div>
            </div>

            {hintLabel && (
              <div className="mt-1.5 flex justify-center">
                <div
                  className={`inline-flex items-center gap-1.5 max-w-[260px] px-2.5 py-1 rounded-full text-[11px] font-medium shadow-(--shadow-floating) border backdrop-blur-md truncate ${
                    isActionTarget
                      ? "bg-accent text-on-accent border-transparent"
                      : "bg-(--bg-menu)/95 text-(color:--text-secondary) border-(--border-default)"
                  }`}
                >
                  {preparingExport ? (
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  ) : hoverTarget.kind === "none" ? (
                    <Upload className="w-3 h-3 shrink-0 opacity-80" />
                  ) : null}
                  <span className="truncate">{hintLabel}</span>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}

      {pendingShareModalInstance && (
        <ShareToFriendModal
          localInstance={pendingShareModalInstance}
          title={pendingShareModalInstance.name}
          onClose={closePendingShareModal}
        />
      )}
    </>
  );
}
