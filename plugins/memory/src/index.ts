import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contextStore } from '../../context/src/index.ts'
import { dream, type DreamModel } from './dream.ts'
import { MemoryStore, workspaceScope } from './notes.ts'

export const name = '@local/dsh-memory'
export const inject = ['connection', 'tools']

let current: MemoryStore | undefined
const sessions = new Map<string, string>()
let budget = 8000
let services: { sessionController?: { create(request: { cwd?: string }): Promise<{ sessionId: string }>, resolveAgent?(sessionId: string): Promise<{ agent?: { id?: string, followup?(message: unknown): void, whenIdle?(): Promise<void>, session?: { deriveMessages?: () => { role?: string, text?: string, content?: { text?: string }[] }[] } } }> }, subagents?: unknown } | undefined

export function memoryStore(dataDir?: string): MemoryStore {
  if (current) return current
  const root = dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'memory') : '')
  if (!root) throw new Error('memory 需要 dataDir 或 DSH_HOME')
  current = new MemoryStore(root)
  return current
}

export function rememberSession(sessionId: string, cwd: string): void {
  sessions.set(sessionId, workspaceScope(cwd))
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

function callerScope(exec: { agent?: { id?: string } }): string | null {
  const id = exec.agent?.id
  return id ? sessions.get(id) ?? null : null
}

export function apply(ctx: { connection: { fetch: { register: (route: unknown) => unknown } }, tools: { register: (tool: unknown) => void }, on?: (name: string, listener: (payload: unknown) => void) => void }, config?: { dataDir?: string, budget?: number }): void {
  const store = memoryStore(config?.dataDir)
  if (config?.budget) budget = config.budget
  services = ctx
  ctx.on?.('agent/created', payload => {
    const agent = (payload as { agent?: { id?: string, inject?: (message: unknown) => void }, id?: string, cwd?: string, inject?: (message: unknown) => void })
    const live = agent.agent ?? agent
    if (live.id && agent.cwd) sessions.set(live.id, workspaceScope(agent.cwd))
    const scopes = ['global', live.id ? sessions.get(live.id) || '' : ''].filter(Boolean)
    const injection = store.injection(scopes, budget)
    if (!injection.text || !live.inject) return
    const id = `memory-${injection.versions.map(item => item.revision).join('-')}`
    const inbox = (live as { inbox?: { nextTurn?: { id?: string }[], nextStep?: { id?: string }[] } }).inbox
    const queued = [...(inbox?.nextTurn ?? []), ...(inbox?.nextStep ?? [])]
    if (queued.some(message => message.id === id)) return
    try {
      live.inject({
        id,
        role: 'user',
        content: [{ type: 'text', text: injection.text }],
        source: { kind: 'memory' },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('already pending')) throw error
    }
  })
  const prompts = (ctx as { systemPrompt?: { context(spec: unknown): void } }).systemPrompt
  prompts?.context({
    name: 'memory:core',
    order: 20,
    required: false,
    interpolate: false,
    text: ({ agent }: { agent?: { session?: { header?: { cwd?: string } } } }) => {
      const cwd = agent?.session?.header?.cwd || ''
      const scopes = ['global', cwd ? workspaceScope(cwd) : ''].filter(Boolean)
      return store.injection(scopes, budget).text
    },
  })
  registerMemoryHttp(ctx)
}

export function registerMemoryTools(ctx: { tools: { register: (tool: unknown) => void } }, defineTool: (spec: unknown) => unknown): void {
  const store = memoryStore()
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  ctx.tools.register(defineTool({
    name: 'memory_search',
    description: '在授权的全局记忆和当前工作区记忆里按关键词查找。',
    parameters: { query: { type: 'string', required: true }, scope: { type: 'string' } },
    output,
    execute(args, exec) {
      const own = callerScope(exec)
      const scope = args.scope ? String(args.scope) : 'global'
      try {
        store.assertScope(scope, own)
        return Promise.resolve(store.search(String(args.query), scope === 'global' ? ['global', own].filter((item): item is string => Boolean(item)) : [scope]))
      } catch (error) {
        return Promise.resolve({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'memory_read',
    description: '读取一条笔记、一个 wiki 页或当前核心记忆。',
    parameters: { scope: { type: 'string', required: true }, id: { type: 'string' }, slug: { type: 'string' }, layer: { type: 'string', required: true } },
    output,
    execute(args, exec) {
      try {
        const scope = String(args.scope)
        store.assertScope(scope, callerScope(exec))
        if (args.layer === 'core') return Promise.resolve(store.readCore(scope))
        if (args.layer === 'wiki') return Promise.resolve({ content: store.readWiki(scope, String(args.slug || '_index')) })
        return Promise.resolve(store.readNote(String(args.id), scope))
      } catch (error) {
        return Promise.resolve({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'memory_write',
    description: '写下一条带来源的笔记。用户明确要求用 basis=user，推断用 inferred，已核对的事实用 verified。',
    parameters: {
      scope: { type: 'string', required: true },
      title: { type: 'string', required: true },
      type: { type: 'string', required: true },
      basis: { type: 'string', required: true },
      content: { type: 'string', required: true },
      sourceRefs: { type: 'array', items: { type: 'string' }, required: true },
      id: { type: 'string' },
    },
    output,
    execute(args, exec) {
      try {
        return Promise.resolve(store.writeNote({
          id: args.id ? String(args.id) : `note-${Date.now()}`,
          scope: String(args.scope),
          title: String(args.title),
          type: String(args.type) as 'fact',
          basis: String(args.basis) as 'user',
          content: String(args.content),
          sourceRefs: Array.isArray(args.sourceRefs) ? args.sourceRefs.map(String) : [],
          supersedes: null,
        }, callerScope(exec)))
      } catch (error) {
        return Promise.resolve({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'memory_forget',
    description: '删除一条记忆。删除后的 id 不能被整理写回。',
    parameters: { scope: { type: 'string', required: true }, id: { type: 'string', required: true } },
    output,
    execute(args, exec) {
      try {
        store.forget(String(args.id), String(args.scope), callerScope(exec))
        return Promise.resolve({ deleted: args.id })
      } catch (error) {
        return Promise.resolve({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
}

export function registerMemoryHttp(ctx: { connection: { fetch: { register: (route: unknown) => unknown } } }): void {
  const store = memoryStore()
  ctx.connection.fetch.register({
    path: '/api/memory/scopes',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: () => json({ scopes: store.scopes(), budget }),
  })
  ctx.connection.fetch.register({
    path: '/api/memory/config',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'POST') {
        const body = await request.json() as { budget?: number }
        const next = Number(body.budget)
        if (!Number.isFinite(next) || next < 200 || next > 200000) return json({ error: '注入预算需要在 200 到 200000 字节之间' }, 400)
        budget = Math.round(next)
      }
      return json({ budget })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/memory/notes',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const url = new URL(request.url)
      const scope = url.searchParams.get('scope') || 'global'
      if (request.method === 'GET') return json(store.listNotes(scope))
      const body = await request.json() as { id?: string, scope?: string, title?: string, type?: 'fact', basis?: 'user', content?: string, sourceRefs?: string[] }
      try {
        return json(store.writeNote({
          id: body.id || `note-${Date.now()}`,
          scope: body.scope || scope,
          title: body.title || '',
          type: body.type || 'fact',
          basis: body.basis || 'user',
          content: body.content || '',
          sourceRefs: body.sourceRefs || [],
          supersedes: null,
        }, body.scope || scope))
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/memory/wiki',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch(request: Request) {
      const scope = new URL(request.url).searchParams.get('scope') || 'global'
      return json(store.listWiki(scope))
    },
  })
  ctx.connection.fetch.register({
    path: '/api/memory/core',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch(request: Request) {
      const scope = new URL(request.url).searchParams.get('scope') || 'global'
      return json({ core: store.readCore(scope), injection: store.injection([scope], budget) })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/memory/dreams',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'GET') return json(store.reports())
      const body = await request.json() as { scope?: string }
      const model = await liveModel()
      if (!model) return json({ error: '没有可用的 DSH 会话来运行整理' }, 503)
      const report = await dream(store, contextStore(), model, body.scope || 'global')
      return json(report)
    },
  })
  ctx.connection.fetch.register({
    path: '/api/memory/forget',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const body = await request.json() as { id?: string, scope?: string }
      store.forget(String(body.id), body.scope || 'global', body.scope || 'global')
      return json({ deleted: body.id })
    },
  })
}

async function liveModel(): Promise<DreamModel | null> {
  const controller = services?.sessionController
  if (!controller?.resolveAgent) return null
  return {
    async complete({ role, prompt }) {
      const created = await controller.create({})
      const resolved = await controller.resolveAgent!(created.sessionId)
      const agent = resolved.agent
      if (!agent?.followup || !agent.whenIdle) throw new Error('会话不能接收整理提示')
      agent.followup({ id: `dream-${role}-${Date.now()}`, role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'memory' } })
      await agent.whenIdle()
      const messages = agent.session?.deriveMessages?.() ?? []
      const text = [...messages].reverse().map(message => message.text || message.content?.map(part => part.text || '').join('\n') || '').find(Boolean)
      if (!text) throw new Error('整理会话没有文本')
      return text
    },
  }
}

export function readPrompt(name: string): string {
  return readFileSync(join(import.meta.dirname, '../vendor/claude-cookbooks/prompts', name), 'utf8')
}
