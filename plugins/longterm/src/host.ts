import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { abortGoal } from './cursor-model.ts'
import { LongTermEngine, sessionUnavailable, type RoleModel, type RoleReply, type RoleTurn } from './engine.ts'
import { LoopError } from './errors.ts'
import { buildOwnerInput, type OwnerTrigger } from './owner-input.ts'
import { sessionTelemetry } from './session-telemetry.ts'
import { classifyTermination, isSuccessfulTermination, terminationMessage, COMMITTED_RELEASE_HOOK } from './termination.ts'
import { LongTermStore, normalizeMetrics, type GoalContract, type Mandate, type UserRequirement } from './store.ts'

interface JobHandle {
  id: string
  append(text: string): void
}

interface DshMessage {
  id?: string
  role?: string
  content?: { type?: string, text?: string, [key: string]: unknown }[]
  text?: string
  source?: { kind?: string }
}

interface DshAgent {
  id?: string
  followup?(message: unknown): void
  whenIdle?(): Promise<void>
  cancel?(reason: { kind: string, reason?: string }): void
  inject(message: unknown): void
  session: {
    id?: string
    deriveMessages?: () => DshMessage[]
    snapshotEvents?: () => { seq?: number, type?: string, data?: { turn?: number, reason?: { kind?: string }, content?: { text?: string }[], message?: { id?: string, role?: string, content?: { type?: string, text?: string }[] } } }[]
  }
  inbox?: { nextTurn?: { id?: string }[], nextStep?: { id?: string }[] }
}

interface SubagentResult {
  output?: { type?: string, text?: string }[]
  diagnostic?: string
  stopReason?: string
}

export function modelRouteOptions(route: string): { provider?: string, model: string } {
  if (route === 'step-5' || route === 'step/step-5') return { provider: 'step', model: 'step-5' }
  if (route === 'deepseek-v4-flash' || route === 'bupt/deepseek-v4-flash' || route === 'step/deepseek-v4-flash') return { provider: 'bupt', model: 'deepseek-v4-flash' }
  return { model: route }
}

export interface DshServices {
  jobs?: {
    attachController(name: string): () => void
    start(spec: {
      kind: string
      label: string
      run(job: JobHandle): { cancel(reason?: string): void, done: Promise<{ status: 'completed' | 'killed' | 'failed', detail?: string, result?: string }> }
    }): string
  }
  schedule?: {
    create(request: {
      title: string
      prompt: string
      timing: { kind: 'at', at: string }
      target?: { kind: 'session', sessionId: string }
    }, actorSessionId?: string): Promise<{ id: string }>
    edit?(request: { id: string, action: 'delete' }, actorSessionId?: string): Promise<unknown>
  }
  subagents?: {
    startActivation(spec: {
      childId?: string
      provider: string
      parent: DshAgent
      label: string
      prompt: { type: 'text', text: string }[]
      cwd?: string
      signal: AbortSignal
      delivery: 'caller'
      agentOptions?: { model?: string }
    }): Promise<{ childId: string, result: Promise<SubagentResult>, dispose(): Promise<void> }>
    sendMessage?(sender: DshAgent, targetId: string, content: { type: 'text', text: string }[], options: { signal?: AbortSignal }): Promise<unknown>
  }
  sessionController?: {
    create(request: { cwd?: string }): Promise<{ sessionId: string }>
    resolveAgent?(sessionId: string): Promise<{ agent?: DshAgent, error?: { message?: string } }>
  }
  agents?: { get(id: string): DshAgent | undefined }
  sessions?: { flush(session: unknown): Promise<boolean> }
}

interface FetchHost {
  connection: { fetch: { register: (route: FetchRoute) => () => void } }
}

interface FetchRoute {
  path: string
  methods: string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response> | Response
}

export interface LongTermConfig {
  dataDir?: string
  agentBin?: string
  model?: string
  maxModelCalls?: number
}

let current: { store: LongTermStore, engine: LongTermEngine, config: LongTermConfig, services?: DshServices } | undefined
const loopWatchers: ((event: { goalId: string, taskId?: string, status?: string, kind: 'note' | 'terminal' }) => void)[] = []

export function subscribeLoopEvents(listener: (event: { goalId: string, taskId?: string, status?: string, kind: 'note' | 'terminal' }) => void): () => void {
  loopWatchers.push(listener)
  return () => {
    const index = loopWatchers.indexOf(listener)
    if (index >= 0) loopWatchers.splice(index, 1)
  }
}
const jobs = new Map<string, Promise<unknown>>()

export function runtime(config: LongTermConfig | undefined, services?: DshServices) {
  if (current) return current
  const dataDir = process.env.MLH_LONGTERM_DATA || config?.dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'longterm', 'longterm.sqlite') : '')
  if (!dataDir) throw new Error('longterm 需要 dataDir 或 DSH_HOME')
  mkdirSync(dirname(dataDir), { recursive: true })
  const store = new LongTermStore(dataDir)
  store.activeGoalIds = () => [...jobs.keys()]
  store.onTasksCanceled = cancelRoleSessions
  store.onGoalFinished = (id, reason, chatIds) => {
    stops.get(id)?.abort()
    stops.delete(id)
    abortGoal(id)
    cancelRoleSessions([...new Set([...chatIds, ...(liveChildren.get(id) ?? [])])])
    liveChildren.delete(id)
    scheduledAt.delete(id)
    const scheduleId = store.goal(id)['dsh_schedule_id']
    if (scheduleId && services?.schedule?.edit) {
      void services.schedule.edit({ id: String(scheduleId), action: 'delete' }).then(() => store.clearSchedule(id)).catch(error => store.note('schedule.cleanup_failed', { id, error: String(error) }))
    }
    store.note('goal.cleanup', { id, reason })
  }
  store.onBudgetShort = goalId => queueOwnerWake(goalId)
  store.onContractConfirm = goalId => queueOwnerWake(goalId)
  store.onEvent = goalId => { for (const listener of loopWatchers) listener({ goalId, kind: 'note' }) }
  store.recover()
  const engine = new LongTermEngine(store, join(dirname(dataDir), 'loop.jsonl'))
  engine.onTerminal = (goalId, taskId, status) => {
    const version = store.provider.getTask(taskId).version
    store.enqueue(goalId, 'owner.task_terminal', { taskId, status }, `terminal:${taskId}:${version}`)
    queueOwnerWake(goalId)
    for (const listener of loopWatchers) listener({ goalId, taskId, status, kind: 'terminal' })
  }
  current = { store, engine, config: config ?? {}, services }
  if (services?.sessionController && services.agents && services.sessions) {
    store.deliverNotice = (goalId, milestoneId, body) => deliverMilestone(goalId, milestoneId, body)
  }
  const due: string[] = []
  for (const row of store.db.prepare(`SELECT id, status, wait_json FROM lt_goals`).all() as { id: string, status: string, wait_json?: string }[]) {
    if (['completed', 'exhausted', 'failed', 'cancelled'].includes(row.status) && store.goal(row.id)['finish_reason'] && store.goal(row.id)['dsh_schedule_id']) {
      store.finishGoal(row.id, store.owner(row.id).sessionId, row.status, '', undefined, row.status === 'cancelled')
    }
    if (row.status === 'waiting') {
      const wait = row.wait_json ? JSON.parse(row.wait_json) as { at?: number, fired?: boolean } : {}
      if (wait.fired || (wait.at ?? 0) <= Date.now()) due.push(row.id)
      else arm(row.id)
    }
    if (row.status === 'active') startRun(row.id, true)
    if (row.status === 'waiting' && ownerEvents(store, row.id).length) queueOwnerWake(row.id)
  }
  void recoverDueWaits(due)
  return current
}

