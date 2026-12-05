import assert from 'node:assert/strict'
import test from 'node:test'
import { absorb, bindSchedule, convey, digest, disable, specify } from '../src/loop.ts'
import { SecretaryStore } from '../src/store.ts'

function store() { return new SecretaryStore(':memory:') }

test('同一持续要求只登记一次日程，修改要求发给原 Owner', async () => {
  const secretary = store()
  const created = specify(secretary, {
    utterance: '每周看看自进化研究，只汇报真正有关的',
    objective: '每周汇总自进化研究，判断标准和来源要写明',
    reporting: '有相关结果才汇报',
    sourceRef: 'session:user:1',
    operationKey: 'weekly-rsi',
  })
  const duplicate = specify(secretary, { utterance: '再说一遍', objective: '另一句', sourceRef: 'session:user:2', operationKey: 'weekly-rsi' })
  assert.equal(duplicate.id, created.id)
  assert.equal(duplicate.utterance, created.utterance)
  const schedules: { id: string }[] = []
  const port = {
    create: async () => { const id = `schedule-${schedules.length + 1}`; schedules.push({ id }); return { id } },
    remove: async (id: string) => { schedules.splice(schedules.findIndex(item => item.id === id), 1) },
  }
  const first = await bindSchedule(secretary, port, { intentId: created.id, sessionId: 'secretary-session', at: '2026-12-12T01:00:00.000Z', title: '每周自进化' })
  const second = await bindSchedule(secretary, port, { intentId: created.id, sessionId: 'secretary-session', at: '2026-12-19T01:00:00.000Z', title: '每周自进化' })
  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.equal(schedules.length, 1)
  const sent: string[] = []
  await convey(secretary, { send: async input => { sent.push(input.sessionId + input.text); return { ref: 'm1' } } }, {
    intentId: created.id, ownerSessionId: 'owner-session', text: '用户补充：只看有实验的论文', needsAuthorization: false,
  })
  assert.match(sent[0], /owner-session/)
  await assert.rejects(() => convey(secretary, { send: async () => ({ ref: 'no' }) }, {
    intentId: created.id, ownerSessionId: 'owner-session', text: '把预算调到无限', needsAuthorization: true,
  }))
  const removed = await disable(secretary, port)
  assert.deepEqual(removed, [first.id])
  assert.equal(secretary.config().enabled, false)
  assert.throws(() => specify(secretary, { utterance: 'x', objective: 'y', sourceRef: 'z', operationKey: 'new' }))
})

test('授权不能被汇总吃掉，重复事件不新增', () => {
  const secretary = store()
  const done = absorb(secretary, { eventId: 'e1', sourceKind: 'terminal', sourceRef: 'LT-1', occurredAt: 10, summary: '任务完成', authorization: false })
  const repeat = absorb(secretary, { eventId: 'e1', sourceKind: 'terminal', sourceRef: 'LT-1', occurredAt: 11, summary: '任务完成', authorization: false })
  assert.equal(done && 'created' in done && done.created, true)
  assert.equal(repeat && 'created' in repeat && repeat.created, false)
  absorb(secretary, { eventId: 'e2', sourceKind: 'terminal', sourceRef: 'LT-1', occurredAt: 12, summary: '任务阻塞，需要权限', authorization: true })
  absorb(secretary, { eventId: 'e3', sourceKind: 'note', sourceRef: 'LT-1', occurredAt: 13, summary: '普通进展', authorization: false })
  const grouped = digest(secretary, 100)
  assert.deepEqual(grouped.held, ['e2'])
  assert.ok(grouped.digest.includes('e3') || grouped.notify.includes('e1'))
  assert.throws(() => secretary.resolve('e2', 'archive', null))
  const brief = secretary.publishBrief(['e1', 'e3', 'e2'], '完成一件，另一件还在进行。阻塞的授权另计。', 'msg-1')
  assert.equal(secretary.inbox().find(item => item.eventId === 'e2')?.processingState, 'pending')
  assert.equal(secretary.briefs()[0].id, brief.id)
})
