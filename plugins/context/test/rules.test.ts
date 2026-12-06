import assert from 'node:assert/strict'
import test from 'node:test'
import { ContextStore } from '../src/store.ts'

test('标签规则追加标签，不改写原文', () => {
  const store = new ContextStore(':memory:', () => 10)
  store.saveTagRules([{ sourceKind: 'capture', matchText: '实验', tag: 'lab', enabled: true }])
  const saved = store.append({
    sourceKind: 'capture',
    sourceRef: 'capture:test',
    originalText: '今天的实验记录',
    tags: ['note'],
    idempotencyKey: 'once',
    writerSessionId: 'user:test',
  })
  assert.deepEqual(saved.record.tags, ['note', 'lab'])
  assert.equal(saved.record.originalText, '今天的实验记录')
  store.saveTagRules([{ id: 'rule-1', sourceKind: 'capture', matchText: '实验', tag: 'lab', enabled: false }])
  const again = store.append({
    sourceKind: 'capture',
    sourceRef: 'capture:test-2',
    originalText: '今天的实验记录',
    tags: [],
    idempotencyKey: 'twice',
    writerSessionId: 'user:test',
  })
  assert.deepEqual(again.record.tags, [])
  store.close()
})
