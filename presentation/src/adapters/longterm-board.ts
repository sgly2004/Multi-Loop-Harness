import { computeDerivedRoadmapNodeStates } from "@/lib/roadmap-derived";
import type {
  LongTermDetail,
  LongTermFrontierSummary,
  LongTermKnowledgeItem,
  LongTermListItem,
  LongTermLifecycle,
  LongTermWorkLinkEnriched,
  RoadmapDependency,
  RoadmapNode,
  RoadmapNodeResolution,
  RoadmapNodeType,
  RoadmapSnapshot,
  RoadmapStage,
} from "@collwe/shared";

export const LOCAL_LONGTERM_ORG_ID = "local";

export type BoardGoalRow = {
  id: string;
  title: string;
  status: string;
  updated_at?: number;
  pinned_at?: number | null;
  archived_at?: number | null;
  fogCount?: number;
  inProgressCount?: number;
};

export type BoardTask = {
  id: string;
  identifier?: string;
  title?: string;
  status?: string;
  phase?: string;
  kind?: string;
  objective?: string;
  rationale?: string;
  routeValid?: boolean | null;
  upstream?: { id: string; identifier?: string; title?: string; status?: string }[];
  blockers?: { id: string; status?: string }[];
  sources?: { id: string; reason?: string; blocks?: boolean }[];
  evaluation?: { outcome?: string; contribution?: string } | null;
  metrics?: string[] | null;
  verificationPlan?: string | null;
  artifacts?: { name: string; path: string; present: boolean }[];
  submissions?: { id: string; attemptId: string; contractOk: boolean; drift?: string[]; artifacts?: { name: string; path: string | null }[] }[];
  reviews?: { id: string; submissionId: string; verdict: string; evidence: string[]; verification: unknown[] }[];
};

export type BoardGoalView = {
  id: string;
  title?: string;
  goal?: string;
  createdBy?: string;
  status?: string;
  outcome?: 'not_formed' | 'achieved' | 'partial' | 'not_achieved' | 'historical_unknown';
  workspace?: string;
  pinnedAt?: number | null;
  archivedAt?: number | null;
  pause?: { tasks?: string[], held?: string[] } | null;
  ownerSessionId?: string;
  dshSessionId?: string | null;
  map?: {
    destination?: string;
    notes?: string;
    constraints?: string[];
    fog?: unknown[];
    known?: { id: string; title: string; content: string; status: string; sourceNodeIds: string[]; evidenceRefs: string[] }[];
    outOfScope?: string[];
    decisions?: { taskId: string; title: string; answer: string }[];
  };
  frontier?: { id: string; identifier?: string; title?: string }[];
  inProgress?: { id: string; identifier?: string; title?: string; phase?: string }[];
  tasks?: BoardTask[];
  milestones?: { id: string; title: string; status: string; criteria?: string; objective?: string; report?: { body?: string; taskIds?: string[] }; createdAt?: number; updatedAt?: number }[];
  contract?: { version: number; destination: string; background: string; constraints: string; deliverables: string; allowedConclusions: string; criteria: { id: string; text: string; allowNotApplicable?: boolean }[] } | null;
  acceptanceProblems?: string[];
  criterionEvidence?: Record<string, { taskId: string; submissionId: string; reviewId: string; verdict: string; evidenceRefs: string[]; location: string } | null>;
  runs?: unknown[];
  budget?: { scope?: string; modelRoute?: string };
  modelRoute?: string;
  modelCalls?: number;
  callsLeft?: number;
  wait?: { at: number; reason: string } | null;
  finalReport?: string | null;
  finishReason?: string | null;
  counts?: { running?: number; reviewing?: number; blocked?: number };
};

export type BoardResponse = {
  revision?: number;
  goals: BoardGoalRow[];
  goal: BoardGoalView | null;
  running?: boolean;
};

let boardSnapshot: BoardResponse | null = null;
const boardGoals = new Map<string, BoardGoalView>();

export function publishBoardSnapshot(next: BoardResponse) {
  boardSnapshot = next;
  if (next.goal) boardGoals.set(next.goal.id, next.goal);
}

export function getBoardGoal(id: string): BoardGoalView | null { return boardGoals.get(id) ?? null; }

export function getBoardSnapshot(): BoardResponse | null {
  return boardSnapshot;
}

function nowDate(value?: number): Date {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value) : new Date();
}

function goalLifecycle(status?: string): LongTermLifecycle {
  if (status === "completed" || status === "exhausted" || status === "failed" || status === "cancelled") {
    return "completed";
  }
  return "active";
}

function shortRefForGoal(goal: BoardGoalRow | BoardGoalView): string {
  return goal.id;
}

function taskNodeType(kind?: string): RoadmapNodeType {
  if (kind === "investigate") return "research";
  if (kind === "decision") return "discussion";
  if (kind === "prototype") return "prototype";
  return "task";
}

