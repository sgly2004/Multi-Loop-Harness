import { longTermApi } from "@/api/long-term";
import { LongTermAutosaveTextarea } from "@/features/long-term/LongTermAutosaveTextarea";
import { LongTermUnderstandingHubDialog } from "@/features/long-term/LongTermUnderstandingHubDialog";
import { LongTermFormalChecklistPanel } from "@/features/long-term/LongTermFormalChecklistPanel";
import { longTermOverviewCardClass } from "@/features/long-term/long-term-overview-styles";
import { useLongTermMessages } from "@/features/long-term/long-term-messages";
import { CheckCircle2, CircleHelp, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/context/I18nContext";
import { applyOrganizationPrefix } from "@/lib/organization-routes";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useActiveCompanyPrefix } from "@/lib/router";
import type { LongTermContextRefType, LongTermDetail } from "@collwe/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";

function contextHref(
  refType: LongTermContextRefType,
  refId: string,
  orgPrefix?: string,
  label?: string | null,
): string | null {
  if (refType === "url") {
    return /^https?:\/\//i.test(refId) ? refId : `https://${refId}`;
  }
  if (refType === "issue") {
    const issueRouteKey =
      label?.trim() && /^[A-Za-z]+-\d+$/.test(label.trim()) ? label.trim() : refId;
    return applyOrganizationPrefix(`/issues/${encodeURIComponent(issueRouteKey)}`, orgPrefix);
  }
  if (refType === "cowork") {
    return applyOrganizationPrefix(`/cowork/${encodeURIComponent(refId)}`, orgPrefix);
  }
  if (refType === "file") {
    return applyOrganizationPrefix(`/library`, orgPrefix);
  }
  return null;
}

type LongTermOverviewTabProps = {
  detail: LongTermDetail;
  orgId: string;
};

