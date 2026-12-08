import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime, schedulePrompt } from '../src/host.ts'
import type { RoleSpec } from '../src/store.ts'

test('原生 Owner 步直接接收正式结果、最新地图和显式用户修订', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-owner-wake-'))
  const config = { dataDir: join(root, 'loop.sqlite') }
  const hooks = new Map<string, (...args: never[]) => unknown>()
  apply({
    on(name: string, handler: (...args: never[]) => unknown) { hooks.set(name, handler) },
    connection: { fetch: { register() { return () => {} } } },
  } as never, config)
  const { store } = runtime(config)
  const { id } = store.createGoal({
    actorId: 'human', title: '测试', goal: '找到信号', workspace: root,
    mandate: { scope: 'workspace', allowedTools: ['read'], maxModelCalls: 12, concurrency: 1, modelRoute: 'probe' },
    requirement: { text: '保留全部样本', source: { kind: 'user' } },
  })
  const sessionId = 'dsh-owner'
  store.bindDsh(id, { sessionId })
  const role: RoleSpec = { role: 'executor', instruction: '执行', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'probe' }
  const { taskId } = store.createTask(id, sessionId, {
    title: '分析样本', kind: 'execution', objective: '计算样本量', rationale: '验证覆盖',
    executor: role, reviewer: { ...role, skills: ['independent-review'] },
  })
  const step = hooks.get('agent/pre-step') as unknown as (payload: unknown, next: () => Promise<unknown>) => Promise<{
    kind: string, messages: { content: { text: string }[] }[],
  }>
  const idle = hooks.get('agent/status') as unknown as (payload: unknown) => void
  const events: unknown[] = []
  const agent = { id: sessionId, session: { snapshotEvents: () => events } }
  const submit = store.claimExecutor(id, taskId)
  const { submissionId } = store.submit({ taskId, attemptId: submit.attemptId, sessionId: submit.sessionId, body: { summary: '样本共 17 个', fields: { result: 17 } } })
  const review = store.beginReview(taskId, submissionId)
  store.review({ taskId, submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS', defects: [], evidence: ['逐项计数'] })
  const input = await step({ agent, turn: 1 }, async () => ({
    kind: 'enter', messages: [{ id: 'wake', source: { kind: 'longterm' }, content: [{ type: 'text', text: '[longterm-owner-wake] event' }] }],
  }))
  const context = input.messages[0]?.content[0]?.text ?? ''
  assert.match(context, /样本共 17 个/)
  assert.match(context, /逐项计数/)
  assert.match(context, /保留全部样本/)
  assert.match(context, /计算样本量/)
  events.push({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  idle({ agent, status: 'idle' })
  assert.equal(store.pendingEvents(id).length, 0)

  store.updateMap(id, { notes: '新路线' }, sessionId)
  const message = { id: 'human-1', source: { kind: 'user' }, content: [{ type: 'text', text: '/requirement append\n保留失败样本的标签' }] }
  const userTurn = await step({ agent, turn: 2 }, async () => ({ kind: 'enter', messages: [message] }))
  const userContext = userTurn.messages[0]?.content[0]?.text ?? ''
  assert.match(userContext, /保留失败样本的标签/)
  assert.match(userContext, /human-1/)
  assert.match(userContext, /"mapChanges":{"notes":"新路线"}/)
  await step({ agent, turn: 2 }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(store.requirementContext(id).versions.length, 2)

  const at = store.now() - 100
  store.setWait(id, { at, reason: '外部窗口到期', fired: false })
  const timer = () => Promise.resolve({
    kind: 'enter', messages: [{ id: 'schedule', source: { kind: 'schedule' }, content: [{ type: 'text', text: schedulePrompt(id, at) }] }],
  })
  const due = await step({ agent, turn: 3 }, timer)
  assert.match(due.messages[0]?.content[0]?.text ?? '', /外部窗口到期/)
  assert.equal((await step({ agent, turn: 4 }, timer)).kind, 'reject')

  store.consumeEvents(id)
  const { taskId: healthy } = store.createTask(id, sessionId, {
    title: '健康任务', kind: 'execution', objective: '继续', rationale: '不打断',
    executor: role, reviewer: { ...role, skills: ['independent-review'] },
  })
  store.claimExecutor(id, healthy)
  const later = at + 1
  store.setWait(id, { at: later, reason: '检查运行', fired: false })
  const suppressed = await step({ agent, turn: 5 }, async () => ({
    kind: 'enter', messages: [{ id: 'schedule-2', source: { kind: 'schedule' }, content: [{ type: 'text', text: schedulePrompt(id, later) }] }],
  }))
  assert.equal(suppressed.kind, 'reject')
  assert.equal(store.provider.getTask(healthy).status, 'in_progress')
  store.close()
})
