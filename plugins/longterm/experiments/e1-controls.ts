/** Explicit, offline engineering pilot: reconstituted controls from E1 evidence.
 * This does not restore the original executor session or assess recovery. */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { LongTermStore, type RoleSpec } from '../src/store.ts'
import { extractAndSubmitVerified } from './extract.ts'
import { runTrial, type Clone, type FrozenState, type TrialAdapter } from './handoff.ts'

type Artifact = { path: string, historical_evidence: string, status: string, blob: string }
type Sample = { folder: string, identifier: string, attempt_id: string, executor_json: string, submission_body: string, artifacts: Artifact[], review_verdict: string }
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
function safe(root: string, path: string): string {
  const result = resolve(root, path), rel = relative(root, result)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('path escapes root')
  return result
}
function verifiedFiles(sample: Sample, source: string): { path: string, bytes: Buffer, sha256: string }[] {
  const contract = (JSON.parse(sample.executor_json) as RoleSpec).outputContract
  return (contract.requiredArtifacts ?? []).filter(name => name !== 'submission.json').map(name => {
    const matches = sample.artifacts.filter(item => item.path === name && item.status === 'EXACT_HISTORICAL_SHA256')
    if (matches.length !== 1) throw new Error(`missing unique historical bytes: ${name}`)
    const artifact = matches[0], stamp = /^file:([a-f0-9]{64}):(\d+)$/.exec(artifact.historical_evidence)
    if (!stamp) throw new Error(`invalid evidence stamp: ${name}`)
    const bytes = readFileSync(safe(source, artifact.blob))
    if (sha(bytes) !== stamp[1] || bytes.length !== Number(stamp[2])) throw new Error(`historical bytes mismatch: ${name}`)
    return { path: name, bytes, sha256: stamp[1] }
  })
}

export async function runControl(sample: Sample, source: string, outputDir: string) {
  const contract = (JSON.parse(sample.executor_json) as RoleSpec).outputContract
  if (!sample.submission_body) throw new Error('no historical submission body')
  const candidateBytes = Buffer.from(sample.submission_body, 'utf8')
  JSON.parse(candidateBytes.toString('utf8'))
  const files = verifiedFiles(sample, source)
  const state: FrozenState = {
    id: sample.identifier, source: `${sample.folder}/sample.json`, capturedAt: 'E1 database snapshot',
    contract, progress: { historicalAttemptId: sample.attempt_id, historicalVerdict: sample.review_verdict, mode: 'reconstructed submitted control, not an original pre-submission checkpoint' },
    files: files.map(({ path, bytes, sha256 }) => ({ path, sha256, size: bytes.length })), history: null, nativeSession: null, modelRoute: 'offline-no-model',
  }
  let store: LongTermStore | undefined, taskId = '', attemptId = '', sessionId = ''
  const adapter: TrialAdapter = {
    async clone(_state, dir): Promise<Clone> {
      const workspace = join(dir, 'workspace'); mkdirSync(workspace)
      for (const file of files) { const target = safe(workspace, file.path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, file.bytes) }
      writeFileSync(join(workspace, 'candidate.json'), candidateBytes)
      store = new LongTermStore(join(dir, 'trial.sqlite'))
      const goal = store.createGoal({ actorId: 'user:e1-control', title: sample.identifier, goal: 'reconstructed historical control', workspace, mandate: { scope: workspace, allowedTools: ['read'], maxModelCalls: 4, concurrency: 1, modelRoute: 'offline-no-model' } })
      const executor: RoleSpec = { role: 'historical control executor', instruction: 'offline reconstruction', skills: ['investigate'], inputRefs: [], outputContract: contract, acceptanceCriteria: [], modelRoute: 'offline-no-model' }
      const reviewer: RoleSpec = { ...executor, role: 'independent deterministic reviewer', skills: ['independent-review'], outputContract: { requiredFields: ['verdict'], requiredArtifacts: [] } }
      const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: sample.identifier, kind: 'decision', objective: 'check historical candidate', rationale: 'offline control', executor, reviewer })
      taskId = task.taskId
      const attempt = store.claimExecutor(goal.id, taskId); attemptId = attempt.attemptId; sessionId = attempt.sessionId
      return { workspace, nativeSessionRestored: false, proof: { reconstructed: true, artifactDigests: files.map(({ path, sha256 }) => ({ path, sha256 })), candidateSha256: sha(candidateBytes) } }
    },
    async execute() { throw new Error('offline F control cannot call a model') },
    async extractAndSubmit(_state, clone) { return extractAndSubmitVerified({ store: store!, taskId, attemptId, sessionId, isolatedWorkspace: clone.workspace, candidate: 'candidate.json', expectedSha256: sha(candidateBytes) }) },
    async submission() {
      const row = store!.db.prepare('SELECT id, body_json FROM lt_submissions WHERE attempt_id = ?').get(attemptId) as { id: string, body_json: string } | undefined
      return row ? { id: row.id, body: JSON.parse(row.body_json) } : null
    },
    async review(_state, clone, submission) {
      // Independently re-read the clone, not the extractor's in-memory result.
      const checks = files.map(file => {
        const bytes = readFileSync(safe(clone.workspace, file.path))
        return { op: 'historical-sha256-and-nonempty', path: file.path, ok: sha(bytes) === file.sha256 && bytes.length > 0, size: bytes.length, sha256: sha(bytes) }
      })
      const body = (submission as { body: Record<string, unknown> }).body
      const fields = body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields as Record<string, unknown> : body
      for (const name of contract.requiredFields ?? []) checks.push({ op: 'required-field', path: name, ok: fields[name] !== undefined && fields[name] !== null && fields[name] !== '', size: 0, sha256: '' })
      const id = (submission as { id: string }).id, reviewer = store!.beginReview(taskId, id)
      const pass = checks.every(check => check.ok)
      const outcome = store!.review({ taskId, submissionId: id, reviewerSessionId: reviewer.sessionId, verdict: pass ? 'PASS' : 'REJECT', defects: pass ? [] : ['Independent byte/field checks failed'], evidence: files.map(file => file.path), verification: checks })
      return { verifier: 'independent rule-based byte and required-field checks; no semantic review', verdict: pass ? 'PASS' : 'REJECT', checks, storeStatus: outcome.status }
    },
    async close() { store?.close() },
  }
  return runTrial({ state, strategy: 'F', outputDir, adapter })
}

if (import.meta.main) {
  const [source, outputDir, ...identifiers] = process.argv.slice(2)
  if (!source || !outputDir || !identifiers.length) throw new Error('usage: e1-controls.ts E1_DIR OUTPUT_DIR SAMPLE_FOLDER...')
  const samples = readFileSync(join(source, 'samples.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as Sample)
  for (const identifier of identifiers) {
    const sample = samples.find(item => item.folder === `samples/${identifier}`)
    if (!sample || !identifier.startsWith('control-')) throw new Error(`unknown control: ${identifier}`)
    const result = await runControl(sample, source, outputDir)
    console.log(JSON.stringify({ stateId: result.stateId, trialId: result.trialId, status: result.status, review: result.review, error: result.error }))
  }
}
