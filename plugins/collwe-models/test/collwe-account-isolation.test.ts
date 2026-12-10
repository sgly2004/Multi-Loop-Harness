import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'collwe-isolation-'))

const { apply } = await import('../src/index.ts')
const { readDefaults, setDefault } = await import('../src/store.ts')

interface Route { path: string, methods: string[], fetch: (request: Request) => Promise<Response> | Response }

/** A host that keeps the routes and the credential seam in memory. */
function host(): { ctx: Record<string, unknown>, routes: Map<string, Route>, credentials: Map<string, string>, records: Map<string, unknown>, calls: { url: string, body: string }[] } {
  const routes = new Map<string, Route>()
  const credentials = new Map<string, string>()
  const records = new Map<string, unknown>()
  const calls: { url: string, body: string }[] = []
  const ctx = {
    connection: { fetch: { register(route: Route) { routes.set(route.path, route) } } },
    tools: { register() {} },
    credentials: {
      async resolve(ref: string) { const value = credentials.get(ref); return value ? { value, source: 'memory' } : undefined },
      async set(ref: string, value: string) { credentials.set(ref, value) },
      async unset(ref: string) { credentials.delete(ref) },
      async readRecord(key: string) { const payload = records.get(key); return payload === undefined ? undefined : { kind: 'grant', payload } },
      async modifyRecord(key: string, mutate: (current: { kind: string, payload?: unknown } | undefined) => Promise<{ kind: string, payload?: unknown } | undefined>) {
        const next = await mutate(records.has(key) ? { kind: 'grant', payload: records.get(key) } : undefined)
        if (!next) records.delete(key)
        else records.set(key, next.payload)
        return next
      },
      async deleteRecord(key: string) { records.delete(key) },
    },
    config: { baseUrl: 'https://weibusui.com' },
  }
  return { ctx, routes, credentials, records, calls }
}

function request(path: string, method: string, body?: unknown): Request {
  return new Request('http://host' + path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
}

/** Answer the MaaS endpoints the account routes use. */
function stubMaaS(calls: { url: string, body: string }[], account: { id: string }): void {
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, body: String(init.body ?? '') })
    if (url.includes('/api/auth/sms/login')) {
      return new Response(JSON.stringify({ access_token: 'jwt-' + account.id, user_id: account.id, expires_in: 3600 }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/api/auth/me')) {
      return new Response(JSON.stringify({ id: account.id, display_name: '用户' + account.id }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ models: [] }), { headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
}

test('登出会清掉推理 Key 与默认模型', async () => {
  const h = host()
  apply(h.ctx as never)
  const bind = h.routes.get('/api/collwe/maas/api-key')!
  const logout = h.routes.get('/api/collwe/maas/logout')!
  await bind.fetch(request('/api/collwe/maas/api-key', 'POST', { key: 'sk-account-one' }))
  assert.equal(h.credentials.get('COLLWE_MAAS_API_KEY'), 'sk-account-one')
  setDefault('text', { provider: 'collwe', model: 'deepseek-v4-flash' })
  await logout.fetch(request('/api/collwe/maas/logout', 'POST'))
  assert.equal(h.credentials.get('COLLWE_MAAS_API_KEY'), undefined, '登出后推理 Key 不能留下')
  assert.equal(readDefaults().text, undefined, '登出后默认模型不能留下')
})

test('登录新账户不会沿用旧账户的 Key', async () => {
  const h = host()
  apply(h.ctx as never)
  const bind = h.routes.get('/api/collwe/maas/api-key')!
  const login = h.routes.get('/api/collwe/maas/login')!
  stubMaaS(h.calls, { id: 'user-a' })
  await login.fetch(request('/api/collwe/maas/login', 'POST', { phone: '13800000000', code: '1234' }))
  await bind.fetch(request('/api/collwe/maas/api-key', 'POST', { key: 'sk-account-a' }))
  // The second account signs in: the first account's key is not carried over.
  stubMaaS(h.calls, { id: 'user-b' })
  await login.fetch(request('/api/collwe/maas/login', 'POST', { phone: '13900000000', code: '1234' }))
  assert.equal(h.credentials.get('COLLWE_MAAS_API_KEY'), undefined, '换账户后旧 Key 必须失效')
})

test('没有配置默认媒体模型时明确报错，不替用户选付费模型', async () => {
  const h = host()
  apply(h.ctx as never)
  const images = h.routes.get('/api/collwe/media/images')!
  stubMaaS(h.calls, { id: 'user-a' })
  const response = await images.fetch(request('/api/collwe/media/images', 'POST', { prompt: '一只猫' }))
  const body = await response.json() as { error?: string }
  assert.match(String(body.error), /默认图像模型/)
})