export function apply(ctx: FetchHost & DshServices, config: LongTermConfig | undefined): void {
  if (ctx.jobs) ctx.jobs.attachController('longterm')
  const app = runtime(config, ctx)
  const events = ctx as FetchHost & DshServices & {
    on?: {
      (name: 'tools/pre-execute', listener: (exec: { name?: string, agent?: { id?: string } }, next: () => Promise<{ kind: string, reason?: string }>) => Promise<{ kind: string, reason?: string }>): void
      (name: 'agent/created', listener: (payload: { agent: DshAgent }) => void): void
      (name: 'agent/pre-step', listener: (payload: { agent: DshAgent, turn: number }, next: () => Promise<OwnerStep>) => Promise<OwnerStep>): void
      (name: 'agent/turn-stopping', listener: (payload: { agent: DshAgent }) => void): void
      (name: 'agent/status', listener: (payload: { agent: DshAgent, status: string }) => void): void
    }
  }
  events.on?.('tools/pre-execute', async (exec, next) => {
    if (exec.agent?.id && reviewerSession(app.store, exec.agent.id) && !reviewerToolNames.has(exec.name ?? '')) {
      return { kind: 'deny', reason: 'Reviewer 只能使用只读的验收观察和提交工具' }
    }
    const isOwner = !!exec.agent?.id && Boolean(ownerGoal(app.store, exec.agent.id))
    if (isOwner && ['write', 'edit', 'apply_patch', 'bash', 'shell', 'shell_command', 'exec_command'].includes(exec.name ?? '')) {
      return { kind: 'deny', reason: 'Long Term Owner 只读取证据和维护路线；正式成果由 Executor 生产。请用只读工具或派发任务。' }
    }
    if (exec.name === 'wait_agent' && isOwner) {
      return { kind: 'deny', reason: '长程 Owner 的等待由 longterm_wait 登记原生日程。不要 wait_agent。结束本回合，等日程或任务结果唤醒。' }
    }
    return next()
  })
  events.on?.('agent/created', ({ agent }) => {
    if (agent.id && reviewerSession(app.store, agent.id)) restrictRole(agent, 'reviewer')
  })
  events.on?.('agent/pre-step', async ({ agent, turn }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !agent.id) return decision
    const id = ownerGoal(app.store, agent.id)
    return id ? ownerStep(app.store, id, agent, turn, decision) : decision
  })
  events.on?.('agent/turn-stopping', ({ agent }) => {
    const id = agent.id && ownerGoal(app.store, agent.id)
    if (id) launchReady(id)
  })
  events.on?.('agent/status', ({ agent, status }) => {
    if (status === 'idle') settleOwnerStep(app.store, agent)
  })
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/board',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch(request) {
      const url = new URL(request.url)
      const goals = (app.store.db.prepare('SELECT id, title, status, updated_at, pinned_at, archived_at FROM lt_goals ORDER BY created_at').all() as { id: string }[]).map(row => {
        const view = app.store.view(row.id) as { map: { fog?: unknown[] }, inProgress: unknown[] }
        return { ...row, fogCount: (view.map.fog ?? []).filter(item => typeof item === 'string' || (item && typeof item === 'object' && ['open', 'partial'].includes(String((item as { status?: string }).status)))).length, inProgressCount: view.inProgress.length }
      })
      const id = url.searchParams.get('id') || (goals[0] as { id?: string } | undefined)?.id
      return json({
        revision: app.store.provider.globalRevision(),
        goals,
        goal: id ? app.store.view(String(id)) : null,
        running: id ? jobs.has(String(id)) : false,
      })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/goals',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      try {
        const body = await request.json() as { title?: string, goal?: string, workspace?: string, actorId?: string, contract?: GoalContract, requirement?: UserRequirement }
        if (!body.goal?.trim() || !body.contract || !Array.isArray(body.contract.criteria) || !body.contract.criteria.length) throw new LoopError('CONTRACT', '创建目标前请明确目标和整体验收标准')
        const model = app.config.model || 'step-5'
        const mandate: Mandate = {
          scope: '用户启动时授权的工作区',
          allowedTools: ['read', 'shell'],
          maxModelCalls: app.config.maxModelCalls ?? 24,
          concurrency: 2,
          modelRoute: model,
        }
        const created = app.store.createGoal({
          actorId: body.actorId || 'user:local',
          title: String(body.title || '').trim(),
          goal: String(body.goal || '').trim(),
          workspace: String(body.workspace || process.cwd()),
          mandate,
          contract: body.contract,
          requirement: body.requirement ?? { text: String(body.goal), source: { kind: 'goal-form' } },
        })
        if (!created) return json({ error: '没有创建' }, 400)
        return json(created)
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/contract',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      void request
      return json({ error: '合同修改暂不可用：请求未提供可验证的用户授权，原合同和历史版本保持不变。' }, 403)
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/run',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string }
      const id = String(body.id || '')
      if (!id) return json({ error: '缺少 id' }, 400)
      startRun(id)
      return json({ id, started: true })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/tasks',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async request => {
      if (request.method === 'GET') {
        const goals = app.store.db.prepare('SELECT id FROM lt_goals').all() as { id: string }[]
        const tasks = goals.flatMap(goal => {
          const view = app.store.view(goal.id) as { id: string, title: string, tasks: Record<string, unknown>[] }
          return view.tasks.map(task => ({ ...task, longTermId: view.id, longTermTitle: view.title }))
        })
        return json(tasks)
      }
      const body = await request.json() as {
        title?: string, objective?: string, workspace?: string, longTermId?: string,
        executorModel?: string, reviewerModel?: string, executorInstruction?: string, reviewerInstruction?: string,
        priority?: string, metrics?: unknown[], verificationPlan?: string, requirement?: UserRequirement,
      }
      try {
        const model = app.config.model || 'step-5'
        let goalId = body.longTermId || ''
        if (!goalId) {
          const created = app.store.createGoal({
            actorId: 'user:local',
            title: String(body.title || '').trim(),
            goal: String(body.objective || '').trim(),
            workspace: String(body.workspace || process.cwd()),
            mandate: { scope: '用户创建的任务', allowedTools: ['read', 'shell'], maxModelCalls: app.config.maxModelCalls ?? 24, concurrency: 2, modelRoute: model },
            requirement: body.requirement ?? { text: String(body.objective || ''), source: { kind: 'task-form' } },
          })
          goalId = created.id
        }
        const owner = app.store.owner(goalId)
        const requestedMetrics = normalizeMetrics(body.metrics)
        const metrics = requestedMetrics.length ? requestedMetrics : ['结果写进合同字段']
        const legacyCriteria = metrics.filter((item): item is string => typeof item === 'string')
        const task = app.store.createTask(goalId, owner.sessionId, {
          title: String(body.title || '').trim(),
          kind: 'execution',
          objective: String(body.objective || '').trim(),
          rationale: '用户在任务页创建',
          metrics,
          verificationPlan: typeof body.verificationPlan === 'string' ? body.verificationPlan : '',
          executor: {
            role: 'executor',
            instruction: body.executorInstruction || '按目标完成，并把结果写进合同要求的字段。',
            skills: ['investigate'],
            inputRefs: ['workspace'],
            outputContract: { requiredFields: ['result'] },
            acceptanceCriteria: legacyCriteria,
            modelRoute: body.executorModel || model,
          },
          reviewer: {
            role: 'reviewer',
            instruction: body.reviewerInstruction || '只核对提交和产物，不要补做任务。',
            skills: ['independent-review'],
            inputRefs: ['submission'],
            outputContract: { requiredFields: ['verdict'] },
            acceptanceCriteria: legacyCriteria,
            modelRoute: body.reviewerModel || model,
          },
        })
        if (body.longTermId) app.store.recordTaskRequirement(goalId, task.taskId, 'user:local', body.requirement ?? { text: String(body.objective || ''), source: { kind: 'task-form' } })
        startRun(goalId)
        return json({ goalId, ...task })
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/stop',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string, actorId?: string }
      try {
        const id = String(body.id)
        const killed = stopGoal(id, body.actorId || 'user:local')
        return json({ id, status: 'cancelled', killed })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/pause',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string, taskId?: string, actorId?: string }
      try {
        const id = String(body.id || '')
        const actor = body.actorId || 'user:local'
        if (body.taskId) {
          const chats = app.store.pauseTask(id, String(body.taskId), actor)
          for (const sessionId of chats) app.services?.agents?.get(sessionId)?.cancel?.({ kind: 'user', reason: 'task paused' })
          return json({ id, taskId: body.taskId, status: 'paused' })
        }
        const paused = pauseGoal(id, actor)
        return json({ id, status: 'paused', ...paused })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/resume',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string, taskId?: string, actorId?: string }
      try {
        const id = String(body.id || '')
        const actor = body.actorId || 'user:local'
        if (body.taskId) {
          app.store.resumeTask(id, String(body.taskId), actor)
          startRun(id)
          return json({ id, taskId: body.taskId, status: 'active' })
        }
        const resumed = resumeGoal(id, actor)
        return json({ id, status: 'active', ...resumed })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/longterm/organize',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string, pinned?: boolean, archived?: boolean }
      try {
        const organized = app.store.organize(String(body.id || ''), { pinned: body.pinned, archived: body.archived })
        return json({ id: body.id, ...organized })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
}

const stops = new Map<string, AbortController>()
const scheduledAt = new Map<string, number>()
const sessionCreates = new Map<string, Promise<string | undefined>>()
const liveChildren = new Map<string, Set<string>>()

export function goalSignal(id: string): AbortSignal {
  const existing = stops.get(id)
  if (existing && !existing.signal.aborted) return existing.signal
  const controller = new AbortController()
  stops.set(id, controller)
  return controller.signal
}

export function pauseGoal(id: string, actor: string): { tasks: string[], held: string[] } {
  const app = current
  if (!app) throw new Error('longterm runtime 未启动')
  const result = app.store.pauseGoal(id, actor)
  stops.get(id)?.abort()
  stops.delete(id)
  const sessions = new Set(liveChildren.get(id) ?? [])
  const ownerSession = app.store.goal(id)['dsh_session_id']
  if (ownerSession) sessions.add(String(ownerSession))
  for (const sessionId of sessions) app.services?.agents?.get(sessionId)?.cancel?.({ kind: 'user', reason: 'longterm paused' })
  const scheduleId = app.store.goal(id)['dsh_schedule_id']
  if (scheduleId && app.services?.schedule?.edit) {
    void app.services.schedule.edit({ id: String(scheduleId), action: 'delete' }).finally(() => app.store.clearSchedule(id))
  }
  return result
}

export function resumeGoal(id: string, actor: string): { tasks: string[], held: string[] } {
  const app = current
  if (!app) throw new Error('longterm runtime 未启动')
  const result = app.store.resumeGoal(id, actor)
  const wait = app.store.goal(id)['wait_json']
  if (wait) {
    const parsed = JSON.parse(String(wait)) as { at?: number, fired?: boolean }
    if (!parsed.fired && (parsed.at ?? 0) > Date.now()) arm(id)
  }
  startRun(id)
  return result
}

export function stopGoal(id: string, actor: string): number {
  const app = current
  app?.store.stop(id, actor)
  stops.get(id)?.abort()
  stops.delete(id)
  const killed = abortGoal(id)
  const sessions = new Set(liveChildren.get(id) ?? [])
  const ownerSession = app?.store.goal(id)['dsh_session_id']
  if (ownerSession) sessions.add(String(ownerSession))
  for (const sessionId of sessions) {
    app?.services?.agents?.get(sessionId)?.cancel?.({ kind: 'user' })
  }
  liveChildren.delete(id)
  return killed + sessions.size
}

type OwnerStep = { kind: 'reject' } | { kind: 'enter', messages: DshMessage[], startsRequestSeries?: true }

const ownerSignal = '[longterm-owner-wake]'
const timerSignal = '[longterm-owner-timer]'
const ownerWakes = new Map<string, Promise<void>>()
const admittedOwnerInputs = new WeakMap<DshAgent, { turn: number, eventIds: number[], revision: number }>()
const ownerRevisions = new WeakMap<DshAgent, number>()

function ownerGoal(store: LongTermStore, sessionId: string): string | undefined {
  const row = store.db.prepare('SELECT id FROM lt_goals WHERE dsh_session_id = ?').get(sessionId) as { id: string } | undefined
  return row?.id
}

function ownerEvents(store: LongTermStore, id: string) {
  return store.pendingEvents(id)
}

function canWake(store: LongTermStore, id: string): boolean {
  return ['active', 'waiting'].includes(String(store.goal(id)['status']))
}

export function schedulePrompt(id: string, at: number): string {
  return `${timerSignal} goal=${id} at=${at}`
}

function takeTimer(store: LongTermStore, id: string, at: number): OwnerTrigger | undefined {
  const raw = store.goal(id)['wait_json']
  if (!canWake(store, id) || typeof raw !== 'string') return undefined
  const wait = JSON.parse(raw) as { at: number, reason: string, fired: boolean }
  if (wait.fired || wait.at !== at || store.now() < wait.at) return undefined
  store.setWait(id, { ...wait, fired: true })
  store.setStatus(id, 'active')
  if (store.ready(id).length > 0) launchReady(id)
  if (store.runningCount(id) > 0 && ownerEvents(store, id).length === 0) return undefined
  store.enqueue(id, 'owner.timer', { reason: wait.reason }, `owner-timer:${at}`)
  return { id: `timer:${at}`, type: 'timer', detail: wait.reason }
}

function ownerStep(store: LongTermStore, id: string, agent: DshAgent, turn: number, decision: Extract<OwnerStep, { kind: 'enter' }>): OwnerStep {
  const triggers: OwnerTrigger[] = []
  const messages = decision.messages.filter(message => {
    const text = message.content?.[0]?.text
    if (message.source?.kind === 'schedule' && text?.includes(timerSignal)) {
      const match = text.match(/\[longterm-owner-timer\] goal=(\S+) at=(\d+)/)
      const trigger = match?.[1] === id ? takeTimer(store, id, Number(match[2])) : undefined
      if (trigger) triggers.push(trigger)
      return false
    }
    if (message.source?.kind === 'longterm' && text?.startsWith(ownerSignal)) {
      const type = text.slice(ownerSignal.length).trim()
      if (canWake(store, id) && (type !== 'event' || ownerEvents(store, id).length)) {
        triggers.push({ id: message.id ?? type, type })
      }
      return false
    }
    if (message.source?.kind === 'user') {
      const amendment = captureRequirementAmendment(store, id, agent.id, message)
      triggers.push({ id: message.id ?? `user:${turn}`, type: amendment?.type ?? 'user', detail: amendment?.detail })
    }
    return true
  })
  if (!triggers.length) {
    if (!messages.length && decision.messages.length) return { kind: 'reject' }
    return { ...decision, messages }
  }
  const events = ownerEvents(store, id).slice(0, 20)
  const revision = Number(store.goal(id)['map_revision'])
  const previous = admittedOwnerInputs.get(agent)
  const eventIds = [...new Set([...(previous?.turn === turn ? previous.eventIds : []), ...events.map(row => Number(row['id']))])]
  admittedOwnerInputs.set(agent, { turn, eventIds, revision })
  return {
    ...decision,
    messages: [{
      id: randomUUID(), role: 'user', source: { kind: 'longterm' },
      content: [{ type: 'text', text: buildOwnerInput(store, id, triggers, events, ownerRevisions.get(agent) ?? lastOwnerRevision(agent)) }],
    }, ...messages],
  }
}

function captureRequirementAmendment(store: LongTermStore, id: string, sessionId: string | undefined, message: DshMessage): { type: string, detail?: string } | undefined {
  const blocks = message.content ?? []
  const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
  const match = /^\/requirement (append|replace)(?: task=(\S+))?[ \t]*\n([\s\S]+)$/.exec(text)
  if (!match) return undefined
  if (!sessionId || !message.id) return { type: 'requirement.error', detail: '缺少已验证的会话或消息 ID' }
  const taskId = match[2] ?? null
  try {
    const actorId = String(store.goal(id)['created_by'])
    const versions = store.requirementContext(id, taskId ?? undefined).versions as {
      taskId: string | null, version: number, requirement: UserRequirement,
    }[]
    const scoped = versions.filter(version => version.taskId === taskId)
    if (scoped.some(version => version.requirement.source.messageId === message.id && version.requirement.source.sessionId === sessionId)) {
      return { type: 'requirement' }
    }
    store.reviseRequirement(id, actorId, taskId, scoped.at(-1)?.version ?? 0, {
      text: match[3] ?? '', effect: match[1] === 'replace' ? 'replace' : 'append',
      source: { kind: 'dsh.user', messageId: message.id, sessionId },
      attachments: blocks.flatMap((block, index) => block.type === 'text' ? [] : [{ index, type: block.type, sessionId, messageId: message.id }]),
    })
    return { type: 'requirement' }
  } catch (error) {
    return { type: 'requirement.error', detail: error instanceof Error ? error.message : String(error) }
  }
}

function lastOwnerRevision(agent: DshAgent): number {
  const text = (agent.session.deriveMessages?.() ?? []).findLast(message =>
    message.source?.kind === 'longterm' && message.content?.[0]?.text?.startsWith('[longterm-owner]'),
  )?.content?.[0]?.text
  return Number(text?.split('\n', 1)[0]?.match(/mapRevision=(\d+)$/)?.[1] ?? 0)
}

function settleOwnerStep(store: LongTermStore, agent: DshAgent): void {
  const input = admittedOwnerInputs.get(agent)
  if (!input || !agent.id) return
  admittedOwnerInputs.delete(agent)
  const id = ownerGoal(store, agent.id)
  if (!id) return
  const events = agent.session.snapshotEvents?.() ?? []
  const end = events.findLast(event => event.type === 'turn/end' && event.data?.turn === input.turn)
  if (end?.data?.reason?.kind !== 'completed') return
  store.consumeEvents(id, input.eventIds)
  ownerRevisions.set(agent, input.revision)
  if (ownerEvents(store, id).length) queueOwnerWake(id)
}

function queueOwnerWake(id: string): void {
  const app = current
  if (!app || !canWake(app.store, id) || ownerWakes.has(id)) return
  let pendingAtStart: number[] = []
  const job = Promise.resolve().then(async () => {
    const sessionId = await ensureSession(id)
    const agent = sessionId ? await liveAgent(sessionId) : undefined
    if (!agent?.whenIdle || !agent.followup) return
    await agent.whenIdle()
    if (!canWake(app.store, id)) return
    pendingAtStart = ownerEvents(app.store, id).map(row => Number(row['id']))
    if (!pendingAtStart.length) return
    agent.followup(ownerWakeMessage('event'))
    await agent.whenIdle()
  }).catch(error => app.store.note('owner.wake_failed', { id, error: String(error) })).finally(() => {
    ownerWakes.delete(id)
    if (ownerEvents(app.store, id).some(row => !pendingAtStart.includes(Number(row['id']))) && pendingAtStart.length) queueOwnerWake(id)
  })
  ownerWakes.set(id, job)
}

function ownerWakeMessage(type: string): DshMessage {
  return { id: randomUUID(), role: 'user', source: { kind: 'longterm' }, content: [{ type: 'text', text: `${ownerSignal} ${type}` }] }
}

export function arm(id: string): void {
  const app = current
  if (!app) return
  if (String(app.store.goal(id)['status']) === 'cancelled') return
  void recordSchedule(id)
}

async function recordSchedule(id: string): Promise<void> {
  const app = current
  if (!app?.services?.schedule) return
  const goal = app.store.goal(id)
  const raw = goal['wait_json']
  if (!raw) return
  const wait = JSON.parse(String(raw)) as { at: number, fired?: boolean, reason?: string }
  if (wait.fired || wait.at <= Date.now()) return
  if (scheduledAt.get(id) === wait.at && goal['dsh_schedule_id']) return
  const sessionId = await ensureSession(id)
  if (!sessionId) return
  const previous = goal['dsh_schedule_id']
  if (previous && app.services.schedule.edit) {
    try { await app.services.schedule.edit({ id: String(previous), action: 'delete' }, sessionId) } catch { /* already gone */ }
  }
  try {
    const entry = await app.services.schedule.create({
      title: `longterm ${id}`.slice(0, 120),
      prompt: schedulePrompt(id, wait.at),
      timing: { kind: 'at', at: new Date(wait.at).toISOString() },
      target: { kind: 'session', sessionId },
    }, sessionId)
    scheduledAt.set(id, wait.at)
    app.store.bindDsh(id, { scheduleId: entry.id })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`longterm schedule create failed: ${message}`)
    app.store.note('dsh.schedule', { goalId: id, error: message })
  }
}

async function ensureSession(id: string): Promise<string | undefined> {
  const app = current
  if (!app?.services?.sessionController) return undefined
  const existing = app.store.goal(id)['dsh_session_id']
  if (existing) return String(existing)
  const pending = sessionCreates.get(id)
  if (pending) return pending
  const creating = (async () => {
    const again = app.store.goal(id)['dsh_session_id']
    if (again) return String(again)
    const created = await app.services?.sessionController?.create({ cwd: String(app.store.goal(id)['workspace']) })
    if (!created) return undefined
    app.store.bindDsh(id, { sessionId: created.sessionId })
    return created.sessionId
  })()
  sessionCreates.set(id, creating)
  try { return await creating } finally { sessionCreates.delete(id) }
}

async function deliverMilestone(goalId: string, milestoneId: string, body: string): Promise<{ ok: boolean, channel: string }> {
  const app = current
  if (!app?.services?.agents || !app.services.sessions) return { ok: false, channel: 'dsh-session-missing' }
  const sessionId = await ensureSession(goalId)
  if (!sessionId) return { ok: false, channel: 'dsh-session-missing' }
  let agent = app.services.agents.get(sessionId)
  if (!agent && app.services.sessionController.resolveAgent) {
    const resolved = await app.services.sessionController.resolveAgent(sessionId)
    agent = resolved.agent ?? app.services.agents.get(sessionId)
    if (!agent && resolved.error) console.error(`longterm session resume failed: ${resolved.error.message ?? 'unknown'}`)
  }
  if (!agent) return { ok: false, channel: `dsh-session-missing:${sessionId}` }
  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: `【里程碑 ${milestoneId}】\n${body}` }],
    source: { kind: 'longterm' },
  }
  agent.inject(message)
  const flushed = await app.services.sessions.flush(agent.session)
  const visible = messageVisible(agent, message.id)
  if (!flushed || !visible) return { ok: false, channel: `dsh-session:${sessionId}` }
  return { ok: true, channel: `dsh-session:${sessionId}:${message.id}` }
}

