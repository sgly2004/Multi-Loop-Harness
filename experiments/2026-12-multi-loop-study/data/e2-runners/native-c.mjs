/** E2 strategy C: isolated new session with contract + files + actual full history excerpted from native session log.
 * Reuses the D plugin (submit-only). Does not restore the original native session (that is A/B). */
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const [dshRoot, manifestPath, e1Dir, outputRoot] = process.argv.slice(2)
if (!dshRoot || !manifestPath || !e1Dir || !outputRoot) throw new Error('usage: native-c.mjs DSH_ROOT REVIEWED_MANIFEST E1_DIR OUTPUT_ROOT')
if (!process.env.EXPERIMENT_LLM_API_KEY) throw new Error('EXPERIMENT_LLM_API_KEY must be provided in environment')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (manifest.strategy !== 'D' && manifest.strategy !== 'C') {
  // manifests were authored for D reconstruction; C reuses the same frozen contract/files + adds history
}
if (manifest.provenance !== 'reconstructed-submitted-control' || !manifest.reviewedContext || !manifest.contract || !Array.isArray(manifest.files) || !manifest.files.length) throw new Error('invalid reviewed control manifest')
const sha = data => createHash('sha256').update(data).digest('hex')
const within = (root, name) => { const path = resolve(root, name), rel = relative(root, path); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('unsafe artifact path'); return path }
const output = resolve(outputRoot), trialId = randomUUID(), dir = join(output, trialId), workspace = join(dir, 'workspace'), home = join(dir, 'home'), db = join(dir, 'trial.sqlite')
mkdirSync(output, { recursive: true }); mkdirSync(dir); mkdirSync(workspace); mkdirSync(home)
const raw = { trialId, strategy: 'C', provenance: manifest.provenance, source: manifest.source, status: 'failed', manifestSha256: sha(readFileSync(manifestPath)), startedAt: new Date().toISOString(), results: null, submission: null, review: null, error: null, historyMeta: null }
let harness
try {
  for (const file of manifest.files) {
    const bytes = readFileSync(file.blob)
    if (sha(bytes) !== file.sha256 || bytes.length !== file.size) throw new Error(`historical artifact mismatch: ${file.path}`)
    const target = within(workspace, file.path); mkdirSync(dirname(target), { recursive: true }); copyFileSync(file.blob, target)
  }
  // Locate history from E1 adjudicated/sample via source path samples/<folder>/sample.json
  const folder = String(manifest.source).split('/')[1]
  const samples = readFileSync(join(e1Dir, 'samples.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  // Prefer adjudicated for session_logs map
  const adj = readFileSync(join(e1Dir, 'adjudicated.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    .find(r => r.folder === `samples/${folder}`)
  if (!adj || !adj.session_logs || typeof adj.session_logs !== 'object') throw new Error('session_logs missing in adjudicated record')
  const historyEntries = []
  for (const [sessionId, rel] of Object.entries(adj.session_logs)) {
    const path = resolve(e1Dir, rel)
    const z = spawnSync('zstd', ['-qdc', path], { maxBuffer: 64 * 1024 * 1024 })
    if (z.status !== 0) throw new Error(`failed to decode history ${rel}: ${z.stderr?.toString() || z.status}`)
    const events = []
    for (const line of z.stdout.toString('utf8').split('\n')) {
      if (!line.trim()) continue
      const e = JSON.parse(line)
      const t = e.type
      if (t === 'user/message' || t === 'assistant/message' || t === 'tool/call' || t === 'tool/result' || t === 'turn/end' || t === 'request/header') {
        // Keep actual event payloads; truncate oversized tool results to preserve remainder of history.
        let data = e.data
        const s = JSON.stringify(data)
        if (s.length > 4000 && (t === 'tool/result' || t === 'assistant/message')) {
          data = { truncated: true, originalType: t, preview: s.slice(0, 1500), sha256: sha(s), bytes: s.length }
        }
        events.push({ type: t, data })
      }
    }
    historyEntries.push({ sessionId, path: rel, eventCount: events.length, events })
  }
  if (!historyEntries.length) throw new Error('no history events extracted')
  const historyJson = JSON.stringify(historyEntries)
  raw.historyMeta = { sessions: historyEntries.map(h => ({ sessionId: h.sessionId, path: h.path, eventCount: h.eventCount })), historyChars: historyJson.length, historySha256: sha(historyJson) }
  writeFileSync(join(dir, 'history.json'), historyJson + '\n')

  const plugin = resolve('$WORKSPACE/multi-loop-integration/plugins/longterm/experiments/native-d-plugin.mjs')
  const sessionId = `e2c-${randomUUID()}`
  const patch = join(dir, 'profile.patch.json')
  const provider = { displayName: 'BUPT', apiKeyEnv: 'EXPERIMENT_LLM_API_KEY', api: 'openai-completions', baseURL: 'http://127.0.0.1:18771/llm-gw/v1', reasoning: 'high', compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens', thinkingFormat: 'deepseek' }, models: [{ id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', contextWindow: 262144, maxTokens: 8192, reasoningEfforts: { high: 'high' } }] }
  writeFileSync(patch, JSON.stringify([{ insert: [{ id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { bupt: provider } } }, { id: 'e2-native-d', name: plugin, config: { dataDir: db, workspace, sessionId, title: manifest.title, objective: manifest.objective, contract: manifest.contract } }] }]))
  const { DeepSeekHarness } = await import(pathToFileURL(join(dshRoot, 'packages/sdk/client/lib/index.js')).href)
  const env = { PATH: process.env.PATH, HOME: home, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', EXPERIMENT_LLM_API_KEY: process.env.EXPERIMENT_LLM_API_KEY, NO_PROXY: '127.0.0.1,localhost' }
  harness = new DeepSeekHarness({ dshBin: join(dshRoot, 'apps/cli/lib/bin.js'), profile: 'sdk-minimal', cwd: workspace, processCwd: workspace, dshHome: home, patches: [patch], provider: 'bupt', model: 'deepseek-v4-flash', maxTokens: 8192, initializeTimeoutMs: 30000, env })
  const prompt = `你是独立交接执行者。请阅读完整历史执行记录、合同与已冻结产物，然后调用 longterm_submit；不要补造未提供的产物。没有足够证据时说明限制。\n任务：${manifest.objective}\n提交合同：${JSON.stringify(manifest.contract)}\n已冻结文件：${JSON.stringify(manifest.files.map(({path,sha256,size}) => ({path,sha256,size})))}\n已审阅进展：${manifest.reviewedContext}\n完整历史执行记录：${historyJson}`
  const result = await harness.session(sessionId).run(prompt)
  raw.results = result
  await harness.close(); harness = undefined
  const { LongTermStore } = await import(pathToFileURL('$WORKSPACE/multi-loop-integration/plugins/longterm/src/store.ts').href)
  const store = new LongTermStore(db)
  try {
    const row = store.db.prepare('SELECT id, task_id, body_json FROM lt_submissions ORDER BY rowid DESC LIMIT 1').get()
    if (!row) raw.status = 'no_submission'
    else {
      raw.submission = { id: row.id, body: JSON.parse(row.body_json) }
      const checks = manifest.files.map(file => { const bytes = readFileSync(within(workspace, file.path)); return { op: 'historical-sha256-and-nonempty', path: file.path, ok: bytes.length > 0 && sha(bytes) === file.sha256, size: bytes.length } })
      const fields = raw.submission.body.fields && typeof raw.submission.body.fields === 'object' ? raw.submission.body.fields : raw.submission.body
      for (const name of manifest.contract.requiredFields ?? []) checks.push({ op: 'required-field', path: name, ok: fields[name] !== undefined && fields[name] !== null && fields[name] !== '' })
      const reviewer = store.beginReview(row.task_id, row.id), verdict = checks.every(x => x.ok) ? 'PASS' : 'REJECT'
      const outcome = store.review({ taskId: row.task_id, submissionId: row.id, reviewerSessionId: reviewer.sessionId, verdict, defects: verdict === 'PASS' ? [] : ['required byte/field check failed'], evidence: manifest.files.map(x => x.path), verification: checks })
      raw.review = { verdict, checks, storeStatus: outcome.status, scope: 'file bytes and required-field presence only; not semantic review' }
      raw.status = 'completed'
    }
  } finally { store.close() }
} catch (error) { raw.error = error instanceof Error ? error.message : String(error) }
finally {
  if (harness) try { await harness.close() } catch (error) { raw.status = 'failed'; raw.error = `close failed: ${String(error)}` }
  raw.endedAt = new Date().toISOString()
  writeFileSync(join(dir, 'raw.json'), JSON.stringify(raw, null, 2) + '\n', { flag: 'wx' })
  appendFileSync(join(output, 'index.jsonl'), JSON.stringify({ trialId, strategy: 'C', source: manifest.source, status: raw.status, raw: `${trialId}/raw.json` }) + '\n')
}
console.log(JSON.stringify({ trialId, status: raw.status, error: raw.error, review: raw.review, historyMeta: raw.historyMeta }))
