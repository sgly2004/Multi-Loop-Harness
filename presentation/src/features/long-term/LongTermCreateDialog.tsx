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
import { applyOrganizationPrefix, getOrganizationRouteKey } from "@/lib/organization-routes";
import { useNavigate } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useOrganization } from "@/context/OrganizationContext";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

type LongTermCreateDialogProps = {
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (shortRef: string) => void;
};

type CreationMode = "manual" | "agent";

export function LongTermCreateDialog({
  orgId,
  open,
  onOpenChange,
  onCreated,
}: LongTermCreateDialogProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { organizations } = useOrganization();
  const orgPrefix = useMemo(() => {
    const org = organizations.find((candidate) => candidate.id === orgId);
    return org ? getOrganizationRouteKey(org) : null;
  }, [organizations, orgId]);

  const [mode, setMode] = useState<CreationMode>("manual");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
  const [criteria, setCriteria] = useState("");
  const [constraints, setConstraints] = useState("");
  const [deliverables, setDeliverables] = useState("");
  const [allowedConclusions, setAllowedConclusions] = useState("");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [agentInstruction, setAgentInstruction] = useState("");
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      longTermApi.create(orgId, {
        title: title.trim(),
        description: description.trim() || null,
        goal: goal.trim() || null,
        attachments,
        requirement: {
          text: [
            { label: "目标", value: goal }, { label: "描述", value: description },
            { label: "验收标准", value: criteria }, { label: "约束", value: constraints },
            { label: "交付物", value: deliverables }, { label: "允许的结论", value: allowedConclusions },
          ].filter(item => item.value.trim()).map(item => `${item.label}\n${item.value}`).join("\n\n"),
          source: { kind: "goal-form" },
        },
        contract: { version: 1, destination: goal.trim(), background: description, constraints, deliverables, allowedConclusions, criteria: criteria.split("\n").filter(line => line.trim()).map((text, index) => ({ id: `C${index + 1}`, text })) },
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["long-term", orgId] });
      onOpenChange(false);
      resetForm();
      onCreated(created.shortRef);
    },
    onError: (err: Error) => {
      setError(err.message);
    },
  });

  function resetForm() {
    setTitle("");
    setDescription("");
    setGoal("");
    setCriteria(""); setConstraints(""); setDeliverables(""); setAllowedConclusions("");
    setAttachments([]);
    setAgentInstruction("");
    setError(null);
    setMode("manual");
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetForm();
    onOpenChange(next);
  }

  function startAgentCreate() {
    const instruction = agentInstruction.trim();
    if (!instruction) return;
    const params = new URLSearchParams({
      prefill: instruction,
      longTermCreate: "1",
    });
    const path = applyOrganizationPrefix(`/cowork/chat?${params.toString()}`, orgPrefix);
    onOpenChange(false);
    resetForm();
    navigate(path);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{zh ? "创建 Long-term" : "Create Long-term"}</DialogTitle>
        </DialogHeader>
        <div
          className="mb-3 grid h-8 grid-cols-2 overflow-hidden rounded-lg border border-border bg-muted/30 p-0.5"
          role="tablist"
        >
          {(["manual", "agent"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={mode === item}
              className={cn(
                "rounded-[6px] text-xs font-medium transition-colors",
                mode === item ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
              onClick={() => setMode(item)}
            >
              {item === "manual" ? (zh ? "手动" : "Manual") : (zh ? "Agent" : "Agent")}
            </button>
          ))}
        </div>
        {mode === "agent" ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {zh
                ? "描述你想建立的长期工作，Agent 会在 co-Work 中创建 Long-term。"
                : "Describe the initiative; an Agent will create the long-term work in co-Work."}
            </p>
            <textarea
              value={agentInstruction}
              onChange={(event) => setAgentInstruction(event.target.value)}
              rows={5}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm"
              placeholder={zh ? "例如：帮我把 XX 建成一个长期工作…" : "e.g. Create a long-term work for…"}
            />
          </div>
        ) : (
          <div className="space-y-3 py-1">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Title</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 text-sm"
                maxLength={500}
              />
            </label>
            <label className="block space-y-1.5"><span className="text-xs font-medium text-muted-foreground">{zh ? "整体必需验收标准（每行一条）" : "Required overall acceptance criteria (one per line)"}</span><textarea value={criteria} onChange={event => setCriteria(event.target.value)} rows={4} className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm" /></label>
            <label className="block space-y-1.5"><span className="text-xs font-medium text-muted-foreground">{zh ? "约束" : "Constraints"}</span><textarea value={constraints} onChange={event => setConstraints(event.target.value)} rows={2} className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm" /></label>
            <label className="block space-y-1.5"><span className="text-xs font-medium text-muted-foreground">{zh ? "预期交付物" : "Deliverables"}</span><textarea value={deliverables} onChange={event => setDeliverables(event.target.value)} rows={2} className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm" /></label>
            <label className="block space-y-1.5"><span className="text-xs font-medium text-muted-foreground">{zh ? "允许的结论或替代交付" : "Allowed conclusions or alternatives"}</span><textarea value={allowedConclusions} onChange={event => setAllowedConclusions(event.target.value)} rows={2} className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm" /></label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">{zh ? "需求附件" : "Requirement attachments"}</span>
              <input type="file" multiple onChange={event => setAttachments(Array.from(event.target.files ?? []))} className="block w-full text-sm" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Description</span>
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 text-sm"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Goal</span>
              <textarea
                value={goal}
                onChange={(event) => setGoal(event.target.value)}
                rows={3}
                className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
            {zh ? "取消" : "Cancel"}
          </Button>
          {mode === "agent" ? (
            <Button
              type="button"
              disabled={!agentInstruction.trim()}
              onClick={startAgentCreate}
            >
              {zh ? "在 co-Work 中创建" : "Create in co-Work"}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!title.trim() || !goal.trim() || !criteria.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {zh ? "创建" : "Create"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
