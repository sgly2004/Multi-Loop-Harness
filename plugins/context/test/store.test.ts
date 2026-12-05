import assert from 'node:assert/strict'
import test from 'node:test'
import { ContextStore } from '../src/store.ts'
import { setFrontmostProbe, syncTimeline, timelineStatus } from '../src/timeline.ts'

test('四类记录可写可查，删除后不可读，反馈可撤回', () => {
  const store = new ContextStore(':memory:', () => 1_700_000_000_000)
  const capture = store.append({ sourceKind: 'capture', sourceRef: 'ui', originalText: '下午对一下白稿', tags: ['白稿'], idempotencyKey: 'cap-1', writerSessionId: 'user:local' })
  const again = store.append({ sourceKind: 'capture', sourceRef: 'ui', originalText: '另一条', idempotencyKey: 'cap-1', writerSessionId: 'user:local' })
  assert.equal(again.created, false)
  assert.equal(again.record.id, capture.record.id)
  store.append({ sourceKind: 'machine', sourceRef: 'frontmost:Cursor', originalText: 'Cursor', idempotencyKey: 'm-1', writerSessionId: 'timeline' })
  store.append({ sourceKind: 'subscription', sourceRef: 'schedule:abc', originalText: '拉取到一条新记录', idempotencyKey: 's-1', writerSessionId: 'agent' })
  store.feedback({ sessionId: 'sess-1', messageId: 'msg-1', rating: 'negative', note: '这个结论不对', writerSessionId: 'user:local' })
  assert.equal(store.search({ sourceKind: 'feedback' })[0].originalText.includes('negative'), true)
  store.withdrawFeedback('sess-1', 'msg-1')
  assert.equal(store.search({ sourceKind: 'feedback' }).length, 0)
  store.remove(capture.record.id)
  assert.throws(() => store.get(capture.record.id))
  assert.equal(store.search({ text: '白稿' }).length, 0)
  store.close()
})

test('时间线默认关闭，拒绝权限时状态是拒绝', async () => {
  const store = new ContextStore(':memory:', () => 1_700_000_000_000)
  assert.equal(timelineStatus(store).collecting, false)
  assert.equal(timelineStatus(store).capabilities.find(item => item.id === 'meeting-record')?.state, 'unsupported')
  store.setTimeline({ enabled: true })
  setFrontmostProbe(async () => ({ error: '辅助功能权限被拒绝' }))
  syncTimeline(store)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(timelineStatus(store).capabilities.find(item => item.id === 'frontmost-app')?.state, 'denied')
  assert.equal(store.search({ sourceKind: 'machine' }).length, 0)
  store.setTimeline({ enabled: false })
  syncTimeline(store)
  store.close()
})
