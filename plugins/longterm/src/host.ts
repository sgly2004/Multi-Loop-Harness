import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { abortGoal, CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LoopError } from './errors.ts'
import { LongTermStore, type Mandate } from './store.ts'

interface JobHandle {
  id: string
  append(text: string): void
}

interface DshAgent {
  inject(message: unknown): void
  session: { deriveMessages?: () => { id?: string }[] }
  inbox?: { nextTurn?: { id?: string }[], nextStep?: { id?: string }[] }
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
    }): Promise<{ id: string }>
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
const jobs = new Map<string, Promise<unknown>>()

export function runtime(config: LongTermConfig | undefined, services?: DshServices) {
  if (current) return current
  const dataDir = config?.dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'longterm', 'longterm.sqlite') : '')
  if (!dataDir) throw new Error('longterm 需要 dataDir 或 DSH_HOME')
  mkdirSync(dirname(dataDir), { recursive: true })
  const store = new LongTermStore(dataDir)
  store.activeGoalIds = () => [...jobs.keys()]
  store.onEvent = goalId => {
    const status = String(store.goal(goalId)['status'])
    if (status === 'cancelled' || status === 'completed' || status === 'exhausted' || status === 'failed') return
    if (!jobs.has(goalId)) startRun(goalId)
  }
  current = { store, engine: new LongTermEngine(store, join(dirname(dataDir), 'loop.jsonl')), config: config ?? {}, services }
  if (services?.sessionController && services.agents && services.sessions) {
    store.deliverNotice = (goalId, milestoneId, body) => deliverMilestone(goalId, milestoneId, body)
  }
  for (const row of store.db.prepare(`SELECT id, status FROM lt_goals`).all() as { id: string, status: string }[]) {
    if (row.status === 'waiting') arm(row.id)
    if (row.status === 'active') startRun(row.id)
  }
  return current
}

export function apply(ctx: FetchHost & DshServices, config: LongTermConfig | undefined): void {
  if (ctx.jobs) ctx.jobs.attachController('longterm')
  const app = runtime(config, ctx)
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
      const goals = app.store.db.prepare('SELECT id, title, status, updated_at FROM lt_goals ORDER BY created_at').all()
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
        const body = await request.json() as { title?: string, goal?: string, workspace?: string, actorId?: string }
        const model = app.config.model || 'grok-4.7-medium'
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
        })
        if (!created) return json({ error: '没有创建' }, 400)
        return json(created)
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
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
    path: '/api/longterm/stop',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { id?: string, actorId?: string }
      try {
        const id = String(body.id)
        const killed = abortGoal(id)
        clearTimeout(timers.get(id))
        app.store.stop(id, body.actorId || 'user:local')
        return json({ id, status: 'cancelled', killed })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

export function watchWait(read: () => { at: number, fired?: boolean } | null, start: () => void, now = Date.now): ReturnType<typeof setTimeout> | undefined {
  const wait = read()
  if (!wait || wait.fired) return undefined
  return setTimeout(start, Math.max(0, wait.at - now()))
}

export function arm(id: string): void {
  const app = current
  if (!app) return
  clearTimeout(timers.get(id))
  if (String(app.store.goal(id)['status']) === 'cancelled') return
  const timer = watchWait(() => {
    const raw = app.store.goal(id)['wait_json']
    return raw ? JSON.parse(String(raw)) as { at: number, fired?: boolean } : null
  }, () => {
    timers.delete(id)
    startRun(id)
  })
  if (timer) timers.set(id, timer)
  void recordSchedule(id)
}

async function recordSchedule(id: string): Promise<void> {
  const app = current
  if (!app?.services?.schedule) return
  const goal = app.store.goal(id)
  if (goal['dsh_schedule_id']) return
  const raw = goal['wait_json']
  if (!raw) return
  const wait = JSON.parse(String(raw)) as { at: number, fired?: boolean, reason?: string }
  if (wait.fired || wait.at <= Date.now()) return
  const sessionId = await ensureSession(id)
  if (!sessionId) return
  try {
    const entry = await app.services.schedule.create({
      title: `longterm ${id}`.slice(0, 120),
      prompt: `[longterm-wake] goal=${id}\n${wait.reason || '定时兜底'}\n宿主会继续这个目标自己的循环。不要调用工具，不要修改文件，只回复 ack。`,
      timing: { kind: 'at', at: new Date(wait.at).toISOString() },
      target: { kind: 'session', sessionId },
    })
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
  const created = await app.services.sessionController.create({ cwd: String(app.store.goal(id)['workspace']) })
  app.store.bindDsh(id, { sessionId: created.sessionId })
  return created.sessionId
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
    source: { kind: 'user' },
  }
  agent.inject(message)
  const flushed = await app.services.sessions.flush(agent.session)
  const visible = messageVisible(agent, message.id)
  if (!flushed || !visible) return { ok: false, channel: `dsh-session:${sessionId}` }
  return { ok: true, channel: `dsh-session:${sessionId}:${message.id}` }
}

function messageVisible(agent: DshAgent, id: string): boolean {
  const messages = agent.session.deriveMessages?.() ?? []
  if (messages.some(item => item.id === id)) return true
  return [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])].some(item => item.id === id)
}

export function startRun(id: string): void {
  const app = current
  if (!app || jobs.has(id)) return
  const status = String(app.store.goal(id)['status'])
  if (status === 'cancelled' || status === 'completed' || status === 'exhausted' || status === 'failed') return
  const model = new CursorRoleModel(app.config.agentBin || process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent', 420_000)
  const launch = () => {
    const job = app.engine.run(id, model).finally(() => {
      jobs.delete(id)
      const next = String(app.store.goal(id)['status'])
      if (next === 'waiting') arm(id)
    })
    jobs.set(id, job)
    return job
  }
  if (app.services?.jobs) {
    let started = false
    try {
      const jobId = app.services.jobs.start({
        kind: 'longterm',
        label: `longterm ${id}`,
        run(handle) {
          started = true
          const done = launch().then(view => {
            handle.append(JSON.stringify({ status: (view as { status?: string }).status ?? 'finished' }))
            return { status: 'completed' as const, result: JSON.stringify({ goalId: id }) }
          }).catch(error => ({ status: 'failed' as const, detail: error instanceof Error ? error.message : String(error) }))
          return { cancel: () => { abortGoal(id) }, done }
        },
      })
      app.store.bindDsh(id, { jobId })
      void ensureSession(id)
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`longterm job start failed: ${message}`)
      app.store.note('dsh.job', { goalId: id, error: message })
      if (started) return
    }
  }
  launch()
  void ensureSession(id)
}