function OverviewCard({
  title,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  return (
    <article className={longTermOverviewCardClass}>
      <header className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {actionLabel ? (
          <button
            type="button"
            className="text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={onAction}
            disabled={!onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </header>
      {children}
    </article>
  );
}

export function LongTermOverviewTab({ detail, orgId }: LongTermOverviewTabProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");
  const m = useLongTermMessages();
  const orgPrefix = useActiveCompanyPrefix();
  const queryClient = useQueryClient();
  const routeRef = detail.shortRef;

  const [addChecklistOpen, setAddChecklistOpen] = useState(false);
  const [checklistStandard, setChecklistStandard] = useState("");
  const [checklistMethod, setChecklistMethod] = useState("");
  const [checklistArtifactRef, setChecklistArtifactRef] = useState("");
  const [attachResultOpen, setAttachResultOpen] = useState(false);
  const [resultSummary, setResultSummary] = useState("");
  const [resultBody, setResultBody] = useState("");
  const [understandingOpen, setUnderstandingOpen] = useState(false);
  const [understandingTab, setUnderstandingTab] = useState<"open" | "answered">("open");
  const [addContextOpen, setAddContextOpen] = useState(false);
  const [contextRefType, setContextRefType] = useState<"url" | "issue" | "cowork" | "file">("url");
  const [contextRefId, setContextRefId] = useState("");

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await queryClient.refetchQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.list(orgId) });
  };

  const saveTextField = useCallback(
    async (patch: {
      goal?: string | null;
      background?: string | null;
      constraints?: string | null;
      finalExpectedOutput?: string | null;
    }) => {
      await longTermApi.update(routeRef, patch, orgId);
      await invalidate();
    },
    [invalidate, orgId, routeRef],
  );

  const evidenceQuery = useQuery({
    queryKey: queryKeys.longTerm.detail(routeRef, orgId).concat("evidence"),
    queryFn: () => longTermApi.listEvidence(routeRef, orgId),
  });
  const evidenceItems = evidenceQuery.data ?? [];

  const attachContext = useMutation({
    mutationFn: () =>
      longTermApi.attachContext(
        routeRef,
        { refType: contextRefType, refId: contextRefId.trim(), label: contextRefId.trim() },
        orgId,
      ),
    onSuccess: async () => {
      await invalidate();
      setContextRefId("");
      setAddContextOpen(false);
    },
  });

  const detachContext = useMutation({
    mutationFn: (refId: string) => longTermApi.detachContext(routeRef, refId, orgId),
    onSuccess: invalidate,
  });

  const verifyChecklist = useMutation({
    mutationFn: (input: { itemId: string; result: "verified" | "failed"; rationale?: string | null }) =>
      longTermApi.verifyChecklistItem(
        routeRef,
        input.itemId,
        { result: input.result, rationale: input.rationale ?? null },
        orgId,
      ),
    onSuccess: invalidate,
  });

  const addChecklist = useMutation({
    mutationFn: () =>
      longTermApi.createChecklistItem(
        routeRef,
        {
          scopeType: "long_term",
          scopeId: detail.id,
          standard: checklistStandard.trim(),
          method: checklistMethod.trim() || null,
          artifactRef: checklistArtifactRef.trim() || null,
        },
        orgId,
      ),
    onSuccess: async () => {
      await invalidate();
      setChecklistStandard("");
      setChecklistMethod("");
      setChecklistArtifactRef("");
      setAddChecklistOpen(false);
    },
  });

  const deleteChecklist = useMutation({
    mutationFn: (itemId: string) => longTermApi.deleteChecklistItem(routeRef, itemId, orgId),
    onSuccess: invalidate,
  });

  const patchChecklist = useMutation({
    mutationFn: (input: { itemId: string; patch: Parameters<typeof longTermApi.patchChecklistItem>[2] }) =>
      longTermApi.patchChecklistItem(routeRef, input.itemId, input.patch, orgId),
    onSuccess: invalidate,
  });

  const attachFinalResult = useMutation({
    mutationFn: async () => {
      const created = await longTermApi.createEvidence(
        routeRef,
        {
          kind: "result",
          nodeId: null,
          summary: resultSummary.trim(),
          body: resultBody.trim() || null,
        },
        orgId,
      );
      return longTermApi.pinEvidenceToFinal(routeRef, created.id, orgId);
    },
    onSuccess: async () => {
      await evidenceQuery.refetch();
      setResultSummary("");
      setResultBody("");
      setAttachResultOpen(false);
    },
  });

  const pinFinalResult = useMutation({
    mutationFn: (evidenceId: string) => longTermApi.pinEvidenceToFinal(routeRef, evidenceId, orgId),
    onSuccess: () => evidenceQuery.refetch(),
  });

  const unpinFinalResult = useMutation({
    mutationFn: (evidenceId: string) => longTermApi.unpinEvidenceFromFinal(routeRef, evidenceId, orgId),
    onSuccess: () => evidenceQuery.refetch(),
  });

  const deleteResult = useMutation({
    mutationFn: (evidenceId: string) => longTermApi.deleteEvidence(routeRef, evidenceId, orgId),
    onSuccess: () => evidenceQuery.refetch(),
  });

  const longTermChecklist = detail.checklist.filter((item) => item.scopeType === "long_term");
  const verifiedCount = longTermChecklist.filter((item) => item.status === "verified").length;
  const checklistTotal = longTermChecklist.length;
  const checklistReadyForCompletion =
    checklistTotal > 0 && longTermChecklist.every((item) => item.status === "verified");

  const requestCompletion = useMutation({
    mutationFn: () => longTermApi.requestCompletion(routeRef, orgId),
    onSuccess: invalidate,
  });
  const activeDecisions = detail.decisions.filter((item) => item.status === "active");
  const openFog = detail.fog.filter((item) => item.status === "open");
  const previewKnown = detail.known.filter((item) => item.status === "active").slice(0, 2);
  const ltEvidence = evidenceItems.filter((item) => !item.nodeId);
  const pinnedResults = ltEvidence.filter((item) => item.finalPinnedAt);
  const attachableResults = ltEvidence.filter((item) => item.kind === "result" && !item.finalPinnedAt);

  function copyWorkspacePath() {
    void navigator.clipboard?.writeText(detail.workspaceRelativePath);
  }

  return (
    <div className="scrollbar-auto-hide flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <OverviewCard title="Brief">
          <div className="space-y-4 text-sm">
            <LongTermAutosaveTextarea
              label="Goal"
              value={detail.goal ?? ""}
              minRows={5}
              placeholder={
                zh ? "添加 Goal，让 Agent 理解这项长期工作。" : "Add a goal so agents understand this long-term work."
              }
              disabled={Boolean(detail.archivedAt)}
              onSave={(next) => saveTextField({ goal: next.trim() || null })}
            />
            <LongTermAutosaveTextarea
              label="Background"
              value={detail.background ?? ""}
              minRows={4}
              placeholder={zh ? "背景与上下文（可选）" : "Background and context (optional)"}
              disabled={Boolean(detail.archivedAt)}
              onSave={(next) => saveTextField({ background: next.trim() || null })}
            />
            <LongTermAutosaveTextarea
              label="Constraints"
              value={detail.constraints ?? ""}
              minRows={3}
              placeholder={zh ? "边界、限制与不可做的事（可选）" : "Boundaries and constraints (optional)"}
              disabled={Boolean(detail.archivedAt)}
              onSave={(next) => saveTextField({ constraints: next.trim() || null })}
            />
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium uppercase text-muted-foreground">Resources</p>
                <button
                  type="button"
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                  onClick={() => setAddContextOpen(true)}
                >
                  + Add
                </button>
              </div>
              {detail.context.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {zh ? "关联文件、Issue、Co-work 或外部链接。" : "Link files, issues, co-work, or URLs."}
                </p>
              ) : (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {detail.context.map((ref) => {
                    const href = contextHref(ref.refType, ref.refId, orgPrefix ?? undefined, ref.label);
                    const chipLabel = ref.label ?? ref.refId;
                    const chip =
                      href && ref.refType === "url" ? (
                        <a
                          href={href}
                          className="rounded-full border border-[color:var(--border-soft)] px-2 py-0.5 text-xs hover:bg-muted/40"
                          target="_blank"
                          rel="noreferrer"
                        >
                          {chipLabel}
                        </a>
                      ) : href ? (
                        <Link
                          to={href}
                          className="rounded-full border border-[color:var(--border-soft)] px-2 py-0.5 text-xs hover:bg-muted/40"
                        >
                          {chipLabel}
                        </Link>
                      ) : (
                        <span className="rounded-full border border-[color:var(--border-soft)] px-2 py-0.5 text-xs">
                          {chipLabel}
                        </span>
                      );
                    return (
                      <li key={ref.id} className="inline-flex items-center gap-1">
                        {chip}
                        <button
                          type="button"
                          className="text-[10px] text-muted-foreground hover:text-destructive"
                          aria-label={zh ? "移除" : "Remove"}
                          onClick={() => detachContext.mutate(ref.id)}
                        >
                          ×
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium uppercase text-muted-foreground">Output</p>
                <button
                  type="button"
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                  onClick={copyWorkspacePath}
                >
                  {zh ? "复制路径" : "Copy path"}
                </button>
              </div>
              <p className="mt-1 font-mono text-xs text-muted-foreground">{detail.workspaceRelativePath}</p>
              <Link
                to={applyOrganizationPrefix(
                  `/library?directory=${encodeURIComponent(detail.workspaceRelativePath)}`,
                  orgPrefix,
                )}
                className="mt-1 inline-block text-xs font-medium text-primary hover:underline"
              >
                {zh ? "打开 Long-term 工作区" : "Open long-term workspace"}
              </Link>
            </div>
          </div>
        </OverviewCard>

        <OverviewCard
          title={m.currentUnderstanding}
          actionLabel={m.viewAll}
          onAction={() => {
            setUnderstandingTab("open");
            setUnderstandingOpen(true);
          }}
        >
          <div className="mb-3 grid grid-cols-2 gap-2">
            {[
              { id: "open" as const, label: m.openQuestions, count: openFog.length },
              {
                id: "answered" as const,
                label: m.answered,
                count:
                  detail.known.filter((k) => k.status === "active").length + activeDecisions.length,
              },
            ].map((col) => (
              <button
                key={col.id}
                type="button"
                className="rounded-[var(--radius-sm)] border border-border/60 bg-background px-2 py-2 text-left hover:bg-muted/40"
                onClick={() => {
                  setUnderstandingTab(col.id);
                  setUnderstandingOpen(true);
                }}
              >
                <span className="block text-lg font-semibold tabular-nums">{col.count}</span>
                <span className="text-[11px] text-muted-foreground">{col.label}</span>
              </button>
            ))}
          </div>
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => {
                setUnderstandingTab("open");
                setUnderstandingOpen(true);
              }}
            >
              {m.add}
            </button>
          </div>
          <ul className="space-y-2 text-sm">
            {previewKnown.map((item) => (
              <li key={item.id} className="flex gap-2 text-foreground/90">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                <span className="min-w-0 truncate">{item.title}</span>
              </li>
            ))}
            {openFog.slice(0, 1).map((item) => (
              <li key={item.id} className="flex gap-2 text-foreground/90">
                <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                <span className="min-w-0 truncate">{item.title}</span>
              </li>
            ))}
            {activeDecisions.slice(0, 1).map((item) => (
              <li key={item.id} className="flex gap-2 text-foreground/90">
                <Scale className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" aria-hidden />
                <span className="min-w-0 truncate">{item.title}</span>
              </li>
            ))}
            {previewKnown.length === 0 && openFog.length === 0 && activeDecisions.length === 0 ? (
              <li className="text-sm text-muted-foreground">{m.captureUnderstanding}</li>
            ) : null}
          </ul>
        </OverviewCard>

        <OverviewCard title={m.checklist}>
          <LongTermFormalChecklistPanel
            items={longTermChecklist}
            onAdd={() => setAddChecklistOpen(true)}
            onVerify={(itemId, result, rationale) => verifyChecklist.mutate({ itemId, result, rationale })}
            onPatch={(itemId, patch) => patchChecklist.mutate({ itemId, patch })}
            onResetVerification={(itemId) => patchChecklist.mutate({ itemId, patch: { resetVerification: true } })}
            onDelete={(itemId) => deleteChecklist.mutate(itemId)}
          />
          {checklistReadyForCompletion && detail.lifecycle !== "completed" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 h-8 text-xs"
              disabled={requestCompletion.isPending}
              onClick={() => requestCompletion.mutate()}
            >
              {zh ? "请求确认完成" : "Request completion confirmation"}
            </Button>
          ) : null}
          {detail.lifecycle === "completed" ? (
            <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {zh ? "已完成" : "Completed"}
            </p>
          ) : null}
        </OverviewCard>

        <OverviewCard title={zh ? "最终结果" : "Final result"} actionLabel="+ Attach" onAction={() => setAttachResultOpen(true)}>
          {pinnedResults.length === 0 && attachableResults.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {zh ? "附加 Result 条目并 Pin，或从 Roadmap Node  Pin 结果。" : "Attach a result entry or pin from a Roadmap node."}
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {pinnedResults.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium">{item.summary}</div>
                    {item.body ? (
                      <p className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap">{item.body}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-foreground"
                      disabled={unpinFinalResult.isPending}
                      onClick={() => unpinFinalResult.mutate(item.id)}
                    >
                      {zh ? "取消 Pin" : "Unpin"}
                    </button>
                    <button
                      type="button"
                      className="text-xs text-destructive hover:underline"
                      disabled={deleteResult.isPending}
                      onClick={() => deleteResult.mutate(item.id)}
                    >
                      {zh ? "删除" : "Remove"}
                    </button>
                  </div>
                </li>
              ))}
              {attachableResults.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-2 opacity-80">
                  <div className="min-w-0">
                    <div className="font-medium">{item.summary}</div>
                    <p className="text-[11px] text-muted-foreground">{zh ? "待 Pin" : "Not pinned"}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      disabled={pinFinalResult.isPending}
                      onClick={() => pinFinalResult.mutate(item.id)}
                    >
                      Pin
                    </button>
                    <button
                      type="button"
                      className="text-xs text-destructive hover:underline"
                      disabled={deleteResult.isPending}
                      onClick={() => deleteResult.mutate(item.id)}
                    >
                      {zh ? "删除" : "Remove"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </OverviewCard>
      </div>

      <LongTermUnderstandingHubDialog
        open={understandingOpen}
        onOpenChange={setUnderstandingOpen}
        routeRef={routeRef}
        orgId={orgId}
        initialTab={understandingTab}
        known={detail.known}
        fog={detail.fog}
        decisions={detail.decisions}
        evidenceItems={evidenceItems}
        onChanged={() => void invalidate()}
      />

      <Dialog open={addContextOpen} onOpenChange={setAddContextOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "添加上下文" : "Add context"}</DialogTitle>
          </DialogHeader>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{zh ? "类型" : "Type"}</span>
            <select
              value={contextRefType}
              onChange={(e) => setContextRefType(e.target.value as typeof contextRefType)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-border bg-background px-2 text-sm"
            >
              <option value="url">URL</option>
              <option value="issue">Issue</option>
              <option value="cowork">Co-work</option>
              <option value="file">File</option>
            </select>
          </label>
          <label className="mt-3 block space-y-1">
            <span className="text-xs text-muted-foreground">{zh ? "引用 ID 或 URL" : "Reference ID or URL"}</span>
            <input
              value={contextRefId}
              onChange={(e) => setContextRefId(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-border px-3 text-sm"
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAddContextOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!contextRefId.trim() || attachContext.isPending}
              onClick={() => attachContext.mutate()}
            >
              {zh ? "添加" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addChecklistOpen} onOpenChange={setAddChecklistOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "添加 Checklist" : "Add Checklist item"}</DialogTitle>
          </DialogHeader>
          <textarea
            value={checklistStandard}
            onChange={(e) => setChecklistStandard(e.target.value)}
            rows={3}
            className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-3 py-2 text-sm"
            placeholder={zh ? "验收标准" : "Acceptance standard"}
          />
          <input
            value={checklistMethod}
            onChange={(e) => setChecklistMethod(e.target.value)}
            className="mt-2 h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-3 text-sm"
            placeholder={zh ? "验证方法（可选）" : "Verification method (optional)"}
          />
          <input
            value={checklistArtifactRef}
            onChange={(e) => setChecklistArtifactRef(e.target.value)}
            className="mt-2 h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-3 text-sm font-mono text-xs"
            placeholder={zh ? "证据/产物引用（可选）" : "Evidence / artifact ref (optional)"}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAddChecklistOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!checklistStandard.trim() || addChecklist.isPending}
              onClick={() => addChecklist.mutate()}
            >
              {zh ? "添加" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={attachResultOpen} onOpenChange={setAttachResultOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "附加 Final Result" : "Attach final result"}</DialogTitle>
          </DialogHeader>
          <input
            value={resultSummary}
            onChange={(e) => setResultSummary(e.target.value)}
            className="h-9 w-full rounded-[var(--radius-sm)] border border-border px-3 text-sm"
            placeholder={zh ? "摘要 / 文件名" : "Summary / file name"}
          />
          <textarea
            value={resultBody}
            onChange={(e) => setResultBody(e.target.value)}
            rows={4}
            className="mt-2 w-full rounded-[var(--radius-sm)] border border-border px-3 py-2 text-sm"
            placeholder={zh ? "链接或说明（可选）" : "Link or notes (optional)"}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAttachResultOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!resultSummary.trim() || attachFinalResult.isPending}
              onClick={() => attachFinalResult.mutate()}
            >
              {zh ? "创建并 Pin" : "Create & pin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
