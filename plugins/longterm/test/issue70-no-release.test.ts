import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime } from '../src/host.ts'
import type { RoleSpec } from '../src/store.ts'

const root = mkdtempSync(join(tmpdir(), 'lt70-no-release-'))
const dataDir = join(root, 'db.sqlite')
const cancels: { kind: string, reason?: string }[] = []
const agents = new Map<string, unknown>([
  ['child-1', { id: 'child-1', cancel(reason: { kind: string, reason?: string }) { cancels.push(reason) } }],
])
apply({
  connection: { fetch: { register() { return () => {} } } },
  agents: { get(id: string) { return agents.get(id) } },
} as never, { dataDir })
const store = runtime({ dataDir }).store

const role: RoleSpec = {
  role: 'role', instruction: 'test', skills: ['investigate'], inputRefs: [],
  outputContract: { requiredFields: ['result'] }, modelRoute: 'scripted-1',
}

function setup(): { goalId: string, taskId: string } {
  const created = store.createGoal({
    actorId: 'human', title: '正常路径', goal: '验证角色正常结束', workspace: join(root, 'ws'),
    mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'scripted-1' },
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: 'work', kind: 'execution', objective: 'work', rationale: 'work',
    executor: role, reviewer: { ...role, skills: ['independent-review'] },
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  const claimed = store.claimExecutor(created.id, task.taskId)
  store.submitDuringTurn({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: 'done', fields: { result: 'ok' } },
  })
  return { goalId: created.id, taskId: task.taskId }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('正式提交后宿主不再主动取消角色', async () => {
  cancels.length = 0
  setup()
  await wait(800)
  assert.equal(cancels.length, 0, '正常路径上不应出现任何 hook 取消，角色自己结束回合')
})

test('用户暂停仍然由用户控制取消', async () => {
  cancels.length = 0
  const { goalId, taskId } = setup()
  store.pauseTask(goalId, taskId, store.owner(goalId).sessionId)
  await wait(400)
  store.resumeTask(goalId, taskId, store.owner(goalId).sessionId)
  assert.equal(cancels.filter(item => item.kind === 'hook').length, 0)
})