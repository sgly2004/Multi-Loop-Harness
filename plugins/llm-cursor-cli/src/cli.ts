/** Cursor CLI process helpers: create-chat, resume print, abort, workspace guard. */

import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { LlmError } from '@deepseek-ai/dsh-llm'

export interface AgentRunResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly assistantText: string
  readonly thinkingText: string
  readonly events: readonly unknown[]
  readonly durationMs: number
}

export interface AgentRunRequest {
  readonly agentBin: string
  readonly workspace: string
  readonly cursorChatId: string
  readonly model: string
  readonly prompt: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

/** Make sure the CLI workspace is a clean, self-contained git root without MCP. */
export function ensureCleanWorkspace(workspace: string): void {
  mkdirSync(workspace, { recursive: true })
  const mcp = join(workspace, '.cursor', 'mcp.json')
  if (existsSync(mcp)) {
    rmSync(mcp)
  }
  if (!existsSync(join(workspace, '.git'))) {
    execFileSync('git', ['init'], { cwd: workspace, encoding: 'utf8' })
  }
}

export function createCursorChat(agentBin: string, signal?: AbortSignal): string {
  signal?.throwIfAborted()
  let stdout: string
  try {
    stdout = execFileSync(agentBin, ['create-chat'], {
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new LlmError(`cursor-cli: agent create-chat failed: ${detail}`, 'TRANSPORT', { cause: error })
  }
  const text = stdout.trim()
  const match = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    ?? text.match(/[A-Za-z0-9_-]{8,}/)
  if (!match) {
    throw new LlmError(`cursor-cli: agent create-chat returned no chat id: ${text.slice(0, 200)}`, 'INVALID_RESPONSE')
  }
  return match[0]
}

export function buildAgentArgs(request: AgentRunRequest): string[] {
  return [
    '-p',
    '--mode', 'ask',
    '--resume', request.cursorChatId,
    '--output-format', 'stream-json',
    '--model', request.model,
    '--workspace', request.workspace,
    '--trust',
    '--sandbox', 'enabled',
    request.prompt,
  ]
}

export function runAgentPrint(request: AgentRunRequest): Promise<AgentRunResult> {
  ensureCleanWorkspace(request.workspace)
  const args = buildAgentArgs(request)
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const child = spawn(request.agentBin, args, {
      cwd: request.workspace,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let settled = false

    const abort = () => {
      try { child.kill('SIGTERM') } catch { /* already exited */ }
      setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* already exited */ }
      }, 3000).unref()
    }

    const onAbort = () => abort()
    if (request.signal) {
      if (request.signal.aborted) {
        abort()
      } else {
        request.signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    const timer = setTimeout(() => {
      abort()
    }, request.timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      reject(new LlmError(`cursor-cli: failed to spawn agent: ${error.message}`, 'TRANSPORT', { cause: error }))
    })
    child.on('close', (exitCode) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      const stdout = Buffer.concat(out).toString('utf8')
      const stderr = Buffer.concat(err).toString('utf8')
      if (request.signal?.aborted) {
        reject(new LlmError('cursor-cli: request aborted', 'ABORTED'))
        return
      }
      if (Date.now() - started >= request.timeoutMs && (exitCode ?? 1) !== 0) {
        reject(new LlmError('cursor-cli: agent request timed out', 'TIMEOUT'))
        return
      }
      try {
        const parsed = parseStreamJson(stdout)
        if (exitCode !== 0 && parsed.assistantText.trim().length === 0) {
          reject(new LlmError(
            `cursor-cli: agent exited ${exitCode}${stderr.trim() ? `: ${stderr.trim().slice(0, 500)}` : ''}`,
            'TRANSPORT',
          ))
          return
        }
        resolve({
          exitCode,
          stdout,
          stderr,
          assistantText: parsed.assistantText,
          thinkingText: parsed.thinkingText,
          events: parsed.events,
          durationMs: Date.now() - started,
        })
      } catch (error) {
        reject(error instanceof LlmError ? error : new LlmError(
          `cursor-cli: failed to parse agent output: ${error instanceof Error ? error.message : String(error)}`,
          'MALFORMED_RESPONSE',
          { cause: error },
        ))
      }
    })
  })
}

export function parseStreamJson(stdout: string): {
  events: unknown[]
  assistantText: string
  thinkingText: string
} {
  const events: unknown[] = []
  const assistantParts: string[] = []
  const thinkingParts: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
    events.push(event)
    const type = event.type
    if (type === 'assistant') {
      const text = textFromMessage(event.message)
      if (text.length > 0) assistantParts.push(text)
    } else if (type === 'thinking' && event.subtype === 'delta' && typeof event.text === 'string') {
      thinkingParts.push(event.text)
    } else if (type === 'result' && event.is_error === true) {
      const message = typeof event.result === 'string' ? event.result : JSON.stringify(event.result ?? event)
      throw new LlmError(`cursor-cli: agent result error: ${message.slice(0, 500)}`, 'TRANSPORT')
    }
  }
  return {
    events,
    assistantText: assistantParts.join(''),
    thinkingText: thinkingParts.join(''),
  }
}

function textFromMessage(message: unknown): string {
  if (typeof message !== 'object' || message === null) return ''
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'object' && block !== null && (block as { type?: string }).type === 'text') {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string') parts.push(text)
    }
  }
  return parts.join('')
}
