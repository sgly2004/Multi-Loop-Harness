/** Explicit SDK handoff for a manually reviewed, reconstructed E1 control.
 * No historical transcript, unrelated memory, shell, network or read tools are exposed. */
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const [dshRoot, manifestPath, outputRoot] = process.argv.slice(2)
if (!dshRoot || !manifestPath || !outputRoot) throw new Error('usage: native-d.mjs DSH_ROOT REVIEWED_MANIFEST OUTPUT_ROOT')
if (!process.env.EXPERIMENT_LLM_API_KEY) throw new Error('EXPERIMENT_LLM_API_KEY must be provided in environment')
if (process.env.E2_FIXTURE_BASE_URL && !/^http:\/\/127\.0\.0\.1:\d+(?:\/[^?#]*)?$/.test(process.env.E2_FIXTURE_BASE_URL)) throw new Error('fixture provider must be loopback HTTP')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (manifest.strategy !== 'D' || manifest.provenance !== 'reconstructed-submitted-control' || !manifest.reviewedContext || !manifest.contract || !Array.isArray(manifest.files) || !manifest.files.length) throw new Error('invalid reviewed control manifest')
const sha = data => createHash('sha256').update(data).digest('hex')
const within = (root, name) => { const path = resolve(root, name), rel = relative(root, path); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('unsafe artifact path'); return path }
const output = resolve(outputRoot), trialId = randomUUID(), dir = join(output, trialId), workspace = join(dir, 'workspace'), home = join(dir, 'home'), db = join(dir, 'trial.sqlite')
mkdirSync(output, { recursive: true }); mkdirSync(dir); mkdirSync(workspace); mkdirSync(home)
const raw = { trialId, strategy: 'D', provenance: manifest.provenance, source: manifest.source, status: 'failed', manifestSha256: sha(readFileSync(manifestPath)), startedAt: new Date().toISOString(), results: null, submission: null, review: null, error: null }
let harness
try {
  for (const file of manifest.files) {
    const bytes = readFileSync(file.blob)
    if (sha(bytes) !== file.sha256 || bytes.length !== file.size) throw new Error(`historical artifact mismatch: ${file.path}`)
    const target = within(workspace, file.path); mkdirSync(dirname(target), { recursive: true }); copyFileSync(file.blob, target)
  }
  if ((manifest.contract.requiredArtifacts ?? []).filter(x => x !== 'submission.json').some(name => !manifest.files.some(file => file.path === name))) throw new Error('required historical artifact bytes missing')
  const plugin = fileURLToPath(new URL('./native-d-plugin.mjs', import.meta.url))
  const sessionId = `e2-${randomUUID()}`
  const patch = join(dir, 'profile.patch.json')
  const provider = { displayName: 'BUPT', apiKeyEnv: 'EXPERIMENT_LLM_API_KEY', api: 'openai-completions', baseURL: process.env.E2_FIXTURE_BASE_URL || 'http://127.0.0.1:18771/llm-gw/v1', reasoning: 'high', compat: { supportsDeveloperRole: false, maxTokensField: 'max_tokens', thinkingFormat: 'deepseek' }, models: [{ id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', contextWindow: 262144, maxTokens: 8192, reasoningEfforts: { high: 'high' } }] }
  writeFileSync(patch, JSON.stringify([{ insert: [{ id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { bupt: provider } } }, { id: 'e2-native-d', name: plugin, config: { dataDir: db, workspace, sessionId, title: manifest.title, objective: manifest.objective, contract: manifest.contract } }] }]))
  const { DeepSeekHarness } = await import(pathToFileURL(join(dshRoot, 'packages/sdk/client/lib/index.js')).href)
  const env = { PATH: process.env.PATH, HOME: home, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', EXPERIMENT_LLM_API_KEY: process.env.EXPERIMENT_LLM_API_KEY, NO_PROXY: '127.0.0.1,localhost' }
  harness = new DeepSeekHarness({ dshBin: join(dshRoot, 'apps/cli/lib/bin.js'), profile: 'sdk-minimal', cwd: workspace, processCwd: workspace, dshHome: home, patches: [patch], provider: 'bupt', model: 'deepseek-v4-flash', maxTokens: 8192, initializeTimeoutMs: 30000, env })
  const prompt = `你是只读交接执行者。依据以下已审阅的实际证据，调用 longterm_submit；不要补造未提供的信息。没有足够证据时说明限制。\n任务：${manifest.objective}\n提交合同：${JSON.stringify(manifest.contract)}\n已冻结文件：${JSON.stringify(manifest.files.map(({path,sha256,size}) => ({path,sha256,size})))}\n已审阅的实际进展：${manifest.reviewedContext}`
  const result = await harness.session(sessionId).run(prompt)
  raw.results = result
  await harness.close(); harness = undefined
  const { LongTermStore } = await import('../src/store.ts')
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
  appendFileSync(join(output, 'index.jsonl'), JSON.stringify({ trialId, strategy: 'D', source: manifest.source, status: raw.status, raw: `${trialId}/raw.json` }) + '\n')
}
console.log(JSON.stringify({ trialId, status: raw.status, error: raw.error, review: raw.review }))
