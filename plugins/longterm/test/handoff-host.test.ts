import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DshRoleModel, runtime } from '../src/host.ts'

test('native handoff installs its tool allowlist before sending and restores it on idle', async () => {
  const root = mkdtempSync(join(tmpdir(), 'handoff-host-'))
  const events: string[] = []
  let failDelivery = false
  const child = { id: 'child', session: { id: 'child', snapshotEvents: () => [], deriveMessages: () => [] }, async whenIdle() {}, ctx: { tools: { getAll() { return [{ name: 'read' }, { name: 'bash' }, { name: 'longterm_submit' }] }, restrict(filter: { allow?: string[] }) { if (filter.allow) { assert.deepEqual(filter.allow, ['read', 'longterm_submit']); events.push('restricted'); return () => { events.push('restored') } } return () => {} } } } }
  const parent = { id: 'parent', session: { id: 'parent' }, inject() {} }
  const services = { sessionController: { async create() { return { sessionId: 'parent' } } }, agents: { get(id: string) { return id === 'parent' ? parent : id === 'child' ? child : undefined } }, subagents: { async sendMessage() { events.push('sent'); if (failDelivery) throw new Error('delivery failed') }, async startActivation() { throw new Error('must not spawn') } } }
  const { store } = runtime({ dataDir: join(root, 'db.sqlite') }, services as never)
  try {
    const goal = store.createGoal({ actorId: 'user:test', title: 'fixture', goal: 'fixture', workspace: root, mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 5, concurrency: 1, modelRoute: 'fixture' } })
    const result = await new DshRoleModel().complete({ role: 'executor', prompt: 'submit', cwd: root, tools: true, modelRoute: 'fixture', goalId: goal.id, resumeSessionId: 'child', handoff: true })
    assert.equal(result.sessionId, 'child')
    assert.deepEqual(events, ['restricted', 'sent', 'restored'])
    failDelivery = true
    await assert.rejects(new DshRoleModel().complete({ role: 'executor', prompt: 'submit', cwd: root, tools: true, modelRoute: 'fixture', goalId: goal.id, resumeSessionId: 'child', handoff: true }), /delivery failed/)
    assert.deepEqual(events.slice(-3), ['restricted', 'sent', 'restored'])
    await assert.rejects(new DshRoleModel().complete({ role: 'executor', prompt: 'submit', cwd: root, tools: true, modelRoute: 'fixture', goalId: goal.id, handoff: true }), /原执行会话/)
  } finally { store.close() }
})
