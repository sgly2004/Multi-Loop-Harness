import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LoopError } from './errors.ts'
import { loadSkill } from './skills.ts'
import type { Mandate, RoleSpec } from './store.ts'
import { LongTermStore } from './store.ts'

export interface RoleTurn {
  role: 'owner' | 'executor' | 'reviewer'
  prompt: string
  cwd: string
  tools: boolean
  modelRoute: string
  goalId?: string
  resumeSessionId?: string
  signal?: AbortSignal
  allowedTools?: string[]
}

export interface RoleReply {
  text: string
  sessionId: string
  files?: Record<string, string>
}

export interface RoleModel {
  complete(turn: RoleTurn): Promise<RoleReply>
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

export class LongTermEngine {
  readonly store: LongTermStore
  readonly logFile: string | undefined
  constructor(store: LongTermStore, logFile?: string) {
    this.store = store
    this.logFile = logFile
  }

  async run(goalId: string, model: RoleModel, maxTicks = 12): Promise<unknown> {
    this.store.recover(goalId)
    for (let tick = 0; tick < maxTicks; tick += 1) {
      const status = String(this.store.goal(goalId)['status'])
      if (TERMINAL.has(status)) return this.store.view(goalId)
      this.fireFallback(goalId)
      const pending = this.store.pendingEvents(goalId)
      const calls = Number(this.store.goal(goalId)['model_calls'])
      if (calls === 0 || pending.length > 0) {
        const tick = await this.ownerTick(goalId, model)
        if (tick === 'busy') return this.store.view(goalId)
      }
      if (TERMINAL.has(String(this.store.goal(goalId)['status']))) return this.store.view(goalId)
      await this.drain(goalId, model)
      const after = String(this.store.goal(goalId)['status'])
      if (TERMINAL.has(after)) return this.store.view(goalId)
      const quiet = this.store.pendingEvents(goalId).length === 0 && this.store.runningCount(goalId) === 0 && this.store.ready(goalId).length === 0
      if (quiet && this.waitingForFuture(goalId)) return this.store.view(goalId)
      if (quiet) {
        const streak = this.store.bumpEmpty(goalId)
        if (streak >= 2) {
          this.finish(goalId, 'exhausted', '没有可执行的后继，也没有新的路线决定。循环停止，不编造成果。')
          return this.store.view(goalId)
        }
        this.store.enqueue(goalId, 'owner.continue', { reason: 'no successor' }, `continue:${tick}`)
      }
    }
    this.finish(goalId, 'exhausted', '达到本轮调度上限，停止派发。')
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
    if (!raw) return
    const wait = JSON.parse(String(raw)) as { at: number, reason: string, fired?: boolean }
    if (wait.fired || this.store.now() < wait.at) return
    this.store.enqueue(goalId, 'timer.fallback', { reason: wait.reason }, `timer:${wait.at}`)
    this.store.setWait(goalId, { ...wait, fired: true, at: wait.at, reason: wait.reason })
    this.store.setStatus(goalId, 'active')
  }

  private async ownerTick(goalId: string, model: RoleModel): Promise<'busy' | 'done'> {
    const goal = this.store.goal(goalId)
    if (TERMINAL.has(String(goal['status']))) return 'done'
    const session = String(goal['owner_session_id'])
    if (!this.store.acquireLease(goalId, session)) {
      this.store.note('owner.queued', { goalId })
      return 'busy'
    }
    const events = this.store.pendingEvents(goalId)
    try {
      if (this.store.callsLeft(goalId) <= 0) {
        this.finish(goalId, 'exhausted', '模型预算用完。保持原模型，不再派发。')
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
        this.store.finishRun(runId, 'cancelled', '停止后丢弃这次决定', { prompt, output: reply.text })
        return
      }
      this.store.finishRun(runId, 'finished', undefined, { prompt, output: reply.text })
      await this.apply(goalId, session, decision, epoch)
      this.store.consumeEvents(goalId, events.map(event => Number(event['id'])))
      this.log(goalId, { tick: 'owner', decision })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.store.failOpenRuns(goalId, message)
      this.store.enqueue(goalId, 'owner.retry', { error: message }, `owner-retry:${this.store.now()}`)
      this.log(goalId, { ownerError: message })
      console.error(`longterm owner tick failed: ${message}`)
    } finally {
      this.store.releaseLease(goalId, session)
    }
    return 'done'
  }

