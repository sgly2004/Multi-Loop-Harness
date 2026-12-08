#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
  let child = null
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
    if (command.type === 'cancel' && child) {
      child.kill('SIGTERM')
      return
    }
    if (command.type !== 'execute') return
    const requestId = command.request_id
    const sessionId = command.resume_session_id || `session-${requestId}`
    const configured = configuredTextRoute()
    const requestedProvider = command.model?.provider || configured.provider
    const model = command.model?.id || configured.model
    const provider = requestedProvider
    const patchDir = join(home, 'open-design', 'data')
    mkdirSync(patchDir, { recursive: true })
    const patch = join(patchDir, 'dsh-model.patch.yml')
    const projectDir = command.cwd || harness
    writeFileSync(patch, modelPatch(provider, model))
    process.stdout.write(`${JSON.stringify({ v: 1, type: 'session', request_id: requestId, session_id: sessionId, resumed: Boolean(command.resume_session_id) })}\n`)
    const wrapper = join(dirname(fileURLToPath(import.meta.url)), 'dsh-headless-project.mjs')
    child = spawn(nodeBin, [
      '--import', 'tsx/esm',
      wrapper,
      '--profile', 'headless',
      '--patch', patch,
      '--permission-mode', 'workspace-write',
      '--json',
      command.prompt || '',
    ], {
      cwd: harness,
      env: { ...process.env, DSH_HOME: home, OD_HARNESS: harness, OD_PROJECT_DIR: projectDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let text = ''
    let err = ''
    child.stdout.on('data', chunk => { text += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { err += chunk.toString('utf8') })
    child.on('exit', code => {
      const outcome = headlessOutcome(text)
      const output = outcome.text || text.trim()
      const failed = code !== 0 || outcome.error
      if (output) process.stdout.write(`${JSON.stringify({ v: 1, type: 'text', request_id: requestId, content: output })}\n`)
      process.stdout.write(`${JSON.stringify({
        v: 1,
        type: 'result',
        request_id: requestId,
        status: failed ? 'failed' : 'completed',
        session_id: sessionId,
        output,
        resume_rejected: false,
        ...(failed ? { error: { code: 'DSH_RUN_FAILED', message: outcome.error || err.trim() || `dsh headless exited ${code}` } } : {}),
      })}\n`)
    })
  }
}

/**
 * The text route the host configured.
 *
 * The design agent used to run on a hardcoded route, which meant the model
 * settings had no effect on it and the account credentials lived in a second
 * place. The host writes its default text model next to the other CollWe
 * state, so the agent inherits the same route the rest of the product uses.
 */
function configuredTextRoute() {
  try {
    const raw = JSON.parse(readFileSync(join(home, 'collwe', 'models.json'), 'utf8'))
    const ref = raw?.text
    if (ref?.provider && ref?.model) return { provider: ref.provider, model: ref.model }
  } catch { /* the host has no default yet */ }
  return { provider: 'bupt', model: 'deepseek-v4-flash' }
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
