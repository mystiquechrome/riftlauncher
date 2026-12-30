import { useState, type ReactNode, type Ref } from "react";
import {
  Check,
  ChevronDown,
  LayoutGrid,
  SlidersHorizontal,
  type AppIcon,
} from "@/shared/ui/icons";
import { useT } from "@/app/store";
import type { TranslationKey } from "@/shared/i18n";
import { ScrollArea } from "@/shared/ui/ScrollArea";

export interface CatalogCategory {
  id: string;
  labelKey: TranslationKey;
  icon: AppIcon;
}

export function CatalogFiltersButton({
  sidebarId,
  open,
  count,
  onToggle,
  ref,
}: {
  sidebarId: string;
  open: boolean;
  count: number;
  onToggle: () => void;
  ref: Ref<HTMLButtonElement>;
}) {
  const { t } = useT();

  return (
    <button
      ref={ref}
      type="button"
      aria-expanded={open}
      aria-controls={sidebarId}
      title={t("modpackFilters")}
      aria-label={t("modpackFilters")}
      onClick={onToggle}
      className={`h-9 px-2.5 @[480px]:px-3 rounded-xl border text-[12px] flex items-center gap-2 shrink-0 transition-colors cursor-pointer ${
        open
          ? "bg-ink/[0.1] border-(--border-strong) text-(color:--text-primary)"
          : count > 0
            ? "bg-ink/[0.06] hover:bg-ink/[0.09] border-(--border-default) text-(color:--text-primary)"
            : "bg-ink/[0.03] hover:bg-ink/[0.06] border-(--border-subtle) text-(color:--text-secondary) hover:text-(color:--text-primary)"
      }`}
    >
      <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
      <span className="hidden @[480px]:inline">{t("modpackFilters")}</span>
      {count > 0 && (
        <span className="min-w-[16px] h-4 px-1 rounded-full bg-accent text-on-accent text-[10px] font-semibold leading-none flex items-center justify-center tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

export function CatalogFilterLayout({
  sidebarId,
  open,
  onClose,
  sidebar,
  children,
}: {
  sidebarId: string;
  open: boolean;
  onClose: () => void;
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const { t } = useT();

  return (
    <div className="@container flex-1 min-h-0 border-t border-(--border-subtle) relative flex overflow-hidden">
      {open && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="absolute inset-0 z-20 bg-(--modal-backdrop) backdrop-blur-[1px] @min-[700px]:hidden"
        />
      )}
      <aside
        id={sidebarId}
        aria-label={t("modpackFilters")}
        aria-hidden={!open}
        inert={!open}
        className={`absolute inset-y-0 left-0 z-30 shrink-0 overflow-hidden transition-[width,margin,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] @min-[700px]:relative @min-[700px]:z-auto @min-[700px]:h-full ${
          open
            ? "w-[216px] opacity-100 @min-[700px]:w-[202px] @min-[700px]:mr-3"
            : "w-0 mr-0 opacity-0 pointer-events-none"
        }`}
      >
        <div className="h-full w-[216px] border-r border-(--border-default) bg-(--bg-elevated)/95 backdrop-blur-md p-3 @min-[700px]:w-[202px] @min-[700px]:border-(--border-subtle) @min-[700px]:bg-transparent @min-[700px]:backdrop-blur-none @min-[700px]:pl-0 @min-[700px]:pt-2.5 @min-[700px]:pb-1">
          <ScrollArea className="h-full" viewportClassName="pr-2.5" trackInset={6} fadeEdges>
            {sidebar}
          </ScrollArea>
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {children}
      </div>
    </div>
  );
}

export function CatalogCategoryFilter({
  categories,
  selectedCategory,
  onSelectCategory,
}: {
  categories: CatalogCategory[];
  selectedCategory: string | null;
  onSelectCategory: (category: string | null) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const options = [{ id: null, labelKey: "all" as const, icon: LayoutGrid }, ...categories];

  return (
    <div className="space-y-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-1 text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted) hover:text-(color:--text-secondary) transition-colors cursor-pointer"
      >
        <ChevronDown className={`w-3 h-3 transition-transform duration-150 ${open ? "" : "-rotate-90"}`} />
        {t("catalogCategories")}
      </button>

      {open && (
        <div className="space-y-0.5">
          {options.map(({ id, labelKey, icon: Icon }) => {
            const active = selectedCategory === id;
            return (
              <button
                key={id ?? "all"}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectCategory(active ? null : id)}
                className={`w-full h-7 px-2 rounded-lg flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                  active
                    ? "bg-ink/[0.09] text-(color:--text-primary) font-medium"
                    : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.045]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-(color:--text-primary)" : "text-(color:--text-muted)"}`} />
                  <span className="truncate">{t(labelKey)}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
