/** Engineering probe: copy one historical session log into a clean DSH home and
 * attempt native restoration only. No model turn, tools, or production files. */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [dshRoot, logFile, projectKey, sessionId, probeRoot] = process.argv.slice(2)
if (!dshRoot || !logFile || !/^--[A-Za-z0-9.-]+--$/.test(projectKey ?? '') || !/^[a-f0-9-]{36}$/.test(sessionId ?? '') || !probeRoot) throw new Error('usage: checkpoint-probe.mjs DSH_ROOT LOG PROJECT_KEY SESSION_ID NEW_PROBE_ROOT')
const root = resolve(probeRoot), workspace = join(root, 'workspace'), home = join(root, 'home')
mkdirSync(root, { recursive: false })
mkdirSync(workspace); const sessionDir = join(home, 'sessions', projectKey, sessionId); mkdirSync(sessionDir, { recursive: true })
const source = readFileSync(logFile), sourceHash = createHash('sha256').update(source).digest('hex')
copyFileSync(logFile, join(sessionDir, 'session.v4.jsonl.zstd'))
const patch = join(root, 'zstd.patch.json')
writeFileSync(patch, JSON.stringify([{ id: 'sessions', config: { root: join(home, 'sessions'), compression: 'zstd' } }]))
const { DeepSeekHarness } = await import(pathToFileURL(join(dshRoot, 'packages/sdk/client/lib/index.js')).href)
const harness = new DeepSeekHarness({ dshBin: join(dshRoot, 'apps/cli/lib/bin.js'), profile: 'sdk-minimal', dshHome: home, cwd: workspace, processCwd: workspace, patches: [patch], initializeTimeoutMs: 30000,
  env: { PATH: process.env.PATH, HOME: home, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: 'local-fixture-not-a-secret', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost' } })
const result = { type: 'native resume only; no model calls', sessionId, sourceSha256: sourceHash, restored: false, workingDirectory: null, error: null }
try {
  const session = await harness.resumeSession(sessionId)
  result.restored = true
  result.workingDirectory = await session.getWorkingDirectory()
} catch (error) { result.error = error instanceof Error ? error.message : String(error) }
finally { await harness.close(); writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2) + '\n') }
console.log(JSON.stringify(result))
