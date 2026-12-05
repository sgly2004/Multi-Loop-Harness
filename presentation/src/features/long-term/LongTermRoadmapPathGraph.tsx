import { cn } from "@/lib/utils";
import {
  ROADMAP_LANE_GAP_PX,
  branchStrokeColor,
  computeBranchColors,
  computeGraphLanes,
  dotColumnWidthPx,
  maxLaneForNodes,
  sortNodesTopologically,
} from "@/features/long-term/roadmap-graph-layout";
import { wirePathD } from "@/features/long-term/roadmap-graph-wires";
import { roadmapNodeStatusChip, roadmapNodeTypeLabel } from "@/features/long-term/roadmap-i18n";
import { Checkbox } from "@/components/ui/checkbox";
import type { RoadmapDependency, RoadmapNode, RoadmapStage } from "@collwe/shared";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/context/I18nContext";

const WIRE_WIDTH = 2.75;

function nodeTypeClass(type: string) {
  if (type === "research") return "text-sky-700 dark:text-sky-300";
  if (type === "discussion") return "text-violet-700 dark:text-violet-300";
  if (type === "prototype") return "text-emerald-700 dark:text-emerald-300";
  return "text-amber-700 dark:text-amber-400";
}

type LongTermRoadmapPathGraphProps = {
  nodes: RoadmapNode[];
  dependencies: RoadmapDependency[];
  stages: RoadmapStage[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  zh?: boolean;
  mode: "graph" | "timeline";
  layoutEpoch?: number;
  stagePickMode?: boolean;
  stagePickIds?: ReadonlySet<string>;
  onToggleStagePick?: (nodeId: string) => void;
  isStagePickDisabled?: (nodeId: string) => boolean;
};

export function LongTermRoadmapPathGraph({
  nodes,
  dependencies,
  stages,
  selectedNodeId,
  onSelectNode,
  zh = false,
  mode,
  layoutEpoch = 0,
  stagePickMode = false,
  stagePickIds,
  onToggleStagePick,
  isStagePickDisabled,
}: LongTermRoadmapPathGraphProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dotRefs = useRef(new Map<string, HTMLSpanElement>());
  const [wirePaths, setWirePaths] = useState<{ d: string; stroke: string }[]>([]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const graphLanes = useMemo(() => computeGraphLanes(nodes, dependencies), [nodes, dependencies]);
  const branchColors = useMemo(() => computeBranchColors(nodes, dependencies), [nodes, dependencies]);
  const graphOrder = useMemo(() => sortNodesTopologically(nodes, dependencies), [nodes, dependencies]);
  const orderIndex = useMemo(() => new Map(graphOrder.map((n, index) => [n.id, index])), [graphOrder]);

  const sortByGraphOrder = (list: RoadmapNode[]) =>
    [...list].sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));

  const stageBlocks = useMemo(() => {
    const sortedStages = [...stages].sort((a, b) => a.sortOrder - b.sortOrder);
    const blocks: { stage: RoadmapStage | null; nodes: RoadmapNode[] }[] = sortedStages.map((stage) => ({
      stage,
      nodes: sortByGraphOrder(nodes.filter((n) => n.stageId === stage.id)),
    }));
    const unassigned = sortByGraphOrder(nodes.filter((n) => !n.stageId));
    if (unassigned.length > 0) {
      blocks.unshift({ stage: null, nodes: unassigned });
    }
    return blocks.filter((b) => b.nodes.length > 0);
  }, [nodes, stages, orderIndex]);

  const redrawWires = () => {
    const container = scrollRef.current;
    const svg = svgRef.current;
    if (!container || !svg || mode !== "graph") {
      setWirePaths([]);
      return;
    }

    const cRect = container.getBoundingClientRect();
    const w = container.scrollWidth;
    const h = container.scrollHeight;
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);

    const scrollLeft = container.scrollLeft;
    const scrollTop = container.scrollTop;

    function dotCenter(nodeId: string) {
      const dot = dotRefs.current.get(nodeId);
      if (!dot) return null;
      const r = dot.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - cRect.left + scrollLeft,
        y: r.top + r.height / 2 - cRect.top + scrollTop,
      };
    }

    const paths: { d: string; stroke: string }[] = [];
    for (const dep of dependencies) {
      if (!nodeById.has(dep.fromNodeId) || !nodeById.has(dep.toNodeId)) continue;
      const a = dotCenter(dep.fromNodeId);
      const b = dotCenter(dep.toNodeId);
      if (!a || !b) continue;
      const fromLane = graphLanes.get(dep.fromNodeId) ?? 0;
      const toLane = graphLanes.get(dep.toNodeId) ?? 0;
      const colorNodeId = fromLane > toLane ? dep.fromNodeId : dep.toNodeId;
      const colorIndex = branchColors.get(colorNodeId) ?? 0;
      paths.push({ d: wirePathD(a, b), stroke: branchStrokeColor(colorIndex) });
    }
    setWirePaths(paths);
  };

  useLayoutEffect(() => {
    redrawWires();
    const container = scrollRef.current;
    if (!container || mode !== "graph") return undefined;

    const ro = new ResizeObserver(() => redrawWires());
    ro.observe(container);
    return () => ro.disconnect();
  }, [mode, nodes, dependencies, nodeById, graphLanes, branchColors, selectedNodeId, layoutEpoch]);

  if (mode === "timeline") {
    return (
      <ol className="space-y-1" aria-label={zh ? "Timeline" : "Timeline"}>
        {graphOrder.map((node) => {
          const isActive = selectedNodeId === node.id;
          return (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => onSelectNode(node.id)}
                className={cn(
                  "w-full rounded-[var(--radius-sm)] border px-3 py-2 text-left text-sm transition-colors",
                  node.resolution === "discarded" && "border-dashed opacity-70",
                  isActive
                    ? "border-[color:color-mix(in_oklab,var(--primary)_30%,var(--border-soft))] bg-[color:color-mix(in_oklab,var(--primary)_10%,transparent)]"
                    : "border-transparent hover:bg-muted/40",
                )}
              >
                <span className="text-[11px] text-muted-foreground">
                  {node.expectedCompletionAt ? new Date(node.expectedCompletionAt).toLocaleDateString() : "—"}
                </span>
                <span className={cn("ml-2 font-mono text-[11px]", nodeTypeClass(node.nodeType))}>{node.shortRef}</span>
                <span className="ml-2 font-medium">{node.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <div ref={scrollRef} className="lt-git-graph relative min-h-[12rem] overflow-x-auto">
      <svg ref={svgRef} className="pointer-events-none absolute left-0 top-0 z-0" aria-hidden="true">
        {wirePaths.map((path, index) => (
          <path
            key={index}
            d={path.d}
            fill="none"
            strokeWidth={WIRE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke={path.stroke}
            className="lt-git-wire"
          />
        ))}
      </svg>
      <div className="relative z-[1] min-w-0 space-y-6">
        {stageBlocks.map(({ stage, nodes: stageNodes }) => {
          const resolved = stageNodes.filter((n) => n.resolution === "resolved").length;
          return (
            <section key={stage?.id ?? t("liveUpdates.issue.unassigned")} aria-label={stage?.title ?? (zh ? "未分组" : "Unassigned")}>
              <header className="mb-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--border-soft)] pb-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {stage?.title ?? (zh ? "Path" : "Path")}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {stage
                    ? `${resolved}/${stageNodes.length} ${zh ? "已完成" : "resolved"}`
                    : `${resolved}/${stageNodes.length}`}
                </span>
              </header>
              <div className="space-y-1">
                {(() => {
                  const stageMaxLane = maxLaneForNodes(stageNodes, graphLanes);
                  const dotCol = dotColumnWidthPx(stageMaxLane);
                  return stageNodes.map((node) => {
                  const isActive = selectedNodeId === node.id;
                  const lane = graphLanes.get(node.id) ?? 0;
                  const laneOffset = lane * ROADMAP_LANE_GAP_PX;
                  const branchIndex = branchColors.get(node.id) ?? 0;
                  const branchColor = branchStrokeColor(branchIndex);
                  const picked = stagePickIds?.has(node.id) ?? false;
                  const pickDisabled = isStagePickDisabled?.(node.id) ?? false;
                  return (
                    <div
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      data-lt-node={node.id}
                      onClick={() => onSelectNode(node.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelectNode(node.id);
                        }
                      }}
                      className={cn(
                        "lt-graph-row grid w-full max-w-full cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border px-2 py-2 text-left text-sm transition-colors",
                        node.resolution === "discarded" && "border-dashed opacity-70",
                        node.isFrontier && "border-[color:color-mix(in_oklab,var(--primary)_25%,var(--border-soft))]",
                        node.isBlocked && "opacity-90",
                        isActive
                          ? "border-[color:color-mix(in_oklab,var(--primary)_30%,var(--border-soft))] bg-[color:color-mix(in_oklab,var(--primary)_10%,transparent)]"
                          : "border-transparent hover:bg-muted/40",
                      )}
                      style={{
                        gridTemplateColumns: stagePickMode
                          ? `28px ${dotCol}px 4.5rem minmax(0, 1fr) auto`
                          : `${dotCol}px 4.5rem minmax(0, 1fr) auto`,
                      }}
                    >
                      {stagePickMode ? (
                        <Checkbox
                          checked={picked}
                          disabled={pickDisabled}
                          aria-label={zh ? `选择 ${node.shortRef}` : `Select ${node.shortRef}`}
                          className="size-4 shrink-0"
                          onClick={(event) => event.stopPropagation()}
                          onCheckedChange={() => onToggleStagePick?.(node.id)}
                        />
                      ) : null}
                      <span
                        ref={(el) => {
                          if (el) dotRefs.current.set(node.id, el);
                          else dotRefs.current.delete(node.id);
                        }}
                        className="lt-graph-dot inline-flex w-5 shrink-0 items-center justify-center will-change-transform"
                        style={{ transform: `translateX(${laneOffset}px)` }}
                        aria-hidden="true"
                      >
                        <span
                          className={cn(
                            "box-border rounded-full border-[2.5px] bg-background",
                            node.resolution === "discarded" && "border-dashed opacity-60",
                            node.isFrontier && "ring-2 ring-[color:color-mix(in_oklab,var(--primary)_35%,transparent)]",
                            isActive && "ring-2 ring-[color:color-mix(in_oklab,var(--foreground)_25%,transparent)]",
                          )}
                          style={{
                            width: node.isFrontier ? 11 : 9,
                            height: node.isFrontier ? 11 : 9,
                            borderColor: branchColor,
                            backgroundColor: node.isBlocked
                              ? "color-mix(in oklab, var(--background) 88%, transparent)"
                              : branchColor,
                          }}
                        />
                      </span>
                      <span className={cn("lt-graph-type text-[10px] font-semibold", nodeTypeClass(node.nodeType))}>
                        {roadmapNodeTypeLabel(node.nodeType, zh)}
                      </span>
                      <span className="lt-graph-title min-w-0 truncate">
                        <span className="font-mono text-[11px] text-muted-foreground">{node.shortRef}</span>
                        <span className="ml-2 font-medium">{node.title}</span>
                      </span>
                      <span className="lt-graph-meta shrink-0 text-[10px] text-muted-foreground">
                        {node.expectedCompletionAt
                          ? new Date(node.expectedCompletionAt).toLocaleDateString()
                          : roadmapNodeStatusChip(node, zh)}
                      </span>
                    </div>
                  );
                });
                })()}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
