import { longTermApi } from "@/api/long-term";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { LongTermFormalChecklistPanel } from "@/features/long-term/LongTermFormalChecklistPanel";
import { useI18n } from "@/context/I18nContext";
import { queryKeys } from "@/lib/queryKeys";
import type { LongTermChecklistItem } from "@collwe/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

type LongTermNodeChecklistSectionProps = {
  routeRef: string;
  orgId: string;
  nodeId: string;
  items: LongTermChecklistItem[];
};

export function LongTermNodeChecklistSection({
  routeRef,
  orgId,
  nodeId,
  items,
}: LongTermNodeChecklistSectionProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const queryClient = useQueryClient();

  const nodeItems = useMemo(
    () => items.filter((item) => item.scopeType === "node" && item.scopeId === nodeId),
    [items, nodeId],
  );

  const [addOpen, setAddOpen] = useState(false);
  const [standard, setStandard] = useState("");
  const [method, setMethod] = useState("");
  const [artifactRef, setArtifactRef] = useState("");

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await queryClient.refetchQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
  };

  const addItem = useMutation({
    mutationFn: () =>
      longTermApi.createChecklistItem(
        routeRef,
        {
          scopeType: "node",
          scopeId: nodeId,
          standard: standard.trim(),
          method: method.trim() || null,
          artifactRef: artifactRef.trim() || null,
        },
        orgId,
      ),
    onSuccess: async () => {
      setAddOpen(false);
      setStandard("");
      setMethod("");
      setArtifactRef("");
      await invalidate();
    },
  });

  const verifyItem = useMutation({
    mutationFn: (input: { itemId: string; result: "verified" | "failed"; rationale?: string | null }) =>
      longTermApi.verifyChecklistItem(
        routeRef,
        input.itemId,
        { result: input.result, rationale: input.rationale ?? null },
        orgId,
      ),
    onSuccess: invalidate,
  });

  const patchItem = useMutation({
    mutationFn: (input: { itemId: string; patch: Parameters<typeof longTermApi.patchChecklistItem>[2] }) =>
      longTermApi.patchChecklistItem(routeRef, input.itemId, input.patch, orgId),
    onSuccess: invalidate,
  });

  const deleteItem = useMutation({
    mutationFn: (itemId: string) => longTermApi.deleteChecklistItem(routeRef, itemId, orgId),
    onSuccess: invalidate,
  });

  return (
    <>
      <LongTermFormalChecklistPanel
        compact
        items={nodeItems}
        onAdd={() => setAddOpen(true)}
        onVerify={(itemId, result, rationale) => verifyItem.mutate({ itemId, result, rationale })}
        onPatch={(itemId, patch) => patchItem.mutate({ itemId, patch })}
        onResetVerification={(itemId) => patchItem.mutate({ itemId, patch: { resetVerification: true } })}
        onDelete={(itemId) => deleteItem.mutate(itemId)}
      />
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "添加 Checklist" : "Add checklist item"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Label className="text-xs">{zh ? "验收标准" : "Standard"}</Label>
            <textarea
              value={standard}
              onChange={(e) => setStandard(e.target.value)}
              rows={3}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-2 py-1 text-sm"
            />
            <Label className="text-xs">{zh ? "验证方法" : "Method"}</Label>
            <input
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-2 text-sm"
            />
            <Label className="text-xs">{zh ? "产物引用" : "Artifact ref"}</Label>
            <input
              value={artifactRef}
              onChange={(e) => setArtifactRef(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] px-2 font-mono text-xs"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button type="button" disabled={!standard.trim() || addItem.isPending} onClick={() => addItem.mutate()}>
              {zh ? "添加" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
