import type { Db } from './db.ts'
import { json, nextId, parse, txn } from './db.ts'
import { fail } from './errors.ts'
import type { CreateTaskInput, TaskService, TerminalResult } from './task.ts'

export const PROFILES = ['general', 'software-engineering', 'autoresearch'] as const

export interface ResearchPort {
  init(projectId: string, domain: string | undefined): void
  has(projectId: string): boolean
  acceptanceCriteria(projectId: string): { id: string, text: string }[]
  disposeProposal(input: { proposalId: string, disposition: 'map' | 'task' | 'defer' | 'decline', reason: string, taskId?: string, mapRevisionId?: string }): void
  onApplicability(taskId: string, state: string): void
}

interface ProjectRow {
  id: string
  title: string
  profile: string
  destination: string
  consequences: string
  completion_json: string
  status: string
  budget_remaining: number | null
  budget_total: number | null
  hold: number
}

interface WakeRow {
  id: string
  project_id: string
  status: string
  planner_session_id: string | null
  events_json: string
  idempotency_key: string | null
}

export class WayfinderService {
  private research: ResearchPort | null = null
  private readonly db: Db
  private readonly tasks: TaskService
  private readonly now: () => number

  constructor(db: Db, tasks: TaskService, now: () => number) {
    this.db = db
    this.tasks = tasks
    this.now = now
  }

  attachResearch(research: ResearchPort): void {
    this.research = research
  }

  create(input: { actorSessionId: string, title: string, destination: string, consequences?: string, constraints?: string[], outOfScope?: string[], completion: string[], profile: string, budget?: number | { gpu?: number }, domain?: string }): { id: string, wakeId: string } {
    return txn(this.db, () => {
      if (typeof input.title !== 'string' || !input.title.trim()) fail('E1', 'title 必须是非空字符串')
      if (typeof input.destination !== 'string' || !input.destination.trim()) fail('E1', 'destination 必须是非空字符串')
      if (!Array.isArray(input.completion) || input.completion.length === 0) fail('E1', 'completion 必须是非空字符串数组，例如 ["所列任务完成后收束"]。budget 可以是数字，也可以是 {"gpu":1}。')
      const completion = input.completion.map((item, index) => textField(item, `completion[${index}]`))
      if (!PROFILES.includes(input.profile as typeof PROFILES[number])) fail('E2', `未知画像 ${input.profile}`)
      const budget = typeof input.budget === 'number' ? input.budget : typeof input.budget?.gpu === 'number' ? input.budget.gpu : null
      if (input.budget != null && budget == null) fail('E1', 'budget 必须是数字，或 {"gpu":1} 这种对象。不能把整个对象直接交给数据库。')
      const id = nextId(this.db, 'project', 'P-')
      const at = this.now()
      this.db.prepare(`INSERT INTO projects(id, title, profile, destination, consequences, completion_json, status, budget_remaining, budget_total, hold, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, 0, ?, ?)`).run(id, input.title.trim(), input.profile, input.destination.trim(), typeof input.consequences === 'string' ? input.consequences.trim() : '', json(completion), budget, budget, at, at)
      this.appendMap(id, input.actorSessionId, { understanding: [], paths: [], fog: [], outOfScope: listOf(input.outOfScope, 'outOfScope'), constraints: listOf(input.constraints, 'constraints'), note: '第一版' })
      const wakeId = this.enqueue(id, { type: 'project.started', actorSessionId: input.actorSessionId })
      if (input.profile === 'autoresearch') this.research?.init(id, input.domain)
      return { id, wakeId }
    })
  }