function lastSeq(agent: DshAgent): number {
  const seqs = (agent.session.snapshotEvents?.() ?? []).map(event => Number(event.seq)).filter(seq => Number.isFinite(seq))
  return seqs.length ? Math.max(...seqs) : 0
}

function traceAfter(agent: DshAgent, sessionId: string, before: number): NonNullable<RoleReply['trace']> {
  const after = lastSeq(agent)
  if (after <= before) return { sessionId, unavailable: '这次回合没有新的 session 事件' }
  return { sessionId, fromSeq: before + 1, toSeq: after, telemetry: sessionTelemetry(agent.session.snapshotEvents?.() ?? [], before) }
}

/**
 * Report a role turn that failed for a reason the task loop must act on.
 *
 * A committed role may still be released by the host; that is a success, not a
 * failure. Everything else that ends a turn early is surfaced with the cause
 * the session actually recorded.
 */
export function terminalFailure(trace: RoleReply['trace']): { failureKind: 'api_error' | 'blocked', message: string } | undefined {
  const events = trace?.telemetry?.events as { type?: string, kind?: string, code?: string }[] | undefined
  const terminal = events?.filter(event => event.type === 'turn/end').at(-1)
  if (terminal?.kind === 'error') return { failureKind: 'api_error', message: `模型请求失败${terminal.code ? `：${terminal.code}` : ''}` }
  if (terminal?.kind === 'blocked') return { failureKind: 'blocked', message: '会话被阻塞' }
  return undefined
}

