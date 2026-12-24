import { Download, Gamepad2, Square } from "@/shared/ui/icons";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import type { Instance } from "@/shared/types";
import { useUpdaterStore } from "@/shared/updater/updaterStore";
import { useLauncherStore, useT } from "./store";
import { stopInstanceSession } from "./launch";

interface Transfer {
  id: string;
  title: string;
  detail: string;
  progress: number | null;
  open: () => void;
}

export function TitlebarDownloads({ instances, open, onToggle }: {
  instances: Instance[];
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useT();
  const imports = useLauncherStore((s) => s.modpackImports);
  const installs = useLauncherStore((s) => s.modInstalls);
  const java = useLauncherStore((s) => s.javaInstallProgress);
  const sessions = useLauncherStore((s) => s.sessions);
  const update = useUpdaterStore((s) => s.status);
  const bytes = useUpdaterStore((s) => s.downloadedBytes);
  const total = useUpdaterStore((s) => s.totalBytes);
  const store = useLauncherStore.getState();
  const tasks: Transfer[] = [];
  const running = Object.values(sessions).filter((s) => s.status === "running");

  for (const job of Object.values(imports)) {
    const p = job.progress;
    tasks.push({
      id: job.importId,
      title: job.title,
      detail: job.cancelling ? t("importCancelling") : p.currentFile || t("modpackInstalling"),
      progress: p.progress,
      open: () => store.selectModpackImport(job.importId),
    });
  }
  for (const instance of instances) {
    for (const [id, item] of Object.entries(installs[instance.id] ?? {})) {
      if (!item) continue;
      tasks.push({
        id: instance.id + "/" + id,
        title: item.title,
        detail: item.progress.dependency || instance.name,
        progress: item.progress.progress,
        open: () => store.selectInstance(instance.id),
      });
    }
  }
  if (java) {
    tasks.push({
      id: "java", title: "Java " + java.major, detail: java.stage, progress: java.progress,
      open: () => {
        store.setPanelMode("profile_settings");
        useLauncherStore.setState({ searchTarget: { view: "settings", value: "javaManagerTitle" } });
      },
    });
  }
  for (const session of Object.values(sessions)) {
    if (session.status !== "preparing") continue;
    tasks.push({
      id: session.instanceId, title: session.instanceName,
      detail: session.currentFile || t("preparing"), progress: session.progress,
      open: () => store.openConsole(session.instanceId),
    });
  }
  if (update === "downloading" || update === "installing") {
    tasks.push({
      id: "rift", title: "Rift",
      detail: t(update === "installing" ? "updateInstalling" : "updateDownloading"),
      progress: total ? 100 * bytes / total : null,
      open: () => store.setNotificationCenterOpen(true),
    });
  }
  const average = tasks.reduce((sum, task) => sum + (task.progress ?? 0), 0) / (tasks.length || 1);
  const label = t("activeDownloads");
  return (
    <div className="relative" data-titlebar-tool="downloads">
      <button type="button" className="titlebar-button" aria-label={label} title={label}
        aria-expanded={open} onClick={onToggle}>
        <Download size={tasks.length ? 14 : 18} />
        {tasks.length > 0 && (
          <svg className="absolute size-[23px] -rotate-90" viewBox="0 0 24 24" fill="none" aria-hidden>
            <circle cx="12" cy="12" r="11" stroke="var(--border-strong)" strokeWidth="1.5" />
            <circle cx="12" cy="12" r="11" stroke="var(--tone-info)" strokeWidth="1.5"
              strokeLinecap="round" pathLength="100" strokeDasharray={Math.max(4, Math.min(100, average)) + " 100"} />
          </svg>
        )}
        {!!running.length && <span className="titlebar-dot bg-tone-success" />}
      </button>
      {open && (
        <div className="titlebar-popover popover-enter absolute -right-9 w-[305px] p-2" role="dialog" aria-label={label}>
          <h2 className="px-2 py-1 text-[13px] font-semibold">{label}</h2>
          {!tasks.length && <p className="px-2 py-4 text-center text-(color:--text-muted)">{t("downloadsEmpty")}</p>}
          {tasks.map((task) => (
            <button type="button" key={task.id} className="w-full p-2 rounded-lg text-left hover:bg-ink/5 cursor-pointer"
              onClick={() => { onToggle(); task.open(); }}>
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{task.title}</span>
                {task.progress !== null && <span className="tabular-nums">{Math.round(task.progress)}%</span>}
              </span>
              <span className="block truncate text-[11px] text-(color:--text-muted)">{task.detail}</span>
              <progress max={100} value={task.progress ?? undefined} className="mt-1.5 block h-1 w-full accent-tone-info" />
            </button>
          ))}
          {running.length > 0 && (
            <h2 className="px-2 pt-2 pb-1 text-[13px] font-semibold border-t border-(--border-subtle)">
              {t("runningInstances")}
            </h2>
          )}
          {running.map((session) => (
            <div key={session.instanceId} className="flex items-center gap-1">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 p-2 rounded-lg hover:bg-ink/5 cursor-pointer"
                onClick={() => { onToggle(); store.openConsole(session.instanceId); }}>
                <Gamepad2 size={18} className="text-tone-success shrink-0" />
                <span className="truncate">{session.instanceName}</span>
                <span className="ml-auto text-(color:--text-muted)">{t("console")}</span>
              </button>
              <ConfirmMorphIconButton title={t("stop")} confirmTitle={t("confirmStopShort")}
                icon={<Square size={14} />} onConfirm={() => stopInstanceSession(session.instanceId)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
