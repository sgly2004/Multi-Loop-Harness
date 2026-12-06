import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime } from '../src/host.ts'
import type { RoleSpec } from '../src/store.ts'

test('收束调用宿主取消子会话并删除已登记调度', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-host-cleanup-'))
  const config = { dataDir: join(root, 'db.sqlite') }
  const cancelled: string[] = []
  const deleted: string[] = []
  const ctx = { connection: { fetch: { register() { return () => {} } } }, agents: { get(id: string) { return { cancel() { cancelled.push(id) } } } }, schedule: { async create() { return { id: 'timer' } }, async edit(request: { id: string }) { deleted.push(request.id) } } }
  apply(ctx as never, config)
  const store = runtime(config).store
  const goal = store.createGoal({ actorId: 'human', title: 'test', goal: 'test', workspace: join(root, 'ws'), mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 1, concurrency: 1, modelRoute: 'scripted-1' } })
  const owner = store.owner(goal.id).sessionId
  const role: RoleSpec = { role: 'role', instruction: 'test', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'scripted-1' }
  const task = store.createTask(goal.id, owner, { title: 'work', kind: 'execution', objective: 'work', rationale: 'work', executor: role, reviewer: { ...role, skills: ['independent-review'] } })
  const attempt = store.claimExecutor(goal.id, task.taskId)
  store.rememberChat(attempt.attemptId, 'actual-child')
  store.bindDsh(goal.id, { scheduleId: 'timer' })
  store.charge(goal.id)
  store.finishGoal(goal.id, owner, 'exhausted', '', '预算不足')
  await Promise.resolve()
  assert.deepEqual(cancelled, ['actual-child'])
  assert.deepEqual(deleted, ['timer'])
  assert.equal(store.goal(goal.id).dsh_schedule_id, null)
  store.close()
})
