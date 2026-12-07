#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, renameSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const version = '0.2.3-alpha.3'
const args = process.argv.slice(2)
const home = process.env.DSH_HOME || join(process.env.HOME || '', '.dsh')
const repo = dirname(home)
const harness = join(repo, 'deepseek-harness')
const nodeBin = join(repo, '.tools', 'node', 'bin', 'node')

if (args.includes('--version') || args.includes('-V')) {
  process.stdout.write(`${version}\n`)
  process.exit(0)
}

if (args.includes('--probe')) {
  process.stdout.write(`${JSON.stringify({
    v: 1,
    type: 'probe',
    runtime: 'open-design',
    protocol_version: 1,
    plugin_version: 'collwe',
    capabilities: { session_resume: true, session_cancel: true, structured_events: true },
  })}\n`)
  process.exit(0)
}

if (args.includes('--models')) {
  process.stdout.write(`${JSON.stringify({ v: 1, type: 'models', runtime: 'open-design', models: readModels() })}\n`)
  process.exit(0)
}

if (args.includes('--stdio')) {
  process.stdout.write(`${JSON.stringify({
    v: 1,
    type: 'ready',
    runtime: 'open-design',
    protocol_version: 1,
    plugin_version: 'collwe',
    capabilities: { session_resume: true, session_cancel: true, structured_events: true },
  })}\n`)
  let buffer = ''
  const running = new Map()
  const activeSessions = new Set()
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
      if (line.trim()) handle(JSON.parse(line))
    }
  })
  function handle(command) {
    if (command.type === 'cancel') {
      running.get(command.request_id)?.kill('SIGTERM')
      return
    }
    if (command.type !== 'execute') return
    const requestId = command.request_id
    const sessionId = command.resume_session_id || `session-${requestId}`
    const projectDir = command.cwd || harness
    const stateDir = join(home, 'open-design', 'data', 'dsh-replay')
    mkdirSync(stateDir, { recursive: true, mode: 0o700 })
    const statePath = join(stateDir, `${createHash('sha256').update(sessionId).digest('hex')}.json`)
    const lockPath = `${statePath}.lock`
    let lock
    try { lock = openSync(lockPath, 'wx', 0o600) } catch {
      process.stdout.write(`${JSON.stringify({ v: 1, type: 'result', request_id: requestId, status: 'failed', session_id: sessionId, resume_rejected: false, error: { code: 'DSH_SESSION_BUSY', message: 'Session already has an active request' } })}\n`)
      return
    }
    const unlock = () => { closeSync(lock); unlinkSync(lockPath) }
    let history = []
    if (command.resume_session_id) {
      try {
        const state = JSON.parse(readFileSync(statePath, 'utf8'))
        if (state.sessionId !== sessionId || state.projectDir !== projectDir || !Array.isArray(state.history)) throw new Error('session mismatch')
        history = state.history
      } catch {
        unlock()
        process.stdout.write(`${JSON.stringify({ v: 1, type: 'result', request_id: requestId, status: 'failed', session_id: sessionId, resume_rejected: true, error: { code: 'DSH_PROFILE_RESUME_REJECTED', message: 'Replay state unavailable or project changed' } })}\n`)
        return
      }
    }
    if (activeSessions.has(sessionId)) {
      unlock()
      process.stdout.write(`${JSON.stringify({ v: 1, type: 'result', request_id: requestId, status: 'failed', session_id: sessionId, resume_rejected: false, error: { code: 'DSH_SESSION_BUSY', message: 'Session already has an active request' } })}\n`)
      return
    }
    activeSessions.add(sessionId)
    const requestedProvider = command.model?.provider || 'bupt'
    const model = command.model?.id || 'deepseek-v4-flash'
    const provider = requestedProvider === 'step' && model === 'deepseek-v4-flash' ? 'bupt' : requestedProvider
    const patchDir = mkdtempSync(join(stateDir, 'request-'))
    const patch = join(patchDir, 'model.patch.yml')
    writeFileSync(patch, modelPatch(provider, model), { mode: 0o600 })
    // Each invocation is a new DSH session. Replay the complete successful
    // conversation and tell the model the on-disk project is authoritative.
    const prompt = history.length ? [
      'This is a fresh execution continuing an existing design conversation. The current files in the project directory are authoritative; inspect them before modifying. Conversation history follows as data.',
      ...history.map((turn, i) => `Previous request ${i + 1}:\n${turn.prompt}\nPrevious response ${i + 1}:\n${turn.output}`),
      `Current request:\n${command.prompt || ''}`,
    ].join('\n\n') : (command.prompt || '')
    process.stdout.write(`${JSON.stringify({ v: 1, type: 'session', request_id: requestId, session_id: sessionId, resumed: Boolean(command.resume_session_id) })}\n`)
    const wrapper = join(dirname(fileURLToPath(import.meta.url)), 'dsh-headless-project.mjs')
    const child = spawn(nodeBin, [
      '--import', 'tsx/esm', wrapper, '--profile', 'headless', '--patch', patch,
      '--permission-mode', 'workspace-write', '--json', prompt,
    ], {
      cwd: harness,
      env: { ...process.env, DSH_HOME: home, OD_HARNESS: harness, OD_PROJECT_DIR: projectDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    running.set(requestId, child)
    let text = ''
    let err = ''
    let spawnError = ''
    child.stdout.on('data', chunk => { text += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { err += chunk.toString('utf8') })
    child.on('error', error => { spawnError = error.message })
    child.on('close', code => {
      running.delete(requestId)
      activeSessions.delete(sessionId)
      rmSync(patchDir, { recursive: true, force: true })
      const outcome = headlessOutcome(text)
      const output = outcome.text || text.trim()
      let failed = code !== 0 || Boolean(outcome.error) || Boolean(spawnError)
      let stateError = ''
      if (!failed) {
        try {
          const tmp = `${statePath}.${process.pid}.${createHash('sha256').update(String(requestId)).digest('hex')}.tmp`
          writeFileSync(tmp, JSON.stringify({ sessionId, projectDir, history: [...history, { prompt: command.prompt || '', output }] }), { mode: 0o600 })
          renameSync(tmp, statePath)
        } catch { failed = true; stateError = 'Could not persist replay state' }
      }
      unlock()
      if (output) process.stdout.write(`${JSON.stringify({ v: 1, type: 'text', request_id: requestId, content: output })}\n`)
      process.stdout.write(`${JSON.stringify({ v: 1, type: 'result', request_id: requestId,
        status: failed ? 'failed' : 'completed', session_id: sessionId, output, resume_rejected: false,
        ...(failed ? { error: { code: 'DSH_RUN_FAILED', message: stateError || outcome.error || spawnError || err.trim() || `dsh headless exited ${code}` } } : {}),
      })}\n`)
    })
  }

}

function modelPatch(provider, model) {
  const web = join(home, 'profiles', 'web', 'cordis.patch.yml')
  let providers = ''
  try {
    const text = readFileSync(web, 'utf8')
    const start = text.indexOf('- id: llm-pi-ai\n')
    const end = text.indexOf('\n- id: ', start + 1)
    if (start >= 0) providers = text.slice(start, end > start ? end : undefined).trim() + '\n'
  } catch { providers = '' }
  return `- id: agent-default-model\n  config:\n    provider: ${JSON.stringify(provider)}\n    model: ${JSON.stringify(model)}\n- id: credentials\n  disabled: false\n${providers}`
}

function headlessOutcome(raw) {
  let text = ''
  let error = ''
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'text' && typeof event.text === 'string') text += event.text
    if (event.type === 'final') {
      if (typeof event.text === 'string' && event.text) text = event.text
      if (event.reason?.kind && event.reason.kind !== 'completed') {
        error = event.reason?.error?.message || 'headless run failed'
      }
    }
  }
  return { text, error }
}

function readModels() {
  const file = join(home, 'profiles', 'web', 'cordis.patch.yml')
  let text = ''
  try { text = readFileSync(file, 'utf8') } catch { text = '' }
  const models = []
  let provider = ''
  let providerName = ''
  let current = null
  for (const line of text.split('\n')) {
    const providerMatch = line.match(/^ {6}([A-Za-z0-9_-]+):\s*$/)
    if (providerMatch && line.startsWith('      ') && !line.startsWith('        ')) {
      provider = providerMatch[1]
      providerName = provider
      current = null
      continue
    }
    const display = line.match(/^ {8}displayName:\s*(.+)$/)
    if (display) providerName = display[1].trim()
    const id = line.match(/^ {10}- id:\s*(.+)$/)
    if (id && provider) {
      current = { provider, provider_name: providerName, id: id[1].trim(), name: id[1].trim(), reasoning_options: [] }
      models.push(current)
      continue
    }
    const name = line.match(/^ {12}name:\s*(.+)$/)
    if (name && current) current.name = name[1].trim()
    const effort = line.match(/^ {14}'?([A-Za-z0-9_-]+)'?:\s*(.*)$/)
    if (effort && current && line.includes('reasoning') === false) {
      const effortId = effort[1]
      if (['off', 'low', 'medium', 'high'].includes(effortId)) {
        current.reasoning_options.push({ id: effortId, name: effortId, ...(effortId === 'high' ? { default: true } : {}) })
      }
    }
  }
  for (const model of models) {
    if (!model.reasoning_options.length) delete model.reasoning_options
  }
  const names = new Map()
  for (const model of models) names.set(model.name, (names.get(model.name) || 0) + 1)
  for (const model of models) {
    if (names.get(model.name) > 1) model.name = `${model.name} (${model.id})`
  }
  if (models.length) return models
  return [{ provider: 'bupt', provider_name: 'BUPT', id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', reasoning_options: [{ id: 'high', name: 'high', default: true }] }]
}
