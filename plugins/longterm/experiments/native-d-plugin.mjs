// Opt-in SDK experiment plugin: one isolated attempt, one submit tool, no other tools.
import { runtime } from '../src/host.ts'
import { registerLongTermTools } from '../src/tools.ts'
export const name = 'e2-native-d-submission'
export const inject = ['tools']
export function apply(ctx, config) {
  const { store } = runtime(config)
  const route = 'bupt/deepseek-v4-flash'
  const role = { role: 'handoff', instruction: 'Submit only from supplied evidence.', skills: ['investigate'], inputRefs: [], outputContract: config.contract, modelRoute: route }
  const goal = store.createGoal({ actorId: 'user:e2', title: config.title, goal: config.objective, workspace: config.workspace, mandate: { scope: config.workspace, allowedTools: ['read'], maxModelCalls: 1, concurrency: 1, modelRoute: route } })
  const task = store.createTask(goal.id, store.owner(goal.id).sessionId, { title: config.title, kind: 'decision', objective: config.objective, rationale: 'offline historical control reconstruction', executor: role, reviewer: { ...role, role: 'reviewer', skills: ['independent-review'] } })
  const attempt = store.claimExecutor(goal.id, task.taskId)
  store.rememberChat(attempt.attemptId, config.sessionId)
  registerLongTermTools({ tools: { register(tool) { if (tool.name === 'longterm_submit') ctx.tools.register(tool) } } }, config)
  ctx.on('agent/created', ({ agent }) => {
    if (agent.id !== config.sessionId) throw new Error('unexpected agent in isolated handoff')
    // Restriction is in force before the agent can receive any work.
    agent.ctx.tools.restrict({ allow: ['longterm_submit'] })
  })
}
