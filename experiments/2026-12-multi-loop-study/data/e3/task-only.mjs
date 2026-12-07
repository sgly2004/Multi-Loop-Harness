import { runtime } from '../../multi-loop-reliability/plugins/longterm/src/host.ts'
import { registerLongTermTools } from '../../multi-loop-reliability/plugins/longterm/src/tools.ts'

export const name = 'experiment-task-only'
export const inject = ['tools']

export function apply(ctx, config) {
  const { store } = runtime(config)
  const actorId = 'user:e3'
  const modelRoute = 'bupt/deepseek-v4-flash'
  const role = {
    role:'executor', instruction:config.goal, skills:['investigate'], inputRefs:['workspace'],
    outputContract:{requiredArtifacts:[config.artifact], requiredFields:['result']}, modelRoute,
  }
  const goal = store.createGoal({
    actorId, title:config.title, goal:config.goal, workspace:config.workspace,
    mandate:{ scope:config.workspace, allowedTools:['read','shell','write'], maxModelCalls:1, concurrency:1, modelRoute },
  })
  const owner = store.owner(goal.id).sessionId
  const task = store.createTask(goal.id,owner,{
    title:config.title, kind:'execution', objective:config.goal, rationale:'Architecture comparison',
    executor:role, reviewer:{...role, role:'reviewer', instruction:'not dispatched in A1', skills:['independent-review']},
    attemptBudget:1, metrics:['Artifact satisfies the production brief'],
  })
  const attempt = store.claimExecutor(goal.id,task.taskId)
  store.rememberChat(attempt.attemptId,config.sessionId)
  registerLongTermTools({ tools:{ register(tool) { if (tool.name === 'longterm_submit') ctx.tools.register(tool) } } },config)
}
