import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermEngine } from '../src/engine.ts'
import { LoopError } from '../src/errors.ts'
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

function temp(): string {
  return join(mkdtempSync(join(tmpdir(), 'lt56-')), 'lt.sqlite')
}

function setup(): { store: LongTermStore, goalId: string, taskId: string } {
  const path = temp()
  const store = new LongTermStore(path, () => 1_700_000_000_000)
  const created = store.createGoal({
    actorId: 'user:ada', title: '可靠性', goal: '验证回合终止与预算。',
    workspace: join(path, '..', 'ws'), mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证提交',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  return { store, goalId: created.id, taskId: task.taskId }
}

const body = { summary: 'done', fields: { result: 'ok' } }

test('回合内记录的提交在回合结束前不能进入验收', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submitDuringTurn({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  assert.equal(submitted.accepted, true)
  // The task has not moved to review: the turn that produced it is still running.
  assert.equal(store.provider.getTask(taskId).status, 'in_progress')
  assert.throws(() => store.beginReview(taskId, submitted.submissionId), (error: LoopError) => error.code === 'STATE')
  store.markTurnSucceeded(claimed.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  assert.ok(store.beginReview(taskId, submitted.submissionId).attemptId)
  store.close()
})

test('回合内记录的验收在回合结束前不推进任务', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  const bound = store.beginReview(taskId, submitted.submissionId)
  const verdict = store.reviewDuringTurn({
    taskId, submissionId: submitted.submissionId, reviewerSessionId: bound.sessionId,
    verdict: 'PASS', defects: [], evidence: [submitted.submissionId],
  })
  assert.equal(verdict.status, 'in_review')
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  store.markTurnSucceeded(bound.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  store.close()
})

test('验收 API 故障前已提交仍保留原提交，并在同一 Reviewer attempt/session 恢复', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const bound = store.beginReview(taskId, submitted.submissionId)
  store.rememberChat(bound.attemptId, 'review-chat')
  const original = store.db.prepare('SELECT body_json FROM lt_submissions WHERE id = ?').get(submitted.submissionId) as { body_json: string }
  assert.equal(store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, '429', 'api_error'), 'recover')
  const recovered = store.beginReview(taskId, submitted.submissionId)
  assert.deepEqual(recovered, bound)
  assert.equal(store.reviewerChatId(recovered.attemptId), 'review-chat')
  assert.equal(store.reviewerFailures(taskId, submitted.submissionId), 0)
  const row = store.db.prepare('SELECT infra_retry_count, recovery_count FROM lt_attempts WHERE id = ?').get(bound.attemptId) as { infra_retry_count: number, recovery_count: number }
  assert.deepEqual({ ...row }, { infra_retry_count: 1, recovery_count: 0 })
  assert.equal((store.db.prepare('SELECT body_json FROM lt_submissions WHERE id = ?').get(submitted.submissionId) as { body_json: string }).body_json, original.body_json)
  store.review({ taskId, submissionId: submitted.submissionId, reviewerSessionId: bound.sessionId, verdict: 'REVISE', defects: ['补充'], evidence: [submitted.submissionId] })
  assert.equal(store.provider.getTask(taskId).status, 'todo')
  store.close()
})

test('验收 verdict 遇 API 故障保持未生效，成功恢复后应用原 verdict', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const bound = store.beginReview(taskId, submitted.submissionId)
  store.reviewDuringTurn({ taskId, submissionId: submitted.submissionId, reviewerSessionId: bound.sessionId, verdict: 'PASS', defects: [], evidence: [submitted.submissionId] })
  store.rememberChat(bound.attemptId, 'review-chat')
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  assert.equal(store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, '429 after longterm_review', 'api_error'), 'recover')
  const review = store.db.prepare('SELECT verdict, applied, turn_succeeded FROM lt_reviews WHERE submission_id = ?').get(submitted.submissionId) as { verdict: string, applied: number, turn_succeeded: number }
  assert.deepEqual({ ...review }, { verdict: 'PASS', applied: 0, turn_succeeded: 0 })
  assert.deepEqual(store.beginReview(taskId, submitted.submissionId), bound)
  store.markTurnSucceeded(bound.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  const applied = store.db.prepare('SELECT verdict, applied FROM lt_reviews WHERE submission_id = ?').get(submitted.submissionId) as { verdict: string, applied: number }
  assert.deepEqual({ ...applied }, { verdict: 'PASS', applied: 1 })
  store.close()
})

test('Reviewer 基础设施重试有上限，用户暂停时不计失败或重试次数', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const bound = store.beginReview(taskId, submitted.submissionId)
  for (let retry = 0; retry < 3; retry += 1) {
    assert.equal(store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, '429', 'api_error'), 'recover')
    if (retry === 1) {
      assert.equal(store.canRetryReview(taskId), false, '重复故障必须服从 infra backoff')
      assert.ok(store.recoveryRetryAt(taskId) > Date.now())
      store.db.prepare('UPDATE lt_attempts SET retry_at = 0 WHERE id = ?').run(bound.attemptId)
    }
    store.beginReview(taskId, submitted.submissionId)
  }
  assert.equal(store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, '429', 'api_error'), 'blocked')
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  assert.equal(store.reviewInfrastructureBlocked(taskId), true)
  const preserved = JSON.parse((store.db.prepare('SELECT body_json FROM lt_submissions WHERE id = ?').get(submitted.submissionId) as { body_json: string }).body_json) as { fields: { result: string } }
  assert.equal(preserved.fields.result, body.fields.result)
  assert.equal(store.reviewerFailures(taskId, submitted.submissionId), 0)
  store.retryBlockedReview(goalId, taskId, store.owner(goalId).sessionId)
  assert.equal(store.canRetryReview(taskId), true)
  assert.deepEqual(store.beginReview(taskId, submitted.submissionId), bound)
  store.close()

  const paused = setup()
  const executor = paused.store.claimExecutor(paused.goalId, paused.taskId)
  const submission = paused.store.submit({ taskId: paused.taskId, attemptId: executor.attemptId, sessionId: executor.sessionId, body })
  const reviewer = paused.store.beginReview(paused.taskId, submission.submissionId)
  paused.store.pauseGoal(paused.goalId, 'user:ada')
  assert.equal(paused.store.markReviewerInfrastructureFailure(paused.taskId, reviewer.attemptId, reviewer.sessionId, 'late 429', 'api_error'), 'recover')
  const pausedAttempt = paused.store.db.prepare('SELECT status, infra_retry_count FROM lt_attempts WHERE id = ?').get(reviewer.attemptId) as { status: string, infra_retry_count: number }
  assert.deepEqual({ ...pausedAttempt }, { status: 'paused', infra_retry_count: 0 })
  assert.equal(paused.store.reviewerFailures(paused.taskId, submission.submissionId), 0)
  paused.store.resumeGoal(paused.goalId, 'user:ada')
  assert.deepEqual(paused.store.beginReview(paused.taskId, submission.submissionId), reviewer)
  paused.store.close()
})

