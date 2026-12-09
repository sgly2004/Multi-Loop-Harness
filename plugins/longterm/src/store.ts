import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { SqliteTaskboardProvider } from '../../taskboard/vendor/lib/sqlite/index.js'
import type { TaskboardTask } from '../../taskboard/vendor/lib/domain/index.js'
import { LoopError } from './errors.ts'
import { listSkills, resolveSkill, type ResolvedSkill } from './skills.ts'
import { normalizeSubmissionBody, type SubmissionFacts, type SubmissionResult } from './submission.ts'
import { checkNodeSyntax, observeTextArtifact, probeMediaArtifact } from './reviewer-diagnostics.ts'

export interface RoleSpec {
  role: string
  instruction: string
  skills: string[]
  inputRefs: string[]
  outputContract: { requiredArtifacts?: string[], requiredFields?: string[] }
  acceptanceCriteria?: string[]
  modelRoute: string
}

export type RoleInput = Partial<RoleSpec>

export interface Mandate {
  scope: string
  allowedTools: string[]
  maxModelCalls: number
  concurrency: number
  deadline?: number
  modelRoute: string
}

export interface UserRequirement {
  text: string
  source: { kind: string, messageId?: string, sessionId?: string }
  attachments?: unknown[]
  effect?: 'append' | 'replace'
}

export interface GoalContract {
  version: number
  destination: string
  background: string
  constraints: string
  deliverables: string
  allowedConclusions: string
  criteria: { id: string, text: string, allowNotApplicable?: boolean }[]
}

export interface GoalMap {
  destination: string
  notes: string
  constraints: string[]
  fog: (string | { id: string, title: string, description: string, sourceNodeIds: string[], relatedNodeIds: string[], status: 'open' | 'partial' | 'resolved' | 'abandoned', resolvedByKnownIds: string[] })[]
  known?: { id: string, title: string, content: string, sourceNodeIds: string[], evidenceRefs: string[], status: 'active' | 'revised' | 'obsolete', revisionOf?: string }[]
  selectedTaskIds?: string[]
  outOfScope: string[]
  decisions: { taskId: string, title: string, answer: string }[]
  links?: { fromId: string, toId: string, reason: string, blocks: boolean }[]
}

type Row = Record<string, unknown>

/**
 * Faults that belong to the runtime (model provider, transport, session plumbing)
 * rather than to the task's own work. They are retried on the same role and must
 * never consume the semantic rework budget the task's real work depends on.
 */
