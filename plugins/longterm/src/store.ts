import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SqliteTaskboardProvider } from '../../taskboard/vendor/lib/sqlite/index.js'
import type { TaskboardTask } from '../../taskboard/vendor/lib/domain/index.js'
import { LoopError } from './errors.ts'
import { resolveSkill, type ResolvedSkill } from './skills.ts'

export interface RoleSpec {
  role: string
  instruction: string
  skills: string[]
  inputRefs: string[]
  outputContract: { requiredArtifacts?: string[], requiredFields?: string[] }
  acceptanceCriteria?: string[]
  modelRoute: string
}

export interface Mandate {
  scope: string
  allowedTools: string[]
  maxModelCalls: number
  concurrency: number
  deadline?: number
  modelRoute: string
}

export interface GoalMap {
  destination: string
  notes: string
  constraints: string[]
  fog: string[]
  outOfScope: string[]
  decisions: { taskId: string, title: string, answer: string }[]
}

type Row = Record<string, unknown>

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lt_goals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  project_key TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  workspace TEXT NOT NULL,
  created_by TEXT NOT NULL,
  mandate_json TEXT NOT NULL,
  status TEXT NOT NULL,
  owner_session_id TEXT NOT NULL,
  execution_epoch INTEGER NOT NULL,
  map_revision INTEGER NOT NULL,
  map_json TEXT NOT NULL,
  wait_json TEXT,
  model_calls INTEGER NOT NULL DEFAULT 0,
  empty_streak INTEGER NOT NULL DEFAULT 0,
  final_report TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  long_term_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  dedupe_key TEXT,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS lt_events_dedupe ON lt_events(long_term_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS lt_leases (
  long_term_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  acquired_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_task_meta (
  task_id TEXT PRIMARY KEY,
  long_term_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  method TEXT,
  objective TEXT NOT NULL,
  rationale TEXT NOT NULL,
  executor_json TEXT NOT NULL,
  reviewer_json TEXT NOT NULL,
  attempt_budget INTEGER NOT NULL,
  contract_version INTEGER NOT NULL,
  execution_epoch INTEGER NOT NULL,
  milestone_id TEXT,
  skill_block TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_deps (
  task_id TEXT NOT NULL,
  depends_on TEXT NOT NULL,
  resolution_version INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on)
);
CREATE TABLE IF NOT EXISTS lt_attempts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  role TEXT NOT NULL,
  session_id TEXT NOT NULL,
  skills_json TEXT NOT NULL,
  model_route TEXT NOT NULL,
  status TEXT NOT NULL,
  submission_id TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS lt_submissions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL UNIQUE,
  contract_version INTEGER NOT NULL,
  execution_epoch INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_reviews (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL,
  reviewer_session_id TEXT NOT NULL,
  verdict TEXT NOT NULL,
  score REAL,
  defects_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  execution_epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_evaluations (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL UNIQUE,
  outcome TEXT NOT NULL,
  contribution TEXT NOT NULL,
  issues TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_milestones (
  id TEXT PRIMARY KEY,
  long_term_id TEXT NOT NULL,
  title TEXT NOT NULL,
  reporting_objective TEXT NOT NULL,
  criteria TEXT NOT NULL,
  status TEXT NOT NULL,
  report_json TEXT,
  notified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_runs (
  id TEXT PRIMARY KEY,
  long_term_id TEXT NOT NULL,
  role TEXT NOT NULL,
  task_id TEXT,
  attempt_id TEXT,
  session_id TEXT NOT NULL,
  model_route TEXT NOT NULL,
  state TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  last_event TEXT,
  error TEXT
);
CREATE TABLE IF NOT EXISTS lt_commands (
  id TEXT PRIMARY KEY,
  long_term_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_idempotency (
  key TEXT PRIMARY KEY,
  result_json TEXT NOT NULL
);
`

export class LongTermStore {
  readonly provider: SqliteTaskboardProvider
  readonly db: DatabaseSync
  readonly attachmentRoot: string
  readonly now: () => number
  readonly trace: { at: number, type: string, detail: unknown }[] = []

  constructor(path: string, now: () => number = Date.now) {
    this.now = now
    this.attachmentRoot = join(dirname(path), 'attachments')
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.provider = new SqliteTaskboardProvider(path, { root: this.attachmentRoot })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(SCHEMA)
  }

  close(): void {
    this.db.close()
    this.provider.close()
  }

  note(type: string, detail: unknown): void {
    this.trace.push({ at: this.now(), type, detail })
  }

  createGoal(input: { actorId: string, title: string, goal: string, workspace: string, mandate: Mandate }): { id: string, projectId: string } {
    const id = this.nid('LT-', 'lt')
    const key = `L${String(this.count('lt_key')).padStart(2, '0')}`.slice(0, 10)
    const project = this.provider.createProject(
      { key, name: input.title },
      { kind: 'human', actorId: input.actorId },
    )
    const map: GoalMap = { destination: input.goal, notes: '', constraints: [], fog: [], outOfScope: [], decisions: [] }
    const owner = `owner:${id}`
    this.db.prepare(`INSERT INTO lt_goals(id, project_id, project_key, title, goal, workspace, created_by, mandate_json, status, owner_session_id, execution_epoch, map_revision, map_json, model_calls, empty_streak, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 1, 1, ?, 0, 0, ?, ?)`).run(
      id, project.id, project.key, input.title, input.goal, input.workspace, input.actorId, JSON.stringify(input.mandate), owner, JSON.stringify(map), this.now(), this.now(),
    )
    this.note('goal.created', { id, by: input.actorId })
    return { id, projectId: project.id }
  }

  goal(id: string): Row {
    const row = this.db.prepare('SELECT * FROM lt_goals WHERE id = ?').get(id) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `长程目标 ${id} 不存在`)
    return row
  }

  mandate(id: string): Mandate {
    return JSON.parse(String(this.goal(id)['mandate_json'])) as Mandate
  }

  mapOf(id: string): GoalMap {
    return JSON.parse(String(this.goal(id)['map_json'])) as GoalMap
  }

  owner(id: string) {
    const goal = this.goal(id)
    const session = String(goal['owner_session_id'])
    return { kind: 'owner' as const, actorId: session, sessionId: session, agentId: session, longTermId: id }
  }

  updateMap(id: string, patch: Partial<GoalMap>, sessionId: string): void {
    this.requireOwner(id, sessionId)
    const current = this.mapOf(id)
    const next = { ...current, ...patch }
    const revision = Number(this.goal(id)['map_revision']) + 1
    this.db.prepare('UPDATE lt_goals SET map_json = ?, map_revision = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), revision, this.now(), id)
    this.note('map.updated', { id, revision })
  }

  enqueue(id: string, type: string, payload: unknown, dedupe?: string): void {
    try {
      this.db.prepare('INSERT INTO lt_events(long_term_id, type, payload_json, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id, type, JSON.stringify(payload ?? {}), dedupe ?? null, this.now(),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE')) throw error
    }
  }

  pendingEvents(id: string): Row[] {
    return this.db.prepare('SELECT * FROM lt_events WHERE long_term_id = ? AND consumed_at IS NULL ORDER BY id').all(id) as Row[]
  }

  consumeEvents(id: string): void {
    this.db.prepare('UPDATE lt_events SET consumed_at = ? WHERE long_term_id = ? AND consumed_at IS NULL').run(this.now(), id)
  }

  acquireLease(id: string, sessionId: string): boolean {
    const goal = this.goal(id)
    const existing = this.db.prepare('SELECT * FROM lt_leases WHERE long_term_id = ?').get(id) as Row | undefined
    if (existing && String(existing['session_id']) !== sessionId) return false
    this.db.prepare(`INSERT INTO lt_leases(long_term_id, session_id, epoch, acquired_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(long_term_id) DO UPDATE SET session_id = excluded.session_id, epoch = excluded.epoch, acquired_at = excluded.acquired_at`).run(
      id, sessionId, Number(goal['execution_epoch']), this.now(),
    )
    return true
  }

  releaseLease(id: string, sessionId: string): void {
    this.db.prepare('DELETE FROM lt_leases WHERE long_term_id = ? AND session_id = ?').run(id, sessionId)
  }

  charge(id: string): void {
    const goal = this.goal(id)
    const mandate = this.mandate(id)
    const used = Number(goal['model_calls'])
    if (used >= mandate.maxModelCalls) throw new LoopError('BUDGET', '模型调用预算已用完，不会更换模型')
    this.db.prepare('UPDATE lt_goals SET model_calls = model_calls + 1, updated_at = ? WHERE id = ?').run(this.now(), id)
  }

  callsLeft(id: string): number {
    return this.mandate(id).maxModelCalls - Number(this.goal(id)['model_calls'])
  }

  setStatus(id: string, status: string, report?: string): void {
    this.db.prepare('UPDATE lt_goals SET status = ?, final_report = COALESCE(?, final_report), wait_json = CASE WHEN ? IN (\'completed\',\'exhausted\',\'failed\',\'cancelled\') THEN NULL ELSE wait_json END, updated_at = ? WHERE id = ?').run(
      status, report ?? null, status, this.now(), id,
    )
  }

  setWait(id: string, wait: { at: number, reason: string, fired: boolean } | null): void {
    this.db.prepare('UPDATE lt_goals SET wait_json = ?, status = ?, updated_at = ? WHERE id = ?').run(
      wait ? JSON.stringify(wait) : null, wait ? 'waiting' : 'active', this.now(), id,
    )
  }

  bumpEmpty(id: string): number {
    this.db.prepare('UPDATE lt_goals SET empty_streak = empty_streak + 1, updated_at = ? WHERE id = ?').run(this.now(), id)
    return Number(this.goal(id)['empty_streak'])
  }

  clearEmpty(id: string): void {
    this.db.prepare('UPDATE lt_goals SET empty_streak = 0 WHERE id = ?').run(id)
  }

  stop(id: string, sessionId: string): void {
    this.requireOwnerOrHuman(id, sessionId)
    const epoch = Number(this.goal(id)['execution_epoch']) + 1
    this.db.prepare('UPDATE lt_goals SET execution_epoch = ?, status = \'cancelled\', wait_json = NULL, updated_at = ? WHERE id = ?').run(epoch, this.now(), id)
    this.releaseLease(id, String(this.goal(id)['owner_session_id']))
    for (const task of this.tasks(id)) {
      if (['done', 'canceled'].includes(task.status)) continue
      this.provider.cancel(task.id, task.version, this.owner(id))
    }
    this.note('goal.stopped', { id, epoch })
  }

  createTask(id: string, sessionId: string, input: {
    title: string
    kind: 'decision' | 'execution'
    method?: string
    objective: string
    rationale: string
    dependsOn?: string[]
    attemptBudget?: number
    executor: RoleSpec
    reviewer: RoleSpec
    idempotencyKey?: string
  }): { taskId: string, identifier: string, skillBlock: string | null } {
    this.requireOwner(id, sessionId)
    this.requireActive(id)
    if (input.idempotencyKey) {
      const prior = this.db.prepare('SELECT result_json FROM lt_idempotency WHERE key = ?').get(`${id}:${input.idempotencyKey}`) as Row | undefined
      if (prior) return JSON.parse(String(prior['result_json'])) as { taskId: string, identifier: string, skillBlock: string | null }
    }
    const mandate = this.mandate(id)
    for (const spec of [input.executor, input.reviewer]) this.assertRole(spec, mandate.modelRoute)
    const names = [...input.executor.skills, ...input.reviewer.skills]
    const resolved = input.executor.skills.map(name => ({ name, skill: resolveSkill(name) }))
    const missing = [...new Set(names.filter(name => resolveSkill(name) === null))]
    const goal = this.goal(id)
    const owner = this.owner(id)
    const task = this.provider.createTask({
      projectId: String(goal['project_id']) as never,
      title: input.title,
      description: input.objective,
      status: 'backlog',
      priority: 'high',
      creator: sessionId,
      labels: [input.kind],
      source: { longTermId: id, kind: input.kind },
    }, owner)
    const executorJson = { ...input.executor, resolvedSkills: resolved.filter(item => item.skill).map(item => item.skill as ResolvedSkill) }
    this.db.prepare(`INSERT INTO lt_task_meta(task_id, long_term_id, kind, method, objective, rationale, executor_json, reviewer_json, attempt_budget, contract_version, execution_epoch, skill_block, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(
      task.id, id, input.kind, input.method ?? null, input.objective, input.rationale,
      JSON.stringify(executorJson), JSON.stringify(input.reviewer),
      input.attemptBudget ?? 3, Number(goal['execution_epoch']), missing.length ? missing.join(',') : null, this.now(),
    )
    for (const dep of input.dependsOn ?? []) {
      const dependency = this.provider.getTask(dep)
      const relation = this.provider.addRelation(dependency.id, dependency.version, task.id, 'blocks', owner)
      this.db.prepare('INSERT INTO lt_deps(task_id, depends_on, resolution_version) VALUES (?, ?, ?)').run(task.id, dependency.id, dependency.version)
      void relation
    }
    const result = { taskId: task.id, identifier: task.identifier, skillBlock: missing.length ? missing.join(',') : null }
    if (input.idempotencyKey) this.db.prepare('INSERT INTO lt_idempotency(key, result_json) VALUES (?, ?)').run(`${id}:${input.idempotencyKey}`, JSON.stringify(result))
    if (missing.length) this.enqueue(id, 'task.skill_blocked', { taskId: task.id, missing }, `skill:${task.id}`)
    this.note('task.created', { taskId: task.id, identifier: task.identifier, by: sessionId, skillBlock: result.skillBlock })
    return result
  }

  cancelTask(id: string, sessionId: string, taskId: string, reason: string): void {
    this.requireOwner(id, sessionId)
    const task = this.provider.getTask(taskId)
    if (task.status === 'canceled') return
    this.provider.cancel(task.id, task.version, this.owner(id))
    this.provider.comment(this.provider.getTask(taskId).id, this.provider.getTask(taskId).version, reason, this.owner(id))
    this.note('task.canceled', { taskId, reason })
  }

  replaceDependency(id: string, sessionId: string, taskId: string, remove: string[], add: string[], reason: string): void {
    this.requireOwner(id, sessionId)
    const owner = this.owner(id)
    const detail = this.provider.getTaskDetail(taskId as never, { activityLimit: 0 })
    for (const dep of remove) {
      const relation = detail.relations.find(item => item.kind === 'blocks' && item.targetTaskId === taskId && item.sourceTaskId === dep)
      if (!relation) continue
      const source = this.provider.getTask(dep)
      this.provider.removeRelation(relation.id, source.version, owner)
      this.db.prepare('DELETE FROM lt_deps WHERE task_id = ? AND depends_on = ?').run(taskId, dep)
    }
    let current = this.provider.getTask(taskId)
    for (const dep of add) {
      const dependency = this.provider.getTask(dep)
      this.provider.addRelation(dependency.id, dependency.version, current.id, 'blocks', owner)
      this.db.prepare('INSERT OR REPLACE INTO lt_deps(task_id, depends_on, resolution_version) VALUES (?, ?, ?)').run(taskId, dependency.id, dependency.version)
      current = this.provider.getTask(taskId)
    }
    this.provider.comment(this.provider.getTask(taskId).id, this.provider.getTask(taskId).version, `依赖变更：${reason}`, owner)
    this.note('dependency.replaced', { taskId, remove, add, reason })
  }

  tasks(id: string): TaskboardTask[] {
    const goal = this.goal(id)
    return this.provider.listTasks({ projectId: String(goal['project_id']) as never, limit: 500, includeArchived: true })
  }

  meta(taskId: string): Row {
    const row = this.db.prepare('SELECT * FROM lt_task_meta WHERE task_id = ?').get(taskId) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `任务 ${taskId} 没有合同`)
    return row
  }

  blockers(taskId: string): { id: string, identifier: string, status: string, title: string }[] {
    const detail = this.provider.getTaskDetail(taskId as never, { activityLimit: 0 })
    const found = []
    for (const relation of detail.relations) {
      if (relation.kind !== 'blocks' || relation.targetTaskId !== taskId) continue
      const source = this.provider.getTask(relation.sourceTaskId)
      if (source.status !== 'done') found.push({ id: source.id, identifier: source.identifier, status: source.status, title: source.title })
    }
    return found
  }

  ready(id: string): TaskboardTask[] {
    return this.tasks(id).filter(task => {
      if (task.status !== 'todo' && task.status !== 'backlog') return false
      if (this.blockers(task.id).length > 0) return false
      if (this.meta(task.id)['skill_block']) return false
      const detail = this.provider.getTaskDetail(task.id, { activityLimit: 0 })
      if (detail.activeClaim) return false
      return true
    })
  }

  runningCount(id: string): number {
    return this.tasks(id).filter(task => task.status === 'in_progress' || task.status === 'in_review').length
  }

  claimExecutor(id: string, taskId: string): { attemptId: string, sessionId: string, dir: string } {
    this.requireActive(id)
    const goal = this.goal(id)
    const meta = this.meta(taskId)
    if (meta['skill_block']) throw new LoopError('SKILL', `技能未加载：${String(meta['skill_block'])}`)
    if (Number(meta['execution_epoch']) !== Number(goal['execution_epoch'])) throw new LoopError('EPOCH', '旧执行纪元不能再派发')
    const used = this.attemptCount(taskId, 'executor')
    if (used >= Number(meta['attempt_budget'])) throw new LoopError('BUDGET', '尝试次数已用完')
    if (this.blockers(taskId).length) throw new LoopError('BLOCKED', '依赖尚未按有效 resolution 解除')
    const commandId = randomUUID()
    this.db.prepare('INSERT INTO lt_commands(id, long_term_id, kind, payload_json, status, created_at) VALUES (?, ?, \'dispatch\', ?, \'pending\', ?)').run(
      commandId, id, JSON.stringify({ taskId }), this.now(),
    )
    let task = this.provider.getTask(taskId)
    if (task.status === 'backlog') task = this.provider.approve(task.id, task.version, this.owner(id))
    if (task.status !== 'todo') throw new LoopError('STATE', `不能领取状态为 ${task.status} 的任务`)
    const attemptId = randomUUID()
    const sessionId = `executor:${attemptId}`
    const actor = { kind: 'agent' as const, actorId: sessionId, sessionId, agentId: sessionId }
    this.provider.claim(task.id, { expectedVersion: task.version, sessionId, agentId: sessionId }, actor)
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec & { resolvedSkills?: ResolvedSkill[] }
    this.db.prepare(`INSERT INTO lt_attempts(id, task_id, n, role, session_id, skills_json, model_route, status, started_at)
      VALUES (?, ?, ?, 'executor', ?, ?, ?, 'running', ?)`).run(
      attemptId, taskId, used + 1, sessionId, JSON.stringify(executor.resolvedSkills ?? []), executor.modelRoute, this.now(),
    )
    this.db.prepare('UPDATE lt_commands SET status = \'done\' WHERE id = ?').run(commandId)
    const dir = join(String(goal['workspace']), '.longterm', 'attempts', attemptId)
    mkdirSync(dir, { recursive: true })
    this.note('task.claimed', { taskId, attemptId, sessionId })
    return { attemptId, sessionId, dir }
  }

  recordRun(input: { longTermId: string, role: string, taskId?: string, attemptId?: string, sessionId: string, modelRoute: string, state: string, error?: string }): string {
    const id = randomUUID()
    this.db.prepare(`INSERT INTO lt_runs(id, long_term_id, role, task_id, attempt_id, session_id, model_route, state, started_at, ended_at, last_event, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, input.longTermId, input.role, input.taskId ?? null, input.attemptId ?? null, input.sessionId, input.modelRoute,
      input.state, this.now(), input.state === 'running' ? null : this.now(), input.state, input.error ?? null,
    )
    return id
  }

  finishRun(runId: string, state: string, error?: string): void {
    this.db.prepare('UPDATE lt_runs SET state = ?, ended_at = ?, last_event = ?, error = ? WHERE id = ?').run(state, this.now(), state, error ?? null, runId)
  }

  submit(input: { taskId: string, attemptId: string, sessionId: string, body: unknown }): { submissionId: string, recovered: boolean } {
    const existing = this.db.prepare('SELECT * FROM lt_submissions WHERE attempt_id = ?').get(input.attemptId) as Row | undefined
    const task = this.provider.getTask(input.taskId)
    if (existing) {
      return { submissionId: String(existing['id']), recovered: true }
    }
    const attempt = this.attempt(input.attemptId)
    if (String(attempt['session_id']) !== input.sessionId || String(attempt['role']) !== 'executor') {
      throw new LoopError('AUTH', '只有本轮执行会话可以提交')
    }
    const meta = this.meta(input.taskId)
    const goal = this.goal(String(meta['long_term_id']))
    if (Number(goal['execution_epoch']) !== Number(meta['execution_epoch'])) throw new LoopError('EPOCH', '停止后的提交无效')
    if (String(goal['status']) === 'cancelled') throw new LoopError('STOPPED', '目标已停止')
    const submissionId = randomUUID()
    this.db.prepare(`INSERT INTO lt_submissions(id, task_id, attempt_id, contract_version, execution_epoch, body_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      submissionId, input.taskId, input.attemptId, Number(meta['contract_version']), Number(goal['execution_epoch']), JSON.stringify(input.body), this.now(),
    )
    this.db.prepare('UPDATE lt_attempts SET submission_id = ?, status = \'submitted\', ended_at = ? WHERE id = ?').run(submissionId, this.now(), input.attemptId)
    if (task.status === 'in_progress') {
      const actor = { kind: 'agent' as const, actorId: input.sessionId, sessionId: input.sessionId, agentId: input.sessionId }
      const summary = typeof input.body === 'object' && input.body && 'summary' in input.body ? String((input.body as { summary: unknown }).summary) : 'submission'
      this.provider.submitReview(task.id, task.version, 'artifacts', summary || 'submission', actor)
    }
    this.note('task.submitted', { taskId: input.taskId, submissionId, attemptId: input.attemptId })
    return { submissionId, recovered: false }
  }

  markExitWithoutSubmission(taskId: string, attemptId: string, sessionId: string): void {
    const attempt = this.attempt(attemptId)
    if (String(attempt['session_id']) !== sessionId) throw new LoopError('AUTH', '会话不匹配')
    this.db.prepare('UPDATE lt_attempts SET status = \'exit_without_submission\', ended_at = ? WHERE id = ?').run(this.now(), attemptId)
    const task = this.provider.getTask(taskId)
    if (task.status === 'in_progress') {
      const actor = { kind: 'agent' as const, actorId: sessionId, sessionId, agentId: sessionId }
      this.provider.block(task.id, task.version, '进程结束但没有正式提交', actor)
    }
    const meta = this.meta(taskId)
    this.enqueue(String(meta['long_term_id']), 'task.failed', { taskId, reason: 'exit_without_submission' }, `fail:${attemptId}`)
    this.note('task.exit_without_submission', { taskId, attemptId })
  }

  beginReview(taskId: string, submissionId: string): { attemptId: string, sessionId: string } {
    const submission = this.submission(submissionId)
    if (String(submission['task_id']) !== taskId) throw new LoopError('AUTH', '提交不属于这个任务')
    const existing = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ?`).get(taskId, submissionId) as Row | undefined
    if (existing) return { attemptId: String(existing['id']), sessionId: String(existing['session_id']) }
    const meta = this.meta(taskId)
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    const attemptId = randomUUID()
    const sessionId = `reviewer:${attemptId}`
    const n = this.attemptCount(taskId, 'reviewer') + 1
    this.db.prepare(`INSERT INTO lt_attempts(id, task_id, n, role, session_id, skills_json, model_route, status, submission_id, started_at)
      VALUES (?, ?, ?, 'reviewer', ?, ?, ?, 'running', ?, ?)`).run(
      attemptId, taskId, n, sessionId, JSON.stringify(reviewer.skills.map(name => resolveSkill(name)).filter(Boolean)), reviewer.modelRoute, submissionId, this.now(),
    )
    return { attemptId, sessionId }
  }

  review(input: { taskId: string, submissionId: string, reviewerSessionId: string, verdict: 'PASS' | 'REVISE' | 'REJECT', score?: number, defects: string[], evidence: string[] }): { status: string } {
    const submission = this.submission(input.submissionId)
    if (String(submission['task_id']) !== input.taskId) throw new LoopError('AUTH', '不能跨任务验收')
    const meta = this.meta(input.taskId)
    const goal = this.goal(String(meta['long_term_id']))
    if (String(goal['status']) === 'cancelled' || Number(goal['execution_epoch']) !== Number(submission['execution_epoch'])) {
      throw new LoopError('EPOCH', '旧提交或已停止的目标不能再验收')
    }
    const latest = this.db.prepare('SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(input.taskId) as Row
    if (String(latest['id']) !== input.submissionId) throw new LoopError('STALE', '只能验收当前提交')
    const executorAttempt = this.attempt(String(submission['attempt_id']))
    if (String(executorAttempt['session_id']) === input.reviewerSessionId) throw new LoopError('AUTH', '执行者不能给自己验收')
    const reviewerAttempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ?`).get(input.taskId, input.submissionId) as Row | undefined
    if (!reviewerAttempt || String(reviewerAttempt['session_id']) !== input.reviewerSessionId) throw new LoopError('AUTH', '验收会话与绑定的 Reviewer 不一致')
    const prior = this.db.prepare('SELECT * FROM lt_reviews WHERE submission_id = ?').get(input.submissionId) as Row | undefined
    if (prior) return { status: this.provider.getTask(input.taskId).status }
    const task = this.provider.getTask(input.taskId)
    if (task.status !== 'in_review') throw new LoopError('STATE', `当前状态 ${task.status} 不能验收`)
    this.db.prepare(`INSERT INTO lt_reviews(id, submission_id, task_id, reviewer_session_id, verdict, score, defects_json, evidence_json, execution_epoch, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      randomUUID(), input.submissionId, input.taskId, input.reviewerSessionId, input.verdict, input.score ?? null,
      JSON.stringify(input.defects), JSON.stringify(input.evidence), Number(submission['execution_epoch']), this.now(),
    )
    this.db.prepare('UPDATE lt_attempts SET status = ?, ended_at = ? WHERE id = ?').run(input.verdict, this.now(), String(reviewerAttempt['id']))
    const actor = {
      kind: 'reviewer' as const,
      actorId: input.reviewerSessionId,
      sessionId: input.reviewerSessionId,
      agentId: input.reviewerSessionId,
      submissionId: input.submissionId,
    }
    const fresh = this.provider.getTask(input.taskId)
    let status = fresh.status
    if (input.verdict === 'PASS') {
      status = this.provider.accept(fresh.id, fresh.version, actor).status
      this.enqueue(String(meta['long_term_id']), 'task.accepted', { taskId: input.taskId, submissionId: input.submissionId }, `accepted:${input.submissionId}`)
    } else if (input.verdict === 'REVISE') {
      const used = this.attemptCount(input.taskId, 'executor')
      if (used >= Number(meta['attempt_budget'])) {
        status = this.provider.cancel(fresh.id, fresh.version, this.owner(String(meta['long_term_id']))).status
        this.enqueue(String(meta['long_term_id']), 'task.failed', { taskId: input.taskId, reason: 'attempt budget exhausted after REVISE' }, `budget:${input.taskId}`)
      } else {
        status = this.provider.returnForRework(fresh.id, fresh.version, 'todo', input.defects.join('\n') || '需要修订', actor).status
      }
    } else {
      status = this.provider.cancel(fresh.id, fresh.version, actor).status
      this.enqueue(String(meta['long_term_id']), 'task.rejected', { taskId: input.taskId }, `rejected:${input.submissionId}`)
    }
    this.note('task.reviewed', { taskId: input.taskId, verdict: input.verdict, status })
    return { status }
  }

  evaluate(id: string, sessionId: string, input: { taskId: string, outcome: string, contribution: string, issues: string }): void {
    this.requireOwner(id, sessionId)
    this.db.prepare(`INSERT INTO lt_evaluations(id, task_id, outcome, contribution, issues, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET outcome = excluded.outcome, contribution = excluded.contribution, issues = excluded.issues`).run(
      randomUUID(), input.taskId, input.outcome, input.contribution, input.issues, this.now(),
    )
  }

  ensureEvaluation(taskId: string): void {
    const existing = this.db.prepare('SELECT id FROM lt_evaluations WHERE task_id = ?').get(taskId)
    if (existing) return
    this.db.prepare('INSERT INTO lt_evaluations(id, task_id, outcome, contribution, issues, created_at) VALUES (?, ?, \'unknown\', \'\', \'owner 没有给出评价\', ?)').run(
      randomUUID(), taskId, this.now(),
    )
  }

  milestone(id: string, input: { title: string, objective: string, criteria: string, body: string, taskIds: string[] }): { id: string, duplicate: boolean } {
    const prior = this.db.prepare('SELECT id FROM lt_milestones WHERE long_term_id = ? AND title = ? AND status = \'reached\'').get(id, input.title) as Row | undefined
    if (prior) return { id: String(prior['id']), duplicate: true }
    const milestoneId = this.nid('M-', 'milestone')
    this.db.prepare(`INSERT INTO lt_milestones(id, long_term_id, title, reporting_objective, criteria, status, report_json, notified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'reached', ?, 1, ?, ?)`).run(
      milestoneId, id, input.title, input.objective, input.criteria, JSON.stringify({ body: input.body, taskIds: input.taskIds }), this.now(), this.now(),
    )
    this.note('milestone.reported', { id: milestoneId, title: input.title })
    return { id: milestoneId, duplicate: false }
  }

  recover(): { orphaned: string[], commands: string[] } {
    this.db.prepare('DELETE FROM lt_leases').run()
    const orphaned: string[] = []
    const running = this.db.prepare(`SELECT * FROM lt_attempts WHERE status = 'running'`).all() as Row[]
    for (const attempt of running) {
      const task = this.provider.getTask(String(attempt['task_id']))
      const meta = this.meta(task.id)
      this.enqueue(String(meta['long_term_id']), 'task.orphaned', { taskId: task.id, attemptId: attempt['id'] }, `orphan:${String(attempt['id'])}`)
      orphaned.push(String(attempt['id']))
    }
    const commands = (this.db.prepare(`SELECT id FROM lt_commands WHERE status = 'pending'`).all() as Row[]).map(row => String(row['id']))
    return { orphaned, commands }
  }

  replayPendingDispatch(): string[] {
    const commands = this.db.prepare(`SELECT * FROM lt_commands WHERE status = 'pending' AND kind = 'dispatch'`).all() as Row[]
    const replayed: string[] = []
    for (const command of commands) {
      const payload = JSON.parse(String(command['payload_json'])) as { taskId: string }
      const task = this.provider.getTask(payload.taskId)
      const detail = this.provider.getTaskDetail(task.id, { activityLimit: 0 })
      if (detail.activeClaim || task.status === 'in_progress' || task.status === 'in_review' || task.status === 'done') {
        this.db.prepare('UPDATE lt_commands SET status = \'done\' WHERE id = ?').run(String(command['id']))
        continue
      }
      replayed.push(payload.taskId)
    }
    return replayed
  }

  view(id: string): unknown {
    const goal = this.goal(id)
    const map = this.mapOf(id)
    const tasks = this.tasks(id).map(task => this.taskView(task))
    const frontier = tasks.filter(task => task.phase === 'ready' || (task.phase === 'backlog' && task.blockers.length === 0 && !task.skillBlock))
    const runs = this.db.prepare('SELECT * FROM lt_runs WHERE long_term_id = ? ORDER BY started_at').all(id) as Row[]
    const milestones = this.db.prepare('SELECT * FROM lt_milestones WHERE long_term_id = ? ORDER BY created_at').all(id) as Row[]
    const wait = goal['wait_json'] ? JSON.parse(String(goal['wait_json'])) as { at: number, reason: string } : null
    return {
      id,
      title: goal['title'],
      goal: goal['goal'],
      status: goal['status'],
      ownerSessionId: goal['owner_session_id'],
      epoch: goal['execution_epoch'],
      mapRevision: goal['map_revision'],
      modelCalls: goal['model_calls'],
      modelRoute: this.mandate(id).modelRoute,
      budget: this.mandate(id),
      callsLeft: this.callsLeft(id),
      wait,
      finalReport: goal['final_report'],
      map,
      frontier: frontier.map(task => ({ id: task.id, identifier: task.identifier, title: task.title })),
      milestones: milestones.map(row => ({
        id: row['id'], title: row['title'], status: row['status'], criteria: row['criteria'],
        objective: row['reporting_objective'], report: row['report_json'] ? JSON.parse(String(row['report_json'])) : null,
      })),
      runs: runs.map(row => ({
        id: row['id'], role: row['role'], taskId: row['task_id'], sessionId: row['session_id'], model: row['model_route'],
        state: row['state'], startedAt: row['started_at'], endedAt: row['ended_at'], lastEvent: row['last_event'], error: row['error'],
      })),
      tasks,
      counts: {
        running: tasks.filter(task => task.phase === 'executing' || task.phase === 'revising').length,
        reviewing: tasks.filter(task => task.phase === 'reviewing').length,
        blocked: tasks.filter(task => task.phase === 'blocked').length,
      },
    }
  }

  taskView(task: TaskboardTask): Record<string, unknown> {
    const meta = this.meta(task.id)
    const blockers = this.blockers(task.id)
    const attempts = this.db.prepare('SELECT * FROM lt_attempts WHERE task_id = ? ORDER BY started_at').all(task.id) as Row[]
    const submissions = this.db.prepare('SELECT * FROM lt_submissions WHERE task_id = ? ORDER BY created_at').all(task.id) as Row[]
    const reviews = this.db.prepare('SELECT * FROM lt_reviews WHERE task_id = ? ORDER BY created_at').all(task.id) as Row[]
    const evaluation = this.db.prepare('SELECT * FROM lt_evaluations WHERE task_id = ?').get(task.id) as Row | undefined
    const detail = this.provider.getTaskDetail(task.id, { activityLimit: 30 })
    const executorAttempts = attempts.filter(item => item['role'] === 'executor')
    let phase = 'backlog'
    if (task.status === 'done') phase = 'accepted'
    else if (task.status === 'canceled') phase = 'cancelled'
    else if (task.status === 'blocked' || (blockers.length > 0 && task.status !== 'in_progress' && task.status !== 'in_review')) phase = 'blocked'
    else if (task.status === 'in_review') phase = 'reviewing'
    else if (task.status === 'in_progress') phase = executorAttempts.length > 1 ? 'revising' : 'executing'
    else if (task.status === 'todo') phase = 'ready'
    const blocking = detail.relations.filter(item => item.kind === 'blocks' && item.sourceTaskId === task.id)
    return {
      id: task.id,
      identifier: task.identifier,
      title: task.title,
      status: task.status,
      phase,
      kind: meta['kind'],
      objective: meta['objective'],
      rationale: meta['rationale'],
      priority: task.priority,
      version: task.version,
      attemptBudget: meta['attempt_budget'],
      attemptCount: executorAttempts.length,
      contractVersion: meta['contract_version'],
      skillBlock: meta['skill_block'],
      executor: JSON.parse(String(meta['executor_json'])),
      reviewer: JSON.parse(String(meta['reviewer_json'])),
      blockers,
      blocking: blocking.map(item => item.targetTaskId),
      attempts: attempts.map(row => ({
        id: row['id'], n: row['n'], role: row['role'], sessionId: row['session_id'], status: row['status'],
        modelRoute: row['model_route'], skills: JSON.parse(String(row['skills_json'])), submissionId: row['submission_id'],
      })),
      submissions: submissions.map(row => ({ id: row['id'], attemptId: row['attempt_id'], body: JSON.parse(String(row['body_json'])), epoch: row['execution_epoch'] })),
      reviews: reviews.map(row => ({
        submissionId: row['submission_id'], verdict: row['verdict'], score: row['score'],
        defects: JSON.parse(String(row['defects_json'])), evidence: JSON.parse(String(row['evidence_json'])),
        sessionId: row['reviewer_session_id'],
      })),
      evaluation: evaluation ? { outcome: evaluation['outcome'], contribution: evaluation['contribution'], issues: evaluation['issues'] } : null,
      activity: detail.activities.map(item => ({ at: item.createdAt, kind: item.kind, actor: item.actorId })),
    }
  }

  private attempt(id: string): Row {
    const row = this.db.prepare('SELECT * FROM lt_attempts WHERE id = ?').get(id) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `attempt ${id} 不存在`)
    return row
  }

  private submission(id: string): Row {
    const row = this.db.prepare('SELECT * FROM lt_submissions WHERE id = ?').get(id) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `submission ${id} 不存在`)
    return row
  }

  private attemptCount(taskId: string, role: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = ?').get(taskId, role) as Row
    return Number(row['n'])
  }

  private requireOwner(id: string, sessionId: string): void {
    if (sessionId !== String(this.goal(id)['owner_session_id'])) throw new LoopError('AUTH', '只有 Long term owner 可以改路线或创建任务')
  }

  private requireOwnerOrHuman(id: string, sessionId: string): void {
    const goal = this.goal(id)
    if (sessionId === String(goal['owner_session_id']) || sessionId === String(goal['created_by'])) return
    throw new LoopError('AUTH', '无权停止这个目标')
  }

  private requireActive(id: string): void {
    const status = String(this.goal(id)['status'])
    if (status === 'cancelled' || status === 'completed' || status === 'exhausted' || status === 'failed') {
      throw new LoopError('STOPPED', `目标状态 ${status}，不再派发`)
    }
  }

  private assertRole(spec: RoleSpec, route: string): void {
    if (!spec.role?.trim() || !spec.instruction?.trim()) throw new LoopError('CONTRACT', '角色和指令不能为空')
    if (!spec.skills?.length) throw new LoopError('CONTRACT', '必须写明要加载的 skills')
    const fields = spec.outputContract?.requiredFields ?? []
    const artifacts = spec.outputContract?.requiredArtifacts ?? []
    if (fields.length + artifacts.length === 0) throw new LoopError('CONTRACT', 'output contract 不能为空')
    if (spec.modelRoute !== route) throw new LoopError('ROUTE', `模型必须保持 ${route}，不能改成 ${spec.modelRoute}`)
  }

  private nid(prefix: string, name: string): string {
    const row = this.db.prepare(`INSERT INTO lt_idempotency(key, result_json) VALUES (?, '1')
      ON CONFLICT(key) DO UPDATE SET result_json = CAST(CAST(result_json AS INTEGER) + 1 AS TEXT) RETURNING result_json`).get(`counter:${name}`) as Row
    return `${prefix}${String(row['result_json']).padStart(4, '0')}`
  }

  private count(name: string): number {
    const row = this.db.prepare(`INSERT INTO lt_idempotency(key, result_json) VALUES (?, '1')
      ON CONFLICT(key) DO UPDATE SET result_json = CAST(CAST(result_json AS INTEGER) + 1 AS TEXT) RETURNING result_json`).get(`counter:${name}`) as Row
    return Number(row['result_json'])
  }
}
