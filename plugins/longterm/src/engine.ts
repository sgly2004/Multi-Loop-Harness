import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { LoopError } from './errors.ts'
import { loadSkill } from './skills.ts'
import type { Mandate, RoleInput, RoleSpec } from './store.ts'
import { INFRA_RETRY_BASE_MS, LongTermStore } from './store.ts'
import type { SubmissionResult } from './submission.ts'

export interface RoleTurn {
  role: 'owner' | 'executor' | 'reviewer'
  prompt: string
  cwd: string
  tools: boolean
  modelRoute: string
  goalId?: string
  attemptId?: string
  resumeSessionId?: string
  rememberSession?: (sessionId: string) => void
  signal?: AbortSignal
  allowedTools?: string[]
  submit?: (body: unknown) => SubmissionResult
}

export interface RoleReply {
  text: string
  sessionId: string
  /** tool：生产子会话只认 longterm_submit / longterm_review。text：脚本模型的回复。 */
  source?: 'tool' | 'text'
  /** Session events of the turn, used to classify how the turn really ended. */
  trace?: { sessionId?: string, fromSeq?: number, toSeq?: number, unavailable?: string, telemetry?: Record<string, unknown> }
}

export interface RoleModel {
  complete(turn: RoleTurn): Promise<RoleReply>
  abandon?(sessionId: string): Promise<void> | void
}

export function sessionUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('暂时')) return false
  return /不可用|unavailable|not found|会话不存在|原执行会话不能继续/.test(message)
}

interface OwnerDecision {
  map?: {
    destination?: string
    notes?: string
    constraints?: string[]
    fog?: string[]
    outOfScope?: string[]
    decisions?: { taskId: string, title: string, answer: string }[]
  }
  evaluations?: { taskId: string, outcome: string, contribution: string, issues: string }[]
  actions?: Record<string, unknown>[]
}

const TERMINAL = new Set(['completed', 'exhausted', 'failed', 'cancelled'])

/**
 * The failures that belong to the runtime rather than to the task's own work.
 *
 * A turn that follows one of them continues the same attempt, so it must not
 * consume the effective work budget. The money it spends is still recorded.
 */
const INFRASTRUCTURE_FAILURE_KINDS = new Set(['api_error', 'startup_error', 'resume_error'])

/**
 * The provider limit carried by a failed turn.
 *
 * A rate limit belongs to the provider account, not to one task, so the wait
 * it asks for is shared by every task on that route. The delay comes from the
 * provider's own answer; a status of 429 marks the fault as a limit even when
 * the provider did not say how long to wait.
 */
export function rateLimitSignal(error: unknown): { retryAfterMs: number, rateLimited: boolean } {
  const source = error as {
    retryAfterMs?: number
    retryAfter?: number | string
    status?: number
    statusCode?: number
    rateLimited?: boolean
    headers?: Record<string, string | undefined>
    response?: { headers?: { get?: (name: string) => string | null } }
  } | undefined
  if (!source) return { retryAfterMs: 0, rateLimited: false }
  let retryAfterMs = Number(source.retryAfterMs ?? 0)
  if (!retryAfterMs && typeof source.retryAfter === 'number') retryAfterMs = source.retryAfter
  if (!retryAfterMs && typeof source.retryAfter === 'string') retryAfterMs = parseRetryAfter(source.retryAfter)
  if (!retryAfterMs) {
    const header = source.headers?.['retry-after'] ?? source.headers?.['Retry-After'] ?? source.response?.headers?.get?.('retry-after')
    if (typeof header === 'string') retryAfterMs = parseRetryAfter(header)
  }
  const status = Number(source.status ?? source.statusCode ?? 0)
  const rateLimited = Boolean(source.rateLimited) || status === 429 || retryAfterMs > 0
  return { retryAfterMs: Math.max(0, Math.round(retryAfterMs)), rateLimited }
}

function parseRetryAfter(value: string): number {
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000)
  const at = Date.parse(value)
  if (Number.isNaN(at)) return 0
  return Math.max(0, at - Date.now())
}

export class LongTermEngine {
  readonly store: LongTermStore
  readonly logFile: string | undefined
  onTerminal?: (goalId: string, taskId: string, status: string) => void
  private readonly waves = new Map<string, Set<string>>()
  private readonly running = new Map<string, Map<string, Promise<void>>>()
  /** The backoff each infrastructure recovery is currently sitting in. */
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly retryFiredAt = new Map<string, number>()
  constructor(store: LongTermStore, logFile?: string) {
    this.store = store
    this.logFile = logFile
  }

  /** 启动这一轮已经就绪的任务并立即返回。完成时通过 onTerminal 通知，不把调用方留在任务里。 */
  launch(goalId: string, model: RoleModel): string[] {
    const status = String(this.store.goal(goalId)['status'])
    if (status === 'paused' || TERMINAL.has(status)) return []
    const wave = this.waves.get(goalId) ?? new Set<string>()
    const live = this.running.get(goalId)
    const started: string[] = []
    const ready = new Set(this.store.ready(goalId).map(task => task.id))
    for (const task of this.store.tasks(goalId)) {
      if (live?.has(task.id) || this.store.userPaused(task.id)) continue
      if (task.status === 'in_review' || this.store.needsRecovery(task.id) || this.store.needsPauseResume(task.id) || ready.has(task.id)) {
        if (!wave.has(task.id)) started.push(task.id)
        wave.add(task.id)
      }
    }
    this.waves.set(goalId, wave)
    // A task that is waiting out an infrastructure backoff is woken when the wait
    // is over, also after a restart that left no timer behind.
    for (const task of this.store.tasks(goalId)) this.armRecovery(goalId, task.id, model)
    this.pump(goalId, model)
    return started
  }

  whenIdle(goalId: string): Promise<void> {
    const live = this.running.get(goalId)
    if (!live || live.size === 0) return Promise.resolve()
    return Promise.allSettled([...live.values()]).then(() => this.whenIdle(goalId))
  }

