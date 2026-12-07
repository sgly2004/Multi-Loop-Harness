import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DeepSeekHarness } from '../../dsh-rsi/deepseek-harness/packages/sdk/client/src/api.ts'

const root = import.meta.dirname
const original = resolve(root, '../../dsh-rsi')
const [action, cell] = process.argv.slice(2)
if (!['probe','run'].includes(action) || !/^[A-Za-z0-9_-]+$/.test(cell ?? '')) throw Error('native.mts [probe|run] CELL')
const trial = join(root, 'trials', cell)
const workspace = join(trial, 'workspace')
await mkdir(workspace, { recursive: true })
const dshHome = join(trial, 'home')
const sessionId = `session-${randomUUID()}`
const patches = [join(root, 'bupt.yml')]
if (cell.endsWith('-A1')) {
  const patch = join(trial, 'task-only.yml')
  const brief = JSON.parse(await readFile(join(trial, 'contract.json'), 'utf8'))
  const config = { ...brief, dataDir:join(trial,'task.sqlite'), workspace, sessionId }
  await writeFile(patch, JSON.stringify([{ insert: [{
    id:'experiment-task-only', name:pathToFileURL(join(root,'task-only.mjs')).href, config,
  }]}],null,2))
  patches.push(patch)
}

const credentials = await readFile(join(original, '.dsh-home/experiment-llm.env'), 'utf8')
const credential = credentials.match(/^EXPERIMENT_LLM_API_KEY=(.+)$/m)?.[1].trim().replace(/^(['"])(.*)\1$/, '$2')
if (!credential) throw Error('Missing BUPT route credential')
const harness = new DeepSeekHarness({
  cwd: workspace,
  processCwd: join(original, 'deepseek-harness'),
  dshHome,
  provider: 'bupt',
  model: 'deepseek-v4-flash',
  reasoningEffort: 'high',
  maxTokens: 8192,
  patches,
  env: {
    PATH: process.env.PATH, HOME: dshHome, TZ: 'Asia/Shanghai',
    DSH_AGENTS_HOME: join(trial, 'agents-home'),
    DSH_TELEMETRY_DISABLED: '1',
    EXPERIMENT_LLM_API_KEY: credential,
  },
  initializeTimeoutMs: 30000,
})
const start = Date.now()
let stage = 'session_start'
try {
  await harness.start()
  if (action === 'probe') {
    console.log(JSON.stringify({ status: 'initialized', wall_ms: Date.now() - start, route: 'bupt/deepseek-v4-flash' }))
  } else {
    stage = 'execution'
    const prompt = await readFile(join(trial, 'prompt.txt'),'utf8')
    const results = await harness.run(prompt, { sessionId, timeZone: 'Asia/Shanghai' })
    await writeFile(join(trial, 'raw.json'), JSON.stringify(results,null,2))
    console.log(JSON.stringify({ status:'terminal', finish_reason: results.finishReason, session_id: results.sessionId,
      wall_ms: Date.now() - start }))
  }
} catch (error) {
  const message = String(error).replaceAll(credential, '[REDACTED]')
  await writeFile(join(trial,'error.json'), JSON.stringify({stage,message,wall_ms:Date.now() - start}))
  console.error(message)
  process.exitCode = 1
} finally {
  await harness.close()
}
