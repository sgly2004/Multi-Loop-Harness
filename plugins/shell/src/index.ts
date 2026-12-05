import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const name = '@local/dsh-shell'
export const inject = ['connection']

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

export function readSchedules(home = process.env.DSH_HOME || ''): unknown[] {
  if (!home) return []
  try {
    const data = JSON.parse(readFileSync(join(home, 'storages', 'schedule.json'), 'utf8')) as { tables?: { tasks?: Record<string, { record?: { id?: string, kind?: string, title?: string, scheduledAt?: string }, status?: string, target?: unknown, updatedAt?: string, lastDelivery?: { status?: string } }> } }
    return Object.values(data.tables?.tasks ?? {}).map(task => ({
      id: task.record?.id,
      kind: task.record?.kind,
      title: task.record?.title,
      scheduledAt: task.record?.scheduledAt,
      status: task.status,
      target: task.target,
      updatedAt: task.updatedAt,
      lastStatus: task.lastDelivery?.status ?? null,
    }))
  } catch (error) {
    return [{ error: error instanceof Error ? error.message : String(error) }]
  }
}

export function apply(ctx: { connection: { fetch: { register: (route: unknown) => unknown } } }): void {
  ctx.connection.fetch.register({
    path: '/api/schedules',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch() { return json(readSchedules()) },
  })
  ctx.connection.fetch.register({
    path: '/api/shell/plugins',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch() {
      const home = process.env.DSH_HOME || ''
      try {
        const pkg = JSON.parse(readFileSync(join(home, 'profiles', 'web', 'package.json'), 'utf8')) as { dsh?: { profile?: { bundles?: string[] } } }
        return json({ bundles: pkg.dsh?.profile?.bundles ?? [], note: '启停和配置仍在原生插件页，这里只列出当前 profile 的 bundle。' })
      } catch (error) {
        return json({ bundles: [], error: error instanceof Error ? error.message : String(error) })
      }
    },
  })
}
