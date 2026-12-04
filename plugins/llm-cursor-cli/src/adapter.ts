/** DSH LlmAdapter: Cursor CLI is the model transport; DSH still executes every tool. */

import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock,
  GenerateOptions,
  LlmModelInfo,
  LlmResolvedModelInfo,
  StreamChunk,
  ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type { CursorCliOptions } from './config.ts'
import { buildAgentArgs, createCursorChat, runAgentPrint } from './cli.ts'
import {
  buildReplayAfterTurn,
  decideResume,
  parseToolCalls,
  wrapReplayState,
} from './protocol.ts'
import { requestHasUnsupportedImages, serializeFullPrompt, serializeIncrementalPrompt } from './prompt.ts'

export class CursorCliAdapter extends LlmAdapter {
  constructor(private readonly options: () => CursorCliOptions) {
    super()
  }

  override providerInfo(provider: string) {
    return { id: provider, name: 'Cursor CLI' }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const config = this.options()
    return config.models.map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: ['text'] as const,
    }))
  }

  override async resolveModel(
    provider: string,
    model: string,
    _signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const config = this.options()
    const entry = config.models.find((item) => item.id === model)
    return {
      provider,
      id: model,
      name: entry?.name ?? model,
      inputModalities: ['text'],
      context: { contextWindow: entry?.contextWindow ?? 128000 },
    }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.stop && options.stop.length > 0) {
      throw new LlmError('cursor-cli does not support stop sequences', 'UNSUPPORTED_OPTION')
    }
    if (requestHasUnsupportedImages(options.messages)) {
      throw new LlmError('cursor-cli does not accept inline images', 'UNSUPPORTED_CONTENT')
    }

    const config = this.options()
    const decision = decideResume(options)
    let cursorChatId = decision.cursorChatId
    let createdNewChat = false
    if (decision.mode !== 'resume-incremental' || cursorChatId === undefined) {
      cursorChatId = createCursorChat(config.agentBin, options.signal)
      createdNewChat = true
    }

    const fullPrompt = serializeFullPrompt(options)
    const prompt = createdNewChat
      ? fullPrompt
      : serializeIncrementalPrompt(decision.incremental, options.tools)

    this.writeDebugLog({
      at: new Date().toISOString(),
      event: 'dispatch',
      sessionId: options.sessionId ?? null,
      model: options.model,
      mode: createdNewChat ? 'full-resync' : 'resume-incremental',
      reason: decision.reason,
      cursorChatId,
      previousCursorChatId: decision.previous?.cursorChatId ?? null,
      previousSyncedCount: decision.previous?.syncedCount ?? null,
      expectedPrefixHash: decision.expectedPrefixHash ?? null,
      actualPrefixHash: decision.actualPrefixHash ?? null,
      historyMessageCount: options.messages.length,
      incrementalMessageCount: createdNewChat ? options.messages.length : prompt.messageCount,
      incrementalBytes: prompt.bytes,
      fullPromptMessageCount: fullPrompt.messageCount,
      fullPromptBytes: fullPrompt.bytes,
      avoidedBytes: createdNewChat ? 0 : Math.max(0, fullPrompt.bytes - prompt.bytes),
      promptPreview: prompt.text.slice(0, 400),
      agentBin: config.agentBin,
      agentArgvFlags: buildAgentArgs({
        agentBin: config.agentBin,
        workspace: config.workspace,
        cursorChatId,
        model: options.model,
        prompt: prompt.text,
        timeoutMs: config.requestTimeoutMs,
      }).slice(0, -1),
    })

    const result = await runAgentPrint({
      agentBin: config.agentBin,
      workspace: config.workspace,
      cursorChatId,
      model: options.model,
      prompt: prompt.text,
      timeoutMs: config.requestTimeoutMs,
      signal: options.signal,
    })

    let parsed
    try {
      parsed = parseToolCalls(result.assistantText)
    } catch (error) {
      throw new LlmError(
        `cursor-cli: ${error instanceof Error ? error.message : String(error)}`,
        'INVALID_TOOL_ARGUMENTS',
        { cause: error },
      )
    }

    const blocks: ContentBlock[] = []
    const thinking = result.thinkingText.trim()
    if (thinking.length > 0) {
      blocks.push({ type: 'reasoning', text: thinking })
    }
    if (parsed.preface.length > 0) {
      blocks.push({ type: 'text', text: parsed.preface })
    }
    for (const call of parsed.calls) {
      blocks.push({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })
    }

    if (blocks.length === 0) {
      throw new LlmError('cursor-cli: model returned no text or tool calls', 'EMPTY_RESPONSE')
    }

    const replay = buildReplayAfterTurn(options, cursorChatId, blocks)
    this.writeDebugLog({
      at: new Date().toISOString(),
      event: 'finish',
      sessionId: options.sessionId ?? null,
      model: options.model,
      mode: createdNewChat ? 'full-resync' : 'resume-incremental',
      reason: decision.reason,
      cursorChatId,
      createdNewChat,
      incrementalMessageCount: createdNewChat ? options.messages.length : prompt.messageCount,
      incrementalBytes: prompt.bytes,
      agentDurationMs: result.durationMs,
      assistantChars: result.assistantText.length,
      toolCallCount: parsed.calls.length,
      replay,
    })

    let index = 0
    for (const block of blocks) {
      yield { type: 'block-start', index, blockType: block.type }
      if (block.type === 'reasoning') {
        yield { type: 'reasoning-delta', index, text: block.text }
      } else if (block.type === 'text') {
        yield { type: 'text-delta', index, text: block.text }
      } else if (block.type === 'tool-call') {
        yield {
          type: 'tool-call-delta',
          index,
          id: block.id as ToolCallId,
          name: block.name,
          argumentsDelta: block.arguments,
        }
      }
      yield { type: 'block-end', index, block }
      index += 1
    }

    yield { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } }
    yield {
      type: 'finish',
      reason: { kind: parsed.calls.length > 0 ? 'tool-calls' : 'stop' },
      replayState: wrapReplayState(replay),
    }
  }

  private writeDebugLog(entry: Record<string, unknown>): void {
    const dir = this.options().debugLogDir
    if (!dir) return
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(join(dir, 'adapter.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8')
    } catch {
      // Debug logs must never fail a model call.
    }
  }
}
