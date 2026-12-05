import { longTermApi } from "@/api/long-term";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/context/I18nContext";
import { queryKeys } from "@/lib/queryKeys";
import type { RoadmapNode } from "@collwe/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { longTermTertiaryButtonSmClass } from "@/features/long-term/long-term-control-styles";
import { cn } from "@/lib/utils";
import { useState } from "react";

type LongTermNodeEvidenceSectionProps = {
  routeRef: string;
  orgId: string;
  node: RoadmapNode;
  grouped?: boolean;
};

export function LongTermNodeEvidenceSection({
  routeRef,
  orgId,
  node,
  grouped = false,
}: LongTermNodeEvidenceSectionProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");
  const queryClient = useQueryClient();

  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<"evidence" | "result">("evidence");
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");

  const evidenceQuery = useQuery({
    queryKey: queryKeys.longTerm.detail(routeRef, orgId).concat("evidence"),
    queryFn: () => longTermApi.listEvidence(routeRef, orgId),
  });

  const nodeItems = (evidenceQuery.data ?? []).filter((item) => item.nodeId === node.id);
  const evidenceItems = nodeItems.filter((item) => item.kind === "evidence");
  const resultItems = nodeItems.filter((item) => item.kind === "result");

  const refresh = async () => {
    await evidenceQuery.refetch();
    await queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await queryClient.refetchQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
  };

  const createItem = useMutation({
    mutationFn: () =>
      longTermApi.createEvidence(
        routeRef,
        {
          kind: addKind,
          nodeId: node.id,
          summary: summary.trim(),
          body: body.trim() || null,
        },
        orgId,
      ),
    onSuccess: async () => {
      setAddOpen(false);
      setSummary("");
      setBody("");
      await refresh();
    },
  });

  const pinFinal = useMutation({
    mutationFn: (evidenceId: string) => longTermApi.pinEvidenceToFinal(routeRef, evidenceId, orgId),
    onSuccess: refresh,
  });

  const unpinFinal = useMutation({
    mutationFn: (evidenceId: string) => longTermApi.unpinEvidenceFromFinal(routeRef, evidenceId, orgId),
    onSuccess: refresh,
  });

  function openAdd(kind: "evidence" | "result") {
    setAddKind(kind);
    setAddOpen(true);
  }

  function renderItemList(items: typeof nodeItems, emptyLabel: string) {
    if (items.length === 0) {
      return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
    }
    return (
      <ul className="space-y-2 text-sm">
        {items.map((item) => (
          <li
            key={item.id}
            className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-3 py-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium">{item.summary}</div>
                {item.body ? (
                  <p className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap">{item.body}</p>
                ) : null}
                {item.finalPinnedAt ? (
                  <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                    {zh ? "已在 Final Result" : "Pinned to Final Result"}
                  </p>
                ) : null}
              </div>
              {item.kind === "result" ? (
                <button
                  type="button"
                  className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                  disabled={pinFinal.isPending || unpinFinal.isPending}
                  onClick={() => (item.finalPinnedAt ? unpinFinal.mutate(item.id) : pinFinal.mutate(item.id))}
                >
                  {item.finalPinnedAt
                    ? zh
                      ? "取消置顶"
                      : "Unpin"
                    : zh
                      ? "Pin to Final Result"
                      : "Pin to Final Result"}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const sectionBody = grouped ? (
    <>
      <h4 className="text-[11px] font-semibold uppercase text-muted-foreground">{zh ? "证据" : "Evidence"}</h4>
      {renderItemList(evidenceItems, zh ? "暂无" : "None yet")}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(longTermTertiaryButtonSmClass, "mt-2 px-2")}
        onClick={() => openAdd("evidence")}
      >
        {zh ? "+ 添加" : "+ Add"}
      </Button>
      <h4 className="mt-4 text-[11px] font-semibold uppercase text-muted-foreground">{zh ? "结果" : "Result"}</h4>
      {renderItemList(resultItems, zh ? "暂无" : "None yet")}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(longTermTertiaryButtonSmClass, "mt-2 px-2")}
        onClick={() => openAdd("result")}
      >
        {zh ? "+ 添加" : "+ Add"}
      </Button>
    </>
  ) : (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => openAdd("evidence")}>
          {zh ? "添加 Evidence" : "Add evidence"}
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => openAdd("result")}>
          {zh ? "添加 Result" : "Add result"}
        </Button>
      </div>
      {nodeItems.length === 0 ? (
        <p className="text-sm text-muted-foreground">{zh ? "暂无条目。" : "No items yet."}</p>
      ) : (
        renderItemList(nodeItems, "")
      )}
    </>
  );

  return (
    <section
      className={
        grouped
          ? "space-y-2 rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3"
          : "space-y-2"
      }
    >
      <h3 className="text-xs font-semibold uppercase text-muted-foreground">
        {grouped ? (zh ? "证据 · 结果" : "Evidence · Result") : zh ? "证据 / 结果" : "Evidence / Result"}
      </h3>
      {sectionBody}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {addKind === "evidence"
                ? zh
                  ? "添加 Evidence"
                  : "Add evidence"
                : zh
                  ? "添加 Result"
                  : "Add result"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={zh ? "摘要" : "Summary"}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
            />
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={addKind === "evidence" ? (zh ? "链接或备注" : "Link or note") : zh ? "正文" : "Body"}
              rows={3}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 py-1 text-sm"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button type="button" disabled={!summary.trim() || createItem.isPending} onClick={() => createItem.mutate()}>
              {zh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
