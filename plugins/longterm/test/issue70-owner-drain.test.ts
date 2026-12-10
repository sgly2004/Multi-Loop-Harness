import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime } from '../src/host.ts'
import { LongTermStore } from '../src/store.ts'

type Hook = (...args: any[]) => any

test('Owner 有序排空 21/45 条事件，失败退避后重试同一批并保留成功的地图版本', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-owner-drain-'))
  const config = { dataDir: join(root, 'db.sqlite') }
  const hooks = new Map<string, Hook>()
  const sessionEvents: any[] = []
  const received: number[][] = []
  const outcomes: string[] = []
  let inFlight = Promise.resolve()
  let turn = 0
  let onTurn: (() => void) | undefined
  const agent = {
    id: 'owner-drain',
    session: { snapshotEvents: () => sessionEvents },
    followup(message: unknown) {
      const turnNumber = ++turn
      inFlight = Promise.resolve().then(async () => {
        const decision = await hooks.get('agent/pre-step')!({ agent, turn: turnNumber }, async () => ({ kind: 'enter', messages: [message] }))
        const context = decision.messages[0].content[0].text as string
        const payload = JSON.parse(context.split('\n').at(-1)!)
        received.push(payload.events.map((event: { id: number }) => event.id))
        onTurn?.()
        const kind = outcomes.shift() ?? 'completed'
        sessionEvents.push({ type: 'turn/end', data: { turn: turnNumber, reason: { kind } } })
        hooks.get('agent/status')!({ agent, status: 'idle' })
      })
    },
    whenIdle() { return inFlight },
  }
  const source = join(root, 'source.txt')
  writeFileSync(source, '原始附件中的约束 B')
  apply({
    on(name: string, handler: Hook) { hooks.set(name, handler) },
    connection: { fetch: { register() { return () => {} } } },
    sessionController: { async create() { return { sessionId: agent.id } } },
    agents: { get(id: string) { return id === agent.id ? agent : undefined } },
    attachments: { fileHostPath() { return source }, imageHostPath() { return undefined } },
    sessions: { async flush() { return true } },
  } as never, config)
  const { store } = runtime(config)
  const goal = store.createGoal({
    actorId: 'human', title: '排空', goal: '消费结果', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 20, concurrency: 1, modelRoute: 'fixture' },
  })
  store.bindDsh(goal.id, { sessionId: agent.id })
  store.consumeEvents(goal.id)
  const enqueue = (count: number, prefix: string) => {
    for (let i = 0; i < count; i += 1) store.enqueue(goal.id, 'test.event', { index: i }, `${prefix}:${i}`)
    return store.pendingEvents(goal.id).map(row => Number(row['id']))
  }
  const wake = () => store.onBudgetShort?.(goal.id, { taskId: '', callsLeft: 1, needed: 1 })
  const until = async (done: () => boolean, timeout = 3000) => {
    const end = Date.now() + timeout
    while (!done()) {
      if (Date.now() > end) throw new Error('Owner drain timed out')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  for (const size of [21, 45]) {
    received.length = 0
    const expected = enqueue(size, `batch-${size}`)
    wake()
    await until(() => store.pendingEvents(goal.id).length === 0)
    assert.deepEqual(received.flat(), expected)
    assert.deepEqual(received.map(batch => batch.length), size === 21 ? [20, 1] : [20, 20, 5])
    assert.equal(store.tasks(goal.id).length, 0)
  }

  received.length = 0
  outcomes.push('error', 'completed', 'completed')
  const expected = enqueue(21, 'retry')
  store.updateMap(goal.id, { notes: '失败回合需要重新看到这个变更' }, agent.id)
  let replayCount = 0
  let extra: number[] = []
  onTurn = () => {
    replayCount += 1
    store.createTask(goal.id, agent.id, { title: '重放任务', kind: 'execution', objective: '一次创建', rationale: '', idempotencyKey: 'replayed-operation' })
    if (replayCount === 1) extra = enqueue(1, 'concurrent').slice(-1)
    if (replayCount === 2) onTurn = undefined
  }
  const start = Date.now()
  wake()
  await until(() => received.length === 1)
  assert.equal(store.pendingEvents(goal.id).length, 22)
  assert.equal(store.db.prepare('SELECT successful_revision FROM lt_owner_progress WHERE long_term_id = ?').get(goal.id)?.['successful_revision'], 1)
  await until(() => store.pendingEvents(goal.id).length === 0, 4000)
  assert.ok(Date.now() - start >= 1800)
  assert.deepEqual(received[0], expected.slice(0, 20))
  assert.deepEqual(received.slice(1).flat(), [...expected, ...extra])
  assert.equal(store.tasks(goal.id).length, 1)
  assert.equal(store.db.prepare('SELECT retry_count FROM lt_owner_progress WHERE long_term_id = ?').get(goal.id)?.['retry_count'], 0)
  assert.equal(store.actualCalls(goal.id), 8)
  assert.equal(store.goal(goal.id)['work_calls'], 7)
  assert.equal(store.held(goal.id), 0)
  const callsBeforeCapacityWait = store.actualCalls(goal.id)
  const capacity = store.callsLeft(goal.id)
  assert.equal(store.reserve(goal.id, capacity), true)
  enqueue(1, 'capacity')
  wake()
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(store.pendingEvents(goal.id).length, 1)
  assert.equal(store.actualCalls(goal.id), callsBeforeCapacityWait)
  store.release(goal.id, capacity)
  await until(() => store.pendingEvents(goal.id).length === 0, 3000)
  assert.equal(store.actualCalls(goal.id), callsBeforeCapacityWait + 1)
  assert.equal(store.held(goal.id), 0)
  const hash = createHash('sha256').update(readFileSync(source)).digest('hex')
  const originalCount = store.requirementContext(goal.id).versions.length
  await hooks.get('agent/pre-step')!({ agent, turn: ++turn }, async () => ({
    kind: 'enter', messages: [{ id: 'ordinary', source: { kind: 'user' }, content: [{ type: 'text', text: '普通讨论' }] }],
  }))
  assert.equal(store.requirementContext(goal.id).versions.length, originalCount)
  const amended = await hooks.get('agent/pre-step')!({ agent, turn: ++turn }, async () => ({
    kind: 'enter', messages: [{ id: 'amend', source: { kind: 'user' }, content: [
      { type: 'text', text: '/requirement append\n请遵守附件约束' },
      { type: 'file', attachment: { attachmentId: `sha256:${hash}`, bytes: 22, name: 'source.txt' } },
    ] }],
  }))
  const context = store.requirementContext(goal.id) as { effective: { requirement: { attachments: { path: string }[] } }[] }
  const attachment = context.effective.at(-1)!.requirement.attachments[0]!
  assert.equal(readFileSync(join(root, attachment.path), 'utf8'), '原始附件中的约束 B')
  assert.match(amended.messages[0].content[0].text, /请遵守附件约束/)
  assert.match(amended.messages[0].content[0].text, /source\.txt/)
  store.close()
})

