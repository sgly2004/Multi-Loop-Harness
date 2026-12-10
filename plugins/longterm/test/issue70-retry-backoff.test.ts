import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LongTermEngine } from '../src/engine.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'scripted-1'

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read'], maxModelCalls: 40, concurrency: 2, modelRoute: route, ...extra }
}

function role(instruction: string): RoleSpec {
  return {
    role: '执行者', instruction, skills: ['investigate'], inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'] }, modelRoute: route,
  }
}

function open(): { store: LongTermStore, root: string } {
  const root = mkdtempSync(join(tmpdir(), 'lt70-backoff-'))
  return { store: new LongTermStore(join(root, 'db.sqlite')), root }
}

function setup(store: LongTermStore, root: string, title: string): { goalId: string, taskId: string } {
  const created = store.createGoal({
    actorId: 'human', title, goal: '验证退避', workspace: join(root, 'ws'), mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: 'work', kind: 'execution', objective: 'work', rationale: 'work',
    executor: role('执行'), reviewer: { ...role('验收'), skills: ['independent-review'] },
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  return { goalId: created.id, taskId: task.taskId }
}

test('首个基础设施重试立即恢复，重复故障才等待退避', () => {
  const { store, root } = open()
  const { goalId, taskId } = setup(store, root, '退避')
  const claimed = store.claimExecutor(goalId, taskId)

  // The first fault retries the same role at once: the turn was interrupted by
  // the provider, not by the work itself.
  store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败', 'api_error')
  const first = store.db.prepare('SELECT status, retry_at, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string, retry_at: number, infra_retry_count: number }
  assert.equal(first.status, 'needs_recovery')
  assert.equal(first.retry_at, 0, '首个重试不等待')
  assert.equal(store.needsRecovery(taskId), true)

  // A repeated fault waits, so a provider that stays down cannot spin the loop.
  store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败', 'api_error')
  const second = store.db.prepare('SELECT status, retry_at, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string, retry_at: number, infra_retry_count: number }
  assert.equal(second.status, 'needs_recovery')
  assert.equal(second.infra_retry_count, 2)
  assert.ok(second.retry_at > Date.now(), '重复故障必须等过退避期限')
  assert.equal(store.needsRecovery(taskId), false, '退避期内不得重试')
  assert.ok(store.recoveryRetryAt(taskId) > 0)
  store.close()
})

test('退避结束后引擎自己把任务叫醒，且不消耗有效工作预算', async () => {
  const { store, root } = open()
  const engine = new LongTermEngine(store)
  const { goalId, taskId } = setup(store, root, '唤醒')
  let calls = 0
  engine.launch(goalId, {
    async complete() {
      calls += 1
      throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error' })
    },
  })
  await engine.whenIdle(goalId)
  assert.equal(calls, 2, '首个重试立即发生')
  // The second fault waits out its backoff; the engine brings the task back.
  await new Promise(resolve => setTimeout(resolve, 2600))
  assert.ok(calls >= 3, '退避结束后任务应被引擎叫醒')
  const goal = store.goal(goalId)
  // The first turn failed in the provider and delivered nothing, so it gives
  // the effective work budget back. The two recoveries that followed are
  // runtime, so they must not have eaten it either.
  assert.equal(Number(goal['work_calls']), 0, '基础设施恢复不消耗有效工作预算')
  assert.ok(Number(goal['model_calls']) >= 3, '实际调用数照实记录')
  assert.equal(store.db.prepare('SELECT status FROM lt_attempts WHERE task_id = ?').get(taskId) !== undefined, true)
  store.close()
})
