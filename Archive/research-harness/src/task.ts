import type { Db } from './db.ts'
import { json, nextId, parse, txn } from './db.ts'
import { fail } from './errors.ts'

export const TASK_TYPES = ['Research', 'Investigation', 'Prototype', 'Task'] as const
export type TaskType = (typeof TASK_TYPES)[number]
export type TaskStatus = 'backlog' | 'ready' | 'executing' | 'reviewing' | 'paused' | 'done' | 'blocked' | 'failed' | 'cancelled'

export interface Criterion {
  id: string
  text: string
  dependsOn?: string[]
}

export interface ContractInput {
  objective: string
  motivation: string
  criteria: Criterion[]
}

export interface CreateTaskInput extends ContractInput {
  actorSessionId: string
  idempotencyKey?: string
  projectId?: string
  title: string
  type: string
  dependencies?: string[]
  attemptBudget?: number
  start?: boolean
  useCondition?: { taskId: string, relation: string } | null
  acceptanceTask?: boolean
  asks?: string
  purpose?: string
  skills?: string[]
}

export interface TerminalResult {
  id: string
  taskId: string
  projectId?: string
  outcome: 'completed' | 'blocked' | 'failed'
  summary: string
  artifacts: string[]
  evidence: string[]
  findings: string[]
  limitations: string[]
  unresolved: string[]
  scientificResult?: string
  acceptanceTask: boolean
  provisional: boolean
  useCondition: { taskId: string, relation: string } | null
  resourceUsage: Record<string, number>
}

type Hook = (result: TerminalResult) => void

interface TaskRow {
  id: string
  project_id: string | null
  title: string
  type: string
  status: TaskStatus
  attempt: number
  attempt_budget: number
  creator_session_id: string
  executor_session_id: string | null
  reviewer_session_id: string | null
  round_generation: number
  contract_revision_id: string | null
  pending_contract_revision_id: string | null
  current_submission_id: string | null
  dependencies_json: string
  start_permission: number
  block_reason: string | null
  close_reason: string | null
  use_condition_json: string | null
  acceptance_task: number
  asks: string | null
  purpose: string | null
  feedback: string | null
  needs_creator: number
  skills_json: string
  resource_usage_json: string
  created_at: number
  updated_at: number
}

export class TaskService {
  private hooks: Hook[] = []
  private heldProjects = new Set<string>()
  private readonly db: Db
  private readonly now: () => number

  constructor(db: Db, now: () => number) {
    this.db = db
    this.now = now
    this.seedSkills()
  }

  onTerminal(hook: Hook): void {
    this.hooks.push(hook)
  }

  setProjectHold(projectId: string, hold: boolean): void {
    if (hold) this.heldProjects.add(projectId)
    else this.heldProjects.delete(projectId)
  }

  isHeld(projectId: string | null): boolean {
    return projectId != null && this.heldProjects.has(projectId)
  }

  registerSkill(type: string, skill: string): void {
    if (!TASK_TYPES.includes(type as TaskType)) fail('E1', `未知任务类型 ${type}`)
    this.db.prepare('INSERT OR IGNORE INTO task_skills(type, skill) VALUES (?, ?)').run(type, skill)
  }

  skillsFor(type: string): string[] {
    return (this.db.prepare('SELECT skill FROM task_skills WHERE type = ? ORDER BY skill').all(type) as { skill: string }[]).map(row => row.skill)
  }

  registerValidator(input: { id?: string, type?: string, criterionId?: string, name: string }): { id: string } {
    const id = input.id ?? nextId(this.db, 'validator', 'val-')
    this.db.prepare('INSERT INTO task_validators(id, type, criterion_id, name) VALUES (?, ?, ?, ?)').run(id, input.type ?? null, input.criterionId ?? null, input.name)
    return { id }
  }

  runValidators(submissionId: string): { criterionId: string, name: string, ok: boolean, evidence: string }[] {
    const submission = this.submission(submissionId)
    const task = this.must(submission.task_id)
    const contract = this.contract(submission.contract_revision_id)
    const criteria = parse<Criterion[]>(contract.criteria_json, [])
    const artifacts = parse<string[]>(submission.artifacts_json, [])
    const validators = this.db.prepare('SELECT * FROM task_validators').all() as { type: string | null, criterion_id: string | null, name: string }[]
    return criteria.map(criterion => {
      const matched = validators.filter(item => (item.criterion_id && item.criterion_id === criterion.id) || (item.type && item.type === task.type && !item.criterion_id))
      if (matched.length === 0) return { criterionId: criterion.id, name: '未注册验证器', ok: false, evidence: '' }
      const ok = artifacts.length > 0
      return { criterionId: criterion.id, name: matched.map(item => item.name).join(','), ok, evidence: ok ? artifacts.join(',') : '' }
    })
  }

