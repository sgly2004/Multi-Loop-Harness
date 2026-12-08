import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore, type RoleSpec } from '../src/store.ts'

const role = (name: string, skill: string): RoleSpec => ({ role: name, instruction: name, skills: [skill], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'test' })

test('用户原文、附件和增补保留来源，并使旧验收失效', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt61-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: 'test', goal: 'goal', workspace: root, mandate: { scope: 'test', allowedTools: [], maxModelCalls: 10, concurrency: 1, modelRoute: 'test' }, requirement: { text: '约束 A 和 B', source: { kind: 'message', messageId: 'm1' }, attachments: [{ path: 'spec.pdf' }] } })
  const owner = store.owner(id)
  const { taskId } = store.createTask(id, owner.sessionId, { title: 'task', kind: 'execution', objective: 'A', rationale: 'test', executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review') })
  store.provider.approve(taskId, store.provider.getTask(taskId).version, owner)
  const executor = store.claimExecutor(id, taskId)
  const submitted = store.submit({ taskId, attemptId: executor.attemptId, sessionId: executor.sessionId, body: { summary: 'done', fields: { result: 'A' }, artifacts: {} } })
  assert.ok(submitted.submissionId)
  const reviewer = store.beginReview(taskId, submitted.submissionId)
  store.review({ taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: [] })
  assert.equal(store.basisStale(taskId), false)
  store.reviseRequirement(id, 'human', null, 1, { text: '补充约束 C', source: { kind: 'message', messageId: 'm2' } })
  const context = store.requirementContext(id, taskId)
  assert.equal(context.effective.length, 2)
  assert.match(JSON.stringify(context), /spec.pdf/)
  assert.match(JSON.stringify(context), /约束 A 和 B/)
  assert.equal(store.basisStale(taskId), true)
  assert.throws(() => store.reviseRequirement(id, owner.sessionId, null, 2, { text: 'fake', source: { kind: 'owner' } }))
  store.reviseRequirement(id, 'human', null, 2, { text: '全部替换', source: { kind: 'message', messageId: 'm3' }, effect: 'replace' })
  assert.equal(store.requirementContext(id).effective.length, 1)
  store.close()
})
