/** Offline checks for prefix hashing, resume decisions, and tool-call parsing. */
import {
  decideResume,
  hashPrefix,
  parseToolCalls,
  buildReplayAfterTurn,
  wrapReplayState,
  readReplayState,
} from '../src/protocol.ts'
import type { GenerateOptions, RequestMessage } from '@deepseek-ai/dsh-llm'

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const user1: RequestMessage = { role: 'user', content: [{ type: 'text', text: 'secret is 蓝松针-7482, reply pong' }] }
const options1 = { provider: 'cursor-cli', model: 'composer-2.5', messages: [user1] } as GenerateOptions
const assistantContent = [{ type: 'text' as const, text: 'pong' }]
const replay = buildReplayAfterTurn(options1, 'chat-aaa', assistantContent)
assert(replay.syncedCount === 2, `syncedCount should be 2, got ${replay.syncedCount}`)
assert(replay.prefixHash === hashPrefix([user1, { role: 'assistant', content: assistantContent }]), 'finish hash mismatch')

const assistant2: RequestMessage = {
  role: 'assistant',
  id: 'm2' as never,
  content: assistantContent,
  source: { kind: 'model', provider: 'cursor-cli', model: 'composer-2.5', replayState: wrapReplayState(replay) },
}
const user2: RequestMessage = { role: 'user', content: [{ type: 'text', text: 'what was the secret?' }] }
const options2 = { provider: 'cursor-cli', model: 'composer-2.5', messages: [user1, assistant2, user2] } as GenerateOptions
const decision = decideResume(options2)
assert(decision.mode === 'resume-incremental', `expected incremental, got ${decision.mode} (${decision.reason})`)
assert(decision.incremental.length === 1, `expected 1 incremental message, got ${decision.incremental.length}`)
assert(decision.incremental[0] === user2, 'incremental should be only the new user message')
assert(readReplayState(wrapReplayState(replay))?.cursorChatId === 'chat-aaa', 'envelope roundtrip failed')

const forked = { ...options2, messages: [{ role: 'user', content: [{ type: 'text', text: 'rewritten' }] }, assistant2, user2] } as GenerateOptions
const mismatch = decideResume(forked)
assert(mismatch.mode === 'full-resync', 'rewritten prefix should resync')
assert(mismatch.reason === 'prefix-hash-mismatch', mismatch.reason)

const parsed = parseToolCalls('Let me look.\n<dsh_tool_call>{"name":"task_list","arguments":{"projectId":"P-0004"}}</dsh_tool_call>\n<dsh_tool_call>```json\n{"name":"research_status","arguments":{"projectId":"P-0004"}}\n```</dsh_tool_call>')
assert(parsed.preface === 'Let me look.', parsed.preface)
assert(parsed.calls.length === 2, String(parsed.calls.length))
assert(parsed.calls[0].name === 'task_list', parsed.calls[0].name)
assert(parsed.calls[0].arguments === '{"projectId":"P-0004"}', parsed.calls[0].arguments)
assert(parsed.calls[1].name === 'research_status', parsed.calls[1].name)

console.log('protocol-self-test OK')
console.log(JSON.stringify({
  syncedCount: replay.syncedCount,
  prefixHash: replay.prefixHash,
  incrementalMode: decision.mode,
  incrementalMessages: decision.incremental.length,
  resyncReason: mismatch.reason,
  parsedCalls: parsed.calls.map((call) => call.name),
}, null, 2))
