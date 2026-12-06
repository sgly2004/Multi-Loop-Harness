import { longTermApi } from "@/api/long-term";
import { getBoardGoal } from "@/adapters/longterm-board";
import { ApiError } from "@/api/client";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useI18n } from "@/context/I18nContext";
import { queryKeys } from "@/lib/queryKeys";
import { LongTermNodeChecklistSection } from "@/features/long-term/LongTermNodeChecklistSection";
import { LongTermWorkLinksSection } from "@/features/long-term/LongTermWorkLinksSection";
import { LongTermNodeEvidenceSection } from "@/features/long-term/LongTermNodeEvidenceSection";
import { LongTermRoadmapPathGraph } from "@/features/long-term/LongTermRoadmapPathGraph";
import { sortNodesTopologically } from "@/features/long-term/roadmap-graph-layout";
import { roadmapNodeMetaLine, roadmapNodeTypeLabel } from "@/features/long-term/roadmap-i18n";
import { LongTermRoadmapSplitPane } from "@/features/long-term/long-term-roadmap-split-pane";
import { longTermTertiaryButtonClass } from "@/features/long-term/long-term-control-styles";
import { useLongTermMessages } from "@/features/long-term/long-term-messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PatchRoadmapNode, PatchRoadmapStage, RoadmapNodePriority } from "@collwe/shared";
import { cn } from "@/lib/utils";
import type { LongTermDetail, RoadmapDependency, RoadmapNode, RoadmapNodeType, RoadmapStage } from "@collwe/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

type LongTermRoadmapTabProps = {
  detail: LongTermDetail;
  orgId: string;
  focusNodeRef?: string | null;
};

function nodeTypeClass(type: string) {
  if (type === "research") return "text-sky-700 dark:text-sky-300";
  if (type === "discussion") return "text-violet-700 dark:text-violet-300";
  if (type === "prototype") return "text-emerald-700 dark:text-emerald-300";
  return "text-amber-700 dark:text-amber-400";
}

const ROADMAP_NODE_TYPES: RoadmapNodeType[] = ["research", "discussion", "prototype", "task"];

function expandStageSelection(
  selectedIds: Set<string>,
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): string[] {
  if (selectedIds.size === 0) return [];
  const order = sortNodesTopologically(nodes, dependencies);
  const indices = [...selectedIds]
    .map((id) => order.findIndex((n) => n.id === id))
    .filter((i) => i >= 0);
  if (indices.length === 0) return [];
  const min = Math.min(...indices);
  const max = Math.max(...indices);
  return order.slice(min, max + 1).map((n) => n.id);
}

