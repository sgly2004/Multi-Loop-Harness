import { longTermApi } from "@/api/long-term";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  knowledgeStatusLabel,
  useLongTermMessages,
} from "@/features/long-term/long-term-messages";
import { cn } from "@/lib/utils";
import type { LongTermEvidence, LongTermKnowledgeItem } from "@collwe/shared";
import { queryKeys } from "@/lib/queryKeys";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/context/I18nContext";

type HubTab = "open" | "answered";
type AddKind = "known" | "fog" | "decision";

type LongTermUnderstandingHubDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  routeRef: string;
  orgId: string;
  known: LongTermKnowledgeItem[];
  fog: LongTermKnowledgeItem[];
  decisions: LongTermKnowledgeItem[];
  evidenceItems: LongTermEvidence[];
  onChanged: () => void;
  initialTab?: HubTab;
};

function ItemActions({
  children,
}: {
  children: ReactNode;
}) {
  return <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">{children}</div>;
}

export function LongTermUnderstandingHubDialog({
  open,
  onOpenChange,
  routeRef,
  orgId,
  known,
  fog,
  decisions,
  evidenceItems,
  onChanged,
  initialTab = "open",
}: LongTermUnderstandingHubDialogProps) {
  useI18n();
  const m = useLongTermMessages();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<HubTab>(initialTab);
  const [newTitle, setNewTitle] = useState("");
  const [addKind, setAddKind] = useState<AddKind>("fog");
  const [newEvidenceId, setNewEvidenceId] = useState("");
  const [decisionNodeRef, setDecisionNodeRef] = useState("");
  const [editItemId, setEditItemId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [resolveFogItemId, setResolveFogItemId] = useState<string | null>(null);
  const [resolveFogAnswer, setResolveFogAnswer] = useState("");
  const [resolveFogSourceId, setResolveFogSourceId] = useState("");
  const [supersedeTargetId, setSupersedeTargetId] = useState<string | null>(null);
  const [supersedeTitle, setSupersedeTitle] = useState("");

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const knowledgeQuery = useQuery({
    queryKey: queryKeys.longTerm.knowledge(routeRef, orgId),
    queryFn: () => longTermApi.listKnowledge(routeRef, orgId),
    enabled: open,
  });

  const knownItems = knowledgeQuery.data?.filter((item) => item.kind === "known") ?? known;
  const fogItems = knowledgeQuery.data?.filter((item) => item.kind === "fog") ?? fog;
  const decisionItems = knowledgeQuery.data?.filter((item) => item.kind === "decision") ?? decisions;

  const openQuestions = useMemo(
    () => fogItems.filter((item) => item.kind === "fog" && item.status === "open"),
    [fogItems],
  );
  const answeredKnown = useMemo(
    () => knownItems.filter((item) => item.kind === "known" && item.status === "active"),
    [knownItems],
  );
  const answeredDecisions = useMemo(
    () => decisionItems.filter((item) => item.kind === "decision" && item.status === "active"),
    [decisionItems],
  );
  const answeredFog = useMemo(
    () => fogItems.filter((item) => item.kind === "fog" && item.status === "resolved"),
    [fogItems],
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.knowledge(routeRef, orgId) });
    onChanged();
  };

  const resultEvidenceOptions = useMemo(
    () => evidenceItems.filter((item) => item.kind === "result"),
    [evidenceItems],
  );

  const addItem = useMutation({
    mutationFn: () =>
      longTermApi.createKnowledge(
        routeRef,
        {
          kind: addKind,
          title: newTitle.trim(),
          sources: (() => {
            const sources: Array<{ refType: "evidence" | "roadmap_node"; refId: string }> = [];
            if (newEvidenceId.trim()) {
              sources.push({ refType: "evidence", refId: newEvidenceId.trim() });
            }
            if (addKind === "decision" && decisionNodeRef.trim()) {
              sources.push({ refType: "roadmap_node", refId: decisionNodeRef.trim() });
            }
            return sources.length > 0 ? sources : undefined;
          })(),
        },
        orgId,
      ),
    onSuccess: () => {
      setNewTitle("");
      setNewEvidenceId("");
      setDecisionNodeRef("");
      if (addKind === "fog") setTab("open");
      else setTab("answered");
      invalidate();
    },
  });

  const patchItem = useMutation({
    mutationFn: () => longTermApi.patchKnowledge(routeRef, editItemId!, { title: editTitle.trim() }, orgId),
    onSuccess: () => {
      setEditItemId(null);
      setEditTitle("");
      invalidate();
    },
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) => longTermApi.removeKnowledge(routeRef, itemId, orgId),
    onSuccess: invalidate,
  });

  const resolveFog = useMutation({
    mutationFn: (input: { itemId: string; answer: string; sourceEvidenceId?: string }) =>
      longTermApi.resolveFog(
        routeRef,
        input.itemId,
        {
          note: input.answer.trim(),
          sources: input.sourceEvidenceId
            ? [{ refType: "evidence", refId: input.sourceEvidenceId }]
            : undefined,
        },
        orgId,
      ),
    onSuccess: () => {
      setResolveFogItemId(null);
      setResolveFogAnswer("");
      setResolveFogSourceId("");
      invalidate();
    },
  });

  const reopenFog = useMutation({
    mutationFn: (itemId: string) => longTermApi.reopenFog(routeRef, itemId, orgId),
    onSuccess: invalidate,
  });

  const supersede = useMutation({
    mutationFn: () =>
      longTermApi.supersedeDecision(routeRef, supersedeTargetId!, { title: supersedeTitle.trim() }, orgId),
    onSuccess: () => {
      setSupersedeTargetId(null);
      setSupersedeTitle("");
      invalidate();
    },
  });

  function renderRow(item: LongTermKnowledgeItem) {
    return (
      <div
        key={item.id}
        className="flex flex-col gap-2 rounded-[var(--radius-sm)] border border-border/60 px-3 py-2.5 text-sm sm:flex-row sm:items-start sm:justify-between"
      >
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "font-medium leading-snug break-words",
              item.kind === "decision" && item.status === "superseded" && "text-muted-foreground line-through",
            )}
          >
            {item.title}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {item.kind === "known"
              ? m.known
              : item.kind === "decision"
                ? m.decisions
                : m.openQuestions}
            {" · "}
            {knowledgeStatusLabel(m, item.status)}
          </div>
          {item.kind === "fog" && item.status === "resolved" && item.resolutionNote ? (
            <p className="mt-1.5 text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {item.resolutionNote}
            </p>
          ) : null}
        </div>
        <ItemActions>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => {
              setEditItemId(item.id);
              setEditTitle(item.title);
            }}
          >
            {m.edit}
          </Button>
          {item.kind === "fog" && item.status === "open" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => {
                setResolveFogItemId(item.id);
                setResolveFogAnswer("");
                setResolveFogSourceId(resultEvidenceOptions[0]?.id ?? "");
              }}
            >
              {m.resolve}
            </Button>
          ) : null}
          {item.kind === "fog" && item.status === "resolved" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => reopenFog.mutate(item.id)}
            >
              {m.reopen}
            </Button>
          ) : null}
          {item.kind === "decision" && item.status === "active" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => {
                setSupersedeTargetId(item.id);
                setSupersedeTitle("");
              }}
            >
              {m.supersede}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
            onClick={() => removeItem.mutate(item.id)}
          >
            {m.remove}
          </Button>
        </ItemActions>
      </div>
    );
  }

  function renderSection(title: string, items: LongTermKnowledgeItem[]) {
    if (items.length === 0) return null;
    return (
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
        {items.map(renderRow)}
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] w-[min(96vw,48rem)] max-w-3xl flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{m.understanding}</DialogTitle>
        </DialogHeader>
        <div className="flex gap-1 border-b border-border/60 pb-2">
          {(
            [
              { id: "open" as HubTab, label: m.openQuestions, count: openQuestions.length },
              { id: "answered" as HubTab, label: m.answered, count: answeredKnown.length + answeredDecisions.length + answeredFog.length },
            ] as const
          ).map(({ id, label, count }) => (
            <button
              key={id}
              type="button"
              className={cn(
                "rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium",
                tab === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setTab(id)}
            >
              {label}
              <span className="ml-1 tabular-nums text-muted-foreground">({count})</span>
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-2 space-y-4">
          {tab === "open" ? (
            openQuestions.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{m.noItems}</p>
            ) : (
              openQuestions.map(renderRow)
            )
          ) : (
            <>
              {answeredKnown.length + answeredDecisions.length + answeredFog.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{m.noItems}</p>
              ) : null}
              {renderSection(m.answeredSectionKnown, answeredKnown)}
              {renderSection(m.answeredSectionDecisions, answeredDecisions)}
              {renderSection(m.answeredSectionResolvedQuestions, answeredFog)}
            </>
          )}
        </div>
        {resolveFogItemId ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">{m.resolveAnswer}</span>
              <textarea
                value={resolveFogAnswer}
                onChange={(e) => setResolveFogAnswer(e.target.value)}
                rows={4}
                className="w-full rounded-[var(--radius-sm)] border border-border bg-background px-3 py-2 text-sm"
                placeholder={m.resolveAnswerPlaceholder}
              />
            </label>
            <select
              value={resolveFogSourceId}
              onChange={(e) => setResolveFogSourceId(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-border bg-background px-2 text-sm"
            >
              <option value="">{m.citeEvidence}</option>
              {resultEvidenceOptions.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.summary}
                </option>
              ))}
            </select>
            <DialogFooter className="gap-2 sm:justify-end">
              <Button type="button" variant="ghost" onClick={() => setResolveFogItemId(null)}>
                {m.cancel}
              </Button>
              <Button
                type="button"
                disabled={resolveFog.isPending || !resolveFogAnswer.trim()}
                onClick={() => {
                  resolveFog.mutate({
                    itemId: resolveFogItemId,
                    answer: resolveFogAnswer,
                    sourceEvidenceId: resolveFogSourceId.trim() || undefined,
                  });
                }}
              >
                {m.resolve}
              </Button>
            </DialogFooter>
          </div>
        ) : editItemId ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-border px-3 text-sm"
            />
            <DialogFooter className="gap-2 sm:justify-end">
              <Button type="button" variant="ghost" onClick={() => setEditItemId(null)}>
                {m.cancel}
              </Button>
              <Button
                type="button"
                disabled={!editTitle.trim() || patchItem.isPending}
                onClick={() => patchItem.mutate()}
              >
                {m.save}
              </Button>
            </DialogFooter>
          </div>
        ) : supersedeTargetId ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <input
              value={supersedeTitle}
              onChange={(e) => setSupersedeTitle(e.target.value)}
              placeholder={m.newTitle}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-border px-3 text-sm"
            />
            <DialogFooter className="gap-2 sm:justify-end">
              <Button type="button" variant="ghost" onClick={() => setSupersedeTargetId(null)}>
                {m.cancel}
              </Button>
              <Button
                type="button"
                disabled={!supersedeTitle.trim() || supersede.isPending}
                onClick={() => supersede.mutate()}
              >
                {m.supersede}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex flex-wrap gap-2">
              <select
                value={addKind}
                onChange={(e) => setAddKind(e.target.value as AddKind)}
                className="h-9 rounded-[var(--radius-sm)] border border-border bg-background px-2 text-sm"
              >
                <option value="fog">{m.addKindQuestion}</option>
                <option value="known">{m.addKindKnown}</option>
                <option value="decision">{m.addKindDecision}</option>
              </select>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={m.newTitle}
                className="h-9 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border px-3 text-sm"
              />
              <Button type="button" disabled={!newTitle.trim() || addItem.isPending} onClick={() => addItem.mutate()}>
                {m.add}
              </Button>
            </div>
            {evidenceItems.length > 0 ? (
              <select
                value={newEvidenceId}
                onChange={(e) => setNewEvidenceId(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-sm)] border border-border bg-background px-2 text-sm"
              >
                <option value="">{m.citeEvidence}</option>
                {evidenceItems.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.kind} · {ev.summary}
                  </option>
                ))}
              </select>
            ) : null}
            {addKind === "decision" ? (
              <input
                value={decisionNodeRef}
                onChange={(e) => setDecisionNodeRef(e.target.value)}
                placeholder="N2"
                className="h-9 w-full rounded-[var(--radius-sm)] border border-border px-3 text-sm font-mono"
              />
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