/**
 * Fail the turn unless it ended successfully.
 *
 * `released` is a success: the host stopped the role itself once the formal
 * commit existed. A cancelled, blocked or errored turn is not.
 */
function assertSuccessfulTurn(trace: RoleReply['trace'], stopReason?: string, releasedByHost = false): void {
  const detail = classifyTermination(trace, stopReason, { releasedByHost })
  if (isSuccessfulTermination(detail.termination)) return
  if (detail.termination === 'api_error') {
    throw Object.assign(new Error(terminationMessage(detail)), { failureKind: 'api_error', trace })
  }
  if (detail.termination === 'blocked') {
    throw Object.assign(new Error(terminationMessage(detail)), { failureKind: 'blocked', trace })
  }
  throw Object.assign(new Error(terminationMessage(detail)), { failureKind: 'execution_error', trace })
}

function messageVisible(agent: DshAgent, id: string): boolean {
  const messages = agent.session.deriveMessages?.() ?? []
  if (messages.some(item => item.id === id)) return true
  return [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])].some(item => item.id === id)
}

export function startRun(id: string, recovering = false): void {
  const app = current
  if (!app || jobs.has(id)) return
  const status = String(app.store.goal(id)['status'])
  if (status === 'paused' || status === 'cancelled' || status === 'completed' || status === 'exhausted' || status === 'failed') return
  const runGoal = async () => {
    await ensureSession(id)
    try {
      await app.engine.dispatch(id, new DshRoleModel())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`longterm dispatch failed: ${message}`)
      app.store.note('dispatch.failed', { goalId: id, error: message })
    }
    await wakeOwner(id, recovering)
  }
  const finish = (job: Promise<unknown>) => {
    jobs.set(id, job)
    return job.finally(() => {
      jobs.delete(id)
      const next = String(app.store.goal(id)['status'])
      if (next === 'waiting') arm(id)
    })
  }
  if (app.services?.jobs) {
    let started = false
    try {
      const jobId = app.services.jobs.start({
        kind: 'longterm',
        label: `longterm ${id}`,
        run(handle) {
          started = true
          const done = finish(runGoal()).then(() => {
            const status = String(app.store.goal(id)['status'])
            handle.append(JSON.stringify({ status }))
            return { status: 'completed' as const, result: JSON.stringify({ goalId: id, status }) }
          }).catch(error => ({ status: 'failed' as const, detail: error instanceof Error ? error.message : String(error) }))
          jobs.set(id, done)
          return { cancel: () => { try { stopGoal(id, String(app.store.goal(id)['owner_session_id'])) } catch { /* already stopped */ } }, done }
        },
      })
      app.store.bindDsh(id, { jobId })
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`longterm job start failed: ${message}`)
      app.store.note('dsh.job', { goalId: id, error: message })
      if (started) return
    }
  }
  finish(runGoal())
}

