import {
  boardToDetail,
  boardToListItems,
  boardToRoadmap,
  fetchBoard,
  getBoardSnapshot,
  LOCAL_LONGTERM_ORG_ID,
  resolveBoardGoal,
  type BoardResponse,
} from "@/adapters/longterm-board";
import type {
  AttachLongTermContext,
  CreateLongTerm,
  CreateLongTermAiSession,
  CreateLongTermChecklist,
  CreateLongTermEvidence,
  CreateLongTermKnowledge,
  CreateRoadmapNode,
  CreateRoadmapStage,
  DiscardRoadmapNode,
  LongTermAiSession,
  LongTermAiSessionMode,
  LongTermChecklistItem,
  LongTermContextRef,
  LongTermDetail,
  LongTermEvidence,
  LongTermKnowledgeItem,
  LongTermKnowledgeListQuery,
  LongTermListItem,
  LongTermListQuery,
  LongTermWork,
  LongTermWorkLinkBody,
  LongTermWorkLinkEnriched,
  PatchLongTermChecklist,
  PatchLongTermKnowledge,
  PatchRoadmapNode,
  PatchRoadmapStage,
  ResolveLongTermFog,
  ResolveRoadmapNode,
  RoadmapDependency,
  RoadmapDependencyBody,
  RoadmapNode,
  RoadmapSnapshot,
  RoadmapStage,
  SupersedeLongTermDecision,
  UpdateLongTerm,
  VerifyLongTermChecklist,
} from "@collwe/shared";

export type LongTermAiSessionListItem = {
  id: string;
  mode: LongTermAiSessionMode;
  nodeId: string | null;
  nodeNumber: number | null;
  conversationId: string;
  title: string;
  agentId: string;
  lastActiveAt: string;
  archivedAt: string | null;
};

export type CreateLongTermAiSessionResult = {
  session: LongTermAiSession;
  conversationId: string;
  kickoff: { text: string; deepLink: string };
};

const READONLY = "长期页当前为只读；请通过 Owner Session 修改路线。";

async function ensureBoard(routeRef?: string): Promise<BoardResponse> {
  const cached = getBoardSnapshot();
  if (cached && (!routeRef || resolveBoardGoal(cached, routeRef))) return cached;
  return fetchBoard(routeRef ?? cached?.goal?.id ?? cached?.goals[0]?.id ?? null);
}

function notWritable(): never {
  throw new Error(READONLY);
}

async function organizeLongTerm(routeRef: string, patch: { pinned?: boolean; archived?: boolean }): Promise<void> {
  const response = await fetch("/api/longterm/organize", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: routeRef, ...patch }),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? "整理失败");
  await fetchBoard(routeRef);
}

