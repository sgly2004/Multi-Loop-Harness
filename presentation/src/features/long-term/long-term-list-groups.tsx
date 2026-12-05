import { useI18n } from "@/context/I18nContext";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import type { LongTermListItem } from "@collwe/shared";
import { Archive, ArchiveRestore, Pin, PinOff } from "lucide-react";

export function groupLongTermListItems(items: LongTermListItem[]) {
  const pinned: LongTermListItem[] = [];
  const active: LongTermListItem[] = [];
  const completed: LongTermListItem[] = [];
  for (const item of items) {
    if (item.pinnedAt) {
      pinned.push(item);
      continue;
    }
    if (item.lifecycle === "completed") {
      completed.push(item);
      continue;
    }
    active.push(item);
  }
  return { pinned, active, completed };
}

export function LongTermListGroup({
  label,
  items,
  activeRef,
  buildHref,
  onPinToggle,
  onArchive,
  onUnarchive,
  onNavigate,
}: {
  label: string;
  items: LongTermListItem[];
  activeRef: string | null;
  buildHref: (item: LongTermListItem) => string;
  onPinToggle: (item: LongTermListItem) => void;
  onArchive: (item: LongTermListItem) => void;
  onUnarchive?: (item: LongTermListItem) => void;
  onNavigate?: () => void;
}) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <>
      <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      {items.map((item) => {
        const href = buildHref(item);
        const isActive = activeRef === item.shortRef || activeRef === item.id;
        return (
          <div key={item.id} className="group relative mb-0.5">
            <Link
              to={href}
              onClick={onNavigate}
              className={cn(
                "block w-full rounded-[var(--radius-sm)] border border-transparent px-2.5 py-2.5 pr-14 text-left transition-colors hover:bg-[color:color-mix(in_oklab,var(--primary)_6%,transparent)]",
                isActive && "border-[color:color-mix(in_oklab,var(--primary)_25%,var(--border-soft))] bg-[color:color-mix(in_oklab,var(--primary)_12%,transparent)]",
              )}
            >
              <div className="truncate text-[13px] font-medium leading-snug">
                <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">{item.shortRef}</span>
                {item.title}
              </div>
              <div className="mt-1 truncate text-[11px] text-muted-foreground">
                {item.description?.trim() || (item.lifecycle === "completed"
                  ? t("longTerm.list.completed")
                  : t("longTerm.list.inProgress"))}
                {" · "}
                {t("longTerm.list.frontier", { count: item.frontierCount })}
                {" · "}
                {t("longTerm.list.fog", { count: item.openFogCount })}
              </div>
            </Link>
            <div className="absolute right-1 top-1.5 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={item.pinnedAt ? t("longTerm.list.unpin") : t("longTerm.list.pin")}
                title={item.pinnedAt ? t("longTerm.list.unpin") : t("longTerm.list.pin")}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onPinToggle(item);
                }}
              >
                {item.pinnedAt ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              </button>
              {onUnarchive ? (
                <button
                  type="button"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Restore"
                  title="Restore"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onUnarchive(item);
                  }}
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                </button>
              ) : !item.archivedAt ? (
                <button
                  type="button"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Archive"
                  title="Archive"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onArchive(item);
                  }}
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </>
  );
}