test('引擎恢复 Reviewer API 故障时沿用同一 DSH 会话且不重跑 Executor', async () => {
  const path = temp()
  const store = new LongTermStore(path, () => 1_700_000_000_000)
  const engine = new LongTermEngine(store, join(path, '..', 'loop.jsonl'))
  const created = store.createGoal({ actorId: 'user:ada', title: 'Reviewer 恢复', goal: '验收恢复', workspace: join(path, '..', 'ws'), mandate: mandate({ maxModelCalls: 2 }) })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证提交',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  let executorCalls = 0
  let reviewerCalls = 0
  let reviewerAttemptId = ''
  const model = {
    async complete(turn: { role: string, attemptId?: string, resumeSessionId?: string, submit?: (body: unknown) => unknown }) {
      if (turn.role === 'executor') {
        executorCalls += 1
        turn.submit?.(body)
        return { text: JSON.stringify(body), sessionId: 'exec-session' }
      }
      if (turn.role === 'reviewer') {
        reviewerCalls += 1
        reviewerAttemptId = turn.attemptId ?? ''
        if (reviewerCalls === 1) {
          const bound = store.db.prepare('SELECT session_id FROM lt_attempts WHERE id = ?').get(reviewerAttemptId) as { session_id: string }
          const submission = store.db.prepare('SELECT id FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { id: string }
          store.reviewDuringTurn({ taskId: task.taskId, submissionId: submission.id, reviewerSessionId: bound.session_id, verdict: 'PASS', defects: [], evidence: [submission.id] })
          store.rememberChat(reviewerAttemptId, 'review-chat')
          throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error' })
        }
        assert.equal(turn.resumeSessionId, 'review-chat')
        return { text: '', sessionId: 'review-chat', source: 'tool' as const }
      }
      return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' }
    },
  }
  await engine.dispatch(created.id, model)
  await engine.whenIdle(created.id)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal(executorCalls, 1)
  assert.equal(reviewerCalls, 2)
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'reviewer'").get(task.taskId)?.['n'], 1)
  const attempt = store.db.prepare('SELECT infra_retry_count, recovery_count FROM lt_attempts WHERE id = ?').get(reviewerAttemptId) as { infra_retry_count: number, recovery_count: number }
  assert.deepEqual({ ...attempt }, { infra_retry_count: 1, recovery_count: 0 })
  const review = store.db.prepare('SELECT verdict, applied FROM lt_reviews WHERE task_id = ?').get(task.taskId) as { verdict: string, applied: number }
  assert.deepEqual({ ...review }, { verdict: 'PASS', applied: 1 })
  assert.equal(Number(store.goal(created.id)['model_calls']), 3, '两次执行调用和一次验收恢复均计入实际调用')
  assert.equal(Number(store.goal(created.id)['work_calls']), 2, 'Reviewer infra recovery 不计为有效工作')
  store.close()
})

test('原 Reviewer 会话消失时保留验收中任务和提交，只有 Owner 授权后才开新 Reviewer session', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const reviewer = store.beginReview(taskId, submitted.submissionId)
  store.rememberChat(reviewer.attemptId, 'gone-chat')
  store.reviewDuringTurn({ taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'REVISE', defects: ['补充'], evidence: [submitted.submissionId] })
  store.blockReviewerSessionLost(taskId, reviewer.attemptId, reviewer.sessionId, 'continuation unavailable')
  assert.equal(store.provider.getTask(taskId).status, 'in_review')
  assert.equal(store.canRetryReview(taskId), false)
  assert.equal(store.reviewInfrastructureBlocked(taskId), true)
  assert.ok(store.db.prepare('SELECT id FROM lt_submissions WHERE id = ?').get(submitted.submissionId))
  store.retryBlockedReview(goalId, taskId, store.owner(goalId).sessionId)
  assert.equal(store.canRetryReview(taskId), true)
  const retry = store.beginReview(taskId, submitted.submissionId)
  assert.notEqual(retry.attemptId, reviewer.attemptId, 'session-lost recovery requires an explicit new reviewer attempt')
  assert.notEqual(retry.sessionId, reviewer.sessionId)
  store.close()
})

