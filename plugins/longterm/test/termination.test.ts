import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMMITTED_RELEASE_HOOK,
  classifyTermination,
  isInfrastructureTermination,
  isSuccessfulTermination,
  terminationMessage,
} from '../src/termination.ts'

function trace(events: Record<string, unknown>[]): { telemetry: { events: Record<string, unknown>[] } } {
  return { telemetry: { events } }
}

test('回合结束事件决定角色真实结局', () => {
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'completed' }])).termination, 'completed')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'error', code: '429' }])).termination, 'api_error')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'blocked' }])).termination, 'blocked')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'max-tokens' }])).termination, 'max_tokens')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'refusal' }])).termination, 'refusal')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'user' }])).termination, 'cancelled')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'parent' }])).termination, 'cancelled')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'hook', reason: 'other' }])).termination, 'cancelled')
})

test('宿主在正式提交后释放角色算成功，但不是正常结束', () => {
  const released = classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'hook', reason: COMMITTED_RELEASE_HOOK }]))
  assert.equal(released.termination, 'released')
  assert.equal(isSuccessfulTermination(released.termination), true)
  assert.equal(released.termination === 'completed', false)
  assert.equal(released.cause, 'hook')
  assert.equal(released.reason, COMMITTED_RELEASE_HOOK)
})

test('没有终止证据时不能当成正常结束', () => {
  assert.equal(classifyTermination(undefined).termination, 'unknown')
  assert.equal(classifyTermination(trace([])).termination, 'unknown')
  assert.equal(isSuccessfulTermination(classifyTermination(undefined).termination), false)
  assert.equal(classifyTermination(undefined, 'aborted').termination, 'cancelled')
  assert.equal(classifyTermination(undefined, 'completed').termination, 'completed')
  assert.equal(classifyTermination(undefined, 'error').termination, 'api_error')
})

test('会话没有记录取消原因时，宿主的释放事实决定结局', () => {
  // The session recorded only that the turn was aborted. The host knows it
  // released the role itself after the formal commit existed.
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted' }]), undefined, { releasedByHost: true }).termination, 'released')
  // Without that fact the same event stays a cancellation.
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted' }])).termination, 'cancelled')
  // A cancellation the user asked for is never covered by the release.
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'user' }]), undefined, { releasedByHost: true }).termination, 'cancelled')
  assert.equal(classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'parent' }]), undefined, { releasedByHost: true }).termination, 'cancelled')
})

test('API 故障属于运行恢复，不是语义返工', () => {
  const failure = classifyTermination(trace([{ type: 'turn/end', kind: 'error', code: '429' }]))
  assert.equal(isInfrastructureTermination(failure.termination), true)
  assert.equal(isSuccessfulTermination(failure.termination), false)
  assert.match(terminationMessage(failure), /429/)
  assert.equal(isInfrastructureTermination('cancelled'), false)
  assert.equal(isInfrastructureTermination('released'), false)
})
