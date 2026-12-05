import type { RoadmapNodeResolution, RoadmapNodeType } from "@collwe/shared";

export type RoadmapGraphNode = {
  id: string;
  number: number;
  title: string;
  nodeType: RoadmapNodeType;
  resolution: RoadmapNodeResolution;
};

export type RoadmapGraphDependency = {
  fromNodeId: string;
  toNodeId: string;
};

export type DerivedRoadmapNodeState = {
  isFrontier: boolean;
  isBlocked: boolean;
  blockedBy: string[];
  blocks: string[];
  hasDiscardedPrerequisite: boolean;
};

export function computeDerivedRoadmapNodeStates(
  nodes: RoadmapGraphNode[],
  dependencies: RoadmapGraphDependency[],
): Map<string, DerivedRoadmapNodeState> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const predecessors = new Map<string, string[]>();
  const successors = new Map<string, string[]>();

  for (const dep of dependencies) {
    if (!nodeById.has(dep.fromNodeId) || !nodeById.has(dep.toNodeId)) continue;
    const preds = predecessors.get(dep.toNodeId) ?? [];
    preds.push(dep.fromNodeId);
    predecessors.set(dep.toNodeId, preds);
    const succs = successors.get(dep.fromNodeId) ?? [];
    succs.push(dep.toNodeId);
    successors.set(dep.fromNodeId, succs);
  }

  const derived = new Map<string, DerivedRoadmapNodeState>();
  for (const node of nodes) {
    const preds = predecessors.get(node.id) ?? [];
    const unresolvedPreds = preds.filter((predId) => nodeById.get(predId)?.resolution === "unresolved");
    const discardedPreds = preds.filter((predId) => nodeById.get(predId)?.resolution === "discarded");
    const blocks = (successors.get(node.id) ?? []).filter(
      (succId) => nodeById.get(succId)?.resolution === "unresolved",
    );

    if (node.resolution !== "unresolved") {
      derived.set(node.id, {
        isFrontier: false,
        isBlocked: false,
        blockedBy: [],
        blocks,
        hasDiscardedPrerequisite: discardedPreds.length > 0,
      });
      continue;
    }

    derived.set(node.id, {
      isFrontier: unresolvedPreds.length === 0,
      isBlocked: unresolvedPreds.length > 0,
      blockedBy: unresolvedPreds,
      blocks,
      hasDiscardedPrerequisite: discardedPreds.length > 0,
    });
  }

  return derived;
}