  /**
   * Bring a task back after an infrastructure failure waited out its backoff.
   *
   * The same role is retried after a provider fault, but not right away: a
   * provider that stays down must not turn the task loop into a hot loop. The
   * wait runs on the wall clock, so it does not depend on the business clock the
   * store injects, and the task resumes on its own once the wait is over.
   */
  private armRecovery(goalId: string, taskId: string, model: RoleModel, fireAt?: number): void {
    try {
      const due = this.store.recoveryRetryAt(taskId)
      if (!due) return
      const key = `${goalId}:${taskId}`
      const target = Math.max(fireAt ?? 0, due)
      const armed = this.retryFiredAt.get(key)
      if (armed !== undefined && armed <= target) return
      const existing = this.retryTimers.get(key)
      if (existing) clearTimeout(existing)
      const timer = setTimeout(() => {
        this.retryTimers.delete(key)
        this.retryFiredAt.delete(key)
        this.wakeRecovery(goalId, taskId, model)
      }, Math.max(0, target - Date.now()))
      ;(timer as unknown as { unref?: () => void }).unref?.()
      this.retryTimers.set(key, timer)
      this.retryFiredAt.set(key, target)
    } catch (error) {
      console.error(`longterm recovery wait failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Run the task that waited out its backoff, and keep waiting if it is still pending. */
  private wakeRecovery(goalId: string, taskId: string, model: RoleModel): void {
    try {
      const due = this.store.recoveryRetryAt(taskId)
      if (!due) return
      if (due > Date.now()) {
        // The deadline moved while the wait was running.
        this.armRecovery(goalId, taskId, model)
        return
      }
      // The task left the wave when it went into the backoff, so it is put
      // back before the pump looks for work.
      const wave = this.waves.get(goalId)
      if (wave) wave.add(taskId)
      this.pump(goalId, model)
      if (!this.store.recoveryPending(taskId)) return
      // The task was not picked up - the goal was busy or held. Come back later
      // instead of spinning on it.
      this.armRecovery(goalId, taskId, model, Date.now() + INFRA_RETRY_BASE_MS)
    } catch (error) {
      console.error(`longterm recovery wait failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async run(goalId: string, model: RoleModel, maxTicks = 12): Promise<unknown> {
    this.store.recover(goalId)
    if (String(this.store.goal(goalId)['status']) === 'paused') return this.store.view(goalId)
    for (let tick = 0; tick < maxTicks; tick += 1) {
      const status = String(this.store.goal(goalId)['status'])
      if (TERMINAL.has(status)) return this.store.view(goalId)
      this.fireFallback(goalId)
      const pending = this.store.pendingEvents(goalId)
      const calls = Number(this.store.goal(goalId)['work_calls'] ?? 0)
      if (calls === 0 || pending.length > 0) {
        const tick = await this.ownerTick(goalId, model)
        if (tick === 'busy' || tick === 'rejected') return this.store.view(goalId)
      }
      if (TERMINAL.has(String(this.store.goal(goalId)['status']))) return this.store.view(goalId)
      await this.drain(goalId, model)
      const after = String(this.store.goal(goalId)['status'])
      if (TERMINAL.has(after)) return this.store.view(goalId)
      if (this.store.runningCount(goalId) > 0) return this.store.view(goalId)
      const quiet = this.store.pendingEvents(goalId).length === 0 && this.store.ready(goalId).length === 0
      if (quiet && this.waitingForFuture(goalId)) return this.store.view(goalId)
      if (quiet) {
        if (this.store.bumpEmpty(goalId) >= 2) return this.store.view(goalId)
        this.store.enqueue(goalId, 'owner.continue', { reason: 'no successor' }, `continue:${tick}`)
      }
    }
    return this.store.view(goalId)
  }

  private waitingForFuture(goalId: string): boolean {
    const wait = this.store.goal(goalId)['wait_json']
    if (!wait) return false
    const parsed = JSON.parse(String(wait)) as { at: number, fired?: boolean }
    return this.store.now() < parsed.at && parsed.fired !== true
  }

  private fireFallback(goalId: string): void {
    const raw = this.store.goal(goalId)['wait_json']
    if (!raw || String(this.store.goal(goalId)['status']) === 'paused') return
    const wait = JSON.parse(String(raw)) as { at: number, reason: string, fired?: boolean }
    if (wait.fired || this.store.now() < wait.at) return
    this.store.enqueue(goalId, 'timer.fallback', { reason: wait.reason }, `timer:${wait.at}`)
    this.store.setWait(goalId, { ...wait, fired: true, at: wait.at, reason: wait.reason })
    this.store.setStatus(goalId, 'active')
  }

  private async ownerTick(goalId: string, model: RoleModel): Promise<'busy' | 'done' | 'rejected'> {
    const goal = this.store.goal(goalId)
    if (String(goal['status']) === 'paused' || TERMINAL.has(String(goal['status']))) return 'done'
    const session = String(goal['owner_session_id'])
    if (!this.store.acquireLease(goalId, session)) {
      this.store.note('owner.queued', { goalId })
      return 'busy'
    }
    const events = this.store.pendingEvents(goalId)
    try {
      if (this.store.callsLeft(goalId) <= 0) {
        this.finish(goalId, 'exhausted', '', '模型预算用完。保持原模型，不再派发。')
        return
      }
      const mandate = this.store.mandate(goalId)
      this.store.charge(goalId)
      const prompt = ownerPrompt(this.store, goalId, events.map(event => ({ type: event['type'], payload: JSON.parse(String(event['payload_json'])) })))
      const runId = this.store.recordRun({ longTermId: goalId, role: 'owner', sessionId: session, modelRoute: mandate.modelRoute, state: 'running' })
      let reply = await model.complete({ role: 'owner', prompt, cwd: String(goal['workspace']), tools: false, modelRoute: mandate.modelRoute, goalId })
      let decision: OwnerDecision
      try {
        decision = extractJson(reply.text) as OwnerDecision
      } catch (error) {
        if (this.store.callsLeft(goalId) <= 0) throw error
        this.store.charge(goalId)
        reply = await model.complete({
          role: 'owner',
          prompt: `${prompt}\n上次输出无法解析为 JSON。只输出一个 JSON 对象。`,
          cwd: String(goal['workspace']),
          tools: false,
          modelRoute: mandate.modelRoute,
          goalId,
        })
        decision = extractJson(reply.text) as OwnerDecision
      }
      const epoch = Number(this.store.goal(goalId)['execution_epoch'])
      if (this.stopped(goalId, epoch)) {
        this.store.finishRun(runId, 'cancelled', '停止后丢弃这次决定', runTrace(reply, prompt))
        return
      }
      this.store.finishRun(runId, 'finished', undefined, runTrace(reply, prompt))
      await this.apply(goalId, session, decision, epoch)
      this.store.consumeEvents(goalId, events.map(event => Number(event['id'])))
      this.log(goalId, { tick: 'owner', decision })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.store.failOpenRuns(goalId, message)
      this.store.enqueue(goalId, 'owner.retry', { error: message }, `owner-retry:${this.store.now()}`)
      this.log(goalId, { ownerError: message })
      console.error(`longterm owner tick failed: ${message}`)
      if (error instanceof LoopError && error.code === 'CONTRACT') return 'rejected'
    } finally {
      this.store.releaseLease(goalId, session)
    }
    return 'done'
  }

  private stopped(goalId: string, epoch: number): boolean {
    const goal = this.store.goal(goalId)
    return String(goal['status']) === 'cancelled' || String(goal['status']) === 'paused' || Number(goal['execution_epoch']) !== epoch
  }

  private async apply(goalId: string, session: string, decision: OwnerDecision, epoch: number): Promise<void> {
    if (this.stopped(goalId, epoch)) return
    const record = decision as OwnerDecision & { type?: string }
    if ((!record.actions || record.actions.length === 0) && record.type) {
      const { actions: _ignored, ...action } = record
      record.actions = [action]
    }
    if (decision.map) this.store.updateMap(goalId, decision.map, session)
    for (const item of decision.evaluations ?? []) {
      this.store.evaluate(goalId, session, item)
    }
    let acted = false
    for (const action of decision.actions ?? []) {
      const type = String(action['type'] ?? '')
      if (type === 'finish') {
        this.finish(goalId, String(action['status'] ?? 'completed'), String(action['report'] ?? ''), action['reason'] ? String(action['reason']) : undefined)
        acted = true
        return
      }
      if (type === 'create_task') {
        this.store.createTask(goalId, session, {
          title: String(action['title']),
          kind: action['kind'] === 'execution' ? 'execution' : 'decision',
          ...(action['method'] ? { method: String(action['method']) } : {}),
          objective: String(action['objective']),
          rationale: String(action['rationale'] ?? ''),
          dependsOn: asIds(action['dependsOn']).map(token => resolveRef(this.store, goalId, token)),
          ...(typeof action['attemptBudget'] === 'number' ? { attemptBudget: action['attemptBudget'] } : {}),
          ...(Array.isArray(action['metrics']) ? { metrics: action['metrics'] } : {}),
          ...(action['verificationPlan'] ? { verificationPlan: String(action['verificationPlan']) } : {}),
          executor: asRole(action['executor']),
          reviewer: asRole(action['reviewer']),
          idempotencyKey: action['idempotencyKey'] ? String(action['idempotencyKey']) : String(action['title'] ?? ''),
        })
        acted = true
      } else if (type === 'cancel_task') {
        this.store.cancelTask(goalId, session, resolveRef(this.store, goalId, String(action['taskId'])), String(action['reason'] ?? ''))
        acted = true
      } else if (type === 'relate') {
        this.store.linkRoute(
          goalId, session,
          resolveRef(this.store, goalId, String(action['from'] ?? action['fromId'] ?? '')),
          resolveRef(this.store, goalId, String(action['to'] ?? action['toId'] ?? '')),
          String(action['reason'] ?? ''),
          action['blocks'] === true,
        )
        acted = true
      } else if (type === 'replace_dependency') {
        this.store.replaceDependency(
          goalId, session, resolveRef(this.store, goalId, String(action['taskId'])),
          asIds(action['remove']).map(token => resolveRef(this.store, goalId, token)),
          asIds(action['add']).map(token => resolveRef(this.store, goalId, token)),
          String(action['reason'] ?? ''),
        )
        acted = true
      } else if (type === 'dispatch_ready') {
        acted = true
      } else if (type === 'milestone') {
        const status = action['status'] === 'planned' || action['status'] === 'superseded' || action['status'] === 'cancelled' ? action['status'] : 'reached'
        await this.store.milestone(goalId, {
          title: String(action['title'] ?? ''),
          objective: String(action['objective'] ?? '汇报路线变化'),
          criteria: String(action['criteria'] ?? ''),
          body: String(action['body'] ?? ''),
          taskIds: asIds(action['taskIds']),
          status,
          milestoneId: action['milestoneId'] ? String(action['milestoneId']) : undefined,
        })
        acted = true
      } else if (type === 'retry_milestone') {
        await this.store.redeliver(goalId, String(action['milestoneId'] ?? action['id'] ?? ''))
        acted = true
      } else if (type === 'wait') {
        const minutes = Number(action['minutes'] ?? 1)
        this.store.setWait(goalId, { at: this.store.now() + minutes * 60_000, reason: String(action['reason'] ?? '等待'), fired: false })
        acted = true
      }
    }
    if (acted) this.store.clearEmpty(goalId)
  }

  private async drain(goalId: string, model: RoleModel): Promise<void> {
    for (const task of this.store.tasks(goalId)) {
      if (task.status !== 'in_review' || this.store.userPaused(task.id)) continue
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const pending = this.store.db.prepare(`SELECT s.id FROM lt_submissions s LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1 WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(task.id) as { id?: string } | undefined
        if (!pending?.id) break
        if (this.store.reviewerFailures(task.id, pending.id) >= 2) {
          this.store.blockUnreviewed(task.id, '验收连续失败，任务循环停止恢复')
          break
        }
        if (!this.store.canRetryReview(task.id)) {
          this.armRecovery(goalId, task.id, model)
          break
        }
        if (!this.takeSlot(goalId, task.id, 1, this.store.reviewerInfraRetryPending(task.id))) break
        await this.reviewOnce(goalId, task.id, pending.id, model, true)
      }
    }
    const started = new Set<string>()
    const wave = new Set(this.store.ready(goalId).map(task => task.id))
    const inflight = new Set<Promise<void>>()
    const launch = () => {
      const mandate = this.store.mandate(goalId)
      const room = mandate.concurrency - inflight.size
      if (room <= 0 || TERMINAL.has(String(this.store.goal(goalId)['status'])) || String(this.store.goal(goalId)['status']) === 'paused') return
      for (const task of this.store.tasks(goalId)) {
        if (this.store.userPaused(task.id)) continue
        if ((task.status === 'in_progress' && (this.store.needsRecovery(task.id) || this.store.needsPauseResume(task.id))) || this.store.canRetryReview(task.id)) wave.add(task.id)
      }
      const ready = this.store.tasks(goalId).filter(task => !this.store.userPaused(task.id) && wave.has(task.id) && !started.has(task.id) && (this.store.ready(goalId).some(item => item.id === task.id) || this.store.needsRecovery(task.id) || this.store.needsPauseResume(task.id) || this.store.canRetryReview(task.id))).slice(0, room)
      for (const task of ready) {
        const reviewing = this.store.canRetryReview(task.id)
        // A role that continues an interrupted attempt is not new work: it must
        // not need the work budget the rest of the task depends on.
        const infrastructure = reviewing
          ? this.store.reviewerInfraRetryPending(task.id)
          : this.store.executorInfraRetryPending(task.id)
        if (!this.takeSlot(goalId, task.id, reviewing ? 1 : 2, infrastructure)) return
        started.add(task.id)
        const taskId = task.id
        const job = (reviewing
          ? this.reviewPending(goalId, taskId, model)
          : this.executeOnce(goalId, taskId, model)).finally(() => {
          inflight.delete(job)
          this.armRecovery(goalId, taskId, model)
          if (this.store.needsRecovery(taskId) || this.store.canRetryReview(taskId)) started.delete(taskId)
        })
        inflight.add(job)
      }
    }
    launch()
    while (inflight.size > 0) {
      await Promise.race(inflight)
      if (TERMINAL.has(String(this.store.goal(goalId)['status']))) break
      launch()
    }
  }

  private async reviewPending(goalId: string, taskId: string, model: RoleModel): Promise<void> {
    const pending = this.store.db.prepare(`SELECT s.id FROM lt_submissions s LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1 WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(taskId) as { id?: string } | undefined
    if (!pending?.id) return
    if (this.store.reviewerFailures(taskId, pending.id) >= 2) {
      this.store.blockUnreviewed(taskId, '验收连续失败，任务循环停止恢复')
      return
    }
    if (!this.store.canRetryReview(taskId)) {
      this.armRecovery(goalId, taskId, model)
      return
    }
    await this.reviewOnce(goalId, taskId, pending.id, model, true)
  }

  private async executeOnce(goalId: string, taskId: string, model: RoleModel): Promise<void> {
    const meta = this.store.meta(taskId)
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const workspace = String(this.store.goal(goalId)['workspace'])
    const recovering = this.store.needsRecovery(taskId)
    const pauseResume = this.store.needsPauseResume(taskId)
    if (!recovering && !pauseResume) {
      try {
        skillBlock(executor.skills)
        assertInputRefs(executor.inputRefs ?? [])
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.store.failBeforeClaim(goalId, taskId, message)
        this.store.release(goalId, 2)
        return
      }
    }
    let claimed: { attemptId: string, sessionId: string, dir: string, chatId?: string }
    try {
      claimed = pauseResume ? this.store.reopenPaused(taskId) : recovering ? this.store.reopenAttempt(taskId) : { ...this.store.claimExecutor(goalId, taskId), chatId: undefined }
    } catch (error) {
      this.store.release(goalId, 2)
      const message = error instanceof Error ? error.message : String(error)
      // A failed claim must leave the ready queue, or the asynchronous pump
      // immediately repeats it without consuming any model-call budget.
      if (String(this.store.goal(goalId)['status']) === 'active') this.store.failBeforeClaim(goalId, taskId, message)
      return
    }
    const mandate = this.store.mandate(goalId)
    const attemptNo = Number((this.store.db.prepare('SELECT n FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { n: number }).n)
    const prior = this.store.db.prepare(`SELECT defects_json FROM lt_reviews WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`).get(taskId) as { defects_json?: string } | undefined
    const resume = recovering || pauseResume ? claimed.chatId : (attemptNo > 1 ? this.store.previousExecutorChat(taskId) ?? undefined : undefined)
    let unused = 2
    let runId: string | undefined
    let prompt = ''
    let closed = false
    // A turn that continues a failed infrastructure attempt is not new work:
    // it finishes the attempt the provider interrupted, so it is charged to
    // the actual call count and not to the effective work budget.
    const previousFailure = recovering
      ? (this.store.db.prepare('SELECT failure_kind FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { failure_kind?: string } | undefined)?.failure_kind
      : undefined
    const infrastructureRecovery = recovering && INFRASTRUCTURE_FAILURE_KINDS.has(String(previousFailure ?? ''))
    // The work charges this attempt took. A turn that ends in a provider fault
    // without delivering anything gives them back: the effective work budget
    // belongs to work that was really done.
    let workCharges = 0
    const take = (kind: 'turn' | 'review' = 'turn') => {
      if (unused <= 0) throw new Error('本轮没有剩余预留，不能占用其他任务的预算')
      // Only the executor's own turn can be a runtime continuation. The review
      // that follows is real work, whatever ended the turn before it.
      if (kind === 'turn' && infrastructureRecovery) this.store.charge(goalId, 'infra')
      else { this.store.charge(goalId, 'work'); workCharges += 1 }
      this.store.release(goalId, 1)
      unused -= 1
    }
    const closeAttempt = (message: string, error?: unknown) => {
      if (closed) return
      closed = true
      const control = this.store.controlDisposition(taskId, claimed.attemptId)
      const trace = (error as { trace?: RoleReply['trace'] } | undefined)?.trace
      if (runId) this.store.finishRun(runId, control ?? 'failed', message, runTrace({ text: '', sessionId: '', ...(trace ? { trace } : {}) }, prompt))
      if (control) return
      const kind = (error as { failureKind?: 'startup_error' | 'resume_error' | 'api_error' | 'blocked' } | undefined)?.failureKind ?? 'execution_error'
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, message, kind, rateLimitSignal(error))
      // A provider fault that delivered nothing must not spend the work
      // budget. A recorded submission is work that was really done, so it
      // keeps its charge.
      const delivered = Boolean(this.store.db.prepare('SELECT id FROM lt_submissions WHERE attempt_id = ?').get(claimed.attemptId))
      if (!delivered && INFRASTRUCTURE_FAILURE_KINDS.has(kind) && workCharges > 0) {
        this.store.creditWork(goalId, workCharges)
        workCharges = 0
      }
    }
    /**
     * The role submitted but the turn did not end normally. The submission stays
     * recorded, yet the task must not advance until the role finishes normally.
     */
    try {
      take()
      prompt = executorPrompt(this.store, taskId, executor, claimed.dir, workspace, attemptNo, prior?.defects_json, resume)
      if (pauseResume) prompt += '\n这是同一次执行被用户暂停后的继续，保留原会话和已有文件，不是新的语义返工。'
      if (recovering) {
        const last = this.store.db.prepare('SELECT error FROM lt_runs WHERE attempt_id = ? AND error IS NOT NULL ORDER BY rowid DESC LIMIT 1').get(claimed.attemptId) as { error?: string } | undefined
        const kind = this.store.db.prepare('SELECT failure_kind FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { failure_kind?: string } | undefined
        const committed = Boolean(this.store.db.prepare('SELECT id FROM lt_submissions WHERE attempt_id = ?').get(claimed.attemptId))
        // The prompt names the real reason. A runtime fault is never reported as
        // "your submission was rejected".
        if (kind?.failure_kind === 'submission_rejected') {
          prompt += `\n上一次提交没有被接受：${last?.error ?? '合同核对未通过'}。按这些缺陷补齐后再次提交。`
        } else if (committed) {
          prompt += `\n上一次执行已经记录了正式提交，但那一轮没有正常结束（${last?.error ?? kind?.failure_kind ?? '回合中断'}）。交付保持有效，不要重做已经完成的工作；确认结果后让这一轮正常结束。`
        } else if (['api_error', 'startup_error', 'resume_error'].includes(kind?.failure_kind ?? '')) {
          prompt += `\n上一次执行因为运行故障中断（${last?.error ?? kind?.failure_kind}），不是提交被拒绝，交付也没有作废。接着完成这次执行并正式提交。`
        } else {
          prompt += `\n上一次执行没有正常结束，没有拿到正式提交。请完成这次执行并正式提交。`
        }
      }
      runId = this.store.recordRun({
        longTermId: goalId, role: 'executor', taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, modelRoute: executor.modelRoute, state: 'running',
      })
      let reply: RoleReply
      let violations: string[] = []
      try {
        const ask = (resumeSessionId?: string, text = prompt) => model.complete({
          role: 'executor',
          submit: body => {
            const submitted = this.store.submitDuringTurn({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
            violations = submitted.violations
            return submitted
          },
          cwd: workspace,
          tools: mandate.allowedTools.some(tool => tool === 'write' || tool === 'shell'),
          modelRoute: executor.modelRoute,
          goalId,
          attemptId: claimed.attemptId,
          ...(resumeSessionId ? { resumeSessionId } : {}),
          allowedTools: mandate.allowedTools,
          prompt: text,
        })
        try {
          reply = await ask(resume)
        } catch (error) {
          if (!(resume && sessionUnavailable(error))) throw error
          await model.abandon?.(resume)
          this.store.clearChat(claimed.attemptId)
          if (!this.store.reserve(goalId, 1)) throw new Error('接续需要另一次调用，不能占用验收或其他任务的预留')
          try {
            this.store.charge(goalId)
          } finally {
            this.store.release(goalId, 1)
          }
          reply = await ask(undefined, `${prompt}\n原会话已确认不可用并已停止。在同一任务下接续，保留已有产物和合同，不要重跑已完成的副作用。`)
        }
      } catch (error) {
        // A failed turn is never proof that the work is done. If a submission was
        // already recorded, it stays recorded and the same role is recovered so the
        // executor can finish; the task only advances on a normal end.
        const message = error instanceof Error ? error.message : String(error)
        closeAttempt(message, error)
        return
      }
      const control = this.store.controlDisposition(taskId, claimed.attemptId)
      if (control) {
        this.store.finishRun(runId, control, undefined, runTrace(reply, prompt))
        return
      }
      if (reply.sessionId) this.store.rememberChat(claimed.attemptId, reply.sessionId)
      // The turn reached a successful end, so a commit recorded during it may
      // now advance the task.
      this.store.markTurnSucceeded(claimed.attemptId)
      if (await this.reviewRecordedSubmission(goalId, taskId, claimed.attemptId, model, runId, prompt, reply, () => take('review'))) return
      const reason = violations.length ? violations.join('；') : 'exit without submission'
      this.store.finishRun(runId, 'failed', reason, runTrace(reply, prompt))
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, reason, violations.length ? 'submission_rejected' : 'exit_without_submission')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      closeAttempt(message)
    } finally {
      this.store.release(goalId, unused)
    }
  }

  async reviewSubmission(goalId: string, taskId: string, submissionId: string, model: RoleModel): Promise<void> {
    if (!this.takeSlot(goalId, taskId, 1, this.store.reviewerInfraRetryPending(taskId))) return
    await this.reviewOnce(goalId, taskId, submissionId, model, true)
  }

  async absorbOwnerReply(goalId: string, text: string, trace?: RoleReply['trace']): Promise<void> {
    this.fireFallback(goalId)
    const session = String(this.store.goal(goalId)['owner_session_id'])
    if (!this.store.acquireLease(goalId, session)) return
    const events = this.store.pendingEvents(goalId)
    try {
      this.store.charge(goalId)
      const mandate = this.store.mandate(goalId)
      const runId = this.store.recordRun({ longTermId: goalId, role: 'owner', sessionId: session, modelRoute: mandate.modelRoute, state: 'running' })
      const decision = extractJson(text) as OwnerDecision
      const epoch = Number(this.store.goal(goalId)['execution_epoch'])
      if (this.stopped(goalId, epoch)) {
        this.store.finishRun(runId, 'cancelled', '停止后丢弃这次决定', { output: text, ...trace })
        return
      }
      this.store.finishRun(runId, 'finished', undefined, { output: text, ...trace })
      await this.apply(goalId, session, decision, epoch)
      this.store.consumeEvents(goalId, events.map(event => Number(event['id'])))
      this.log(goalId, { tick: 'schedule', decision })
    } finally {
      this.store.releaseLease(goalId, session)
    }
  }

  async dispatch(goalId: string, model: RoleModel): Promise<unknown> {
    const status = String(this.store.goal(goalId)['status'])
    if (TERMINAL.has(status)) return { started: [] }
    return { started: this.launch(goalId, model) }
  }

  private pump(goalId: string, model: RoleModel): void {
    if (String(this.store.goal(goalId)['status']) === 'paused') return
    for (const task of this.store.tasks(goalId)) {
      if (task.status === 'in_review') this.store.repairReviewed(task.id)
    }
    const wave = this.waves.get(goalId) ?? new Set<string>()
    const live = this.running.get(goalId) ?? new Map<string, Promise<void>>()
    this.running.set(goalId, live)
    const mandate = this.store.mandate(goalId)
    const room = () => mandate.concurrency - live.size
    for (const task of this.store.tasks(goalId)) {
      if (room() <= 0 || TERMINAL.has(String(this.store.goal(goalId)['status']))) return
      if (!wave.has(task.id) || live.has(task.id) || task.status !== 'in_review' || this.store.userPaused(task.id)) continue
      const pending = this.store.db.prepare(`SELECT s.id FROM lt_submissions s LEFT JOIN lt_reviews r ON r.submission_id = s.id AND r.applied = 1 WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(task.id) as { id?: string } | undefined
      if (!pending?.id) {
        wave.delete(task.id)
        continue
      }
      if (this.store.reviewerFailures(task.id, pending.id) >= 2) {
        this.store.blockUnreviewed(task.id, '验收连续失败，任务循环停止恢复')
        wave.delete(task.id)
        this.finishTask(goalId, task.id)
        continue
      }
      if (!this.store.canRetryReview(task.id)) {
        this.armRecovery(goalId, task.id, model)
        continue
      }
      if (!this.takeSlot(goalId, task.id, 1, this.store.reviewerInfraRetryPending(task.id))) return
      const taskId = task.id
      const submissionId = pending.id
      const job = this.reviewOnce(goalId, taskId, submissionId, model, true).then(() => undefined, error => {
        console.error(`longterm review failed: ${error instanceof Error ? error.message : String(error)}`)
      }).finally(() => {
        live.delete(taskId)
        this.store.repairReviewed(taskId)
        this.armRecovery(goalId, taskId, model)
        const next = this.store.provider.getTask(taskId).status
        if (next === 'in_review' && !this.store.canRetryReview(taskId) && !this.store.recoveryPending(taskId) && !this.store.reviewResourceBlocked(taskId) && !this.store.reviewInfrastructureBlocked(taskId)) {
          this.store.blockUnreviewed(taskId, '验收连续失败，任务循环停止恢复')
          wave.delete(taskId)
        }
        if (next !== 'in_review') wave.delete(taskId)
        this.finishTask(goalId, taskId)
        this.pump(goalId, model)
      })
      live.set(taskId, job)
    }
    for (const task of this.store.tasks(goalId)) {
      if (room() <= 0 || TERMINAL.has(String(this.store.goal(goalId)['status']))) return
      if (!wave.has(task.id) || live.has(task.id) || task.status !== 'in_progress' || !(this.store.needsRecovery(task.id) || this.store.needsPauseResume(task.id))) continue
      if (this.holdForContract(goalId, task.id)) { wave.delete(task.id); continue }
      // The recovery continues an attempt the provider interrupted, so it is
      // reserved on the infrastructure allowance. Otherwise a task whose work
      // budget is nearly spent could not even recover, let alone be reviewed.
      if (!this.takeSlot(goalId, task.id, 2, this.store.executorInfraRetryPending(task.id))) return
      const taskId = task.id
      const job = this.executeOnce(goalId, taskId, model).then(() => undefined, error => {
        console.error(`longterm recover failed: ${error instanceof Error ? error.message : String(error)}`)
      }).finally(() => {
        live.delete(taskId)
        this.armRecovery(goalId, taskId, model)
        const next = this.store.provider.getTask(taskId).status
        if (next !== 'todo' && next !== 'backlog' && !this.store.needsRecovery(taskId) && !this.store.needsPauseResume(taskId) && !this.store.canRetryReview(taskId)) wave.delete(taskId)
        this.finishTask(goalId, taskId)
        this.pump(goalId, model)
      })
      live.set(taskId, job)
    }
    for (const task of this.store.ready(goalId)) {
      if (room() <= 0 || TERMINAL.has(String(this.store.goal(goalId)['status']))) return
      if (live.has(task.id)) continue
      wave.add(task.id)
      if (this.holdForContract(goalId, task.id)) { wave.delete(task.id); continue }
      if (!this.takeSlot(goalId, task.id, 2)) return
      const taskId = task.id
      const job = this.executeOnce(goalId, taskId, model).then(() => undefined, error => {
        console.error(`longterm execute failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      }).finally(() => {
        live.delete(taskId)
        this.armRecovery(goalId, taskId, model)
        const next = this.store.provider.getTask(taskId).status
        if (next !== 'todo' && next !== 'backlog' && !this.store.needsRecovery(taskId) && !this.store.needsPauseResume(taskId) && !this.store.canRetryReview(taskId)) wave.delete(taskId)
        this.finishTask(goalId, taskId)
        this.pump(goalId, model)
      })
      live.set(taskId, job)
    }
  }

  private holdForContract(goalId: string, taskId: string): boolean {
    if (!this.store.contractView(taskId).conflict) return false
    const inserted = this.store.enqueue(goalId, 'contract.confirm', { taskId }, `contract-confirm:${taskId}`)
    if (inserted) this.store.onContractConfirm?.(goalId, taskId)
    return true
  }

  private finishTask(goalId: string, taskId: string): void {
    if (TERMINAL.has(String(this.store.goal(goalId)['status']))) return
    const status = this.store.provider.getTask(taskId).status
    if (status === 'done' || status === 'canceled' || status === 'blocked') this.onTerminal?.(goalId, taskId, status)
    else if (this.store.reviewResourceBlocked(taskId) || this.store.reviewInfrastructureBlocked(taskId)) this.onTerminal?.(goalId, taskId, 'review_blocked')
  }

  private async reviewOnce(goalId: string, taskId: string, submissionId: string, model: RoleModel, charge: boolean): Promise<void> {
    let follow: string | undefined
    try {
      follow = await this.reviewBound(goalId, taskId, submissionId, model, charge)
    } finally {
      if (charge) this.store.release(goalId, 1)
    }
    if (follow) await this.rework(goalId, taskId, model, follow)
  }

  private endReviewAttempt(goalId: string, taskId: string, attemptId: string, submissionId: string): void {
    this.store.endAttempt(attemptId, 'failed')
    if (this.store.reviewerFailures(taskId, submissionId) >= 2) {
      this.store.blockUnreviewed(taskId, '验收连续失败，任务循环停止恢复')
    }
    void goalId
  }

  private takeSlot(goalId: string, taskId: string, count: number, infrastructure = false): boolean {
    const claim = () => infrastructure ? this.store.reserveInfrastructure(goalId, count) : this.store.reserve(goalId, count)
    if (claim()) return true
    const live = this.running.get(goalId)?.size ?? 0
    const queued = this.waves.get(goalId)?.size ?? 0
    if (live === 0 && queued === 0 && this.store.held(goalId) > 0) this.store.release(goalId, this.store.held(goalId))
    if (claim()) return true
    const callsLeft = this.store.callsLeft(goalId)
    const notified = this.store.enqueue(goalId, 'budget.short', { taskId, callsLeft, needed: count }, `budget-short:${goalId}:${count}`)
    if (notified) this.store.onBudgetShort?.(goalId, { taskId, callsLeft, needed: count })
    const reviewWaiting = this.store.tasks(goalId).some(task => task.status === 'in_review')
    if (live === 0 && callsLeft <= 0) this.finish(goalId, 'exhausted', '', '模型调用预算已用完。已有提交保留，没有自动通过。')
    else if (live === 0 && callsLeft < count && !(reviewWaiting && callsLeft >= 1)) {
      this.store.enqueue(goalId, 'budget.short', { taskId, callsLeft, needed: count, blocked: true }, `budget-blocked:${goalId}`)
    }
    return false
  }

  private async reviewBound(goalId: string, taskId: string, submissionId: string, model: RoleModel, charge: boolean): Promise<string | undefined> {
    const bound = this.store.beginReview(taskId, submissionId)
    const meta = this.store.meta(taskId)
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    let submission: { body: unknown } | undefined
    let workspace = ''
    let attemptDir = ''
    let verification: { op: string, ok: boolean, detail: string }[] = []
    let prompt = ''
    let runId = ''
    const resumeSessionId = this.store.reviewerChatId(bound.attemptId)
    try {
      if (charge) this.store.charge(goalId, this.store.reviewerInfrastructureRecovery(bound.attemptId) ? 'infra' : 'work')
      submission = { body: JSON.parse(String(this.store.submission(submissionId)['body_json'])) }
      workspace = String(this.store.goal(goalId)['workspace'])
      attemptDir = join(workspace, '.longterm', 'attempts', String(this.store.submission(submissionId)['attempt_id']))
      const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
      verification = this.store.checkArtifacts(workspace, attemptDir, executor.outputContract, submission?.body ?? {})
      prompt = reviewerPrompt(this.store, taskId, reviewer, submission.body, verification, attemptDir, submissionId)
      runId = this.store.recordRun({
        longTermId: goalId, role: 'reviewer', taskId, attemptId: bound.attemptId, sessionId: bound.sessionId, modelRoute: reviewer.modelRoute, state: 'running',
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.endReviewAttempt(goalId, taskId, bound.attemptId, submissionId)
      // A missing skill is one reason the review cannot start; a broken
      // preparation is another. The event has to name the real reason, or the
      // owner is told to fix a skill that is fine.
      const skill = error instanceof LoopError && error.code === 'SKILL'
      this.store.enqueue(goalId, skill ? 'skill.blocked' : 'review.prepare_failed', { taskId, error: message }, `${skill ? 'skill' : 'prepare'}-review:${taskId}`)
      return
    }
    let reply: RoleReply
    try {
      reply = await model.complete({
        role: 'reviewer',
        cwd: workspace,
        tools: false,
        modelRoute: reviewer.modelRoute,
        goalId,
        attemptId: bound.attemptId,
        ...(resumeSessionId ? { resumeSessionId } : {}),
        rememberSession: sessionId => this.store.rememberChat(bound.attemptId, sessionId),
        prompt,
      })
    } catch (error) {
      const control = this.store.controlDisposition(taskId, bound.attemptId)
      if (!control) {
        const continued = await this.continueStoredReview(goalId, taskId, submissionId, model, runId, prompt)
        if (continued) return continued
      }
      const message = error instanceof Error ? error.message : String(error)
      const trace = (error as { trace?: RoleReply['trace'] } | undefined)?.trace
      this.store.finishRun(runId, control ?? 'failed', message, runTrace({ text: '', sessionId: '', ...(trace ? { trace } : {}) }, prompt))
      if (!control) {
        const kind = (error as { failureKind?: string } | undefined)?.failureKind
        if (resumeSessionId && sessionUnavailable(error)) {
          this.store.blockReviewerSessionLost(taskId, bound.attemptId, bound.sessionId, message)
        } else if (kind && INFRASTRUCTURE_FAILURE_KINDS.has(kind)) {
          const outcome = this.store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, message, kind as 'api_error' | 'startup_error' | 'resume_error', rateLimitSignal(error))
          if (outcome === 'recover') this.armRecovery(goalId, taskId, model)
        } else this.endReviewAttempt(goalId, taskId, bound.attemptId, submissionId)
      }
      return
    }
    const control = this.store.controlDisposition(taskId, bound.attemptId)
    if (control) {
      this.store.finishRun(runId, control, undefined, runTrace(reply, prompt))
      return
    }
    // The reviewer turn reached a successful end, so a verdict it recorded
    // during the turn can now take effect.
    this.store.markTurnSucceeded(bound.attemptId)
    const continuedReply = await this.continueStoredReview(goalId, taskId, submissionId, model, runId, prompt, reply)
    if (continuedReply) return continuedReply
    if (reply.source === 'tool') {
      this.store.finishRun(runId, 'failed', '验收没有调用 longterm_review', runTrace(reply, prompt))
      this.endReviewAttempt(goalId, taskId, bound.attemptId, submissionId)
      return
    }
    this.store.finishRun(runId, 'finished', undefined, runTrace(reply, prompt))
    let verdict: { verdict?: string, score?: number, defects?: string[], evidence?: string[], verification?: unknown[] }
    try {
      verdict = extractJson(reply.text) as { verdict?: string, score?: number, defects?: string[], evidence?: string[] }
    } catch {
      this.endReviewAttempt(goalId, taskId, bound.attemptId, submissionId)
      return
    }
    if (verdict.verdict !== 'PASS' && verdict.verdict !== 'REVISE' && verdict.verdict !== 'REJECT' && verdict.verdict !== 'BLOCKED') {
      this.endReviewAttempt(goalId, taskId, bound.attemptId, submissionId)
      return
    }
    let name = verdict.verdict
    const defects = [...(verdict.defects ?? [])]
    if (name === 'PASS' && verification.some(item => !item.ok)) {
      name = 'REVISE'
      defects.push('确定性核对失败，宿主拒绝 PASS')
    }
    const result = this.store.review({
      taskId,
      submissionId,
      reviewerSessionId: bound.sessionId,
      verdict: name,
      score: verdict.score,
      defects: defects.length > 0 ? defects : (name === 'PASS' ? [] : ['验收输出无法解析，按 REJECT 处理，不视为通过']),
      evidence: verdict.evidence ?? [],
      verification: [...verification, ...(verdict.verification ?? [])],
    })
    this.log(goalId, { review: { taskId, submissionId, verdict: name, status: result.status } })
    return result.status
  }

  private async reviewRecordedSubmission(goalId: string, taskId: string, attemptId: string, model: RoleModel, runId: string, prompt: string, reply: RoleReply | undefined, take: () => void): Promise<boolean> {
    const recorded = this.store.db.prepare(`SELECT s.id, a.status FROM lt_submissions s JOIN lt_attempts a ON a.id = s.attempt_id WHERE s.attempt_id = ?`).get(attemptId) as { id: string, status: string } | undefined
    if (!recorded) return false
    if (recorded.status === 'contract_invalid') {
      this.store.finishRun(runId, 'failed', '正式提交在生效前发生变化', runTrace(reply ?? { text: '', sessionId: '' }, prompt))
      return true
    }
    this.store.finishRun(runId, 'finished', undefined, runTrace(reply ?? { text: '', sessionId: '' }, prompt))
    if (this.store.callsLeft(goalId) <= 0) {
      this.finish(goalId, 'exhausted', '', '预算在验收前用完。提交已保留，任务未自动通过。')
      return true
    }
    take()
    await this.reviewOnce(goalId, taskId, recorded.id, model, false)
    return true
  }

  private async continueStoredReview(goalId: string, taskId: string, submissionId: string, _model: RoleModel, runId: string, prompt: string, reply?: RoleReply): Promise<string | undefined> {
    const prior = this.store.db.prepare('SELECT id FROM lt_reviews WHERE submission_id = ? AND turn_succeeded = 1').get(submissionId) as { id?: string } | undefined
    if (!prior) return undefined
    this.store.finishRun(runId, 'finished', undefined, runTrace(reply ?? { text: '', sessionId: '' }, prompt))
    this.store.repairReviewed(taskId)
    return this.store.provider.getTask(taskId).status || 'done'
  }

  private async rework(goalId: string, taskId: string, model: RoleModel, status: string): Promise<void> {
    if (status !== 'todo') return
    if (!this.takeSlot(goalId, taskId, 2)) return
    await this.executeOnce(goalId, taskId, model)
  }

  private finish(goalId: string, status: string, report: string, reason?: string): void {
    const allowed = status === 'completed' || status === 'exhausted' || status === 'failed' ? status : 'exhausted'
    const owner = this.store.owner(goalId)
    this.store.finishGoal(goalId, owner.sessionId, allowed, report, reason)
    this.log(goalId, { finish: { status: allowed, report } })
  }

  private log(goalId: string, detail: unknown): void {
    if (!this.logFile) return
    mkdirSync(dirnameSafe(this.logFile), { recursive: true })
    appendFileSync(this.logFile, `${JSON.stringify({ at: this.store.now(), goalId, detail })}\n`)
  }
}

function dirnameSafe(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '.'
}

function runTrace(reply: RoleReply, prompt?: string): { prompt?: string, output: string, sessionId?: string, fromSeq?: number, toSeq?: number, unavailable?: string, telemetry?: Record<string, unknown> } {
  return {
    prompt,
    output: reply.text,
    sessionId: reply.trace?.sessionId || reply.sessionId || undefined,
    fromSeq: reply.trace?.fromSeq,
    toSeq: reply.trace?.toSeq,
    unavailable: reply.trace?.unavailable,
    telemetry: reply.trace?.telemetry,
  }
}

export function extractJson(text: string): unknown {
  const fenced = text.match(/```json\s*([\s\S]*?)```/)
  const raw = fenced?.[1] ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  if (!raw || !raw.includes('{')) throw new LoopError('PAYLOAD', '模型没有返回 JSON')
  return JSON.parse(raw)
}

function resolveRef(store: LongTermStore, goalId: string, token: string): string {
  const tasks = store.tasks(goalId)
  if (tasks.some(task => task.id === token || task.identifier === token)) {
    return tasks.find(task => task.id === token || task.identifier === token)!.id
  }
  const titled = tasks.filter(task => task.title === token)
  if (titled.length === 1) return titled[0].id
  throw new LoopError('DEP', `找不到依赖或任务 ${token}`)
}

function asIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(item => String(item))
}

function asRole(value: unknown): RoleInput {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RoleInput : {}
}

export function ownerPrompt(store: LongTermStore, goalId: string, events: unknown[]): string {
  const view = store.view(goalId) as { goal: string, map: unknown, budget: Mandate, callsLeft: number, tasks: unknown[], frontier: unknown }
  const workspace = String(store.goal(goalId)['workspace'])
  return [
    '你是该长程目标的唯一维护者，不是一次性规划者。先确定 Destination。只给已经清楚的问题建 ticket。Fog 保持未说清的未知。',
    '你不生产正式成果，不代替执行者或验收者；读取证据并维护路线、认识和汇报。每次吸收结果检查 Known、Fog 和里程碑，只有变化时更新。必须遵守创建时的目标合同和整体验收标准。',
    '新增 fog 使用 {id,title,description,sourceNodeIds,relatedNodeIds,status,resolvedByKnownIds} 结构，不要新增字符串；已有字符串保留为历史记录。用 selectedTaskIds 选择正在推进的真实任务。',
    '验收按任务目标进行，可补充共享指标 metrics 和独立验收方案 verificationPlan。执行依赖才放 dependsOn。只是认识来源用 {"type":"relate","from":"上游","to":"下游","reason":"为什么可以走","blocks":false}，不要为此阻塞。真实根节点可以没有前置。',
    '任务结束后根据实际提交改地图和依赖。通过不等于继续原路线。routeValid 为 false 表示交付曾经通过，但决定已变，不能再当作当前依据。看到 decision.invalidated 要改依赖或新开任务，不要把失效结果写成仍然有效。证据不够就结束，不要编造正结果。',
    '只输出一个 JSON 对象。示例：{"map":{"fog":[{"id":"F1","title":"未知","description":"为何影响目标","sourceNodeIds":[],"relatedNodeIds":[],"status":"open","resolvedByKnownIds":[]}],"outOfScope":["不做的事"]},"actions":[{"type":"create_task","title":"...","kind":"decision","objective":"...","rationale":"...","dependsOn":[]},{"type":"dispatch_ready"}]}',
    '等待用 {"type":"wait","minutes":1,"reason":"为什么现在不能继续"}，minutes 至少为 1，宿主到点自己继续。阶段汇报用 {"type":"milestone","title":"...","body":"..."}。结束用 {"type":"finish","status":"completed","report":"..."}。',
    `授权模型：${view.budget.modelRoute}。剩余调用：${view.callsLeft}。`,
    `工作区文件：${listWorkspace(workspace).join(', ') || '（空）'}`,
    skillBlock(['longterm-owner']),
    `STATE=${JSON.stringify({ goal: view.goal, contract: (store.view(goalId) as { contract?: unknown }).contract, map: view.map, events, frontier: view.frontier, tasks: compactTasks(view.tasks) })}`,
  ].join('\n')
}

function executorPrompt(store: LongTermStore, taskId: string, spec: RoleSpec, dir: string, workspace: string, attempt: number, defectsJson?: string, resume?: string): string {
  const meta = store.meta(taskId)
  const goalId = String(meta['long_term_id'])
  const contract = store.contractView(taskId)
  return [
    'Ask 模式只是模型通道。必须调用 longterm_submit 完成正式提交。合同要求的产物由会话里的文件工具直接写进工作区，提交里只写产物路径，不要把文件正文放进提交参数。不要因为 Ask 模式停止。',
    `角色：${spec.role}`,
    spec.instruction,
    `用户权威需求（原文、来源及有效版本）：${JSON.stringify(store.requirementContext(goalId, taskId))}。只检查与本任务相关的约束；合同遗漏或弱化用户要求时报告 Owner。`,
    `执行目标：${contract.objective}`,
    `合同版本：${String(meta['contract_version'])}`,
    `验收指标：${contract.conflict ? '指标未经 Owner 确认，不能按其中一套单独交付' : (contract.metrics ?? []).join('；') || '没有单独指标'}`,
    skillBlock(spec.skills),
    `输入材料：${resolveInputs(store, goalId, workspace, dir, spec.inputRefs ?? [])}`,
    `工作区：${workspace}`,
    resume ? `恢复原执行会话 ${resume}。保留该会话里已经写过的文件，只按缺陷修订，不要整包重跑已完成的实验。` : '这是这个任务的第一次执行。',
    `第 ${attempt} 次提交`,
    defectsJson ? `上一轮验收缺陷：${defectsJson}` : '没有上一轮缺陷',
    '只调用 longterm_submit 提交正式结果。工具返回 violations 时，按缺陷补齐后在这个会话里再次提交，不要结束这一轮。工具不会替你写文件，缺什么产物就自己写。',
    'longterm_submit 返回 accepted 后立即结束这个回合。不要查找验收记录、数据库或仓库源码。验收在这个回合结束之后才开始。',
    '写工作区文件时使用会话里已有的写文件工具，由 DSH 执行。',
    `提交参数：summary 一句话说明结果；只有合同需要结构化结果时填写 fields；有文件时用 artifacts 提交工作区路径。字段合同为 ${JSON.stringify(spec.outputContract)}。`,
    '任务编号、会话、合同版本和产物哈希由程序填写，不要自己写。',
    '不要写 PASS，不要把自己标成完成。',
  ].join('\n')
}

function reviewerPrompt(store: LongTermStore, taskId: string, spec: RoleSpec, body: unknown, verification: { op: string, ok: boolean, detail: string }[], attemptDir: string, submissionId: string): string {
  const meta = store.meta(taskId)
  const goalId = String(meta['long_term_id'])
  const workspace = String(store.goal(goalId)['workspace'])
  const contract = store.contractView(taskId)
  const metrics = contract.metrics ?? []
  const plan = contract.plan ?? ''
  const bound = store.db.prepare('SELECT contract_version FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(taskId) as { contract_version?: number } | undefined
  const boundVersion = Number(bound?.contract_version ?? meta['contract_version'])
  const currentVersion = Number(meta['contract_version'])
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as { fields?: unknown }).fields : undefined
  const requiredObservations = store.observationRequirements(taskId)
  const fieldNames = fields && typeof fields === 'object' && !Array.isArray(fields) ? Object.keys(fields) : []
  const submission = store.submission(submissionId)
  const artifactNames = Object.keys(submission['evidence_json'] ? JSON.parse(String(submission['evidence_json'])) : {})
  const calls = [...fieldNames.map(artifact => ({ artifact, kind: 'field' })), ...artifactNames.map(artifact => ({ artifact, kind: 'text' }))]
  return [
    'Ask 模式只是模型通道。必须调用 longterm_review 提交 PASS、REVISE、REJECT 或 BLOCKED。缺少验证能力或隔离不可用时用 BLOCKED，并在 defects 说明缺少的资源；不要当作执行者缺陷。',
    `角色：${spec.role}`,
    spec.instruction,
    `用户权威需求（原文、来源及有效版本）：${JSON.stringify(store.requirementContext(goalId, taskId))}。只检查与本任务相关的约束；合同遗漏或弱化用户要求时报告 Owner。`,
    `执行目标：${contract.objective}`,
    boundVersion === currentVersion ? `这份提交绑定合同 v${boundVersion}，按这一版验收。` : `这份提交绑定合同 v${boundVersion}，当前合同已是 v${currentVersion}。不要按新指标给 PASS。`,
    `验收指标：${contract.conflict ? '指标未经 Owner 确认' : metrics.join('；') || '没有单独指标'}`,
    'REVISE 或 REJECT 的每项缺陷都要指出相关的本任务验收指标及实际观察到的事实；不要添加合同或用户要求之外的字段和指标。defects 和 evidence 的条目使用字符串，结构化观察写进 verification。',
    '可以用 longterm_verify 在提交产物的工作区副本上运行验证命令（例如测试套件、数据复算），命令不经过 shell，被验收的产物不会被改动，结果会记录为与本次提交绑定的观测。命令确实跑不了才用 BLOCKED 并说明缺少的资源。',
    `逐项独立检查任务指标：${JSON.stringify(metrics.map((text, metricIndex) => ({ metricIndex, text, requiresObservation: requiredObservations[metricIndex] })))}。当前提交可观察目标及 longterm_observe 调用参数：${JSON.stringify(calls)}。field 的 artifact 是 fields 中的字段名；text 的 artifact 是绑定产物名。按指标选择适当的观察；使用 longterm_observe 时，在 verification 中关联 metricIndex、observationIds 和具体位置。使用 read/read_image 时，宿主会自动记录与正式产物字节匹配的实际观察，无需重复填写 verification。所有本任务指标都须检查，不得将已列出的任务指标判为不适用。requiresObservation 指定的观测类型不可用时记录 BLOCKED；其他观测不得替代。缺少真实观察不得 PASS。media 仅为技术元数据，不能证明画面、声音或业务质量；无法实际检查时报告能力不足，不要伪装成执行者质量缺陷。`,
    contract.conflict ? '不要用任何一套旧指标判 PASS。要求 Owner 用 longterm_confirm_contract 确认同一份指标。' : '',
    plan ? `验收方案（只用于核验，不能变成新的指标，也不要在 REVISE 里复述完整方案）：${plan}` : '没有单独的验收方案。',
    skillBlock(spec.skills),
    `输入材料：${resolveInputs(store, goalId, workspace, attemptDir, spec.inputRefs ?? [])}`,
    `验收条件：${metrics.join('；')}`,
    `合同：${JSON.stringify(spec.outputContract)}`,
    `宿主只核对自己能安全读取的合同产物。ok 为 false 时不能 PASS。宿主不会执行提交者自己写的命令。`,
    `核对过程：${JSON.stringify(verification)}`,
    '可以使用 read 读取原始输入和交付文本，使用 read_image 查看图片。原生 read 结果会自动绑定已提交的文件版本；只有图像结果与原文件字节一致时才自动绑定。当前缺少可隔离网络的 Shell 和浏览器执行环境，无法安全运行代码、渲染或交互时请 BLOCKED。',
    '提交中的字段与摘要是执行者陈述。先从合同确定检查项，再用程序记录的产物观察核验。',
    `目标合同：${String(store.goal(goalId)['contract_json'] ?? 'null')}。只有实际检查了对应整体条款及其交付时，才在 verification 中写 {"criterionId":"C1","contractVersion":1,"verdict":"satisfied","evidenceRefs":["正式提交ID或合同产物名"],"observationIds":["对应产物的观察 id"],"location":"具体位置、页码或时间码与观察"}；调用 read/read_image 完成原生产物观察时，宿主按 evidenceRefs 自动关联观察，可省略 observationIds。能力不足或未检查不能写 satisfied。技术参数不能替代内容质量检查。`,
    `调用 longterm_review 给出 {"verdict":"PASS|REVISE|REJECT|BLOCKED","score":0,"defects":[],"evidence":[],"verification":[]}。不要补造缺失结果，不要改执行者的文件。`,
    'longterm_review 成功后立即结束这个回合。',
    `SUBMISSION=${JSON.stringify(body)}`,
  ].join('\n')
}

function compactTasks(tasks: unknown[]): unknown[] {
  return (tasks as Record<string, unknown>[]).map(task => ({
    id: task['id'], identifier: task['identifier'], title: task['title'], phase: task['phase'], kind: task['kind'],
    routeValid: task['routeValid'], attemptCount: task['attemptCount'], blockers: task['blockers'],
    reviews: Array.isArray(task['reviews']) ? (task['reviews'] as { verdict?: string }[]).map(review => ({ verdict: review.verdict })) : [],
    evaluation: task['evaluation'],
    latestResult: latestResult(task['submissions']),
  }))
}

function latestResult(submissions: unknown): unknown {
  if (!Array.isArray(submissions) || submissions.length === 0) return null
  const body = (submissions[submissions.length - 1] as { body?: { fields?: unknown, summary?: unknown } }).body
  return { summary: body?.summary ?? null, fields: body?.fields ?? null }
}

function skillBlock(names: string[]): string {
  if (names.length === 0) return ''
  const loaded = names.map(name => {
    const skill = loadSkill(name)
    if (!skill) throw new LoopError('SKILL', `技能 ${name} 不存在或版本不符，停止派发并退回 Owner`)
    return skill
  })
  return loaded.map(skill => `技能 ${skill.name}@${skill.version} 路径 ${skill.path}\n${skill.body}`).join('\n')
}

function assertInputRefs(refs: readonly string[]): void {
  for (const ref of refs) {
    if (ref === 'workspace' || ref === 'submission') continue
    if (ref.includes('\0') || ref.split('/').includes('..')) throw new LoopError('CONTRACT', `输入 ${ref} 超出工作区`)
  }
}

function resolveInputs(store: LongTermStore, goalId: string, workspace: string, attemptDir: string, refs: string[]): string {
  if (refs.length === 0) return '工作区'
  const root = workspaceRoot(workspace)
  return refs.map(ref => describeInput(store, goalId, workspace, root, attemptDir, ref)).join('\n')
}

const INPUT_EXCERPT_LIMIT = 2000
const INPUT_SIZE_LIMIT = 256_000

/**
 * Show the head of an input and say so when it was cut.
 *
 * A silent slice hands the model a partial JSON object that no longer parses,
 * and it cannot tell a short value from a cut one. Every input goes through
 * this one helper so the file, the previous submission and an accepted upstream
 * are cut the same way and say the same thing about it.
 */
function excerpt(label: string, text: string, source?: string): string {
  if (text.length <= INPUT_EXCERPT_LIMIT) return `${label}:${text}`
  const rest = source ? `完整内容按路径读取：${source}` : '需要完整内容时用工具读取'
  return `${label}:${text.slice(0, INPUT_EXCERPT_LIMIT)}…（共 ${text.length} 字符，这里只展示前 ${INPUT_EXCERPT_LIMIT} 字符，${rest}）`
}

function describeInput(store: LongTermStore, goalId: string, workspace: string, root: string, attemptDir: string, ref: string): string {
  if (ref === 'workspace') return `workspace:${workspace}`
  if (ref === 'submission') {
    const path = join(attemptDir, 'submission.json')
    if (!existsSync(path)) return 'submission:还没有上一份提交'
    let info: ReturnType<typeof statSync>
    try { info = statSync(path) } catch { return 'submission:无法确认位置' }
    if (info.size > INPUT_SIZE_LIMIT) return `submission:文件过大，路径 ${path}，按需读取`
    return excerpt('submission', readFileSync(path, 'utf8'), path)
  }
  const upstream = acceptedUpstream(store, goalId, ref)
  if (upstream) return upstream
  if (ref.includes('\0') || ref.split('/').includes('..')) return `${ref}:拒绝，超出工作区`
  const path = ref.startsWith('/') ? ref : join(root, ref)
  if (!existsSync(path)) return `${ref}:缺失，不能当作证据`
  let resolved = path
  try { resolved = realpathSync(path) } catch { return `${ref}:无法确认位置` }
  if (resolved !== root && !resolved.startsWith(`${root}/`)) return `${ref}:拒绝，超出工作区`
  let info: ReturnType<typeof statSync>
  try { info = statSync(resolved) } catch { return `${ref}:无法确认位置` }
  if (info.isDirectory()) return directoryListing(ref, resolved)
  if (!info.isFile()) return `${ref}:不是可读取的文件`
  if (info.size > INPUT_SIZE_LIMIT) return `${ref}:文件过大，路径 ${resolved}，按需读取`
  const bytes = readFileSync(resolved)
  if (bytes.includes(0)) return `${ref}:二进制文件，路径 ${resolved}，不要按文本读取`
  return excerpt(ref, bytes.toString('utf8'), resolved)
}

function directoryListing(ref: string, resolved: string): string {
  let names: string[] = []
  try { names = readdirSync(resolved) } catch { return `${ref}:目录无法列出` }
  const visible = names.filter(name => name !== '.git' && name !== '.longterm')
  const shown = visible.slice(0, 40)
  const lines = shown.map(name => {
    try { return statSync(join(resolved, name)).isDirectory() ? `${name}/` : name } catch { return `${name}?` }
  })
  const extra = visible.length > shown.length ? `\n…另有 ${visible.length - shown.length} 项未列出` : ''
  return `${ref}:目录 ${resolved}。列出 ${lines.length} 项，按路径自行读取，不要把目录当文件读：\n${lines.join('\n')}${extra}`
}

function workspaceRoot(workspace: string): string {
  if (!existsSync(workspace)) mkdirSync(workspace, { recursive: true })
  return realpathSync(workspace)
}

function acceptedUpstream(store: LongTermStore, goalId: string, ref: string): string | undefined {
  const task = store.tasks(goalId).find(item => item.id === ref || item.identifier === ref)
  if (!task) return undefined
  const review = store.db.prepare(`SELECT verdict FROM lt_reviews WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`).get(task.id) as { verdict?: string } | undefined
  if (review?.verdict !== 'PASS' || store.basisStale(task.id)) return `${task.identifier}:已有验收，但当前路线不再采用这份依据`
  const version = Number(store.meta(task.id)['resolution_version'] ?? 1)
  const body = store.db.prepare(`SELECT body_json FROM lt_submissions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`).get(task.id) as { body_json?: string } | undefined
  // The upstream body is JSON, so a silent cut would hand the model an object
  // that no longer parses; the marker says how much is missing instead.
  return excerpt(`${task.identifier}@${version}`, String(body?.body_json ?? ''))
}

function listWorkspace(workspace: string): string[] {
  try {
    return readdirSync(workspace).filter(name => {
      if (name === '.longterm' || name === '.git') return false
      try { return statSync(join(workspace, name)).isFile() || statSync(join(workspace, name)).isDirectory() } catch { return false }
    }).slice(0, 40)
  } catch {
    return []
  }
}
