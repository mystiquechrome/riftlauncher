import { useLauncherStore, useT, type CatalogContentKind } from "@/app/store";
import type { TranslationKey } from "@/shared/i18n";
import { Globe, Image, Package, Sparkles } from "@/shared/ui/icons";
import { SEGMENT_TRACK, segmentTabClass } from "@/shared/ui/ui";

const TABS = [
  { id: "mod", label: "tabMods", icon: Package },
  { id: "resourcepack", label: "tabResourcepacks", icon: Image },
  { id: "shader", label: "tabShaders", icon: Sparkles },
  { id: "world", label: "catalogTitleWorlds", icon: Globe },
] as const satisfies readonly {
  id: CatalogContentKind;
  label: TranslationKey;
  icon: typeof Package;
}[];

export function CatalogKindSwitcher({ vanilla }: { vanilla: boolean }) {
  const { t } = useT();
  const catalogKind = useLauncherStore((s) => s.catalogKind);
  const catalogSource = useLauncherStore((s) => s.catalogSource);
  const openContentCatalog = useLauncherStore((s) => s.openContentCatalog);
  const activeIconColor =
    catalogKind !== "world" && catalogSource === "curseforge"
      ? "text-[#f16436] light:text-[#d94d20]"
      : "text-[#1bd96a] light:text-[#0f9d4c]";

  return (
    <div className={`${SEGMENT_TRACK} max-w-full flex-wrap`}>
      {TABS.slice(vanilla ? 1 : 0).map(({ id, label, icon: Icon }) => {
        const active = catalogKind === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => openContentCatalog(id)}
            className={`${segmentTabClass(active, "sm")} gap-1.5 whitespace-nowrap`}
          >
            <Icon className={`size-3 shrink-0 ${active ? activeIconColor : "opacity-60"}`} />
            {t(label)}
          </button>
        );
      })}
    </div>
  );
}
