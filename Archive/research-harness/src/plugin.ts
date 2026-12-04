import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { defineTool } from '../../../deepseek-harness/packages/core/tools/lib/index.js'
import { FlowError, openHarness, type Harness } from './index.ts'

let harness: Harness | undefined

export function harnessFrom(config: { dataDir?: string } | undefined): Harness {
  if (harness) return harness
  const dataDir = config?.dataDir || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'research-harness', 'harness.sqlite') : '')
  if (!dataDir) throw new Error('research-harness 需要 config.dataDir，或在隔离的 DSH_HOME 下运行')
  mkdirSync(dirname(dataDir), { recursive: true })
  harness = openHarness(dataDir)
  return harness
}

interface Exec {
  agent?: { id?: string, sessionId?: string }
}

export function registerTools(ctx: { tools: { register: (tool: unknown) => void } }, names: string[], config: { dataDir?: string } | undefined): void {
  const app = harnessFrom(config)
  for (const name of names) {
    const spec = TOOLS.find(item => item.name === name)
    if (!spec) throw new Error(`未知工具 ${name}`)
    ctx.tools.register(defineTool({
      name,
      description: spec.description,
      parameters: {
        payload: { type: 'string', required: true, description: spec.fields },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            code: { type: 'string', required: true },
            body: { type: 'string', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.body }],
      },
      execute(args, exec) {
        try {
          const payload = JSON.parse(args.payload) as Record<string, unknown>
          const actor = actorOf(exec as Exec, payload)
          const value = spec.run(app, actor, payload)
          return Promise.resolve({ code: 'ok', body: JSON.stringify(value) })
        } catch (error) {
          if (error instanceof FlowError) return Promise.resolve({ code: error.code, body: error.message })
          if (error instanceof SyntaxError) return Promise.resolve({ code: 'E_PAYLOAD', body: 'payload 不是 JSON' })
          const message = error instanceof Error ? error.message : String(error)
          if (message.includes('参数')) return Promise.resolve({ code: 'E1', body: `${message}。这是字段类型不对。请按工具说明传字符串或字符串数组，不要把对象或数组直接绑进单个文本字段。` })
          throw error
        }
      },
    }))
  }
}

function actorOf(exec: Exec, payload: Record<string, unknown>): string {
  const sessionId = exec.agent?.id || exec.agent?.sessionId
  if (sessionId) return sessionId
  if (typeof payload.actorSessionId === 'string' && payload.actorSessionId) return payload.actorSessionId
  throw new FlowError('E11', '调用工具的会话不存在')
}

