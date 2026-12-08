/**
 * Real termination taxonomy for a role turn.
 *
 * The harness must never treat "a submission exists" or "the session went idle"
 * as proof that a role finished normally. DSH records a durable `turn/end`
 * event for every turn; this module reads that event (and the subagent stop
 * reason) and reports what actually happened.
 */

/** How a role turn really ended. */
export type RoleTermination =
  | 'completed'    // the model finished its turn normally
  | 'released'     // the host released the role after its formal commit
  | 'api_error'    // model provider or transport failed
  | 'blocked'      // the session could not proceed
  | 'cancelled'    // user, parent or disposal cancelled the turn
  | 'max_tokens'   // the model hit its output ceiling
  | 'refusal'      // the model declined the task
  | 'unknown'      // no evidence of a terminal event

export interface TerminationDetail {
  termination: RoleTermination
  /** Provider error code, when the turn ended with an error. */
  code?: string
  status?: number
  /** Cancel cause recorded by the session, e.g. user, parent, hook. */
  cause?: string
  /** Free-form detail from the session, e.g. the hook reason. */
  reason?: string
}

/** The host cancels a role with this hook reason once its formal commit exists. */
export const COMMITTED_RELEASE_HOOK = 'longterm:committed-release'

interface TelemetryEvent {
  type?: string
  kind?: string
  code?: string
  status?: number
  cause?: string
  reason?: string
}

function telemetryEvents(trace: { telemetry?: Record<string, unknown> } | undefined): TelemetryEvent[] {
  const events = trace?.telemetry?.events
  return Array.isArray(events) ? events as TelemetryEvent[] : []
}

function lastTurnEnd(trace: { telemetry?: Record<string, unknown> } | undefined): TelemetryEvent | undefined {
  return telemetryEvents(trace).filter(event => event.type === 'turn/end').at(-1)
}

/**
 * Classify how a role turn ended.
 *
 * The session's `turn/end` event is authoritative because it is durable and
 * written by the host itself. The subagent stop reason is only a fallback for
 * hosts that do not expose session events.
 */
export function classifyTermination(
  trace: { telemetry?: Record<string, unknown> } | undefined,
  stopReason?: string,
  options?: { releasedByHost?: boolean },
): TerminationDetail {
  const terminal = lastTurnEnd(trace)
  if (terminal?.kind) {
    if (terminal.kind === 'completed') return { termination: 'completed' }
    if (terminal.kind === 'error') {
      return {
        termination: 'api_error',
        ...(terminal.code ? { code: terminal.code } : {}),
        ...(terminal.status ? { status: terminal.status } : {}),
      }
    }
    if (terminal.kind === 'blocked') return { termination: 'blocked' }
    if (terminal.kind === 'max-tokens') return { termination: 'max_tokens' }
    if (terminal.kind === 'refusal') return { termination: 'refusal' }
    if (terminal.kind === 'aborted') {
      const cause = terminal.cause
      if (cause === 'hook' && terminal.reason === COMMITTED_RELEASE_HOOK) {
        return { termination: 'released', cause, reason: terminal.reason }
      }
      // A cancellation the user or a parent asked for is never a release.
      if (cause === 'user' || cause === 'parent' || cause === 'disposed') {
        return { termination: 'cancelled', ...(cause ? { cause } : {}), ...(terminal.reason ? { reason: terminal.reason } : {}) }
      }
      // The session did not record which cause ended the turn. The host knows
      // it released the role itself once the formal commit existed.
      if (options?.releasedByHost) {
        return { termination: 'released', cause: 'hook', reason: COMMITTED_RELEASE_HOOK }
      }
      return { termination: 'cancelled', ...(cause ? { cause } : {}), ...(terminal.reason ? { reason: terminal.reason } : {}) }
    }
    return { termination: 'unknown' }
  }
  if (stopReason === 'completed') return { termination: 'completed' }
  if (stopReason === 'error') return { termination: 'api_error' }
  if (stopReason === 'max-tokens') return { termination: 'max_tokens' }
  if (stopReason === 'refusal') return { termination: 'refusal' }
  if (stopReason === 'aborted') {
    if (options?.releasedByHost) return { termination: 'released', cause: 'hook', reason: COMMITTED_RELEASE_HOOK }
    return { termination: 'cancelled' }
  }
  return { termination: 'unknown' }
}

/**
 * Terminations that end a role successfully for the task loop.
 *
 * `released` counts: the host released the role itself after the formal
 * commit was recorded, so the work is complete even though the model turn was
 * interrupted. It is reported as its own outcome instead of being disguised
 * as a normal finish.
 */
export function isSuccessfulTermination(termination: RoleTermination): boolean {
  return termination === 'completed' || termination === 'released'
}

/**
 * Terminations that belong to the runtime rather than to the task's own work.
 * They are retried on the same role and must not consume semantic budget.
 */
export function isInfrastructureTermination(termination: RoleTermination): boolean {
  return termination === 'api_error'
}

/** Human-readable reason for a failed turn, used in prompts and run records. */
export function terminationMessage(detail: TerminationDetail): string {
  if (detail.termination === 'api_error') return `模型请求失败${detail.code ? `：${detail.code}` : ''}`
  if (detail.termination === 'blocked') return '会话被阻塞'
  if (detail.termination === 'cancelled') return `会话被取消（${detail.cause ?? '未知原因'}）`
  if (detail.termination === 'max_tokens') return '模型输出达到上限'
  if (detail.termination === 'refusal') return '模型拒绝执行'
  if (detail.termination === 'unknown') return '没有拿到明确的回合结束事件'
  return '回合正常结束'
}
