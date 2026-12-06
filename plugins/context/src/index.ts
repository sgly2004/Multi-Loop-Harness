import { join } from 'node:path'
import { ContextStore } from './store.ts'
import { syncTimeline, timelineStatus } from './timeline.ts'

export const name = '@local/dsh-context'
export const inject = ['connection', 'tools']

let current: ContextStore | undefined

export function contextStore(dataDir?: string): ContextStore {
  if (current) return current
  const path = dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'context', 'context.sqlite') : '')
  if (!path) throw new Error('context 需要 dataDir 或 DSH_HOME')
  current = new ContextStore(path)
  return current
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

type ToolHost = { tools: { register: (tool: unknown) => void } }
type DefineTool = (spec: unknown) => unknown

export function registerContextTools(ctx: ToolHost, defineTool: DefineTool): void {
  const store = contextStore()
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  const writer = (exec: { agent?: { id?: string } }) => exec.agent?.id || ''
  ctx.tools.register(defineTool({
    name: 'context_append',
    description: '把一条原始记录写入 Context。写入者是当前会话，不能冒充别人。',
    parameters: {
      sourceKind: { type: 'string', required: true },
      sourceRef: { type: 'string', required: true },
      text: { type: 'string', required: true },
      scope: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      idempotencyKey: { type: 'string', required: true },
    },
    output,
    execute(args: Record<string, unknown>, exec: { agent?: { id?: string } }) {
      const session = writer(exec)
      if (!session) return Promise.resolve({ error: '没有会话' })
      const saved = store.append({
        sourceKind: String(args.sourceKind) as 'capture',
        sourceRef: String(args.sourceRef),
        originalText: String(args.text),
        scope: args.scope ? String(args.scope) : 'global',
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        idempotencyKey: String(args.idempotencyKey),
        writerSessionId: session,
      })
      return Promise.resolve({ id: saved.record.id, created: saved.created })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'context_search',
    description: '按来源、作用域、标签或文本查找还在的原始记录。',
    parameters: { sourceKind: { type: 'string' }, scope: { type: 'string' }, text: { type: 'string' }, tag: { type: 'string' } },
    output,
    execute(args: Record<string, unknown>) {
      return Promise.resolve(store.search({
        sourceKind: args.sourceKind ? String(args.sourceKind) : undefined,
        scope: args.scope ? String(args.scope) : undefined,
        text: args.text ? String(args.text) : undefined,
        tag: args.tag ? String(args.tag) : undefined,
      }))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'context_get',
    description: '读取一条原始记录。原始正文和派生文本是分开的。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute(args: Record<string, unknown>) {
      try { return Promise.resolve(store.get(String(args.id))) } catch (error) { return Promise.resolve({ error: error instanceof Error ? error.message : String(error) }) }
    },
  }))
}

export function apply(ctx: { connection: { fetch: { register: (route: unknown) => unknown } } }, config?: { dataDir?: string }): void {
  const store = contextStore(config?.dataDir)
  syncTimeline(store)
  ctx.connection.fetch.register({
    path: '/api/context/records',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'GET') {
        const url = new URL(request.url)
        return json(store.search({
          sourceKind: url.searchParams.get('sourceKind') || undefined,
          scope: url.searchParams.get('scope') || undefined,
          text: url.searchParams.get('text') || undefined,
          tag: url.searchParams.get('tag') || undefined,
          before: Number(url.searchParams.get('before') || 0) || undefined,
        }))
      }
      const body = await request.json() as { sourceKind?: string, sourceRef?: string, text?: string, scope?: string, tags?: string[], idempotencyKey?: string }
      try {
        const saved = store.append({
          sourceKind: (body.sourceKind || 'capture') as 'capture',
          sourceRef: body.sourceRef || 'capture:ui',
          originalText: body.text || '',
          scope: body.scope || 'global',
          tags: body.tags || [],
          idempotencyKey: body.idempotencyKey || '',
          writerSessionId: 'user:local',
        })
        return json(saved)
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })
  ctx.connection.fetch.register({
    path: '/api/context/records/delete',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const body = await request.json() as { id?: string }
      store.remove(String(body.id || ''))
      return json({ deleted: body.id })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/context/timeline',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'POST') {
        const body = await request.json() as { enabled?: boolean, paused?: boolean, exclude?: string[], retainMs?: number, windowTitle?: boolean }
        store.setTimeline(body)
        syncTimeline(store)
      }
      return json({ config: store.timelineConfig(), status: timelineStatus(store) })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/context/feedback',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      const body = await request.json() as { sessionId?: string, messageId?: string, rating?: 'positive' | 'negative', note?: string, withdraw?: boolean }
      if (!body.sessionId || !body.messageId) return json({ error: '缺少会话或消息' }, 400)
      if (body.withdraw) {
        store.withdrawFeedback(body.sessionId, body.messageId)
        return json({ withdrawn: true })
      }
      if (body.rating !== 'positive' && body.rating !== 'negative') return json({ error: 'rating 只能是 positive 或 negative' }, 400)
      return json(store.feedback({ sessionId: body.sessionId, messageId: body.messageId, rating: body.rating, note: body.note, writerSessionId: 'user:local' }))
    },
  })
  ctx.connection.fetch.register({
    path: '/api/context/rules',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'POST') {
        const body = await request.json() as { rules?: { id?: string, enabled?: boolean, sourceKind?: string, matchText?: string, tag?: string }[] }
        return json({ rules: store.saveTagRules(body.rules ?? []) })
      }
      return json({ rules: store.tagRules() })
    },
  })
  ctx.connection.fetch.register({
    path: '/api/context/subscriptions',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'POST') {
        const body = await request.json() as { scheduleId?: string, scope?: string, tags?: string[] }
        if (!body.scheduleId) return json({ error: '缺少 scheduleId' }, 400)
        store.bindSubscription({ scheduleId: body.scheduleId, scope: body.scope, tags: body.tags })
      }
      return json(store.subscriptions())
    },
  })
}
