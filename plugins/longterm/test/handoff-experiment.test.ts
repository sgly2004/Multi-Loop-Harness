import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { loadFrozenState, runTrial, type FrozenState, type TrialAdapter } from '../experiments/handoff.ts'

// These are fixtures for the protocol only, not production observations.
const state: FrozenState = { id: 'fixture', source: 'test fixture', capturedAt: '2026-01-01', contract: { result: 'required' }, files: ['result.txt'], progress: 'done', history: [{ role: 'assistant', text: 'done' }], nativeSession: { id: 's' }, modelRoute: 'small' }
function harness(restored = true) {
  const calls: string[] = []
  const adapter: TrialAdapter = {
    async clone(_state, dir) { calls.push('clone'); return { workspace: dir, nativeSessionRestored: restored, proof: 'fixture' } },
    async execute(input) { calls.push(`execute:${input.strategy}:${input.resume}:${input.modelRoute}`); return { output: 'untrusted text' } },
    async submission() { calls.push('submission'); return { id: 'committed' } },
    async extractAndSubmit() { calls.push('extract'); return { submitted: true } },
    async review() { calls.push('review'); return { verdict: 'PASS' } },
    async close() { calls.push('close') },
  }
  return { adapter, calls }
}
const dir = () => mkdtempSync(join(tmpdir(), 'handoff-'))

test('each strategy routes execution, submission and independent review, with persistent index', async () => {
  const outputDir = dir()
  for (const strategy of ['A', 'B', 'C', 'D', 'E', 'F'] as const) {
    const { adapter, calls } = harness()
    const result = await runTrial({ state, strategy, outputDir, adapter, strongerModelRoute: 'strong' })
    assert.equal(result.status, 'completed')
    assert.deepEqual(calls, ['clone', strategy === 'F' ? 'extract' : `execute:${strategy}:${strategy === 'A' || strategy === 'B'}:${strategy === 'E' ? 'strong' : 'small'}`, 'submission', 'review', 'close'])
    const saved = JSON.parse(readFileSync(join(outputDir, result.trialId, 'raw.json'), 'utf8'))
    assert.deepEqual(saved, result)
    if (strategy === 'C') assert.match(result.prompt!, /assistant/)
    if (strategy === 'D') assert.match(result.prompt!, /result.txt/)
  }
  assert.equal(readFileSync(join(outputDir, 'index.jsonl'), 'utf8').trim().split('\n').length, 6)
})

test('native session or full history absence is recorded instead of replay being invented', async () => {
  const outputDir = dir()
  for (const strategy of ['A', 'B'] as const) {
    const { adapter, calls } = harness(false)
    const result = await runTrial({ state, strategy, outputDir, adapter })
    assert.equal(result.status, 'not_replayable')
    assert.deepEqual(calls, ['clone', 'close'])
  }
  const { adapter, calls } = harness()
  const result = await runTrial({ state: { ...state, history: null }, strategy: 'C', outputDir, adapter })
  assert.equal(result.status, 'not_replayable')
  assert.deepEqual(calls, ['clone', 'close'])
})

test('no committed submission never reaches review; exceptions are retained', async () => {
  const { adapter, calls } = harness()
  adapter.submission = async () => null
  const outputDir = dir()
  const result = await runTrial({ state, strategy: 'D', outputDir, adapter })
  assert.equal(result.status, 'no_submission')
  assert.ok(!calls.includes('review'))
  adapter.execute = async () => { throw new Error('model failed') }
  const failed = await runTrial({ state, strategy: 'D', outputDir, adapter })
  assert.equal(failed.status, 'failed')
  assert.match(readFileSync(join(outputDir, failed.trialId, 'raw.json'), 'utf8'), /model failed/)
})

test('frozen state hash detects alteration and E needs an explicit route', async () => {
  const outputDir = dir(), path = join(outputDir, 'state.json')
  writeFileSync(path, JSON.stringify(state))
  const hash = createHash('sha256').update(JSON.stringify(state)).digest('hex')
  assert.deepEqual(loadFrozenState(path, hash), state)
  assert.throws(() => loadFrozenState(path, '0'.repeat(64)), /摘要/)
  const result = await runTrial({ state, strategy: 'E', outputDir, adapter: harness().adapter })
  assert.equal(result.status, 'unavailable')
  assert.equal(JSON.parse(readFileSync(join(outputDir, result.trialId, 'raw.json'), 'utf8')).status, 'unavailable')
})