const TOOLS: { name: string, description: string, fields: string, run: (app: Harness, actor: string, payload: Record<string, unknown>) => unknown }[] = [
  { name: 'task_create', description: '创建任务。合同不合格或依赖不存在时返回错误码，不创建。字段类型错误会指出字段名。最小 payload：{"title":"复现基线","type":"Task","objective":"在固定评测上复现分数","motivation":"没有基线就不能比较","criteria":[{"id":"c1","text":"分数落在原报告区间"}]}。asks 是逗号分隔字符串或字符串数组，不要把对象直接放进数据库字段。', fields: 'title,type,objective,motivation,criteria[{id,text,dependsOn}],dependencies,attemptBudget,start,projectId,useCondition,acceptanceTask,asks,purpose,idempotencyKey', run: (app, actor, payload) => app.task.create({ ...payload, actorSessionId: actor } as never) },
  { name: 'task_update', description: '由创建会话修订合同。执行中或验收中的修订先挂起，不替换当前提交。', fields: 'taskId,objective,motivation,criteria', run: (app, actor, payload) => app.task.update({ ...payload, actorSessionId: actor } as never) },
  { name: 'task_start', description: '当前会话领取一个已经允许启动、依赖已完成的任务，并成为执行会话。', fields: 'taskId', run: (app, actor, payload) => app.task.start({ taskId: String(payload.taskId), actorSessionId: actor }) },
  { name: 'task_submit', description: '执行会话提交这一轮产物。提交后冻结，验收只看这一版。artifacts 必须是字符串数组。', fields: 'taskId,roundGeneration,artifacts:string[],evidence,summary,findings,limitations,unresolved,resourceUsage。最小示例：{"taskId":"T-0001","roundGeneration":1,"artifacts":["artifact://log.json"],"summary":"这一轮交付了什么"}', run: (app, actor, payload) => app.task.submit({ ...payload, actorSessionId: actor } as never) },
  { name: 'task_review', description: '另一个会话验收当前提交。验收会话只核对交付，不要调用 bash、grep 或读仓库来猜参数。通过只表示交付有效。evidence 是对这一条验收标准的文字说明，不是证据编号。verdict 大小写都可以，会存成 PASS、REVISE 或 BLOCKED。科研验收任务还要给 scientificResult：pass、insufficient 或 negated。最小 payload：{"taskId":"T-0001","submissionId":"S-0001","verdict":"PASS","checks":[{"criterionId":"c1","verdict":"PASS","evidence":"打开了官方页，标题与条目一致"}]}。', fields: 'taskId,submissionId,checks[{criterionId,verdict,evidence,finding,method}],verdict,overrideReason,scientificResult', run: (app, actor, payload) => app.task.review({ ...payload, actorSessionId: actor } as never) },
  { name: 'task_control', description: '创建会话或项目规划暂停、恢复、取消或重开任务。执行会话和验收会话不能调用。', fields: 'taskId,action,reason', run: (app, actor, payload) => app.task.control({ taskId: String(payload.taskId), actorSessionId: actor, action: payload.action as 'pause', reason: String(payload.reason ?? ''), role: 'wayfinder' }) },
  { name: 'task_get', description: '读取任务、当前合同和执行上下文。', fields: 'taskId', run: (app, _actor, payload) => app.task.get(String(payload.taskId)) },
  { name: 'task_list', description: '按项目、状态或类型列出任务。', fields: 'projectId,status,type', run: (app, _actor, payload) => app.task.list(payload as never) },
  { name: 'task_grant_start', description: '设置启动许可。依赖完成也不会自动开工。', fields: 'taskId,allowed', run: (app, _actor, payload) => app.task.grantStart(String(payload.taskId), Boolean(payload.allowed)) },
  { name: 'task_register_skill', description: '给任务类型登记执行技能。', fields: 'type,skill', run: (app, _actor, payload) => app.task.registerSkill(String(payload.type), String(payload.skill)) },
  { name: 'task_register_validator', description: '登记确定性验证器。', fields: 'name,type,criterionId', run: (app, _actor, payload) => app.task.registerValidator(payload as never) },
  { name: 'task_run_validators', description: '对一版提交运行已登记的验证器，不直接改验收结论。', fields: 'submissionId', run: (app, _actor, payload) => app.task.runValidators(String(payload.submissionId)) },
  { name: 'task_recover', description: '进程恢复后读回未终态任务。无法定位执行会话的任务进入 failed。', fields: '{}', run: (app) => app.task.recover() },
  { name: 'task_mark_unrecoverable', description: '创建会话确认执行会话无法恢复。', fields: 'taskId', run: (app, actor, payload) => app.task.markUnrecoverable({ taskId: String(payload.taskId), actorSessionId: actor }) },
  { name: 'project_create', description: '创建项目并留下第一版 Map。autoresearch 会初始化科研状态。', fields: 'title,destination,consequences,constraints,outOfScope,completion,profile,budget,domain', run: (app, actor, payload) => app.wayfinder.create({ ...payload, actorSessionId: actor } as never) },
  { name: 'project_context', description: '由规划会话接手一条待处理的规划。执行会话和验收会话调用会被拒绝，不会把规划唤醒认领到自己名下。返回当前 Map 和还没写进去的事件，不包含历史对话。', fields: 'projectId', run: (app, actor, payload) => app.wayfinder.context({ projectId: String(payload.projectId), actorSessionId: actor }) },
  { name: 'project_update', description: '由接手规划的会话改写 Map，并按名字处理任务或提案。旧修订保留。paths 是路径图：字符串表示从现状直达目的地的一条候选；对象用 id、text、from、condition、open 表示分叉和汇合，from 指向其它路径 id，不是时间顺序。', fields: 'projectId,wakeId,understanding,paths,fog,outOfScope,note,decisions,taskActions,createTasks,proposalDispositions,applicability,absorbTaskIds', run: (app, actor, payload) => app.wayfinder.update({ ...payload, actorSessionId: actor } as never) },
  { name: 'project_control', description: '暂停、恢复或取消项目。暂停后不再消费规划，已委托任务不能继续领取。', fields: 'projectId,action,reason', run: (app, _actor, payload) => app.wayfinder.control(payload as never) },
  { name: 'project_submit', description: '按完成条件收束。科研项目创建验收任务；普通项目在所列任务都完成后直接改变状态。', fields: 'projectId', run: (app, actor, payload) => app.wayfinder.submit({ projectId: String(payload.projectId), actorSessionId: actor }) },
  { name: 'project_get', description: '读取项目、当前 Map、决策和结果适用性。', fields: 'projectId', run: (app, _actor, payload) => app.wayfinder.get(String(payload.projectId)) },
  { name: 'project_query', description: '按决策或任务读取项目记录，不改 Map。', fields: 'projectId,decisionId,taskId', run: (app, _actor, payload) => app.wayfinder.query(payload as never) },
  { name: 'project_recover', description: '重启后列出尚未消费的规划，不重放已经写进 Map 的事件。releaseClaim 为 true 时，把尚未消费的规划唤醒交还，清掉误认领的会话，让规划会话可以重新接手。', fields: 'projectId,releaseClaim', run: (app, _actor, payload) => app.wayfinder.recover({ projectId: typeof payload.projectId === 'string' ? payload.projectId : undefined, releaseClaim: payload.releaseClaim === true }) },
  { name: 'research_define', description: '写下科研问题、假设或主张。问题不是假设。', fields: 'projectId,kind,statement,problemId,competing,subclaims', run: (app, _actor, payload) => app.research.define(payload as never) },
  { name: 'research_update', description: '用证据引用更新认识。没有引用会被拒绝。适用性未确认时只登记，不改变对象状态。', fields: 'projectId,ref,summary,effect,directType,directId,indirectType,indirectId,sourceTaskId', run: (app, _actor, payload) => app.research.update(payload as never) },
  { name: 'research_status', description: '读取问题、假设、主张、证据和停滞状态。', fields: 'projectId', run: (app, _actor, payload) => app.research.status(String(payload.projectId)) },
  { name: 'research_query', description: '按问题、假设或主张查询证据历史。', fields: 'projectId,problemId,hypothesisId,claimId', run: (app, _actor, payload) => app.research.query(payload as never) },
  { name: 'research_monitor', description: '计算停滞读数。不创建任务，也没有手动检查按钮。', fields: 'projectId', run: (app, _actor, payload) => app.research.monitor(String(payload.projectId)) },
  { name: 'research_diagnose', description: '短诊断确认是不是停滞。必须写下依据。', fields: 'projectId,stalled,reason', run: (app, actor, payload) => app.research.diagnose({ projectId: String(payload.projectId), actorSessionId: actor, stalled: Boolean(payload.stalled), reason: String(payload.reason ?? '') }) },
  { name: 'research_explore', description: '记录多个探索视角、去重，并把提案交给项目。不创建任务。', fields: 'projectId,initial,explorers[{name,viewpoint,proposals}]', run: (app, actor, payload) => app.research.explore({ ...payload, actorSessionId: actor } as never) },
]

export const taskTools = ['task_create', 'task_update', 'task_start', 'task_submit', 'task_review', 'task_control', 'task_get', 'task_list', 'task_grant_start', 'task_register_skill', 'task_register_validator', 'task_run_validators', 'task_recover', 'task_mark_unrecoverable']
export const projectTools = ['project_create', 'project_context', 'project_update', 'project_control', 'project_submit', 'project_get', 'project_query', 'project_recover']
export const researchTools = ['research_define', 'research_update', 'research_status', 'research_query', 'research_monitor', 'research_diagnose', 'research_explore']