export function LongTermRoadmapTab({ detail, orgId, focusNodeRef }: LongTermRoadmapTabProps) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");
  const m = useLongTermMessages();
  const queryClient = useQueryClient();
  const routeRef = detail.shortRef;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [newNodeTitle, setNewNodeTitle] = useState("");
  const [newNodeType, setNewNodeType] = useState<RoadmapNodeType>("task");
  const [dependsOnSelected, setDependsOnSelected] = useState(false);
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<"node" | "stages">("node");
  const [stagePickTarget, setStagePickTarget] = useState<
    null | { kind: "new" } | { kind: "edit"; stageId: string }
  >(null);
  const [showDiscarded, setShowDiscarded] = useState(false);
  const [frontierOnly, setFrontierOnly] = useState(false);
  const [collapseResolved, setCollapseResolved] = useState(false);
  const [roadmapView, setRoadmapView] = useState<"graph" | "timeline">("graph");
  const [stagePickIds, setStagePickIds] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [discardReason, setDiscardReason] = useState("");
  const [discardOpen, setDiscardOpen] = useState(false);
  const [addDepFromId, setAddDepFromId] = useState("");
  const [newStageTitle, setNewStageTitle] = useState("");
  const [editStageOpen, setEditStageOpen] = useState(false);
  const [deleteStageId, setDeleteStageId] = useState<string | null>(null);
  const [editStageId, setEditStageId] = useState<string | null>(null);
  const [editStageTitle, setEditStageTitle] = useState("");
  const [editStageGoal, setEditStageGoal] = useState("");
  const [editNodeOpen, setEditNodeOpen] = useState(false);
  const [editNodeTitle, setEditNodeTitle] = useState("");
  const [editNodeType, setEditNodeType] = useState<RoadmapNodeType>("task");
  const [editNodePriority, setEditNodePriority] = useState<RoadmapNodePriority | "">("");

  const roadmapQuery = useQuery({
    queryKey: queryKeys.longTerm.detail(routeRef, orgId).concat("roadmap"),
    queryFn: () => longTermApi.getRoadmap(routeRef, orgId),
  });

  const refreshRoadmap = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await queryClient.refetchQueries({ queryKey: queryKeys.longTerm.detail(routeRef, orgId) });
    await roadmapQuery.refetch();
  };

  const onMutationError = (error: unknown) => {
    if (error instanceof ApiError) {
      setActionError(error.message);
      return;
    }
    setActionError(error instanceof Error ? error.message : zh ? "操作失败" : "Action failed");
  };

  const createNode = useMutation({
    mutationFn: (input: { title: string; dependsOnShortRef?: string }) =>
      longTermApi.createRoadmapNode(
        routeRef,
        {
          title: input.title,
          nodeType: newNodeType,
          dependsOn: input.dependsOnShortRef ? [input.dependsOnShortRef] : undefined,
        },
        orgId,
      ),
    onSuccess: async (node) => {
      setActionError(null);
      await refreshRoadmap();
      setSelectedNodeId(node.id);
      setNewNodeTitle("");
      setDependsOnSelected(false);
      setNodeModalOpen(false);
    },
    onError: onMutationError,
  });

  const patchNode = useMutation({
    mutationFn: (input: { nodeId: string; patch: PatchRoadmapNode }) =>
      longTermApi.patchRoadmapNode(routeRef, input.nodeId, input.patch, orgId),
    onSuccess: async () => {
      setActionError(null);
      setEditNodeOpen(false);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const resolveNode = useMutation({
    mutationFn: (nodeId: string) => longTermApi.resolveRoadmapNode(routeRef, nodeId, {}, orgId),
    onSuccess: async () => {
      setActionError(null);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const discardNode = useMutation({
    mutationFn: (input: { nodeId: string; reason: string }) =>
      longTermApi.discardRoadmapNode(routeRef, input.nodeId, { reason: input.reason }, orgId),
    onSuccess: async () => {
      setActionError(null);
      setDiscardOpen(false);
      setDiscardReason("");
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const restoreNode = useMutation({
    mutationFn: (nodeId: string) => longTermApi.restoreRoadmapNode(routeRef, nodeId, orgId),
    onSuccess: async () => {
      setActionError(null);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const addDependency = useMutation({
    mutationFn: (body: { fromNodeId: string; toNodeId: string }) =>
      longTermApi.addRoadmapDependency(routeRef, body, orgId),
    onSuccess: async () => {
      setActionError(null);
      setAddDepFromId("");
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const removeDependency = useMutation({
    mutationFn: (body: { fromNodeId: string; toNodeId: string }) =>
      longTermApi.removeRoadmapDependency(routeRef, body, orgId),
    onSuccess: async () => {
      setActionError(null);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const createStageWithNodes = useMutation({
    mutationFn: async (input: { title: string; nodeIds: string[] }) => {
      const stage = await longTermApi.createRoadmapStage(routeRef, { title: input.title }, orgId);
      for (const nodeId of input.nodeIds) {
        const node = nodes.find((n) => n.id === nodeId);
        if (!node) continue;
        await longTermApi.assignRoadmapStageNode(routeRef, stage.id, node.shortRef, orgId);
      }
      return stage;
    },
    onSuccess: async (stage) => {
      setActionError(null);
      setNewStageTitle("");
      setStagePickTarget(null);
      setStagePickIds(new Set());
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const deleteStage = useMutation({
    mutationFn: (stageId: string) => longTermApi.deleteRoadmapStage(routeRef, stageId, orgId),
    onSuccess: async () => {
      setActionError(null);
      setDeleteStageId(null);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const patchStage = useMutation({
    mutationFn: (input: { stageId: string; patch: PatchRoadmapStage }) =>
      longTermApi.patchRoadmapStage(routeRef, input.stageId, input.patch, orgId),
    onSuccess: async () => {
      setActionError(null);
      setEditStageOpen(false);
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  const nodes = roadmapQuery.data?.nodes ?? [];
  const dependencies = roadmapQuery.data?.dependencies ?? [];
  const stages = roadmapQuery.data?.stages ?? [];

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const labelNode = (id: string) => {
    const node = nodeById.get(id);
    return node ? `${node.shortRef} · ${node.title}` : id;
  };

  const frontierOptions = useMemo(() => nodes.filter((n) => n.isFrontier), [nodes]);
  const blockedCount = useMemo(() => nodes.filter((n) => n.isBlocked).length, [nodes]);

  const displayNodes = useMemo(() => {
    let list = [...nodes];
    if (!showDiscarded) list = list.filter((n) => n.resolution !== "discarded");
    if (collapseResolved) list = list.filter((n) => n.resolution !== "resolved");
    if (frontierOnly) {
      list = list.filter((n) => n.isFrontier || n.id === selectedNodeId);
    }
    if (roadmapView === "timeline") {
      return [...list].sort((a, b) => {
        const ta = a.expectedCompletionAt ? new Date(a.expectedCompletionAt).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.expectedCompletionAt ? new Date(b.expectedCompletionAt).getTime() : Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
        return a.number - b.number;
      });
    }
    return list.sort((a, b) => a.number - b.number);
  }, [nodes, dependencies, showDiscarded, collapseResolved, frontierOnly, roadmapView, selectedNodeId]);

  const stagePickMode = stagePickTarget !== null;

  function isStagePickDisabled(nodeId: string): boolean {
    const node = nodes.find((n) => n.id === nodeId);
    if (!node?.stageId) return false;
    if (stagePickTarget?.kind === "edit") {
      return node.stageId !== stagePickTarget.stageId;
    }
    return true;
  }

  function toggleStagePick(nodeId: string) {
    if (isStagePickDisabled(nodeId)) return;
    setStagePickIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
        return next;
      }
      next.add(nodeId);
      return new Set(expandStageSelection(next, nodes, dependencies));
    });
  }

  function cancelStagePick() {
    setStagePickTarget(null);
    setStagePickIds(new Set());
    setActionError(null);
  }

  function startEditStageRange(stageId: string) {
    setStagePickTarget({ kind: "edit", stageId });
    setStagePickIds(new Set(nodes.filter((n) => n.stageId === stageId).map((n) => n.id)));
    setInspectorMode("stages");
  }

  function startNewStagePick() {
    setStagePickTarget({ kind: "new" });
    setStagePickIds(new Set());
    setInspectorMode("stages");
  }

  const applyStageRange = useMutation({
    mutationFn: async (input: { stageId: string; nodeIds: string[] }) => {
      const current = nodes.filter((n) => n.stageId === input.stageId);
      for (const node of current) {
        if (!input.nodeIds.includes(node.id)) {
          await longTermApi.unassignRoadmapStageNode(routeRef, input.stageId, node.shortRef, orgId);
        }
      }
      for (const nodeId of input.nodeIds) {
        const node = nodes.find((n) => n.id === nodeId);
        if (!node || node.stageId === input.stageId) continue;
        await longTermApi.assignRoadmapStageNode(routeRef, input.stageId, node.shortRef, orgId);
      }
    },
    onSuccess: async () => {
      setActionError(null);
      cancelStagePick();
      await refreshRoadmap();
    },
    onError: onMutationError,
  });

  function submitNewStage() {
    const title = newStageTitle.trim();
    if (!title) return;
    const nodeIds = expandStageSelection(stagePickIds, nodes, dependencies);
    if (nodeIds.length === 0) {
      setActionError(zh ? "请在左侧 PATH 勾选至少一个节点。" : "Select at least one node on the PATH.");
      return;
    }
    const conflict = nodeIds
      .map((id) => nodes.find((n) => n.id === id))
      .find((n) => n?.stageId);
    if (conflict) {
      setActionError(
        zh
          ? `${conflict.shortRef} 已属于其他阶段，阶段不可重叠。`
          : `${conflict.shortRef} already belongs to another stage.`,
      );
      return;
    }
    createStageWithNodes.mutate({ title, nodeIds });
  }

  function saveStagePick() {
    const nodeIds = expandStageSelection(stagePickIds, nodes, dependencies);
    if (nodeIds.length === 0) {
      setActionError(zh ? "请至少选择一个节点。" : "Select at least one node.");
      return;
    }
    const conflict = nodeIds
      .map((id) => nodes.find((n) => n.id === id))
      .find((n) => {
        if (!n?.stageId) return false;
        if (stagePickTarget?.kind === "edit") return n.stageId !== stagePickTarget.stageId;
        return true;
      });
    if (conflict) {
      setActionError(zh ? `${conflict.shortRef} 已在其他阶段中。` : `${conflict.shortRef} is in another stage.`);
      return;
    }
    if (stagePickTarget?.kind === "edit") {
      applyStageRange.mutate({ stageId: stagePickTarget.stageId, nodeIds });
      return;
    }
    if (stagePickTarget?.kind === "new") {
      submitNewStage();
    }
  }

  const activeFilterCount =
    (frontierOnly ? 1 : 0) + (showDiscarded ? 1 : 0) + (collapseResolved ? 1 : 0);

  useEffect(() => {
    if (!focusNodeRef?.trim() || nodes.length === 0) return;
    const needle = focusNodeRef.trim();
    const match = nodes.find((n) => n.shortRef === needle || n.id === needle) ?? null;
    if (match) setSelectedNodeId(match.id);
  }, [focusNodeRef, nodes]);

  const selectedNode: RoadmapNode | null =
    nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null;
  const boardGoal = getBoardGoal(detail.id);
  const taskRecord = boardGoal?.id === detail.id ? boardGoal.tasks?.find(task => task.id === selectedNode?.id) : undefined;
  const linkedKnown = boardGoal?.id === detail.id ? (boardGoal.map?.known ?? []).filter(item => item.sourceNodeIds.includes(selectedNode?.id ?? "")) : [];
  const linkedFog = boardGoal?.id === detail.id ? (boardGoal.map?.fog ?? []).filter(item => item && typeof item === "object" && ([...((item as { sourceNodeIds?: string[] }).sourceNodeIds ?? []), ...((item as { relatedNodeIds?: string[] }).relatedNodeIds ?? [])].includes(selectedNode?.id ?? ""))) : [];

  const selectedStage: RoadmapStage | null =
    selectedNode?.stageId ? stages.find((s) => s.id === selectedNode.stageId) ?? null : null;

  function patchNodeField(nodeId: string, patch: PatchRoadmapNode) {
    patchNode.mutate({ nodeId, patch });
  }

  function openEditStage(stage: RoadmapStage) {
    setEditStageId(stage.id);
    setEditStageTitle(stage.title);
    setEditStageGoal(stage.goal ?? "");
    setEditStageOpen(true);
  }

  function openEditNode(node: RoadmapNode) {
    setEditNodeTitle(node.title);
    setEditNodeType(node.nodeType);
    setEditNodePriority(node.priority ?? "");
    setEditNodeOpen(true);
  }

  function nodeHistoryLines(node: RoadmapNode): string[] {
    const lines: string[] = [];
    lines.push(`${new Date(node.createdAt).toLocaleString()} · ${zh ? "Node 创建" : "Node created"}`);
    if (node.resolvedAt) {
      lines.push(`${new Date(node.resolvedAt).toLocaleString()} · ${zh ? "已 Resolve" : "Resolved"}`);
    }
    if (node.discardedAt) {
      lines.push(
        `${new Date(node.discardedAt).toLocaleString()} · ${zh ? "已 Discard" : "Discarded"}${node.discardReason ? `: ${node.discardReason}` : ""}`,
      );
    }
    if (node.updatedAt && node.updatedAt !== node.createdAt) {
      lines.push(`${new Date(node.updatedAt).toLocaleString()} · ${zh ? "更新" : "Updated"}`);
    }
    return lines;
  }

  const predecessorDeps = useMemo(() => {
    if (!selectedNode) return [];
    return dependencies.filter((d) => d.toNodeId === selectedNode.id);
  }, [dependencies, selectedNode]);

  if (roadmapQuery.isLoading) {
    return <PageSkeleton variant="list" />;
  }

  const pathControls = (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <div
        className="inline-flex rounded-full border border-[color:var(--border-soft)] bg-[color:color-mix(in_oklab,var(--surface-elevated)_60%,transparent)] p-0.5"
        role="group"
        aria-label={zh ? "Roadmap 视图" : "Roadmap view"}
      >
        <button
          type="button"
          className={cn(
            "rounded-full px-3 py-1 text-[11px] font-semibold",
            roadmapView === "graph"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground",
          )}
          aria-pressed={roadmapView === "graph"}
          onClick={() => setRoadmapView("graph")}
        >
          {zh ? "图" : "Graph"}
        </button>
        <button
          type="button"
          className={cn(
            "rounded-full px-3 py-1 text-[11px] font-semibold",
            roadmapView === "timeline"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground",
          )}
          aria-pressed={roadmapView === "timeline"}
          onClick={() => setRoadmapView("timeline")}
        >
          {zh ? "时间线" : "Timeline"}
        </button>
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" className={cn(longTermTertiaryButtonClass, "px-3")}>
            {zh ? "筛选" : "Filter"}
            {activeFilterCount > 0 ? (
              <span className="ml-1 inline-flex min-h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 space-y-3 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>{zh ? "只看 Frontier" : "Only Frontier"}</span>
            <ToggleSwitch
              size="sm"
              checked={frontierOnly}
              onClick={() => setFrontierOnly((v) => !v)}
              aria-label={zh ? "只看 Frontier" : "Only Frontier"}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>{zh ? "显示已废弃" : "Show discarded"}</span>
            <ToggleSwitch
              size="sm"
              checked={showDiscarded}
              onClick={() => setShowDiscarded((v) => !v)}
              aria-label={zh ? "显示已废弃" : "Show discarded"}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>{zh ? "折叠已完成" : "Collapse resolved"}</span>
            <ToggleSwitch
              size="sm"
              checked={collapseResolved}
              onClick={() => setCollapseResolved((v) => !v)}
              aria-label={zh ? "折叠已完成" : "Collapse resolved"}
            />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-[color:var(--border-soft)] px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="text-sm font-semibold">{zh ? "路线图" : "Roadmap"}</span>
          <span className="text-[11px] text-muted-foreground">
            Frontier {frontierOptions.length}
            {blockedCount > 0 ? ` · Blocked ${blockedCount}` : ""}
          </span>
          <Button type="button" size="sm" className="h-8 text-xs" onClick={() => setNodeModalOpen(true)}>
            + {zh ? "节点" : "Node"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(longTermTertiaryButtonClass, "px-3")}
            onClick={() => setInspectorMode("stages")}
          >
            {zh ? "阶段" : "Stages"}
          </Button>
        </div>
      </div>
      {actionError ? (
        <p className="shrink-0 px-5 pt-2 text-xs text-destructive">{actionError}</p>
      ) : null}
      <LongTermRoadmapSplitPane
        path={
          <>
            <div className="flex shrink-0 items-center gap-2 border-b border-[color:var(--border-soft)] px-4 py-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">PATH</span>
              {pathControls}
            </div>
            <div className="scrollbar-auto-hide min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {displayNodes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {zh ? "从第一个 Node 开始规划路径。" : "Start the path map with your first node."}
                </p>
              ) : (
                <LongTermRoadmapPathGraph
                  nodes={displayNodes}
                  dependencies={dependencies}
                  stages={stages}
                  selectedNodeId={selectedNode?.id ?? null}
                  onSelectNode={setSelectedNodeId}
                  zh={zh}
                  mode={roadmapView}
                  stagePickMode={stagePickMode}
                  stagePickIds={stagePickIds}
                  onToggleStagePick={toggleStagePick}
                  isStagePickDisabled={isStagePickDisabled}
                />
              )}
            </div>
          </>
        }
        inspector={
          <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          {inspectorMode === "stages" ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{zh ? "阶段" : "Stages"}</h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => {
                    cancelStagePick();
                    setInspectorMode("node");
                  }}
                >
                  {zh ? "返回节点" : "Back to node"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {zh
                  ? "在左侧 PATH 勾选节点范围；选中两个端点时，中间节点会自动纳入。其他阶段已占用的节点不可选。"
                  : "Select a node range on the PATH. Endpoints include nodes between them. Nodes in other stages are locked."}
              </p>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
                {stages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{zh ? "暂无阶段" : "No stages yet"}</p>
                ) : (
                  stages.map((stage) => {
                    const members = nodes.filter((n) => n.stageId === stage.id);
                    const isEditingThis =
                      stagePickTarget?.kind === "edit" && stagePickTarget.stageId === stage.id;
                    return (
                      <article
                        key={stage.id}
                        className={cn(
                          "rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3",
                          isEditingThis &&
                            "border-[color:color-mix(in_oklab,var(--primary)_35%,var(--border-soft))]",
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <Checkbox
                            checked={stage.completion === "completed"}
                            aria-label={zh ? "标记阶段完成" : "Mark stage completed"}
                            onCheckedChange={(checked) => {
                              void longTermApi
                                .patchRoadmapStage(
                                  routeRef,
                                  stage.id,
                                  { completion: checked === true ? "completed" : "open" },
                                  orgId,
                                )
                                .then(() => refreshRoadmap())
                                .catch(onMutationError);
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{stage.title}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {stage.goal?.trim() || (zh ? "暂无目标" : "No goal")}
                            </p>
                            <p className="mt-2 text-[11px] text-muted-foreground">
                              {members.length === 0
                                ? zh
                                  ? "无节点"
                                  : "No nodes"
                                : members.map((n) => n.shortRef).join(", ")}
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-nowrap items-center gap-2 overflow-x-auto">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 shrink-0 text-[11px]"
                            onClick={() => openEditStage(stage)}
                          >
                            {zh ? "编辑" : "Edit"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 shrink-0 text-[11px]"
                            onClick={() => startEditStageRange(stage.id)}
                          >
                            {zh ? "调整节点范围" : "Adjust range"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 shrink-0 text-[11px] text-destructive hover:text-destructive"
                            onClick={() => setDeleteStageId(stage.id)}
                          >
                            {zh ? "删除" : "Delete"}
                          </Button>
                        </div>
                      </article>
                    );
                  })
                )}
                <div className="flex gap-2 border-t border-[color:var(--border-soft)] pt-3">
                  <input
                    type="text"
                    value={newStageTitle}
                    onChange={(e) => setNewStageTitle(e.target.value)}
                    onFocus={() => {
                      if (stagePickTarget?.kind !== "new") startNewStagePick();
                    }}
                    placeholder={zh ? "新阶段名称" : "New stage name"}
                    className="h-8 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 shrink-0 text-xs"
                    disabled={!newStageTitle.trim() || createStageWithNodes.isPending}
                    onClick={() => {
                      startNewStagePick();
                      saveStagePick();
                    }}
                  >
                    + {zh ? "新建" : "Add"}
                  </Button>
                </div>
              </div>
              {stagePickTarget ? (
                <div className="flex shrink-0 gap-2 border-t border-[color:var(--border-soft)] pt-3">
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    disabled={applyStageRange.isPending || createStageWithNodes.isPending}
                    onClick={saveStagePick}
                  >
                    {stagePickTarget.kind === "edit"
                      ? zh
                        ? "保存范围"
                        : "Save range"
                      : zh
                        ? "创建阶段"
                        : "Create stage"}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={cancelStagePick}>
                    {zh ? "取消" : "Cancel"}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : selectedNode ? (
            <div className="space-y-3">
              {taskRecord && <section className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3 text-sm"><h3 className="font-semibold">真实任务记录</h3><p>状态：{taskRecord.status} · 阶段：{taskRecord.phase}</p><p className="whitespace-pre-wrap">合同：{taskRecord.metrics?.join("；") || "未记录"}</p>{taskRecord.verificationPlan && <p className="whitespace-pre-wrap">验收方案：{taskRecord.verificationPlan}</p>}<p>正式提交：{taskRecord.submissions?.map(item => item.id).join("、") || "未记录"}</p><p>独立评审：{taskRecord.reviews?.map(item => `${item.verdict}（${item.id}）`).join("、") || "未记录"}</p><p>产物：{taskRecord.artifacts?.map(item => `${item.name}（${item.present ? "文件存在" : "未找到"}）`).join("、") || "未记录"}</p><p>Owner 评价：{taskRecord.evaluation?.contribution || "未记录"}</p><p>关联认知：{linkedKnown.map(item => item.title).join("、") || "无"}</p><p>关联迷雾：{linkedFog.map(item => String((item as { title?: string }).title ?? "")).join("、") || "无"}</p></section>}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-semibold">
                    <span className="min-w-0">{selectedNode.title}</span>
                    <span className="font-mono text-xs font-normal text-muted-foreground">{selectedNode.shortRef}</span>
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>{roadmapNodeMetaLine(selectedNode, zh)}</span>
                    <span className="text-muted-foreground/50">·</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setInspectorMode("stages")}
                    >
                      {zh ? "阶段" : "Stage"}: {selectedStage?.title ?? (zh ? "无" : "None")} ▾
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedNode.resolution === "unresolved" ? (
                    <>
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={resolveNode.isPending || selectedNode.isBlocked}
                        title={
                          selectedNode.isBlocked
                            ? zh
                              ? "前置节点尚未全部完成，无法 Resolve"
                              : "Prerequisites incomplete"
                            : undefined
                        }
                        onClick={() => resolveNode.mutate(selectedNode.id)}
                      >
                        Resolve
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className={cn(longTermTertiaryButtonClass, "px-3")}
                        disabled={discardNode.isPending}
                        onClick={() => setDiscardOpen(true)}
                      >
                        Discard
                      </Button>
                    </>
                  ) : null}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label={zh ? "更多" : "More"}>
                        ···
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {(selectedNode.resolution === "discarded" || selectedNode.resolution === "resolved") && (
                        <DropdownMenuItem onClick={() => restoreNode.mutate(selectedNode.id)}>
                          {zh ? "Restore" : "Restore"}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => openEditNode(selectedNode)}>{zh ? "Edit" : "Edit"}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              {selectedNode.isBlocked && selectedNode.blockedBy.length > 0 ? (
                <p className="rounded-[var(--radius-sm)] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  {zh ? "当前节点被阻塞：等待 " : "Blocked: waiting for "}
                  {selectedNode.blockedBy.map((id) => nodeById.get(id)?.shortRef ?? id).join(zh ? "、" : ", ")}
                </p>
              ) : null}
              <section className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3">
                <h3 className="text-xs font-semibold uppercase text-muted-foreground">{m.brief}</h3>
                <label className="mt-2 block text-[11px] font-medium text-muted-foreground">
                  {zh ? "目标" : "Goal"}
                </label>
                <textarea
                  key={`${selectedNode.id}-goal`}
                  className="mt-1 w-full min-h-[3rem] rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 py-1 text-sm"
                  defaultValue={selectedNode.goal ?? ""}
                  placeholder={zh ? "本 Node 要达成什么" : "What this node should achieve"}
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    const current = selectedNode.goal?.trim() ?? "";
                    if (value === current) return;
                    patchNodeField(selectedNode.id, { goal: value || null });
                  }}
                />
                <label className="mt-3 block text-[11px] font-medium text-muted-foreground">
                  {zh ? "约束" : "Constraints"}
                </label>
                <textarea
                  key={`${selectedNode.id}-constraints`}
                  className="mt-1 w-full min-h-[2.5rem] rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 py-1 text-sm"
                  defaultValue={selectedNode.constraints ?? ""}
                  placeholder={zh ? "约束（每行一条或自由文本）" : "Constraints"}
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    const current = selectedNode.constraints?.trim() ?? "";
                    if (value === current) return;
                    patchNodeField(selectedNode.id, { constraints: value || null });
                  }}
                />
                <LongTermNodeChecklistSection
                  routeRef={routeRef}
                  orgId={orgId}
                  nodeId={selectedNode.id}
                  items={detail.checklist}
                />
              </section>
              <section className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3">
                <h3 className="text-xs font-semibold uppercase text-muted-foreground">
                  {zh ? "前置节点" : "Prerequisites"}
                </h3>
                <ul className="mt-1 space-y-1 text-sm">
                  {predecessorDeps.length === 0 ? (
                    <li className="text-muted-foreground">{zh ? "无前置" : "None"}</li>
                  ) : (
                    predecessorDeps.map((dep) => {
                      const pred = nodeById.get(dep.fromNodeId);
                      const predUnresolved = pred?.resolution === "unresolved";
                      return (
                        <li key={dep.id} className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            className="min-w-0 text-left hover:underline"
                            onClick={() => setSelectedNodeId(dep.fromNodeId)}
                          >
                            {labelNode(dep.fromNodeId)}
                            {predUnresolved ? (
                              <span className="ml-2 text-[11px] text-amber-700 dark:text-amber-400">
                                {zh ? "阻塞中" : "Blocking"}
                              </span>
                            ) : pred?.resolution === "resolved" ? (
                              <span className="ml-2 text-[11px] text-muted-foreground">
                                {zh ? "已完成" : "Done"}
                              </span>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            className="text-xs text-destructive"
                            onClick={() =>
                              removeDependency.mutate({ fromNodeId: dep.fromNodeId, toNodeId: dep.toNodeId })
                            }
                          >
                            ×
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Select value={addDepFromId || undefined} onValueChange={setAddDepFromId}>
                    <SelectTrigger className="h-8 min-w-[10rem] text-xs">
                      <SelectValue placeholder={zh ? "添加前置" : "Add prerequisite"} />
                    </SelectTrigger>
                    <SelectContent>
                      {nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => (
                          <SelectItem key={n.id} value={n.id}>
                            {n.shortRef} · {n.title}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(longTermTertiaryButtonClass, "shrink-0 px-3")}
                    disabled={!addDepFromId || addDependency.isPending}
                    onClick={() =>
                      addDependency.mutate({ fromNodeId: addDepFromId, toNodeId: selectedNode.id })
                    }
                  >
                    {zh ? "+ 添加前置" : "+ Add prerequisite"}
                  </Button>
                </div>
                {selectedNode.hasDiscardedPrerequisite ? (
                  <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-400">
                    {zh ? "含已废弃前置" : "Has discarded prerequisite"}
                  </p>
                ) : null}
              </section>
              <section className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3">
                <h3 className="text-xs font-semibold uppercase text-muted-foreground">Work</h3>
                <div className="mt-2">
                  <LongTermWorkLinksSection
                    detail={detail}
                    orgId={orgId}
                    nodeId={selectedNode.id}
                    nodeShortRef={selectedNode.shortRef}
                    compact
                  />
                </div>
              </section>
              <LongTermNodeEvidenceSection routeRef={routeRef} orgId={orgId} node={selectedNode} grouped />
              <details className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] p-3 text-sm">
                <summary className="cursor-pointer text-xs font-semibold uppercase text-muted-foreground">
                  {zh ? "历史记录" : "History"}
                </summary>
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {nodeHistoryLines(selectedNode).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </details>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {zh ? "选择左侧 Node 查看 Inspector。" : "Select a node to inspect."}
            </p>
          )}
          </div>
        }
      />

      <Dialog open={nodeModalOpen} onOpenChange={setNodeModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "新建 Node" : "New node"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">{zh ? "标题" : "Title"}</Label>
              <input
                type="text"
                value={newNodeTitle}
                onChange={(e) => setNewNodeTitle(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{zh ? "类型" : "Type"}</Label>
              <Select value={newNodeType} onValueChange={(v) => setNewNodeType(v as RoadmapNodeType)}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROADMAP_NODE_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {roadmapNodeTypeLabel(type, zh)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={dependsOnSelected}
                disabled={!selectedNode}
                onChange={(e) => setDependsOnSelected(e.target.checked)}
              />
              {zh ? "依赖当前所选节点" : "Depends on selected node"}
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setNodeModalOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!newNodeTitle.trim() || createNode.isPending}
              onClick={() =>
                createNode.mutate({
                  title: newNodeTitle.trim(),
                  dependsOnShortRef: dependsOnSelected && selectedNode ? selectedNode.shortRef : undefined,
                })
              }
            >
              {zh ? "创建" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "废弃 Node" : "Discard node"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label className="text-xs">{zh ? "原因" : "Reason"}</Label>
            <input
              type="text"
              value={discardReason}
              onChange={(e) => setDiscardReason(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDiscardOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!discardReason.trim() || !selectedNode || discardNode.isPending}
              onClick={() =>
                selectedNode &&
                discardNode.mutate({ nodeId: selectedNode.id, reason: discardReason.trim() })
              }
            >
              {zh ? "确认 Discard" : "Confirm discard"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteStageId !== null} onOpenChange={(open) => !open && setDeleteStageId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "删除阶段" : "Delete stage"}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {zh ? "删除阶段只解除分组，节点会保留。" : "Delete stage grouping only; nodes stay."}
          </p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDeleteStageId(null)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!deleteStageId || deleteStage.isPending}
              onClick={() => deleteStageId && deleteStage.mutate(deleteStageId)}
            >
              {zh ? "删除" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editStageOpen} onOpenChange={setEditStageOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "编辑阶段" : "Edit stage"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label className="text-xs">{zh ? "名称" : "Title"}</Label>
            <input
              type="text"
              value={editStageTitle}
              onChange={(e) => setEditStageTitle(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
            />
            <Label className="text-xs">{zh ? "目标" : "Goal"}</Label>
            <textarea
              value={editStageGoal}
              onChange={(e) => setEditStageGoal(e.target.value)}
              rows={3}
              className="w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 py-1 text-sm"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditStageOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!editStageId || !editStageTitle.trim() || patchStage.isPending}
              onClick={() =>
                editStageId &&
                patchStage.mutate({
                  stageId: editStageId,
                  patch: { title: editStageTitle.trim(), goal: editStageGoal.trim() || null },
                })
              }
            >
              {zh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editNodeOpen} onOpenChange={setEditNodeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{zh ? "编辑 Node" : "Edit node"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label className="text-xs">{zh ? "标题" : "Title"}</Label>
            <input
              type="text"
              value={editNodeTitle}
              onChange={(e) => setEditNodeTitle(e.target.value)}
              className="h-9 w-full rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-background px-2 text-sm"
            />
            <Label className="text-xs">{zh ? "类型" : "Type"}</Label>
            <Select value={editNodeType} onValueChange={(v) => setEditNodeType(v as RoadmapNodeType)}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROADMAP_NODE_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {roadmapNodeTypeLabel(type, zh)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label className="text-xs">{zh ? "优先级" : "Priority"}</Label>
            <Select
              value={editNodePriority || "__none__"}
              onValueChange={(v) => setEditNodePriority(v === "__none__" ? "" : (v as RoadmapNodePriority))}
            >
              <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder={zh ? "无" : "None"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{zh ? "无" : "None"}</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditNodeOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!selectedNode || !editNodeTitle.trim() || patchNode.isPending}
              onClick={() =>
                selectedNode &&
                patchNode.mutate({
                  nodeId: selectedNode.id,
                  patch: {
                    title: editNodeTitle.trim(),
                    nodeType: editNodeType,
                    priority: editNodePriority || null,
                  },
                })
              }
            >
              {zh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
