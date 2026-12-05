import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contextStore } from '../../context/src/index.ts'
import { subscribeLoopEvents } from '../../longterm/src/host.ts'
import { absorb, bindSchedule, convey, digest, disable, specify, type MessagePort, type SchedulePort } from './loop.ts'
import { SecretaryStore } from './store.ts'

export const name = '@local/dsh-super-agent'
export const inject = ['connection', 'tools', 'schedule', 'sessionController', 'agents', 'sessions']

let current: SecretaryStore | undefined

export function secretaryStore(dataDir?: string): SecretaryStore {
  if (current) return current
  const path = dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'secretary', 'secretary.sqlite') : '')
  if (!path) throw new Error('secretary 需要 dataDir 或 DSH_HOME')
  current = new SecretaryStore(path)
  return current
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

export function apply(ctx: {
  connection: { fetch: { register: (route: unknown) => unknown } }
  tools: { register: (tool: unknown) => void }
  schedule?: { create(request: { title: string, prompt: string, timing: { kind: 'at', at: string }, target?: { kind: 'session', sessionId: string } }): Promise<{ id: string }>, edit?(request: { id: string, action: 'delete' }): Promise<unknown> }
  sessionController?: { create(request: { cwd?: string }): Promise<{ sessionId: string }>, resolveAgent?(sessionId: string): Promise<{ agent?: { id?: string, followup?(message: unknown): void } }> }
}, config?: { dataDir?: string }): void {
  const store = secretaryStore(config?.dataDir)
  const skill = readFileSync(join(import.meta.dirname, '../skills/secretary/SKILL.md'), 'utf8')
  const schedules: SchedulePort = {
    async create(input) {
      if (!ctx.schedule) throw new Error('宿主没有 Schedule')
      const created = await ctx.schedule.create({
        title: input.title,
        prompt: input.prompt,
        timing: { kind: 'at', at: input.at },
        target: { kind: 'session', sessionId: input.sessionId },
      })
      return { id: created.id }
    },
    async remove(id) {
      if (!ctx.schedule?.edit) throw new Error('宿主不能删除 Schedule')
      await ctx.schedule.edit({ id, action: 'delete' })
    },
  }
  const messages: MessagePort = {
    async send(input) {
      const agent = (await ctx.sessionController?.resolveAgent?.(input.sessionId))?.agent
      if (!agent?.followup) throw new Error(`会话 ${input.sessionId} 不在当前进程`)
      const ref = `msg-${Date.now()}`
      agent.followup({ id: ref, role: 'user', content: [{ type: 'text', text: input.text }], source: { kind: 'secretary' } })
      return { ref }
    },
  }
  subscribeLoopEvents(event => {
    const summary = event.kind === 'terminal' ? `任务 ${event.taskId} ${event.status}` : `长程 ${event.goalId} 有新事件`
    const authorization = event.status === 'blocked'
    absorb(store, {
      eventId: `${event.kind}:${event.goalId}:${event.taskId || ''}:${event.status || ''}`,
      sourceKind: event.kind,
      sourceRef: event.goalId,
      occurredAt: Date.now(),
      summary,
      authorization,
    })
  })
  bridges = { schedules, messages, store }
  ctx.connection.fetch.register({
    path: '/api/secretary',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request: Request) => {
      if (request.method === 'POST') {
        const body = await request.json() as {
          enabled?: boolean, model?: string, preference?: string, quiet?: string,
          utterance?: string, objective?: string, operationKey?: string, sourceRef?: string,
          action?: 'bind' | 'convey' | 'open' | 'brief' | 'wait',
          intentId?: string, sessionId?: string, at?: string, title?: string, text?: string,
          needsAuthorization?: boolean, eventIds?: string[], bodyText?: string,
        }
        try {
          if (body.action === 'open') {
            const created = await ctx.sessionController?.create({ cwd: process.cwd() })
            if (!created?.sessionId) return json({ error: '宿主没有会话' }, 503)
            return json({ sessionId: created.sessionId })
          }
          if (body.action === 'bind') {
            return json(await bindSchedule(store, schedules, {
              intentId: String(body.intentId), sessionId: String(body.sessionId), at: String(body.at), title: String(body.title),
            }))
          }
          if (body.action === 'convey') {
            return json(await convey(store, messages, {
              intentId: String(body.intentId), ownerSessionId: String(body.sessionId), text: String(body.text), needsAuthorization: Boolean(body.needsAuthorization),
            }))
          }
          if (body.action === 'wait') {
            const resolved = await ctx.sessionController?.resolveAgent?.(String(body.sessionId))
            const agent = resolved?.agent
            if (!agent?.whenIdle) return json({ error: '会话不在当前进程' }, 503)
            await agent.whenIdle()
            const messages = agent.session?.deriveMessages?.() ?? []
            const text = [...messages].reverse().map(message => message.text || message.content?.map(part => part.text || '').join('\n') || '').find(Boolean) || ''
            return json({ text })
          }
          if (body.action === 'brief') {
            const ids = body.eventIds || []
            return json(store.publishBrief(ids, String(body.bodyText || ''), null))
          }
          if (body.utterance && body.objective && body.operationKey) {
            return json(specify(store, { utterance: body.utterance, objective: body.objective, operationKey: body.operationKey, sourceRef: body.sourceRef || 'ui', reporting: '' }))
          }
          store.setConfig({ enabled: body.enabled, model: body.model, preference: body.preference, quiet: body.quiet })
          if (body.enabled === false) await disable(store, schedules).catch(() => undefined)
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 400)
        }
      }
      const grouped = digest(store, Date.now())
      return json({ config: store.config(), intents: store.intents(), inbox: store.inbox(), briefs: store.briefs(), grouped, skill })
    },
  })
}

