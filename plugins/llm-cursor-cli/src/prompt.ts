/** Serialize DSH request messages into a single Cursor CLI prompt. */

import type { ContentBlock, GenerateOptions, RequestMessage, ToolSchema } from '@deepseek-ai/dsh-llm'
import { toolProtocolPreamble } from './protocol.ts'

export interface SerializedPrompt {
  readonly text: string
  readonly bytes: number
  readonly messageCount: number
}

/** Full first-turn (or resync) prompt: system + tool protocol + complete history. */
export function serializeFullPrompt(options: GenerateOptions): SerializedPrompt {
  const sections: string[] = []
  const system = collectSystem(options)
  if (system.length > 0) {
    sections.push('# System instructions\n' + system)
  }
  if (options.tools && options.tools.length > 0) {
    sections.push('# Tool protocol\n' + toolProtocolPreamble(options.tools))
  }
  const conversation = options.messages.filter((message) => message.role !== 'system')
  sections.push('# Conversation\n' + conversation.map((message, index) => formatMessage(message, index)).join('\n\n'))
  sections.push('# Current task\nContinue the conversation from the history above. If you need a tool, emit <dsh_tool_call> blocks as specified.')
  return pack(sections.join('\n\n'), conversation.length)
}

/** Incremental follow-up: only unsynced messages, never the already-hashed prefix. */
export function serializeIncrementalPrompt(
  messages: readonly RequestMessage[],
  tools?: readonly ToolSchema[],
): SerializedPrompt {
  const sections: string[] = []
  if (tools && tools.length > 0) {
    sections.push(
      'Continue the same conversation. The earlier history and tool list are already in this chat. '
      + 'If you need a tool, emit <dsh_tool_call> blocks in the specified form. New messages follow.',
    )
  } else {
    sections.push('Continue the same conversation. The earlier history is already in this chat. New messages follow.')
  }
  if (messages.length === 0) {
    sections.push('No new messages were supplied. Reply based on the existing chat history only.')
    return pack(sections.join('\n\n'), 0)
  }
  sections.push('# New messages\n' + messages.map((message, index) => formatMessage(message, index)).join('\n\n'))
  return pack(sections.join('\n\n'), messages.length)
}

function pack(text: string, messageCount: number): SerializedPrompt {
  return { text, bytes: Buffer.byteLength(text, 'utf8'), messageCount }
}

function collectSystem(options: GenerateOptions): string {
  const parts: string[] = []
  if (typeof options.system === 'string' && options.system.trim().length > 0) {
    parts.push(options.system.trim())
  }
  for (const message of options.messages) {
    if (message.role === 'system') {
      const text = blocksToText(message.content).trim()
      if (text.length > 0) parts.push(text)
    }
  }
  return parts.join('\n\n')
}

function formatMessage(message: RequestMessage, index: number): string {
  if (message.role === 'tool') {
    const header = `## tool_result ${index + 1} (call id: ${message.toolCallId}${message.isError ? ', error' : ''})`
    return `${header}\n${blocksToText(message.content)}`
  }
  if (message.role === 'developer') {
    return `## developer ${index + 1}\n${blocksToText(message.content)}`
  }
  if (message.role === 'assistant') {
    return `## assistant ${index + 1}\n${blocksToText(message.content)}`
  }
  if (message.role === 'system') {
    return `## system ${index + 1}\n${blocksToText(message.content)}`
  }
  return `## user ${index + 1}\n${blocksToText(message.content)}`
}

function blocksToText(content: readonly ContentBlock[] | undefined): string {
  if (!content || content.length === 0) return ''
  return content.map((block) => {
    switch (block.type) {
      case 'text':
        return block.text
      case 'reasoning':
        return `[reasoning]\n${block.text}`
      case 'tool-call':
        return `[tool-call id=${block.id} name=${block.name}]\n${block.arguments}`
      case 'image':
        return block.offloaded ? '[image offloaded]' : '[image]'
      case 'file':
        return '[file]'
      case 'tool-addition':
        return `[tool added: ${block.toolName}]`
      case 'tool-removal':
        return `[tool removed: ${block.toolName}]`
      default:
        return ''
    }
  }).filter((part) => part.length > 0).join('\n')
}

export function requestHasUnsupportedImages(messages: readonly RequestMessage[]): boolean {
  return messages.some((message) => message.content?.some((block) => block.type === 'image' && !block.offloaded))
}
