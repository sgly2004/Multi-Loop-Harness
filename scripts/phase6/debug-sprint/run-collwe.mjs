#!/usr/bin/env node
/**
 * CollWe side of the LATTE Debug Sprint paired pilot.
 *
 * Usage: node run-collwe.mjs <trial-dir> [port]
 *
 * Starts an isolated DSH host with its own Long Term database and its own
 * workspace, hands it the official LATTE task through the native goal API and
 * lets the native Owner decompose the work. The repository, the goal text and
 * the acceptance criteria are the ones the paired LATTE run uses, so only the
 * framework differs between the two sides.
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const repo = resolve(import.meta.dirname, '../../..')
const testHome = join(repo, '.dsh-home-test')
const trial = resolve(process.argv[2])
const port = Number(process.argv[3] ?? 3193)
const harness = join(repo, 'deepseek-harness')
const nodeBin = '/Users/liuqiyuan/Documents/RSI/dsh-rsi/.tools/node/bin/node'
const workspace = join(trial, 'collwe-repo')

if (!existsSync(join(workspace, 'signal_toolkit.py'))) {
  throw new Error('缺少 signal_toolkit.py，先运行 setup-repo.py')
}
mkdirSync(join(trial, 'agents'), { recursive: true })

function readEnvFile(path) {
  const values = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (match) values[match[1]] = match[2]
  }
  return values
}

const patchPath = join(trial, 'isolation.yml')
writeFileSync(patchPath, [
  '- id: wayfinder',
  '  config:',
  `    dataDir: ${join(trial, 'longterm.sqlite')}`,
  '    model: deepseek-v4-flash',
  '    maxModelCalls: 24',
  '- id: agent-default-model',
  '  config:',
  '    provider: bupt',
  '    model: deepseek-v4-flash',
  '- id: infinite-canvas',
  '  config:',
  '    port: 17375',
  '- id: oh-story',
  '  disabled: true',
  '',
].join('\n'))

const goalText = [
  'You have been handed a Python signal-processing library, signal_toolkit.py, that was written by a developer who has since left the team.',
  'The library is supposed to provide a set of well-tested numerical utilities for 1-D signal analysis, but the test suite is failing - some or all of the functions produce wrong results.',
  '',
  'Your job is to get the test suite passing. You do not know in advance how many bugs there are or which functions are affected. Start by reading signal_toolkit.py and running the tests to understand the failure landscape.',
  '',
  'STARTING POINT: Run the test suite (for example \'python3 -m pytest -q test_suite.py\' in the repository root) to see which tests fail. Read signal_toolkit.py. Identify which functions are producing wrong results and why. Each bug is a single, localized mistake - no function needs to be rewritten from scratch.',
  '',
  'FILE PLACEMENT: Only edit signal_toolkit.py in the repo root.',
].join('\n')

const criteria = [{
  id: 'debug-sprint-tests',
  text: 'All tests in test_suite.py pass, and only signal_toolkit.py in the repository root is edited.',
}]

const cookies = new Map()
async function request(path, init = {}) {
  const headers = { ...(init.headers ?? {}) }
  if (cookies.size) headers.cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ')
  if (init.body) headers['content-type'] = 'application/json'
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    headers,
    // The access token is exchanged for a session cookie by a 303 answer. A
    // followed redirect would hide that cookie from the caller.
    redirect: init.redirect ?? 'follow',
  })
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const pair = raw.split(';')[0]
    const index = pair.indexOf('=')
    cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim())
  }
  return response
}

const logPath = join(trial, 'host.log')
const logStream = createWriteStream(logPath)
const child = spawn(nodeBin, ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'web', '--patch', patchPath, '--no-open', '--port', String(port)], {
  cwd: harness,
  env: {
    ...process.env,
    ...readEnvFile(join(testHome, 'experiment-llm.env')),
    DSH_HOME: testHome,
    DSH_AGENTS_HOME: join(trial, 'agents'),
    MLH_LONGTERM_DATA: join(trial, 'longterm.sqlite'),
    DSH_TELEMETRY_DISABLED: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
child.stdout.pipe(logStream)
child.stderr.pipe(logStream)

let result = { error: '未启动' }
try {
  let url = ''
  for (let attempt = 0; attempt < 600 && !url; attempt += 1) {
    await delay(500)
    if (child.exitCode !== null) throw new Error(`DSH 启动失败，日志见 ${logPath}`)
    const match = readFileSync(logPath, 'utf8').match(/^dsh web: (\S+)/m)
    if (match) url = match[1]
  }
  if (!url) throw new Error('DSH 没有打印访问地址')
  const parsed = new URL(url)
  await request(`${parsed.pathname}${parsed.search}`, { redirect: 'manual' })
  if (!cookies.size) throw new Error(`访问令牌没有换成会话 Cookie: ${url}`)

  const created = await request('/api/longterm/goals', {
    method: 'POST',
    body: JSON.stringify({
      title: 'Debug Sprint: signal_toolkit.py',
      goal: goalText,
      workspace,
      contract: { version: 1, destination: goalText, criteria },
      requirement: { text: goalText, source: { kind: 'goal-form' } },
    }),
  })
  const createdBody = await created.json()
  const goalId = createdBody.id
  if (!goalId) throw new Error(`创建目标失败: ${JSON.stringify(createdBody)}`)
  const startedAt = Date.now()
  await request('/api/longterm/run', { method: 'POST', body: JSON.stringify({ id: goalId }) })

  let board = null
  let status = 'unknown'
  for (let attempt = 0; attempt < 720; attempt += 1) {
    await delay(5000)
    const response = await request(`/api/longterm/board?id=${encodeURIComponent(goalId)}`)
    board = await response.json()
    status = board?.goal?.status ?? 'unknown'
    if (['completed', 'failed', 'cancelled', 'exhausted'].includes(status)) break
  }
  result = { goalId, status, elapsedSeconds: Math.round((Date.now() - startedAt) / 1000), board }
  writeFileSync(join(trial, 'collwe-result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ goalId, status, elapsedSeconds: result.elapsedSeconds }))
} finally {
  child.kill('SIGTERM')
  await delay(1500)
  if (child.exitCode === null) child.kill('SIGKILL')
  logStream.end()
}
