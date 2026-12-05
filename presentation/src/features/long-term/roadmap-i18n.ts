import type { RoadmapNode, RoadmapNodeType } from "@collwe/shared";

export function roadmapNodeTypeLabel(type: RoadmapNodeType, zh: boolean): string {
  if (zh) {
    if (type === "research") return "调研";
    if (type === "discussion") return "讨论";
    if (type === "prototype") return "原型";
    return "任务";
  }
  if (type === "research") return "Research";
  if (type === "discussion") return "Discussion";
  if (type === "prototype") return "Prototype";
  return "Task";
}

export function roadmapResolutionLabel(resolution: string, zh: boolean): string {
  if (resolution === "resolved") return zh ? "已完成" : "Resolved";
  if (resolution === "discarded") return zh ? "已废弃" : "Discarded";
  return zh ? "进行中" : "Open";
}

export function roadmapNodeMetaLine(node: RoadmapNode, zh: boolean): string {
  const parts: string[] = [roadmapNodeTypeLabel(node.nodeType, zh)];
  if (node.priority) parts.push(node.priority);
  if (node.expectedCompletionAt) {
    parts.push(new Date(node.expectedCompletionAt).toLocaleDateString());
  }
  if (node.isFrontier) parts.push(zh ? "前沿" : "Frontier");
  if (node.resolution === "resolved") parts.push(zh ? "已完成" : "Resolved");
  if (node.isBlocked) parts.push(zh ? "阻塞" : "Blocked");
  return parts.join(" · ");
}

export function roadmapNodeStatusChip(node: RoadmapNode, zh: boolean): string {
  if (node.resolution === "discarded") return zh ? "已废弃" : "Discarded";
  if (node.isBlocked) return zh ? "阻塞" : "Blocked";
  if (node.isFrontier) return zh ? "前沿" : "Frontier";
  if (node.resolution === "resolved") return zh ? "已完成" : "Resolved";
  return roadmapResolutionLabel(node.resolution, zh);
}
