import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LoopError } from './errors.ts'
import type { Mandate, RoleSpec } from './store.ts'
import { LongTermStore } from './store.ts'

export interface RoleTurn {
  role: 'owner' | 'executor' | 'reviewer'
  prompt: string
  cwd: string
  tools: boolean
  modelRoute: string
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
    this.store.recover()
    for (let tick = 0; tick < maxTicks; tick += 1) {
      const status = String(this.store.goal(goalId)['status'])
      if (TERMINAL.has(status)) return this.store.view(goalId)
      this.fireFallback(goalId)
      const pending = this.store.pendingEvents(goalId)
      const calls = Number(this.store.goal(goalId)['model_calls'])
      if (calls === 0 || pending.length > 0) await this.ownerTick(goalId, model)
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

  private async ownerTick(goalId: string, model: RoleModel): Promise<void> {
    const goal = this.store.goal(goalId)
    if (TERMINAL.has(String(goal['status']))) return
    const session = String(goal['owner_session_id'])
    if (!this.store.acquireLease(goalId, session)) {
      this.store.note('owner.queued', { goalId })
      return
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
      let reply = await model.complete({ role: 'owner', prompt, cwd: String(goal['workspace']), tools: false, modelRoute: mandate.modelRoute })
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
        })
        decision = extractJson(reply.text) as OwnerDecision
      }
      this.store.finishRun(runId, 'finished')
      this.store.consumeEvents(goalId)
      this.apply(goalId, session, decision)
      this.log(goalId, { tick: 'owner', decision })
    } finally {
      this.store.releaseLease(goalId, session)
    }
  }

  private apply(goalId: string, session: string, decision: OwnerDecision): void {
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
          idempotencyKey: action['idempotencyKey'] ? String(action['idempotencyKey']) : undefined,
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
        this.store.milestone(goalId, {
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
    const mandate = this.store.mandate(goalId)
    const wave = this.store.ready(goalId).slice(0, mandate.concurrency).map(task => task.id)
    for (const taskId of wave) {
      if (TERMINAL.has(String(this.store.goal(goalId)['status']))) return
      if (this.store.callsLeft(goalId) < 2) {
        this.finish(goalId, 'exhausted', '剩余预算不够再完成一轮执行和验收。保持原模型。')
        return
      }
      const task = this.store.provider.getTask(taskId)
      if (task.status !== 'todo' && task.status !== 'backlog') continue
      await this.executeOnce(goalId, taskId, model)
    }
  }

  private async executeOnce(goalId: string, taskId: string, model: RoleModel): Promise<void> {
    const claimed = this.store.claimExecutor(goalId, taskId)
    const meta = this.store.meta(taskId)
    const executor = JSON.parse(String(meta['executor_json'])) as RoleSpec
    const mandate = this.store.mandate(goalId)
    const workspace = String(this.store.goal(goalId)['workspace'])
    const attemptNo = Number((this.store.db.prepare('SELECT n FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { n: number }).n)
    const prior = this.store.db.prepare(`SELECT defects_json FROM lt_reviews WHERE task_id = ? ORDER BY created_at DESC LIMIT 1`).get(taskId) as { defects_json?: string } | undefined
    this.store.charge(goalId)
    const runId = this.store.recordRun({
      longTermId: goalId, role: 'executor', taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, modelRoute: mandate.modelRoute, state: 'running',
    })
    let reply: RoleReply
    try {
      reply = await model.complete({
        role: 'executor',
        cwd: workspace,
        tools: true,
        modelRoute: mandate.modelRoute,
        prompt: executorPrompt(executor, claimed.dir, workspace, attemptNo, prior?.defects_json),
      })
    } catch (error) {
      this.store.finishRun(runId, 'failed', error instanceof Error ? error.message : String(error))
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId)
      return
    }
    writeReplyFiles(claimed.dir, reply.files)
    const submissionPath = join(claimed.dir, 'submission.json')
    let body: unknown
    try {
      body = JSON.parse(readFileSync(submissionPath, 'utf8'))
    } catch {
      this.store.finishRun(runId, 'failed', 'exit without submission')
      this.store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId)
      return
    }
    const submitted = this.store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
    this.store.finishRun(runId, 'finished')
    if (this.store.callsLeft(goalId) <= 0) {
      this.finish(goalId, 'exhausted', '预算在验收前用完。提交已保留，任务未自动通过。')
      return
    }
    await this.reviewOnce(goalId, taskId, submitted.submissionId, model)
  }

  private async reviewOnce(goalId: string, taskId: string, submissionId: string, model: RoleModel): Promise<void> {
    const bound = this.store.beginReview(taskId, submissionId)
    const meta = this.store.meta(taskId)
    const reviewer = JSON.parse(String(meta['reviewer_json'])) as RoleSpec
    const mandate = this.store.mandate(goalId)
    const submission = (this.store.view(goalId) as { tasks: { id: string, submissions: { id: string, body: unknown }[] }[] }).tasks
      .find(task => task.id === taskId)?.submissions.find(item => item.id === submissionId)
    this.store.charge(goalId)
    const runId = this.store.recordRun({
      longTermId: goalId, role: 'reviewer', taskId, attemptId: bound.attemptId, sessionId: bound.sessionId, modelRoute: mandate.modelRoute, state: 'running',
    })
    let reply: RoleReply
    try {
      reply = await model.complete({
        role: 'reviewer',
        cwd: String(this.store.goal(goalId)['workspace']),
        tools: false,
        modelRoute: mandate.modelRoute,
        prompt: reviewerPrompt(reviewer, submission?.body),
      })
    } catch (error) {
      this.store.finishRun(runId, 'failed', error instanceof Error ? error.message : String(error))
      this.store.review({
        taskId, submissionId, reviewerSessionId: bound.sessionId, verdict: 'REJECT', defects: ['reviewer 没有完成判断'], evidence: [],
      })
      return
    }
    this.store.finishRun(runId, 'finished')
    let verdict: { verdict?: string, score?: number, defects?: string[], evidence?: string[] }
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
    `授权模型：${view.budget.modelRoute}。剩余调用：${view.callsLeft}。`,
    `工作区文件：${listWorkspace(workspace).join(', ') || '（空）'}`,
    `STATE=${JSON.stringify({ goal: view.goal, map: view.map, events, frontier: view.frontier, tasks: view.tasks })}`,
  ].join('\n')
}

function executorPrompt(spec: RoleSpec, dir: string, workspace: string, attempt: number, defectsJson?: string): string {
  return [
    `角色：${spec.role}`,
    spec.instruction,
    `技能：${spec.skills.join(', ')}`,
    `输入：${spec.inputRefs.join(', ') || '工作区'}`,
    `工作区：${workspace}`,
    `第 ${attempt} 次提交`,
    defectsJson ? `上一轮验收缺陷：${defectsJson}` : '没有上一轮缺陷',
    `必须把正式提交写到 ${join(dir, 'submission.json')}。`,
    `JSON 需要 summary 和 fields，字段合同为 ${JSON.stringify(spec.outputContract)}。`,
    '不要写 PASS，不要把自己标成完成。',
  ].join('\n')
}

function reviewerPrompt(spec: RoleSpec, body: unknown): string {
  return [
    `角色：${spec.role}`,
    spec.instruction,
    `验收条件：${(spec.acceptanceCriteria ?? []).join('；')}`,
    `合同：${JSON.stringify(spec.outputContract)}`,
    `只输出 JSON：{"verdict":"PASS|REVISE|REJECT","score":0,"defects":[],"evidence":[]}。不要补造缺失结果。`,
    `SUBMISSION=${JSON.stringify(body)}`,
  ].join('\n')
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