class DshRoleModel implements RoleModel {
  abandon(sessionId: string): void {
    cancelRoleSessions([sessionId])
  }

  async complete(turn: RoleTurn): Promise<RoleReply> {
    const app = current
    if (!app?.services?.sessionController || !app.services.agents) throw new Error('Long term 需要 DSH Session，不能再启动独立 CLI')
    if (turn.role === 'owner') return this.owner(turn)
    return this.child(turn)
  }

  private async owner(turn: RoleTurn): Promise<RoleReply> {
    const goalId = turn.goalId
    if (!goalId) throw new Error('owner 回合缺少目标')
    const sessionId = await ensureSession(goalId)
    if (!sessionId) throw new Error('没有创建 Owner 会话')
    const agent = await liveAgent(sessionId)
    if (!agent?.followup || !agent.whenIdle) throw new Error('Owner 会话不能接收 followup')
    const before = lastSeq(agent)
    agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: turn.prompt }],
      source: { kind: 'longterm' },
    })
    await agent.whenIdle()
    return { text: messageText(agent, 'assistant'), sessionId, trace: traceAfter(agent, sessionId, before) }
  }

  private async child(turn: RoleTurn): Promise<RoleReply> {
    const app = current
    const goalId = turn.goalId
    if (!app?.services?.subagents || !goalId) throw new Error('宿主没有 Subagent，不能在 Long term 里再启动一套 CLI')
    const sessionId = await ensureSession(goalId)
    if (!sessionId) throw new Error('没有 Owner 会话，不能派生子任务')
    const parent = await liveAgent(sessionId)
    if (!parent) throw new Error('Owner 会话不在线')
    const signal = turn.signal ?? goalSignal(goalId)
    if (turn.resumeSessionId && app.services.subagents.sendMessage) {
      if (turn.attemptId) app.store.rememberChat(turn.attemptId, turn.resumeSessionId)
      trackChild(goalId, turn.resumeSessionId)
      const beforeAgent = app.services.agents?.get(turn.resumeSessionId)
      const before = beforeAgent ? lastSeq(beforeAgent) : 0
      try {
        await app.services.subagents.sendMessage(parent, turn.resumeSessionId, [{ type: 'text', text: turn.prompt }], { signal })
      } catch (error) {
        if (!sessionUnavailable(error)) throw Object.assign(error instanceof Error ? error : new Error(String(error)), { failureKind: 'resume_error' })
        const stopped = await revokeSession(turn.resumeSessionId)
        if (!stopped) throw new Error('原会话尚未停止，不能接续')
        for (const set of liveChildren.values()) set.delete(turn.resumeSessionId)
        throw new Error(`原执行会话不可用：${error instanceof Error ? error.message : String(error)}`)
      }
      const child = await residentChild(turn.resumeSessionId)
      if (!child?.whenIdle) throw new Error('原执行会话不能继续')
      const release = releaseAfterCommit(turn, turn.resumeSessionId)
      try {
        restrictRole(child, turn.role)
        await child.whenIdle()
      } finally {
        release.stop()
      }
      const trace = traceAfter(child, turn.resumeSessionId, before)
      // A committed role may still be released by the host; that is a real outcome,
      // not a failure. Everything else must be judged on how the turn actually ended.
      assertSuccessfulTurn(trace, undefined, release.released())
      return { text: messageText(child, 'assistant'), sessionId: turn.resumeSessionId, source: 'tool', trace }
    }
    const childId = turn.role === 'reviewer' ? randomUUID() : undefined
    if (childId && turn.attemptId) app.store.rememberChat(turn.attemptId, childId)
    const activation = await app.services.subagents.startActivation({
      ...(childId ? { childId } : {}),
      provider: 'spawn',
      parent,
      label: turn.role,
      prompt: [{ type: 'text', text: turn.prompt }],
      cwd: turn.cwd,
      signal,
      delivery: 'caller',
      agentOptions: modelRouteOptions(turn.modelRoute),
    }).catch(error => { throw Object.assign(error instanceof Error ? error : new Error(String(error)), { failureKind: 'startup_error' }) })
    let release: { stop: () => void, released: () => boolean } = { stop: () => {}, released: () => false }
    try {
      if (turn.attemptId) app.store.rememberChat(turn.attemptId, activation.childId)
      trackChild(goalId, activation.childId)
      const spawned = app.services.agents?.get(activation.childId)
      if (!spawned) throw new Error('子会话没有挂上，不能在未收紧权限时继续')
      restrictRole(spawned, turn.role)
      release = releaseAfterCommit(turn, activation.childId)
      const result = await activation.result.catch(error => {
        const child = app.services?.agents?.get(activation.childId)
        const trace = child ? traceAfter(child, activation.childId, 0) : { sessionId: activation.childId, unavailable: '子会话日志还不能读取' }
        const failure = terminalFailure(trace)
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { failureKind: failure?.failureKind ?? 'execution_error', trace })
      })
      const text = (result.output ?? []).map(block => block.text ?? '').filter(Boolean).join('\n')
      const child = app.services.agents?.get(activation.childId)
      const trace = child ? traceAfter(child, activation.childId, 0) : { sessionId: activation.childId, unavailable: '子会话日志还不能读取' }
      // The turn outcome decides whether the role finished. A submission existing
      // is not evidence of a normal finish, so the termination is checked first.
      assertSuccessfulTurn(trace, result.stopReason, release.released())
      return { text, sessionId: activation.childId, source: 'tool', trace }
    } finally {
      release.stop()
      await activation.dispose()
    }
  }
}

