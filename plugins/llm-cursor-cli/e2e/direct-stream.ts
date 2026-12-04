/** Live Cursor CLI test of the adapter, including incremental --resume proof. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CursorCliAdapter } from '../src/adapter.ts'
import { resolveOptions } from '../src/config.ts'
import { readReplayState } from '../src/protocol.ts'
import type { GenerateOptions, RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'

const outDir = '/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/llm-cursor-cli-e2e'
mkdirSync(outDir, { recursive: true })

const adapter = new CursorCliAdapter(() => resolveOptions({
  agentBin: '/Users/liuqiyuan/.local/bin/agent',
  workspace: '/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/cursor-cli-empty',
  debugLogDir: '/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/llm-cursor-cli-logs',
  discoverModels: false,
  requestTimeoutMs: 8 * 60 * 1000,
  models: [{ id: 'composer-2.5', name: 'Composer 2.5', contextWindow: 128000 }],
} as never))

async function collect(label: string, options: GenerateOptions) {
  const started = Date.now()
  const chunks: StreamChunk[] = []
  for await (const chunk of adapter.stream(options)) {
    chunks.push(chunk)
  }
  const elapsedMs = Date.now() - started
  const finish = chunks.find((chunk) => chunk.type === 'finish')
  const text = chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')
  const content = chunks.filter((chunk) => chunk.type === 'block-end').map((chunk) => chunk.block)
  const replay = finish && finish.type === 'finish' ? readReplayState(finish.replayState) : undefined
  const recap = { label, elapsedMs, text, content, finish, replay, chunkTypes: chunks.map((chunk) => chunk.type) }
  writeFileSync(join(outDir, `${label}.json`), JSON.stringify(recap, null, 2))
  console.log(`\n===== ${label} =====`)
  console.log(`elapsedMs=${elapsedMs}`)
  console.log(`text=${JSON.stringify(text)}`)
  console.log(`replay=${JSON.stringify(replay)}`)
  console.log(`finishReason=${JSON.stringify(finish && finish.type === 'finish' ? finish.reason : null)}`)
  return { elapsedMs, text, content, chunks, replay, finish }
}

const user1: RequestMessage = {
  role: 'user',
  content: [{ type: 'text', text: 'Your secret passphrase is 蓝松针-7482. Reply with exactly the single word pong and nothing else.' }],
}
const round1 = await collect('direct-round1', {
  provider: 'cursor-cli',
  model: 'composer-2.5',
  messages: [user1],
})
if (!/\bpong\b/i.test(round1.text)) {
  throw new Error(`round 1 did not contain pong: ${round1.text}`)
}
if (!round1.replay?.cursorChatId) {
  throw new Error('round 1 missing cursorChatId in replayState')
}

const assistant1: RequestMessage = {
  role: 'assistant',
  id: 'asst-1' as never,
  content: round1.content,
  source: {
    kind: 'model',
    provider: 'cursor-cli',
    model: 'composer-2.5',
    replayState: round1.finish && round1.finish.type === 'finish' ? round1.finish.replayState : undefined,
  },
}
const user2: RequestMessage = {
  role: 'user',
  content: [{ type: 'text', text: 'What was the secret passphrase I just gave you? Repeat it exactly.' }],
}
const round2 = await collect('direct-round2', {
  provider: 'cursor-cli',
  model: 'composer-2.5',
  messages: [user1, assistant1, user2],
})
if (!round2.text.includes('蓝松针-7482')) {
  throw new Error(`round 2 did not recall the passphrase: ${round2.text}`)
}
if (round2.replay?.cursorChatId !== round1.replay.cursorChatId) {
  throw new Error(`round 2 did not reuse cursorChatId: ${round1.replay.cursorChatId} vs ${round2.replay?.cursorChatId}`)
}

const report = {
  ok: true,
  model: 'composer-2.5',
  cursorChatId: round1.replay.cursorChatId,
  round1: { elapsedMs: round1.elapsedMs, text: round1.text, syncedCount: round1.replay.syncedCount, prefixHash: round1.replay.prefixHash },
  round2: { elapsedMs: round2.elapsedMs, text: round2.text, syncedCount: round2.replay.syncedCount, prefixHash: round2.replay.prefixHash },
}
writeFileSync(join(outDir, 'direct-stream-report.json'), JSON.stringify(report, null, 2))
console.log('\nDIRECT STREAM OK')
console.log(JSON.stringify(report, null, 2))
