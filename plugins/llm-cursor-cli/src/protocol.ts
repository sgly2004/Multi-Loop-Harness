/** Tool-call text protocol, stable prefix hashing, and replay-state helpers. */

import { createHash, randomUUID } from 'node:crypto'
import type {
  ContentBlock,
  GenerateOptions,
  ReplayEnvelope,
  RequestMessage,
  ToolCallId,
  ToolSchema,
} from '@deepseek-ai/dsh-llm'

export const TOOL_CALL_OPEN = '<dsh_tool_call>'
export const TOOL_CALL_CLOSE = '</dsh_tool_call>'
export const REPLAY_KIND = 'cursor-cli'
export const REPLAY_VERSION = 1

/** Fields stored in `finish.replayState.response` for incremental `--resume`. */
export interface CursorCliReplayState {
  readonly kind: typeof REPLAY_KIND
  readonly version: typeof REPLAY_VERSION
  readonly cursorChatId: string
  readonly syncedCount: number
  readonly prefixHash: string
  readonly model: string
  readonly toolsHash?: string
}

/** One parsed tool invocation from a `<dsh_tool_call>` block. */
export interface ParsedToolCall {
  readonly id: ToolCallId
  readonly name: string
  /** Raw JSON object string, as required by the DSH StreamChunk contract. */
  readonly arguments: string
}

export interface ParsedAssistantOutput {
  readonly preface: string
  readonly calls: readonly ParsedToolCall[]
}

/** Stable hash of the model-visible conversation prefix (no ids or replayState). */
export function hashPrefix(messages: readonly RequestMessage[]): string {
  const canonical = messages.map(canonicalMessage)
  const body = JSON.stringify({ v: 1, messages: canonical })
  return createHash('sha256').update(body).digest('hex')
}

/** Fingerprint of the current tool schema list; a change forces a full resync. */
export function hashTools(tools: readonly ToolSchema[] | undefined): string {
  if (tools === undefined || tools.length === 0) return ''
  const body = JSON.stringify(tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  })))
  return createHash('sha256').update(body).digest('hex')
}

export function wrapReplayState(state: CursorCliReplayState): ReplayEnvelope {
  return { response: state }
}

export function readReplayState(value: unknown): CursorCliReplayState | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const envelope = value as { response?: unknown }
  const response = envelope.response
  if (typeof response !== 'object' || response === null) return undefined
  const record = response as Record<string, unknown>
  if (record.kind !== REPLAY_KIND || record.version !== REPLAY_VERSION) return undefined
  if (typeof record.cursorChatId !== 'string' || record.cursorChatId.length === 0) return undefined
  if (typeof record.model !== 'string' || record.model.length === 0) return undefined
  if (typeof record.prefixHash !== 'string' || record.prefixHash.length === 0) return undefined
  if (typeof record.syncedCount !== 'number' || !Number.isInteger(record.syncedCount) || record.syncedCount < 0) {
    return undefined
  }
  return {
    kind: REPLAY_KIND,
    version: REPLAY_VERSION,
    cursorChatId: record.cursorChatId,
    syncedCount: record.syncedCount,
    prefixHash: record.prefixHash,
    model: record.model,
    ...typeof record.toolsHash === 'string' ? { toolsHash: record.toolsHash } : {},
  }
}

/**
 * Locate the replay envelope that covers `messages[0, syncedCount)`.
 * Prefers the assistant sitting at `syncedCount - 1` when that index is in range.
 */
export function replayFromHistory(messages: readonly RequestMessage[]): CursorCliReplayState | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'assistant') continue
    const source = 'source' in message ? message.source : undefined
    if (source === undefined || source.kind !== 'model') continue
    const replay = readReplayState(source.replayState)
    if (replay !== undefined) return replay
  }
  return undefined
}

export interface ResumeDecision {
  readonly mode: 'resume-incremental' | 'full-resync'
  readonly cursorChatId?: string
  readonly incremental: readonly RequestMessage[]
  readonly previous?: CursorCliReplayState
  readonly reason: string
  readonly expectedPrefixHash?: string
  readonly actualPrefixHash?: string
}

/**
 * Incremental `--resume` is allowed only when the model matches and
 * `hashPrefix(messages.slice(0, syncedCount))` is identical to the stored hash.
 */
export function decideResume(options: GenerateOptions): ResumeDecision {
  const messages = options.messages
  const previous = replayFromHistory(messages)
  if (previous === undefined) {
    return { mode: 'full-resync', incremental: messages, reason: 'no-replay-state' }
  }
  if (previous.model !== options.model) {
    return {
      mode: 'full-resync', incremental: messages, previous,
      reason: `model-changed:${previous.model}->${options.model}`,
    }
  }
  if (previous.syncedCount > messages.length) {
    return {
      mode: 'full-resync', incremental: messages, previous,
      reason: 'history-shorter-than-syncedCount',
      expectedPrefixHash: previous.prefixHash,
    }
  }
  const actualPrefixHash = hashPrefix(messages.slice(0, previous.syncedCount))
  if (actualPrefixHash !== previous.prefixHash) {
    return {
      mode: 'full-resync', incremental: messages, previous,
      reason: 'prefix-hash-mismatch',
      expectedPrefixHash: previous.prefixHash,
      actualPrefixHash,
    }
  }
  const toolsHash = hashTools(options.tools)
  if ((previous.toolsHash ?? '') !== toolsHash) {
    return {
      mode: 'full-resync', incremental: messages, previous,
      reason: 'tools-hash-mismatch',
      expectedPrefixHash: previous.prefixHash,
      actualPrefixHash,
    }
  }
  return {
    mode: 'resume-incremental',
    cursorChatId: previous.cursorChatId,
    incremental: messages.slice(previous.syncedCount),
    previous,
    reason: 'prefix-hash-match',
    expectedPrefixHash: previous.prefixHash,
    actualPrefixHash,
  }
}