async function revokeSession(sessionId: string): Promise<boolean> {
  const app = current
  const agent = app?.services?.agents?.get(sessionId)
  if (!agent) return true
  if (!agent.cancel) return false
  agent.cancel({ kind: 'parent', reason: 'longterm session unavailable' })
  let settled = false
  const idle = agent.whenIdle?.().then(() => { settled = true }).catch(() => { settled = true })
  await Promise.race([idle ?? Promise.resolve(), new Promise(resolve => setTimeout(resolve, 400))])
  return settled || !app?.services?.agents?.get(sessionId)
}

export function cancelRoleSessions(chatIds: string[]): void {
  const app = current
  for (const sessionId of chatIds) {
    try { app?.services?.agents?.get(sessionId)?.cancel?.({ kind: 'parent', reason: 'longterm task canceled' }) }
    catch (error) { app?.store.note('session.cancel_failed', { sessionId, error: String(error) }) }
    for (const set of liveChildren.values()) set.delete(sessionId)
  }
}

function trackChild(goalId: string, sessionId: string): void {
  const set = liveChildren.get(goalId) ?? new Set<string>()
  set.add(sessionId)
  liveChildren.set(goalId, set)
}

const reviewerToolNames = new Set(['longterm_observe', 'longterm_review'])
const restrictedReviewers = new WeakSet<DshAgent>()

