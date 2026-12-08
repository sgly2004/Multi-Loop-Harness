import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { RoleReply, RoleTurn } from '../src/engine.ts'
import { apply, runtime } from '../src/host.ts'
import { registerLongTermTools } from '../src/tools.ts'

test('API 默认字段合同通过原生提交、真实字段观察和验收', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-phase5-'))
  process.env.DSH_HOME = root
  const config = { dataDir: join(root, 'lt.sqlite') }
  const routes = new Map<string, { fetch(request: Request): Promise<Response> | Response }>()
  const tools = new Map<string, { execute(args: Record<string, unknown>, exec: unknown): Promise<unknown>, description: string }>()
  // Capture the real API route while keeping its automatic host job dormant;
  // the scripted model below drives the same engine and native tools.
  apply({ connection: { fetch: { register(route) { routes.set(route.path, route); return () => {} } } }, jobs: { attachController() {}, start() { return 'test-job' } } } as never, config)
  registerLongTermTools({ tools: { register(tool) { const item = tool as { name: string, execute(args: Record<string, unknown>, exec: unknown): Promise<unknown>, description: string }; tools.set(item.name, item) } } }, config)
  const { store, engine } = runtime(config)
  const response = await routes.get('/api/longterm/tasks')!.fetch(new Request('http://local/api/longterm/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '加法', objective: '计算 2+2', workspace: join(root, 'ws'), metrics: ['提交字段 result 等于 4'] }) }))
  assert.equal(response.status, 200)
  const { goalId, taskId } = await response.json() as { goalId: string, taskId: string }
  const executor = JSON.parse(String(store.meta(taskId)['executor_json']))
  assert.deepEqual(executor.outputContract, { requiredFields: ['result'] })
  assert.match(tools.get('longterm_observe')!.description, /字段名/)
  engine.launch(goalId, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      const chatId = `phase5-${turn.role}`
      store.rememberChat(turn.attemptId as string, chatId)
      const caller = { agent: { id: chatId } }
      if (turn.role === 'executor') {
        const submitted = await tools.get('longterm_submit')!.execute({ summary: '计算完成', fields: { result: 4 }, artifacts: {} }, caller) as { accepted?: boolean, submissionId?: string }
        assert.equal(submitted.accepted, true)
        const repeat = await tools.get('longterm_submit')!.execute({ fields: { result: 4 }, summary: '计算完成' }, caller) as { submissionId?: string, recovered?: boolean }
        assert.equal(repeat.recovered, true)
        assert.equal(repeat.submissionId, submitted.submissionId)
      } else {
        assert.match(turn.prompt, /\{"artifact":"result","kind":"field"\}/)
        assert.doesNotMatch(turn.prompt, /缺少 marker|字段 marker 时必须/)
        const rejected = await tools.get('longterm_review')!.execute({ verdict: 'PASS', defects: [], evidence: [], verification: [] }, caller) as { code?: string }
        assert.equal(rejected.code, 'CAPABILITY_UNAVAILABLE')
        const observed = await tools.get('longterm_observe')!.execute({ artifact: 'result', kind: 'field' }, caller) as { id: string, value: unknown }
        assert.equal(observed.value, 4)
        assert.ok(observed.id)
        const review = await tools.get('longterm_review')!.execute({ verdict: 'PASS', defects: [], evidence: ['result'], verification: [{ metricIndex: 0, observationIds: [observed.id], location: 'fields.result = 4' }] }, caller) as { status?: string }
        assert.ok(review.status)
        assert.equal(store.provider.getTask(taskId).status, 'in_review')
      }
      return { text: '', source: 'tool', sessionId: chatId }
    },
  })
  await engine.whenIdle(goalId)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  const observations = store.db.prepare('SELECT artifact, kind FROM lt_reviewer_observations WHERE submission_id = (SELECT id FROM lt_submissions WHERE task_id = ?)').all(taskId)
  assert.deepEqual(observations.map(row => ({ ...row })), [{ artifact: 'result', kind: 'field' }])
  store.close()
})
