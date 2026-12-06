/** Explicit opt-in A/B hook; delegate to DshRoleModel for native tool permissions. */
import type { RoleModel, RoleReply, RoleTurn } from '../src/engine.ts'
import type { LongTermStore } from '../src/store.ts'

export function submissionRetry(model: RoleModel, store: LongTermStore, strategy: 'A' | 'B'): RoleModel {
  const tried = new Set<string>()
  return {
    abandon(sessionId) { return model.abandon?.(sessionId) },
    async complete(turn: RoleTurn): Promise<RoleReply> {
      const reply = await model.complete(turn)
      if (turn.role !== 'executor' || !turn.goalId || !turn.attemptId || reply.source !== 'tool' || !reply.sessionId || tried.has(turn.attemptId) || turn.signal?.aborted) return reply
      if (store.db.prepare('SELECT 1 FROM lt_submissions WHERE attempt_id = ?').get(turn.attemptId)) return reply
      const attempt = store.db.prepare('SELECT status FROM lt_attempts WHERE id = ?').get(turn.attemptId) as { status?: string } | undefined
      if (attempt?.status !== 'running' || String(store.goal(turn.goalId)['status']) !== 'active') return reply
      tried.add(turn.attemptId)
      if (!store.reserve(turn.goalId, 1)) return reply
      try { store.charge(turn.goalId) } finally { store.release(turn.goalId, 1) }
      const prompt = strategy === 'A' ? '请继续原任务并完成提交。' : '请只读取本次已完成的工作，调用 longterm_submit 提交满足现有合同的结果；不要重新执行任务或添加未验证的结论。'
      return model.complete({ ...turn, resumeSessionId: reply.sessionId, prompt, handoff: true })
    },
  }
}