test('提交已记录但回合失败时恢复原角色，基础设施故障不消耗语义预算', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  store.submitDuringTurn({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const outcome = store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败：429', 'api_error')
  assert.equal(outcome, 'recover')
  const row = store.db.prepare('SELECT status, recovery_count, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string, recovery_count: number, infra_retry_count: number }
  assert.equal(row.status, 'needs_recovery')
  assert.equal(row.recovery_count, 0)
  assert.equal(row.infra_retry_count, 1)
  // The task still waits for a turn that really ends; the commit on record is
  // not enough to move it.
  assert.equal(store.provider.getTask(taskId).status, 'in_progress')
  assert.throws(() => store.beginReview(taskId, String((store.db.prepare('SELECT id FROM lt_submissions WHERE attempt_id = ?').get(claimed.attemptId) as { id: string }).id)), (error: LoopError) => error.code === 'STATE')
  store.close()
})

test('基础设施连续失败用尽后阻塞，且不计成语义返工', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal(store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败：429', 'api_error'), 'recover')
  }
  assert.equal(store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败：429', 'api_error'), 'blocked')
  assert.equal(store.provider.getTask(taskId).status, 'blocked')
  const row = store.db.prepare('SELECT recovery_count, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { recovery_count: number, infra_retry_count: number }
  assert.equal(row.recovery_count, 0)
  assert.equal(row.infra_retry_count, 3)
  assert.ok(store.trace.some(item => item.type === 'task.infra_blocked'))
  store.close()
})

test('重复提交是幂等的，不会产生第二条记录，也不会换掉已冻结的交付', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const first = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const second = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  assert.equal(second.submissionId, first.submissionId)
  assert.equal(second.recovered, true)
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE attempt_id = ?').get(claimed.attemptId) as { n: number }
  assert.equal(Number(count.n), 1)
  assert.throws(() => store.submit({
    taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '换一份', fields: { result: 'other' } },
  }), (error: LoopError) => error.code === 'STATE')
  store.close()
})

test('引擎路径：提交已记录但回合失败时恢复原角色，幂等重交后才进入验收', async () => {
  const path = temp()
  const store = new LongTermStore(path, () => 1_700_000_000_000)
  const engine = new LongTermEngine(store, join(path, '..', 'loop.jsonl'))
  const created = store.createGoal({
    actorId: 'user:ada', title: '可靠性', goal: '验证回合终止与预算。',
    workspace: join(path, '..', 'ws'), mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证提交',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  let executorCalls = 0
  const model = {
    async complete(turn: { role: string, attemptId?: string, resumeSessionId?: string }) {
      if (turn.role === 'executor') {
        executorCalls += 1
        if (executorCalls === 1) {
          // The native tool path: the commit is recorded inside the turn, and
          // the turn then fails on the next model request.
          const row = store.db.prepare('SELECT session_id FROM lt_attempts WHERE id = ?').get(turn.attemptId as string) as { session_id: string }
          store.submitDuringTurn({ taskId: task.taskId, attemptId: turn.attemptId as string, sessionId: row.session_id, body })
          throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error' })
        }
        // The recovered turn produces the same commit; it must stay idempotent.
        return { text: JSON.stringify(body), sessionId: 'exec-1' }
      }
      if (turn.role === 'reviewer') {
        return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'rev-1' }
      }
      return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' }
    },
  }
  await engine.dispatch(created.id, model)
  await engine.whenIdle(created.id)
  assert.equal(executorCalls >= 2, true, '失败后应该恢复原角色再执行一次')
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  const submissions = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }
  assert.equal(Number(submissions.n), 1, '只应有一条正式提交')
  const reviews = store.db.prepare('SELECT COUNT(*) AS n FROM lt_reviews WHERE task_id = ?').get(task.taskId) as { n: number }
  assert.equal(Number(reviews.n), 1, '只应有一条验收记录')
  const attempt = store.db.prepare('SELECT infra_retry_count, recovery_count FROM lt_attempts WHERE task_id = ? AND role = ?').get(task.taskId, 'executor') as { infra_retry_count: number, recovery_count: number }
  assert.equal(attempt.infra_retry_count, 1)
  assert.equal(attempt.recovery_count, 0)
  store.close()
})

test('用户暂停或停止完毕后，迟到的回合退出不会记为执行失败', async () => {
  for (const action of ['pause', 'stop'] as const) {
    const { store, goalId, taskId } = setup()
    const engine = new LongTermEngine(store)
    engine.launch(goalId, {
      async complete() {
        if (action === 'pause') store.pauseGoal(goalId, 'user:ada')
        else store.stop(goalId, 'user:ada')
        throw new Error('aborted after a user action')
      },
    })
    await engine.whenIdle(goalId)
    const attempt = store.db.prepare('SELECT status, failure_kind, infra_retry_count, recovery_count FROM lt_attempts WHERE task_id = ?').get(taskId)
    const run = store.db.prepare('SELECT state FROM lt_runs WHERE task_id = ?').get(taskId)
    const expected = action === 'pause' ? 'paused' : 'interrupted'
    assert.deepEqual({ ...attempt }, { status: expected, failure_kind: null, infra_retry_count: 0, recovery_count: 0 })
    assert.equal(run?.['state'], expected)
    assert.equal(store.pendingEvents(goalId).some(event => event['type'] === 'task.failed'), false)
    store.close()
  }
})
