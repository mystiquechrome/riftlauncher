import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, KeyRound, Loader2 } from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { useLauncherStore, useT } from "@/app/store";
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { BTN_PRIMARY_SM, INPUT_SM } from "@/shared/ui/ui";

export const CURSEFORGE_API_KEY_QUERY_KEY = ["curseforge-api-key-status"] as const;
export const CURSEFORGE_CONSOLE_URL = "https://console.curseforge.com/";

interface CurseForgeApiKeySetupProps {
  compact?: boolean;
  onConfigured?: () => void;
}

export function CurseForgeApiKeySetup({
  compact = false,
  onConfigured,
}: CurseForgeApiKeySetupProps) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const status = await riftApi.saveCurseForgeApiKey(trimmed);
      queryClient.setQueryData(CURSEFORGE_API_KEY_QUERY_KEY, status);
      void queryClient.invalidateQueries({ queryKey: ["curseforge-search"] });
      void queryClient.invalidateQueries({ queryKey: ["curseforge-modpacks-search"] });
      setApiKey("");
      pushToast(t("cfApiKeySavedToast"));
      onConfigured?.();
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setSaving(false);
    }
  };

  if (compact) {
    return (
      <form
        onSubmit={(e) => void handleSave(e)}
        className="rounded-xl bg-[#f16436]/[0.07] border border-[#f16436]/22 p-3 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CurseForgeMark className="w-3.5 h-3.5 text-[#f16436] shrink-0" />
            <span className="text-[12px] font-medium text-(color:--text-primary)">
              {t("cfApiKeyRequiredTitle")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void riftApi.openUrl(CURSEFORGE_CONSOLE_URL)}
            className="text-[11px] text-[#f16436] light:text-[#c9471d] hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <span>{t("cfApiKeyGetKey")}</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </button>
        </div>
        <p className="text-[11.5px] text-(color:--text-muted) leading-relaxed">
          {t("cfApiKeyRequiredDesc")}
        </p>
        <div className="flex items-center gap-2">
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={t("cfApiKeyPlaceholder")}
            className={`${INPUT_SM} flex-1 min-w-0 font-mono`}
          />
          <button
            type="submit"
            disabled={!apiKey.trim() || saving}
            className={`${BTN_PRIMARY_SM} shrink-0 disabled:opacity-45`}
          >
            {saving && <Loader2 className="w-3 h-3 animate-spin" />}
            <span>{t("save")}</span>
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex-1 min-h-[220px] flex items-center justify-center p-4 view-enter">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-[420px] rounded-2xl bg-(--bg-recessed) border border-(--border-subtle) p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#f16436]/14 border border-[#f16436]/25 flex items-center justify-center text-[#f16436] shrink-0">
            <CurseForgeMark className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-medium text-(color:--text-primary) leading-tight">
              {t("cfApiKeyRequiredTitle")}
            </h3>
            <p className="text-[12px] text-(color:--text-muted) leading-relaxed mt-1">
              {t("cfApiKeyRequiredDesc")}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <KeyRound className="w-3.5 h-3.5 text-(color:--text-muted)/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={t("cfApiKeyPlaceholder")}
              autoFocus
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-black/25 light:bg-(--bg-elevated) border border-(--border-subtle) focus:border-(--border-strong) text-[12.5px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none transition-colors"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void riftApi.openUrl(CURSEFORGE_CONSOLE_URL)}
              className="h-8 px-2.5 rounded-xl bg-ink/[0.045] hover:bg-ink/[0.09] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>{t("cfApiKeyGetKey")}</span>
              <ExternalLink className="w-3 h-3 opacity-65" />
            </button>

            <button
              type="submit"
              disabled={!apiKey.trim() || saving}
              className={`${BTN_PRIMARY_SM} h-8 px-3.5 disabled:opacity-45`}
            >
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{t("cfApiKeySaveBtn")}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
