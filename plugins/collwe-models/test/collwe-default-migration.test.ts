import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'collwe-default-'))

const { apply } = await import('../src/index.ts')
const { readDefaults, setDefault } = await import('../src/store.ts')

interface Route { path: string, methods: string[], fetch: (request: Request) => Promise<Response> | Response }

function host(catalog: { models: unknown[] }): { ctx: Record<string, unknown>, routes: Map<string, Route> } {
  const routes = new Map<string, Route>()
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/account/catalog/models')) {
      const capability = url.searchParams.get('capability')
      const rows = capability ? catalog.models.filter(model => (model as { capability?: string }).capability === capability) : catalog.models
      return new Response(JSON.stringify(rows), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify([]), { headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  const ctx = {
    connection: { fetch: { register(route: Route) { routes.set(route.path, route) } } },
    tools: { register() {} },
    credentials: {
      async resolve(ref: string) { return ref === 'COLLWE_MAAS_API_KEY' ? { value: 'sk-test', source: 'memory' } : undefined },
      async set() {},
      async unset() {},
      async readRecord() { return undefined },
      async modifyRecord() { return undefined },
      async deleteRecord() {},
    },
    config: { baseUrl: 'https://weibusui.com' },
  }
  return { ctx, routes }
}

function request(path: string, method: string, body?: unknown): Request {
  return new Request('http://host' + path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
}

test('默认模型指向真实目录里的模型，而不是已经下线的旧标识', async () => {
  const catalog = {
    models: [
      { id: 'uuid-chat', name: 'DeepSeek V4 Flash', slug: 'deepseek-v4-flash', capability: 'chat', vendor: 'DeepSeek' },
      { id: 'uuid-image', name: 'Seedream 5.0 Flash', slug: 'seedream-5-0-flash', capability: 'image', vendor: 'ByteDance' },
    ],
  }
  const h = host(catalog)
  apply(h.ctx as never)
  setDefault('text', { provider: 'collwe', model: 'deepseek-v4-flash' })
  setDefault('image', { provider: 'collwe', model: 'seedream-5-0-flash' })
  const models = h.routes.get('/api/collwe/models')!
  const response = await models.fetch(request('/api/collwe/models', 'GET'))
  const body = await response.json() as { defaults: { text?: { model: string }, image?: { model: string } } }
  assert.equal(body.defaults.text?.model, 'uuid-chat')
  assert.equal(body.defaults.image?.model, 'uuid-image')
  assert.equal(readDefaults().text?.model, 'uuid-chat', '迁移后的默认模型要落盘')
})

test('目录里没有的默认模型保持原样，不被换成别的模型', async () => {
  const catalog = {
    models: [{ id: 'uuid-chat', name: 'DeepSeek V4 Flash', slug: 'deepseek-v4-flash', capability: 'chat', vendor: 'DeepSeek' }],
  }
  const h = host(catalog)
  apply(h.ctx as never)
  setDefault('text', { provider: 'collwe', model: 'a-model-that-does-not-exist' })
  const models = h.routes.get('/api/collwe/models')!
  const response = await models.fetch(request('/api/collwe/models', 'GET'))
  const body = await response.json() as { defaults: { text?: { model: string } } }
  assert.equal(body.defaults.text?.model, 'a-model-that-does-not-exist')
})