let bridges: { schedules: SchedulePort, messages: MessagePort, store: SecretaryStore } | undefined

export function registerSecretaryTools(ctx: { tools: { register: (tool: unknown) => void } }, defineTool: (spec: unknown) => unknown): void {
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  ctx.tools.register(defineTool({
    name: 'intent_put',
    description: '记录一条持续意图。相同 operationKey 不会重复创建。',
    parameters: { utterance: { type: 'string', required: true }, objective: { type: 'string', required: true }, sourceRef: { type: 'string', required: true }, operationKey: { type: 'string', required: true }, reporting: { type: 'string' } },
    output,
    execute(args) {
      try {
        return Promise.resolve(specify(bridges!.store, {
          utterance: String(args.utterance), objective: String(args.objective), sourceRef: String(args.sourceRef), operationKey: String(args.operationKey), reporting: args.reporting ? String(args.reporting) : '',
        }))
      } catch (error) {
        return Promise.resolve({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'intent_bind_schedule',
    description: '把意图登记成一次原生 Schedule。已有绑定时直接返回，不新建。',
    parameters: { intentId: { type: 'string', required: true }, sessionId: { type: 'string', required: true }, at: { type: 'string', required: true }, title: { type: 'string', required: true } },
    output,
    execute(args) {
      return bindSchedule(bridges!.store, bridges!.schedules, { intentId: String(args.intentId), sessionId: String(args.sessionId), at: String(args.at), title: String(args.title) })
        .then(value => value)
        .catch(error => ({ error: error instanceof Error ? error.message : String(error) }))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'message_send',
    description: '把要求发给已有会话。不能用来扩大授权。',
    parameters: { intentId: { type: 'string', required: true }, sessionId: { type: 'string', required: true }, text: { type: 'string', required: true }, needsAuthorization: { type: 'boolean' } },
    output,
    execute(args) {
      return convey(bridges!.store, bridges!.messages, {
        intentId: String(args.intentId), ownerSessionId: String(args.sessionId), text: String(args.text), needsAuthorization: Boolean(args.needsAuthorization),
      }).catch(error => ({ error: error instanceof Error ? error.message : String(error) }))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'inbox_list',
    description: '读取秘书收件。授权事项会标成 needs_user。',
    parameters: {},
    output,
    execute() { return Promise.resolve(bridges!.store.inbox()) },
  }))
  ctx.tools.register(defineTool({
    name: 'brief_publish',
    description: '把已经分类的非授权事项收成一条简报。',
    parameters: { eventIds: { type: 'array', items: { type: 'string' }, required: true }, body: { type: 'string', required: true } },
    output,
    execute(args) {
      const ids = Array.isArray(args.eventIds) ? args.eventIds.map(String) : []
      contextStore().append({
        sourceKind: 'capture', sourceRef: 'secretary:brief', originalText: String(args.body), tags: ['brief'], idempotencyKey: `brief:${ids.join(',')}`, writerSessionId: bridges!.store.config().sessionId || 'secretary',
      })
      return Promise.resolve(bridges!.store.publishBrief(ids, String(args.body), null))
    },
  }))
}