  ingest(result: TerminalResult): void {
    if (!result.projectId || result.provisional) return
    txn(this.db, () => {
      const conditionDone = result.useCondition ? (this.tasks.get(result.useCondition.taskId) as { status: string }).status === 'done' : false
      const state = result.outcome !== 'completed' ? 'inapplicable' : result.useCondition && !conditionDone ? 'pending_condition' : 'applicable'
      this.db.prepare(`INSERT INTO project_applicability(task_id, project_id, state, condition_json, absorbed, updated_at)
        VALUES (?, ?, ?, ?, 0, ?)
        ON CONFLICT(task_id) DO UPDATE SET state = excluded.state, condition_json = excluded.condition_json, absorbed = 0, updated_at = excluded.updated_at`).run(
        result.taskId, result.projectId, state, result.useCondition ? json(result.useCondition) : null, this.now(),
      )
      if (result.outcome === 'completed') this.releaseConditions(result.taskId, result.projectId!)
      const spent = Number(result.resourceUsage.gpu ?? 0)
      if (spent > 0) this.charge(result.projectId!, spent)
      if (state === 'pending_condition') return
      this.enqueue(result.projectId!, { type: `task.${result.outcome}`, taskId: result.taskId, summary: result.summary, scientificResult: result.scientificResult ?? null, applicability: state })
      if (result.acceptanceTask && result.outcome === 'completed') this.finishAcceptance(result)
    })
  }

  context(input: { projectId: string, actorSessionId: string }): { wakeId: string, map: unknown, events: unknown[] } {
    return txn(this.db, () => {
      const project = this.must(input.projectId)
      if (project.status === 'paused' || project.status === 'cancelled') fail('E11', '项目暂停时不消费规划')
      const wake = this.pending(input.projectId)
      if (!wake) fail('E11', '没有待处理的规划')
      if (wake.planner_session_id && wake.planner_session_id !== input.actorSessionId) fail('E3', '这次规划已经由另一个会话接手')
      const occupied = this.db.prepare(`SELECT id FROM tasks WHERE project_id = ? AND (executor_session_id = ? OR reviewer_session_id = ?) LIMIT 1`).get(input.projectId, input.actorSessionId, input.actorSessionId) as { id: string } | undefined
      if (occupied) fail('E3', `执行会话或验收会话不能接手规划唤醒。${occupied.id} 仍记在这个会话名下，请改由规划会话调用 project_context。误认领可用 project_recover 的 releaseClaim 归还。`)
      this.db.prepare('UPDATE planner_wakes SET planner_session_id = ? WHERE id = ?').run(input.actorSessionId, wake.id)
      return { wakeId: wake.id, map: this.currentMap(input.projectId), events: parse(wake.events_json, []) }
    })
  }

