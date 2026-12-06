import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime } from '../src/host.ts'
import type { GoalContract } from '../src/store.ts'

test('用户可通过既有 Long Term HTTP 约定授权合同新版本', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-contract-api-'))
  const routes = new Map<string, { fetch(request: Request): Promise<Response> | Response }>()
  const config = { dataDir: join(root, 'lt.sqlite') }
  apply({ connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } } }, config)
  const store = runtime(config).store
  const contract: GoalContract = { version: 1, destination: '目标', background: '', constraints: '', deliverables: '报告', allowedConclusions: '', criteria: [{ id: 'C1', text: '有证据' }] }
  const goal = store.createGoal({ actorId: 'user:local', title: '目标', goal: '目标', workspace: join(root, 'ws'), mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 4, concurrency: 1, modelRoute: 'scripted-1' }, contract })
  const endpoint = routes.get('/api/longterm/contract')!
  const make = (actorId: string, expectedVersion: number) => new Request('http://local/api/longterm/contract', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: goal.id, actorId, expectedVersion, reason: '用户明确调整', contract: { ...contract, version: 2, destination: '新目标' } }) })
  const denied = await endpoint.fetch(make(store.owner(goal.id).sessionId, 1))
  assert.equal(denied.status, 400)
  const accepted = await endpoint.fetch(make('user:local', 1))
  assert.equal(accepted.status, 200)
  assert.equal((store.view(goal.id) as { contractHistory: unknown[] }).contractHistory.length, 2)
  const stale = await endpoint.fetch(make('user:local', 1))
  assert.equal(stale.status, 400)
  assert.equal(store.goal(goal.id).goal, '目标')
  store.close()
})