function reviewerSession(store: LongTermStore, sessionId: string): boolean {
  return Boolean(store.db.prepare("SELECT 1 FROM lt_attempts WHERE role = 'reviewer' AND cursor_chat_id = ? LIMIT 1").get(sessionId))
}

function restrictRole(agent: DshAgent, role: string): void {
  if (role === 'reviewer' && restrictedReviewers.has(agent)) return
  const tools = (agent as { ctx?: { tools?: { restrict?: (filter: { deny?: string[], allow?: string[] }) => void } } }).ctx?.tools
  if (!tools?.restrict) throw new Error(`角色 ${role} 不能收紧工具权限，已停止`)
  const ownerOnly = ['longterm_create_task', 'longterm_relate', 'longterm_confirm_contract', 'longterm_dispatch', 'longterm_finish', 'longterm_map', 'longterm_wait', 'longterm_cancel_task', 'longterm_replace_dependency', 'longterm_evaluate', 'longterm_milestone', 'longterm_run', 'longterm_stop', 'longterm_get', 'longterm_retry_review']
  try {
    if (role === 'reviewer') {
      tools.restrict({ allow: [...reviewerToolNames] })
      restrictedReviewers.add(agent)
    } else {
      tools.restrict({ deny: [...reviewerToolNames, ...ownerOnly] })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`角色 ${role} 不能收紧工具权限，已停止：${message}`)
  }
}