test('deterministic extraction checks exact bytes and uses real submission authorization and contract', async () => {
  const { LongTermStore } = await import('../src/store.ts')
  const { extractAndSubmitVerified } = await import('../experiments/extract.ts')
  const root = dir(), workspace = join(root, 'ws')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(workspace)
  const store = new LongTermStore(join(root, 'db.sqlite'))
  try {
    const goal = store.createGoal({ actorId: 'user:test', title: 'fixture', goal: 'fixture', workspace, mandate: { scope: workspace, allowedTools: ['read'], maxModelCalls: 5, concurrency: 1, modelRoute: 'fixture' } })
    const role = { role: 'fixture', instruction: 'fixture', skills: ['investigate'], inputRefs: [], outputContract: { requiredArtifacts: [], requiredFields: ['result'] }, acceptanceCriteria: [], modelRoute: 'fixture' }
    const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: 'fixture', kind: 'decision', objective: 'fixture', rationale: 'fixture', executor: role, reviewer: { ...role, skills: ['independent-review'] } })
    const attempt = store.claimExecutor(goal.id, task.taskId)
    const candidate = '{"fields":{"result":"verified fixture"}}'
    writeFileSync(join(workspace, 'candidate.json'), candidate)
    const hash = createHash('sha256').update(candidate).digest('hex')
    const input = { store, taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, isolatedWorkspace: workspace, candidate: 'candidate.json', expectedSha256: hash }
    assert.throws(() => extractAndSubmitVerified({ ...input, expectedSha256: '0'.repeat(64) }), /摘要/)
    assert.throws(() => extractAndSubmitVerified({ ...input, sessionId: 'wrong' }), /执行会话/)
    const result = extractAndSubmitVerified(input)
    assert.equal(result.accepted, true)
    assert.equal(store.provider.getTask(task.taskId).status, 'in_review')
  } finally { store.close() }
})

test('opt-in B retries once in same native session with handoff restriction and a charged call', async () => {
  const { LongTermStore } = await import('../src/store.ts')
  const { submissionRetry } = await import('../experiments/resume-handoff.ts')
  const root = dir(), store = new LongTermStore(join(root, 'db.sqlite'))
  try {
    const goal = store.createGoal({ actorId: 'user:test', title: 'fixture', goal: 'fixture', workspace: root, mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 5, concurrency: 1, modelRoute: 'fixture' } })
    const role = { role: 'fixture', instruction: 'fixture', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['result'] }, acceptanceCriteria: [], modelRoute: 'fixture' }
    const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: 'fixture', kind: 'decision', objective: 'fixture', rationale: 'fixture', executor: role, reviewer: { ...role, skills: ['independent-review'] } })
    const attempt = store.claimExecutor(goal.id, task.taskId)
    const turns: import('../src/engine.ts').RoleTurn[] = []
    const model = submissionRetry({ async complete(turn) { turns.push(turn); return { text: '', source: 'tool', sessionId: 'native-session' } } }, store, 'B')
    const turn = { role: 'executor' as const, prompt: 'work', cwd: root, tools: true, modelRoute: 'fixture', goalId: goal.id, attemptId: attempt.attemptId }
    await model.complete(turn)
    assert.equal(turns.length, 2)
    assert.equal(turns[1].resumeSessionId, 'native-session')
    assert.equal(turns[1].handoff, true)
    assert.match(turns[1].prompt, /只读取/)
    assert.equal(Number(store.goal(goal.id)['model_calls']), 1)
    await model.complete(turn)
    assert.equal(turns.length, 3)
    assert.equal(Number(store.goal(goal.id)['model_calls']), 1)
    store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { fields: { result: 'done' } } })
    const afterCommit = submissionRetry({ async complete(next) { turns.push(next); return { text: '', source: 'tool', sessionId: 'native-session' } } }, store, 'B')
    await afterCommit.complete(turn)
    assert.equal(turns.length, 4)
  } finally { store.close() }
})