  create(input: CreateTaskInput): { id: string, status: TaskStatus, contractRevisionId: string } {
    return txn(this.db, () => {
      if (input.idempotencyKey) {
        const prior = this.idempotent<{ id: string, status: TaskStatus, contractRevisionId: string }>(input.idempotencyKey)
        if (prior) return prior
      }
      this.assertContract(input)
      if (typeof input.title !== 'string' || !input.title.trim()) fail('E1', 'title 必须是非空字符串')
      if (!TASK_TYPES.includes(input.type as TaskType)) fail('E1', `未知任务类型 ${input.type}。可用 Research、Investigation、Prototype、Task。`)
      const asks = asksText((input as { asks?: unknown }).asks)
      const dependencies = input.dependencies ?? []
      for (const dependency of dependencies) {
        if (!this.row(dependency)) fail('E2', `依赖不存在 ${dependency}`)
      }
      const budget = input.attemptBudget ?? 3
      if (!Number.isInteger(budget) || budget < 1) fail('E1', '执行预算必须是正整数')
      const id = nextId(this.db, 'task', 'T-')
      const revisionId = nextId(this.db, 'contract', 'C-')
      const at = this.now()
      const start = input.start !== false && dependencies.every(dependency => this.must(dependency).status === 'done')
      const status: TaskStatus = start ? 'ready' : 'backlog'
      this.db.prepare(`INSERT INTO task_contract_revisions(id, task_id, revision, objective, motivation, criteria_json, status, created_at)
        VALUES (?, ?, 1, ?, ?, ?, 'current', ?)`).run(revisionId, id, input.objective.trim(), input.motivation.trim(), json(input.criteria), at)
      const skills = input.skills ?? this.skillsFor(input.type)
      this.db.prepare(`INSERT INTO tasks(id, project_id, title, type, status, attempt, attempt_budget, creator_session_id, executor_session_id, reviewer_session_id, round_generation, contract_revision_id, pending_contract_revision_id, current_submission_id, dependencies_json, start_permission, block_reason, close_reason, use_condition_json, acceptance_task, asks, purpose, feedback, needs_creator, skills_json, resource_usage_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, NULL, 1, ?, NULL, NULL, ?, ?, NULL, NULL, ?, ?, ?, ?, NULL, 0, ?, '{}', ?, ?)`).run(
        id, input.projectId ?? null, input.title.trim(), input.type, status, budget, input.actorSessionId, revisionId, json(dependencies), start ? 1 : 0, input.useCondition ? json(input.useCondition) : null, input.acceptanceTask ? 1 : 0, asks, typeof input.purpose === 'string' ? input.purpose : null, json(skills), at, at,
      )
      this.event(id, 'task.created', { id, status })
      const result = { id, status, contractRevisionId: revisionId }
      if (input.idempotencyKey) this.remember(input.idempotencyKey, result)
      return result
    })
  }

