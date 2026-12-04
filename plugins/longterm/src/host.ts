import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LoopError } from './errors.ts'
import { LongTermStore, type Mandate } from './store.ts'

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

let current: { store: LongTermStore, engine: LongTermEngine, config: LongTermConfig } | undefined
const jobs = new Map<string, Promise<unknown>>()

export function runtime(config: LongTermConfig | undefined) {
  if (current) return current
  const dataDir = config?.dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'longterm', 'longterm.sqlite') : '')
  if (!dataDir) throw new Error('longterm 需要 dataDir 或 DSH_HOME')
  mkdirSync(dirname(dataDir), { recursive: true })
  const store = new LongTermStore(dataDir)
  current = { store, engine: new LongTermEngine(store, join(dirname(dataDir), 'loop.jsonl')), config: config ?? {} }
  return current
}

export function apply(ctx: FetchHost, config: LongTermConfig | undefined): void {
  const app = runtime(config)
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
        app.store.stop(String(body.id), body.actorId || 'user:local')
        return json({ id: body.id, status: 'cancelled' })
      } catch (error) {
        const message = error instanceof LoopError ? error.message : String(error)
        return json({ error: message }, 400)
      }
    },
  })
}

export function startRun(id: string): void {
  const app = current
  if (!app || jobs.has(id)) return
  const modelName = String(app.store.mandate(id).modelRoute)
  const model = new CursorRoleModel(app.config.agentBin || process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent')
  void modelName
  const job = app.engine.run(id, model).finally(() => jobs.delete(id))
  jobs.set(id, job)
}
