import type { Issue, IssueLabel, IssuePriority, IssueStatus } from "@collwe/shared";

export type LongTermTaskRecord = {
  id: string;
  identifier?: string;
  title?: string;
  status?: string;
  phase?: string;
  priority?: string;
  objective?: string;
  createdAt?: string;
  updatedAt?: string;
  longTermId?: string;
  longTermTitle?: string;
  attemptCount?: number;
  attempts?: unknown[];
  submissions?: unknown[];
  reviews?: unknown[];
  runs?: unknown[];
  activity?: unknown[];
  metrics?: unknown[] | null;
  userPaused?: boolean;
  metricsConflict?: boolean;
  verificationPlan?: string | null;
  rationale?: string;
  sources?: { id: string; reason?: string; blocks?: boolean }[];
  evaluation?: { outcome?: string; contribution?: string; issues?: string } | null;
  executor?: string | TaskRole | null;
  reviewer?: string | TaskRole | null;
};

type TaskRole = {
  id?: string;
  name?: string;
  model?: string;
  modelRoute?: string;
  role?: string;
  instruction?: string;
  acceptanceCriteria?: string[];
  outputContract?: { requiredFields?: string[] };
};

const LANE: Record<string, IssueStatus> = {
  backlog: "backlog",
  todo: "todo",
  ready: "todo",
  in_progress: "in_progress",
  executing: "in_progress",
  revising: "in_progress",
  in_review: "in_review",
  reviewing: "in_review",
  blocked: "blocked",
  done: "done",
  accepted: "done",
  canceled: "cancelled",
  cancelled: "cancelled",
};

const PRIORITY: Record<string, IssuePriority> = {
  urgent: "critical",
  critical: "critical",
  high: "high",
  medium: "medium",
  low: "low",
  none: "low",
};

function label(id: string, name: string): IssueLabel {
  return { id, orgId: "local", name, color: "#6b655c" };
}

export function taskToKanbanIssue(task: LongTermTaskRecord): Issue {
  const phase = task.phase || task.status || "unknown";
  const status = LANE[task.status || ""] ?? LANE[phase] ?? "backlog";
  const priority = PRIORITY[task.priority || ""] ?? "medium";
  const labels: IssueLabel[] = [label(`phase:${phase}`, phase)];
  if (task.longTermTitle) labels.push(label(`lt:${task.longTermId || task.longTermTitle}`, task.longTermTitle));
  if (!LANE[task.status || ""] && !LANE[phase]) labels.push(label("unmapped", `状态未映射:${phase}`));
  const created = task.createdAt ? new Date(task.createdAt) : new Date(0);
  const updated = task.updatedAt ? new Date(task.updatedAt) : created;
  return {
    id: task.id,
    orgId: "local",
    parentId: null,
    title: task.title || "未命名",
    description: task.objective ?? null,
    status,
    priority,
    boardOrder: 0,
    assigneeAgentId: null,
    assigneeUserId: null,
    reviewerAgentId: null,
    reviewerUserId: null,
    checkoutRunId: null,
    executionRunId: null,
    executionAgentNameKey: null,
    executionLockedAt: null,
    createdByAgentId: null,
    createdByUserId: null,
    issueNumber: null,
    identifier: task.identifier || task.id,
    projectId: task.longTermId || null,
    requestDepth: 0,
    billingCode: null,
    assigneeAgentRuntimeOverrides: null,
    executionWorkspaceId: null,
    executionWorkspacePreference: null,
    executionWorkspaceSettings: null,
    startedAt: null,
    plannedStartAt: null,
    dueAt: null,
    completedAt: null,
    cancelledAt: null,
    hiddenAt: null,
    labels,
    createdAt: created,
    updatedAt: updated,
  };
}
