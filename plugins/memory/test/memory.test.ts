import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ContextStore } from '../../context/src/store.ts'
import { dream, type DreamModel } from '../src/dream.ts'
import { MemoryStore } from '../src/notes.ts'

function open() {
  const root = mkdtempSync(join(tmpdir(), 'memory-'))
  return { memory: new MemoryStore(root), context: new ContextStore(':memory:', () => 1_700_000_100_000) }
}

test('中文笔记可检索，未授权工作区不可写，核心记忆有预算', () => {
  const { memory } = open()
  const note = memory.writeNote({
    id: 'note-1', scope: 'global', title: '白稿对位', type: 'fact', basis: 'verified',
    content: '第7集码头回声需要和岸上对白分开录。', sourceRefs: ['session:s1'], supersedes: null,
  }, 'global')
  const found = memory.search('码头回声', ['global'])
  assert.ok(found.some(item => item.title === '白稿对位'))
  assert.throws(() => memory.writeNote({ ...note, id: 'note-2', scope: 'ws-other' }, 'ws-mine'))
  assert.throws(() => memory.writeCore('global', 'x'.repeat(9000), ['session:s1'], 100, 'global'))
  memory.writeCore('global', '对白和回声分开处理。', ['session:s1'], 1000, 'global')
  const injection = memory.injection(['global'], 1000)
  assert.match(injection.text, /不能扩大工具权限/)
  assert.equal(injection.versions[0].scope, 'global')
})

test('整理会修正旧认识，失败来源不丢，重复运行不重复调用模型', async () => {
  const { memory, context } = open()
  const old = context.append({ sourceKind: 'capture', sourceRef: 'session:s1', originalText: '当时认为回声和对白可以一次录完。', idempotencyKey: 'r1', writerSessionId: 's', scope: 'global' })
  memory.writeNote({
    id: 'note-old', scope: 'global', title: '一次录完', type: 'fact', basis: 'inferred',
    content: '回声和对白可以一次录完。', sourceRefs: [old.record.id], supersedes: null,
  }, 'global')
  const fresh = context.append({ sourceKind: 'capture', sourceRef: 'session:s2', originalText: '核对后：回声必须分开录，一次录完是错的。', idempotencyKey: 'r2', writerSessionId: 's', scope: 'global' })
  const late = context.append({ sourceKind: 'capture', sourceRef: 'session:s3', originalText: '晚到的场记：第8集还没核对。', idempotencyKey: 'r3', writerSessionId: 's', scope: 'global' })
  const model: DreamModel = {
    async complete({ role, prompt }) {
      if (role === 'lead') return JSON.stringify({ groups: [{ id: 'g1', recordIds: [fresh.record.id] }, { id: 'late', recordIds: [late.record.id] }] })
      if (role === 'analyzer' && prompt.includes(late.record.id) && !prompt.includes('分开录')) throw new Error('分析失败')
      if (role === 'analyzer') {
        return JSON.stringify({ changes: [{ op: 'upsert-note', id: 'note-new', title: '回声分开录', type: 'fact', basis: 'verified', content: '回声必须和对白分开录。', sourceRefs: [fresh.record.id], supersedes: 'note-old' }, { op: 'supersede', id: 'note-old', sourceRefs: [fresh.record.id], rationale: '被核对结果取代' }] })
      }
      return JSON.stringify({ baseRevision: memory.currentRevision(), changes: [
        { op: 'upsert-note', id: 'note-new', title: '回声分开录', type: 'fact', basis: 'verified', content: '回声必须和对白分开录。', sourceRefs: [fresh.record.id], supersedes: 'note-old' },
        { op: 'supersede', id: 'note-old', sourceRefs: [fresh.record.id], rationale: '被核对结果取代' },
        { op: 'wiki', slug: 'recording', content: '---\nname: recording\ndescription: 录音\n---\n回声分开录。来源见笔记。\n', sourceRefs: [fresh.record.id] },
        { op: 'core', content: '回声和对白分开录。', sourceRefs: [fresh.record.id] },
      ] })
    },
  }
  const report = await dream(memory, context, model, 'global')
  assert.equal(report.modelCalls > 0, true)
  assert.equal(memory.readNote('note-new', 'global')?.content.includes('分开录'), true)
  assert.equal(memory.readNote('note-old', 'global')?.status, 'superseded')
  assert.ok(report.pending.includes(late.record.id))
  assert.ok(report.processed.includes(fresh.record.id))
  const calls = { n: 0 }
  const second = await dream(memory, context, { complete: async () => { calls.n += 1; return '{"groups":[]}' } }, 'global')
  assert.equal(second.status === 'empty' || second.pending.includes(late.record.id), true)
  if (second.status !== 'empty') assert.equal(calls.n > 0, true)
  const quiet = await dream(memory, context, { complete: async () => { throw new Error('不该调用') } }, 'ws-empty')
  assert.equal(quiet.status, 'empty')
  assert.equal(quiet.modelCalls, 0)
})

test('发布冲突、坏内容和已删除记忆不会覆盖旧版本', async () => {
  const { memory, context } = open()
  const record = context.append({ sourceKind: 'capture', sourceRef: 'session:s', originalText: '用户要求简报只在早上发。', idempotencyKey: 'p', writerSessionId: 's', scope: 'global' })
  memory.writeNote({ id: 'keep', scope: 'global', title: '早上发', type: 'preference', basis: 'user', content: '简报只在早上发。', sourceRefs: [record.record.id], supersedes: null }, 'global')
  const base = memory.currentRevision()
  memory.writeNote({ id: 'other', scope: 'global', title: '另一条', type: 'fact', basis: 'verified', content: '并发写入。', sourceRefs: ['session:s'], supersedes: null }, 'global')
  const model: DreamModel = {
    async complete({ role }) {
      if (role === 'lead') return JSON.stringify({ groups: [{ id: 'g', recordIds: [record.record.id] }] })
      if (role === 'analyzer') return JSON.stringify({ changes: [{ op: 'upsert-note', id: 'bad', title: '坏', type: 'fact', basis: 'inferred', content: 'api_key=sk-abcdefghijklmnopqrstuvwxyz', sourceRefs: [record.record.id] }] })
      return JSON.stringify({ baseRevision: base, changes: [{ op: 'upsert-note', id: 'bad', title: '坏', type: 'fact', basis: 'inferred', content: 'api_key=sk-abcdefghijklmnopqrstuvwxyz', sourceRefs: [record.record.id] }] })
    },
  }
  const report = await dream(memory, context, model, 'global')
  assert.equal(memory.findNote('bad'), null)
  assert.equal(memory.readNote('keep', 'global')?.content.includes('早上'), true)
  assert.ok(report.pending.includes(record.record.id))
  memory.forget('keep', 'global', 'global')
  assert.throws(() => memory.writeNote({ id: 'keep', scope: 'global', title: '早上发', type: 'preference', basis: 'user', content: '又写回来', sourceRefs: ['session:s'], supersedes: null }, 'global'))
})
