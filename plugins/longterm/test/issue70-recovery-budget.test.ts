import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LongTermEngine } from '../src/engine.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'scripted-1'
const body = { summary: 'done', fields: { result: 'ok' } }

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 2, concurrency: 2, modelRoute: route, ...extra }
}

function role(name: string, skill: string, instruction: string): RoleSpec {
  return {
    role: name,
    instruction,
    skills: [skill],
    inputRefs: ['workspace'],
    outputContract: { requiredArtifacts: ['submission.json'], requiredFields: ['result'] },
    acceptanceCriteria: ['fields.result 必须来自这次提交'],
    modelRoute: route,
  }
}

function open(maxModelCalls: number): { store: LongTermStore, path: string } {
  const path = join(mkdtempSync(join(tmpdir(), 'lt70-recovery-')), 'lt.sqlite')
  return { store: new LongTermStore(path, () => 1_700_000_000_000), path }
}

test('有效工作预算只剩一次时，执行角色的基础设施恢复不会被预算预留卡死', async () => {
  // The work budget covers the first executor turn and the review that
  // follows. The provider fault in between delivered nothing, so it must
  // neither spend the work budget nor block the recovery that follows it.
  const { store, path } = open(2)
  const engine = new LongTermEngine(store, join(path, '..', 'loop.jsonl'))
  const created = store.createGoal({
    actorId: 'user:ada', title: '预算边界', goal: '恢复不能被预算预留卡死。',
    workspace: join(path, '..', 'ws'), mandate: mandate({ maxModelCalls: 2 }),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证恢复',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  let executorCalls = 0
  const model = {
    async complete(turn: { role: string, attemptId?: string }) {
      if (turn.role === 'executor') {
        executorCalls += 1
        if (executorCalls === 1) {
          // The provider failed the turn before anything was delivered.
          throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error' })
        }
        const row = store.db.prepare('SELECT session_id FROM lt_attempts WHERE id = ?').get(turn.attemptId as string) as { session_id: string }
        store.submitDuringTurn({ taskId: task.taskId, attemptId: turn.attemptId as string, sessionId: row.session_id, body })
        return { text: 'done', sessionId: 'exec-1' }
      }
      if (turn.role === 'reviewer') {
        return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'rev-1' }
      }
      return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' }
    },
  }
  engine.launch(created.id, model)
  await engine.whenIdle(created.id)
  assert.ok(executorCalls >= 2, '基础设施恢复必须真的跑起来，不能被预算预留挡住')
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  const goal = store.goal(created.id)
  // Only the review spent the effective work budget: the failed turn gave its
  // charge back and the recovery is a runtime continuation.
  assert.equal(Number(goal['work_calls']), 1, '只有验收消耗有效工作预算')
  assert.equal(Number(goal['model_calls']), 3, '实际调用数照实记录')
  assert.equal(store.callsLeft(created.id), 1)
  store.close()
})

test('基础设施恢复不占用其他任务的有效工作预算', async () => {
  // The recovery of the first task runs on the infrastructure allowance, so
  // the second task still finds the work budget it needs.
  const { store, path } = open(4)
  const engine = new LongTermEngine(store, join(path, '..', 'loop.jsonl'))
  const created = store.createGoal({
    actorId: 'user:ada', title: '并发预算', goal: '恢复不能占用别人的工作预算。',
    workspace: join(path, '..', 'ws'), mandate: mandate({ maxModelCalls: 4, concurrency: 2 }),
  })
  const owner = store.owner(created.id)
  const first = store.createTask(created.id, owner.sessionId, {
    title: '先', kind: 'execution', objective: '写出 result', rationale: '第一个任务',
    executor: role('执行', 'investigate', '先'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  const second = store.createTask(created.id, owner.sessionId, {
    title: '后', kind: 'execution', objective: '写出 result', rationale: '第二个任务',
    executor: role('执行', 'investigate', '后'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  for (const task of [first, second]) store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  const failed = new Set<string>([first.taskId])
  const model = {
    async complete(turn: { role: string, attemptId?: string, taskId?: string }) {
      if (turn.role === 'executor') {
        const row = store.db.prepare('SELECT task_id, session_id FROM lt_attempts WHERE id = ?').get(turn.attemptId as string) as { task_id: string, session_id: string }
        const taskId = row.task_id
        if (failed.has(taskId) && !failed.has(taskId + ':done')) {
          failed.delete(taskId)
          failed.add(taskId + ':done')
          throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error' })
        }
        store.submitDuringTurn({ taskId, attemptId: turn.attemptId as string, sessionId: row.session_id, body })
        return { text: 'done', sessionId: 'exec-1' }
      }
      if (turn.role === 'reviewer') {
        return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'rev-1' }
      }
      return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' }
    },
  }
  engine.launch(created.id, model)
  await engine.whenIdle(created.id)
  assert.equal(store.provider.getTask(first.taskId).status, 'done', '恢复的任务必须走到验收')
  assert.equal(store.provider.getTask(second.taskId).status, 'done', '另一个任务不能被恢复占住预算')
  store.close()
})
