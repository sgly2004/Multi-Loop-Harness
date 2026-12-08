import assert from 'node:assert/strict'
import test from 'node:test'
import {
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

test('任何中断都不是正常结束', () => {
  // The host used to cancel a role after its formal commit and count the
  // interruption as a success. A turn that was aborted was aborted: only the
  // model can end a turn.
  const aborted = classifyTermination(trace([{ type: 'turn/end', kind: 'aborted' }]))
  assert.equal(aborted.termination, 'cancelled')
  assert.equal(isSuccessfulTermination(aborted.termination), false)
  const hookAborted = classifyTermination(trace([{ type: 'turn/end', kind: 'aborted', cause: 'hook' }]))
  assert.equal(hookAborted.termination, 'cancelled')
  assert.equal(isSuccessfulTermination(hookAborted.termination), false)
})

test('没有终止证据时不能当成正常结束', () => {
  assert.equal(classifyTermination(undefined).termination, 'unknown')
  assert.equal(classifyTermination(trace([])).termination, 'unknown')
  assert.equal(isSuccessfulTermination(classifyTermination(undefined).termination), false)
  assert.equal(classifyTermination(undefined, 'aborted').termination, 'cancelled')
  assert.equal(classifyTermination(undefined, 'completed').termination, 'completed')
  assert.equal(classifyTermination(undefined, 'error').termination, 'api_error')
})

test('API 故障属于运行恢复，不是语义返工', () => {
  const failure = classifyTermination(trace([{ type: 'turn/end', kind: 'error', code: '429' }]))
  assert.equal(isInfrastructureTermination(failure.termination), true)
  assert.equal(isSuccessfulTermination(failure.termination), false)
  assert.match(terminationMessage(failure), /429/)
  assert.equal(isInfrastructureTermination('cancelled'), false)
})
