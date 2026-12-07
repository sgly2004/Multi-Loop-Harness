import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apply as applyHost, dispatchGoal, runtime, startRun } from '../../multi-loop-reliability/plugins/longterm/src/host.ts'
import { registerLongTermTools } from '../../multi-loop-reliability/plugins/longterm/src/tools.ts'

export const name = 'e3-native-longterm-host'
export const inject = ['connection', 'tools', 'sessionController', 'agents', 'sessions', 'subagents', 'jobs', 'schedule']
export function apply(ctx: any) {
  const root = process.env.E3_HOST_TRIAL!
  const request = JSON.parse(readFileSync(join(root, 'request.json'), 'utf8'))
  const config = { dataDir: join(root, 'longterm.sqlite'), model: 'bupt/deepseek-v4-flash', maxModelCalls: request.maxCalls ?? 12 }
  try {
    applyHost(ctx, config)
    registerLongTermTools(ctx, config)
    const app = runtime(config)
    const available = { connection: !!ctx.connection, tools: !!ctx.tools, sessionController: !!ctx.sessionController, agents: !!ctx.agents, sessions: !!ctx.sessions, subagents: !!ctx.subagents, jobs: !!ctx.jobs, schedule: !!ctx.schedule }
    const created = app.store.createGoal({ actorId: 'user:e3', title: request.case, goal: request.brief, workspace: request.workspace,
      mandate: { scope: 'experiment workspace', allowedTools: ['read', 'write', 'shell'], maxModelCalls: request.maxCalls ?? 12, concurrency: 1, modelRoute: config.model },
      contract: { version: 1, destination: request.brief, background: '', constraints: '', deliverables: request.artifact, allowedConclusions: '', criteria: [{ id: 'C1', text: `Complete ${request.artifact} according to brief.txt and supplied evidence.` }] },
    })
    if (request.mode === 'A2') {
      // A2 has deterministic setup and no owner model calls or wake notifications.
      app.engine.onTerminal = undefined
      app.store.onBudgetShort = undefined
      app.store.onContractConfirm = undefined
      const criteria = [`Complete ${request.artifact} according to brief.txt and supplied evidence.`]
      const base = { inputRefs: ['workspace'], modelRoute: config.model, acceptanceCriteria: criteria }
      const made = app.store.createTask(created.id, app.store.owner(created.id).sessionId, {
        title: 'Produce requested deliverable', kind: 'execution', objective: request.brief, rationale: 'Fixed executor and independent review',
        metrics: criteria, verificationPlan: 'Independently inspect the requested artifact against the supplied evidence and instructions.',
        executor: { ...base, role: 'executor', instruction: `Read brief.txt and input files. Produce ${request.artifact} in the workspace and formally submit it with longterm_submit.`, skills: ['investigate'], outputContract: { requiredFields: ['result'], requiredArtifacts: [request.artifact] } },
        reviewer: { ...base, role: 'reviewer', instruction: 'Independently review the submitted artifact and call longterm_review. Do not change the deliverable.', skills: ['independent-review'], outputContract: { requiredFields: ['verdict'] } },
      })
      writeFileSync(join(root, 'boot.json'), JSON.stringify({ ok: true, available, goalId: created.id, taskId: made.taskId, mode: request.mode }))
      if (!request.smoke) void dispatchGoal(created.id, app.store.owner(created.id).sessionId).catch(error => writeFileSync(join(root, 'host-error.txt'), String(error)))
    } else {
      writeFileSync(join(root, 'boot.json'), JSON.stringify({ ok: true, available, goalId: created.id, mode: request.mode }))
      if (!request.smoke) startRun(created.id)
    }
  } catch (error) {
    writeFileSync(join(root, 'boot.json'), JSON.stringify({ ok: false, error: String(error) }))
    throw error
  }
}
