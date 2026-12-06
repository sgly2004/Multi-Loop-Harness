import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore, type RoleSpec } from '../src/store.ts'
import { LongTermEngine } from '../src/engine.ts'

const mandate = { scope: 'local', allowedTools: ['read'], maxModelCalls: 1, concurrency: 1, modelRoute: 'scripted-1' }
const contract = { version: 1, destination: '结果', background: '', constraints: '', deliverables: '报告', allowedConclusions: '', criteria: [{ id: 'C1', text: '有结果' }] }
const role = (name: string): RoleSpec => ({ role: name, instruction: name, skills: [name === 'reviewer' ? 'independent-review' : 'investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'scripted-1' })
function setup(maxModelCalls = 1) {
  const root = mkdtempSync(join(tmpdir(), 'lt-finish-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const goal = store.createGoal({ actorId: 'human', title: 'test', goal: '结果', workspace: join(root, 'ws'), mandate: { ...mandate, maxModelCalls }, contract })
  return { store, id: goal.id, owner: store.owner(goal.id).sessionId }
}

test('耗尽预算时结束活动尝试和权限，保留任务与提交事实且原因不冒充结果', () => {
  const { store, id, owner } = setup()
  const task = store.createTask(id, owner, { title: '工作', kind: 'execution', objective: '工作', rationale: '工作', executor: role('executor'), reviewer: role('reviewer') })
  const attempt = store.claimExecutor(id, task.taskId)
  store.rememberChat(attempt.attemptId, 'child-session')
  const run = store.recordRun({ longTermId: id, role: 'executor', taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, modelRoute: 'scripted-1', state: 'running' })
  assert.throws(() => store.finishGoal(id, owner, 'exhausted', '', '暂时无路线'), /执行或验收中/)
  store.charge(id)
  let finished = ''
  store.onGoalFinished = (goalId, reason) => { finished = `${goalId}:${reason}` }
  store.finishGoal(id, owner, 'exhausted', '', '预算确实耗尽')
  assert.equal(store.goal(id).final_report, null)
  assert.equal(store.goal(id).finish_reason, '预算确实耗尽')
  assert.equal(store.goalOutcome(id), 'not_achieved')
  assert.match(finished, /预算确实耗尽/)
  assert.notEqual(store.provider.getTask(task.taskId).status, 'canceled')
  assert.equal(store.provider.getTaskDetail(task.taskId, { activityLimit: 0 }).activeClaim, undefined)
  assert.equal((store.db.prepare('SELECT status FROM lt_attempts WHERE id = ?').get(attempt.attemptId) as { status: string }).status, 'interrupted')
  assert.equal((store.db.prepare('SELECT state FROM lt_runs WHERE id = ?').get(run) as { state: string }).state, 'interrupted')
  assert.throws(() => store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { result: 'late' } }))
  store.close()
})

test('正常非成功收束需要报告，报告与原因分别保留', () => {
  const { store, id, owner } = setup()
  assert.equal(store.goalOutcome(id), 'not_formed')
  assert.throws(() => store.finishGoal(id, owner, 'exhausted', '', '无后继'), /需要最终结果/)
  assert.throws(() => store.finishGoal(id, owner, 'exhausted', '空口报告', '无后继'), /真实任务提交/)
  const task = store.createTask(id, owner, { title: '观察', kind: 'execution', objective: '观察', rationale: '报告依据', executor: role('executor'), reviewer: role('reviewer') })
  const attempt = store.claimExecutor(id, task.taskId)
  store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { result: '实际观察与限制' } })
  const submission = store.db.prepare('SELECT id FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { id: string }
  const reviewer = store.beginReview(task.taskId, submission.id)
  store.review({ taskId: task.taskId, submissionId: submission.id, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['实际观察'] })
  store.finishGoal(id, owner, 'exhausted', '实际调查报告及限制', '无可行后继')
  assert.equal(store.goal(id).final_report, '实际调查报告及限制')
  assert.equal(store.goal(id).finish_reason, '无可行后继')
  assert.equal(store.goalOutcome(id), 'not_achieved')
  store.close()
})

test('没有新路线不会自动结束目标', async () => {
  const { store, id } = setup(10)
  await new LongTermEngine(store).run(id, { async complete() { return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' } } })
  assert.equal(store.goal(id).status, 'active')
  store.close()
})

test('条款部分有有效评审时，收束显示部分达成；无合同历史为历史未知', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-outcome-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const goal = store.createGoal({ actorId: 'human', title: 'partial', goal: '结果', workspace: join(root, 'ws'), mandate: { ...mandate, maxModelCalls: 5 }, contract: { ...contract, criteria: [...contract.criteria, { id: 'C2', text: '另一条' }] } })
  const owner = store.owner(goal.id).sessionId
  const task = store.createTask(goal.id, owner, { title: '依据', kind: 'execution', objective: '依据', rationale: '依据', executor: role('executor'), reviewer: role('reviewer') })
  const attempt = store.claimExecutor(goal.id, task.taskId)
  const submission = store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { result: '真实提交' } })
  const reviewer = store.beginReview(task.taskId, submission.submissionId)
  store.review({ taskId: task.taskId, submissionId: submission.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['真实提交'], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: [submission.submissionId], location: '提交中的结果' }] })
  store.finishGoal(goal.id, owner, 'exhausted', '已有一条结果，另一条未达成', '未能完成')
  assert.equal(store.goalOutcome(goal.id), 'partial')
  const history = store.createGoal({ actorId: 'human', title: '历史', goal: '旧目标', workspace: root, mandate })
  store.stop(history.id, 'human')
  assert.equal(store.goalOutcome(history.id), 'historical_unknown')
  store.close()
})

test('预算耗尽停止验收时保留未验收提交且阻止迟到的 PASS', () => {
  const { store, id, owner } = setup()
  const task = store.createTask(id, owner, { title: '提交', kind: 'execution', objective: '提交', rationale: '结果', executor: role('executor'), reviewer: role('reviewer') })
  const attempt = store.claimExecutor(id, task.taskId)
  const submission = store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { result: '实际结果' } })
  const reviewer = store.beginReview(task.taskId, submission.submissionId)
  store.charge(id)
  store.finishGoal(id, owner, 'exhausted', '', '预算在验收前耗尽')
  assert.equal(store.submission(submission.submissionId).id, submission.submissionId)
  assert.notEqual(store.provider.getTask(task.taskId).status, 'canceled')
  assert.throws(() => store.review({ taskId: task.taskId, submissionId: submission.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: [] }), /不能再验收/)
  assert.equal((store.db.prepare('SELECT count(*) AS n FROM lt_reviews WHERE submission_id = ?').get(submission.submissionId) as { n: number }).n, 0)
  store.finishGoal(id, owner, 'exhausted', '', '重复调用')
  assert.equal(store.goal(id).finish_reason, '预算在验收前耗尽')
  store.close()
})