  private stopped(goalId: string, epoch: number): boolean {
    const goal = this.store.goal(goalId)
    return String(goal['status']) === 'cancelled' || Number(goal['execution_epoch']) !== epoch
  }

  private async apply(goalId: string, session: string, decision: OwnerDecision, epoch: number): Promise<void> {
    if (this.stopped(goalId, epoch)) return
    if (decision.map) this.store.updateMap(goalId, decision.map, session)
    for (const item of decision.evaluations ?? []) {
      this.store.evaluate(goalId, session, item)
    }
    const terminalTasks = (this.store.view(goalId) as { tasks: { id: string, phase: string, evaluation: unknown }[] }).tasks
    for (const task of terminalTasks) {
      if (['accepted', 'cancelled', 'blocked'].includes(task.phase) && !task.evaluation) this.store.ensureEvaluation(task.id)
    }
    let acted = false
    for (const action of decision.actions ?? []) {
      const type = String(action['type'] ?? '')
      if (type === 'finish') {
        this.finish(goalId, String(action['status'] ?? 'completed'), String(action['report'] ?? ''))
        acted = true
        return
      }
      if (type === 'create_task') {
        this.store.createTask(goalId, session, {
          title: String(action['title']),
          kind: action['kind'] === 'execution' ? 'execution' : 'decision',
          method: action['method'] ? String(action['method']) : undefined,
          objective: String(action['objective']),
          rationale: String(action['rationale'] ?? ''),
          dependsOn: asIds(action['dependsOn']).map(token => resolveRef(this.store, goalId, token)),
          attemptBudget: typeof action['attemptBudget'] === 'number' ? action['attemptBudget'] : undefined,
          executor: asRole(action['executor']),
          reviewer: asRole(action['reviewer']),
          idempotencyKey: action['idempotencyKey'] ? String(action['idempotencyKey']) : String(action['title'] ?? ''),
        })
        acted = true
      } else if (type === 'cancel_task') {
        this.store.cancelTask(goalId, session, resolveRef(this.store, goalId, String(action['taskId'])), String(action['reason'] ?? 'owner 取消'))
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
        await this.store.milestone(goalId, {
          title: String(action['title']),
          objective: String(action['objective'] ?? '汇报路线变化'),
          criteria: String(action['criteria'] ?? ''),
          body: String(action['body'] ?? ''),
          taskIds: asIds(action['taskIds']),
        })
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
      if (task.status !== 'in_review') continue
      const pending = this.store.db.prepare(`SELECT s.id FROM lt_submissions s LEFT JOIN lt_reviews r ON r.submission_id = s.id WHERE s.task_id = ? AND r.id IS NULL ORDER BY s.rowid DESC LIMIT 1`).get(task.id) as { id?: string } | undefined
      if (pending?.id) await this.reviewOnce(goalId, task.id, pending.id, model)
    }
    const started = new Set<string>()
    const inflight = new Set<Promise<void>>()
    const launch = () => {
      const mandate = this.store.mandate(goalId)
      const room = mandate.concurrency - inflight.size
      if (room <= 0 || TERMINAL.has(String(this.store.goal(goalId)['status']))) return
      const ready = this.store.ready(goalId).filter(task => !started.has(task.id)).slice(0, room)
      for (const task of ready) {
        if (this.store.callsLeft(goalId) < 2) {
          this.finish(goalId, 'exhausted', '剩余预算不够再完成一轮执行和验收。保持原模型。')
          return
        }
        started.add(task.id)
        const job = this.executeOnce(goalId, task.id, model).finally(() => { inflight.delete(job) })
        inflight.add(job)
      }
    }
    launch()
    while (inflight.size > 0) {
      await Promise.race(inflight)
      if (TERMINAL.has(String(this.store.goal(goalId)['status']))) break
      if (this.store.pendingEvents(goalId).length > 0) await this.ownerTick(goalId, model)
      launch()
    }
  }

  private async executeOnce(goalId: string, taskId: string, model: RoleModel): Promise<void> {
    const claimed = this.store.claimExecutor(goalId, taskId)
    const meta = this.store.meta(taskId)
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const mandate = this.store.mandate(goalId)
    const workspace = String(this.store.goal(goalId)['workspace'])
    const attemptNo = Number((this.store.db.prepare('SELECT n FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { n: number }).n)
    const prior = this.store.db.prepare(`SELECT defects_json FROM lt_reviews WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`).get(taskId) as { defects_json?: string } | undefined
    const resume = attemptNo > 1 ? this.store.previousExecutorChat(taskId) ?? undefined : undefined
    this.store.charge(goalId)
    const prompt = executorPrompt(executor, claimed.dir, workspace, attemptNo, prior?.defects_json, resume)
    const runId = this.store.recordRun({
      longTermId: goalId, role: 'executor', taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, modelRoute: mandate.modelRoute, state: 'running',
    })
    let reply: RoleReply
    try {
      reply = await model.complete({
        role: 'executor',
        cwd: workspace,
        tools: mandate.allowedTools.some(tool => tool === 'write' || tool === 'shell'),
        modelRoute: mandate.modelRoute,
        goalId,
        resumeSessionId: resume,
        allowedTools: mandate.allowedTools,
        prompt,
      })
    } catch (error) {
      this.store.finishRun(runId, 'failed', error instanceof Error ? error.message : String(error), { prompt, output: '' })
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId)
      return
    }
    if (reply.sessionId) this.store.rememberChat(claimed.attemptId, reply.sessionId)
    writeReplyFiles(claimed.dir, reply.files)
    const submissionPath = join(claimed.dir, 'submission.json')
    let body: unknown
    try {
      body = JSON.parse(readFileSync(submissionPath, 'utf8'))
    } catch {
      this.store.finishRun(runId, 'failed', 'exit without submission', { prompt, output: reply.text })
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId)
      return
    }
    const submitted = this.store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
    this.store.finishRun(runId, 'finished', undefined, { prompt, output: reply.text })
    if (submitted.rejected) return
    if (this.store.callsLeft(goalId) <= 0) {
      this.finish(goalId, 'exhausted', '预算在验收前用完。提交已保留，任务未自动通过。')
      return
    }
    await this.reviewOnce(goalId, taskId, submitted.submissionId, model)
  }

  async reviewSubmission(goalId: string, taskId: string, submissionId: string, model: RoleModel): Promise<void> {
    await this.reviewOnce(goalId, taskId, submissionId, model)
  }

  private async reviewOnce(goalId: string, taskId: string, submissionId: string, model: RoleModel): Promise<void> {
    const bound = this.store.beginReview(taskId, submissionId)
    const meta = this.store.meta(taskId)
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    const mandate = this.store.mandate(goalId)
    const submission = (this.store.view(goalId) as { tasks: { id: string, submissions: { id: string, body: unknown }[] }[] }).tasks
      .find(task => task.id === taskId)?.submissions.find(item => item.id === submissionId)
    this.store.charge(goalId)
    const workspace = String(this.store.goal(goalId)['workspace'])
    const attemptDir = join(workspace, '.longterm', 'attempts', String(this.store.submission(submissionId)['attempt_id']))
    const verification = verifySubmission(workspace, submission?.body, reviewer.outputContract)
    const prompt = reviewerPrompt(reviewer, submission?.body, artifactExcerpt(workspace, attemptDir), verification)
    const runId = this.store.recordRun({
      longTermId: goalId, role: 'reviewer', taskId, attemptId: bound.attemptId, sessionId: bound.sessionId, modelRoute: mandate.modelRoute, state: 'running',
    })
    let reply: RoleReply
    try {
      reply = await model.complete({
        role: 'reviewer',
        cwd: workspace,
        tools: false,
        modelRoute: mandate.modelRoute,
        goalId,
        prompt,
      })
    } catch (error) {
      this.store.finishRun(runId, 'failed', error instanceof Error ? error.message : String(error), { prompt, output: '' })
      this.store.review({
        taskId, submissionId, reviewerSessionId: bound.sessionId, verdict: 'REJECT', defects: ['reviewer 没有完成判断'], evidence: [],
      })
      return
    }
    this.store.finishRun(runId, 'finished', undefined, { prompt, output: reply.text })
    let verdict: { verdict?: string, score?: number, defects?: string[], evidence?: string[], verification?: unknown[] }
    try {
      verdict = extractJson(reply.text) as { verdict?: string, score?: number, defects?: string[], evidence?: string[] }
    } catch {
      verdict = { verdict: 'REJECT', defects: ['验收输出不是 JSON'], evidence: [] }
    }
    const name = verdict.verdict === 'PASS' || verdict.verdict === 'REVISE' || verdict.verdict === 'REJECT' ? verdict.verdict : 'REJECT'
    const result = this.store.review({
      taskId,
      submissionId,
      reviewerSessionId: bound.sessionId,
      verdict: name,
      score: verdict.score,
      defects: verdict.defects ?? ['验收输出无法解析，按 REJECT 处理，不视为通过'],
      evidence: verdict.evidence ?? [],
      verification: [...verification, ...(verdict.verification ?? [])],
    })
    this.log(goalId, { review: { taskId, submissionId, verdict: name, status: result.status } })
    if (result.status === 'todo') await this.executeOnce(goalId, taskId, model)
  }

  private finish(goalId: string, status: string, report: string): void {
    const allowed = status === 'completed' || status === 'exhausted' || status === 'failed' ? status : 'exhausted'
    this.store.setStatus(goalId, allowed, report)
    const owner = this.store.owner(goalId)
    for (const task of this.store.tasks(goalId)) {
      if (task.status === 'done' || task.status === 'canceled') continue
      try { this.store.provider.cancel(task.id, this.store.provider.getTask(task.id).version, owner) } catch { /* already terminal */ }
    }
    this.store.releaseLease(goalId, owner.sessionId)
    this.store.note('goal.finished', { goalId, status: allowed, report })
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

function asRole(value: unknown): RoleSpec {
  const record = (value ?? {}) as Record<string, unknown>
  const contract = (record['outputContract'] ?? {}) as RoleSpec['outputContract']
  return {
    role: String(record['role'] ?? ''),
    instruction: String(record['instruction'] ?? ''),
    skills: Array.isArray(record['skills']) ? record['skills'].map(item => String(item)) : [],
    inputRefs: Array.isArray(record['inputRefs']) ? record['inputRefs'].map(item => String(item)) : [],
    outputContract: contract,
    acceptanceCriteria: Array.isArray(record['acceptanceCriteria']) ? record['acceptanceCriteria'].map(item => String(item)) : [],
    modelRoute: String(record['modelRoute'] ?? ''),
  }
}

function writeReplyFiles(dir: string, files: Record<string, string> | undefined): void {
  if (!files) return
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, body)
  }
}

function ownerPrompt(store: LongTermStore, goalId: string, events: unknown[]): string {
  const view = store.view(goalId) as { goal: string, map: unknown, budget: Mandate, callsLeft: number, tasks: unknown[], frontier: unknown }
  const workspace = String(store.goal(goalId)['workspace'])
  return [
    '你是该长程目标的唯一维护者，不是一次性规划者。先确定 Destination。只给已经清楚的问题建 ticket。Fog 保持未说清的未知。',
    '每个任务都要设计 executor 和 reviewer 的 role、instruction、skills、inputRefs、outputContract、acceptanceCriteria，并且 modelRoute 必须等于授权模型。',
    '任务结束后根据实际提交改地图和依赖。通过不等于继续原路线。证据不够就结束，不要编造正结果。',
    '只输出一个 JSON 对象。示例：{"map":{"destination":"...","fog":["还不知道的一点"],"outOfScope":["不做的事"]},"actions":[{"type":"create_task","title":"...","kind":"decision","objective":"...","rationale":"...","dependsOn":[],"executor":{"role":"...","instruction":"...","skills":["investigate"],"inputRefs":["workspace"],"outputContract":{"requiredFields":["result"],"requiredArtifacts":["submission.json"]},"acceptanceCriteria":["有 result"],"modelRoute":"必须等于授权模型"},"reviewer":{"role":"...","instruction":"只检查提交，不要补结果","skills":["independent-review"],"inputRefs":["submission"],"outputContract":{"requiredFields":["verdict"]},"acceptanceCriteria":["证据和结论一致"],"modelRoute":"必须等于授权模型"}},{"type":"dispatch_ready"}]}',
    '等待用 {"type":"wait","minutes":1,"reason":"为什么现在不能继续"}，minutes 至少为 1，宿主到点自己继续。阶段汇报用 {"type":"milestone","title":"...","body":"..."}。结束用 {"type":"finish","status":"completed","report":"..."}。',
    `授权模型：${view.budget.modelRoute}。剩余调用：${view.callsLeft}。`,
    `工作区文件：${listWorkspace(workspace).join(', ') || '（空）'}`,
    skillBlock(['longterm-owner']),
    `STATE=${JSON.stringify({ goal: view.goal, map: view.map, events, frontier: view.frontier, tasks: compactTasks(view.tasks) })}`,
  ].join('\n')
}

function executorPrompt(spec: RoleSpec, dir: string, workspace: string, attempt: number, defectsJson?: string, resume?: string): string {
  return [
    `角色：${spec.role}`,
    spec.instruction,
    skillBlock(spec.skills),
    `输入材料：${resolveInputs(workspace, dir, spec.inputRefs)}`,
    `工作区：${workspace}`,
    resume ? `恢复原执行会话 ${resume}。保留该会话里已经写过的文件，只按缺陷修订，不要整包重跑已完成的实验。` : '这是这个任务的第一次执行。',
    `第 ${attempt} 次提交`,
    defectsJson ? `上一轮验收缺陷：${defectsJson}` : '没有上一轮缺陷',
    `必须把正式提交写到 ${join(dir, 'submission.json')}。`,
    `JSON 需要 summary 和 fields，字段合同为 ${JSON.stringify(spec.outputContract)}。`,
    '不要写 PASS，不要把自己标成完成。',
  ].join('\n')
}

function reviewerPrompt(spec: RoleSpec, body: unknown, artifacts: string, verification: { op: string, ok: boolean, detail: string }[]): string {
  return [
    `角色：${spec.role}`,
    spec.instruction,
    skillBlock(spec.skills),
    `验收条件：${(spec.acceptanceCriteria ?? []).join('；')}`,
    `合同：${JSON.stringify(spec.outputContract)}`,
    `宿主重读了合同产物，并重跑了提交里的 command。只有核对结果里 ok 为 false 时才不能 PASS；没有核对项就按提交和产物判断。`,
    `核对过程：${JSON.stringify(verification)}`,
    `原始产物摘录：${artifacts || '没有读到合同要求之外的文件'}`,
    `只输出 JSON：{"verdict":"PASS|REVISE|REJECT","score":0,"defects":[],"evidence":[],"verification":[]}。不要补造缺失结果，不要改执行者的文件。`,
    `SUBMISSION=${JSON.stringify(body)}`,
  ].join('\n')
}

function verifySubmission(workspace: string, body: unknown, contract: unknown): { op: string, ok: boolean, detail: string }[] {
  const checks: { op: string, ok: boolean, detail: string }[] = []
  const required = contract && typeof contract === 'object' && Array.isArray((contract as { requiredArtifacts?: unknown }).requiredArtifacts)
    ? (contract as { requiredArtifacts: unknown[] }).requiredArtifacts.map(item => String(item))
    : []
  for (const name of required) {
    if (name === 'submission.json') continue
    const path = join(workspace, name)
    if (!path.startsWith(workspace)) {
      checks.push({ op: 'read', ok: false, detail: `${name} 超出工作区` })
      continue
    }
    if (!existsSync(path)) {
      checks.push({ op: 'read', ok: false, detail: `${name} 不存在` })
      continue
    }
    checks.push({ op: 'read', ok: true, detail: `${name}:${readFileSync(path, 'utf8').slice(0, 500)}` })
  }
  const record = body && typeof body === 'object' ? body as { command?: unknown, fields?: { command?: unknown } } : {}
  const command = typeof record.command === 'string'
    ? record.command.trim()
    : typeof record.fields?.command === 'string' ? record.fields.command.trim() : ''
  if (!command) return checks
  if (!safeReviewCommand(command)) {
    checks.push({ op: 'exec', ok: false, detail: `拒绝重跑：${command}` })
    return checks
  }
  const result = spawnSync('sh', ['-c', command], { cwd: workspace, timeout: 20_000, encoding: 'utf8' })
  checks.push({
    op: 'exec',
    ok: result.status === 0,
    detail: `exit ${result.status ?? 'null'}\n${result.stdout || ''}${result.stderr || ''}`.slice(0, 800),
  })
  return checks
}

function safeReviewCommand(command: string): boolean {
  return command.length > 0 && command.length < 400 && !/[;&|`$<>]|\brm\b|\bmv\b|\bdd\b|\bchmod\b|\bcurl\b|\bwget\b/.test(command)
}

function compactTasks(tasks: unknown[]): unknown[] {
  return (tasks as Record<string, unknown>[]).map(task => ({
    id: task['id'], identifier: task['identifier'], title: task['title'], phase: task['phase'], kind: task['kind'],
    attemptCount: task['attemptCount'], blockers: task['blockers'],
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
  const loaded = names.map(name => loadSkill(name)).filter(item => item !== null)
  if (loaded.length === 0) return '技能正文：没有加载到。'
  return loaded.map(skill => `技能 ${skill.name}@${skill.version} 路径 ${skill.path}\n${skill.body}`).join('\n')
}

function resolveInputs(workspace: string, attemptDir: string, refs: string[]): string {
  if (refs.length === 0) return '工作区'
  return refs.map(ref => {
    if (ref === 'workspace') return `workspace:${workspace}`
    if (ref === 'submission') {
      const path = join(attemptDir, 'submission.json')
      return existsSync(path) ? readFileSync(path, 'utf8').slice(0, 2000) : 'submission:还没有上一份提交'
    }
    const path = ref.startsWith('/') ? ref : join(workspace, ref)
    if (!path.startsWith(workspace) || !existsSync(path)) return `${ref}:缺失`
    return `${ref}:${readFileSync(path, 'utf8').slice(0, 2000)}`
  }).join('\n')
}

function artifactExcerpt(workspace: string, attemptDir: string): string {
  const path = join(attemptDir, 'submission.json')
  const parts = [existsSync(path) ? readFileSync(path, 'utf8').slice(0, 2000) : '']
  try {
    for (const name of readdirSync(workspace)) {
      if (name.startsWith('.')) continue
      const file = join(workspace, name)
      if (statSync(file).isFile()) parts.push(`${name}:${readFileSync(file, 'utf8').slice(0, 500)}`)
    }
  } catch { /* workspace may be empty */ }
  return parts.filter(Boolean).join('\n').slice(0, 4000)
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

export function openEngine(path: string, now?: () => number, logFile?: string): LongTermEngine {
  return new LongTermEngine(new LongTermStore(path, now), logFile)
}
