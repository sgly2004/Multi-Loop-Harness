import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { checkNodeSyntax, observeTextArtifact, probeMediaArtifact } from '../src/reviewer-diagnostics.ts'
import { LongTermEngine } from '../src/engine.ts'
import { LongTermStore, type RoleSpec } from '../src/store.ts'

test('reads actual text and binds observation to its bytes without changing them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-59-'))
  const path = join(dir, 'report.md')
  writeFileSync(path, 'finding\nevidence\n')
  const before = readFileSync(path)
  const observation = observeTextArtifact(dir, 'report.md', 2, 1)
  assert.equal(observation.text, 'evidence')
  assert.match(observation.sha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(readFileSync(path), before)
  writeFileSync(path, 'changed')
  assert.notEqual(observeTextArtifact(dir, 'report.md').sha256, observation.sha256)
  assert.throws(() => observeTextArtifact(dir, '../report.md'))
  symlinkSync(path, join(dir, 'link'))
  assert.throws(() => observeTextArtifact(dir, 'link'), /symlink/)
  writeFileSync(path, Buffer.from([0xff, 0]))
  assert.throws(() => observeTextArtifact(dir, 'report.md'))
})

test('PASS requires observations from this reviewer bound to submitted bytes for every metric', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-store-59-'))
  const store = new LongTermStore(join(dir, 'db.sqlite'))
  const role: RoleSpec = { role: 'test', instruction: 'test', skills: ['investigate'], inputRefs: [], outputContract: { requiredArtifacts: ['report.md'] }, modelRoute: 'scripted-1' }
  const goal = store.createGoal({ actorId: 'human', title: 'test', goal: 'report', workspace: join(dir, 'ws'), mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'scripted-1' } })
  const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: 'report', kind: 'execution', objective: 'report', rationale: 'test', executor: role, reviewer: role, metrics: ['contains evidence'], verificationPlan: 'read report' })
  const claim = store.claimExecutor(goal.id, task.taskId)
  writeFileSync(join(claim.dir, 'report.md'), 'evidence')
  const submission = store.submit({ taskId: task.taskId, attemptId: claim.attemptId, sessionId: claim.sessionId, body: {} })
  const review = store.beginReview(task.taskId, submission.submissionId)
  store.rememberChat(review.attemptId, 'review-chat')
  const input = { taskId: task.taskId, submissionId: submission.submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS' as const, defects: [], evidence: [] }
  assert.throws(() => store.reviewDuringTurn(input), /独立观察/)
  const obs = store.observeFromCaller('review-chat', 'report.md', 'text') as { id: string }
  assert.throws(() => store.observeFromCaller('other-chat', 'report.md', 'text'), /当前会话/)
  const checked = { ...input, verification: [{ metricIndex: 0, observationIds: [obs.id], location: 'line 1: evidence' }] }
  store.reviewDuringTurn(checked)
  assert.equal(store.provider.getTask(task.taskId).status, 'in_review')
  store.markTurnSucceeded(review.attemptId)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  store.close()
})

test('resource blocked review applies only after successful turn and can resume without re-execution', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-blocked-59-'))
  const store = new LongTermStore(join(dir, 'db.sqlite'))
  const role: RoleSpec = { role: 'test', instruction: 'test', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'scripted-1' }
  const goal = store.createGoal({ actorId: 'human', title: 'test', goal: 'result', workspace: join(dir, 'ws'), mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'scripted-1' } })
  const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: 'result', kind: 'execution', objective: 'result', rationale: 'test', executor: role, reviewer: role })
  const claim = store.claimExecutor(goal.id, task.taskId)
  const submission = store.submit({ taskId: task.taskId, attemptId: claim.attemptId, sessionId: claim.sessionId, body: { fields: { result: 'ok' } } })
  const review = store.beginReview(task.taskId, submission.submissionId)
  store.reviewDuringTurn({ taskId: task.taskId, submissionId: submission.submissionId, reviewerSessionId: review.sessionId, verdict: 'BLOCKED', defects: ['visual inspection unavailable'], evidence: [] })
  assert.equal((store.taskView(store.provider.getTask(task.taskId)) as { phase: string }).phase, 'reviewing')
  store.markTurnSucceeded(review.attemptId)
  assert.equal((store.taskView(store.provider.getTask(task.taskId)) as { phase: string }).phase, 'blocked')
  assert.equal(store.canRetryReview(task.taskId), false)
  assert.equal(store.provider.getTask(task.taskId).status, 'in_review')
  assert.throws(() => store.retryBlockedReview(goal.id, task.taskId, 'intruder'))
  store.retryBlockedReview(goal.id, task.taskId, store.owner(goal.id).sessionId)
  assert.equal(store.canRetryReview(task.taskId), true)
  store.repairReviewed(task.taskId)
  assert.equal(store.canRetryReview(task.taskId), true)
  const engine = new LongTermEngine(store)
  let reviewCount = 0
  let finalStatus = ''
  engine.onTerminal = (_goalId, _taskId, status) => { finalStatus = status }
  const model = { async complete(turn: { role: string }) {
    assert.equal(turn.role, 'reviewer')
    const result = reviewCount++ === 0
      ? { verdict: 'BLOCKED', defects: ['missing visual capability'] }
      : { verdict: 'PASS', defects: [] }
    return { sessionId: 'test-review', text: JSON.stringify(result) }
  } }
  engine.launch(goal.id, model)
  await engine.whenIdle(goal.id)
  assert.equal(store.provider.getTask(task.taskId).status, 'in_review')
  assert.equal(store.reviewResourceBlocked(task.taskId), true)
  assert.equal(finalStatus, 'review_blocked')
  assert.equal(store.runningCount(goal.id), 0)
  store.retryBlockedReview(goal.id, task.taskId, store.owner(goal.id).sessionId)
  engine.launch(goal.id, model)
  await engine.whenIdle(goal.id)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal(finalStatus, 'done')
  assert.equal(reviewCount, 2)
  store.close()
})

