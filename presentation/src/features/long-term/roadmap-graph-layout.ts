import { branchPaletteColor, GRAPH_BRANCH_PALETTE } from "@/features/long-term/roadmap-graph-palette";
import type { RoadmapDependency, RoadmapNode } from "@collwe/shared";

export const ROADMAP_LANE_GAP_PX = 20;
const DOT_COLUMN_BASE_PX = 20;

export function dotColumnWidthPx(maxLane: number): number {
  return DOT_COLUMN_BASE_PX + maxLane * ROADMAP_LANE_GAP_PX;
}

function buildGraphIndexes(nodes: RoadmapNode[], dependencies: RoadmapDependency[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const children = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  const parentCount = new Map<string, number>();

  for (const id of nodeIds) {
    children.set(id, []);
    parents.set(id, []);
    parentCount.set(id, 0);
  }

  for (const dep of dependencies) {
    if (!nodeIds.has(dep.fromNodeId) || !nodeIds.has(dep.toNodeId)) continue;
    children.get(dep.fromNodeId)!.push(dep.toNodeId);
    parents.get(dep.toNodeId)!.push(dep.fromNodeId);
    parentCount.set(dep.toNodeId, (parentCount.get(dep.toNodeId) ?? 0) + 1);
  }

  const sortByNumber = (a: string, b: string) => (byId.get(a)?.number ?? 0) - (byId.get(b)?.number ?? 0);
  for (const id of nodeIds) {
    children.get(id)!.sort(sortByNumber);
    parents.get(id)!.sort(sortByNumber);
  }

  return { byId, nodeIds, children, parents, parentCount };
}

/**
 * Row order: a node appears only after **all** prerequisites are placed.
 * Among ready nodes, pick the smallest node number (stable, predictable).
 */
export function sortNodesTopologically(
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): RoadmapNode[] {
  const { parents } = buildGraphIndexes(nodes, dependencies);
  const placed = new Set<string>();
  const out: RoadmapNode[] = [];

  while (out.length < nodes.length) {
    const candidates = nodes.filter((n) => {
      if (placed.has(n.id)) return false;
      return (parents.get(n.id) ?? []).every((p) => placed.has(p));
    });
    if (candidates.length === 0) {
      for (const node of nodes) {
        if (!placed.has(node.id)) out.push(node);
      }
      break;
    }
    candidates.sort((a, b) => a.number - b.number);
    const next = candidates[0];
    placed.add(next.id);
    out.push(next);
  }

  return out;
}

/**
 * Lane index per node:
 * - Fork: first dependent by number stays on parent lane; siblings branch right.
 * - Chain: single child inherits parent lane.
 * - Join (2+ prerequisites): merge back to the leftmost parent lane (main spine).
 */
export function computeGraphLanes(
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): Map<string, number> {
  const { children, parents } = buildGraphIndexes(nodes, dependencies);
  const lanes = new Map<string, number>();
  for (const node of nodes) {
    lanes.set(node.id, 0);
  }

  const ordered = sortNodesTopologically(nodes, dependencies);
  for (const node of ordered) {
    const prereqs = parents.get(node.id) ?? [];
    if (prereqs.length >= 2) {
      const mergeLane = Math.min(...prereqs.map((p) => lanes.get(p) ?? 0));
      lanes.set(node.id, mergeLane);
    }
  }

  for (const node of ordered) {
    const fromLane = lanes.get(node.id) ?? 0;
    const outs = children.get(node.id) ?? [];
    if (outs.length === 0) continue;
    if (outs.length === 1) {
      const toId = outs[0];
      const toPrereqs = parents.get(toId) ?? [];
      if (toPrereqs.length < 2) {
        lanes.set(toId, Math.max(lanes.get(toId) ?? 0, fromLane));
      }
      continue;
    }
    outs.forEach((toId, index) => {
      const branchLane = index === 0 ? fromLane : fromLane + index;
      lanes.set(toId, Math.max(lanes.get(toId) ?? 0, branchLane));
    });
  }

  return lanes;
}

/** @deprecated Use sortNodesTopologically — DFS breaks join nodes (N2 before N4). */
export function sortNodesDepthFirst(
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): RoadmapNode[] {
  return sortNodesTopologically(nodes, dependencies);
}

/** @deprecated Use sortNodesTopologically for PATH graph rows. */
export function sortNodesForDependencyGraph(
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): RoadmapNode[] {
  return sortNodesTopologically(nodes, dependencies);
}

export function maxLaneForNodes(nodes: RoadmapNode[], lanes: Map<string, number>): number {
  let max = 0;
  for (const node of nodes) {
    max = Math.max(max, lanes.get(node.id) ?? 0);
  }
  return max;
}

/** @deprecated use GRAPH_BRANCH_PALETTE — kept for tests importing the array */
export const GRAPH_BRANCH_COLORS = GRAPH_BRANCH_PALETTE;

export function branchStrokeColor(index: number): string {
  return branchPaletteColor(index);
}

/**
 * Color index per node — follows the branch that “owns” the commit (like VS Code / Git Graph).
 * Fork siblings get new indices; join nodes take the leftmost parent branch.
 */
export function computeBranchColors(
  nodes: RoadmapNode[],
  dependencies: RoadmapDependency[],
): Map<string, number> {
  const { children, parents } = buildGraphIndexes(nodes, dependencies);
  const branch = new Map<string, number>();
  for (const node of nodes) {
    branch.set(node.id, 0);
  }
  let nextBranch = 1;
  const ordered = sortNodesTopologically(nodes, dependencies);

  for (const node of ordered) {
    const prereqs = parents.get(node.id) ?? [];
    if (prereqs.length >= 2) {
      branch.set(node.id, Math.min(...prereqs.map((p) => branch.get(p) ?? 0)));
    }
  }

  for (const node of ordered) {
    const fromBranch = branch.get(node.id) ?? 0;
    const outs = children.get(node.id) ?? [];
    if (outs.length === 0) continue;
    if (outs.length === 1) {
      const toId = outs[0];
      if ((parents.get(toId) ?? []).length < 2) {
        branch.set(toId, Math.max(branch.get(toId) ?? 0, fromBranch));
      }
      continue;
    }
    outs.forEach((toId, index) => {
      if (index === 0 && (parents.get(toId) ?? []).length < 2) {
        branch.set(toId, Math.max(branch.get(toId) ?? 0, fromBranch));
      } else {
        const b = nextBranch++;
        branch.set(toId, Math.max(branch.get(toId) ?? 0, b));
      }
    });
  }

  return branch;
}

export function edgeUsesBranchLane(
  dep: RoadmapDependency,
  lanes: Map<string, number>,
  dependencies: RoadmapDependency[],
  nodeById: Map<string, RoadmapNode>,
): boolean {
  const toLane = lanes.get(dep.toNodeId) ?? 0;
  const fromLane = lanes.get(dep.fromNodeId) ?? 0;
  if (fromLane > toLane) return true;
  if (toLane > fromLane) return true;
  const siblings = dependencies.filter((d) => d.fromNodeId === dep.fromNodeId).map((d) => d.toNodeId);
  if (siblings.length <= 1) return false;
  const ordered = siblings
    .map((id) => nodeById.get(id))
    .filter(Boolean)
    .sort((a, b) => a!.number - b!.number);
  return ordered[0]?.id !== dep.toNodeId;
}