export const longTermApi = {
  async list(_orgId: string, query: Partial<LongTermListQuery> = {}): Promise<LongTermListItem[]> {
    const board = await fetchBoard();
    let items = boardToListItems(board, board.goal);
    const q = query.q?.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.shortRef.toLowerCase().includes(q) ||
          (item.description ?? "").toLowerCase().includes(q),
      );
    }
    if (query.lifecycle) {
      items = items.filter((item) => item.lifecycle === query.lifecycle);
    }
    if (query.archived) {
      items = items.filter((item) => item.archivedAt);
    } else {
      items = items.filter((item) => !item.archivedAt);
    }
    return items;
  },

  async get(routeRef: string, _orgId?: string): Promise<LongTermDetail> {
    const board = await fetchBoard(routeRef);
    const goal = resolveBoardGoal(board, routeRef);
    if (!goal) throw new Error("找不到长期目标");
    return boardToDetail(goal);
  },

  async create(_orgId: string, data: CreateLongTerm & { attachments?: File[]; requirement?: { text: string; source: { kind: string } }; contract?: { version: number; destination: string; background: string; constraints: string; deliverables: string; allowedConclusions: string; criteria: { id: string; text: string }[] } }): Promise<LongTermWork> {
    const payload = {
      title: data.title,
      goal: data.goal,
      workspace: data.workspaceRelativePath,
      contract: data.contract,
      requirement: data.requirement,
    };
    const form = new FormData();
    form.append("goal", JSON.stringify(payload));
    for (const file of data.attachments ?? []) form.append("attachment", file);
    const hasAttachments = (data.attachments?.length ?? 0) > 0;
    const response = await fetch("/api/longterm/goals", {
      method: "POST",
      credentials: "same-origin",
      ...(hasAttachments ? {} : { headers: { "content-type": "application/json" } }),
      body: hasAttachments ? form : JSON.stringify(payload),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `创建失败 ${response.status}`);
    }
    const created = (await response.json()) as { id: string; title?: string };
    await fetchBoard(created.id);
    const stamp = new Date();
    return {
      id: created.id,
      orgId: LOCAL_LONGTERM_ORG_ID,
      number: 1,
      shortRef: created.id,
      title: created.title ?? data.title,
      description: data.description ?? null,
      goal: data.goal ?? null,
      background: null,
      constraints: null,
      finalExpectedOutput: null,
      workspaceRelativePath: data.workspaceRelativePath ?? ".",
      lifecycle: "active",
      completionApprovalId: null,
      completedAt: null,
      archivedAt: null,
      createdByActorType: null,
      createdByActorId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
  },

  update(_routeRef: string, _data: UpdateLongTerm, _orgId?: string) {
    return notWritable();
  },

  pin: (routeRef: string, _orgId?: string) => organizeLongTerm(routeRef, { pinned: true }),
  unpin: (routeRef: string, _orgId?: string) => organizeLongTerm(routeRef, { pinned: false }),
  archive: (routeRef: string, _orgId?: string) => organizeLongTerm(routeRef, { archived: true }).then(() => longTermApi.get(routeRef)),
  unarchive: (routeRef: string, _orgId?: string) => organizeLongTerm(routeRef, { archived: false }).then(() => longTermApi.get(routeRef)),

  listKnowledge: async (_routeRef: string, _orgId?: string, _query?: Partial<LongTermKnowledgeListQuery>) =>
    [] as LongTermKnowledgeItem[],

  createKnowledge: () => notWritable(),
  patchKnowledge: () => notWritable(),
  removeKnowledge: () => notWritable(),
  resolveFog: () => notWritable(),
  reopenFog: () => notWritable(),
  supersedeDecision: () => notWritable(),

  attachContext: () => notWritable(),
  detachContext: () => notWritable(),

  createChecklistItem: () => notWritable(),
  verifyChecklistItem: () => notWritable(),
  deleteChecklistItem: () => notWritable(),
  patchChecklistItem: () => notWritable(),

  listEvidence: async () => [] as LongTermEvidence[],
  createEvidence: () => notWritable(),
  pinEvidenceToFinal: () => notWritable(),
  unpinEvidenceFromFinal: () => notWritable(),
  deleteEvidence: () => notWritable(),

  async getRoadmap(routeRef: string, _orgId?: string): Promise<RoadmapSnapshot> {
    const board = await ensureBoard(routeRef);
    const goal = resolveBoardGoal(board, routeRef);
    if (!goal) throw new Error("找不到路线数据");
    return boardToRoadmap(goal);
  },

  createRoadmapNode: () => notWritable(),
  patchRoadmapNode: (_routeRef: string, _nodeId: string, _data: PatchRoadmapNode) => notWritable(),
  resolveRoadmapNode: (_routeRef: string, _nodeId: string, _data: ResolveRoadmapNode) => notWritable(),
  discardRoadmapNode: (_routeRef: string, _nodeId: string, _data: DiscardRoadmapNode) => notWritable(),
  restoreRoadmapNode: () => notWritable(),
  addRoadmapDependency: (_routeRef: string, _data: RoadmapDependencyBody) => notWritable(),
  removeRoadmapDependency: () => notWritable(),
  createRoadmapStage: (_routeRef: string, _data: CreateRoadmapStage) => notWritable(),
  patchRoadmapStage: (_routeRef: string, _stageId: string, _data: PatchRoadmapStage) => notWritable(),
  deleteRoadmapStage: () => notWritable(),
  assignRoadmapStageNode: () => notWritable(),
  unassignRoadmapStageNode: () => notWritable(),

  listAiSessions: async () => [] as LongTermAiSessionListItem[],
  createAiSession: () => notWritable(),
  archiveAiSession: () => notWritable(),
  restoreAiSession: () => notWritable(),

  createWorkLink: () => notWritable(),
  deleteWorkLink: () => notWritable(),

  requestCompletion: () => notWritable(),
  requestStageCompletion: () => notWritable(),
};