export const INFRASTRUCTURE_FAILURES: ReadonlySet<string> = new Set(['api_error', 'startup_error', 'resume_error'])
/** Bounded infrastructure retries per attempt; never infinite hot retrying. */
export const INFRASTRUCTURE_RETRY_LIMIT = 3

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lt_reviewer_observations (
  id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, submission_id TEXT NOT NULL,
  artifact TEXT NOT NULL, sha256 TEXT NOT NULL, kind TEXT NOT NULL,
  detail_json TEXT
);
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
CREATE TABLE IF NOT EXISTS lt_task_cancellations (
  task_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_user_requirements (
  long_term_id TEXT NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL,
  requirement_json TEXT NOT NULL,
  authorized_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (long_term_id, task_id, version)
);
CREATE TABLE IF NOT EXISTS lt_goal_contract_versions (
  long_term_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  contract_json TEXT NOT NULL,
  authorized_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (long_term_id, version)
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
CREATE TABLE IF NOT EXISTS lt_map_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  long_term_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  patch_json TEXT NOT NULL,
  map_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_wakes (
  message_id TEXT PRIMARY KEY,
  long_term_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_rate_limits (
  scope TEXT PRIMARY KEY,
  until_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lt_decision_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  long_term_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  title TEXT NOT NULL,
  answer TEXT NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
`

function metricLine(item: unknown): string {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object') return JSON.stringify(item)
  return String(item ?? '')
}

export function normalizeMetrics(value: unknown): unknown[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (item == null) return []
    if (typeof item === 'string') return item.trim() ? [item] : []
    if (typeof item === 'number' || typeof item === 'boolean') return [String(item)]
    if (typeof item === 'object') return [item]
    return [String(item)]
  })
}

/**
 * How long an infrastructure failure waits before the same role is retried.
 *
 * The wait grows with every retry and is capped: a provider that stays down
 * must not turn the task loop into a hot loop, and the role has to come back
 * on its own once the provider answers again.
 */
export const INFRA_RETRY_BASE_MS = 2_000

/**
 * How far the actual call count may run past the effective work budget.
 *
 * A provider outage must not spend the budget the task's own work depends on,
 * but the real calls still cost money. The actual count is therefore allowed
 * to run up to twice the work budget and no further, so an outage can never
 * spend without bound.
 */
export const INFRA_CALL_ALLOWANCE_RATIO = 1
const INFRA_RETRY_MAX_MS = 60_000

export function infraRetryDelayMs(retryNumber: number): number {
  const delay = INFRA_RETRY_BASE_MS * Math.pow(2, Math.max(0, retryNumber - 1))
  return Math.min(INFRA_RETRY_MAX_MS, Math.round(delay))
}

export class LongTermStore {
  readonly provider: SqliteTaskboardProvider
  readonly db: DatabaseSync
  readonly attachmentRoot: string
  readonly now: () => number
  readonly trace: { at: number, type: string, detail: unknown }[] = []
  onEvent: ((goalId: string) => void) | undefined
  onTasksCanceled: ((chatIds: string[]) => void) | undefined
  onGoalFinished: ((goalId: string, reason: string, chatIds: string[]) => void) | undefined
  onBudgetShort: ((goalId: string, detail: { taskId: string, callsLeft: number, needed: number }) => void) | undefined
  onContractConfirm: ((goalId: string, taskId: string) => void) | undefined
  activeGoalIds: () => readonly string[] = () => []
  private readonly reserved = new Map<string, number>()
  deliverNotice: ((goalId: string, milestoneId: string, body: string) => Promise<{ ok: boolean, channel: string }>) | undefined

  constructor(path: string, now: () => number = Date.now) {
    this.now = now
    this.attachmentRoot = join(dirname(path), 'attachments')
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.provider = new SqliteTaskboardProvider(path, { root: this.attachmentRoot })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(SCHEMA)
    for (const sql of [
      'ALTER TABLE lt_runs ADD COLUMN prompt_sha TEXT',
      'ALTER TABLE lt_runs ADD COLUMN output_excerpt TEXT',
      'ALTER TABLE lt_runs ADD COLUMN tool_json TEXT',
      'ALTER TABLE lt_runs ADD COLUMN trace_json TEXT',
      'ALTER TABLE lt_attempts ADD COLUMN cursor_chat_id TEXT',
      'ALTER TABLE lt_task_meta ADD COLUMN resolution_version INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE lt_submissions ADD COLUMN contract_ok INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE lt_reviewer_observations ADD COLUMN detail_json TEXT',
      'ALTER TABLE lt_goals ADD COLUMN dsh_session_id TEXT',
      'ALTER TABLE lt_goals ADD COLUMN dsh_job_id TEXT',
      'ALTER TABLE lt_goals ADD COLUMN dsh_schedule_id TEXT',
      'ALTER TABLE lt_reviews ADD COLUMN verification_json TEXT',
      'ALTER TABLE lt_milestones ADD COLUMN delivery TEXT',
      'ALTER TABLE lt_milestones ADD COLUMN trace_json TEXT',
      'ALTER TABLE lt_task_meta ADD COLUMN accepted_resolution INTEGER',
      'ALTER TABLE lt_task_meta ADD COLUMN accepted_deps_json TEXT',
      'ALTER TABLE lt_attempts ADD COLUMN recovery_count INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_attempts ADD COLUMN infra_retry_count INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_attempts ADD COLUMN turn_succeeded INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_attempts ADD COLUMN failure_kind TEXT',
      'ALTER TABLE lt_submissions ADD COLUMN advanced INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_submissions ADD COLUMN turn_succeeded INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_reviews ADD COLUMN applied INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_reviews ADD COLUMN turn_succeeded INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_reviews ADD COLUMN reviewer_attempt_id TEXT',
      'ALTER TABLE lt_submissions ADD COLUMN evidence_json TEXT',
      'ALTER TABLE lt_task_meta ADD COLUMN metrics_json TEXT',
      'ALTER TABLE lt_task_meta ADD COLUMN verification_plan TEXT',
      'ALTER TABLE lt_task_meta ADD COLUMN metrics_conflict INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_task_meta ADD COLUMN user_paused INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_goals ADD COLUMN pause_json TEXT',
      'ALTER TABLE lt_goals ADD COLUMN pinned_at INTEGER',
      'ALTER TABLE lt_goals ADD COLUMN archived_at INTEGER',
      'ALTER TABLE lt_goals ADD COLUMN contract_json TEXT',
      'ALTER TABLE lt_goals ADD COLUMN finish_reason TEXT',
      'ALTER TABLE lt_attempts ADD COLUMN requirement_versions TEXT',
      'ALTER TABLE lt_submissions ADD COLUMN requirement_versions TEXT',
      'ALTER TABLE lt_attempts ADD COLUMN contract_version INTEGER',
      'ALTER TABLE lt_goals ADD COLUMN work_calls INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_attempts ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE lt_reviews ADD COLUMN requirement_versions TEXT',
    ]) {
      try { this.db.exec(sql) } catch { /* column already exists */ }
    }
    // Goals that already spent calls before the split keep that history as work.
    try { this.db.exec('UPDATE lt_goals SET work_calls = model_calls WHERE work_calls = 0 AND model_calls > 0') } catch { /* nothing to migrate */ }
    // An earlier development snapshot stored this as "ended normally", which also
    // claimed a host release was a normal finish. The rename keeps that
    // distinction honest, and the old column carries no meaning.
    try { this.db.exec('ALTER TABLE lt_attempts DROP COLUMN ended_normally') } catch { /* column not present */ }
  }

  close(): void {
    this.db.close()
    this.provider.close()
  }

  /**
   * The provider scope a model route belongs to.
   *
   * A rate limit belongs to the provider account, not to one task, so the
   * scope is the provider part of the route. Two tasks on the same provider
   * wait for the same window instead of each hitting the limit again.
   */
  limitScope(route: string): string {
    const trimmed = route.trim()
    if (!trimmed) return ''
    const separator = trimmed.indexOf('/')
    return separator > 0 ? trimmed.slice(0, separator) : trimmed
  }

  /** The route the newest attempt of a role ran on. */
  attemptRoute(taskId: string, role: 'executor' | 'reviewer'): string {
    const row = this.db.prepare('SELECT model_route FROM lt_attempts WHERE task_id = ? AND role = ? ORDER BY n DESC LIMIT 1').get(taskId, role) as Row | undefined
    return String(row?.['model_route'] ?? '')
  }

  /**
   * Record the provider limit for a route.
   *
   * The window belongs to the provider, so every task on that route waits
   * for it. A longer window replaces a shorter one; the window is never
   * shortened by a later report.
   */
  noteRateLimit(scope: string, untilAt: number, source: string): number {
    if (!scope || untilAt <= 0) return 0
    const row = this.db.prepare('SELECT until_at FROM lt_rate_limits WHERE scope = ?').get(scope) as Row | undefined
    const until = Math.max(Number(row?.['until_at'] ?? 0), untilAt)
    this.db.prepare(`INSERT INTO lt_rate_limits (scope, until_at, source, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET until_at = excluded.until_at, source = excluded.source, updated_at = excluded.updated_at`).run(scope, until, source, Date.now())
    this.note('infra.rate_limit', { scope, untilAt: until, source })
    return until
  }

  /** When the shared limit of a route expires, or 0 when the route is free. */
  rateLimitUntil(scope: string): number {
    if (!scope) return 0
    const row = this.db.prepare('SELECT until_at FROM lt_rate_limits WHERE scope = ?').get(scope) as Row | undefined
    return Number(row?.['until_at'] ?? 0)
  }

  note(type: string, detail: unknown): void {
    this.trace.push({ at: this.now(), type, detail })
  }

  createGoal(input: { actorId: string, title: string, goal: string, workspace: string, mandate: Mandate, contract?: GoalContract, requirement?: UserRequirement }): { id: string, projectId: string } {
    if (input.contract && (input.contract.version !== 1 || input.contract.destination !== input.goal || !Array.isArray(input.contract.criteria) || !input.contract.criteria.length || input.contract.criteria.some(c => !c || typeof c.id !== 'string' || !c.id.trim() || typeof c.text !== 'string' || !c.text.trim()) || new Set(input.contract.criteria.map(c => c.id)).size !== input.contract.criteria.length)) throw new LoopError('CONTRACT', '目标合同必须包含原始目标及唯一、非空的整体验收条款')
    const id = this.nid('LT-', 'lt')
    const key = `L${String(this.count('lt_key')).padStart(2, '0')}`.slice(0, 10)
    const project = this.provider.createProject(
      { key, name: input.title },
      { kind: 'human', actorId: input.actorId },
    )
    const map: GoalMap = { destination: input.goal, notes: '', constraints: [], fog: [], outOfScope: [], decisions: [], links: [] }
    const owner = `owner:${id}`
    this.db.prepare(`INSERT INTO lt_goals(id, project_id, project_key, title, goal, workspace, created_by, mandate_json, status, owner_session_id, execution_epoch, map_revision, map_json, model_calls, empty_streak, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 1, 1, ?, 0, 0, ?, ?)`).run(
      id, project.id, project.key, input.title, input.goal, input.workspace, input.actorId, JSON.stringify(input.mandate), owner, JSON.stringify(map), this.now(), this.now(),
    )
    if (input.contract) {
      const serialized = JSON.stringify(input.contract)
      this.db.prepare('UPDATE lt_goals SET contract_json = ? WHERE id = ?').run(serialized, id)
      this.db.prepare('INSERT INTO lt_goal_contract_versions(long_term_id, version, contract_json, authorized_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, input.contract.version, serialized, input.actorId, '创建时用户授权', this.now())
    }
    if (input.requirement) this.recordInitialRequirement(id, '', input.actorId, input.requirement)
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

  reviseGoalContract(id: string, actorId: string, expectedVersion: number, next: GoalContract, reason: string): void {
    const goal = this.goal(id)
    if (actorId !== String(goal['created_by']) || actorId === String(goal['owner_session_id']) || actorId === String(goal['dsh_session_id'])) throw new LoopError('AUTH', '只有创建目标的用户可以授权修改合同')
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status']))) throw new LoopError('STOPPED', '已结束的目标不能修改合同')
    const current = goal['contract_json'] ? JSON.parse(String(goal['contract_json'])) as GoalContract : null
    if (!current || current.version !== expectedVersion) throw new LoopError('STALE', '合同版本已变化或历史合同未结构化')
    if (!reason.trim() || next.version !== current.version + 1 || !next.destination?.trim() || !Array.isArray(next.criteria) || !next.criteria.length || next.criteria.some(item => !item || typeof item.id !== 'string' || !item.id.trim() || typeof item.text !== 'string' || !item.text.trim()) || new Set(next.criteria.map(item => item.id)).size !== next.criteria.length) throw new LoopError('CONTRACT', '新合同须有授权原因、递增版本、目标和唯一非空条款')
    const serialized = JSON.stringify(next)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('INSERT OR IGNORE INTO lt_goal_contract_versions(long_term_id, version, contract_json, authorized_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, current.version, JSON.stringify(current), String(goal['created_by']), '原合同', this.now())
      this.db.prepare('INSERT INTO lt_goal_contract_versions(long_term_id, version, contract_json, authorized_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, next.version, serialized, actorId, reason, this.now())
      this.db.prepare('UPDATE lt_goals SET contract_json = ?, updated_at = ? WHERE id = ?').run(serialized, this.now(), id)
      const map = this.mapOf(id)
      if (map.destination !== next.destination) {
        const revision = Number(goal['map_revision']) + 1
        const updated = { ...map, destination: next.destination }
        this.db.prepare('UPDATE lt_goals SET map_json = ?, map_revision = ? WHERE id = ?').run(JSON.stringify(updated), revision, id)
        this.db.prepare('INSERT INTO lt_map_revisions(long_term_id, revision, patch_json, map_json, created_at) VALUES (?, ?, ?, ?, ?)').run(id, revision, JSON.stringify({ destination: next.destination, contractVersion: next.version }), JSON.stringify(updated), this.now())
      }
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    this.enqueue(id, 'goal.contract_changed', { version: next.version, reason }, `goal-contract:${next.version}`)
  }

  private recordInitialRequirement(id: string, taskId: string, actorId: string, requirement: UserRequirement): void {
    if (!requirement.text?.trim() || !requirement.source?.kind?.trim() || (requirement.attachments !== undefined && !Array.isArray(requirement.attachments))) throw new LoopError('CONTRACT', '用户需求须包含原文和来源')
    this.db.prepare('INSERT INTO lt_user_requirements(long_term_id, task_id, version, requirement_json, authorized_by, created_at) VALUES (?, ?, 1, ?, ?, ?)').run(id, taskId, JSON.stringify(requirement), actorId, this.now())
  }

  recordTaskRequirement(id: string, taskId: string, actorId: string, requirement: UserRequirement): void {
    if (String(this.goal(id)['created_by']) !== actorId || String(this.meta(taskId)['long_term_id']) !== id) throw new LoopError('AUTH', '只有目标创建用户可以提供任务原始需求')
    this.recordInitialRequirement(id, taskId, actorId, requirement)
  }

  reviseRequirement(id: string, actorId: string, taskId: string | null, expectedVersion: number, requirement: UserRequirement): void {
    const goal = this.goal(id)
    if (actorId !== String(goal['created_by']) || actorId === String(goal['owner_session_id']) || actorId === String(goal['dsh_session_id'])) throw new LoopError('AUTH', '只有创建目标的用户可以修改需求')
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status']))) throw new LoopError('STOPPED', '已结束的目标不能修改需求')
    const scope = taskId ?? ''
    if (scope && String(this.meta(scope)['long_term_id']) !== id) throw new LoopError('AUTH', '任务不属于目标')
    if (!requirement.text?.trim() || !requirement.source?.kind?.trim() || (requirement.attachments !== undefined && !Array.isArray(requirement.attachments))) throw new LoopError('CONTRACT', '用户需求须包含原文和来源')
    const current = this.db.prepare('SELECT MAX(version) AS version FROM lt_user_requirements WHERE long_term_id = ? AND task_id = ?').get(id, scope) as Row
    if (Number(current['version'] ?? 0) !== expectedVersion) throw new LoopError('STALE', '用户需求版本已变化')
    this.db.prepare('INSERT INTO lt_user_requirements(long_term_id, task_id, version, requirement_json, authorized_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, scope, expectedVersion + 1, JSON.stringify(requirement), actorId, this.now())
    this.enqueue(id, 'requirement.changed', { taskId: taskId ?? null, version: expectedVersion + 1 }, `requirement:${scope}:${expectedVersion + 1}`)
  }

  requirementContext(id: string, taskId?: string): { status: string, versions: unknown[], effective: unknown[], stamp: string } {
    this.goal(id)
    if (taskId && String(this.meta(taskId)['long_term_id']) !== id) throw new LoopError('AUTH', '任务不属于目标')
    const rows = this.db.prepare('SELECT * FROM lt_user_requirements WHERE long_term_id = ? AND (task_id = ? OR task_id = ?) ORDER BY task_id, version').all(id, '', taskId ?? '') as Row[]
    const versions = rows.map(row => ({ taskId: row['task_id'] || null, version: Number(row['version']), requirement: JSON.parse(String(row['requirement_json'])), authorizedBy: row['authorized_by'], createdAt: row['created_at'] }))
    // Amendments add to the original unless the user explicitly replaces it.
    const effective = versions.filter((item, i) => !versions.slice(i + 1).some(next => next.taskId === item.taskId && (next.requirement as UserRequirement).effect === 'replace'))
    const stamp = JSON.stringify(effective.map(item => [item.taskId, item.version]))
    return { status: versions.some(item => item.taskId === null) ? 'available' : 'source_missing', versions, effective, stamp }
  }

  mapOf(id: string): GoalMap {
    return JSON.parse(String(this.goal(id)['map_json'])) as GoalMap
  }

  owner(id: string) {
    const goal = this.goal(id)
    const session = String(goal['owner_session_id'])
    return { kind: 'owner' as const, actorId: session, sessionId: session, agentId: session, longTermId: id }
  }

  updateMap(id: string, patch: Partial<GoalMap>, sessionId: string): boolean {
    this.requireOwner(id, sessionId)
    if (patch.decisions) {
      for (const item of patch.decisions) {
        if (!item || typeof item !== 'object' || !item.taskId || !item.title || !item.answer) {
          throw new LoopError('CONTRACT', '决定必须包含 taskId、title 和 answer')
        }
      }
    }
    const current = this.mapOf(id)
    if (patch.destination !== undefined && this.goal(id)['contract_json'] && patch.destination !== current.destination) throw new LoopError('CONTRACT', '原目标合同不可由 Owner 改写')
    const taskIds = new Set(this.tasks(id).map(task => task.id))
    if (patch.selectedTaskIds && (new Set(patch.selectedTaskIds).size !== patch.selectedTaskIds.length || patch.selectedTaskIds.some(ref => !taskIds.has(ref)))) throw new LoopError('CONTRACT', '选定路线只能引用本目标真实节点')
    if (patch.known && new Set(patch.known.map(item => item.id)).size !== patch.known.length) throw new LoopError('CONTRACT', 'Known ID 必须唯一')
    for (const item of patch.known ?? []) {
      if (!item.id?.trim() || !item.title?.trim() || !item.content?.trim() || !['active', 'revised', 'obsolete'].includes(item.status) || !Array.isArray(item.sourceNodeIds) || !item.sourceNodeIds.length || item.sourceNodeIds.some(ref => !taskIds.has(ref)) || !Array.isArray(item.evidenceRefs) || !item.evidenceRefs.length) throw new LoopError('CONTRACT', 'Known 需要稳定 ID、内容、本目标来源节点及证据引用')
      const records = item.sourceNodeIds.flatMap(taskId => this.db.prepare('SELECT id, evidence_json FROM lt_submissions WHERE task_id = ?').all(taskId) as Row[])
      const reviews = item.sourceNodeIds.flatMap(taskId => this.db.prepare('SELECT id FROM lt_reviews WHERE task_id = ?').all(taskId) as Row[])
      const refs = new Set([...records.flatMap(row => [String(row['id']), ...Object.keys(row['evidence_json'] ? JSON.parse(String(row['evidence_json'])) as Record<string, string> : {})]), ...reviews.map(row => String(row['id']))])
      if (item.evidenceRefs.some(ref => !refs.has(ref))) throw new LoopError('CONTRACT', 'Known 引用了不存在的正式提交或产物')
      if (item.status === 'active' && !item.sourceNodeIds.some(taskId => this.provider.getTask(taskId).status === 'done')) throw new LoopError('CONTRACT', '未通过验收的结果不能写成有效认知')
      if (item.revisionOf && !(patch.known ?? current.known ?? []).some(known => known.id === item.revisionOf && known.id !== item.id)) throw new LoopError('CONTRACT', '修订引用的认知不存在')
    }
    const fogIds = (patch.fog ?? []).filter(item => typeof item !== 'string').map(item => item.id)
    if (new Set(fogIds).size !== fogIds.length) throw new LoopError('CONTRACT', 'Fog ID 必须唯一')
    for (const item of patch.fog ?? []) {
      if (typeof item === 'string') {
        if (!current.fog.includes(item)) throw new LoopError('CONTRACT', '新增 Fog 必须使用结构化记录')
        continue
      }
      if (!item.id?.trim() || !item.title?.trim() || !item.description?.trim() || !['open', 'partial', 'resolved', 'abandoned'].includes(item.status) || !Array.isArray(item.sourceNodeIds) || !Array.isArray(item.relatedNodeIds) || [...item.sourceNodeIds, ...item.relatedNodeIds].some(ref => !taskIds.has(ref)) || !Array.isArray(item.resolvedByKnownIds) || item.resolvedByKnownIds.some(ref => !(patch.known ?? current.known ?? []).some(known => known.id === ref))) throw new LoopError('CONTRACT', 'Fog 字段或关联无效')
    }
    const decisionsChanged = patch.decisions !== undefined && patch.decisions.some(item => {
      const prev = current.decisions.find(decision => decision.taskId === item.taskId)
      return prev === undefined || prev.title !== item.title || prev.answer !== item.answer
    })
    const sameList = (key: 'constraints' | 'fog' | 'outOfScope' | 'known' | 'selectedTaskIds') => patch[key] === undefined || JSON.stringify(patch[key]) === JSON.stringify(current[key] ?? [])
    const linksSame = patch.links === undefined || JSON.stringify(patch.links) === JSON.stringify(current.links ?? [])
    if (!decisionsChanged
      && (patch.destination === undefined || patch.destination === current.destination)
      && (patch.notes === undefined || patch.notes === current.notes)
      && sameList('constraints') && sameList('fog') && sameList('known') && sameList('selectedTaskIds') && sameList('outOfScope') && linksSame) return false
    const decisions = decisionsChanged && patch.decisions ? this.mergeDecisions(id, current.decisions, patch.decisions) : current.decisions
    const next = { ...current, ...patch, decisions }
    const revision = Number(this.goal(id)['map_revision']) + 1
    this.db.prepare('UPDATE lt_goals SET map_json = ?, map_revision = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), revision, this.now(), id)
    this.db.prepare('INSERT INTO lt_map_revisions(long_term_id, revision, patch_json, map_json, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id, revision, JSON.stringify(patch), JSON.stringify(next), this.now(),
    )
    this.note('map.updated', { id, revision })
    return true
  }

  private mergeDecisions(id: string, current: GoalMap['decisions'], incoming: GoalMap['decisions']): GoalMap['decisions'] {
    const merged = [...current]
    const revision = Number(this.goal(id)['map_revision']) + 1
    for (const item of incoming) {
      const index = merged.findIndex(decision => decision.taskId === item.taskId)
      if (index >= 0 && merged[index].answer !== item.answer) {
        this.db.prepare('INSERT INTO lt_decision_history(long_term_id, task_id, title, answer, superseded, revision, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)').run(
          id, merged[index].taskId, merged[index].title, merged[index].answer, revision, this.now(),
        )
        this.db.prepare('UPDATE lt_task_meta SET resolution_version = resolution_version + 1 WHERE task_id = ?').run(item.taskId)
        const downstream = this.downstream(item.taskId)
        this.enqueue(id, 'decision.invalidated', { taskId: item.taskId, revision, downstream }, `invalidate:${item.taskId}:${revision}`)
        merged[index] = item
      } else if (index < 0) {
        this.db.prepare('INSERT INTO lt_decision_history(long_term_id, task_id, title, answer, superseded, revision, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(
          id, item.taskId, item.title, item.answer, revision, this.now(),
        )
        merged.push(item)
      }
    }
    return merged
  }

  enqueue(id: string, type: string, payload: unknown, dedupe?: string): boolean {
    try {
      this.db.prepare('INSERT INTO lt_events(long_term_id, type, payload_json, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id, type, JSON.stringify(payload ?? {}), dedupe ?? null, this.now(),
      )
      this.onEvent?.(id)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE')) throw error
      return false
    }
  }

  pendingEvents(id: string): Row[] {
    return this.db.prepare('SELECT * FROM lt_events WHERE long_term_id = ? AND consumed_at IS NULL ORDER BY id').all(id) as Row[]
  }

  consumeEvents(id: string, eventIds?: number[]): void {
    if (!eventIds) {
      this.db.prepare('UPDATE lt_events SET consumed_at = ? WHERE long_term_id = ? AND consumed_at IS NULL').run(this.now(), id)
      return
    }
    for (const eventId of eventIds) {
      this.db.prepare('UPDATE lt_events SET consumed_at = ? WHERE id = ? AND long_term_id = ? AND consumed_at IS NULL').run(this.now(), eventId, id)
    }
  }

  acquireLease(id: string, sessionId: string): boolean {
    const goal = this.goal(id)
    const existing = this.db.prepare('SELECT * FROM lt_leases WHERE long_term_id = ?').get(id) as Row | undefined
    if (existing) return false
    this.db.prepare('INSERT INTO lt_leases(long_term_id, session_id, epoch, acquired_at) VALUES (?, ?, ?, ?)').run(
      id, sessionId, Number(goal['execution_epoch']), this.now(),
    )
    return true
  }

  releaseLease(id: string, sessionId: string): void {
    this.db.prepare('DELETE FROM lt_leases WHERE long_term_id = ? AND session_id = ?').run(id, sessionId)
  }

  /**
   * Record one model call against the goal.
   *
   * Two budgets are kept apart. The effective work budget is what the task
   * may spend on its own work; an infrastructure recovery - a provider outage,
   * a failed startup, a session that could not be resumed - runs on the same
   * role and must not eat that budget, or a failing provider would end the
   * task. The actual call count is still recorded for every call, because the
   * money spent is real and the user's cost ceiling still applies.
   */
  charge(id: string, kind: 'work' | 'infra' = 'work'): void {
    const goal = this.goal(id)
    const mandate = this.mandate(id)
    const actual = Number(goal['model_calls'])
    const work = Number(goal['work_calls'] ?? 0)
    if (mandate.deadline !== undefined && this.now() > mandate.deadline) throw new LoopError('BUDGET', '已过授权截止时间，不会更换模型')
    const ceiling = mandate.maxModelCalls * (1 + INFRA_CALL_ALLOWANCE_RATIO)
    if (actual >= ceiling) throw new LoopError('BUDGET', '模型调用预算已用完，不会更换模型')
    if (kind === 'work' && work >= mandate.maxModelCalls) throw new LoopError('BUDGET', '有效工作预算已用完，不会更换模型')
    this.db.prepare('UPDATE lt_goals SET model_calls = model_calls + 1, work_calls = work_calls + ?, updated_at = ? WHERE id = ?').run(kind === 'work' ? 1 : 0, this.now(), id)
  }

  /**
   * Give work budget back to calls that delivered no work.
   *
   * A turn that ended in a provider fault produced nothing, so it must not
   * spend the budget the task's real work depends on. The call stays in the
   * actual count: the money was really spent.
   */
  creditWork(id: string, count: number): void {
    const work = Number(this.goal(id)['work_calls'] ?? 0)
    this.db.prepare('UPDATE lt_goals SET work_calls = ?, updated_at = ? WHERE id = ?').run(Math.max(0, work - count), this.now(), id)
  }

  reserve(id: string, count: number): boolean {
    const held = this.reserved.get(id) ?? 0
    if (this.callsLeft(id) - held < count) return false
    this.reserved.set(id, held + count)
    return true
  }

  reserveInfrastructure(id: string, count: number): boolean {
    const held = this.reserved.get(id) ?? 0
    const actual = Number(this.goal(id)['model_calls'])
    const ceiling = this.mandate(id).maxModelCalls * (1 + INFRA_CALL_ALLOWANCE_RATIO)
    if (actual + held + count > ceiling) return false
    this.reserved.set(id, held + count)
    return true
  }

  release(id: string, count: number): void {
    if (count <= 0) return
    const held = this.reserved.get(id) ?? 0
    this.reserved.set(id, Math.max(0, held - count))
  }

  held(id: string): number {
    return this.reserved.get(id) ?? 0
  }

  /** The effective work budget that is left. Infrastructure recoveries do not use it. */
  callsLeft(id: string): number {
    return this.mandate(id).maxModelCalls - Number(this.goal(id)['work_calls'] ?? 0)
  }

  /** Every model call the goal actually made, including infrastructure recoveries. */
  actualCalls(id: string): number {
    return Number(this.goal(id)['model_calls'])
  }

  claimWake(id: string, messageId: string): boolean {
    const result = this.db.prepare('INSERT OR IGNORE INTO lt_wakes(message_id, long_term_id, created_at) VALUES (?, ?, ?)').run(messageId, id, this.now())
    return Number(result.changes) === 1
  }

  wakeCount(id: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM lt_wakes WHERE long_term_id = ?').get(id) as { n?: number }
    return Number(row?.n ?? 0)
  }

  setStatus(id: string, status: string, report?: string, finishReason?: string): void {
    const current = String(this.goal(id)['status'])
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(current)) return
    this.db.prepare('UPDATE lt_goals SET status = ?, final_report = COALESCE(?, final_report), finish_reason = COALESCE(?, finish_reason), wait_json = CASE WHEN ? IN (\'completed\',\'exhausted\',\'failed\',\'cancelled\') THEN NULL ELSE wait_json END, updated_at = ? WHERE id = ?').run(
      status, report ?? null, finishReason ?? null, status, this.now(), id,
    )
  }

  setWait(id: string, wait: { at: number, reason: string, fired: boolean } | null): { unchanged: boolean } {
    const current = String(this.goal(id)['status'])
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(current)) throw new LoopError('STOPPED', `目标状态 ${current}，不能再等待`)
    if (wait && !wait.fired) {
      const raw = this.goal(id)['wait_json']
      if (raw) {
        const prev = JSON.parse(String(raw)) as { at?: number, reason?: string, fired?: boolean }
        if (prev.fired !== true && typeof prev.at === 'number' && prev.at > this.now()) {
          if (prev.reason !== wait.reason) {
            this.db.prepare('UPDATE lt_goals SET wait_json = ?, status = ?, updated_at = ? WHERE id = ?').run(
              JSON.stringify({ at: prev.at, reason: wait.reason, fired: false }), 'waiting', this.now(), id,
            )
          }
          return { unchanged: true }
        }
      }
    }
    this.db.prepare('UPDATE lt_goals SET wait_json = ?, status = ?, updated_at = ? WHERE id = ?').run(
      wait ? JSON.stringify(wait) : null, wait ? 'waiting' : 'active', this.now(), id,
    )
    return { unchanged: false }
  }

  bumpEmpty(id: string): number {
    this.db.prepare('UPDATE lt_goals SET empty_streak = empty_streak + 1, updated_at = ? WHERE id = ?').run(this.now(), id)
    return Number(this.goal(id)['empty_streak'])
  }

  clearEmpty(id: string): void {
    this.db.prepare('UPDATE lt_goals SET empty_streak = 0 WHERE id = ?').run(id)
  }

  pauseGoal(id: string, actor: string): { tasks: string[], held: string[] } {
    this.requireOwnerOrHuman(id, actor)
    const status = String(this.goal(id)['status'])
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(status)) throw new LoopError('STOPPED', `目标状态 ${status}，不能暂停`)
    if (status === 'paused') {
      const saved = this.pauseRecord(id)
      return { tasks: saved.tasks, held: saved.held }
    }
    const tasks: string[] = []
    const held: string[] = []
    for (const task of this.tasks(id)) {
      const meta = this.meta(task.id)
      if (Number(meta['user_paused']) === 1) {
        held.push(task.id)
        continue
      }
      if (['done', 'canceled'].includes(task.status)) continue
      const open = this.db.prepare(`SELECT id FROM lt_attempts WHERE task_id = ? AND status IN ('running', 'needs_recovery', 'pause_resume')`).all(task.id) as Row[]
      if (open.length === 0 && task.status !== 'in_progress' && task.status !== 'in_review') continue
      this.db.prepare(`UPDATE lt_attempts SET status = 'paused', ended_at = NULL WHERE task_id = ? AND status IN ('running', 'needs_recovery', 'pause_resume')`).run(task.id)
      tasks.push(task.id)
    }
    const record = { at: this.now(), actor, tasks, held }
    this.db.prepare(`UPDATE lt_goals SET status = 'paused', pause_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(record), this.now(), id)
    this.note('goal.paused', record)
    return { tasks, held }
  }

  resumeGoal(id: string, actor: string): { tasks: string[], held: string[] } {
    this.requireOwnerOrHuman(id, actor)
    if (String(this.goal(id)['status']) !== 'paused') throw new LoopError('STATE', '目标不在暂停中')
    const saved = this.pauseRecord(id)
    for (const taskId of saved.tasks) {
      if (Number(this.meta(taskId)['user_paused']) === 1) continue
      this.db.prepare(`UPDATE lt_attempts SET status = 'pause_resume' WHERE task_id = ? AND status = 'paused'`).run(taskId)
    }
    this.db.prepare(`UPDATE lt_goals SET status = 'active', pause_json = NULL, updated_at = ? WHERE id = ?`).run(this.now(), id)
    this.note('goal.resumed', { id, tasks: saved.tasks, held: saved.held })
    return { tasks: saved.tasks, held: saved.held }
  }

  pauseTask(goalId: string, taskId: string, actor: string): string[] {
    this.requireOwnerOrHuman(goalId, actor)
    const status = String(this.goal(goalId)['status'])
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(status)) throw new LoopError('STOPPED', `目标状态 ${status}，不能暂停任务`)
    const task = this.provider.getTask(taskId)
    if (String(this.meta(taskId)['long_term_id']) !== goalId) throw new LoopError('NOT_FOUND', '任务不属于这个目标')
    if (['done', 'canceled'].includes(task.status)) throw new LoopError('STATE', '已结束的任务不能暂停')
    this.db.prepare('UPDATE lt_task_meta SET user_paused = 1 WHERE task_id = ?').run(taskId)
    this.db.prepare(`UPDATE lt_attempts SET status = 'paused', ended_at = NULL WHERE task_id = ? AND status IN ('running', 'needs_recovery', 'pause_resume')`).run(taskId)
    this.note('task.paused', { goalId, taskId, actor })
    return this.taskChats(taskId)
  }

  resumeTask(goalId: string, taskId: string, actor: string): void {
    this.requireOwnerOrHuman(goalId, actor)
    if (String(this.goal(goalId)['status']) === 'paused') throw new LoopError('PAUSED', '目标仍暂停，先恢复目标')
    if (String(this.meta(taskId)['long_term_id']) !== goalId) throw new LoopError('NOT_FOUND', '任务不属于这个目标')
    this.db.prepare('UPDATE lt_task_meta SET user_paused = 0 WHERE task_id = ?').run(taskId)
    this.db.prepare(`UPDATE lt_attempts SET status = 'pause_resume' WHERE task_id = ? AND status = 'paused'`).run(taskId)
    this.note('task.resumed', { goalId, taskId, actor })
  }

  userPaused(taskId: string): boolean {
    return Number(this.meta(taskId)['user_paused'] ?? 0) === 1
  }

  needsPauseResume(taskId: string): boolean {
    if (this.userPaused(taskId)) return false
    const row = this.db.prepare(`SELECT status FROM lt_attempts WHERE task_id = ? AND role = 'executor' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    return row?.['status'] === 'pause_resume'
  }

  reopenPaused(taskId: string): { attemptId: string, sessionId: string, dir: string, chatId?: string } {
    const row = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'executor' AND status = 'pause_resume' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    if (!row) throw new LoopError('STATE', '没有暂停后可继续的执行')
    this.db.prepare(`UPDATE lt_attempts SET status = 'running' WHERE id = ?`).run(String(row['id']))
    const chat = row['cursor_chat_id'] ? String(row['cursor_chat_id']) : undefined
    return { attemptId: String(row['id']), sessionId: String(row['session_id']), dir: this.attemptDir(String(this.goal(String(this.meta(taskId)['long_term_id']))['workspace']), String(row['id'])), chatId: chat }
  }

  organize(id: string, patch: { pinned?: boolean, archived?: boolean }): { pinnedAt: number | null, archivedAt: number | null } {
    this.goal(id)
    if (typeof patch.pinned === 'boolean') {
      this.db.prepare('UPDATE lt_goals SET pinned_at = ?, updated_at = ? WHERE id = ?').run(patch.pinned ? this.now() : null, this.now(), id)
    }
    if (typeof patch.archived === 'boolean') {
      this.db.prepare('UPDATE lt_goals SET archived_at = ?, updated_at = ? WHERE id = ?').run(patch.archived ? this.now() : null, this.now(), id)
    }
    const row = this.goal(id)
    this.note('goal.organized', { id, pinned: patch.pinned, archived: patch.archived })
    return { pinnedAt: row['pinned_at'] == null ? null : Number(row['pinned_at']), archivedAt: row['archived_at'] == null ? null : Number(row['archived_at']) }
  }

  clearSchedule(id: string): void {
    this.db.prepare('UPDATE lt_goals SET dsh_schedule_id = NULL, updated_at = ? WHERE id = ?').run(this.now(), id)
  }

  private pauseRecord(id: string): { tasks: string[], held: string[] } {
    const raw = this.goal(id)['pause_json']
    if (!raw) return { tasks: [], held: [] }
    const parsed = JSON.parse(String(raw)) as { tasks?: string[], held?: string[] }
    return { tasks: parsed.tasks ?? [], held: parsed.held ?? [] }
  }

  stop(id: string, sessionId: string): void {
    this.requireOwnerOrHuman(id, sessionId)
    this.finishGoal(id, this.owner(id).sessionId, 'cancelled', '', '用户主动停止', true)
    this.note('goal.stopped', { id, epoch: this.goal(id)['execution_epoch'] })
  }

  finishGoal(id: string, sessionId: string, status: string, report: string, reason?: string, forceStop = false): void {
    this.requireOwner(id, sessionId)
    const allowed = status === 'completed' || status === 'failed' || status === 'exhausted' || (forceStop && status === 'cancelled') ? status : 'exhausted'
    const current = String(this.goal(id)['status'])
    const alreadyFinished = ['completed', 'exhausted', 'failed', 'cancelled'].includes(current)
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(current)) {
      if (current !== allowed) throw new LoopError('STOPPED', `目标已结束：${current}`)
      if (!this.goal(id)['finish_reason']) return
    }
    if (!forceStop && current === 'paused') throw new LoopError('PAUSED', '目标已暂停，不能收束')
    if (!alreadyFinished && allowed === 'completed') {
      const missing = this.completionProblems(id, report)
      if (missing.length) throw new LoopError('CONTRACT', `不能成功结束：${missing.join('；')}`)
    }
    if (!alreadyFinished && allowed !== 'completed') {
      const budgetExhausted = this.callsLeft(id) <= 0
      if (!forceStop && !budgetExhausted && this.runningCount(id) > 0) throw new LoopError('STATE', '仍有执行或验收中的任务，不能提前收束')
      const tasks = this.tasks(id)
      const fullyBlocked = tasks.length > 0 && this.ready(id).length === 0 && this.runningCount(id) === 0 && tasks.some(task => task.status === 'blocked' || Boolean(this.meta(task.id)['skill_block']))
      if (!forceStop && !report.trim() && !budgetExhausted && !fullyBlocked) throw new LoopError('CONTRACT', '正常收束需要最终结果或有依据的报告')
      const submitted = this.db.prepare('SELECT 1 FROM lt_submissions s JOIN lt_task_meta m ON m.task_id = s.task_id WHERE m.long_term_id = ? LIMIT 1').get(id)
      if (!forceStop && !budgetExhausted && !fullyBlocked && !submitted) throw new LoopError('CONTRACT', '正常收束需要真实任务提交作为报告依据')
    }
    const finishReason = alreadyFinished ? String(this.goal(id)['finish_reason'] ?? '结束本轮运行') : reason?.trim() || (allowed === 'completed' ? '整体合同验收通过' : allowed === 'failed' ? '运行失败' : '结束本轮运行')
    if (!alreadyFinished) this.setStatus(id, allowed, report.trim() ? report : undefined, finishReason)
    const chats: string[] = []
    if (allowed !== 'completed') {
      if (!alreadyFinished) this.db.prepare('UPDATE lt_goals SET execution_epoch = execution_epoch + 1 WHERE id = ?').run(id)
      const tasks = this.tasks(id)
      for (const task of tasks) {
        const claim = this.provider.getTaskDetail(task.id, { activityLimit: 0 }).activeClaim
        if (claim && (task.status === 'in_progress' || task.status === 'blocked')) {
          const actor = { kind: 'agent' as const, actorId: claim.agentId, sessionId: claim.sessionId, agentId: claim.agentId }
          try { this.provider.releaseClaim(task.id, this.provider.getTask(task.id).version, `目标收束：${finishReason}`, actor) }
          catch (error) { this.note('claim.release_failed', { taskId: task.id, error: String(error) }) }
        }
        const attempts = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND status IN ('running','needs_recovery','pause_resume','paused')`).all(task.id) as Row[]
        for (const attempt of attempts) {
          if (attempt['cursor_chat_id']) chats.push(String(attempt['cursor_chat_id']))
          this.db.prepare(`UPDATE lt_attempts SET status = 'interrupted', ended_at = ? WHERE id = ? AND ended_at IS NULL`).run(this.now(), String(attempt['id']))
        }
      }
      this.db.prepare(`UPDATE lt_runs SET state = 'interrupted', ended_at = ?, last_event = 'interrupted', error = ? WHERE long_term_id = ? AND role != 'owner' AND state = 'running'`).run(this.now(), finishReason, id)
      this.db.prepare(`UPDATE lt_commands SET status = 'failed' WHERE long_term_id = ? AND status = 'pending'`).run(id)
      this.reserved.delete(id)
    }
    this.onGoalFinished?.(id, finishReason, chats)
    this.releaseLease(id, sessionId)
    this.note('goal.finished', { id, status: allowed, report, reason: finishReason })
  }

  completionProblems(id: string, report: string): string[] {
    const problems: string[] = []
    if (!report.trim()) problems.push('最终结果为空')
    const goal = this.goal(id)
    const contract = goal['contract_json'] ? JSON.parse(String(goal['contract_json'])) as GoalContract : null
    if (!contract?.criteria?.length) problems.push('未记录原始整体验收标准')
    const tasks = this.tasks(id)
    const pending = tasks.filter(task => !['done', 'canceled'].includes(task.status))
    if (pending.length) problems.push(`仍有未完成工作：${pending.map(task => task.identifier).join(', ')}`)
    const unexplained = tasks.filter(task => task.status === 'canceled' && !this.db.prepare('SELECT 1 FROM lt_task_cancellations WHERE task_id = ? AND length(trim(reason)) > 0').get(task.id))
    if (unexplained.length) problems.push(`取消任务缺少明确原因：${unexplained.map(task => task.identifier).join(', ')}`)
    if (!tasks.some(task => task.status === 'done')) problems.push('没有经独立验收的正式任务交付')
    for (const criterion of contract?.criteria ?? []) {
      if (!this.criterionEvidence(id, criterion.id)) problems.push(`条款 ${criterion.id} 缺少有效独立验收及证据`)
    }
    return problems
  }

  criterionEvidence(id: string, criterionId: string): { taskId: string, submissionId: string, reviewId: string, verdict: string, evidenceRefs: unknown[], location: string } | null {
    const goal = this.goal(id)
    const contract = goal['contract_json'] ? JSON.parse(String(goal['contract_json'])) as GoalContract : null
    const criterion = contract?.criteria.find(item => item.id === criterionId)
    if (!contract || !criterion) return null
    for (const task of this.tasks(id)) {
        if (task.status !== 'done' || this.basisStale(task.id)) continue
        const row = this.db.prepare(`SELECT s.*, r.id AS review_id, r.verification_json FROM lt_submissions s JOIN lt_reviews r ON r.submission_id = s.id WHERE s.task_id = ? AND r.verdict = 'PASS' AND r.applied = 1 AND s.id = (SELECT id FROM lt_submissions WHERE task_id = s.task_id ORDER BY rowid DESC LIMIT 1)`).get(task.id) as Row | undefined
        if (!row || Number(row['contract_version']) !== Number(this.meta(task.id)['contract_version']) || this.evidenceDrift(row, String(goal['workspace'])).length) continue
        const checks = row['verification_json'] ? JSON.parse(String(row['verification_json'])) as Record<string, unknown>[] : []
        const artifacts = row['evidence_json'] ? JSON.parse(String(row['evidence_json'])) as Record<string, string> : {}
        const check = checks.find(check => check.criterionId === criterionId && check.contractVersion === contract.version && (check.verdict === 'satisfied' || (check.verdict === 'not_applicable' && criterion.allowNotApplicable === true)) && Array.isArray(check.evidenceRefs) && check.evidenceRefs.length > 0 && check.evidenceRefs.every(ref => typeof ref === 'string' && (ref === String(row['id']) || Object.hasOwn(artifacts, ref))) && typeof check.location === 'string' && check.location.trim())
        if (check) return { taskId: task.id, submissionId: String(row['id']), reviewId: String(row['review_id']), verdict: String(check.verdict), evidenceRefs: check.evidenceRefs as unknown[], location: String(check.location) }
    }
    return null
  }

  goalOutcome(id: string): 'not_formed' | 'achieved' | 'partial' | 'not_achieved' | 'historical_unknown' {
    const goal = this.goal(id)
    const terminal = ['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status']))
    const contract = goal['contract_json'] ? JSON.parse(String(goal['contract_json'])) as GoalContract : null
    if (!contract?.criteria?.length) return terminal ? 'historical_unknown' : 'not_formed'
    if (!terminal) return 'not_formed'
    const report = String(goal['final_report'] ?? '')
    if (String(goal['status']) === 'completed' && this.completionProblems(id, report).length === 0) return 'achieved'
    const satisfied = contract.criteria.filter(item => this.criterionEvidence(id, item.id)).length
    if (satisfied > 0) return 'partial'
    return 'not_achieved'
  }

  submitFromCaller(chatId: string, body: unknown): SubmissionResult {
    const ids = [chatId, chatId.replace(/^session-/, ''), chatId.startsWith('session-') ? chatId : `session-${chatId}`]
    const attempt = this.db.prepare(`SELECT a.* FROM lt_attempts a
      WHERE a.cursor_chat_id IN (${ids.map(() => '?').join(',')}) AND a.role = 'executor'
        AND a.id = (SELECT latest.id FROM lt_attempts latest WHERE latest.task_id = a.task_id AND latest.role = a.role ORDER BY latest.rowid DESC LIMIT 1)
      ORDER BY a.rowid DESC LIMIT 1`).get(...ids) as Row | undefined
    if (!attempt || !['running', 'submitted'].includes(String(attempt['status']))) throw new LoopError('AUTH', '当前会话不是正在执行或刚提交的任务')
    const taskId = String(attempt['task_id'])
    // The tool call happens inside a running turn, so the submission is not
    // reviewable until that turn reaches a successful end. Nothing is written
    // here: the artifact is produced by the file tools and referenced by path.
    return this.submitDuringTurn({ taskId, attemptId: String(attempt['id']), sessionId: String(attempt['session_id']), body })
  }

  reviewFromCaller(chatId: string, input: { verdict: 'PASS' | 'REVISE' | 'REJECT' | 'BLOCKED', score?: number, defects: string[], evidence: string[], verification?: unknown[] }): { status: string } {
    const ids = [chatId, chatId.replace(/^session-/, ''), chatId.startsWith('session-') ? chatId : `session-${chatId}`]
    const attempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE cursor_chat_id IN (${ids.map(() => '?').join(',')}) AND role = 'reviewer' AND status = 'running'`).get(...ids) as Row | undefined
    if (!attempt) throw new LoopError('AUTH', '当前会话不是正在验收的任务')
    // The tool call happens inside a running turn, so the verdict takes
    // effect only after that turn reaches a successful end.
    return this.reviewDuringTurn({
      taskId: String(attempt['task_id']),
      submissionId: String(attempt['submission_id']),
      reviewerSessionId: String(attempt['session_id']),
      verdict: input.verdict,
      score: input.score,
      defects: input.defects,
      evidence: input.evidence,
      verification: input.verification,
    })
  }

  observeFromCaller(chatId: string, artifact: string, kind: 'text' | 'media' | 'field' | 'syntax', startLine = 1, lineCount = 100): unknown {
    const ids = [chatId, chatId.replace(/^session-/, ''), chatId.startsWith('session-') ? chatId : `session-${chatId}`]
    const attempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE cursor_chat_id IN (${ids.map(() => '?').join(',')}) AND role = 'reviewer' AND status = 'running'`).get(...ids) as Row | undefined
    if (!attempt) throw new LoopError('AUTH', '当前会话不是正在验收的任务')
    const submission = this.submission(String(attempt['submission_id']))
    const taskId = String(attempt['task_id'])
    const meta = this.meta(taskId)
    const goal = this.goal(String(meta['long_term_id']))
    if (this.provider.getTask(taskId).status !== 'in_review' || Number(goal['execution_epoch']) !== Number(submission['execution_epoch'])) throw new LoopError('STATE', '当前提交不可验收')
    if (kind === 'field') {
      const body = JSON.parse(String(submission['body_json'])) as { fields?: Record<string, unknown> }
      if (!body.fields || !Object.hasOwn(body.fields, artifact)) throw new LoopError('CONTRACT', '提交中没有该字段')
      const sha256 = createHash('sha256').update(String(submission['body_json'])).digest('hex')
      const id = randomUUID()
      this.db.prepare('INSERT INTO lt_reviewer_observations(id, attempt_id, submission_id, artifact, sha256, kind) VALUES (?, ?, ?, ?, ?, ?)').run(id, String(attempt['id']), String(submission['id']), artifact, sha256, kind)
      return { id, artifact, kind, sha256, value: body.fields[artifact], warning: '提交字段是执行者陈述，不等于独立事实验证' }
    }
    const stamps = submission['evidence_json'] ? JSON.parse(String(submission['evidence_json'])) as Record<string, string> : {}
    if (!Object.hasOwn(stamps, artifact)) throw new LoopError('CONTRACT', '只能观察提交时绑定的合同产物')
    const workspace = String(goal['workspace'])
    const attemptDir = this.attemptDir(workspace, String(submission['attempt_id']))
    const located = this.locateArtifact(workspace, attemptDir, artifact, JSON.parse(String(submission['body_json'])))
    if (!located.ok || !located.path) throw new LoopError('CONTRACT', '产物不存在')
    const root = realpathSync(workspace)
    const path = relative(root, located.path)
    const result = kind === 'text' ? observeTextArtifact(root, path, startLine, lineCount) : kind === 'syntax' ? checkNodeSyntax(root, path) : probeMediaArtifact(root, path)
    if (!stamps[artifact]?.startsWith(`file:${result.sha256}:`)) throw new LoopError('STALE', '产物与提交版本不一致')
    const id = randomUUID()
    this.db.prepare('INSERT INTO lt_reviewer_observations(id, attempt_id, submission_id, artifact, sha256, kind) VALUES (?, ?, ?, ?, ?, ?)').run(id, String(attempt['id']), String(submission['id']), artifact, result.sha256, kind)
    return { ...result, id, artifact, kind }
  }

  /**
   * Run a verification command on a copy of the workspace.
   *
   * The reviewer must not be able to change the artifact it reviews, so the
   * command runs on a copy: the copy carries the submitted bytes and the real
   * workspace is left alone. The command is an argument list and is not run
   * through a shell, so it cannot smuggle in a second command. The outcome is
   * recorded as an observation bound to the submitted artifact, so it cannot
   * be used to judge a later submission.
   */
  async verifyFromCaller(sessionId: string, command: string[], timeoutMs = 60_000): Promise<unknown> {
    const attempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE cursor_chat_id = ? AND role = 'reviewer' AND status = 'running'`).get(sessionId) as Row | undefined
    if (!attempt) throw new LoopError('AUTH', '只有验收回合可以运行验证命令')
    const submission = this.submission(String(attempt['submission_id']))
    if (!submission) throw new LoopError('CONTRACT', '没有可以验证的提交')
    const meta = this.meta(String(attempt['task_id']))
    const goal = this.goal(String(meta['long_term_id']))
    const workspace = String(goal['workspace'])
    const stamps = submission['evidence_json'] ? JSON.parse(String(submission['evidence_json'])) as Record<string, string> : {}
    const bound = Object.entries(stamps).find(([, stamp]) => /^file:([a-f0-9]{64}):/.test(stamp))
    if (!bound) throw new LoopError('CONTRACT', '这次提交没有绑定文件产物，验证结果无法与提交绑定')
    const [artifact, stamp] = bound
    const digest = /^file:([a-f0-9]{64}):/.exec(stamp)?.[1] ?? ''
    const scratch = join(this.attemptDir(workspace, String(attempt['id'])), 'verify')
    rmSync(scratch, { recursive: true, force: true })
    mkdirSync(scratch, { recursive: true })
    copyWorkspace(workspace, scratch)
    const run = await runVerification(command, scratch, timeoutMs)
    const id = randomUUID()
    this.db.prepare('INSERT INTO lt_reviewer_observations(id, attempt_id, submission_id, artifact, sha256, kind, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id, String(attempt['id']), String(submission['id']), artifact, digest, 'command',
      JSON.stringify({ command, exitCode: run.exitCode, stdout: run.stdout, stderr: run.stderr, timedOut: run.timedOut }),
    )
    return { observationId: id, artifact, sha256: digest, kind: 'command', command, exitCode: run.exitCode, stdout: run.stdout, stderr: run.stderr, timedOut: run.timedOut }
  }

  /** Bind a successful native read result to the submitted bytes, without trusting the caller's description. */
  recordNativeObservation(chatId: string, callId: string, tool: 'read' | 'read_image', value: unknown, content: unknown[]): void {
    const attempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE cursor_chat_id = ? AND role = 'reviewer' AND status = 'running'`).get(chatId) as Row | undefined
    if (!attempt || !value || typeof value !== 'object' || Array.isArray(value)) return
    const result = value as Record<string, unknown>
    if (typeof result['path'] !== 'string') return
    const submission = this.submission(String(attempt['submission_id']))
    const meta = this.meta(String(attempt['task_id']))
    const goal = this.goal(String(meta['long_term_id']))
    const workspace = String(goal['workspace'])
    const dir = this.attemptDir(workspace, String(submission['attempt_id']))
    const body = JSON.parse(String(submission['body_json'])) as Record<string, unknown>
    const stamps = submission['evidence_json'] ? JSON.parse(String(submission['evidence_json'])) as Record<string, string> : {}
    let path: string
    try { path = realpathSync(result['path']) } catch { return }
    const entry = Object.entries(stamps).find(([name]) => {
      const located = this.locateArtifact(workspace, dir, name, body)
      return located.ok && located.path === path
    })
    if (!entry) return
    const [artifact, stamp] = entry
    const digest = /^file:([a-f0-9]{64}):/.exec(stamp)?.[1]
    if (!digest) return
    let kind: string
    if (tool === 'read') {
      const lines = result['lines']
      const offset = result['offset']
      if (!Array.isArray(lines) || !lines.length || lines.length > 200 || !Number.isSafeInteger(offset) || Number(offset) < 1) return
      let observed: ReturnType<typeof observeTextArtifact>
      try { observed = observeTextArtifact(realpathSync(workspace), relative(realpathSync(workspace), path), Number(offset), lines.length) } catch { return }
      if (observed.sha256 !== digest) return
      const actual = observed.text.split('\n')
      const delivered = content.some(block => {
        if (!block || typeof block !== 'object') return false
        const textBlock = block as Record<string, unknown>
        const expected = actual.map((line, index) => `${Number(offset) + index}: ${line}`).join('\n')
        return textBlock['type'] === 'text' && typeof textBlock['text'] === 'string' && textBlock['text'].includes(`<content>\n${expected}\n\n`)
      })
      if (!delivered || actual.length !== lines.length || lines.some((line, index) => {
        if (!line || typeof line !== 'object') return true
        const item = line as Record<string, unknown>
        return item['number'] !== Number(offset) + index || item['text'] !== actual[index]
      })) return
      kind = 'native_text'
    } else {
      const image = result['image']
      if (!image || typeof image !== 'object') return
      const attachment = (image as Record<string, unknown>)['attachmentId']
      const delivered = content.some(block => {
        if (!block || typeof block !== 'object') return false
        const imageBlock = block as Record<string, unknown>
        const ref = imageBlock['attachment']
        return imageBlock['type'] === 'image' && ref && typeof ref === 'object' && (ref as Record<string, unknown>)['attachmentId'] === attachment
      })
      if (attachment !== `sha256:${digest}` || !delivered || evidenceStamp(path) !== stamp) return
      kind = 'native_image'
    }
    this.db.prepare('INSERT OR IGNORE INTO lt_reviewer_observations(id, attempt_id, submission_id, artifact, sha256, kind) VALUES (?, ?, ?, ?, ?, ?)').run(
      `native:${String(attempt['id'])}:${callId}`, String(attempt['id']), String(submission['id']), artifact, digest, kind,
    )
  }

  retryBlockedReview(goalId: string, taskId: string, sessionId: string): void {
    this.requireOwner(goalId, sessionId)
    this.requireActive(goalId)
    if (String(this.meta(taskId)['long_term_id']) !== goalId || this.provider.getTask(taskId).status !== 'in_review') throw new LoopError('STATE', '没有可恢复的验收')
    const latest = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer'
      AND submission_id = (SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1)
      ORDER BY n DESC LIMIT 1`).get(taskId, taskId) as Row | undefined
    if (latest?.['status'] === 'infra_blocked') {
      this.db.prepare(`UPDATE lt_attempts SET status = 'needs_recovery', infra_retry_count = 0, retry_at = 0, ended_at = NULL WHERE id = ?`).run(String(latest['id']))
      this.note('reviewer.retry', { taskId, attemptId: latest['id'], recovery: 'same_session' })
      return
    }
    if (latest?.['status'] === 'session_lost') {
      this.db.prepare(`UPDATE lt_attempts SET status = 'authorized_retry' WHERE id = ?`).run(String(latest['id']))
      this.note('reviewer.retry', { taskId, attemptId: latest['id'], recovery: 'new_session_authorized' })
      return
    }
    const review = this.db.prepare(`SELECT r.id FROM lt_reviews r JOIN lt_submissions s ON s.id = r.submission_id WHERE r.task_id = ? AND r.verdict = 'BLOCKED' AND r.applied = 1 AND s.id = (SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1)`).get(taskId, taskId) as Row | undefined
    if (!review) throw new LoopError('STATE', '当前提交没有能力阻塞')
    this.db.prepare('UPDATE lt_reviews SET applied = 0, turn_succeeded = 0 WHERE id = ?').run(String(review['id']))
    this.note('reviewer.retry', { taskId })
  }

  createTask(id: string, sessionId: string, input: {
    title: string
    kind: 'decision' | 'execution'
    method?: string
    objective: string
    rationale: string
    dependsOn?: string[]
    attemptBudget?: number
    metrics?: unknown[]
    verificationPlan?: string
    executor?: RoleInput
    reviewer?: RoleInput
    idempotencyKey?: string
  }): { taskId: string, identifier: string, skillBlock: string | null, reused?: boolean } {
    this.requireOwner(id, sessionId)
    this.requireActive(id)
    if (input.idempotencyKey) {
      const prior = this.db.prepare('SELECT result_json FROM lt_idempotency WHERE key = ?').get(`${id}:${input.idempotencyKey}`) as Row | undefined
      // A retry is not a new task. Saying so keeps a caller from treating an old
      // row as a fresh creation.
      if (prior) return { ...(JSON.parse(String(prior['result_json'])) as { taskId: string, identifier: string, skillBlock: string | null }), reused: true }
    }
    const mandate = this.mandate(id)
    const executor = this.roleSpec('executor', input.executor, mandate.modelRoute)
    const reviewer = this.roleSpec('reviewer', input.reviewer, mandate.modelRoute)
    const names = [...executor.skills, ...reviewer.skills]
    const resolved = executor.skills.map(name => ({ name, skill: resolveSkill(name) }))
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
    const executorJson = { ...executor, resolvedSkills: resolved.filter(item => item.skill).map(item => item.skill as ResolvedSkill) }
    const executorMetrics = executor.acceptanceCriteria ?? []
    const reviewerMetrics = reviewer.acceptanceCriteria ?? []
    const sharedMetrics = normalizeMetrics(input.metrics ?? [])
    const conflict = !sharedMetrics.length && !isDeepStrictEqual(executorMetrics, reviewerMetrics)
    const metrics = sharedMetrics.length ? sharedMetrics : conflict ? null : executorMetrics.length ? executorMetrics : [input.objective]
    this.db.prepare(`INSERT INTO lt_task_meta(task_id, long_term_id, kind, method, objective, rationale, executor_json, reviewer_json, attempt_budget, contract_version, execution_epoch, skill_block, created_at, metrics_json, verification_plan, metrics_conflict)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`).run(
      task.id, id, input.kind, input.method ?? null, input.objective, input.rationale,
      JSON.stringify(executorJson), JSON.stringify(reviewer),
      input.attemptBudget ?? 3, Number(goal['execution_epoch']), missing.length ? missing.join(',') : null, this.now(),
      metrics ? JSON.stringify(metrics) : null, input.verificationPlan?.trim() || null, Number(conflict),
    )
    for (const dep of input.dependsOn ?? []) {
      const dependency = this.provider.getTask(dep)
      const relation = this.provider.addRelation(dependency.id, dependency.version, task.id, 'blocks', owner)
      this.db.prepare('INSERT INTO lt_deps(task_id, depends_on, resolution_version) VALUES (?, ?, ?)').run(task.id, dependency.id, this.resolutionOf(dependency.id))
      void relation
    }
    const result = { taskId: task.id, identifier: task.identifier, skillBlock: missing.length ? missing.join(',') : null }
    if (input.idempotencyKey) this.db.prepare('INSERT INTO lt_idempotency(key, result_json) VALUES (?, ?)').run(`${id}:${input.idempotencyKey}`, JSON.stringify(result))
    if (missing.length) this.enqueue(id, 'task.skill_blocked', { taskId: task.id, missing }, `skill:${task.id}`)
    this.note('task.created', { taskId: task.id, identifier: task.identifier, by: sessionId, skillBlock: result.skillBlock })
    return result
  }

  failBeforeClaim(goalId: string, taskId: string, message: string): void {
    this.db.prepare('UPDATE lt_task_meta SET skill_block = ? WHERE task_id = ?').run(message, taskId)
    this.enqueue(goalId, 'task.failed', { taskId, error: message, beforeClaim: true }, `preflight:${taskId}`)
    this.note('task.preflight_failed', { taskId, error: message })
  }

  endAttempt(attemptId: string, status: string): void {
    this.db.prepare('UPDATE lt_attempts SET status = ?, ended_at = ? WHERE id = ? AND ended_at IS NULL').run(status, this.now(), attemptId)
  }

  /**
   * Record that the role turn reached a successful termination.
   *
   * "Successful" means the turn really finished, or the host released the role
   * after its formal commit. A cancelled, blocked, errored or unknown end is
   * not successful and never advances the task.
   *
   * A formal submission only becomes reviewable once its producing attempt
   * reached such a boundary. A submission recorded during a turn that later
   * failed stays on record, but it cannot advance the task on its own.
   */
  markTurnSucceeded(attemptId: string): void {
    this.db.prepare('UPDATE lt_attempts SET turn_succeeded = 1 WHERE id = ?').run(attemptId)
    // The artifact produced by this turn inherits the outcome of the turn.
    this.db.prepare('UPDATE lt_submissions SET turn_succeeded = 1 WHERE attempt_id = ?').run(attemptId)
    this.db.prepare('UPDATE lt_reviews SET turn_succeeded = 1 WHERE reviewer_attempt_id = ?').run(attemptId)
    this.applyPendingTransition(attemptId)
  }

  /** True when the turn that produced this submission ended successfully. */
  submissionProducerTurnSucceeded(submissionId: string): boolean {
    const row = this.db.prepare('SELECT s.turn_succeeded AS ok FROM lt_submissions s WHERE s.id = ?').get(submissionId) as { ok?: number } | undefined
    return Number(row?.ok ?? 0) === 1
  }

  /**
   * Apply the task transition that a role's commit makes effective.
   *
   * Recording an artifact is not the same as finishing the work. The task only
   * moves on once the producing turn reached a successful termination, so this
   * runs both when the artifact is recorded and when the turn ends.
   */
  private applyPendingTransition(attemptId: string): void {
    const attempt = this.attempt(attemptId)
    // The artifact carries the turn outcome, because an attempt can span
    // several turns and only the last one produced the artifact.
    if (String(attempt['role']) === 'executor') this.advanceSubmittedTask(attempt)
    else if (String(attempt['role']) === 'reviewer') this.applyRecordedVerdict(String(attempt['task_id']), String(attempt['submission_id'] ?? ''))
  }

  /** Hand a committed task over to review, once the executor turn really ended. */
  private advanceSubmittedTask(attempt: Row): void {
    const submission = this.db.prepare('SELECT * FROM lt_submissions WHERE attempt_id = ? ORDER BY rowid DESC LIMIT 1').get(String(attempt['id'])) as Row | undefined
    if (!submission) return
    if (Number(submission['turn_succeeded'] ?? 0) !== 1) return
    if (Number(submission['advanced'] ?? 0) === 1) return
    const task = this.provider.getTask(String(attempt['task_id']))
    if (task.status !== 'in_progress') return
    const actor = { kind: 'agent' as const, actorId: String(attempt['session_id']), sessionId: String(attempt['session_id']), agentId: String(attempt['session_id']) }
    const meta = this.meta(task.id)
    const goal = this.goal(String(meta['long_term_id']))
    const invalid = this.submissionDrift(submission, meta, goal)
    if (invalid.length) {
      this.db.prepare("UPDATE lt_attempts SET status = 'contract_invalid' WHERE id = ?").run(String(attempt['id']))
      this.db.prepare('UPDATE lt_submissions SET turn_succeeded = 0 WHERE id = ?').run(String(submission['id']))
      this.provider.releaseClaim(task.id, task.version, invalid.join('；'), actor)
      return
    }
    const body = JSON.parse(String(submission['body_json'])) as { summary?: unknown }
    const summary = typeof body?.summary === 'string' ? body.summary : 'submission'
    try {
      this.provider.submitReview(task.id, task.version, 'artifacts', summary || 'submission', actor)
    } catch (error) {
      // Another transition already moved the task on; that is not a failure here.
      if (this.provider.getTask(task.id).status === 'in_progress') throw error
      return
    }
    this.db.prepare('UPDATE lt_submissions SET advanced = 1 WHERE id = ?').run(String(submission['id']))
  }

  /** Apply a recorded verdict, once the reviewer turn really ended. */
  private applyRecordedVerdict(taskId: string, submissionId: string): void {
    if (!submissionId) return
    const review = this.db.prepare('SELECT * FROM lt_reviews WHERE submission_id = ? ORDER BY rowid DESC LIMIT 1').get(submissionId) as Row | undefined
    if (!review) return
    if (Number(review['applied'] ?? 0) === 1) return
    if (Number(review['turn_succeeded'] ?? 0) !== 1) return
    this.applyVerdict(taskId, submissionId, review)
  }

  /** Move the task according to a verdict that is now effective. */
  private applyVerdict(taskId: string, submissionId: string, review: Row): void {
    const meta = this.meta(taskId)
    const goalId = String(meta['long_term_id'])
    const task = this.provider.getTask(taskId)
    if (task.status !== 'in_review') return
    const actor = {
      kind: 'reviewer' as const,
      actorId: String(review['reviewer_session_id']),
      sessionId: String(review['reviewer_session_id']),
      agentId: String(review['reviewer_session_id']),
      submissionId,
    }
    let verdict = String(review['verdict'])
    if (verdict === 'PASS' && review['requirement_versions'] != null && String(review['requirement_versions']) !== this.requirementContext(goalId, taskId).stamp) {
      verdict = 'REVISE'
      this.db.prepare("UPDATE lt_reviews SET verdict = 'REVISE', defects_json = ? WHERE id = ?").run(JSON.stringify(['用户需求在验收期间已修改，需按当前要求重新提交并验收。']), String(review['id']))
    }
    if (verdict === 'PASS') {
      const submission = this.submission(submissionId)
      const requirements = this.requirementContext(goalId, taskId)
      const recorded = submission['requirement_versions']
      if (recorded == null ? requirements.effective.length > 0 : String(recorded) !== requirements.stamp) {
        verdict = 'REVISE'
        this.db.prepare("UPDATE lt_reviews SET verdict = 'REVISE', defects_json = ? WHERE id = ?").run(JSON.stringify(['提交执行时的用户需求版本已失效，需按当前要求重新执行并验收。']), String(review['id']))
      }
    }
    if (verdict === 'PASS') {
      const invalid = this.submissionDrift(this.submission(submissionId), meta, this.goal(goalId))
      if (invalid.length) {
        verdict = 'REVISE'
        this.db.prepare("UPDATE lt_reviews SET verdict = 'REVISE', defects_json = ? WHERE id = ?").run(JSON.stringify(invalid), String(review['id']))
      }
    }
    if (verdict === 'PASS') {
      const deps = this.db.prepare('SELECT depends_on, resolution_version FROM lt_deps WHERE task_id = ?').all(taskId)
      this.db.prepare('UPDATE lt_task_meta SET accepted_resolution = ?, accepted_deps_json = ? WHERE task_id = ?').run(this.resolutionOf(taskId), JSON.stringify(deps), taskId)
      this.provider.accept(task.id, task.version, actor)
      this.enqueue(goalId, 'task.accepted', { taskId, submissionId }, `accepted:${submissionId}`)
    } else if (verdict === 'BLOCKED') {
      this.enqueue(goalId, 'reviewer.blocked', { taskId, submissionId, reason: JSON.parse(String(review['defects_json'] ?? '[]')) }, `review-blocked:${String(review['reviewer_attempt_id'])}`)
    } else if (verdict === 'REVISE') {
      const used = this.attemptCount(taskId, 'executor')
      if (used >= Number(meta['attempt_budget'])) {
        this.provider.cancel(task.id, task.version, this.owner(goalId))
        this.enqueue(goalId, 'task.failed', { taskId, reason: 'attempt budget exhausted after REVISE' }, `budget:${taskId}`)
      } else {
        const recorded = String(review['defects_json'] ?? '')
        let summary = recorded
        try {
          const parsed = JSON.parse(recorded) as unknown
          if (Array.isArray(parsed)) summary = parsed.map(item => String(item)).join('\n')
        } catch { /* keep the raw text */ }
        this.provider.returnForRework(task.id, task.version, 'todo', summary || '需要修订', actor)
      }
    } else {
      this.provider.cancel(task.id, task.version, actor)
      this.enqueue(goalId, 'task.rejected', { taskId }, `rejected:${submissionId}`)
    }
    this.db.prepare('UPDATE lt_reviews SET applied = 1 WHERE id = ?').run(String(review['id']))
    this.note('task.reviewed', { taskId, verdict, status: this.provider.getTask(taskId).status })
  }

  cancelTask(id: string, sessionId: string, taskId: string, reason: string): void {
    this.requireOwner(id, sessionId)
    if (!reason.trim()) throw new LoopError('CONTRACT', '取消任务必须说明原因')
    if (String(this.meta(taskId)['long_term_id']) !== id) throw new LoopError('AUTH', '不能取消其他目标的任务')
    const task = this.provider.getTask(taskId)
    if (task.status === 'canceled') {
      this.db.prepare('INSERT OR REPLACE INTO lt_task_cancellations(task_id, reason, created_at) VALUES (?, ?, ?)').run(taskId, reason, this.now())
      this.provider.comment(task.id, task.version, `路线排除原因：${reason}`, this.owner(id))
      return
    }
    const chats = this.taskChats(taskId)
    this.provider.cancel(task.id, task.version, this.owner(id))
    this.db.prepare(`UPDATE lt_attempts SET status = 'canceled', ended_at = ? WHERE task_id = ? AND ended_at IS NULL`).run(this.now(), taskId)
    this.provider.comment(this.provider.getTask(taskId).id, this.provider.getTask(taskId).version, reason, this.owner(id))
    this.db.prepare('INSERT OR REPLACE INTO lt_task_cancellations(task_id, reason, created_at) VALUES (?, ?, ?)').run(taskId, reason, this.now())
    this.note('task.canceled', { taskId, reason })
    this.onTasksCanceled?.(chats)
  }

  clearChat(attemptId: string): void {
    this.db.prepare('UPDATE lt_attempts SET cursor_chat_id = NULL WHERE id = ?').run(attemptId)
  }

  taskChats(taskId: string): string[] {
    return (this.db.prepare('SELECT cursor_chat_id FROM lt_attempts WHERE task_id = ? AND cursor_chat_id IS NOT NULL').all(taskId) as Row[])
      .map(row => String(row['cursor_chat_id']))
  }

  linkRoute(id: string, sessionId: string, fromId: string, toId: string, reason: string, blocks: boolean, remove = false): void {
    this.requireOwner(id, sessionId)
    for (const taskId of [fromId, toId]) {
      const meta = this.meta(taskId)
      if (String(meta['long_term_id']) !== id) throw new LoopError('AUTH', '不能把别的目标的任务接进这条路线')
    }
    if (fromId === toId) throw new LoopError('CONTRACT', '路线不能指向自己')
    const current = this.mapOf(id)
    const links = [...(current.links ?? [])]
    const index = links.findIndex(item => item.fromId === fromId && item.toId === toId)
    if (remove) {
      if (index >= 0) links.splice(index, 1)
      this.updateMap(id, { links }, sessionId)
      this.removeHardDep(id, toId, fromId)
      return
    }
    if (!reason.trim()) throw new LoopError('CONTRACT', '路线关系要写明为什么可以走')
    const next = { fromId, toId, reason, blocks }
    if (index >= 0) links[index] = next
    else links.push(next)
    this.updateMap(id, { links }, sessionId)
    if (blocks) this.ensureHardDep(id, toId, fromId)
    else this.removeHardDep(id, toId, fromId)
  }

  confirmContract(id: string, sessionId: string, taskId: string, metrics: unknown[], verificationPlan: string): void {
    this.requireOwner(id, sessionId)
    const meta = this.meta(taskId)
    if (String(meta['long_term_id']) !== id) throw new LoopError('AUTH', '不能改别的目标的合同')
    const normalized = normalizeMetrics(metrics)
    if (!normalized.length) throw new LoopError('CONTRACT', '确认合同时至少要有一条验收指标')
    const task = this.provider.getTask(taskId)
    if (task.status === 'in_progress' || task.status === 'in_review' || task.status === 'done' || task.status === 'canceled') {
      throw new LoopError('STATE', '任务正在执行、正在验收或已经结束，不能改合同。这一轮继续用提交绑定的版本。')
    }
    this.db.prepare('UPDATE lt_task_meta SET metrics_json = ?, verification_plan = ?, metrics_conflict = 0, contract_version = contract_version + 1 WHERE task_id = ?').run(
      JSON.stringify(normalized), verificationPlan, taskId,
    )
    this.note('contract.confirmed', { taskId, metrics: normalized })
  }

  private ensureHardDep(goalId: string, taskId: string, fromId: string): void {
    const existing = this.db.prepare('SELECT 1 FROM lt_deps WHERE task_id = ? AND depends_on = ?').get(taskId, fromId)
    if (existing) return
    const owner = this.owner(goalId)
    const source = this.provider.getTask(fromId)
    this.provider.addRelation(source.id, source.version, taskId, 'blocks', owner)
    this.db.prepare('INSERT INTO lt_deps(task_id, depends_on, resolution_version) VALUES (?, ?, ?)').run(taskId, fromId, this.resolutionOf(fromId))
  }

  private removeHardDep(goalId: string, taskId: string, fromId: string): void {
    const owner = this.owner(goalId)
    const detail = this.provider.getTaskDetail(taskId as never, { activityLimit: 0 })
    const relation = detail.relations.find(item => item.kind === 'blocks' && item.targetTaskId === taskId && item.sourceTaskId === fromId)
    if (relation) {
      const source = this.provider.getTask(fromId)
      this.provider.removeRelation(relation.id, source.version, owner)
    }
    this.db.prepare('DELETE FROM lt_deps WHERE task_id = ? AND depends_on = ?').run(taskId, fromId)
  }

  observationRequirements(taskId: string): (string | undefined)[] {
    const raw = this.meta(taskId)['metrics_json']
    const metrics = raw ? JSON.parse(String(raw)) as unknown[] : []
    return metrics.map(metric => {
      if (!metric || typeof metric !== 'object') return undefined
      const kind = (metric as { requiresObservation?: unknown }).requiresObservation
      return typeof kind === 'string' ? kind.trim() || undefined : undefined
    })
  }

  contractView(taskId: string): { objective: string, metrics: string[] | null, conflict: boolean, plan: string | null } {
    const meta = this.meta(taskId)
    const objective = String(meta['objective'])
    const plan = meta['verification_plan'] == null ? null : String(meta['verification_plan'])
    if (meta['metrics_json']) return { objective, metrics: (JSON.parse(String(meta['metrics_json'])) as unknown[]).map(metricLine), conflict: false, plan }
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    const left = executor.acceptanceCriteria ?? []
    const right = reviewer.acceptanceCriteria ?? []
    const conflict = JSON.stringify(left) !== JSON.stringify(right) && (left.length > 0 || right.length > 0)
    return { objective, metrics: conflict ? null : left, conflict, plan }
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
      this.db.prepare('INSERT OR REPLACE INTO lt_deps(task_id, depends_on, resolution_version) VALUES (?, ?, ?)').run(taskId, dependency.id, this.resolutionOf(dependency.id))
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
      const linked = this.db.prepare('SELECT resolution_version FROM lt_deps WHERE task_id = ? AND depends_on = ?').get(taskId, source.id) as Row | undefined
      const versionStale = linked !== undefined && this.resolutionOf(source.id) > Number(linked['resolution_version'])
      const stale = versionStale || this.basisStale(source.id)
      if (source.status !== 'done' || stale) found.push({ id: source.id, identifier: source.identifier, status: stale ? 'stale' : source.status, title: source.title })
    }
    return found
  }

  ready(id: string): TaskboardTask[] {
    return this.tasks(id).filter(task => {
      if (this.userPaused(task.id)) return false
      if (task.status !== 'todo' && task.status !== 'backlog') return false
      if (this.blockers(task.id).length > 0) return false
      if (this.meta(task.id)['skill_block']) return false
      const detail = this.provider.getTaskDetail(task.id, { activityLimit: 0 })
      if (detail.activeClaim) return false
      return true
    })
  }

  runningCount(id: string): number {
    return this.tasks(id).filter(task => task.status === 'in_progress' || (task.status === 'in_review' && !this.reviewResourceBlocked(task.id) && !this.reviewInfrastructureBlocked(task.id))).length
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
    let holding = false
    try {
      this.provider.claim(task.id, { expectedVersion: task.version, sessionId, agentId: sessionId }, actor)
      holding = true
      const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec & { resolvedSkills?: ResolvedSkill[] }
      this.db.prepare(`INSERT INTO lt_attempts(id, task_id, n, role, session_id, skills_json, model_route, status, started_at, contract_version, requirement_versions)
        VALUES (?, ?, ?, 'executor', ?, ?, ?, 'running', ?, ?, ?)`).run(
        attemptId, taskId, used + 1, sessionId, JSON.stringify(executor.resolvedSkills ?? []), executor.modelRoute, this.now(), Number(meta['contract_version']), this.requirementContext(id, taskId).stamp,
      )
      const dir = join(String(goal['workspace']), '.longterm', 'attempts', attemptId)
      mkdirSync(dir, { recursive: true })
      this.db.prepare('UPDATE lt_commands SET status = \'done\' WHERE id = ?').run(commandId)
      this.note('task.claimed', { taskId, attemptId, sessionId })
      return { attemptId, sessionId, dir }
    } catch (error) {
      if (holding) {
        const current = this.provider.getTask(taskId)
        try { this.provider.releaseClaim(current.id, current.version, '认领未能完成', actor) } catch { /* claim may already be gone */ }
        this.db.prepare('DELETE FROM lt_attempts WHERE id = ?').run(attemptId)
      }
      this.db.prepare(`UPDATE lt_commands SET status = 'failed' WHERE id = ?`).run(commandId)
      throw error
    }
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

  failOpenRuns(longTermId: string, error: string): void {
    this.db.prepare(`UPDATE lt_runs SET state = 'failed', ended_at = ?, last_event = 'failed', error = ? WHERE long_term_id = ? AND state = 'running'`).run(this.now(), error, longTermId)
  }

  finishRun(runId: string, state: string, error?: string, trace?: { prompt?: string, output?: string, tools?: unknown[], sessionId?: string, fromSeq?: number, toSeq?: number, unavailable?: string, telemetry?: Record<string, unknown> }): void {
    const span = trace ? { sessionId: trace.sessionId ?? null, fromSeq: trace.fromSeq ?? null, toSeq: trace.toSeq ?? null, unavailable: trace.unavailable ?? null, telemetry: trace.telemetry ?? null } : null
    this.db.prepare("UPDATE lt_runs SET state = ?, ended_at = ?, last_event = ?, error = ?, prompt_sha = ?, output_excerpt = ?, tool_json = ?, trace_json = ?, session_id = COALESCE(?, session_id) WHERE id = ? AND state = 'running'").run(
      state, this.now(), state, error ?? null,
      trace?.prompt ? createHash('sha256').update(trace.prompt).digest('hex').slice(0, 16) : null,
      trace?.output ? trace.output.slice(0, 500) : null,
      trace ? JSON.stringify(trace.tools ?? []) : null,
      span ? JSON.stringify(span) : null,
      trace?.sessionId ?? null,
      runId,
    )
  }

  basisStale(taskId: string, seen = new Set<string>()): boolean {
    if (seen.has(taskId)) return false
    seen.add(taskId)
    const meta = this.db.prepare('SELECT long_term_id, resolution_version, accepted_resolution, accepted_deps_json FROM lt_task_meta WHERE task_id = ?').get(taskId) as Row | undefined
    const accepted = this.db.prepare("SELECT requirement_versions FROM lt_reviews WHERE task_id = ? AND verdict = 'PASS' AND applied = 1 ORDER BY rowid DESC LIMIT 1").get(taskId) as Row | undefined
    if (meta && accepted) {
      const context = this.requirementContext(String(meta['long_term_id']), taskId)
      if (accepted['requirement_versions'] == null ? context.effective.length > 0 : String(accepted['requirement_versions']) !== context.stamp) return true
    }
    if (meta && meta['accepted_resolution'] != null && Number(meta['resolution_version']) > Number(meta['accepted_resolution'])) return true
    const deps = meta?.['accepted_deps_json']
      ? JSON.parse(String(meta['accepted_deps_json'])) as { depends_on: string, resolution_version: number }[]
      : this.db.prepare('SELECT depends_on, resolution_version FROM lt_deps WHERE task_id = ?').all(taskId) as { depends_on: string, resolution_version: number }[]
    for (const dep of deps) {
      const source = String(dep['depends_on'])
      if (this.resolutionOf(source) > Number(dep['resolution_version'])) return true
      if (this.basisStale(source, seen)) return true
    }
    return false
  }

  downstream(taskId: string, seen = new Set<string>()): string[] {
    const found: string[] = []
    const rows = this.db.prepare('SELECT task_id FROM lt_deps WHERE depends_on = ?').all(taskId) as Row[]
    for (const row of rows) {
      const id = String(row['task_id'])
      if (seen.has(id)) continue
      seen.add(id)
      found.push(id, ...this.downstream(id, seen))
    }
    return found
  }

  resolutionOf(taskId: string): number {
    const row = this.db.prepare('SELECT resolution_version FROM lt_task_meta WHERE task_id = ?').get(taskId) as Row | undefined
    return Number(row?.['resolution_version'] ?? 1)
  }

  previousExecutorChat(taskId: string): string | null {
    const row = this.db.prepare(`SELECT cursor_chat_id FROM lt_attempts WHERE task_id = ? AND role = 'executor' AND cursor_chat_id IS NOT NULL ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    return row ? String(row['cursor_chat_id']) : null
  }

  rememberChat(attemptId: string, chatId: string): void {
    this.db.prepare('UPDATE lt_attempts SET cursor_chat_id = ? WHERE id = ?').run(chatId, attemptId)
  }

  /**
   * Record a formal submission made by a turn that has ended.
   *
   * The caller declares that the role turn finished, so the submission is
   * immediately eligible for review. Use `submitDuringTurn` for a submission
   * recorded from inside a still running turn.
   */
  submit(input: { taskId: string, attemptId: string, sessionId: string, body: unknown }): SubmissionResult {
    return this.recordSubmission(input, true)
  }

  /**
   * Record a formal submission made from inside a running turn.
   *
   * The submission is on record but not reviewable yet: it becomes eligible
   * only once the turn that produced it reaches a successful end.
   */
  submitDuringTurn(input: { taskId: string, attemptId: string, sessionId: string, body: unknown }): SubmissionResult {
    return this.recordSubmission(input, false)
  }

  private recordSubmission(input: { taskId: string, attemptId: string, sessionId: string, body: unknown }, turnEnded: boolean): SubmissionResult {
    const task = this.provider.getTask(input.taskId)
    if (task.status === 'canceled' || task.status === 'done') throw new LoopError('STATE', '已结束的任务不能再提交')
    // Identity, permission, epoch and contract version are checked before
    // anything is written.
    const attempt = this.attempt(input.attemptId)
    if (String(attempt['task_id']) !== input.taskId || String(attempt['session_id']) !== input.sessionId || String(attempt['role']) !== 'executor') {
      throw new LoopError('AUTH', '只有本轮执行会话可以提交')
    }
    const meta = this.meta(input.taskId)
    const goal = this.goal(String(meta['long_term_id']))
    if (Number(goal['execution_epoch']) !== Number(meta['execution_epoch'])) throw new LoopError('EPOCH', '停止后的提交无效')
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status']))) throw new LoopError('STOPPED', '目标已结束')
    if (goal['status'] === 'paused' || this.userPaused(input.taskId)) throw new LoopError('PAUSED', '任务已暂停')
    const contractVersion = Number(meta['contract_version'])
    if (attempt['contract_version'] != null && Number(attempt['contract_version']) !== contractVersion) {
      throw new LoopError('STALE', '执行期间任务合同已变更，需要按当前合同重新执行')
    }
    const contract = (JSON.parse(String(meta['executor_json'])) as RoleSpec).outputContract
    const normalized = normalizeSubmissionBody(input.body, contract)
    if (normalized.violations.length) {
      this.note('task.submit_rejected', { taskId: input.taskId, attemptId: input.attemptId, violations: normalized.violations })
      return { submissionId: '', recovered: false, rejected: true, accepted: false, violations: normalized.violations }
    }
    const body = normalized.body
    const existing = this.db.prepare('SELECT * FROM lt_submissions WHERE attempt_id = ?').get(input.attemptId) as Row | undefined
    if (existing) {
      // The same effective submission is idempotent: no second record, no
      // second write. A different content never replaces a frozen delivery.
      const stored = normalizeSubmissionBody(JSON.parse(String(existing['body_json'])), contract)
      const invalid = this.submissionDrift(existing, meta, goal)
      if (invalid.length) throw new LoopError('STALE', invalid.join('；'))
      if (!isDeepStrictEqual(stored.body, body)) throw new LoopError('STATE', '这一轮已经有正式提交，不能换成另一份')
      this.applyPendingTransition(input.attemptId)
      return { submissionId: String(existing['id']), recovered: true, accepted: true, violations: [], facts: this.submissionFacts(input.taskId, String(existing['id'])) }
    }
    if (String(attempt['status']) !== 'running') throw new LoopError('STATE', '这一轮执行已经结束，不能再提交')
    const workspace = String(goal['workspace'])
    const attemptDir = this.attemptDir(workspace, input.attemptId)
    const checked = this.contractViolations(workspace, attemptDir, contract, body)
    if (checked.length) {
      this.note('task.submit_rejected', { taskId: input.taskId, attemptId: input.attemptId, violations: checked })
      return { submissionId: '', recovered: false, rejected: true, accepted: false, violations: checked }
    }
    const submissionId = randomUUID()
    const evidence = this.evidenceMap(workspace, attemptDir, contract, body)
    this.db.prepare(`INSERT INTO lt_submissions(id, task_id, attempt_id, contract_version, execution_epoch, body_json, created_at, contract_ok, evidence_json, turn_succeeded, requirement_versions)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(
      submissionId, input.taskId, input.attemptId, contractVersion, Number(goal['execution_epoch']), JSON.stringify(body), this.now(), JSON.stringify(evidence), turnEnded ? 1 : 0, typeof attempt['requirement_versions'] === 'string' ? attempt['requirement_versions'] : null,
    )
    this.db.prepare('UPDATE lt_attempts SET submission_id = ?, status = ?, ended_at = ?, turn_succeeded = ? WHERE id = ?').run(submissionId, 'submitted', this.now(), turnEnded ? 1 : 0, input.attemptId)
    this.note('task.submitted', { taskId: input.taskId, submissionId, attemptId: input.attemptId })
    // The submission only becomes reviewable once the producing turn ended
    // successfully, so the task is not handed over to review from here.
    this.applyPendingTransition(input.attemptId)
    return { submissionId, recovered: false, accepted: true, violations: [], facts: this.submissionFacts(input.taskId, submissionId) }
  }

  /**
   * The facts the program knows about a submission.
   *
   * The model never has to state the task, the contract version, the epoch or
   * the artifact hashes; they are recorded here and returned to the caller.
   */
  submissionFacts(taskId: string, submissionId: string): SubmissionFacts {
    const submission = this.submission(submissionId)
    const meta = this.meta(taskId)
    const goal = this.goal(String(meta['long_term_id']))
    const workspace = String(goal['workspace'])
    const attemptDir = this.attemptDir(workspace, String(submission['attempt_id']))
    const body = JSON.parse(String(submission['body_json'])) as Record<string, unknown>
    const artifacts: Record<string, { path: string, hash: string }> = {}
    for (const name of Object.keys((body['artifacts'] ?? {}) as Record<string, unknown>)) {
      const located = this.locateArtifact(workspace, attemptDir, name, body)
      if (!located.ok || !located.path) continue
      artifacts[name] = { path: located.path, hash: evidenceStamp(located.path) }
    }
    return {
      taskId,
      contractVersion: Number(submission['contract_version']),
      executionEpoch: Number(submission['execution_epoch']),
      artifacts,
    }
  }

  controlDisposition(taskId: string, attemptId: string): 'paused' | 'interrupted' | undefined {
    const goal = this.goal(String(this.meta(taskId)['long_term_id']))
    const task = this.provider.getTask(taskId)
    const attempt = this.attempt(attemptId)
    const status = String(attempt['status'])
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status'])) || task.status === 'canceled' || ['interrupted', 'canceled'].includes(status)) return 'interrupted'
    if (goal['status'] === 'paused' || this.userPaused(taskId) || ['paused', 'pause_resume'].includes(status)) return 'paused'
    return undefined
  }

  markExitWithoutSubmission(taskId: string, attemptId: string, sessionId: string, reason = '进程结束但没有正式提交', failureKind: 'exit_without_submission' | 'execution_error' | 'submission_rejected' | 'startup_error' | 'resume_error' | 'api_error' | 'blocked' = 'exit_without_submission', options: { retryAfterMs?: number, rateLimited?: boolean } = {}): 'recover' | 'blocked' {
    const attempt = this.attempt(attemptId)
    if (String(attempt['session_id']) !== sessionId) throw new LoopError('AUTH', '会话不匹配')
    const control = this.controlDisposition(taskId, attemptId)
    if (control) return control === 'paused' ? 'recover' : 'blocked'
    // A failed turn may have recorded a submission, but cannot advance it.
    this.db.prepare('UPDATE lt_attempts SET turn_succeeded = 0, failure_kind = ? WHERE id = ?').run(failureKind, attemptId)
    const goalId = String(this.meta(taskId)['long_term_id'])
    // Infrastructure faults are runtime recovery, not semantic rework. They run on
    // their own budget so a failing provider never consumes the budget that the
    // task's real work depends on.
    const infrastructure = INFRASTRUCTURE_FAILURES.has(failureKind)
    const counter = infrastructure ? 'infra_retry_count' : 'recovery_count'
    const limit = infrastructure ? INFRASTRUCTURE_RETRY_LIMIT : 2
    const used = Number(attempt[counter] ?? 0)
    const committed = Boolean(this.db.prepare('SELECT id FROM lt_submissions WHERE attempt_id = ?').get(attemptId))
    if (failureKind !== 'blocked' && used < limit && this.provider.getTask(taskId).status === 'in_progress') {
      // The same attempt is recovered. A commit that is already on record is not
      // redone; the role only has to finish its turn so the commit can take
      // effect. The semantic rework budget is not touched by this.
      // The first retry after a provider fault goes straight back to the same
      // role. Only a repeated fault waits, and that wait runs on the wall clock
      // rather than on the business clock the store injects: a frozen test
      // clock must not park a task in recovery forever.
      let retryAt = infrastructure && used > 0 ? Date.now() + infraRetryDelayMs(used) : 0
      if (infrastructure && options.rateLimited) {
        // The provider is limiting this route. The wait it asks for is shared
        // by every task on that provider, and it is never shorter than the
        // local backoff, so a rate-limited provider is not asked again early.
        const asked = Math.max(0, options.retryAfterMs ?? 0)
        const until = this.noteRateLimit(this.limitScope(this.attemptRoute(taskId, 'executor')), Date.now() + asked, reason)
        retryAt = Math.max(retryAt, until)
      }
      this.db.prepare(`UPDATE lt_attempts SET status = 'needs_recovery', ${counter} = ?, retry_at = ?, ended_at = NULL WHERE id = ?`).run(used + 1, retryAt, attemptId)
      this.note(infrastructure ? 'task.infra_retry' : 'task.recover', { taskId, attemptId, reason, failureKind, [infrastructure ? 'infraRetry' : 'recovery']: used + 1, afterSubmission: committed })
      return 'recover'
    }
    this.db.prepare(`UPDATE lt_attempts SET status = ?, ended_at = ? WHERE id = ?`).run(failureKind, this.now(), attemptId)
    const task = this.provider.getTask(taskId)
    if (task.status === 'in_progress') {
      const actor = { kind: 'agent' as const, actorId: sessionId, sessionId, agentId: sessionId }
      const reason_ = infrastructure
        ? `基础设施连续失败，不是任务本身的问题：${reason}`
        : committed
          ? `提交已记录，但执行回合没有正常结束且无法继续恢复：${reason}`
          : reason
      this.provider.block(task.id, task.version, reason_, actor)
    }
    if (infrastructure) {
      this.enqueue(goalId, 'task.infra_blocked', { taskId, reason, failureKind }, `infra:${attemptId}`)
      this.note('task.infra_blocked', { taskId, attemptId, reason, failureKind })
      return 'blocked'
    }
    const meta = this.meta(taskId)
    this.enqueue(String(meta['long_term_id']), 'task.failed', { taskId, reason, failureKind }, `fail:${attemptId}`)
    this.note('task.exit_without_submission', { taskId, attemptId, reason, failureKind })
    return 'blocked'
  }

  reopenAttempt(taskId: string): { attemptId: string, sessionId: string, dir: string, chatId?: string } {
    const row = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'executor' AND status = 'needs_recovery' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    if (!row) throw new LoopError('STATE', '没有可以恢复的执行')
    this.db.prepare(`UPDATE lt_attempts SET status = 'running' WHERE id = ?`).run(String(row['id']))
    const chat = row['cursor_chat_id'] ? String(row['cursor_chat_id']) : undefined
    return { attemptId: String(row['id']), sessionId: String(row['session_id']), dir: this.attemptDir(String(this.goal(String(this.meta(taskId)['long_term_id']))['workspace']), String(row['id'])), chatId: chat }
  }

  reviewResourceBlocked(taskId: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM lt_reviews
      WHERE submission_id = (SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1)
        AND verdict = 'BLOCKED' AND applied = 1`).get(taskId))
  }

  reviewInfrastructureBlocked(taskId: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM lt_attempts a
      LEFT JOIN lt_reviews r ON r.submission_id = a.submission_id AND r.applied = 1
      WHERE a.task_id = ? AND a.role = 'reviewer' AND a.status IN ('infra_blocked', 'session_lost')
        AND r.id IS NULL AND a.n = (SELECT MAX(newer.n) FROM lt_attempts newer WHERE newer.task_id = a.task_id AND newer.role = 'reviewer' AND newer.submission_id = a.submission_id)
      LIMIT 1`).get(taskId))
  }

  reviewerInfrastructureRecovery(attemptId: string): boolean {
    const row = this.db.prepare('SELECT failure_kind, infra_retry_count FROM lt_attempts WHERE id = ? AND role = \'reviewer\'').get(attemptId) as Row | undefined
    return Boolean(row && Number(row['infra_retry_count'] ?? 0) > 0 && INFRASTRUCTURE_FAILURES.has(String(row['failure_kind'] ?? '')))
  }

  /**
   * Whether the executor's pending recovery is a runtime fault rather than a
   * semantic rework.
   *
   * A runtime fault continues the attempt the provider interrupted, so it runs
   * on the infrastructure allowance. A rework is the task's own work and keeps
   * using the effective work budget.
   */
  executorInfraRetryPending(taskId: string): boolean {
    const row = this.db.prepare(`SELECT status, failure_kind FROM lt_attempts
      WHERE task_id = ? AND role = 'executor' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    return row?.['status'] === 'needs_recovery' && INFRASTRUCTURE_FAILURES.has(String(row['failure_kind'] ?? ''))
  }

  reviewerInfraRetryPending(taskId: string): boolean {
    const pending = this.db.prepare(`SELECT s.id FROM lt_submissions s LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1
      WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(taskId) as Row | undefined
    if (!pending) return false
    const attempt = this.db.prepare(`SELECT status, failure_kind FROM lt_attempts
      WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? ORDER BY n DESC LIMIT 1`).get(taskId, String(pending['id'])) as Row | undefined
    return attempt?.['status'] === 'needs_recovery' && INFRASTRUCTURE_FAILURES.has(String(attempt['failure_kind'] ?? ''))
  }

  canRetryReview(taskId: string): boolean {
    if (this.provider.getTask(taskId).status !== 'in_review') return false
    // Only a verdict that actually took effect counts as reviewed. A verdict
    // recorded by a reviewer turn that never ended is still pending.
    const pending = this.db.prepare(`SELECT s.id FROM lt_submissions s
      LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1
      WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(taskId) as Row | undefined
    if (!pending) return false
    const recovery = this.db.prepare(`SELECT status, retry_at FROM lt_attempts
      WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? ORDER BY n DESC LIMIT 1`).get(taskId, String(pending['id'])) as Row | undefined
    if (recovery?.['status'] === 'needs_recovery') {
      if (Number(recovery['retry_at'] ?? 0) > Date.now()) return false
      // The provider limit is shared, so the review waits for it as well.
      return this.rateLimitUntil(this.limitScope(this.attemptRoute(taskId, 'reviewer'))) <= Date.now()
    }
    if (recovery?.['status'] === 'infra_blocked' || recovery?.['status'] === 'session_lost') return false
    if (recovery?.['status'] === 'authorized_retry') return true
    return this.reviewerFailures(taskId, String(pending['id'])) < 2
  }

  /**
   * Whether the executor may be resumed right now.
   *
   * An infrastructure failure waits before the same role is tried again, so a
   * provider that stays down cannot spin the loop.
   */
  needsRecovery(taskId: string): boolean {
    const row = this.db.prepare(`SELECT status, retry_at FROM lt_attempts WHERE task_id = ? AND role = 'executor' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    if (row?.['status'] !== 'needs_recovery') return false
    if (Number(row['retry_at'] ?? 0) > Date.now()) return false
    // The provider is still limiting this route, so the task waits even though
    // its own backoff is over. The wait costs no budget.
    return this.rateLimitUntil(this.limitScope(this.attemptRoute(taskId, 'executor'))) <= Date.now()
  }

  /** When the pending recovery may run, or 0 when nothing is waiting. */
  recoveryRetryAt(taskId: string): number {
    const pendingReviewer = this.pendingReviewerRecovery(taskId)
    if (pendingReviewer) {
      const reviewerScope = this.limitScope(this.attemptRoute(taskId, 'reviewer'))
      return Math.max(Number(pendingReviewer['retry_at'] ?? 0), this.rateLimitUntil(reviewerScope))
    }
    const row = this.db.prepare(`SELECT status, retry_at FROM lt_attempts WHERE task_id = ? AND role = 'executor' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    if (row?.['status'] !== 'needs_recovery') return 0
    const scope = this.limitScope(this.attemptRoute(taskId, 'executor'))
    return Math.max(Number(row['retry_at'] ?? 0), this.rateLimitUntil(scope))
  }

  /** Whether an attempt is still waiting to be recovered, whatever the backoff says. */
  recoveryPending(taskId: string): boolean {
    if (this.pendingReviewerRecovery(taskId)) return true
    const row = this.db.prepare(`SELECT status FROM lt_attempts WHERE task_id = ? AND role = 'executor' ORDER BY n DESC LIMIT 1`).get(taskId) as Row | undefined
    return row?.['status'] === 'needs_recovery'
  }

  reviewerFailures(taskId: string, submissionId: string): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? AND status = 'failed'`).get(taskId, submissionId) as Row
    return Number(row['n'])
  }

  private pendingReviewerRecovery(taskId: string): Row | undefined {
    return this.db.prepare(`SELECT a.status, a.retry_at FROM lt_attempts a
      JOIN lt_submissions s ON s.id = a.submission_id
      LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1
      WHERE a.task_id = ? AND a.role = 'reviewer' AND a.status = 'needs_recovery' AND r.id IS NULL
      ORDER BY a.n DESC LIMIT 1`).get(taskId) as Row | undefined
  }

  reviewerChatId(attemptId: string): string | undefined {
    const row = this.db.prepare('SELECT cursor_chat_id FROM lt_attempts WHERE id = ? AND role = \'reviewer\'').get(attemptId) as Row | undefined
    return row?.['cursor_chat_id'] ? String(row['cursor_chat_id']) : undefined
  }

  blockReviewerSessionLost(taskId: string, attemptId: string, sessionId: string, reason: string): void {
    const attempt = this.attempt(attemptId)
    if (String(attempt['role']) !== 'reviewer' || String(attempt['task_id']) !== taskId || String(attempt['session_id']) !== sessionId) throw new LoopError('AUTH', '验收会话不匹配')
    this.db.prepare(`UPDATE lt_attempts SET status = 'session_lost', ended_at = ?, turn_succeeded = 0, failure_kind = 'resume_error' WHERE id = ?`).run(this.now(), attemptId)
    const goalId = String(this.meta(taskId)['long_term_id'])
    this.enqueue(goalId, 'reviewer.failed', { taskId, submissionId: attempt['submission_id'], reason, blocked: true }, `review-session-lost:${attemptId}`)
    this.note('reviewer.session_lost', { taskId, submissionId: attempt['submission_id'], attemptId, reason })
    this.enqueue(goalId, 'reviewer.blocked', { taskId, submissionId: attempt['submission_id'], reason }, `review-session-blocked:${attemptId}`)
  }

  markReviewerInfrastructureFailure(taskId: string, attemptId: string, sessionId: string, reason: string, failureKind: 'api_error' | 'startup_error' | 'resume_error', options: { retryAfterMs?: number, rateLimited?: boolean } = {}): 'recover' | 'blocked' {
    const attempt = this.attempt(attemptId)
    if (String(attempt['role']) !== 'reviewer' || String(attempt['task_id']) !== taskId || String(attempt['session_id']) !== sessionId) throw new LoopError('AUTH', '验收会话不匹配')
    const control = this.controlDisposition(taskId, attemptId)
    if (control) return control === 'paused' ? 'recover' : 'blocked'
    this.db.prepare('UPDATE lt_attempts SET turn_succeeded = 0, failure_kind = ? WHERE id = ?').run(failureKind, attemptId)
    const used = Number(attempt['infra_retry_count'] ?? 0)
    if (used < INFRASTRUCTURE_RETRY_LIMIT && this.provider.getTask(taskId).status === 'in_review') {
      let retryAt = used > 0 ? Date.now() + infraRetryDelayMs(used) : 0
      if (options.rateLimited) {
        // The limit belongs to the provider, so the wait applies to the whole
        // route and not only to the reviewer turn that hit it.
        const asked = Math.max(0, options.retryAfterMs ?? 0)
        const until = this.noteRateLimit(this.limitScope(this.attemptRoute(taskId, 'reviewer')), Date.now() + asked, reason)
        retryAt = Math.max(retryAt, until)
      }
      this.db.prepare(`UPDATE lt_attempts SET status = 'needs_recovery', infra_retry_count = ?, retry_at = ?, ended_at = NULL WHERE id = ?`).run(used + 1, retryAt, attemptId)
      this.note('reviewer.infra_retry', { taskId, submissionId: attempt['submission_id'], attemptId, reason, failureKind, infraRetry: used + 1 })
      return 'recover'
    }
    this.db.prepare(`UPDATE lt_attempts SET status = 'infra_blocked', ended_at = ? WHERE id = ?`).run(this.now(), attemptId)
    const goalId = String(this.meta(taskId)['long_term_id'])
    this.enqueue(goalId, 'reviewer.failed', { taskId, submissionId: attempt['submission_id'], reason, failureKind, blocked: true }, `review-infra-blocked:${attemptId}`)
    this.note('reviewer.infra_blocked', { taskId, submissionId: attempt['submission_id'], attemptId, reason, failureKind })
    this.enqueue(goalId, 'reviewer.blocked', { taskId, submissionId: attempt['submission_id'], reason }, `review-infra-blocked-event:${attemptId}`)
    return 'blocked'
  }

  blockUnreviewed(taskId: string, reason: string): void {
    const task = this.provider.getTask(taskId)
    if (task.status !== 'in_review') return
    const meta = this.meta(taskId)
    const goalId = String(meta['long_term_id'])
    this.provider.cancel(task.id, task.version, this.owner(goalId))
    this.db.prepare(`UPDATE lt_attempts SET status = 'canceled', ended_at = ? WHERE task_id = ? AND ended_at IS NULL`).run(this.now(), taskId)
    this.enqueue(goalId, 'reviewer.failed', { taskId, reason }, `review-give-up:${taskId}`)
    this.note('reviewer.gave_up', { taskId, reason })
    this.onTasksCanceled?.(this.taskChats(taskId))
  }

  /**
   * Re-apply a recorded verdict if it became effective.
   *
   * This used to move the task on whenever a review row existed, which let a
   * reviewer whose turn had failed still close the task. It now applies the
   * verdict only when the reviewer turn that recorded it ended successfully.
   */
  repairReviewed(taskId: string): void {
    const task = this.provider.getTask(taskId)
    if (task.status !== 'in_review') return
    const review = this.db.prepare(`SELECT * FROM lt_reviews WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`).get(taskId) as Row | undefined
    if (!review) return
    const latest = this.db.prepare('SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(taskId) as Row | undefined
    if (!latest || String(latest['id']) !== String(review['submission_id'])) return
    this.applyRecordedVerdict(taskId, String(review['submission_id']))
  }

  checkArtifacts(workspace: string, attemptDir: string, contract: RoleSpec['outputContract'], body: unknown): { op: string, ok: boolean, detail: string }[] {
    const record = body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const checks: { op: string, ok: boolean, detail: string }[] = []
    for (const name of submissionArtifactNames(contract, record)) {
      const located = this.locateArtifact(workspace, attemptDir, name, record)
      if (located.ok && located.path && statSync(located.path).isDirectory()) {
        checks.push({ op: 'read', ok: false, detail: `产物 ${name} 是目录，不能当作完整证据，请写明具体文件` })
        continue
      }
      if (located.ok && located.path && !readableFile(located.path)) {
        checks.push({ op: 'read', ok: false, detail: `产物 ${name} 无法读取，不能当作证据` })
        continue
      }
      let stamp = ''
      try { if (located.ok && located.path) stamp = evidenceStamp(located.path) } catch (error) {
        checks.push({ op: 'read', ok: false, detail: `产物 ${name} 无法读取：${error instanceof Error ? error.message : String(error)}` })
        continue
      }
      checks.push(located.ok && located.path
        ? { op: 'read', ok: true, detail: `${name}:${stamp}` }
        : { op: 'read', ok: false, detail: located.detail })
    }
    return checks
  }

  beginReview(taskId: string, submissionId: string): { attemptId: string, sessionId: string } {
    const submission = this.submission(submissionId)
    if (String(submission['task_id']) !== taskId) throw new LoopError('AUTH', '提交不属于这个任务')
    // Review only starts after the producing executor turn ended successfully.
    if (!this.submissionProducerTurnSucceeded(submissionId)) {
      throw new LoopError('STATE', '执行这一轮没有正常结束，不能进入验收')
    }
    const existing = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? AND status = 'running'`).get(taskId, submissionId) as Row | undefined
    if (existing) return { attemptId: String(existing['id']), sessionId: String(existing['session_id']) }
    const recovery = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? AND status IN ('needs_recovery', 'paused', 'pause_resume') ORDER BY n DESC LIMIT 1`).get(taskId, submissionId) as Row | undefined
    if (recovery) {
      this.db.prepare(`UPDATE lt_attempts SET status = 'running', retry_at = 0 WHERE id = ?`).run(String(recovery['id']))
      return { attemptId: String(recovery['id']), sessionId: String(recovery['session_id']) }
    }
    const meta = this.meta(taskId)
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    const attemptId = randomUUID()
    const sessionId = `reviewer:${attemptId}`
    const n = this.attemptCount(taskId, 'reviewer') + 1
    this.db.prepare(`INSERT INTO lt_attempts(id, task_id, n, role, session_id, skills_json, model_route, status, submission_id, started_at)
      VALUES (?, ?, ?, 'reviewer', ?, ?, ?, 'running', ?, ?)`).run(
      attemptId, taskId, n, sessionId, JSON.stringify(reviewer.skills.map(name => resolveSkill(name)).filter(Boolean)), reviewer.modelRoute, submissionId, this.now(),
    )
    this.db.prepare('UPDATE lt_attempts SET requirement_versions = ? WHERE id = ?').run(this.requirementContext(String(meta['long_term_id']), taskId).stamp, attemptId)
    return { attemptId, sessionId }
  }

  /**
   * Record a verdict from a reviewer turn that has ended.
   *
   * The caller declares that the reviewer turn finished, so the verdict takes
   * effect immediately. Use `reviewDuringTurn` for a verdict recorded from
   * inside a still running turn.
   */
  review(input: { taskId: string, submissionId: string, reviewerSessionId: string, verdict: 'PASS' | 'REVISE' | 'REJECT' | 'BLOCKED', score?: number, defects: string[], evidence: string[], verification?: unknown[] }): { status: string } {
    return this.recordReview(input, true)
  }

  /**
   * Record a verdict from inside a running reviewer turn.
   *
   * The verdict is on record but takes effect only once the turn that produced
   * it reaches a successful end.
   */
  reviewDuringTurn(input: { taskId: string, submissionId: string, reviewerSessionId: string, verdict: 'PASS' | 'REVISE' | 'REJECT' | 'BLOCKED', score?: number, defects: string[], evidence: string[], verification?: unknown[] }): { status: string } {
    return this.recordReview(input, false)
  }

  private recordReview(input: { taskId: string, submissionId: string, reviewerSessionId: string, verdict: 'PASS' | 'REVISE' | 'REJECT' | 'BLOCKED', score?: number, defects: string[], evidence: string[], verification?: unknown[] }, turnEnded: boolean): { status: string } {
    const submission = this.submission(input.submissionId)
    if (String(submission['task_id']) !== input.taskId) throw new LoopError('AUTH', '不能跨任务验收')
    const meta = this.meta(input.taskId)
    const goal = this.goal(String(meta['long_term_id']))
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status'])) || Number(goal['execution_epoch']) !== Number(submission['execution_epoch'])) {
      throw new LoopError('EPOCH', '旧提交或已停止的目标不能再验收')
    }
    const latest = this.db.prepare('SELECT id FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(input.taskId) as Row
    if (String(latest['id']) !== input.submissionId) throw new LoopError('STALE', '只能验收当前提交')
    const executorAttempt = this.attempt(String(submission['attempt_id']))
    if (String(executorAttempt['session_id']) === input.reviewerSessionId) throw new LoopError('AUTH', '执行者不能给自己验收')
    const reviewerAttempt = this.db.prepare(`SELECT * FROM lt_attempts WHERE task_id = ? AND role = 'reviewer' AND submission_id = ? ORDER BY rowid DESC LIMIT 1`).get(input.taskId, input.submissionId) as Row | undefined
    if (!reviewerAttempt || String(reviewerAttempt['session_id']) !== input.reviewerSessionId) throw new LoopError('AUTH', '验收会话与绑定的 Reviewer 不一致')
    const prior = this.db.prepare('SELECT * FROM lt_reviews WHERE submission_id = ?').get(input.submissionId) as Row | undefined
    // A verdict that was already applied is final. A verdict that was recorded
    // but never applied means the reviewer turn did not end successfully; this
    // attempt re-affirms it.
    if (prior && Number(prior['applied'] ?? 0) === 1) return { status: this.provider.getTask(input.taskId).status }
    const task = this.provider.getTask(input.taskId)
    if (task.status !== 'in_review') throw new LoopError('STATE', `当前状态 ${task.status} 不能验收`)
    if (input.verdict === 'BLOCKED' && !input.defects.some(item => item.trim())) throw new LoopError('CONTRACT', '能力阻塞必须说明缺少的资源')
    let verdict = input.verdict
    const defects = [...input.defects]
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const hostChecks = this.checkArtifacts(String(goal['workspace']), this.attemptDir(String(goal['workspace']), String(submission['attempt_id'])), executor.outputContract, JSON.parse(String(submission['body_json'])))
    const drifted = this.evidenceDrift(submission, String(goal['workspace']))
    const verification = [...hostChecks, ...(input.verification ?? [])]
    const failedCheck = verification.some(item => item != null && typeof item === 'object' && (item as { ok?: boolean }).ok === false)
    if (drifted.length) defects.push(...drifted)
    if (String(reviewerAttempt['requirement_versions'] ?? '') !== this.requirementContext(String(meta['long_term_id']), input.taskId).stamp) {
      verdict = 'REVISE'
      defects.push('用户需求在验收期间已修改，需按当前要求重新提交并验收。')
    }
    const submittedVersion = Number(submission['contract_version'])
    const currentVersion = Number(meta['contract_version'])
    if (submittedVersion !== currentVersion) {
      verdict = 'REVISE'
      defects.push(`提交绑定合同 v${submittedVersion}，当前合同是 v${currentVersion}。不能按新指标验收这份提交，需要同一任务按当前合同重新提交。`)
    }
    if (verdict === 'PASS' && this.contractView(input.taskId).conflict) {
      verdict = 'REVISE'
      defects.push('执行和验收的指标不一致，Owner 还没有确认同一份指标，不能 PASS')
    }
    if (verdict === 'PASS' && reviewerAttempt['cursor_chat_id']) {
      const metrics = this.contractView(input.taskId).metrics ?? []
      const requirements = this.observationRequirements(input.taskId)
      const stamps = submission['evidence_json'] ? JSON.parse(String(submission['evidence_json'])) as Record<string, string> : {}
      const fields = normalizeSubmissionBody(JSON.parse(String(submission['body_json']))).body.fields
      const hasStructuredResult = Object.keys(stamps).length > 0 || Object.keys(fields).length > 0
      const native = this.db.prepare(`SELECT * FROM lt_reviewer_observations WHERE attempt_id = ? AND submission_id = ? AND kind IN ('native_text', 'native_image')`).all(String(reviewerAttempt['id']), input.submissionId) as Row[]
      const nativeVerified = (kind: string | undefined) => native.some(observation => {
        const match = kind === undefined || (kind === 'text' && observation['kind'] === 'native_text') || (kind === 'image' && observation['kind'] === 'native_image')
        return match && stamps[String(observation['artifact'])]?.startsWith(`file:${String(observation['sha256'])}:`)
      })
      for (let index = 0; index < metrics.length; index += 1) {
        const check = (input.verification ?? []).find(item => item && typeof item === 'object' && (item as Record<string, unknown>)['metricIndex'] === index) as Record<string, unknown> | undefined
        const ids = check?.['observationIds']
        const requiredKind = requirements[index]
        // A natural-language result can be assessed directly against the goal.
        if (!requiredKind && !hasStructuredResult) continue
        if (nativeVerified(requiredKind)) continue
        if (requiredKind && requiredKind !== 'text' && requiredKind !== 'field') {
          throw new LoopError('CAPABILITY_UNAVAILABLE', `指标 ${index + 1} 要求 ${requiredKind} 观测；本宿主没有可用于通过该指标的观测能力，请记录 BLOCKED。`)
        }
        let matchedKind = !requiredKind
        const valid = Array.isArray(ids) && ids.length > 0 && ids.every(id => {
          if (typeof id !== 'string') return false
          const observation = this.db.prepare('SELECT * FROM lt_reviewer_observations WHERE id = ? AND attempt_id = ? AND submission_id = ?').get(id, String(reviewerAttempt['id']), input.submissionId) as Row | undefined
          if (observation?.['kind'] === requiredKind) matchedKind = true
          return observation && ((observation['kind'] === 'text' && stamps[String(observation['artifact'])]?.startsWith(`file:${String(observation['sha256'])}:`)) || (!(executor.outputContract.requiredArtifacts ?? []).some(name => name !== 'submission.json') && observation['kind'] === 'field' && observation['sha256'] === createHash('sha256').update(String(submission['body_json'])).digest('hex')))
        })
        if (!valid || !matchedKind || typeof check?.['location'] !== 'string' || !check['location'].trim()) throw new LoopError('CAPABILITY_UNAVAILABLE', `指标 ${index + 1} 缺少本轮独立观察及具体位置，不能 PASS`)
      }
      for (const item of input.verification ?? []) {
        if (!item || typeof item !== 'object') continue
        const check = item as Record<string, unknown>
        if (typeof check['criterionId'] !== 'string' || check['verdict'] !== 'satisfied') continue
        const refs = check['evidenceRefs']
        const ids = check['observationIds']
        const valid = Array.isArray(refs) && refs.length > 0 && refs.every(ref => {
          const nativeMatch = native.some(observation => ref === observation['artifact'] && stamps[String(ref)]?.startsWith(`file:${String(observation['sha256'])}:`))
          if (nativeMatch) return true
          return Array.isArray(ids) && ids.some(id => {
          if (typeof id !== 'string') return false
          const observation = this.db.prepare('SELECT * FROM lt_reviewer_observations WHERE id = ? AND attempt_id = ? AND submission_id = ?').get(id, String(reviewerAttempt['id']), input.submissionId) as Row | undefined
          if (!observation) return false
          return (observation['kind'] === 'text' && ref === observation['artifact'] && stamps[String(ref)]?.startsWith(`file:${String(observation['sha256'])}:`)) || (!(executor.outputContract.requiredArtifacts ?? []).some(name => name !== 'submission.json') && observation['kind'] === 'field' && ref === input.submissionId && observation['sha256'] === createHash('sha256').update(String(submission['body_json'])).digest('hex'))
          })
        })
        if (!valid) throw new LoopError('CAPABILITY_UNAVAILABLE', `整体条款 ${check['criterionId']} 缺少对应产物的独立观察`)
      }
    }
    if (verdict === 'PASS' && (Number(submission['contract_ok']) !== 1 || failedCheck || drifted.length > 0)) {
      verdict = 'REVISE'
      defects.push('合同或确定性核对失败，宿主拒绝 PASS')
    }
    if (prior) {
      this.db.prepare(`UPDATE lt_reviews SET reviewer_attempt_id = ?, reviewer_session_id = ?, verdict = ?, score = ?, defects_json = ?, evidence_json = ?, verification_json = ?, turn_succeeded = ?, applied = 0 WHERE id = ?`).run(
        String(reviewerAttempt['id']), input.reviewerSessionId, verdict, input.score ?? null,
        JSON.stringify(defects), JSON.stringify(input.evidence), JSON.stringify(verification), turnEnded ? 1 : 0, String(prior['id']),
      )
    } else {
      this.db.prepare(`INSERT INTO lt_reviews(id, submission_id, task_id, reviewer_session_id, reviewer_attempt_id, verdict, score, defects_json, evidence_json, execution_epoch, created_at, verification_json, turn_succeeded)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        randomUUID(), input.submissionId, input.taskId, input.reviewerSessionId, String(reviewerAttempt['id']), verdict, input.score ?? null,
        JSON.stringify(defects), JSON.stringify(input.evidence), Number(submission['execution_epoch']), this.now(),
        JSON.stringify(verification), turnEnded ? 1 : 0,
      )
    }
    this.db.prepare('UPDATE lt_reviews SET requirement_versions = ? WHERE submission_id = ?').run(reviewerAttempt['requirement_versions'] ?? null, input.submissionId)
    this.db.prepare('UPDATE lt_attempts SET status = ?, ended_at = ?, turn_succeeded = ? WHERE id = ?').run(verdict, this.now(), turnEnded ? 1 : 0, String(reviewerAttempt['id']))
    // The verdict only takes effect once the reviewer turn ends successfully.
    this.applyPendingTransition(String(reviewerAttempt['id']))
    return { status: this.provider.getTask(input.taskId).status }
  }

  evaluate(id: string, sessionId: string, input: { taskId: string, outcome: string, contribution: string, issues: string }): void {
    this.requireOwner(id, sessionId)
    if (String(this.meta(input.taskId)['long_term_id']) !== id) throw new LoopError('AUTH', '任务不属于这个目标')
    this.db.prepare(`INSERT INTO lt_evaluations(id, task_id, outcome, contribution, issues, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET outcome = excluded.outcome, contribution = excluded.contribution, issues = excluded.issues
      WHERE lt_evaluations.outcome <> excluded.outcome OR lt_evaluations.contribution <> excluded.contribution OR lt_evaluations.issues <> excluded.issues`).run(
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

  bindDsh(id: string, ids: { sessionId?: string, jobId?: string, scheduleId?: string }): void {
    if (ids.sessionId) this.db.prepare('UPDATE lt_goals SET dsh_session_id = ?, updated_at = ? WHERE id = ?').run(ids.sessionId, this.now(), id)
    if (ids.jobId) this.db.prepare('UPDATE lt_goals SET dsh_job_id = ?, updated_at = ? WHERE id = ?').run(ids.jobId, this.now(), id)
    if (ids.scheduleId) this.db.prepare('UPDATE lt_goals SET dsh_schedule_id = ?, updated_at = ? WHERE id = ?').run(ids.scheduleId, this.now(), id)
  }

  async milestone(id: string, input: { title: string, objective: string, criteria: string, body: string, taskIds: string[], status?: 'planned' | 'reached' | 'superseded' | 'cancelled', milestoneId?: string }): Promise<{ id: string, duplicate: boolean, notified: boolean }> {
    const taskIds = new Set(this.tasks(id).map(task => task.id))
    if (input.taskIds.some(taskId => !taskIds.has(taskId))) throw new LoopError('CONTRACT', '里程碑不能引用其他目标或不存在的任务')
    const status = input.status ?? 'reached'
    if (input.milestoneId && status === 'reached') {
      const prior = this.db.prepare('SELECT id, notified FROM lt_milestones WHERE id = ? AND long_term_id = ?').get(input.milestoneId, id) as Row | undefined
      if (!prior) throw new LoopError('NOT_FOUND', `里程碑 ${input.milestoneId} 不存在`)
      this.db.prepare(`UPDATE lt_milestones SET title = ?, reporting_objective = ?, criteria = ?, status = 'reached', report_json = ?, updated_at = ? WHERE id = ?`).run(
        input.title, input.objective, input.criteria, JSON.stringify({ body: input.body, taskIds: input.taskIds }), this.now(), String(prior['id']),
      )
      const receipt = await this.sendMilestone(id, String(prior['id']), input.body)
      this.db.prepare('UPDATE lt_milestones SET notified = ?, delivery = ?, updated_at = ? WHERE id = ?').run(
        receipt.ok ? 1 : Number(prior['notified']), receipt.channel, this.now(), String(prior['id']),
      )
      return { id: String(prior['id']), duplicate: false, notified: receipt.ok || Number(prior['notified']) === 1 }
    }
    if (input.milestoneId || status === 'superseded' || status === 'cancelled') {
      const prior = input.milestoneId
        ? this.db.prepare('SELECT id, notified FROM lt_milestones WHERE id = ? AND long_term_id = ?').get(input.milestoneId, id) as Row | undefined
        : this.db.prepare('SELECT id, notified FROM lt_milestones WHERE long_term_id = ? AND title = ? AND reporting_objective = ? ORDER BY created_at DESC LIMIT 1').get(id, input.title, input.objective) as Row | undefined
      if (prior && (status === 'superseded' || status === 'cancelled')) {
        this.db.prepare('UPDATE lt_milestones SET status = ?, updated_at = ? WHERE id = ?').run(status, this.now(), String(prior['id']))
        this.note('milestone.updated', { id: prior['id'], status })
        return { id: String(prior['id']), duplicate: false, notified: Number(prior['notified']) === 1 }
      }
    }
    if (status === 'reached') {
      const prior = this.db.prepare(`SELECT id, notified FROM lt_milestones WHERE long_term_id = ? AND title = ? AND reporting_objective = ? AND status = 'reached'`).get(id, input.title, input.objective) as Row | undefined
      if (prior) return { id: String(prior['id']), duplicate: true, notified: Number(prior['notified']) === 1 }
    }
    const milestoneId = this.nid('M-', 'milestone')
    const trace = this.traceSpan(id)
    this.db.prepare(`INSERT INTO lt_milestones(id, long_term_id, title, reporting_objective, criteria, status, report_json, notified, delivery, created_at, updated_at, trace_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?)`).run(
      milestoneId, id, input.title, input.objective, input.criteria, status, JSON.stringify({ body: input.body, taskIds: input.taskIds }),
      this.now(), this.now(), JSON.stringify(trace),
    )
    if (status !== 'reached') {
      this.note('milestone.recorded', { id: milestoneId, title: input.title, status })
      return { id: milestoneId, duplicate: false, notified: false }
    }
    const receipt = await this.sendMilestone(id, milestoneId, input.body)
    this.writeNotice(id, milestoneId, input.body)
    this.db.prepare('UPDATE lt_milestones SET notified = ?, delivery = ?, updated_at = ? WHERE id = ?').run(
      receipt.ok ? 1 : 0, receipt.channel, this.now(), milestoneId,
    )
    this.note('milestone.reported', { id: milestoneId, title: input.title, notified: receipt.ok, channel: receipt.channel })
    return { id: milestoneId, duplicate: false, notified: receipt.ok }
  }

  async redeliver(id: string, milestoneId: string): Promise<{ id: string, notified: boolean, channel: string }> {
    const row = this.db.prepare('SELECT * FROM lt_milestones WHERE id = ? AND long_term_id = ?').get(milestoneId, id) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `里程碑 ${milestoneId} 不存在`)
    if (String(this.goal(id)['status']) === 'cancelled') return { id: milestoneId, notified: Number(row['notified']) === 1, channel: 'stopped' }
    if (Number(row['notified']) === 1) return { id: milestoneId, notified: true, channel: String(row['delivery'] ?? 'already-delivered') }
    if (String(row['status']) !== 'reached') return { id: milestoneId, notified: false, channel: 'not-reached' }
    const report = JSON.parse(String(row['report_json'] ?? '{}')) as { body?: string }
    const receipt = await this.sendMilestone(id, milestoneId, String(report.body ?? ''))
    const notified = receipt.ok || Number(row['notified']) === 1
    this.db.prepare('UPDATE lt_milestones SET notified = ?, delivery = ?, updated_at = ? WHERE id = ?').run(
      notified ? 1 : 0, receipt.channel, this.now(), milestoneId,
    )
    return { id: milestoneId, notified, channel: receipt.channel }
  }

  private async sendMilestone(goalId: string, milestoneId: string, body: string): Promise<{ ok: boolean, channel: string }> {
    if (String(this.goal(goalId)['status']) === 'cancelled') return { ok: false, channel: 'stopped' }
    if (!this.deliverNotice) return { ok: false, channel: 'not-delivered' }
    return this.deliverNotice(goalId, milestoneId, body)
  }

  private traceSpan(goalId: string): { sessionId: string | null, fromRun: string | null, toRun: string | null, fromSeq: number | null, toSeq: number | null } {
    const last = this.db.prepare(`SELECT id, session_id, trace_json FROM lt_runs WHERE long_term_id = ? AND role = 'owner' ORDER BY started_at DESC LIMIT 1`).get(goalId) as Row | undefined
    const parsed = last?.['trace_json'] ? JSON.parse(String(last['trace_json'])) as { fromSeq?: number, toSeq?: number, sessionId?: string } : {}
    return {
      sessionId: parsed.sessionId ?? (last?.['session_id'] ? String(last['session_id']) : null),
      fromRun: last ? String(last['id']) : null,
      toRun: last ? String(last['id']) : null,
      fromSeq: parsed.fromSeq ?? null,
      toSeq: parsed.toSeq ?? null,
    }
  }

  assertOwner(id: string, sessionId: string): void {
    this.requireOwner(id, sessionId)
    this.requireActive(id)
  }

  private writeNotice(goalId: string, milestoneId: string, body: string): { ok: boolean, channel: string } {
    try {
      const dir = join(String(this.goal(goalId)['workspace']), '.longterm', 'notifications')
      mkdirSync(dir, { recursive: true })
      const path = join(dir, `${milestoneId}.md`)
      writeFileSync(path, body)
      if (!existsSync(path) || readFileSync(path, 'utf8') !== body) return { ok: false, channel: 'workspace-file' }
      return { ok: true, channel: 'workspace-file' }
    } catch {
      return { ok: false, channel: 'workspace-file' }
    }
  }

  recover(goalId?: string): { orphaned: string[], commands: string[] } {
    const active = new Set(this.activeGoalIds())
    if (goalId) {
      if (!active.has(goalId)) this.db.prepare('DELETE FROM lt_leases WHERE long_term_id = ?').run(goalId)
    } else {
      const leases = this.db.prepare('SELECT long_term_id FROM lt_leases').all() as Row[]
      for (const lease of leases) {
        const id = String(lease['long_term_id'])
        if (!active.has(id)) this.db.prepare('DELETE FROM lt_leases WHERE long_term_id = ?').run(id)
      }
    }
    const orphaned: string[] = []
    if (goalId && active.has(goalId)) return { orphaned, commands: [] }
    const running = (goalId
      ? this.db.prepare(`SELECT a.* FROM lt_attempts a JOIN lt_task_meta m ON m.task_id = a.task_id WHERE a.status = 'running' AND m.long_term_id = ?`).all(goalId)
      : this.db.prepare(`SELECT * FROM lt_attempts WHERE status = 'running'`).all()) as Row[]
    for (const attempt of running) {
      const task = this.provider.getTask(String(attempt['task_id']))
      const meta = this.meta(task.id)
      this.enqueue(String(meta['long_term_id']), 'task.orphaned', { taskId: task.id, attemptId: attempt['id'], submissionId: attempt['submission_id'] ?? null }, `orphan:${String(attempt['id'])}`)
      if (task.status === 'canceled' || task.status === 'done' || task.status === 'blocked' || String(attempt['role']) === 'reviewer') {
        this.db.prepare('UPDATE lt_attempts SET status = \'orphaned\', ended_at = ? WHERE id = ? AND ended_at IS NULL').run(this.now(), String(attempt['id']))
      }
      if (String(attempt['role']) === 'executor' && attempt['submission_id'] && task.status === 'in_progress') {
        // The commit is on record but the turn never reached a successful end.
        // The same attempt is recovered so the role can close the turn out; the
        // delivered work is not redone and the rework budget is not consumed.
        this.db.prepare(`UPDATE lt_attempts SET status = 'needs_recovery', ended_at = NULL WHERE id = ?`).run(String(attempt['id']))
      }
      if (String(attempt['role']) === 'executor' && !attempt['submission_id'] && task.status === 'in_progress') {
        this.db.prepare('UPDATE lt_attempts SET status = \'orphaned\', ended_at = ? WHERE id = ?').run(this.now(), String(attempt['id']))
        const actor = { kind: 'agent' as const, actorId: String(attempt['session_id']), sessionId: String(attempt['session_id']), agentId: String(attempt['session_id']) }
        try {
          this.provider.releaseClaim(task.id, task.version, '执行进程消失，同一任务回到待执行', actor)
        } catch {
          try { this.provider.block(task.id, task.version, '执行进程消失且没有提交', actor) } catch { /* claim may already be gone */ }
        }
      }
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

  inspectTask(id: string, taskId: string): unknown {
    if (String(this.meta(taskId)['long_term_id']) !== id) throw new LoopError('AUTH', '任务不属于这个目标')
    return this.taskView(this.provider.getTask(taskId))
  }

  view(id: string): unknown {
    const goal = this.goal(id)
    const map = this.mapOf(id)
    const tasks = this.tasks(id).map(task => this.taskView(task))
    const frontier = tasks.filter(task => task.phase === 'ready' || (task.phase === 'backlog' && task.blockers.length === 0 && !task.skillBlock))
    const inProgress = ['completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status'])) ? [] : tasks.filter(task => !['accepted', 'cancelled'].includes(String(task.phase)) && (['executing', 'revising', 'reviewing'].includes(String(task.phase)) || (map.selectedTaskIds ?? []).includes(String(task.id))))
    const runs = this.db.prepare('SELECT * FROM lt_runs WHERE long_term_id = ? ORDER BY started_at').all(id) as Row[]
    const milestones = this.db.prepare('SELECT * FROM lt_milestones WHERE long_term_id = ? ORDER BY created_at').all(id) as Row[]
    const mapHistory = this.db.prepare('SELECT revision, patch_json, created_at FROM lt_map_revisions WHERE long_term_id = ? ORDER BY revision').all(id) as Row[]
    const decisionHistory = this.db.prepare('SELECT task_id, title, answer, superseded, revision, created_at FROM lt_decision_history WHERE long_term_id = ? ORDER BY id').all(id) as Row[]
    const wait = goal['wait_json'] ? JSON.parse(String(goal['wait_json'])) as { at: number, reason: string } : null
    return {
      id,
      title: goal['title'],
      goal: goal['goal'],
      createdBy: goal['created_by'],
      status: goal['status'],
      outcome: this.goalOutcome(id),
      workspace: goal['workspace'],
      pinnedAt: goal['pinned_at'] == null ? null : Number(goal['pinned_at']),
      archivedAt: goal['archived_at'] == null ? null : Number(goal['archived_at']),
      pause: goal['pause_json'] ? JSON.parse(String(goal['pause_json'])) : null,
      ownerSessionId: goal['owner_session_id'],
      dshSessionId: goal['dsh_session_id'] ?? null,
      dshJobId: goal['dsh_job_id'] ?? null,
      dshScheduleId: goal['dsh_schedule_id'] ?? null,
      epoch: goal['execution_epoch'],
      mapRevision: goal['map_revision'],
      modelCalls: goal['model_calls'],
      modelRoute: this.mandate(id).modelRoute,
      skills: listSkills(),
      budget: this.mandate(id),
      callsLeft: this.callsLeft(id),
      reserved: this.reserved.get(id) ?? 0,
      wait,
      finalReport: goal['final_report'],
      finishReason: goal['finish_reason'] ?? null,
      contract: goal['contract_json'] ? JSON.parse(String(goal['contract_json'])) : null,
      requirementContext: this.requirementContext(id),
      contractHistory: (this.db.prepare('SELECT version, contract_json, authorized_by, reason, created_at FROM lt_goal_contract_versions WHERE long_term_id = ? ORDER BY version').all(id) as Row[]).map(row => ({ version: row['version'], contract: JSON.parse(String(row['contract_json'])), authorizedBy: row['authorized_by'], reason: row['reason'], createdAt: row['created_at'] })),
      acceptanceProblems: this.completionProblems(id, String(goal['final_report'] ?? '')),
      criterionEvidence: goal['contract_json'] ? Object.fromEntries((JSON.parse(String(goal['contract_json'])) as GoalContract).criteria.map(criterion => [criterion.id, this.criterionEvidence(id, criterion.id)])) : {},
      map,
      mapHistory: mapHistory.map(row => ({ revision: row['revision'], at: row['created_at'], patch: JSON.parse(String(row['patch_json'])) })),
      decisionHistory: decisionHistory.map(row => ({
        taskId: row['task_id'], title: row['title'], answer: row['answer'], superseded: Number(row['superseded']) === 1, revision: row['revision'], at: row['created_at'],
      })),
      frontier: frontier.map(task => ({ id: task.id, identifier: task.identifier, title: task.title })),
      inProgress: inProgress.map(task => ({ id: task.id, identifier: task.identifier, title: task.title, phase: task.phase })),
      milestones: milestones.map(row => ({
        id: row['id'], title: row['title'], status: row['status'], criteria: row['criteria'],
        objective: row['reporting_objective'], report: row['report_json'] ? JSON.parse(String(row['report_json'])) : null,
        notified: Number(row['notified']) === 1, delivery: row['delivery'] ?? null, createdAt: row['created_at'], updatedAt: row['updated_at'],
        trace: row['trace_json'] ? JSON.parse(String(row['trace_json'])) : null,
      })),
      runs: runs.map(row => ({
        id: row['id'], role: row['role'], taskId: row['task_id'], sessionId: row['session_id'], model: row['model_route'],
        state: row['state'], startedAt: row['started_at'], endedAt: row['ended_at'], lastEvent: row['last_event'], error: row['error'],
        promptSha: row['prompt_sha'] ?? null, outputExcerpt: row['output_excerpt'] ?? null, tools: row['tool_json'] ? JSON.parse(String(row['tool_json'])) : [],
        trace: row['trace_json'] ? JSON.parse(String(row['trace_json'])) : null,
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
    const upstream = (this.db.prepare('SELECT depends_on FROM lt_deps WHERE task_id = ?').all(task.id) as Row[]).map(row => {
      const source = this.provider.getTask(String(row['depends_on']))
      return { id: source.id, identifier: source.identifier, title: source.title, status: source.status }
    })
    const attempts = this.db.prepare('SELECT * FROM lt_attempts WHERE task_id = ? ORDER BY started_at').all(task.id) as Row[]
    const submissions = this.db.prepare('SELECT * FROM lt_submissions WHERE task_id = ? ORDER BY created_at').all(task.id) as Row[]
    const reviews = this.db.prepare('SELECT * FROM lt_reviews WHERE task_id = ? ORDER BY created_at').all(task.id) as Row[]
    const evaluation = this.db.prepare('SELECT * FROM lt_evaluations WHERE task_id = ?').get(task.id) as Row | undefined
    const detail = this.provider.getTaskDetail(task.id, { activityLimit: 30 })
    const executorAttempts = attempts.filter(item => item['role'] === 'executor')
    const routeValid = task.status === 'done' ? !this.basisStale(task.id) : null
    const workspace = String(this.goal(String(meta['long_term_id']))['workspace'])
    const executorSpec = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const artifacts = (executorSpec.outputContract.requiredArtifacts ?? []).filter(name => name !== 'submission.json').map(name => ({
      name,
      path: join(workspace, name),
      present: existsSync(join(workspace, name)),
    }))
    let phase = 'backlog'
    if (task.status === 'done') phase = 'accepted'
    else if (task.status === 'canceled') phase = 'cancelled'
    else if (task.status === 'blocked' || (task.status === 'in_review' && reviews.some(review => review['verdict'] === 'BLOCKED' && Number(review['applied']) === 1)) || (blockers.length > 0 && task.status !== 'in_progress' && task.status !== 'in_review')) phase = 'blocked'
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
      requirementContext: this.requirementContext(String(meta['long_term_id']), task.id),
      priority: task.priority,
      version: task.version,
      attemptBudget: meta['attempt_budget'],
      attemptCount: executorAttempts.length,
      contractVersion: meta['contract_version'],
      skillBlock: meta['skill_block'],
      routeValid,
      artifacts,
      executor: JSON.parse(String(meta['executor_json'])),
      reviewer: JSON.parse(String(meta['reviewer_json'])),
      blockers,
      upstream,
      sources: (this.mapOf(String(meta['long_term_id'])).links ?? []).filter(link => link.toId === task.id).map(link => ({
        id: link.fromId, reason: link.reason, blocks: link.blocks,
      })),
      blocking: blocking.map(item => item.targetTaskId),
      metrics: meta['metrics_json'] ? JSON.parse(String(meta['metrics_json'])) as unknown[] : null,
      metricsConflict: this.contractView(task.id).conflict,
      userPaused: Number(meta['user_paused'] ?? 0) === 1,
      verificationPlan: meta['verification_plan'] ? String(meta['verification_plan']) : null,
      runs: (this.db.prepare('SELECT id, role, attempt_id, state, error, model_route, session_id FROM lt_runs WHERE task_id = ? ORDER BY started_at').all(task.id) as Row[]).map(row => ({
        id: row['id'], role: row['role'], attemptId: row['attempt_id'], state: row['state'], error: row['error'], model: row['model_route'], sessionId: row['session_id'],
      })),
      attempts: attempts.map(row => ({
        id: row['id'], n: row['n'], role: row['role'], sessionId: row['session_id'], status: row['status'],
        modelRoute: row['model_route'], skills: JSON.parse(String(row['skills_json'])), submissionId: row['submission_id'],
        cursorChatId: row['cursor_chat_id'] ?? null, recoveryCount: Number(row['recovery_count'] ?? 0),
      })),
      submissions: submissions.map(row => {
        const body = JSON.parse(String(row['body_json'])) as Record<string, unknown>
        const stamps = row['evidence_json'] ? JSON.parse(String(row['evidence_json'])) as Record<string, string> : {}
        const attemptDir = this.attemptDir(workspace, String(row['attempt_id']))
        return { id: row['id'], attemptId: row['attempt_id'], body, epoch: row['execution_epoch'], contractOk: Number(row['contract_ok'] ?? 1) === 1, drift: this.evidenceDrift(row, workspace), artifacts: Object.keys(stamps).map(name => ({ name, path: this.locateArtifact(workspace, attemptDir, name, body).path ?? null })) }
      }),
      reviews: reviews.map(row => ({
        id: row['id'], submissionId: row['submission_id'], verdict: row['verdict'], score: row['score'],
        defects: JSON.parse(String(row['defects_json'])), evidence: JSON.parse(String(row['evidence_json'])),
        verification: row['verification_json'] ? JSON.parse(String(row['verification_json'])) : [],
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

  submission(id: string): Row {
    const row = this.db.prepare('SELECT * FROM lt_submissions WHERE id = ?').get(id) as Row | undefined
    if (!row) throw new LoopError('NOT_FOUND', `submission ${id} 不存在`)
    return row
  }

  private attemptCount(taskId: string, role: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = ?').get(taskId, role) as Row
    return Number(row['n'])
  }

  private attemptDir(workspace: string, attemptId: string): string {
    return join(workspace, '.longterm', 'attempts', attemptId)
  }

  private contractViolations(workspace: string, attemptDir: string, contract: RoleSpec['outputContract'], body: unknown): string[] {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return ['提交不是对象']
    const record = body as Record<string, unknown>
    if (Object.keys(record).length === 0) return ['提交是空对象']
    const violations: string[] = []
    const fields = record['fields'] !== null && typeof record['fields'] === 'object' && !Array.isArray(record['fields'])
      ? record['fields'] as Record<string, unknown>
      : record
    for (const name of contract.requiredFields ?? []) {
      const value = fields[name]
      if (value === undefined || value === null || value === '') violations.push(`缺少字段 ${name}`)
    }
    for (const name of submissionArtifactNames(contract, record)) {
      const located = this.locateArtifact(workspace, attemptDir, name, record)
      if (!located.ok) violations.push(located.detail)
      else if (located.path && statSync(located.path).isDirectory()) violations.push(`产物 ${name} 是目录，不能当作完整证据，请写明具体文件`)
      else if (located.path && !readableFile(located.path)) violations.push(`产物 ${name} 无法读取，不能当作证据`)
    }
    return violations
  }

  private evidenceMap(workspace: string, attemptDir: string, contract: RoleSpec['outputContract'], body: unknown): Record<string, string> {
    const record = body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
    const evidence: Record<string, string> = {}
    for (const name of submissionArtifactNames(contract, record)) {
      const located = this.locateArtifact(workspace, attemptDir, name, record)
      if (located.ok && located.path && statSync(located.path).isFile() && readableFile(located.path)) {
        try { evidence[name] = evidenceStamp(located.path) } catch { evidence[name] = 'unreadable' }
      }
    }
    return evidence
  }

  private submissionDrift(submission: Row, meta: Row, goal: Row): string[] {
    const problems = this.evidenceDrift(submission, String(goal['workspace']))
    if (Number(submission['contract_version']) !== Number(meta['contract_version'])) problems.push('正式提交绑定的任务合同已变更')
    if (Number(submission['execution_epoch']) !== Number(goal['execution_epoch'])) problems.push('正式提交绑定的执行纪元已变更')
    return problems
  }

  private evidenceDrift(submission: Row, workspace: string): string[] {
    if (!submission['evidence_json']) return []
    const stored = JSON.parse(String(submission['evidence_json'])) as Record<string, string>
    const attemptDir = this.attemptDir(workspace, String(submission['attempt_id']))
    const body = JSON.parse(String(submission['body_json'])) as Record<string, unknown>
    const drifted: string[] = []
    for (const [name, stamp] of Object.entries(stored)) {
      const located = this.locateArtifact(workspace, attemptDir, name, body)
      try {
        if (located.ok && located.path && evidenceStamp(located.path) === stamp) continue
      } catch { /* missing or unreadable artifact */ }
      drifted.push(`产物已变化 ${name}`)
    }
    return drifted
  }

  private locateArtifact(workspace: string, attemptDir: string, name: string, record: Record<string, unknown>): { ok: boolean, detail: string, path?: string } {
    if (name.includes('\0') || name.split(/[\\/]/).includes('..') || isAbsolute(name)) return { ok: false, detail: `产物不存在或不在工作区 ${name}` }
    // The schema puts the artifact path under artifacts. Bodies written before
    // the schema named it at the top level; that history stays readable.
    const declared = record['artifacts'] !== null && typeof record['artifacts'] === 'object' && !Array.isArray(record['artifacts'])
      ? (record['artifacts'] as Record<string, unknown>)[name]
      : undefined
    const claimed = typeof declared === 'string' ? declared : (typeof record[name] === 'string' ? String(record[name]) : '')
    if (claimed.includes('\0') || claimed.split(/[\\/]/).includes('..')) return { ok: false, detail: `产物不存在或不在工作区 ${name}` }
    const root = existsSync(workspace) ? realpathSync(workspace) : workspace
    const candidate = claimed
      ? (isAbsolute(claimed) ? claimed : join(root, claimed))
      : (existsSync(join(attemptDir, name)) ? join(attemptDir, name) : join(root, name))
    if (!existsSync(candidate)) return { ok: false, detail: `产物不存在或不在工作区 ${name}` }
    let resolved = candidate
    try { resolved = realpathSync(candidate) } catch { return { ok: false, detail: `产物不存在或不在工作区 ${name}` } }
    if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) return { ok: false, detail: `产物不存在或不在工作区 ${name}` }
    return { ok: true, detail: name, path: resolved }
  }

  private requireOwner(id: string, sessionId: string): void {
    const goal = this.goal(id)
    if (sessionId === String(goal['owner_session_id']) || (goal['dsh_session_id'] && sessionId === String(goal['dsh_session_id']))) return
    throw new LoopError('AUTH', '只有 Long term owner 可以改路线或创建任务')
  }

  private requireOwnerOrHuman(id: string, sessionId: string): void {
    const goal = this.goal(id)
    if (sessionId === String(goal['owner_session_id']) || sessionId === String(goal['created_by']) || (goal['dsh_session_id'] && sessionId === String(goal['dsh_session_id']))) return
    throw new LoopError('AUTH', '无权停止这个目标')
  }

  private requireActive(id: string): void {
    const status = String(this.goal(id)['status'])
    if (status === 'paused') throw new LoopError('PAUSED', '目标已暂停，不再派发')
    if (status === 'cancelled' || status === 'completed' || status === 'exhausted' || status === 'failed') {
      throw new LoopError('STOPPED', `目标状态 ${status}，不再派发`)
    }
  }

  private roleSpec(role: 'executor' | 'reviewer', input: RoleInput | undefined, route: string): RoleSpec {
    if (input?.modelRoute !== undefined && !input.modelRoute.trim()) throw new LoopError('ROUTE', '模型路由不能为空')
    return {
      ...input,
      role: input?.role?.trim() || role,
      instruction: input?.instruction?.trim() || (role === 'executor' ? '按任务目标完成并提交结果。' : '独立核对提交是否满足任务目标。'),
      skills: input?.skills ?? [role === 'executor' ? 'investigate' : 'independent-review'],
      inputRefs: input?.inputRefs ?? [role === 'executor' ? 'workspace' : 'submission'],
      outputContract: input?.outputContract ?? {},
      modelRoute: input?.modelRoute?.trim() ?? route,
    }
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

function readableFile(path: string): boolean {
  try {
    const fd = openSync(path, 'r')
    closeSync(fd)
    return true
  } catch {
    return false
  }
}

function evidenceStamp(path: string): string {
  const info = statSync(path)
  if (info.isDirectory()) return directoryStamp(path)
  return `file:${fileHash(path)}:${info.size}`
}

function fileHash(path: string): string {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(1024 * 1024)
    let read = 0
    while ((read = readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, read))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

function directoryStamp(path: string): string {
  const names = readdirSync(path).sort().slice(0, 200)
  const hash = createHash('sha256')
  hash.update(String(names.length))
  for (const name of names) {
    const child = join(path, name)
    const info = lstatSync(child)
    if (info.isSymbolicLink()) hash.update(`${name}:link`)
    else if (info.isDirectory()) hash.update(`${name}:dir`)
    else hash.update(`${name}:${fileHash(child)}:${info.size}`)
  }
  return `dir:${hash.digest('hex')}:files=${names.length}`
}


const verifySkip = new Set(['.git', '.longterm'])

/** Copy a workspace so a verification command cannot change the real files. */
function copyWorkspace(source: string, target: string): void {
  for (const name of readdirSync(source)) {
    if (verifySkip.has(name)) continue
    const from = join(source, name)
    const to = join(target, name)
    const info = statSync(from)
    if (info.isDirectory()) {
      mkdirSync(to, { recursive: true })
      copyWorkspace(from, to)
    } else if (info.isFile()) {
      cpSync(from, to, { dereference: true })
    }
  }
}

/** Run one command in the copy, without a shell, and collect its output. */
function runVerification(command: string[], cwd: string, timeoutMs: number): Promise<{ exitCode: number | null, stdout: string, stderr: string, timedOut: boolean }> {
  return new Promise(resolve => {
    const child = spawn(command[0]!, command.slice(1), { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const cap = 20_000
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { if (stdout.length < cap) stdout += String(chunk) })
    child.stderr.on('data', chunk => { if (stderr.length < cap) stderr += String(chunk) })
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, Math.max(1000, timeoutMs))
    child.on('error', error => {
      clearTimeout(timer)
      resolve({ exitCode: null, stdout, stderr: stderr + String(error.message), timedOut })
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ exitCode: code, stdout, stderr, timedOut })
    })
  })
}

function submissionArtifactNames(contract: RoleSpec['outputContract'], body: Record<string, unknown>): string[] {
  const required = (contract.requiredArtifacts ?? []).filter(name => name !== 'submission.json')
  return [...new Set([...required, ...Object.keys((body['artifacts'] ?? {}) as Record<string, unknown>)])]
}
