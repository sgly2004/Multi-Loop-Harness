import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { DeepSeekHarness } from '../../dsh-rsi/deepseek-harness/packages/sdk/client/src/api.ts'
const root = import.meta.dirname
const original = resolve(root, '../../dsh-rsi')
const [mode, cell, action] = process.argv.slice(2)
if (!['A2','A3'].includes(mode) || !/^(research|coding|analysis|slides)$/.test(cell || '') || !['smoke','run'].includes(action || '')) throw Error('host-runner.mts A2|A3 CASE smoke|run')
const trial = join(root, `host-${mode}-${cell}-${action}`)
const workspace = join(trial, 'workspace')
await mkdir(trial, { recursive: true })
await cp(join(root, 'instances', cell), workspace, { recursive: true, force: false, errorOnExist: true })
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
const row = manifest.cells.find((item: any) => item.case === cell)
for (const [file, expected] of Object.entries(row.input_sha256 as Record<string, string>)) {
 const actual = createHash('sha256').update(await readFile(join(workspace, file))).digest('hex')
 if (actual !== expected) throw Error(`Input digest mismatch: ${file}`)
}
const brief = await readFile(join(workspace, 'brief.txt'), 'utf8')
await writeFile(join(trial, 'request.json'), JSON.stringify({ mode, case: cell, brief, artifact: row.artifact, workspace, smoke: action === 'smoke' }))
const patch = join(trial, 'host-patch.json')
await writeFile(patch, JSON.stringify([{ insert: [
  { id: 'session-controller', name: '@deepseek-ai/dsh-api-session-controller' },
  { id: 'e3-native-longterm-host', name: join(root, 'host-plugin.mts') },
] }]))
let credential = 'offline-smoke-not-a-key'
if (action === 'run') {
 const text = await readFile(join(original, '.dsh-home/experiment-llm.env'), 'utf8')
 credential = text.match(/^EXPERIMENT_LLM_API_KEY=(.+)$/m)?.[1].trim().replace(/^(['"])(.*)\1$/, '$2') || ''
 if (!credential) throw Error('Missing BUPT credential')
}
const dshHome = join(trial, 'home')
const harness = new DeepSeekHarness({ cwd: workspace, processCwd: join(original, 'deepseek-harness'), dshHome,
 provider: 'bupt', model: 'deepseek-v4-flash', reasoningEffort: 'high', maxTokens: 8192,
 patches: [join(root, 'bupt.yml'), patch], env: { PATH: process.env.PATH, HOME: dshHome, TZ: 'Asia/Shanghai', DSH_AGENTS_HOME: join(trial, 'agents-home'), DSH_TELEMETRY_DISABLED: '1', E3_HOST_TRIAL: trial, EXPERIMENT_LLM_API_KEY: credential }, initializeTimeoutMs: 30000 })
try {
 await harness.start()
 const boot = JSON.parse(await readFile(join(trial, 'boot.json'), 'utf8'))
 console.log(JSON.stringify(boot))
 if (!boot.ok || !Object.values(boot.available).slice(0,6).every(Boolean)) throw Error('Host services unavailable')
 if (action === 'run') {
  const deadline = Date.now() + 540_000
  let final: Record<string, unknown> = {}
  while (Date.now() < deadline) {
   const db = new DatabaseSync(join(trial, 'longterm.sqlite'), { readOnly: true })
   try {
    const goal = db.prepare('SELECT id,status,model_calls,finish_reason,final_report FROM lt_goals WHERE id = ?').get(boot.goalId) as any
    const task = boot.taskId ? db.prepare('SELECT id,status FROM tasks WHERE id = ?').get(boot.taskId) as any : undefined
    const runs = db.prepare('SELECT id,role,task_id,attempt_id,session_id,model_route,state,error,started_at,ended_at,trace_json FROM lt_runs WHERE long_term_id = ? ORDER BY rowid').all(boot.goalId)
    final = { goal, task, runs, elapsed_ms: 540_000 - Math.max(0, deadline - Date.now()) }
    if ((mode === 'A2' && task && ['done', 'blocked', 'canceled'].includes(task.status)) || ['completed','failed','exhausted','cancelled'].includes(goal?.status)) break
   } finally { db.close() }
   await new Promise(resolve => setTimeout(resolve, 2000))
  }
  final.timed_out = Date.now() >= deadline
  await writeFile(join(trial, 'result.json'), JSON.stringify(final, null, 2))
  console.log(JSON.stringify({ status: final.timed_out ? 'timeout' : 'terminal', result: join(trial, 'result.json') }))
 }

} catch (error) { console.error(String(error).replaceAll(credential, '[REDACTED]')); process.exitCode = 1 }
finally { await harness.close() }
