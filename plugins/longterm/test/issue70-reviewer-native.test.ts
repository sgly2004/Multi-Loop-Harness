import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore } from '../src/store.ts'
import { apply, runtime } from '../src/host.ts'

test('native reviewer reads can bind submitted text or image while shell stays denied', async () => {
  const root = mkdtempSync(join(tmpdir(), 'review-native-'))
  const config = { dataDir: join(root, 'db.sqlite') }
  const listeners = new Map<string, (...args: never[]) => unknown>()
  apply({
    connection: { fetch: { register() { return () => {} } } },
    on(name: string, listener: (...args: never[]) => unknown) { listeners.set(name, listener) },
  } as never, config)
  const store = runtime(config).store
  const goal = store.createGoal({
    actorId: 'human', title: '检查', goal: '检查结果', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'fixture' },
  })
  const taskId = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: 'CSV', kind: 'execution', objective: '核对 CSV', rationale: '',
  }).taskId
  const file = join(root, 'result.csv')
  writeFileSync(file, 'value\n4\n')
  const claim = store.claimExecutor(goal.id, taskId)
  const submission = store.submit({ ...claim, taskId, body: { summary: '4', artifacts: { csv: 'result.csv' } } })
  const review = store.beginReview(taskId, submission.submissionId)
  store.rememberChat(review.attemptId, 'native-reviewer')
  const pre = listeners.get('tools/pre-execute') as unknown as (exec: unknown, next: () => Promise<{ kind: string }>) => Promise<{ kind: string }>
  const gate = async (name: string, path = file) => pre({ name, arguments: { file_path: path }, agent: { id: 'native-reviewer' } }, async () => ({ kind: 'allow' }))
  assert.equal((await gate('read')).kind, 'allow')
  assert.equal((await gate('read_image')).kind, 'allow')
  assert.equal((await gate('read', '/etc/passwd')).kind, 'deny')
  assert.equal((await gate('bash')).kind, 'deny')
  assert.equal((await gate('write')).kind, 'deny')
  assert.equal((await gate('run_code')).kind, 'deny')
  const result = listeners.get('tools/result') as unknown as (exec: unknown, result: unknown) => void
  const read = { path: file, offset: 1, lines: [{ number: 1, text: 'value' }, { number: 2, text: '4' }], totalLines: 2 }
  const exec = { name: 'read', callId: 'read-1', agent: { id: 'native-reviewer' } }
  result(exec, { isError: false, value: read, content: [{ type: 'text', text: 'replaced' }] })
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM lt_reviewer_observations').get()?.['n'], 0)
  result(exec, { isError: false, value: read, content: [{ type: 'text', text: '<content>\n1: value\n2: 4\n\n(End of file)\n</content>' }] })
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM lt_reviewer_observations').get()?.['n'], 1)
  const verdict = { taskId, submissionId: submission.submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS' as const, defects: [], evidence: ['CSV 第 2 行为 4'] }
  assert.throws(() => store.reviewDuringTurn({ ...verdict, verification: [{ criterionId: 'C1', verdict: 'satisfied', evidenceRefs: ['other'] }] }), { code: 'CAPABILITY_UNAVAILABLE' })
  assert.equal(store.reviewDuringTurn({ ...verdict, verification: [{ criterionId: 'C1', verdict: 'satisfied', evidenceRefs: ['csv'] }] }).status, 'in_review')
  store.markTurnSucceeded(review.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  store.close()
})

test('native image evidence must match exact submitted bytes and delivered attachment', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-native-image-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const goal = store.createGoal({
    actorId: 'human', title: '图', goal: '检查图像', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'fixture' },
  })
  const taskId = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: '图', kind: 'execution', objective: '检查图像', rationale: '',
    metrics: [{ text: '查看图像', requiresObservation: 'image' }],
  }).taskId
  const path = join(root, 'image.png')
  // A small 1 × 1 PNG used as the submitted file.
  writeFileSync(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'))
  const claim = store.claimExecutor(goal.id, taskId)
  const submission = store.submit({ ...claim, taskId, body: { summary: '图', artifacts: { image: 'image.png' } } })
  const review = store.beginReview(taskId, submission.submissionId)
  store.rememberChat(review.attemptId, 'image-reviewer')
  const attachmentId = `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`
  const value = { path, image: { attachmentId } }
  store.recordNativeObservation('image-reviewer', 'bad', 'read_image', value, [])
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM lt_reviewer_observations').get()?.['n'], 0)
  store.recordNativeObservation('image-reviewer', 'good', 'read_image', value, [{ type: 'image', attachment: { attachmentId } }])
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM lt_reviewer_observations').get()?.['n'], 1)
  store.reviewDuringTurn({ taskId, submissionId: submission.submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS', defects: [], evidence: ['图像可见'] })
  store.markTurnSucceeded(review.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  store.close()
})

test('explicitly empty skill lists do not block task execution', async () => {
  const { LongTermEngine } = await import('../src/engine.ts')
  const root = mkdtempSync(join(tmpdir(), 'review-empty-skills-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const engine = new LongTermEngine(store)
  const goal = store.createGoal({
    actorId: 'human', title: '检查', goal: '检查结果', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'fixture' },
  })
  const taskId = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: '任务', kind: 'execution', objective: '得到结果', rationale: '',
    executor: { skills: [] }, reviewer: { skills: [] },
  }).taskId
  engine.launch(goal.id, {
    async complete(turn) {
      if (turn.role === 'executor') {
        assert.equal(turn.submit!({ summary: '结果' }).accepted, true)
        return { text: '', sessionId: 'executor' }
      }
      return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['检查了结果'] }), sessionId: 'reviewer' }
    },
  })
  await engine.whenIdle(goal.id)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  store.close()
})
