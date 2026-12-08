import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { RoleTurn } from '../src/engine.ts'
import { apply, releaseAfterCommit, releaseStillOurs, runtime } from '../src/host.ts'
import type { RoleSpec } from '../src/store.ts'

const root = mkdtempSync(join(tmpdir(), 'lt60-release-'))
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

function setup(): { goalId: string, taskId: string, turn: RoleTurn } {
  const created = store.createGoal({
    actorId: 'human', title: '释放', goal: '验证宿主释放', workspace: join(root, 'ws'),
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
  return {
    goalId: created.id, taskId: task.taskId,
    turn: { role: 'executor', attemptId: claimed.attemptId, goalId: created.id, prompt: '', cwd: '', tools: false, modelRoute: 'scripted-1' },
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('正式提交后宿主只释放一次，不再每 250ms 重复取消', async () => {
  cancels.length = 0
  const { turn } = setup()
  assert.equal(releaseStillOurs(turn), true)
  const release = releaseAfterCommit(turn, 'child-1')
  await wait(800)
  release.stop()
  assert.equal(cancels.length, 1, `只应释放一次，实际 ${cancels.length} 次`)
  assert.equal(cancels[0]?.kind, 'hook')
  assert.equal(release.released(), true)
})

test('用户暂停后宿主不再冒充自己释放了角色', async () => {
  cancels.length = 0
  const { goalId, taskId, turn } = setup()
  store.pauseTask(goalId, taskId, store.owner(goalId).sessionId)
  assert.equal(releaseStillOurs(turn), false, '暂停后的任务不能算宿主释放')
  const release = releaseAfterCommit(turn, 'child-1')
  await wait(800)
  release.stop()
  assert.equal(cancels.length, 0, '暂停已经取消了会话，宿主不能再发一次 hook 取消')
  assert.equal(release.released(), false)
  store.resumeTask(goalId, taskId, store.owner(goalId).sessionId)
})

test('目标结束后不再释放', () => {
  const { goalId, turn } = setup()
  store.finishGoal(goalId, store.owner(goalId).sessionId, 'cancelled', '', '测试结束', true)
  assert.equal(releaseStillOurs(turn), false)
})