test('media probe either returns real metadata without mutation or fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-media-59-'))
  const path = join(dir, 'test.wav')
  // A minimal PCM WAV: 8 samples, mono, 8 kHz, 8-bit.
  const wav = Buffer.alloc(52)
  wav.write('RIFF', 0); wav.writeUInt32LE(44, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34)
  wav.write('data', 36); wav.writeUInt32LE(8, 40)
  writeFileSync(path, wav)
  if (process.platform !== 'darwin' || spawnSync('/opt/homebrew/bin/ffprobe', ['-version']).status !== 0) {
    assert.throws(() => probeMediaArtifact(dir, 'test.wav'), /CAPABILITY_UNAVAILABLE/)
  } else {
    try {
      const result = probeMediaArtifact(dir, 'test.wav')
      assert.equal((result.metadata as { streams: { codec_type: string }[] }).streams[0]?.codec_type, 'audio')
    } catch (error) {
      // Nested sandboxes may be forbidden even when the executable is present.
      assert.match(String(error), /CAPABILITY_UNAVAILABLE/)
    }
    assert.deepEqual(readFileSync(path), wav)
  }
})

test('syntax check is isolated or unavailable, never runs the submitted code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-syntax-59-'))
  const path = join(dir, 'test.js')
  const source = 'throw new Error("must not execute")\n'
  writeFileSync(path, source)
  try {
    const result = checkNodeSyntax(dir, 'test.js')
    assert.equal((result.metadata as { syntaxValid: boolean }).syntaxValid, true)
  } catch (error) { assert.match(String(error), /CAPABILITY_UNAVAILABLE/) }
  assert.equal(readFileSync(path, 'utf8'), source)
})

test('a submitted field cannot satisfy a metric that requires listening to audio', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-audio-59-'))
  const store = new LongTermStore(join(dir, 'db.sqlite'))
  const role: RoleSpec = { role: 'test', instruction: 'inspect', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, modelRoute: 'scripted-1' }
  const goal = store.createGoal({
    actorId: 'human', title: 'audio', goal: 'listen to audio', workspace: dir,
    mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'scripted-1' },
  })
  const { taskId } = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: 'audio', kind: 'execution', objective: 'verify speech', rationale: 'speech must be intelligible',
    metrics: [{ text: 'Listen and check speech intelligibility', requiresObservation: 'audio' }], executor: role, reviewer: role,
  })
  const executor = store.claimExecutor(goal.id, taskId)
  const { submissionId } = store.submit({ taskId, attemptId: executor.attemptId, sessionId: executor.sessionId, body: { fields: { result: 4 } } })
  const reviewer = store.beginReview(taskId, submissionId)
  store.rememberChat(reviewer.attemptId, 'audio-check')
  const observed = store.observeFromCaller('audio-check', 'result', 'field') as { id: string }
  assert.throws(() => store.reviewFromCaller('audio-check', {
    verdict: 'PASS', defects: [], evidence: [],
    verification: [{ metricIndex: 0, observationIds: [observed.id], location: 'result is numeric' }],
  }), { code: 'CAPABILITY_UNAVAILABLE' })
  assert.equal(store.reviewResourceBlocked(taskId), false)
  store.reviewFromCaller('audio-check', { verdict: 'BLOCKED', defects: ['Audio playback unavailable'], evidence: [] })
  store.markTurnSucceeded(reviewer.attemptId)
  assert.equal(store.reviewResourceBlocked(taskId), true)
  assert.equal(store.canRetryReview(taskId), false)
  store.close()
})
