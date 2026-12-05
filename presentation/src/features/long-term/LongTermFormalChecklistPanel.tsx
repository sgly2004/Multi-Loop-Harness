import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { longTermTertiaryButtonSmClass } from "@/features/long-term/long-term-control-styles";
import { useLongTermMessages } from "@/features/long-term/long-term-messages";
import { cn } from "@/lib/utils";
import type { LongTermChecklistItem, PatchLongTermChecklist } from "@collwe/shared";
import { useState } from "react";
import { useI18n } from "@/context/I18nContext";

type LongTermFormalChecklistPanelProps = {
  items: LongTermChecklistItem[];
  compact?: boolean;
  onAdd: () => void;
  onVerify: (itemId: string, result: "verified" | "failed", rationale?: string | null) => void;
  onPatch: (itemId: string, patch: PatchLongTermChecklist) => void;
  onResetVerification: (itemId: string) => void;
  onDelete: (itemId: string) => void;
};

export function LongTermFormalChecklistPanel({
  items,
  compact = false,
  onAdd,
  onVerify,
  onPatch,
  onResetVerification,
  onDelete,
}: LongTermFormalChecklistPanelProps) {
  useI18n();
  const m = useLongTermMessages();
  const verifiedCount = items.filter((item) => item.status === "verified").length;
  const [failItemId, setFailItemId] = useState<string | null>(null);
  const [failNote, setFailNote] = useState("");

  function openFailDialog(itemId: string) {
    setFailItemId(itemId);
    setFailNote("");
  }

  function submitFail() {
    if (!failItemId || !failNote.trim()) return;
    onVerify(failItemId, "failed", failNote.trim());
    setFailItemId(null);
    setFailNote("");
  }

  return (
    <div
      className={compact ? "mt-4 border-t border-[color:var(--border-soft)] pt-3" : "space-y-3"}
      data-testid="issue-checklist-panel"
    >
      <div className="issue-checklist-head flex items-start justify-between gap-2">
        <div>
          <h3
            className={
              compact
                ? "issue-checklist-title text-xs font-semibold uppercase text-muted-foreground"
                : "issue-checklist-title text-sm font-semibold"
            }
          >
            {m.checklist}
          </h3>
          {items.length > 0 ? (
            <p className="issue-checklist-desc mt-0.5 text-[11px] text-muted-foreground">
              {verifiedCount} / {items.length} {m.checklistVerified}
            </p>
          ) : m.checklistDescEmpty ? (
            <p className="issue-checklist-desc mt-0.5 text-[11px] text-muted-foreground">{m.checklistDescEmpty}</p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(longTermTertiaryButtonSmClass, "issue-checklist-add px-2")}
          onClick={onAdd}
        >
          {m.checklistAdd}
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{m.noChecklist}</p>
      ) : (
        <ul className="issue-checklist-list space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="issue-checklist-item rounded-[var(--radius-sm)] border border-border/60 bg-background p-2.5"
            >
              <div className="issue-checklist-row grid gap-2 sm:grid-cols-[auto_1fr_1fr]">
                <input
                  type="checkbox"
                  checked={item.status === "verified"}
                  aria-label={m.pass}
                  className="mt-2 size-4 cursor-pointer"
                  onChange={() => {
                    if (item.status === "verified") {
                      onResetVerification(item.id);
                    } else {
                      onVerify(item.id, "verified");
                    }
                  }}
                />
                <input
                  type="text"
                  className="issue-checklist-input h-8 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
                  defaultValue={item.standard}
                  key={`${item.id}-standard-${item.standard}`}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (next && next !== item.standard) {
                      onPatch(item.id, { standard: next });
                    }
                  }}
                />
                <input
                  type="text"
                  className="issue-checklist-input h-8 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
                  defaultValue={item.method ?? ""}
                  key={`${item.id}-method-${item.method ?? ""}`}
                  placeholder={m.method}
                  onBlur={(e) => {
                    const next = e.target.value.trim() || null;
                    if (next !== (item.method ?? null)) {
                      onPatch(item.id, { method: next });
                    }
                  }}
                />
              </div>
              <input
                type="text"
                className="issue-checklist-input full mt-2 h-8 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 font-mono text-xs"
                defaultValue={item.artifactRef ?? ""}
                key={`${item.id}-artifact-${item.artifactRef ?? ""}`}
                placeholder={m.artifactRef}
                onBlur={(e) => {
                  const next = e.target.value.trim() || null;
                  if (next !== (item.artifactRef ?? null)) {
                    onPatch(item.id, { artifactRef: next });
                  }
                }}
              />
              {item.status === "failed" && item.completionRationale ? (
                <p className="mt-2 rounded-[var(--radius-sm)] border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-xs text-amber-950 dark:text-amber-100">
                  {item.completionRationale}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {item.status !== "verified" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => openFailDialog(item.id)}
                  >
                    {m.fail}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs text-destructive hover:text-destructive"
                  onClick={() => onDelete(item.id)}
                >
                  {m.delete}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={failItemId !== null} onOpenChange={(open) => !open && setFailItemId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{m.failDialogTitle}</DialogTitle>
          </DialogHeader>
          <textarea
            value={failNote}
            onChange={(e) => setFailNote(e.target.value)}
            rows={4}
            className="w-full rounded-[var(--radius-sm)] border border-border px-3 py-2 text-sm"
            placeholder={m.failDialogPlaceholder}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setFailItemId(null)}>
              {m.cancel}
            </Button>
            <Button type="button" disabled={!failNote.trim()} onClick={submitFail}>
              {m.failConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
