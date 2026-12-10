#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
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
  let activeRequestId = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
      if (!line.trim()) continue
      try { handle(JSON.parse(line)) } catch (error) {
        process.stderr.write(`OpenDesign protocol input failed: ${error.message}\n`)
      }
    }
  })
  process.stdin.on('end', () => {
    if (!child) return
    child.cancelRequested = true
    child.kill('SIGTERM')
    child.cancelTimer = setTimeout(() => {
      if (child?.cancelRequested) child.kill('SIGKILL')
    }, 6000)
    child.cancelTimer.unref?.()
  })
  function handle(command) {
    if (command.type === 'cancel' && child && command.request_id === activeRequestId) {
      child.cancelRequested = true
      child.kill('SIGTERM')
      child.cancelTimer = setTimeout(() => {
        if (child && child.cancelRequested) child.kill('SIGKILL')
      }, 6000)
      child.cancelTimer.unref?.()
      return
    }
    if (command.type !== 'execute') return
    const requestId = command.request_id
    const resumeSessionId = command.resume_session_id
    if (resumeSessionId !== undefined && (typeof resumeSessionId !== 'string'
      || resumeSessionId.trim() === ''
      || Buffer.byteLength(resumeSessionId, 'utf8') > 512
      || resumeSessionId.includes('\0'))) {
      resultFrame(requestId, `failed-${requestId}`, false, 'failed', '', {
        code: 'DSH_SESSION_ID_INVALID', message: 'OpenDesign received an invalid native DSH session id.',
      })
      return
    }
    if (child) {
      resultFrame(requestId, resumeSessionId || `failed-${requestId}`, false, 'failed', '', {
        code: 'DSH_RUN_ALREADY_ACTIVE',
        message: 'OpenDesign runtime already has an active run.',
      })
      return
    }
    activeRequestId = requestId
    if (typeof command.cwd !== 'string' || !isAbsolute(command.cwd)) {
      resultFrame(requestId, resumeSessionId || `failed-${requestId}`, false, 'failed', '', {
        code: 'DSH_WORKSPACE_REQUIRED',
        message: 'OpenDesign must provide the absolute project directory approved for this run.',
      })
      activeRequestId = ''
      return
    }
    const configured = configuredTextRoute()
    const requestedProvider = command.model?.provider || configured?.provider
    const model = command.model?.id || configured?.model
    if (!requestedProvider || !model) {
      resultFrame(requestId, resumeSessionId || `failed-${requestId}`, false, 'failed', '', {
        code: 'DSH_MODEL_NOT_CONFIGURED',
        message: 'CollWe has no default text model configured. Choose a text model in the model settings before running a design generation.',
      })
      activeRequestId = ''
      return
    }
    const provider = requestedProvider
    const patchDir = join(home, 'open-design', 'data')
    mkdirSync(patchDir, { recursive: true })
    const invocationDir = mkdtempSync(join(patchDir, 'run-'))
    const patch = join(invocationDir, 'dsh-model.patch.yml')
    const projectDir = resolve(command.cwd)
    writeFileSync(patch, modelPatch(provider, model))
    const wrapper = join(dirname(fileURLToPath(import.meta.url)), 'dsh-headless-project.mjs')
    const args = [
      '--import', 'tsx/esm',
      wrapper,
      '--profile', 'headless',
      '--patch', patch,
      '--permission-mode', 'workspace-write',
      '--json',
    ]
    // The DSH headless bundle resumes its durable Session through agents.resume.
    // Reuse only the opaque native id; never synthesize a prompt from JSON history.
    if (resumeSessionId) args.push('--session-id', resumeSessionId)
    args.push(command.prompt || '')
    const processHandle = spawn(nodeBin, args, {
      cwd: harness,
      env: { ...process.env, DSH_HOME: home, OD_HARNESS: harness, OD_PROJECT_DIR: projectDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child = processHandle
    child.cancelRequested = false
    let stdoutBuffer = ''
    let sessionId = ''
    let finalEvent = null
    let startupError = ''
    let resumeRejected = false
    let err = ''
    const toolNames = new Map()
    let completed = false
    const emit = frame => process.stdout.write(`${JSON.stringify({ v: 1, request_id: requestId, ...frame })}\n`)
    const finish = (code, signal) => {
      if (completed) return
      completed = true
      clearTimeout(processHandle.cancelTimer)
      rmSync(invocationDir, { recursive: true, force: true })
      if (sessionId && !finalEvent && !processHandle.cancelRequested && !resumeRejected && !startupError) {
        startupError = err.trim() || `dsh headless exited ${code ?? signal ?? 'unknown'}`
      }
      const output = finalEvent?.text || ''
      const cancelled = processHandle.cancelRequested
      const failed = !cancelled && (!finalEvent || finalEvent.reason?.kind !== 'completed' || code !== 0 || resumeRejected)
      const status = cancelled ? 'cancelled' : failed ? 'failed' : 'completed'
      const finalError = finalEvent?.reason?.error?.message || finalEvent?.reason?.failure?.message
      const error = resumeRejected
        ? { code: 'SESSION_RESUME_REJECTED', message: startupError }
        : failed ? { code: 'DSH_RUN_FAILED', message: startupError || finalError || err.trim() || `dsh headless exited ${code ?? signal ?? 'unknown'}` } : undefined
      resultFrame(requestId, sessionId || resumeSessionId || `failed-${requestId}`, resumeRejected, status, output, error)
      if (child === processHandle) child = null
      activeRequestId = ''
    }
    const consume = line => {
      if (!line.trim()) return
      let event
      try { event = JSON.parse(line) } catch { return }
      if (event.type === 'session') {
        const received = typeof event.sessionId === 'string' ? event.sessionId : ''
        if (!received) return
        if (resumeSessionId && received !== resumeSessionId) {
          startupError = 'DSH resumed a different native session than the requested session.'
          processHandle.kill('SIGTERM')
          return
        }
        sessionId = received
        emit({ type: 'session', session_id: sessionId, resumed: Boolean(resumeSessionId) })
      } else if (event.type === 'thinking') {
        emit({ type: 'thinking', content: typeof event.text === 'string' ? event.text : '' })
      } else if (event.type === 'text') {
        emit({ type: 'text', content: typeof event.text === 'string' ? event.text : '' })
      } else if (event.type === 'tool_call') {
        const callId = String(event.callId || '')
        const name = String(event.tool || 'unknown')
        if (callId) toolNames.set(callId, name)
        emit({ type: 'tool_call', call_id: callId || `tool-${requestId}`, name, arguments: JSON.stringify(event.input ?? {}) })
      } else if (event.type === 'tool_result') {
        const callId = String(event.callId || '')
        const output = String(event.result ?? '') || '[empty output]'
        emit({ type: 'tool_result', call_id: callId || `tool-${requestId}`, name: toolNames.get(callId) || 'unknown', output, is_error: event.status === 'error' })
      } else if (event.type === 'final') {
        finalEvent = event
      } else if (event.type === 'error') {
        startupError = typeof event.message === 'string' ? event.message : 'DSH headless run failed.'
        resumeRejected = Boolean(resumeSessionId && /does not exist; omit --session-id/i.test(startupError))
      }
    }
    processHandle.stdout.setEncoding('utf8')
    processHandle.stdout.on('data', chunk => {
      stdoutBuffer += chunk
      let newline = stdoutBuffer.indexOf('\n')
      while (newline >= 0) {
        consume(stdoutBuffer.slice(0, newline))
        stdoutBuffer = stdoutBuffer.slice(newline + 1)
        newline = stdoutBuffer.indexOf('\n')
      }
    })
    processHandle.stderr.on('data', chunk => { err += chunk.toString('utf8') })
    processHandle.on('error', error => { startupError = error.message; finish(null, 'spawn-error') })
    processHandle.on('close', (code, signal) => {
      if (stdoutBuffer.trim()) consume(stdoutBuffer)
      finish(code, signal)
    })
  }
}

function resultFrame(requestId, sessionId, resumeRejected, status, output, error) {
  process.stdout.write(`${JSON.stringify({
    v: 1,
    type: 'result',
    request_id: requestId,
    status,
    session_id: sessionId,
    resume_rejected: resumeRejected,
    ...(typeof output === 'string' && output.length > 0 ? { output } : {}),
    ...(error ? { error } : {}),
  })}\n`)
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
  // No hardcoded provider: the design agent runs on the route the host
  // configured. Without one the run is refused instead of silently using a
  // development channel the account does not own.
  return null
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
  // No invented model: the list is what the host profile really provides.
  return []
}