export function buildReplayAfterTurn(
  options: GenerateOptions,
  cursorChatId: string,
  assistantContent: readonly ContentBlock[],
): CursorCliReplayState {
  const assistant: RequestMessage = { role: 'assistant', content: assistantContent }
  const prefix = [...options.messages, assistant]
  return {
    kind: REPLAY_KIND,
    version: REPLAY_VERSION,
    cursorChatId,
    syncedCount: prefix.length,
    prefixHash: hashPrefix(prefix),
    model: options.model,
    toolsHash: hashTools(options.tools),
  }
}

export function parseToolCalls(text: string): ParsedAssistantOutput {
  const calls: ParsedToolCall[] = []
  let cursor = 0
  let first = -1
  while (cursor < text.length) {
    const start = text.indexOf(TOOL_CALL_OPEN, cursor)
    if (start < 0) break
    if (first < 0) first = start
    const contentStart = start + TOOL_CALL_OPEN.length
    const end = text.indexOf(TOOL_CALL_CLOSE, contentStart)
    if (end < 0) {
      throw new Error(`unclosed ${TOOL_CALL_OPEN} block`)
    }
    const raw = text.slice(contentStart, end)
    calls.push(parseOneCall(raw))
    cursor = end + TOOL_CALL_CLOSE.length
  }
  const preface = first < 0 ? text : text.slice(0, first)
  return { preface: preface.trim(), calls }
}

function parseOneCall(raw: string): ParsedToolCall {
  const body = unwrapFence(raw.trim())
  const value = parseJsonObject(body)
  const name = value.name
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new Error('tool call is missing a string name')
  }
  let args = value.arguments
  if (args === undefined) args = value.arguments === undefined ? {} : args
  if (typeof args === 'string') {
    const trimmed = args.trim()
    if (trimmed.length === 0) {
      return { id: randomUUID() as ToolCallId, name, arguments: '{}' }
    }
    const parsed = parseJsonObject(trimmed)
    return { id: randomUUID() as ToolCallId, name, arguments: JSON.stringify(parsed) }
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new Error('tool call arguments must be a JSON object')
  }
  return { id: randomUUID() as ToolCallId, name, arguments: JSON.stringify(args) }
}

function unwrapFence(text: string): string {
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fence ? fence[1].trim() : text
}

function parseJsonObject(text: string): Record<string, unknown> {
  const attempts = [text]
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) attempts.push(text.slice(start, end + 1))
  let last: unknown
  for (const attempt of attempts) {
    try {
      last = JSON.parse(attempt)
      if (typeof last === 'object' && last !== null && !Array.isArray(last)) {
        return last as Record<string, unknown>
      }
    } catch (error) {
      last = error
    }
  }
  const detail = last instanceof Error ? last.message : 'not a JSON object'
  throw new Error(`invalid tool-call JSON: ${detail}`)
}

function canonicalMessage(message: RequestMessage): unknown {
  const content = Array.isArray(message.content)
    ? message.content.map(canonicalBlock)
    : []
  if (message.role === 'tool') {
    return {
      role: 'tool',
      toolCallId: message.toolCallId,
      isError: Boolean(message.isError),
      content,
    }
  }
  return { role: message.role, content }
}

function canonicalBlock(block: ContentBlock): unknown {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text }
    case 'reasoning':
      return { type: 'reasoning', text: block.text }
    case 'tool-call':
      return { type: 'tool-call', id: block.id, name: block.name, arguments: block.arguments }
    case 'image':
      return { type: 'image', offloaded: Boolean(block.offloaded), attachment: block.attachment?.attachmentId ?? null }
    case 'file':
      return { type: 'file', attachment: block.attachment?.attachmentId ?? block.attachment?.name ?? null }
    case 'tool-addition':
      return { type: 'tool-addition', toolName: block.toolName }
    case 'tool-removal':
      return { type: 'tool-removal', toolName: block.toolName }
    default:
      return { type: (block as { type: string }).type }
  }
}

/** Instruction injected when the request carries tool schemas. */
export function toolProtocolPreamble(tools: readonly ToolSchema[]): string {
  const catalog = tools.map((tool) => {
    return [
      `### ${tool.name}`,
      tool.description,
      'JSON Schema:',
      JSON.stringify(tool.parameters ?? { type: 'object', properties: {} }, null, 2),
    ].join('\n')
  }).join('\n\n')
  return [
    'You can request tools by emitting one or more blocks in this exact form, then stopping:',
    `${TOOL_CALL_OPEN}{"name":"tool_name","arguments":{}}${TOOL_CALL_CLOSE}`,
    'Rules:',
    `- Output the literal tags ${TOOL_CALL_OPEN} and ${TOOL_CALL_CLOSE}. Do not wrap them in markdown fences.`,
    '- `arguments` must be a JSON object.',
    '- You may write a short preface before the first block. After the last block, output nothing else.',
    '- If you do not need a tool, reply in plain text and do not emit any tool-call tags.',
    '- Do not invent tools that are not listed below. Do not try to run a shell or edit files yourself.',
    '',
    'Available tools:',
    catalog,
  ].join('\n')
}
