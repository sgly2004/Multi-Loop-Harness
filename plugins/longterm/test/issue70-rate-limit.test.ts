import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LongTermEngine, rateLimitSignal } from '../src/engine.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'provider-a/model-x'
const body = { summary: 'done', fields: { result: 'ok' } }

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 4, concurrency: 1, modelRoute: route, ...extra }
}

function role(name: string, skill: string, instruction: string): RoleSpec {
  return {
    role: name,
    instruction,
    skills: [skill],
    inputRefs: ['workspace'],
    outputContract: { requiredArtifacts: ['submission.json'], requiredFields: ['result'] },
    modelRoute: route,
  }
}

function open(): { store: LongTermStore, root: string } {
  const root = mkdtempSync(join(tmpdir(), 'lt70-limit-'))
  return { store: new LongTermStore(join(root, 'lt.sqlite'), () => 1_700_000_000_000), root }
}

function setup(store: LongTermStore, root: string, title: string): { goalId: string, taskId: string } {
  const created = store.createGoal({
    actorId: 'user:ada', title, goal: '验证限流与恢复',
    workspace: join(root, 'ws'), mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: 'work', kind: 'execution', objective: '写出 result', rationale: '验证',
    executor: role('执行', 'investigate', '执行'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  return { goalId: created.id, taskId: task.taskId }
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return predicate()
}

test('限流信号识别：429 与 Retry-After 都会被读出来', () => {
  assert.deepEqual(rateLimitSignal({ status: 429 }), { retryAfterMs: 0, rateLimited: true })
  assert.deepEqual(rateLimitSignal({ retryAfterMs: 1500 }), { retryAfterMs: 1500, rateLimited: true })
  assert.deepEqual(rateLimitSignal({ headers: { 'retry-after': '2' } }), { retryAfterMs: 2000, rateLimited: true })
  assert.deepEqual(rateLimitSignal({ failureKind: 'api_error' }), { retryAfterMs: 0, rateLimited: false })
})

test('提供方要求的等待被遵守，并且记在提供方而不是单个任务上', () => {
  const { store, root } = open()
  const { goalId, taskId } = setup(store, root, 'Retry-After')
  const claimed = store.claimExecutor(goalId, taskId)
  const before = Date.now()
  store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败：429', 'api_error', { retryAfterMs: 60_000, rateLimited: true })
  const attempt = store.db.prepare('SELECT status, retry_at, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string, retry_at: number, infra_retry_count: number }
  assert.equal(attempt.status, 'needs_recovery')
  assert.ok(attempt.retry_at >= before + 60_000, '必须等满提供方要求的等待时间')
  const scope = store.limitScope(route)
  assert.equal(scope, 'provider-a')
  assert.ok(store.rateLimitUntil(scope) >= attempt.retry_at, '窗口记在提供方上')
  assert.equal(store.needsRecovery(taskId), false, '窗口内不得重试')
  assert.ok(store.recoveryRetryAt(taskId) >= attempt.retry_at)
  store.close()
})

test('共享限流：同一提供方上的另一个任务也必须等窗口结束', () => {
  const { store, root } = open()
  const { goalId, taskId } = setup(store, root, '共享限流')
  const second = store.createTask(goalId, store.owner(goalId).sessionId, {
    title: 'work2', kind: 'execution', objective: '写出 result', rationale: '同一个提供方',
    executor: role('执行', 'investigate', '执行'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  store.provider.approve(second.taskId, store.provider.getTask(second.taskId).version, store.owner(goalId))
  const first = store.claimExecutor(goalId, taskId)
  const other = store.claimExecutor(goalId, second.taskId)
  const before = Date.now()
  store.markExitWithoutSubmission(taskId, first.attemptId, first.sessionId, '模型请求失败：429', 'api_error', { retryAfterMs: 60_000, rateLimited: true })
  // The second task has no limit of its own, but it runs on the same provider.
  store.markExitWithoutSubmission(second.taskId, other.attemptId, other.sessionId, '模型请求失败：429', 'api_error', { rateLimited: true })
  const otherAttempt = store.db.prepare('SELECT retry_at FROM lt_attempts WHERE id = ?').get(other.attemptId) as { retry_at: number }
  assert.ok(otherAttempt.retry_at >= before + 60_000, '同一提供方的任务共享同一个窗口')
  assert.equal(store.needsRecovery(second.taskId), false)
  assert.ok(store.recoveryRetryAt(second.taskId) >= before + 60_000)
  store.close()
})

test('验收侧的限流同样共享给整条路由', () => {
  const { store, root } = open()
  const { goalId, taskId } = setup(store, root, '验收限流')
  const claimed = store.claimExecutor(goalId, taskId)
  const submitted = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const bound = store.beginReview(taskId, submitted.submissionId)
  const before = Date.now()
  store.markReviewerInfrastructureFailure(taskId, bound.attemptId, bound.sessionId, '模型请求失败：429', 'api_error', { retryAfterMs: 30_000, rateLimited: true })
  assert.equal(store.canRetryReview(taskId), false, '窗口内不得重新验收')
  assert.ok(store.recoveryRetryAt(taskId) >= before + 30_000)
  assert.ok(store.rateLimitUntil(store.limitScope(route)) >= before + 30_000)
  store.close()
})

test('持续故障会停在这个任务上，不烧掉有效工作预算', () => {
  const { store, root } = open()
  const { goalId, taskId } = setup(store, root, '持续故障')
  const claimed = store.claimExecutor(goalId, taskId)
  for (let round = 0; round < 4; round += 1) {
    store.markExitWithoutSubmission(taskId, claimed.attemptId, claimed.sessionId, '模型请求失败：429', 'api_error', { rateLimited: true })
  }
  const attempt = store.db.prepare('SELECT status, failure_kind, infra_retry_count FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string, failure_kind: string, infra_retry_count: number }
  assert.equal(attempt.infra_retry_count, 3, '基础设施重试有上限，不会一直转')
  assert.equal(attempt.status, 'api_error')
  assert.equal(store.provider.getTask(taskId).status, 'blocked', '任务被明确挡住，而不是假装在跑')
  const goal = store.goal(goalId)
  assert.equal(Number(goal['work_calls']), 0, '没有有效工作就不该消耗有效工作预算')
  store.close()
})

test('提供方恢复之后任务自己走完，限流等待不计有效工作预算', async () => {
  const { store, root } = open()
  const engine = new LongTermEngine(store, join(root, 'loop.jsonl'))
  const { goalId, taskId } = setup(store, root, '资源恢复')
  let executorCalls = 0
  const model = {
    async complete(turn: { role: string, attemptId?: string }) {
      if (turn.role === 'executor') {
        executorCalls += 1
        if (executorCalls === 1) {
          throw Object.assign(new Error('模型请求失败：429'), { failureKind: 'api_error', status: 429, retryAfterMs: 40 })
        }
        const row = store.db.prepare('SELECT session_id FROM lt_attempts WHERE id = ?').get(turn.attemptId as string) as { session_id: string }
        store.submitDuringTurn({ taskId, attemptId: turn.attemptId as string, sessionId: row.session_id, body })
        return { text: 'done', sessionId: 'exec-1' }
      }
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'rev-1' }
      return { text: JSON.stringify({ actions: [] }), sessionId: 'owner' }
    },
  }
  engine.launch(goalId, model)
  const done = await waitFor(() => store.provider.getTask(taskId).status === 'done')
  assert.equal(done, true, '提供方恢复后任务必须自己走完')
  assert.ok(executorCalls >= 2)
  const goal = store.goal(goalId)
  assert.equal(Number(goal['work_calls']), 1, '只有验收消耗有效工作预算')
  store.close()
})