async function residentChild(sessionId: string): Promise<DshAgent | undefined> {
  const app = current
  for (let i = 0; i < 50; i += 1) {
    const agent = app?.services?.agents?.get(sessionId)
    if (agent?.whenIdle) return agent
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return app?.services?.agents?.get(sessionId)
}

/**
 * Whether the role has recorded its formal commit.
 *
 * The check is on the artifact the role produced, not on the task status. The
 * task only moves on after the turn ends, so waiting for the task status would
 * never release the role: the release would depend on a transition that the
 * release itself is meant to come before.
 */
function roleCommitted(turn: RoleTurn): boolean {
  const app = current
  if (!app || !turn.attemptId) return false
  if (turn.role === 'reviewer') {
    const row = app.store.db.prepare(`SELECT r.id AS id FROM lt_attempts a JOIN lt_reviews r ON r.submission_id = a.submission_id AND r.reviewer_session_id = a.session_id WHERE a.id = ?`).get(turn.attemptId) as { id?: string } | undefined
    return Boolean(row?.id)
  }
  const row = app.store.db.prepare('SELECT id FROM lt_submissions WHERE attempt_id = ?').get(turn.attemptId) as { id?: string } | undefined
  return Boolean(row?.id)
}

/**
 * Release a role once its formal commit is recorded.
 *
 * The release is a `hook` cancellation, so the session records it distinctly
 * from a user, parent or disposal cancellation. The task loop then knows the
 * role was released by the host after a real commit rather than having been
 * interrupted, and can report that outcome honestly.
 *
 * The returned state also tells the caller that the host performed the
 * release, which is the only proof available when the session did not persist
 * the cancel cause.
 */
export function releaseAfterCommit(turn: RoleTurn, sessionId: string): { stop: () => void, released: () => boolean } {
  let released = false
  if (!turn.attemptId || turn.role === 'owner') return { stop: () => {}, released: () => false }
  const timer = setInterval(() => {
    if (released || !roleCommitted(turn)) return
    // A pause, a cancellation, a finished goal or a newer epoch already ended
    // this role for a reason of its own. Releasing it on top of that would put
    // a host release over a user stop, and the loop would read the user's stop
    // as a normal end.
    if (!releaseStillOurs(turn)) return
    const agent = current?.services?.agents?.get(sessionId)
    if (!agent?.cancel) return
    try {
      agent.cancel({ kind: 'hook', reason: COMMITTED_RELEASE_HOOK })
    } catch (error) {
      // A cancel that throws did not release anything. Reporting it keeps the
      // turn's real outcome in charge instead of an exception inside a timer.
      current?.store.note('session.release_failed', { sessionId, attemptId: turn.attemptId, error: String(error) })
      return
    }
    // One release is enough. A second cancel would only add another abort to
    // the very trace the termination is read from.
    released = true
    clearInterval(timer)
  }, 250)
  return { stop: () => clearInterval(timer), released: () => released }
}

/**
 * Whether the host may still release this role on its own.
 *
 * The release is only legitimate while this task is still the live one. Once
 * the user paused it, cancelled it, finished the goal or moved to a newer
 * execution epoch, the turn already ended for a reason the loop has to report
 * as it is.
 */
export function releaseStillOurs(turn: RoleTurn): boolean {
  const app = current
  if (!app || !turn.attemptId) return false
  try {
    const row = app.store.db.prepare('SELECT task_id FROM lt_attempts WHERE id = ?').get(turn.attemptId) as { task_id?: string } | undefined
    const taskId = row?.task_id
    if (!taskId) return false
    const meta = app.store.meta(taskId)
    const goal = app.store.goal(String(meta['long_term_id']))
    if (['paused', 'completed', 'exhausted', 'failed', 'cancelled'].includes(String(goal['status']))) return false
    if (Number(meta['execution_epoch']) !== Number(goal['execution_epoch'])) return false
    if (app.store.userPaused(taskId)) return false
    const status = app.store.provider.getTask(taskId).status
    return status !== 'canceled' && status !== 'done'
  } catch {
    return false
  }
}

async function liveAgent(sessionId: string): Promise<DshAgent | undefined> {
  const app = current
  if (!app?.services) return undefined
  const existing = app.services.agents?.get(sessionId)
  if (existing) return existing
  const resolved = await app.services.sessionController?.resolveAgent?.(sessionId)
  return resolved?.agent ?? app.services.agents?.get(sessionId)
}

function messageText(agent: DshAgent, role: string): string {
  const found = sessionMessages(agent).filter(message => message.role === role)
  return found.at(-1)?.text ?? ''
}

function sessionMessages(agent: DshAgent): { id?: string, role?: string, text: string }[] {
  const fromProjection = (agent.session.deriveMessages?.() ?? []).map(message => ({
    id: message.id,
    role: message.role,
    text: message.text || (message.content ?? []).map(block => block.text ?? '').filter(Boolean).join('\n'),
  }))
  const fromEvents = (agent.session.snapshotEvents?.() ?? []).flatMap(event => {
    if (event.type === 'user/message') {
      const text = (event.data?.content ?? []).map(block => block.text ?? '').join('\n')
      return text ? [{ role: 'user', text }] : []
    }
    if (event.type === 'assistant/message') {
      const message = event.data?.message
      const text = (message?.content ?? []).filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
      return text ? [{ id: message?.id ?? `assistant:${text.length}:${text.slice(0, 40)}`, role: 'assistant', text }] : []
    }
    return []
  })
  return [...fromProjection, ...fromEvents]
}

async function wakeOwner(id: string, recovering: boolean): Promise<void> {
  const app = current
  if (!app?.services?.sessionController || !app.services.agents) throw new Error('Long term 需要 DSH Session，不能再启动独立决策循环')
  const sessionId = await ensureSession(id)
  if (!sessionId) throw new Error('没有创建 Owner 会话')
  const agent = await liveAgent(sessionId)
  if (!agent?.followup || !agent.whenIdle) throw new Error('Owner 会话不能接收 followup')
  if (!canWake(app.store, id)) return
  if (recovering && !ownerEvents(app.store, id).length && (lastOwnerRevision(agent) > 0 || app.store.runningCount(id) > 0)) return
  await agent.whenIdle()
  if (!canWake(app.store, id)) return
  agent.followup(ownerWakeMessage(recovering ? 'recover' : 'start'))
  await agent.whenIdle()
}

export function launchReady(id: string): string[] {
  const app = current
  if (!app?.services?.sessionController || !app.services.agents) return []
  return app.engine.launch(id, new DshRoleModel())
}

export async function dispatchGoal(id: string, sessionId: string): Promise<unknown> {
  const app = current
  if (!app) throw new Error('longterm runtime 未启动')
  app.store.assertOwner(id, sessionId)
  const dispatched = await app.engine.dispatch(id, new DshRoleModel()) as { started?: string[] }
  const view = app.store.view(id) as { tasks: { id: string, title: string, phase: string }[] }
  return {
    started: dispatched.started ?? [],
    tasks: view.tasks.map(task => ({ id: task.id, title: task.title, phase: task.phase })),
    events: app.store.pendingEvents(id).map(event => ({ type: event['type'], payload: JSON.parse(String(event['payload_json'])) })),
  }
}

async function recoverDueWaits(ids: string[]): Promise<void> {
  const app = current
  if (!app) return
  for (const id of ids) {
    if (jobs.has(id)) continue
    const raw = app.store.goal(id)['wait_json']
    if (typeof raw !== 'string') continue
    const wait = JSON.parse(raw) as { at: number, fired?: boolean }
    if (!wait.fired) takeTimer(app.store, id, wait.at)
    if (ownerEvents(app.store, id).length) queueOwnerWake(id)
  }
}