function taskResolution(task: BoardTask): RoadmapNodeResolution {
  const outcome = (task.evaluation?.outcome ?? "").trim().toLowerCase();
  if (["rejected", "invalid", "fail", "failed"].includes(outcome)) return "discarded";
  if (["accepted", "confirmed", "pass"].includes(outcome)) return "resolved";
  if (task.status === "canceled" || task.status === "cancelled") return "discarded";
  return "unresolved";
}

function taskNumber(task: BoardTask, index: number): number {
  const id = task.identifier ?? "";
  const match = /-(\d+)$/.exec(id);
  if (match) return Number.parseInt(match[1]!, 10);
  return index + 1;
}

function fogItems(goalId: string, fog: unknown[]): LongTermKnowledgeItem[] {
  return fog.map((entry, index) => {
    const title =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object" && "title" in entry
          ? String((entry as { title?: string }).title ?? "")
        : entry && typeof entry === "object" && "text" in entry
          ? String((entry as { text?: string }).text ?? "")
          : String(entry ?? "");
    const stamp = nowDate();
    return {
      id: `fog-${goalId}-${index}`,
      orgId: LOCAL_LONGTERM_ORG_ID,
      longTermId: goalId,
      kind: "fog",
      title,
      body: null,
      status: "open",
      resolvedAt: null,
      resolutionNote: null,
      supersededById: null,
      sortOrder: index,
      createdByActorType: null,
      createdByActorId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
  });
}

function decisionItems(
  goalId: string,
  decisions: { taskId: string; title: string; answer: string }[],
): LongTermKnowledgeItem[] {
  return decisions.map((item, index) => {
    const stamp = nowDate();
    return {
      id: `decision-${item.taskId}`,
      orgId: LOCAL_LONGTERM_ORG_ID,
      longTermId: goalId,
      kind: "decision",
      title: item.title,
      body: item.answer,
      status: "active",
      resolvedAt: null,
      resolutionNote: null,
      supersededById: null,
      sortOrder: index,
      createdByActorType: null,
      createdByActorId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
  });
}

function workLinksFromTasks(goalId: string, tasks: BoardTask[]): LongTermWorkLinkEnriched[] {
  const stamp = nowDate();
  return tasks.map((task, index) => ({
    id: `link-${task.id}`,
    orgId: LOCAL_LONGTERM_ORG_ID,
    longTermId: goalId,
    nodeId: task.id,
    workType: "issue",
    workId: task.id,
    workTitle: task.title ?? null,
    workStatus: task.phase ?? task.status ?? null,
    longTermShortRef: goalId,
    longTermTitle: null,
    nodeShortRef: task.identifier ?? null,
    nodeTitle: task.title ?? null,
    createdByActorType: null,
    createdByActorId: null,
    createdAt: stamp,
  })) as LongTermWorkLinkEnriched[];
}

function frontierSummaries(tasks: BoardTask[], frontierIds: Set<string>): LongTermFrontierSummary[] {
  return tasks
    .filter((task) => frontierIds.has(task.id))
    .map((task, index) => ({
      id: task.id,
      number: taskNumber(task, index),
      shortRef: task.identifier ?? task.id,
      title: task.title ?? task.id,
      nodeType: taskNodeType(task.kind),
    }));
}

export function boardToRoadmap(goal: BoardGoalView): RoadmapSnapshot {
  const tasks = goal.tasks ?? [];
  const graphNodes = tasks.map((task, index) => ({
    id: task.id,
    number: taskNumber(task, index),
    title: task.title ?? task.id,
    nodeType: taskNodeType(task.kind),
    resolution: taskResolution(task),
  }));
  const hard: RoadmapDependency[] = [];
  for (const task of tasks) {
    for (const upstream of task.upstream ?? []) {
      hard.push({
        id: `${upstream.id}->${task.id}`,
        orgId: LOCAL_LONGTERM_ORG_ID,
        longTermId: goal.id,
        fromNodeId: upstream.id,
        toNodeId: task.id,
        createdAt: nowDate(),
      });
    }
  }
  const derived = computeDerivedRoadmapNodeStates(graphNodes, hard);
  const dependencies = [...hard];
  for (const task of tasks) {
    for (const source of task.sources ?? []) {
      if (source.blocks) continue;
      if (hard.some((item) => item.fromNodeId === source.id && item.toNodeId === task.id)) continue;
      dependencies.push({
        id: `source:${source.id}->${task.id}`,
        orgId: LOCAL_LONGTERM_ORG_ID,
        longTermId: goal.id,
        fromNodeId: source.id,
        toNodeId: task.id,
        createdAt: nowDate(),
      });
    }
  }
  const stages: RoadmapStage[] = (goal.milestones ?? []).map((milestone, index) => ({ id: milestone.id, orgId: LOCAL_LONGTERM_ORG_ID, longTermId: goal.id, title: `${milestone.title} (${milestone.status})`, goal: milestone.objective ?? null, constraints: milestone.criteria ?? null, expectedOutput: milestone.report?.body ?? null, timeRangeStart: null, timeRangeEnd: null, completion: milestone.status === "reached" ? "completed" : "open", completionApprovalId: null, completedAt: milestone.status === "reached" && milestone.updatedAt ? nowDate(milestone.updatedAt) : null, sortOrder: index, layout: null, createdAt: nowDate(milestone.createdAt), updatedAt: nowDate(milestone.updatedAt) }));
  const nodes: RoadmapNode[] = tasks.map((task, index) => {
    const state = derived.get(task.id);
    const stamp = nowDate();
    return {
      id: task.id,
      orgId: LOCAL_LONGTERM_ORG_ID,
      longTermId: goal.id,
      number: taskNumber(task, index),
      shortRef: task.identifier ?? task.id,
      title: task.title ?? task.id,
      nodeType: taskNodeType(task.kind),
      goal: task.objective ?? null,
      constraints: (task.sources ?? []).filter((item) => !item.blocks).map((item) => item.reason).filter(Boolean).join("\n") || null,
      expectedOutput: task.metrics?.join("\n") || null,
      priority: null,
      importance: null,
      expectedCompletionAt: null,
      stageId: (goal.milestones ?? []).find(item => item.report?.taskIds?.includes(task.id))?.id ?? null,
      resolution: taskResolution(task),
      resolutionNote: task.evaluation?.contribution || task.rationale || (task.status === "done" ? "执行已通过，节点结论还没有 Owner 记录" : null),
      resolvedAt: task.status === "done" ? stamp : null,
      discardReason: null,
      discardedAt: task.status === "canceled" || task.status === "cancelled" ? stamp : null,
      layout: null,
      isFrontier: (goal.frontier ?? []).some((item) => item.id === task.id),
      isBlocked: (task.blockers?.length ?? 0) > 0 || task.phase === "blocked",
      blockedBy: (task.blockers ?? []).map((item) => item.id),
      blocks: state?.blocks ?? [],
      hasDiscardedPrerequisite: state?.hasDiscardedPrerequisite ?? false,
      createdByActorType: null,
      createdByActorId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
  });
  return { nodes, dependencies, stages };
}

export function boardToDetail(goal: BoardGoalView): LongTermDetail {
  const stamp = nowDate();
  const map = goal.map ?? {};
  const fogRaw = Array.isArray(map.fog) ? map.fog : [];
  const tasks = goal.tasks ?? [];
  const roadmap = boardToRoadmap(goal);
  const frontierIds = new Set((goal.inProgress ?? []).map((node) => node.id));
  const constraintsText =
    Array.isArray(map.constraints) && map.constraints.length > 0 ? map.constraints.join("\n") : null;

  return {
    id: goal.id,
    orgId: LOCAL_LONGTERM_ORG_ID,
    number: 1,
    shortRef: shortRefForGoal(goal),
    title: goal.title ?? "未命名",
    description: map.notes?.trim() || null,
    goal: map.destination ?? goal.goal ?? null,
    background: map.notes?.trim() || null,
    constraints: constraintsText,
    finalExpectedOutput: null,
    workspaceRelativePath: ".",
    lifecycle: goalLifecycle(goal.status),
    completionApprovalId: null,
    completedAt: goalLifecycle(goal.status) === "completed" ? stamp : null,
    archivedAt: null,
    createdByActorType: null,
    createdByActorId: null,
    createdAt: stamp,
    updatedAt: stamp,
    checklist: [],
    known: [],
    fog: fogItems(goal.id, fogRaw),
    decisions: decisionItems(goal.id, map.decisions ?? []),
    context: [],
    links: workLinksFromTasks(goal.id, tasks),
    frontier: frontierSummaries(tasks, frontierIds),
  };
}

export function boardToListItems(board: BoardResponse, activeGoal?: BoardGoalView | null): LongTermListItem[] {
  const detail = activeGoal ?? board.goal;
  return board.goals.map((row, index) => {
    const stamp = nowDate(row.updated_at);
    const isActive = detail?.id === row.id;
    const fogCount = row.fogCount ?? 0;
    const frontierCount = row.inProgressCount ?? 0;
    return {
      id: row.id,
      number: index + 1,
      shortRef: shortRefForGoal(row),
      title: row.title,
      description: `运行状态：${row.status}`,
      lifecycle: goalLifecycle(row.status),
      archivedAt: row.archived_at ? nowDate(row.archived_at) : null,
      pinnedAt: row.pinned_at ? nowDate(row.pinned_at) : null,
      frontierCount,
      openFogCount: fogCount,
      updatedAt: stamp,
    };
  });
}

export function resolveBoardGoal(board: BoardResponse, routeRef: string): BoardGoalView | null {
  if (board.goal && (board.goal.id === routeRef || shortRefForGoal(board.goal) === routeRef)) {
    return board.goal;
  }
  const row = board.goals.find((goal) => goal.id === routeRef);
  if (row && board.goal?.id === row.id) return board.goal;
  return null;
}

export async function fetchBoard(goalId?: string | null): Promise<BoardResponse> {
  const suffix = goalId ? `?id=${encodeURIComponent(goalId)}` : "";
  const response = await fetch(`/api/longterm/board${suffix}`, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`长期看板读取失败 ${response.status}`);
  }
  const body = (await response.json()) as BoardResponse;
  publishBoardSnapshot(body);
  return body;
}
