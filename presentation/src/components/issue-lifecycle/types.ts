import type { Issue, IssueSchedulingMode, IssueTodoItemType } from "@collwe/shared";

export type IssueTodoView = {
  id: string;
  title: string;
  itemType: IssueTodoItemType;
  sortOrder: number;
  completed: boolean;
  completedAt: string | null;
  metadata: Record<string, unknown>;
};

export type IssueChecklistItemView = {
  id?: string;
  standard: string;
  method?: string | null;
  completed?: boolean;
  artifactRef?: string | null;
  completionRationale?: string | null;
  completedByRole?: string | null;
};

export type IssueVersionSummary = {
  id: string;
  versionNumber: number;
  status: "current" | "superseded" | "pending_confirmation" | string;
  createdAt: string;
};

export type IssueVersionDetail = IssueVersionSummary & {
  issueId: string;
  snapshot: {
    briefMarkdown?: string | null;
    brief?: string | null;
    checklistItems?: IssueChecklistItemView[];
    plan?: {
      schedulingMode?: IssueSchedulingMode;
      phaseSubIssue?: Record<string, unknown> | null;
      phaseParentTodos?: Array<Record<string, unknown>>;
    };
  };
  updatedAt: string;
};

export type IssueBlackboardEntry = {
  id: string;
  claimText: string;
  evidence: Record<string, unknown>;
  issueVersionIdAtWrite: string;
  promotedFromEntryId: string | null;
  submissionId: string | null;
  supersedesEntryId: string | null;
  createdAt: string;
};

export type IssueSchedulingProjection = {
  issueId: string;
  todos: IssueTodoView[];
  openHumanApprovalTodoIds: string[];
  blockingSummary: string | null;
};

export type IssueLifecycleView = {
  id: string;
  orgId: string;
  status: string;
  commentGatePhase: string | null;
  planningMode: string | null;
  agentsLockedAt: string | null;
  pausedAt: string | null;
  requirePlannerConfirmation: boolean;
  checkoutRunId: string | null;
  executionRunId: string | null;
  executionLockedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
};

export type IssueSchedulingGates = {
  mayScheduleAssignee: boolean;
  mayScheduleReviewer: boolean;
  commentGatePhase: string | null;
  paused: boolean;
};

export type IssuePendingChange = {
  id: string;
  orgId: string;
  issueId: string;
  kind: string;
  draftSnapshot: Record<string, unknown>;
  plannerSessionId: string | null;
  status: string;
  feedback: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IssueDetailAggregate = {
  lifecycle?: IssueLifecycleView;
  scheduling?: IssueSchedulingProjection;
  schedulingGates?: IssueSchedulingGates;
  activePendingChanges?: IssuePendingChange[];
};

export type IssueDetailView = Issue & IssueDetailAggregate;

export type SubmitForReviewResult = {
  outcome: "submitted" | "executor_sweep_pending";
  issue: Issue;
  pendingCommentCount?: number;
  submission?: { id: string };
};