  update(input: {
    projectId: string
    actorSessionId: string
    wakeId: string
    understanding: string[]
    paths: Array<string | { id?: string, text: string, from?: string[], condition?: string, open?: boolean }>
    fog: string[]
    outOfScope?: string[]
    note: string
    decisions?: { statement: string, evidence: string, supersedes?: string }[]
    taskActions?: { taskId: string, action: 'pause' | 'cancel' | 'reopen' | 'grant' | 'hold', reason: string }[]
    createTasks?: (CreateTaskInput & { idempotencyKey: string })[]
    proposalDispositions?: { proposalId: string, disposition: 'map' | 'task' | 'defer' | 'decline', reason: string, task?: CreateTaskInput & { idempotencyKey: string } }[]
    applicability?: { taskId: string, state: 'applicable' | 'inapplicable' | 'expired' | 'pending_condition', condition?: string }[]
    absorbTaskIds?: string[]
  }): { revisionId: string, taskIds: string[] } {
    return txn(this.db, () => {
      const wake = this.wake(input.wakeId)
      if (wake.project_id !== input.projectId || wake.status !== 'pending') fail('E3', '规划唤醒已经消费或不属于这个项目')
      if (wake.planner_session_id !== input.actorSessionId) fail('E3', '只有接手这次规划的会话可以改 Map')
      if (!Array.isArray(input.understanding)) fail('E1', 'understanding 必须是字符串数组。最小改写：understanding:["当前认识"], paths:["一条从现状到目的地的候选"], fog:[], note:"这一版改了什么"')
      if (!Array.isArray(input.paths)) fail('E1', 'paths 必须是数组。字符串表示从现状直达目的地的一条候选；对象用 id、text、from、condition、open 表示分叉和汇合。')
      if (!Array.isArray(input.fog)) fail('E1', 'fog 必须是数组。字符串会挂在现状上；对象可以带 from，表示迷雾挂在哪个节点，不会连到目的地。')
      if (typeof input.note !== 'string' || !input.note.trim()) fail('E1', 'note 必须是说明这一版改了什么的字符串')
      const project = this.must(input.projectId)
      const previous = this.currentMap(input.projectId) as { understanding: string[], constraints: string[] }
      const revisionId = this.appendMap(input.projectId, input.actorSessionId, {
        understanding: input.understanding.map((item, index) => textField(item, `understanding[${index}]`)),
        paths: input.paths.map((item, index) => pathField(item, index)),
        fog: input.fog.map((item, index) => fogField(item, index)),
        outOfScope: (input.outOfScope ?? []).map((item, index) => textField(item, `outOfScope[${index}]`)),
        constraints: previous.constraints,
        note: input.note.trim(),
      })
      for (const decision of input.decisions ?? []) {
        if (decision.supersedes) this.db.prepare('UPDATE project_decisions SET superseded = 1 WHERE id = ?').run(decision.supersedes)
        const id = nextId(this.db, 'decision', 'D-')
        this.db.prepare('INSERT INTO project_decisions(id, project_id, statement, evidence, supersedes, superseded, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(id, input.projectId, decision.statement, decision.evidence, decision.supersedes ?? null, this.now())
      }
      const taskIds: string[] = []
      if (input.taskActions != null && !Array.isArray(input.taskActions)) fail('E1', 'taskActions 必须是数组。没有动作时省略这个字段。')
      for (const [index, action] of (input.taskActions ?? []).entries()) {
        if (!action || typeof action.reason !== 'string' || !action.reason.trim()) fail('E1', `taskActions[${index}].reason 必须是说明这次改动的字符串`)
        if (action.action === 'grant') this.tasks.grantStart(action.taskId, true)
        else if (action.action === 'hold') this.tasks.grantStart(action.taskId, false)
        else this.tasks.control({ taskId: action.taskId, actorSessionId: input.actorSessionId, action: action.action, reason: action.reason, role: 'wayfinder' })
      }
      if ((project.budget_remaining ?? 1) <= 0) fail('E5', '预算耗尽后不能再派发任务')
      for (const draft of input.createTasks ?? []) {
        taskIds.push(this.dispatch(input.actorSessionId, input.projectId, draft))
      }
      for (const item of input.proposalDispositions ?? []) {
        let taskId: string | undefined
        if (item.disposition === 'task') {
          if (!item.task) fail('E4', '说得清的提案才可以变成任务')
          taskId = this.dispatch(input.actorSessionId, input.projectId, item.task)
          taskIds.push(taskId)
        }
        this.research?.disposeProposal({ proposalId: item.proposalId, disposition: item.disposition, reason: item.reason, taskId, mapRevisionId: revisionId })
      }
      for (const item of input.applicability ?? []) {
        this.db.prepare(`UPDATE project_applicability SET state = ?, condition_json = ?, updated_at = ? WHERE task_id = ?`).run(item.state, item.condition ?? null, this.now(), item.taskId)
        this.research?.onApplicability(item.taskId, item.state)
      }
      for (const taskId of input.absorbTaskIds ?? []) {
        this.db.prepare('UPDATE project_applicability SET absorbed = 1, updated_at = ? WHERE task_id = ? AND state = ?').run(this.now(), taskId, 'applicable')
      }
      this.db.prepare(`UPDATE planner_wakes SET status = 'consumed', consumed_at = ? WHERE id = ?`).run(this.now(), wake.id)
      return { revisionId, taskIds }
    })
  }

  control(input: { projectId: string, action: 'pause' | 'resume' | 'cancel', reason: string }): { status: string } {
    return txn(this.db, () => {
      const project = this.must(input.projectId)
      if (input.action === 'pause') {
        this.db.prepare(`UPDATE projects SET status = 'paused', hold = 1, updated_at = ? WHERE id = ?`).run(this.now(), project.id)
        this.tasks.setProjectHold(project.id, true)
        return { status: 'paused' }
      }
      if (input.action === 'resume') {
        if (project.status === 'exhausted') fail('E5', '预算耗尽的项目不能靠恢复继续派发')
        this.db.prepare(`UPDATE projects SET status = 'running', hold = 0, updated_at = ? WHERE id = ?`).run(this.now(), project.id)
        this.tasks.setProjectHold(project.id, false)
        const wakeId = this.enqueue(project.id, { type: 'project.resume', reason: input.reason })
        return { status: 'running', wakeId }
      }
      this.db.prepare(`UPDATE projects SET status = 'cancelled', hold = 1, updated_at = ? WHERE id = ?`).run(this.now(), project.id)
      this.tasks.setProjectHold(project.id, true)
      return { status: 'cancelled' }
    })
  }

  submit(input: { projectId: string, actorSessionId: string }): { status: string, acceptanceTaskId?: string, gaps?: string[] } {
    return txn(this.db, () => {
      const project = this.must(input.projectId)
      if (project.profile === 'autoresearch') {
        const criteria = this.research?.acceptanceCriteria(project.id) ?? []
        if (criteria.length === 0) fail('E1', '科研验收标准还没有准备好')
        const created = this.tasks.create({
          actorSessionId: input.actorSessionId,
          projectId: project.id,
          title: '项目验收',
          type: 'Task',
          objective: project.destination,
          motivation: '对照目的地和证据，判断项目能否收束。',
          criteria,
          start: true,
          acceptanceTask: true,
          attemptBudget: 2,
        })
        return { status: project.status, acceptanceTaskId: created.id }
      }
      const required = parse<string[]>(project.completion_json, [])
      const gaps = required.filter(item => {
        if (!item.startsWith('T-')) return false
        try { return (this.tasks.get(item) as { status: string }).status !== 'done' } catch { return true }
      })
      if (gaps.length > 0) return { status: project.status, gaps }
      this.db.prepare(`UPDATE projects SET status = 'accepted', updated_at = ? WHERE id = ?`).run(this.now(), project.id)
      return { status: 'accepted' }
    })
  }

  recover(input: { projectId?: string, releaseClaim?: boolean } = {}): { replayed: string[], released: string[] } {
    const released: string[] = []
    if (input.releaseClaim) {
      const rows = (input.projectId
        ? this.db.prepare(`SELECT id FROM planner_wakes WHERE status = 'pending' AND project_id = ? AND planner_session_id IS NOT NULL`).all(input.projectId)
        : this.db.prepare(`SELECT id FROM planner_wakes WHERE status = 'pending' AND planner_session_id IS NOT NULL`).all()) as { id: string }[]
      for (const row of rows) {
        this.db.prepare('UPDATE planner_wakes SET planner_session_id = NULL WHERE id = ?').run(row.id)
        released.push(row.id)
      }
    }
    const wakes = (input.projectId
      ? this.db.prepare(`SELECT id FROM planner_wakes WHERE status = 'pending' AND project_id = ?`).all(input.projectId)
      : this.db.prepare(`SELECT id FROM planner_wakes WHERE status = 'pending'`).all()) as { id: string }[]
    return { replayed: wakes.map(wake => wake.id), released }
  }

  board(): unknown[] {
    const rows = this.db.prepare('SELECT id FROM projects ORDER BY id').all() as { id: string }[]
    const tasks = this.tasks.list() as { projectId?: string | null }[]
    return rows.map(row => {
      const pending = this.db.prepare(`SELECT id FROM planner_wakes WHERE project_id = ? AND status = 'pending' ORDER BY created_at LIMIT 1`).get(row.id) as { id: string } | undefined
      return { ...(this.get(row.id) as object), tasks: tasks.filter(task => task.projectId === row.id), pendingWakeId: pending?.id ?? null }
    })
  }

  get(projectId: string): unknown {
    const project = this.must(projectId)
    return { ...this.publicProject(project), map: this.currentMap(projectId), decisions: this.decisions(projectId), applicability: this.applicability(projectId) }
  }

  query(input: { projectId: string, decisionId?: string, taskId?: string }): unknown {
    if (input.decisionId) return this.db.prepare('SELECT * FROM project_decisions WHERE id = ? AND project_id = ?').get(input.decisionId, input.projectId) ?? fail('E2', '决策不存在')
    if (input.taskId) return { task: this.tasks.get(input.taskId), applicability: this.db.prepare('SELECT * FROM project_applicability WHERE task_id = ?').get(input.taskId) }
    return this.get(input.projectId)
  }

  applicabilityOf(taskId: string): string {
    const row = this.db.prepare('SELECT state FROM project_applicability WHERE task_id = ?').get(taskId) as { state: string } | undefined
    return row?.state ?? 'applicable'
  }

  private finishAcceptance(result: TerminalResult): void {
    const project = this.must(result.projectId!)
    if (result.scientificResult === 'pass') {
      this.db.prepare(`UPDATE projects SET status = 'accepted', updated_at = ? WHERE id = ?`).run(this.now(), project.id)
      return
    }
    this.db.prepare(`UPDATE projects SET status = 'running', updated_at = ? WHERE id = ?`).run(this.now(), project.id)
    this.enqueue(project.id, { type: 'project.acceptance_failed', taskId: result.taskId, scientificResult: result.scientificResult ?? 'unspecified', summary: result.summary })
  }

  private releaseConditions(completedTaskId: string, projectId: string): void {
    const waiting = this.db.prepare(`SELECT task_id, condition_json FROM project_applicability WHERE project_id = ? AND state = 'pending_condition'`).all(projectId) as { task_id: string, condition_json: string | null }[]
    for (const row of waiting) {
      const condition = parse<{ taskId: string } | null>(row.condition_json, null)
      if (condition?.taskId !== completedTaskId) continue
      const completed = this.tasks.get(completedTaskId) as { status: string }
      const state = completed.status === 'done' ? 'applicable' : 'inapplicable'
      this.db.prepare('UPDATE project_applicability SET state = ?, absorbed = 0, updated_at = ? WHERE task_id = ?').run(state, this.now(), row.task_id)
      this.research?.onApplicability(row.task_id, state)
      this.enqueue(projectId, { type: 'applicability.changed', taskId: row.task_id, state })
    }
  }

  private dispatch(actorSessionId: string, projectId: string, draft: CreateTaskInput & { idempotencyKey: string }): string {
    const project = this.must(projectId)
    if ((project.budget_remaining ?? 1) <= 0) {
      this.exhaust(project.id)
      fail('E5', '预算耗尽后不能再派发任务')
    }
    const created = this.tasks.create({ ...draft, actorSessionId, projectId, idempotencyKey: draft.idempotencyKey })
    return created.id
  }

  private exhaust(projectId: string): void {
    this.db.prepare(`UPDATE projects SET status = 'exhausted', hold = 1, updated_at = ? WHERE id = ?`).run(this.now(), projectId)
    this.tasks.setProjectHold(projectId, true)
  }

  charge(projectId: string, amount: number): void {
    const project = this.must(projectId)
    if (project.budget_remaining == null) return
    const remaining = project.budget_remaining - amount
    this.db.prepare('UPDATE projects SET budget_remaining = ?, updated_at = ? WHERE id = ?').run(remaining, this.now(), projectId)
    if (remaining <= 0) this.exhaust(projectId)
  }

  private enqueue(projectId: string, event: unknown): string {
    const existing = this.pending(projectId)
    if (existing) {
      const events = parse<unknown[]>(existing.events_json, [])
      events.push(event)
      this.db.prepare('UPDATE planner_wakes SET events_json = ? WHERE id = ?').run(json(events), existing.id)
      return existing.id
    }
    const id = nextId(this.db, 'wake', 'W-')
    this.db.prepare(`INSERT INTO planner_wakes(id, project_id, status, planner_session_id, events_json, idempotency_key, created_at, consumed_at) VALUES (?, ?, 'pending', NULL, ?, NULL, ?, NULL)`).run(id, projectId, json([event]), this.now())
    return id
  }

  private appendMap(projectId: string, actorSessionId: string, map: { understanding: string[], paths: unknown[], fog: unknown[], outOfScope: string[], constraints: string[], note: string }): string {
    const previous = this.db.prepare('SELECT revision FROM project_map_revisions WHERE project_id = ? ORDER BY revision DESC LIMIT 1').get(projectId) as { revision: number } | undefined
    const id = nextId(this.db, 'map', 'M-')
    this.db.prepare(`INSERT INTO project_map_revisions(id, project_id, revision, understanding_json, paths_json, fog_json, out_of_scope_json, constraints_json, note, actor_session_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, projectId, (previous?.revision ?? 0) + 1, json(map.understanding), json(map.paths), json(map.fog), json(map.outOfScope), json(map.constraints), map.note, actorSessionId, this.now())
    return id
  }

  private currentMap(projectId: string): unknown {
    const row = this.db.prepare('SELECT * FROM project_map_revisions WHERE project_id = ? ORDER BY revision DESC LIMIT 1').get(projectId) as Record<string, string | number>
    return {
      id: row.id, revision: row.revision, understanding: asList(parse(String(row.understanding_json), [])), paths: asList(parse(String(row.paths_json), [])),
      fog: asList(parse(String(row.fog_json), [])), outOfScope: asList(parse(String(row.out_of_scope_json), [])), constraints: asList(parse(String(row.constraints_json), [])),
      note: row.note, actorSessionId: row.actor_session_id ?? null, createdAt: row.created_at,
    }
  }

  private decisions(projectId: string): unknown[] {
    return this.db.prepare('SELECT id, statement, evidence, supersedes, superseded FROM project_decisions WHERE project_id = ? ORDER BY id').all(projectId) as unknown[]
  }

  private applicability(projectId: string): unknown[] {
    return this.db.prepare('SELECT task_id, state, absorbed FROM project_applicability WHERE project_id = ?').all(projectId) as unknown[]
  }

  private pending(projectId: string): WakeRow | undefined {
    return this.db.prepare(`SELECT * FROM planner_wakes WHERE project_id = ? AND status = 'pending' ORDER BY created_at LIMIT 1`).get(projectId) as WakeRow | undefined
  }

  private wake(id: string): WakeRow {
    return (this.db.prepare('SELECT * FROM planner_wakes WHERE id = ?').get(id) as WakeRow | undefined) ?? fail('E11', '规划唤醒不存在')
  }

  private must(id: string): ProjectRow {
    return (this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined) ?? fail('E2', `项目不存在 ${id}`)
  }

  private publicProject(project: ProjectRow): unknown {
    return { id: project.id, title: project.title, profile: project.profile, destination: project.destination, consequences: project.consequences, completion: parse(project.completion_json, []), status: project.status, budgetRemaining: project.budget_remaining, budgetTotal: project.budget_total, hold: project.hold === 1 }
  }
}

function textField(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) fail('E1', `${field} 必须是非空字符串`)
  return value.trim()
}

function listOf(value: unknown, field: string): string[] {
  if (value == null) return []
  if (!Array.isArray(value)) fail('E1', `${field} 必须是字符串数组`)
  return value.map((item, index) => textField(item, `${field}[${index}]`))
}

function pathField(value: unknown, index: number): unknown {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (value && typeof value === 'object' && typeof (value as { text?: unknown }).text === 'string' && (value as { text: string }).text.trim()) return value
  fail('E1', `paths[${index}] 必须是字符串，或带 text 的对象（可再带 id、from、condition、open）`)
}

function fogField(value: unknown, index: number): unknown {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (value && typeof value === 'object' && typeof (value as { text?: unknown }).text === 'string' && (value as { text: string }).text.trim()) return value
  fail('E1', `fog[${index}] 必须是字符串，或带 text 的对象。没有 from 时挂在现状上，不会连到目的地。`)
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}