test('重启后恢复持久化的待处理事件和退避期限', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-owner-restart-'))
  const database = join(root, 'db.sqlite')
  const store = new LongTermStore(database)
  store.db.exec(`CREATE TABLE lt_owner_progress (
    long_term_id TEXT PRIMARY KEY, successful_revision INTEGER NOT NULL DEFAULT 0,
    retry_count INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0
  )`)
  const goal = store.createGoal({
    actorId: 'human', title: '重启', goal: '继续消费', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 12, concurrency: 1, modelRoute: 'fixture' },
  })
  store.bindDsh(goal.id, { sessionId: 'restart-owner' })
  store.consumeEvents(goal.id)
  store.enqueue(goal.id, 'test.event', { value: 1 }, 'restart:event')
  store.db.prepare('INSERT INTO lt_owner_progress(long_term_id, successful_revision, retry_count, retry_at) VALUES (?, 1, 1, ?)').run(goal.id, Date.now() + 250)
  store.close()
  const host = new URL('../src/host.ts', import.meta.url).href
  const source = `
    import { apply, runtime } from ${JSON.stringify(host)}
    const config = { dataDir: ${JSON.stringify(database)} }
    const hooks = new Map(), events = [], seen = []
    let pending = Promise.resolve(), turn = 0
    const agent = { id: 'restart-owner', session: { snapshotEvents: () => events },
      followup(message) { const n = ++turn; pending = Promise.resolve().then(async () => {
        const step = await hooks.get('agent/pre-step')({ agent, turn: n }, async () => ({ kind: 'enter', messages: [message] }))
        seen.push(...JSON.parse(step.messages[0].content[0].text.split('\\n').at(-1)).events.map(item => item.id))
        events.push({ type: 'turn/end', data: { turn: n, reason: { kind: 'completed' } } })
        hooks.get('agent/status')({ agent, status: 'idle' })
      }) }, whenIdle() { return pending } }
    apply({ on(name, hook) { hooks.set(name, hook) }, connection: { fetch: { register() {} } },
      sessionController: { async create() { return { sessionId: agent.id } } },
      agents: { get(id) { return id === agent.id ? agent : undefined } }, sessions: { async flush() { return true } } }, config)
    const { store } = runtime(config)
    const goalId = ${JSON.stringify(goal.id)}
    const until = Date.now() + 4000
    while (store.pendingEvents(goalId).length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10))
    console.log(JSON.stringify({ seen, pending: store.pendingEvents(goalId).length, turns: turn }))
    store.close()
  `
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', timeout: 5000 }).trim())
  assert.equal(result.pending, 0)
  assert.equal(result.turns, 1)
  assert.equal(result.seen.length, 1)
})
