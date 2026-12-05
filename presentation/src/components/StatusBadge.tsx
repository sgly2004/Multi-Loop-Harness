import { useI18n } from "@/context/I18nContext";
import { statusBadge, statusBadgeDefault } from "../lib/status-colors";
import { cn } from "../lib/utils";

export function StatusBadge({ status }: { status: string }) {
  useI18n();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-[calc(var(--radius-sm)-1px)] border px-2.5 py-1 text-xs font-medium whitespace-nowrap shadow-[var(--shadow-sm)]",
        statusBadge[status] ?? statusBadgeDefault
      )}
    >
      {status.replace("_", " ")}
    </span>
  );
}
