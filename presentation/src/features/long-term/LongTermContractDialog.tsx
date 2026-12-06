import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchBoard, type BoardGoalView } from "@/adapters/longterm-board";
import { queryKeys } from "@/lib/queryKeys";

type Contract = NonNullable<BoardGoalView["contract"]>;

/** Contract amendments are user actions in the Long Term domain, not Overview writes. */
export function LongTermContractDialog({ goal }: { goal: BoardGoalView }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Contract | null>(null);
  const [criteria, setCriteria] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  if (!goal.contract || ["completed", "exhausted", "failed", "cancelled"].includes(goal.status ?? "")) return null;
  const current = goal.contract;
  function begin() {
    setDraft({ ...current });
    setCriteria(current.criteria.map(item => `${item.id}: ${item.text}`).join("\n"));
    setReason(""); setError(""); setOpen(true);
  }
  async function save() {
    if (!draft) return;
    const parsed = criteria.split("\n").filter(line => line.trim()).map(line => {
      const match = /^\s*([^:：]+)[:：]\s*(.+)$/.exec(line);
      return match ? { id: match[1].trim(), text: match[2].trim(), ...(current.criteria.find(item => item.id === match[1].trim())?.allowNotApplicable ? { allowNotApplicable: true } : {}) } : null;
    });
    if (!parsed.length || parsed.some(item => item === null) || !reason.trim() || !draft.destination.trim()) { setError("请填写目标、修改原因及每行一条 ID: 标准。"); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/longterm/contract", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: goal.id, actorId: goal.createdBy || "user:local", expectedVersion: current.version, reason, contract: { ...draft, version: current.version + 1, criteria: parsed } }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "合同更新失败");
      await fetchBoard(goal.id);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["longterm-board", goal.id] }), queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(goal.id, "local") })]);
      setOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <><Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={begin}>修改目标合同</Button><Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>用户授权修改目标合同</DialogTitle></DialogHeader>{draft && <div className="space-y-3 text-sm"><p className="text-xs text-muted-foreground">当前 v{current.version}；保存后生成 v{current.version + 1}，旧版本的验收不会自动沿用。每条标准保留稳定 ID。</p>{([ ["目标", "destination"], ["背景", "background"], ["约束", "constraints"], ["预期交付物", "deliverables"], ["允许的结论及替代形式", "allowedConclusions"] ] as const).map(([label, field]) => <label key={field} className="block space-y-1"><span>{label}</span><textarea className="w-full rounded border bg-background p-2" rows={2} value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.target.value })} /></label>)}<label className="block space-y-1"><span>整体验收标准（每行 ID: 标准）</span><textarea className="w-full rounded border bg-background p-2" rows={5} value={criteria} onChange={event => setCriteria(event.target.value)} /></label><label className="block space-y-1"><span>用户授权修改原因</span><textarea className="w-full rounded border bg-background p-2" rows={2} value={reason} onChange={event => setReason(event.target.value)} /></label></div>}{error && <p className="text-sm text-destructive">{error}</p>}<DialogFooter><Button variant="ghost" onClick={() => setOpen(false)}>取消</Button><Button disabled={busy || !reason.trim()} onClick={() => { void save(); }}>确认并保存新版本</Button></DialogFooter></DialogContent></Dialog></>;
}