  update(input: { taskId: string, actorSessionId: string, role?: 'creator' | 'executor' | 'reviewer' } & ContractInput): { revisionId: string, revision: number, pending: boolean } {
    return txn(this.db, () => {
      const task = this.must(input.taskId)
      this.assertContract(input)
      if (input.role === 'executor' || input.actorSessionId === task.executor_session_id) fail('E3', '执行者不能修改合同')
      if (input.role === 'reviewer' || (task.reviewer_session_id && input.actorSessionId === task.reviewer_session_id)) fail('E4', '验收者不能把新要求写进合同')
      const current = this.contract(task.contract_revision_id!)
      const revision = Number(current.revision) + (task.pending_contract_revision_id ? 1 : 1)
      const revisionId = nextId(this.db, 'contract', 'C-')
      const pending = task.status === 'executing' || task.status === 'reviewing' || task.status === 'paused'
      this.db.prepare(`INSERT INTO task_contract_revisions(id, task_id, revision, objective, motivation, criteria_json, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(revisionId, task.id, revision, input.objective.trim(), input.motivation.trim(), json(input.criteria), pending ? 'pending' : 'current', this.now())
      if (pending) {
        this.db.prepare('UPDATE tasks SET pending_contract_revision_id = ?, updated_at = ? WHERE id = ?').run(revisionId, this.now(), task.id)
      } else {
        this.db.prepare(`UPDATE task_contract_revisions SET status = 'superseded' WHERE id = ?`).run(current.id)
        this.db.prepare('UPDATE tasks SET contract_revision_id = ?, updated_at = ? WHERE id = ?').run(revisionId, this.now(), task.id)
      }
      this.event(task.id, 'task.contract_revised', { revisionId, pending })
      return { revisionId, revision, pending }
    })
  }

  grantStart(taskId: string, allowed: boolean): { status: TaskStatus } {
    return txn(this.db, () => {
      const task = this.must(taskId)
      if (['done', 'cancelled', 'failed', 'executing', 'reviewing'].includes(task.status)) fail('E11', `当前状态 ${task.status} 不能改启动许可`)
      const ready = allowed && this.dependenciesDone(task) && !task.pending_contract_revision_id
      const status: TaskStatus = ready ? 'ready' : 'backlog'
      this.db.prepare('UPDATE tasks SET start_permission = ?, status = ?, updated_at = ? WHERE id = ?').run(allowed ? 1 : 0, status, this.now(), taskId)
      return { status }
    })
  }

  start(input: { taskId: string, actorSessionId: string }): { executorSessionId: string, roundGeneration: number, context: unknown } {
    return txn(this.db, () => {
      const existing = this.row(input.taskId)
      if (existing && this.isHeld(existing.project_id)) fail('E6', '项目已暂停或预算耗尽，不能领取')
      const changed = this.db.prepare(`UPDATE tasks SET status = 'executing', executor_session_id = ?, reviewer_session_id = NULL, attempt = CASE WHEN attempt = 0 THEN 1 ELSE attempt END, updated_at = ?
        WHERE id = ? AND status = 'ready'`).run(input.actorSessionId, this.now(), input.taskId)
      if (changed.changes === 0) {
        const task = this.must(input.taskId)
        if (task.status === 'executing' || task.status === 'reviewing') fail('E5', '任务已被领取')
        if (task.attempt >= task.attempt_budget && task.block_reason === 'budget') fail('E6', '执行预算已耗尽')
        if (this.isHeld(task.project_id)) fail('E6', '项目已暂停或预算耗尽，不能领取')
        if (!this.dependenciesDone(task) || task.start_permission !== 1) fail('E5', '依赖未完成或尚未获得启动许可')
        fail('E5', `状态 ${task.status} 不能领取`)
      }
      const task = this.must(input.taskId)
      if (task.attempt > task.attempt_budget) {
        this.block(task.id, 'budget', '执行预算已耗尽')
        fail('E6', '执行预算已耗尽')
      }
      this.event(task.id, 'task.started', { executorSessionId: input.actorSessionId, roundGeneration: task.round_generation })
      return { executorSessionId: input.actorSessionId, roundGeneration: task.round_generation, context: this.executionContext(task.id) }
    })
  }

  submit(input: { taskId: string, actorSessionId: string, roundGeneration: number, artifacts: string[], evidence?: string[], summary: string, findings?: string[], limitations?: string[], unresolved?: string[], resourceUsage?: Record<string, number> }): { submissionId: string } {
    return txn(this.db, () => {
      const task = this.must(input.taskId)
      if (task.status !== 'executing' || task.executor_session_id !== input.actorSessionId) fail('E7', '只有当前执行会话可以提交')
      if (input.roundGeneration !== task.round_generation) fail('E7', '这一轮已经失效')
      if (!Array.isArray(input.artifacts)) fail('E1', 'artifacts 必须是字符串数组，例如 ["artifact://log.json"]')
      const artifacts = input.artifacts.map((item, index) => {
        if (typeof item !== 'string') fail('E1', `artifacts[${index}] 必须是字符串，例如 "artifact://log.json"`)
        return item.trim()
      }).filter(Boolean)
      if (artifacts.length === 0) fail('E8', '产物引用无法定位')
      if (typeof input.summary !== 'string' || !input.summary.trim()) fail('E1', 'summary 必须是这一轮交付说明')
      const id = nextId(this.db, 'submission', 'S-')
      this.db.prepare(`INSERT INTO task_submissions(id, task_id, round_generation, contract_revision_id, artifacts_json, evidence_json, summary, limitations_json, unresolved_json, findings_json, resource_usage_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, task.id, task.round_generation, task.contract_revision_id, json(artifacts), json(input.evidence ?? []), input.summary.trim(), json(input.limitations ?? []), json(input.unresolved ?? []), json(input.findings ?? []), json(input.resourceUsage ?? {}), this.now())
      this.db.prepare(`UPDATE tasks SET status = 'reviewing', current_submission_id = ?, resource_usage_json = ?, updated_at = ? WHERE id = ?`).run(id, json(input.resourceUsage ?? {}), this.now(), task.id)
      this.event(task.id, 'task.submitted', { submissionId: id, contractRevisionId: task.contract_revision_id })
      return { submissionId: id }
    })
  }

  review(input: { taskId: string, actorSessionId: string, submissionId: string, checks: { criterionId: string, verdict: 'PASS' | 'FAIL' | 'PENDING', evidence?: string, finding?: string, method?: string }[], verdict: 'PASS' | 'REVISE' | 'BLOCKED', overrideReason?: string, scientificResult?: 'pass' | 'insufficient' | 'negated', newCriteria?: Criterion[] }): { reviewId: string, status: TaskStatus, resumedExecutorSessionId?: string } {
    return txn(this.db, () => {
      const task = this.must(input.taskId)
      if (input.newCriteria && input.newCriteria.length > 0) fail('E4', '验收意见不能变成新的合同要求')
      if (task.executor_session_id === input.actorSessionId) fail('E11', '执行会话不能验收自己的提交')
      if (task.status !== 'reviewing' || task.current_submission_id !== input.submissionId) fail('E9', '验收没有对着当前提交')
      const submission = this.submission(input.submissionId)
      if (submission.contract_revision_id !== task.contract_revision_id) fail('E13', '验收仍绑定提交上的合同修订')
      const contract = this.contract(submission.contract_revision_id)
      const criteria = parse<Criterion[]>(contract.criteria_json, [])
      if (!Array.isArray(input.checks)) fail('E1', 'checks 必须是数组。最小示例：checks:[{criterionId:"c1", verdict:"PASS", evidence:"核对过哪一页、看到了什么"}]')
      const checksInput = input.checks.map(check => ({ ...check, verdict: normalizeVerdict(check.verdict, ['PASS', 'FAIL', 'PENDING'], 'checks.verdict') as 'PASS' | 'FAIL' | 'PENDING' }))
      const byId = new Map(checksInput.map(check => [check.criterionId, check]))
      if (criteria.some(criterion => !byId.has(criterion.id)) || input.checks.length !== criteria.length) fail('E10', '必须逐项给出结论')
      const checks = criteria.map(criterion => {
        const check = byId.get(criterion.id)!
        const dependencyFailed = (criterion.dependsOn ?? []).some(dependency => byId.get(dependency)?.verdict === 'FAIL')
        if (dependencyFailed && check.verdict === 'PASS' && !input.overrideReason) return { ...check, verdict: 'PENDING' as const, finding: check.finding ?? '依赖项失败，这条通过失去依据，需要重核' }
        return check
      })
      let verdict = normalizeVerdict(input.verdict, ['PASS', 'REVISE', 'BLOCKED'], 'verdict') as 'PASS' | 'REVISE' | 'BLOCKED'
      if (input.overrideReason != null && typeof input.overrideReason !== 'string') fail('E1', 'overrideReason 必须是字符串')
      if (!input.overrideReason) {
        if (checks.some(check => check.verdict === 'FAIL' || check.verdict === 'PENDING') && verdict === 'PASS') verdict = 'REVISE'
        if (verdict === 'PASS' && checks.some(check => check.verdict !== 'PASS' || typeof check.evidence !== 'string' || !check.evidence.trim())) fail('E10', 'PASS 的 evidence 必须是说明这条标准如何被核对的文字，不是证据编号。示例：evidence:"打开了官方页，标题与条目一致"')
      } else if (!input.overrideReason.trim()) fail('E10', '人工覆盖必须写下原因')
      if (task.acceptance_task && verdict === 'PASS' && !input.scientificResult) fail('E10', '科研验收要同时给出成果结论')
      const reviewId = nextId(this.db, 'review', 'R-')
      this.db.prepare(`INSERT INTO task_reviews(id, submission_id, contract_revision_id, checks_json, verdict, override_reason, scientific_result, reviewer_session_id, task_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(reviewId, submission.id, submission.contract_revision_id, json(checks), verdict, input.overrideReason ?? null, input.scientificResult ?? null, input.actorSessionId, task.id, this.now())
      this.db.prepare('UPDATE tasks SET reviewer_session_id = ?, updated_at = ? WHERE id = ?').run(input.actorSessionId, this.now(), task.id)
      if (verdict === 'REVISE') {
        if (task.attempt >= task.attempt_budget) {
          this.block(task.id, 'budget', '执行预算已耗尽')
          this.publishTerminal(task, 'blocked', '执行预算已耗尽', submission, input.scientificResult, false)
          return { reviewId, status: 'blocked' as const }
        }
        const feedback = checks.filter(check => check.verdict !== 'PASS').map(check => check.finding ?? check.criterionId).join('\n')
        this.db.prepare(`UPDATE tasks SET status = 'executing', attempt = attempt + 1, current_submission_id = NULL, feedback = ?, updated_at = ? WHERE id = ?`).run(feedback, this.now(), task.id)
        this.event(task.id, 'task.revised', { reviewId, executorSessionId: task.executor_session_id })
        return { reviewId, status: 'executing' as const, resumedExecutorSessionId: task.executor_session_id ?? undefined }
      }
      if (verdict === 'BLOCKED') {
        this.block(task.id, 'contract', '合同盖不住要问的问题，已退回创建会话')
        this.publishTerminal(task, 'blocked', '合同退回创建会话', submission, input.scientificResult, false)
        return { reviewId, status: 'blocked' as const }
      }
      if (task.pending_contract_revision_id) {
        this.activatePending(task)
        this.publishTerminal(task, 'completed', input.overrideReason ? `人工覆盖：${input.overrideReason}` : '旧合同已通过，但新合同尚未验收', submission, input.scientificResult, true)
        const next = this.must(task.id)
        return { reviewId, status: next.status }
      }
      this.db.prepare(`UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?`).run(this.now(), task.id)
      this.publishTerminal(task, 'completed', input.overrideReason ? `人工覆盖：${input.overrideReason}` : submission.summary, submission, input.scientificResult, false)
      this.event(task.id, 'task.completed', { reviewId, scientificResult: input.scientificResult ?? null })
      return { reviewId, status: 'done' as const }
    })
  }

  control(input: { taskId: string, actorSessionId: string, action: 'pause' | 'resume' | 'cancel' | 'reopen', reason: string, role?: 'executor' | 'reviewer' | 'creator' | 'wayfinder' }): { status: TaskStatus, idempotent?: boolean } {
    return txn(this.db, () => {
      const task = this.must(input.taskId)
      if (input.role === 'executor' || input.role === 'reviewer') fail('E11', '执行者和验收者不能控制任务')
      if (input.actorSessionId === task.executor_session_id || (task.reviewer_session_id && input.actorSessionId === task.reviewer_session_id)) fail('E11', '执行会话和验收会话不能控制任务')
      if (!input.reason.trim()) fail('E7', '控制动作必须写明原因')
      if (input.action === 'cancel' && task.status === 'cancelled') {
        this.event(task.id, 'task.cancelled', { idempotent: true })
        return { status: 'cancelled' as const, idempotent: true }
      }
      if (input.action === 'pause') {
        if (task.status !== 'executing' && task.status !== 'reviewing') fail('E11', `状态 ${task.status} 不能暂停`)
        this.db.prepare(`UPDATE tasks SET status = 'paused', close_reason = ?, updated_at = ? WHERE id = ?`).run(input.reason, this.now(), task.id)
        this.event(task.id, 'task.paused', { from: task.status })
        return { status: 'paused' as const }
      }
      if (input.action === 'resume') {
        if (task.status !== 'paused') fail('E11', '只有暂停的任务可以恢复')
        const status: TaskStatus = task.current_submission_id ? 'reviewing' : 'executing'
        this.db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?').run(status, this.now(), task.id)
        this.event(task.id, 'task.resumed', { status })
        return { status }
      }
      if (input.action === 'cancel') {
        this.db.prepare(`UPDATE tasks SET status = 'cancelled', round_generation = round_generation + 1, close_reason = ?, current_submission_id = NULL, updated_at = ? WHERE id = ?`).run(input.reason, this.now(), task.id)
        this.event(task.id, 'task.cancelled', { reason: input.reason })
        return { status: 'cancelled' as const }
      }
      if (!['done', 'blocked', 'failed', 'cancelled'].includes(task.status)) fail('E11', '只有终态任务可以重开')
      this.db.prepare(`UPDATE task_results SET superseded = 1 WHERE task_id = ? AND superseded = 0`).run(task.id)
      const status: TaskStatus = task.start_permission && this.dependenciesDone(task) ? 'ready' : 'backlog'
      this.db.prepare(`UPDATE tasks SET status = ?, round_generation = round_generation + 1, attempt = 0, executor_session_id = NULL, reviewer_session_id = NULL, current_submission_id = NULL, block_reason = NULL, feedback = NULL, needs_creator = 0, updated_at = ? WHERE id = ?`).run(status, this.now(), task.id)
      this.event(task.id, 'task.reopened', { status })
      return { status }
    })
  }

  markUnrecoverable(input: { taskId: string, actorSessionId: string }): { status: TaskStatus } {
    return txn(this.db, () => {
      const task = this.must(input.taskId)
      if (input.actorSessionId !== task.creator_session_id) fail('E11', '只有创建会话可以确认执行会话无法恢复')
      if (task.status !== 'executing') fail('E11', '只有执行中的任务可以标成无法恢复')
      this.db.prepare(`UPDATE tasks SET status = 'failed', needs_creator = 1, block_reason = 'session', updated_at = ? WHERE id = ?`).run(this.now(), task.id)
      this.event(task.id, 'task.failed', { reason: '执行会话确认无法恢复' })
      return { status: 'failed' as const }
    })
  }

  recover(): { tasks: { id: string, status: TaskStatus, executorSessionId: string | null, submissionId: string | null }[] } {
    return txn(this.db, () => {
      const rows = this.db.prepare(`SELECT * FROM tasks WHERE status IN ('executing', 'reviewing', 'paused')`).all() as TaskRow[]
      const tasks = rows.map(task => {
        if (task.status === 'executing' && !task.executor_session_id) {
          this.db.prepare(`UPDATE tasks SET status = 'failed', needs_creator = 1, block_reason = 'session', updated_at = ? WHERE id = ?`).run(this.now(), task.id)
          return { id: task.id, status: 'failed' as const, executorSessionId: null, submissionId: null }
        }
        this.event(task.id, 'task.recovered', { status: task.status })
        return { id: task.id, status: task.status, executorSessionId: task.executor_session_id, submissionId: task.current_submission_id }
      })
      return { tasks }
    })
  }

  get(taskId: string): unknown {
    const task = this.must(taskId)
    const contract = task.contract_revision_id ? this.publicContract(task.contract_revision_id) : null
    const pending = task.pending_contract_revision_id ? this.publicContract(task.pending_contract_revision_id) : null
    return { ...this.publicTask(task), contract, pendingContract: pending, context: this.executionContext(task.id) }
  }

  board(): unknown[] {
    return this.list().map(item => {
      const row = item as { id: string }
      const full = this.get(row.id) as { contract: { objective: string, motivation: string, criteria: { id: string, text: string }[] } | null }
      const submissions = (this.db.prepare('SELECT id, summary, artifacts_json, evidence_json, findings_json, limitations_json, unresolved_json, created_at FROM task_submissions WHERE task_id = ? ORDER BY created_at').all(row.id) as Record<string, string | number>[]).map(submission => ({
        id: submission.id,
        summary: submission.summary,
        artifacts: parse(String(submission.artifacts_json), []),
        evidence: parse(String(submission.evidence_json), []),
        findings: parse(String(submission.findings_json), []),
        limitations: parse(String(submission.limitations_json), []),
        unresolved: parse(String(submission.unresolved_json), []),
        createdAt: submission.created_at,
      }))
      const reviews = (this.db.prepare(`SELECT r.id, r.verdict, r.override_reason, r.scientific_result, r.checks_json, r.reviewer_session_id, r.created_at FROM task_reviews r JOIN task_submissions s ON s.id = r.submission_id WHERE s.task_id = ? ORDER BY r.created_at`).all(row.id) as Record<string, string | number | null>[]).map(review => ({
        id: review.id,
        verdict: review.verdict,
        overrideReason: review.override_reason,
        scientificResult: review.scientific_result,
        checks: parse(String(review.checks_json), []),
        reviewerSessionId: review.reviewer_session_id,
        createdAt: review.created_at,
      }))
      return { ...row, objective: full.contract?.objective ?? '', motivation: full.contract?.motivation ?? '', criteria: full.contract?.criteria ?? [], submissions, reviews }
    })
  }

  list(filter: { projectId?: string, status?: string, type?: string } = {}): unknown[] {
    const clauses: string[] = []
    const values: string[] = []
    if (filter.projectId) { clauses.push('project_id = ?'); values.push(filter.projectId) }
    if (filter.status) { clauses.push('status = ?'); values.push(filter.status) }
    if (filter.type) { clauses.push('type = ?'); values.push(filter.type) }
    const sql = `SELECT * FROM tasks ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY id`
    return (this.db.prepare(sql).all(...values) as TaskRow[]).map(task => this.publicTask(task))
  }

  executionContext(taskId: string): unknown {
    const task = this.must(taskId)
    const contract = this.publicContract(task.contract_revision_id!)
    const prior = (this.db.prepare(`SELECT id, summary, evidence_json, findings_json, limitations_json, unresolved_json FROM task_results WHERE task_id = ? AND superseded = 0 AND provisional = 0`).all(taskId) as Record<string, string>[])
    const dependencyResults = parse<string[]>(task.dependencies_json, []).flatMap(dependency => this.db.prepare(`SELECT id, task_id, summary, evidence_json FROM task_results WHERE task_id = ? AND outcome = 'completed' AND provisional = 0 AND superseded = 0`).all(dependency) as Record<string, string>[])
    return {
      contract,
      feedback: task.feedback,
      skills: parse<string[]>(task.skills_json, []),
      priorResults: prior,
      dependencyResults,
      roundGeneration: task.round_generation,
      executorSessionId: task.executor_session_id,
    }
  }

  private activatePending(task: TaskRow): void {
    const pendingId = task.pending_contract_revision_id
    if (!pendingId) return
    this.db.prepare(`UPDATE task_contract_revisions SET status = 'superseded' WHERE id = ?`).run(task.contract_revision_id)
    this.db.prepare(`UPDATE task_contract_revisions SET status = 'current' WHERE id = ?`).run(pendingId)
    const status: TaskStatus = task.start_permission && this.dependenciesDone(task) ? 'ready' : 'backlog'
    this.db.prepare(`UPDATE tasks SET contract_revision_id = ?, pending_contract_revision_id = NULL, status = ?, current_submission_id = NULL, executor_session_id = NULL, reviewer_session_id = NULL, attempt = 0, feedback = NULL, updated_at = ? WHERE id = ?`).run(pendingId, status, this.now(), task.id)
    this.event(task.id, 'task.contract_activated', { revisionId: pendingId })
  }

  private publishTerminal(task: TaskRow, outcome: TerminalResult['outcome'], summary: string, submission: { artifacts_json: string, evidence_json: string, findings_json: string, limitations_json: string, unresolved_json: string, resource_usage_json: string }, scientificResult: string | undefined, provisional: boolean): void {
    const id = nextId(this.db, 'result', 'TR-')
    this.db.prepare(`INSERT INTO task_results(id, task_id, outcome, summary, artifacts_json, evidence_json, findings_json, limitations_json, unresolved_json, resource_usage_json, scientific_result, provisional, superseded, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`).run(id, task.id, outcome, summary, submission.artifacts_json, submission.evidence_json, submission.findings_json, submission.limitations_json, submission.unresolved_json, submission.resource_usage_json, scientificResult ?? null, provisional ? 1 : 0, this.now())
    const result: TerminalResult = {
      id, taskId: task.id, projectId: task.project_id ?? undefined, outcome, summary,
      artifacts: parse(submission.artifacts_json, []), evidence: parse(submission.evidence_json, []), findings: parse(submission.findings_json, []),
      limitations: parse(submission.limitations_json, []), unresolved: parse(submission.unresolved_json, []), scientificResult, acceptanceTask: task.acceptance_task === 1,
      provisional, useCondition: parse(task.use_condition_json, null), resourceUsage: parse(submission.resource_usage_json, {}),
    }
    for (const hook of this.hooks) hook(result)
  }

  private block(taskId: string, reason: 'budget' | 'contract', text: string): void {
    this.db.prepare(`UPDATE tasks SET status = 'blocked', block_reason = ?, close_reason = ?, needs_creator = 1, updated_at = ? WHERE id = ?`).run(reason, text, this.now(), taskId)
    this.event(taskId, 'task.blocked', { reason })
  }

  private dependenciesDone(task: TaskRow): boolean {
    return parse<string[]>(task.dependencies_json, []).every(dependency => this.must(dependency).status === 'done')
  }

  private assertContract(input: ContractInput): void {
    if (typeof input.objective !== 'string' || !input.objective.trim() || typeof input.motivation !== 'string' || !input.motivation.trim() || !Array.isArray(input.criteria) || input.criteria.length === 0) {
      fail('E1', '合同缺少目标、动机或验收标准。最小示例：title, type:"Task", objective, motivation, criteria:[{id:"c1", text:"可以核对的一句话"}]')
    }
    const ids = new Set<string>()
    for (const [index, criterion] of input.criteria.entries()) {
      if (!criterion || typeof criterion.id !== 'string' || !criterion.id.trim() || typeof criterion.text !== 'string' || !criterion.text.trim()) fail('E1', `criteria[${index}] 必须是 {id, text}，id 和 text 都是非空字符串`)
      if (ids.has(criterion.id)) fail('E1', `验收标准编号重复 ${criterion.id}`)
      ids.add(criterion.id)
    }
  }

  private must(id: string): TaskRow {
    return this.row(id) ?? fail('E2', `任务不存在 ${id}`)
  }

  private row(id: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined
  }

  private contract(id: string): { id: string, revision: number, objective: string, motivation: string, criteria_json: string, status: string } {
    return this.db.prepare('SELECT * FROM task_contract_revisions WHERE id = ?').get(id) as { id: string, revision: number, objective: string, motivation: string, criteria_json: string, status: string }
  }

  private submission(id: string): { id: string, task_id: string, contract_revision_id: string, artifacts_json: string, evidence_json: string, summary: string, findings_json: string, limitations_json: string, unresolved_json: string, resource_usage_json: string } {
    return this.db.prepare('SELECT * FROM task_submissions WHERE id = ?').get(id) as { id: string, task_id: string, contract_revision_id: string, artifacts_json: string, evidence_json: string, summary: string, findings_json: string, limitations_json: string, unresolved_json: string, resource_usage_json: string }
  }

  private publicContract(id: string): unknown {
    const row = this.contract(id)
    return { id: row.id, revision: row.revision, objective: row.objective, motivation: row.motivation, criteria: parse(row.criteria_json, []), status: row.status }
  }

  private publicTask(task: TaskRow): unknown {
    return {
      id: task.id, projectId: task.project_id, title: task.title, type: task.type, status: task.status, attempt: task.attempt, attemptBudget: task.attempt_budget,
      creatorSessionId: task.creator_session_id, executorSessionId: task.executor_session_id, reviewerSessionId: task.reviewer_session_id, roundGeneration: task.round_generation,
      dependencies: parse(task.dependencies_json, []), startPermission: task.start_permission === 1, blockReason: task.block_reason, closeReason: task.close_reason,
      acceptanceTask: task.acceptance_task === 1, asks: task.asks, purpose: task.purpose, feedback: task.feedback, needsCreator: task.needs_creator === 1,
    }
  }

  private event(taskId: string, type: string, payload: unknown): void {
    const id = nextId(this.db, 'task-event', 'TE-')
    this.db.prepare('INSERT INTO task_events(id, task_id, type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)').run(id, taskId, type, json(payload), this.now())
  }

  private idempotent<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT result_json FROM idempotency WHERE key = ?').get(key) as { result_json: string } | undefined
    return row ? parse<T>(row.result_json, undefined as T) : undefined
  }

  private remember(key: string, result: unknown): void {
    this.db.prepare('INSERT INTO idempotency(key, result_json) VALUES (?, ?)').run(key, json(result))
  }

  private seedSkills(): void {
    const defaults: [string, string][] = [
      ['Research', 'research'], ['Investigation', 'investigation'], ['Prototype', 'prototype'], ['Task', 'task'],
    ]
    for (const [type, skill] of defaults) this.registerSkill(type, skill)
  }
}

function asksText(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value.join(', ')
  fail('E1', 'asks 必须是逗号分隔的字符串，或字符串数组。示例：asks:"先读合同,再交产物"')
}

function normalizeVerdict(value: unknown, allowed: string[], field: string): string {
  if (typeof value !== 'string') fail('E1', `${field} 必须是 ${allowed.join('/')}。大小写都可以。`)
  const upper = value.trim().toUpperCase()
  if (!allowed.includes(upper)) fail('E1', `${field} 必须是 ${allowed.join('/')}，收到 ${value}`)
  return upper
}
