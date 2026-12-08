import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermEngine } from '../src/engine.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'scripted-1'

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 40, concurrency: 4, modelRoute: route, ...extra }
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

function setup(reviewerSkill: string): { store: LongTermStore, engine: LongTermEngine, goalId: string, taskId: string } {
  const path = join(mkdtempSync(join(tmpdir(), 'lt60-')), 'lt.sqlite')
  const store = new LongTermStore(path, () => 1_700_000_000_000)
  const engine = new LongTermEngine(store, join(path, '..', 'loop.jsonl'))
  const created = store.createGoal({
    actorId: 'user:ada', title: '正常路径', goal: '验证验收准备失败的归因。',
    workspace: join(path, '..', 'ws'), mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证验收准备',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', reviewerSkill, '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  return { store, engine, goalId: created.id, taskId: task.taskId }
}

function events(store: LongTermStore, goalId: string): string[] {
  return (store.db.prepare('SELECT type FROM lt_events WHERE long_term_id = ? ORDER BY rowid').all(goalId) as { type: string }[]).map(row => row.type)
}

const body = { summary: 'done', fields: { result: 'ok' } }

test('验收开始时技能已不可用，报告技能问题而不是准备故障', async () => {
  const { store, engine, goalId, taskId } = setup('independent-review')
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  // The executor's own dispatch already blocks a task whose skill is missing at
  // creation time, so the review side only sees this when the skill stops being
  // available after the executor turn ended.
  const reviewer = JSON.parse(String(store.meta(taskId)['reviewer_json'])) as RoleSpec
  store.db.prepare('UPDATE lt_task_meta SET reviewer_json = ? WHERE task_id = ?').run(JSON.stringify({ ...reviewer, skills: ['no-such-review-skill'] }), taskId)
  let reviewerCalls = 0
  const model = {
    async complete() {
      reviewerCalls += 1
      return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: [] }), sessionId: 'rev-1' }
    },
  }
  await engine.reviewSubmission(goalId, taskId, submitted.submissionId, model)
  const types = events(store, goalId)
  assert.ok(types.includes('skill.blocked'), `应报告技能问题，实际事件：${types.join(',')}`)
  assert.equal(types.includes('review.prepare_failed'), false, '技能缺失不是准备故障')
  assert.equal(reviewerCalls, 0, '准备失败时不应调用验收模型')
  assert.equal(store.provider.getTask(taskId).status, 'in_review', '没有验收结论就不能推进任务')
  store.close()
})

test('验收准备因提交体损坏而失败时报告准备故障，不要求 Owner 去修技能', async () => {
  const { store, engine, goalId, taskId } = setup('independent-review')
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  // A stored body that cannot be parsed is a preparation failure, not a missing skill.
  store.db.prepare('UPDATE lt_submissions SET body_json = ? WHERE id = ?').run('{ broken', submitted.submissionId)
  let reviewerCalls = 0
  const model = {
    async complete() {
      reviewerCalls += 1
      return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: [] }), sessionId: 'rev-1' }
    },
  }
  await engine.reviewSubmission(goalId, taskId, submitted.submissionId, model)
  const types = events(store, goalId)
  assert.ok(types.includes('review.prepare_failed'), `应报告准备故障，实际事件：${types.join(',')}`)
  assert.equal(types.includes('skill.blocked'), false, '技能完好时不能要求 Owner 修技能')
  assert.equal(reviewerCalls, 0, '准备失败时不应调用验收模型')
  assert.equal(store.provider.getTask(taskId).status, 'in_review', '没有验收结论就不能推进任务')
  store.close()
})
