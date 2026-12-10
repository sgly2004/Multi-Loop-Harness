import { listSkills } from './skills.ts'
import type { GoalMap, LongTermStore } from './store.ts'

type Row = Record<string, unknown>

export interface OwnerTrigger {
  id: string
  type: string
  detail?: unknown
}

const guidance = [
  '你负责理解结果、维护 Known/Fog 和路线、组织任务与汇报。正式成果由 Executor 生产，Reviewer 独立验收。',
  '程序会自动派发依赖已满足的任务。健康任务会继续执行，通常结束本回合即可。只有确需等外部事件时才调用 longterm_wait。',
  '默认按目标验收，任务需要时补充共享 metrics 或独立 verificationPlan。用 longterm_relate 管理关系。旧任务存在指标冲突时用 longterm_confirm_contract。',
  '只有产生新认识、路线、里程碑或评价时才写入。PASS 只说明对应交付通过验收。需要详细证据时调用 longterm_get，可按 taskId 查询。验收资源补齐后可用 longterm_retry_review 恢复原提交。',
]

export function buildOwnerInput(store: LongTermStore, id: string, triggers: OwnerTrigger[], events: Row[], previousRevision: number): string {
  const goal = store.goal(id)
  const map = store.mapOf(id)
  const revision = Number(goal['map_revision'])
  const previous = previousRevision > 0 && previousRevision < revision
    ? store.db.prepare('SELECT map_json FROM lt_map_revisions WHERE long_term_id = ? AND revision = ?').get(id, previousRevision) as Row | undefined
    : undefined
  const initialMap = { destination: String(goal['goal']), notes: '', constraints: [], fog: [], outOfScope: [], decisions: [], links: [] }
  const baseline = previousRevision === revision ? map : previous ? parse<GoalMap>(previous['map_json']) : previousRevision === 1 ? initialMap : undefined
  const mapChanges = Object.fromEntries(Object.entries(map).filter(([key, value]) =>
    !baseline || JSON.stringify(value) !== JSON.stringify((baseline as unknown as Row)[key])))
  const ready = new Set(store.ready(id).map(task => task.id))
  const taskStates = store.tasks(id).map(task => {
    const meta = store.meta(task.id)
    return {
      id: task.id, title: task.title, status: task.status,
      ready: ready.has(task.id), paused: store.userPaused(task.id),
      skillBlock: meta['skill_block'] ?? null, reviewBlocked: task.status === 'in_review' && (store.reviewResourceBlocked(task.id) || store.reviewInfrastructureBlocked(task.id)),
      blockers: ['backlog', 'todo', 'blocked'].includes(task.status) ? store.blockers(task.id) : [],
    }
  })
  return [
    `[longterm-owner] goal=${id} mapRevision=${revision}`,
    ...guidance,
    JSON.stringify({
      goal: goal['goal'], contract: parse(goal['contract_json']),
      userRequirement: effectiveRequirements(store, id),
      triggers,
      events: events.map(row => ({ id: Number(row['id']), type: row['type'], detail: parse(row['payload_json']) })),
      results: [...new Set(events.flatMap(row => {
        const detail = parse<{ taskId?: string }>(row['payload_json'])
        return detail?.taskId ? [detail.taskId] : []
      }))].map(taskId => taskResult(store, id, taskId)),
      mapRevision: revision, mapChanges,
      selectedTaskIds: map.selectedTaskIds ?? [],
      ready: taskStates.filter(task => task.ready),
      running: taskStates.filter(task => ['in_progress', 'in_review'].includes(task.status) && !task.reviewBlocked),
      blocked: taskStates.filter(task => task.status === 'blocked' || task.blockers.length || task.skillBlock || task.paused || task.reviewBlocked),
      budget: { callsLeft: store.callsLeft(id), reserved: store.held(id), ...store.mandate(id) },
      skills: listSkills(),
    }),
  ].join('\n')
}

function effectiveRequirements(store: LongTermStore, id: string, taskId?: string): unknown {
  const { status, effective } = store.requirementContext(id, taskId)
  return taskId ? effective.filter(version => (version as { taskId?: string }).taskId === taskId) : { status, effective }
}

function parse<T = unknown>(value: unknown): T | null {
  return typeof value === 'string' ? JSON.parse(value) as T : null
}

function taskResult(store: LongTermStore, goalId: string, taskId: string): unknown {
  const task = store.tasks(goalId).find(item => item.id === taskId)
  if (!task) return { taskId }
  const submission = store.db.prepare(`SELECT id, body_json FROM lt_submissions
    WHERE task_id = ? AND advanced = 1 AND turn_succeeded = 1 ORDER BY rowid DESC LIMIT 1`).get(taskId) as Row | undefined
  const body = parse<{ summary?: string, fields?: unknown, artifacts?: unknown }>(submission?.['body_json'])
  const review = submission && store.db.prepare(`SELECT id, verdict, defects_json, evidence_json, verification_json
    FROM lt_reviews WHERE submission_id = ? AND applied = 1 ORDER BY rowid DESC LIMIT 1`).get(String(submission['id'])) as Row | undefined
  const failure = store.db.prepare(`SELECT error FROM lt_runs WHERE task_id = ? AND error IS NOT NULL
    ORDER BY rowid DESC LIMIT 1`).get(taskId) as Row | undefined
  return {
    taskId, userRequirement: effectiveRequirements(store, goalId, taskId), title: task.title, objective: store.meta(taskId)['objective'], status: task.status,
    submission: submission && {
      id: submission['id'], summary: bounded(body?.summary),
      fields: bounded(body?.fields), artifacts: bounded(body?.artifacts),
    },
    review: review && {
      id: review['id'], verdict: review['verdict'], defects: bounded(parse(review['defects_json'])),
      evidence: bounded(parse(review['evidence_json'])), verification: bounded(parse(review['verification_json'])),
    },
    failure: task.status === 'done' ? undefined : bounded(failure?.['error']),
  }
}

function bounded(value: unknown): unknown {
  if (value === undefined || value === null) return value
  const content = typeof value === 'string' ? value : JSON.stringify(value)
  return content.length <= 3000 ? value : { excerpt: content.slice(0, 3000), detail: '调用 longterm_get 查询该任务原文' }
}
