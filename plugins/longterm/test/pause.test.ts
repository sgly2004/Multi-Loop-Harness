import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore, normalizeMetrics, type Mandate, type RoleSpec } from '../src/store.ts'

function mandate(): Mandate {
  return { scope: 'local', allowedTools: ['read'], maxModelCalls: 8, concurrency: 1, modelRoute: 'scripted-1' }
}

function role(): RoleSpec {
  return {
    role: 'executor',
    instruction: '写结果',
    skills: ['investigate'],
    inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'] },
    acceptanceCriteria: ['结果写进合同字段'],
    modelRoute: 'scripted-1',
  }
}

test('暂停保留原尝试，恢复不重新派发已主动暂停的任务，取消后不会自己恢复', () => {
  const store = new LongTermStore(join(mkdtempSync(join(tmpdir(), 'lt-pause-')), 'lt.sqlite'), () => 1_700_000_000_000)
  const goal = store.createGoal({ actorId: 'user:local', title: '低成本暂停', goal: '只验证暂停', workspace: '/tmp', mandate: mandate() })
  const owner = store.owner(goal.id).sessionId
  const kept = store.createTask(goal.id, owner, {
    title: '先停住', kind: 'execution', objective: '保持暂停', rationale: '用户停过', metrics: ['保持'], verificationPlan: '',
    executor: role(), reviewer: { ...role(), role: 'reviewer' },
  })
  const moving = store.createTask(goal.id, owner, {
    title: '在途', kind: 'execution', objective: '继续', rationale: '这次暂停', metrics: ['继续'], verificationPlan: '',
    executor: role(), reviewer: { ...role(), role: 'reviewer' },
  })
  store.pauseTask(goal.id, kept.taskId, 'user:local')
  store.db.prepare(`INSERT INTO lt_attempts(id, task_id, n, role, session_id, skills_json, model_route, status, started_at) VALUES ('att-1', ?, 1, 'executor', 'sess-1', '[]', 'scripted-1', 'running', 1)`).run(moving.taskId)
  const paused = store.pauseGoal(goal.id, 'user:local')
  assert.deepEqual(paused.held, [kept.taskId])
  assert.deepEqual(paused.tasks, [moving.taskId])
  assert.equal(store.goal(goal.id)['status'], 'paused')
  assert.equal((store.db.prepare(`SELECT status FROM lt_attempts WHERE id = 'att-1'`).get() as { status: string }).status, 'paused')
  store.resumeGoal(goal.id, 'user:local')
  assert.equal(store.goal(goal.id)['status'], 'active')
  assert.equal((store.db.prepare(`SELECT status FROM lt_attempts WHERE task_id = ?`).get(kept.taskId) as { status: string } | undefined)?.status, undefined)
  assert.equal((store.db.prepare(`SELECT status FROM lt_attempts WHERE id = 'att-1'`).get() as { status: string }).status, 'pause_resume')
  assert.equal(store.userPaused(kept.taskId), true)
  store.pauseGoal(goal.id, 'user:local')
  assert.equal((store.db.prepare(`SELECT status FROM lt_attempts WHERE id = 'att-1'`).get() as { status: string }).status, 'paused')
  store.stop(goal.id, 'user:local')
  assert.equal(store.goal(goal.id)['status'], 'cancelled')
  assert.throws(() => store.resumeGoal(goal.id, 'user:local'))
  store.close()
})

test('置顶和归档写入目标行，不改变运行状态', () => {
  const store = new LongTermStore(join(mkdtempSync(join(tmpdir(), 'lt-pin-')), 'lt.sqlite'), () => 1_700_000_000_000)
  const goal = store.createGoal({ actorId: 'user:local', title: '组织', goal: '置顶', workspace: '/tmp', mandate: mandate() })
  const pinned = store.organize(goal.id, { pinned: true })
  assert.equal(pinned.pinnedAt, 1_700_000_000_000)
  assert.equal(store.goal(goal.id)['status'], 'active')
  const archived = store.organize(goal.id, { archived: true, pinned: false })
  assert.equal(archived.archivedAt, 1_700_000_000_000)
  assert.equal(archived.pinnedAt, null)
  assert.equal(store.goal(goal.id)['status'], 'active')
  store.close()
})

test('结构化指标按原对象保存，不再变成 [object Object]', () => {
  const stored = normalizeMetrics(['明文', { name: '覆盖', threshold: 20 }])
  assert.equal(stored[0], '明文')
  assert.deepEqual(stored[1], { name: '覆盖', threshold: 20 })
  const store = new LongTermStore(join(mkdtempSync(join(tmpdir(), 'lt-metric-')), 'lt.sqlite'), () => 1)
  const goal = store.createGoal({ actorId: 'user:local', title: '指标', goal: '结构', workspace: '/tmp', mandate: mandate() })
  const task = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: '指标', kind: 'execution', objective: '保存结构', rationale: '验收', metrics: stored, verificationPlan: '只给验收者',
    executor: role(), reviewer: { ...role(), role: 'reviewer' },
  })
  const view = store.taskView(store.provider.getTask(task.taskId))
  assert.deepEqual(view.metrics, stored)
  const prompt = store.contractView(task.taskId).metrics?.join('\n')
  assert.match(prompt ?? '', /覆盖/)
  assert.doesNotMatch(prompt ?? '', /\[object Object\]/)
  store.close()
})
