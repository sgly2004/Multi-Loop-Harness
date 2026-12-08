import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore } from '../src/store.ts'

test('执行时需求版本绑定提交，验收前或验收结束前修改均不能静默通过', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt70-req-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const goal = store.createGoal({
    actorId: 'human', title: '测试', goal: '交付', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 12, concurrency: 1, modelRoute: 'test' },
    requirement: { text: '必须满足 X 和 B', source: { kind: 'user', messageId: 'first' } },
  })
  const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: '交付', kind: 'execution', objective: '按需求完成', rationale: '' })
  const claim1 = store.claimExecutor(goal.id, task.taskId)
  store.reviseRequirement(goal.id, 'human', null, 1, { text: '必须满足 Y 和 B', source: { kind: 'user', messageId: 'amend-1' }, effect: 'replace' })
  const submit1 = store.submit({ ...claim1, taskId: task.taskId, body: { summary: '完成 X 和 B' } })
  assert.equal(store.submission(submit1.submissionId)['requirement_versions'], '[[null,1]]')
  const review1 = store.beginReview(task.taskId, submit1.submissionId)
  const outcome1 = store.review({ taskId: task.taskId, submissionId: submit1.submissionId, reviewerSessionId: review1.sessionId, verdict: 'PASS', defects: [], evidence: ['结果'] })
  assert.equal(outcome1.status, 'todo')
  assert.match(String(store.db.prepare('SELECT defects_json FROM lt_reviews WHERE submission_id = ?').get(submit1.submissionId)?.['defects_json']), /需求版本已失效/)
  const claim2 = store.claimExecutor(goal.id, task.taskId)
  const submit2 = store.submit({ ...claim2, taskId: task.taskId, body: { summary: '完成 Y 和 B' } })
  const review2 = store.beginReview(task.taskId, submit2.submissionId)
  store.reviewDuringTurn({ taskId: task.taskId, submissionId: submit2.submissionId, reviewerSessionId: review2.sessionId, verdict: 'PASS', defects: [], evidence: ['结果'] })
  store.reviseRequirement(goal.id, 'human', null, 2, { text: '必须满足 Z 和 B', source: { kind: 'user', messageId: 'amend-2' }, effect: 'replace' })
  store.markTurnSucceeded(review2.attemptId)
  assert.equal(store.provider.getTask(task.taskId).status, 'todo')
  const claim3 = store.claimExecutor(goal.id, task.taskId)
  const submit3 = store.submit({ ...claim3, taskId: task.taskId, body: { summary: '完成 Z 和 B' } })
  const review3 = store.beginReview(task.taskId, submit3.submissionId)
  store.review({ taskId: task.taskId, submissionId: submit3.submissionId, reviewerSessionId: review3.sessionId, verdict: 'PASS', defects: [], evidence: ['结果'] })
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal(store.basisStale(task.taskId), false)
  store.close()
})
