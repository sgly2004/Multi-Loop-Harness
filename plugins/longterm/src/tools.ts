import { defineTool } from '../../../deepseek-harness/packages/core/tools/lib/index.js'
import { registerContextTools } from '../../context/src/index.ts'
import { registerMemoryTools } from '../../memory/src/index.ts'
import { registerSecretaryTools } from '../../super-agent/src/index.ts'
import { LoopError } from './errors.ts'
import { arm, dispatchGoal, runtime, startRun, stopGoal, type LongTermConfig } from './host.ts'
import { LongTermStore, normalizeMetrics, type GoalMap, type RoleSpec } from './store.ts'

interface ToolHost {
  tools: { register: (tool: unknown) => void }
}

export function registerLongTermTools(ctx: ToolHost, config: LongTermConfig | undefined): void {
  const app = runtime(config)
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  ctx.tools.register(defineTool({
    name: 'longterm_get',
    description: '读取一个 Long term 目标的地图、frontier、任务合同、尝试和验收。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute(args, exec) {
      const session = (exec as { agent?: { id?: string } }).agent?.id
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      try {
        app.store.assertOwner(String(args.id), session)
      } catch (error) {
        return Promise.resolve({ code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) })
      }
      return Promise.resolve(app.store.view(String(args.id)))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_run',
    description: '启动已经创建的 Long term 目标。用户授权之后由宿主自己调度，不需要逐步确认。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute(args) {
      startRun(String(args.id))
      return Promise.resolve({ id: args.id, started: true })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_stop',
    description: '停止一个 Long term 目标。停止之后旧提交不能再派发。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute(args, exec) {
      const session = (exec as { agent?: { id?: string } }).agent?.id
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      try {
        stopGoal(String(args.id), session)
        return Promise.resolve({ id: args.id, status: 'cancelled' })
      } catch (error) {
        return Promise.resolve({ code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  const caller = (exec: { agent?: { id?: string } }) => exec.agent?.id
  const guard = async (exec: { agent?: { id?: string } }, id: string, run: (session: string) => Promise<unknown> | unknown) => {
    const session = caller(exec)
    if (!session) return { code: 'AUTH', error: '没有会话' }
    try {
      app.store.assertOwner(id, session)
      return await run(session)
    } catch (error) {
      return { code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) }
    }
  }
  ctx.tools.register(defineTool({
    name: 'longterm_state',
    description: '读取这个目标此刻的地图、任务、事件、预算和等待。不要沿用历史消息里的旧状态。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), () => app.store.view(String(args.id))),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_map',
    description: '更新路线地图。只提交这次要改的字段。内容没有变化时不会产生新修订。',
    parameters: { id: { type: 'string', required: true }, patch: { type: 'object', required: true, additionalProperties: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      const patch = { ...(args.patch as Partial<GoalMap>) }
      if ('links' in (args.patch as object)) throw new LoopError('CONTRACT', '路线关系用 longterm_relate 建立、修改或删除，不要写进地图补丁')
      return { updated: app.store.updateMap(String(args.id), patch, session) }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_create_task',
    description: '创建一个任务。执行者和验收者必须使用目标授权的模型、技能和输出合同。',
    parameters: {
      id: { type: 'string', required: true }, title: { type: 'string', required: true }, objective: { type: 'string', required: true },
      rationale: { type: 'string', required: true },
      executor: { type: 'object', required: true, additionalProperties: true },
      reviewer: { type: 'object', required: true, additionalProperties: true },
      dependsOn: { type: 'array' }, kind: { type: 'string' },
      metrics: { type: 'array', required: true },
      verificationPlan: { type: 'string', required: true },
    },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      const metrics = normalizeMetrics(args.metrics)
      if (!metrics.length || metrics.some(item => typeof item === 'string' ? !item.trim() : item == null)) throw new LoopError('CONTRACT', '创建任务必须给出同一份验收指标 metrics')
      if (typeof args.verificationPlan !== 'string') throw new LoopError('CONTRACT', '必须明确写出 verificationPlan，没有单独验收方案时传空字符串')
      return app.store.createTask(String(args.id), session, {
        title: String(args.title),
        kind: args.kind === 'execution' ? 'execution' : 'decision',
        objective: String(args.objective),
        rationale: String(args.rationale),
        dependsOn: Array.isArray(args.dependsOn) ? args.dependsOn.map(String) : [],
        metrics,
        verificationPlan: args.verificationPlan,
        executor: args.executor as RoleSpec,
        reviewer: args.reviewer as RoleSpec,
        idempotencyKey: String(args.title),
      })
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_relate',
    description: '建立、修改或删除两个任务之间的路线关系。blocks 为 true 才是执行依赖；为 false 只记录认识来源，不挡住任务。',
    parameters: {
      id: { type: 'string', required: true }, from: { type: 'string', required: true }, to: { type: 'string', required: true },
      reason: { type: 'string' }, blocks: { type: 'boolean' }, remove: { type: 'boolean' },
    },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      const goalId = String(args.id)
      const fromId = resolveTask(app.store, goalId, String(args.from))
      const toId = resolveTask(app.store, goalId, String(args.to))
      app.store.linkRoute(goalId, session, fromId, toId, String(args.reason ?? ''), args.blocks === true, args.remove === true)
      return { from: fromId, to: toId, blocks: args.blocks === true, removed: args.remove === true }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_confirm_contract',
    description: '确认一个任务唯一的验收指标和验收方案。旧任务两套指标不一致时，先确认再继续验收。',
    parameters: {
      id: { type: 'string', required: true }, taskId: { type: 'string', required: true },
      metrics: { type: 'array', required: true }, verificationPlan: { type: 'string', required: true },
    },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      const metrics = normalizeMetrics(args.metrics)
      app.store.confirmContract(String(args.id), session, String(args.taskId), metrics, String(args.verificationPlan))
      return { confirmed: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_cancel_task',
    description: '取消一个尚未结束的任务。',
    parameters: { id: { type: 'string', required: true }, taskId: { type: 'string', required: true }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      app.store.cancelTask(String(args.id), session, String(args.taskId), String(args.reason))
      return { cancelled: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_replace_dependency',
    description: '改一个任务未来要依赖的上游。已经验收的旧交付不会因此重新变成有效依据。',
    parameters: { id: { type: 'string', required: true }, taskId: { type: 'string', required: true }, remove: { type: 'array' }, add: { type: 'array' }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      app.store.replaceDependency(String(args.id), session, String(args.taskId), (args.remove as string[] | undefined) ?? [], (args.add as string[] | undefined) ?? [], String(args.reason))
      return { updated: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_dispatch',
    description: '派出当前依赖已满足的任务。调用后立即返回，每个任务自己执行并验收，结束后另起消息通知。',
    parameters: { id: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => dispatchGoal(String(args.id), session)),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_wait',
    description: '登记一次未来的原生日程并结束本回合。已有未到期的等待时不会推迟时间。不要再调用 wait_agent。',
    parameters: { id: { type: 'string', required: true }, minutes: { type: 'number', required: true }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), () => {
      const minutes = Number(args.minutes)
      const wait = app.store.setWait(String(args.id), { at: app.store.now() + minutes * 60_000, reason: String(args.reason), fired: false })
      if (!wait.unchanged) arm(String(args.id))
      return { waiting: true, minutes, unchanged: wait.unchanged, yield: true }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_milestone',
    description: '记录或达成一个里程碑，并送进当前会话。',
    parameters: { id: { type: 'string', required: true }, title: { type: 'string', required: true }, objective: { type: 'string', required: true }, body: { type: 'string', required: true }, criteria: { type: 'string' }, taskIds: { type: 'array' }, milestoneId: { type: 'string' }, status: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), () => app.store.milestone(String(args.id), {
      title: String(args.title), objective: String(args.objective), criteria: String(args.criteria ?? ''), body: String(args.body), taskIds: Array.isArray(args.taskIds) ? args.taskIds.map(String) : [],
      status: args.status === 'planned' || args.status === 'superseded' || args.status === 'cancelled' ? args.status : 'reached',
      milestoneId: args.milestoneId ? String(args.milestoneId) : undefined,
    })),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_evaluate',
    description: '对一个已经结束的任务写下最终评价。',
    parameters: { id: { type: 'string', required: true }, taskId: { type: 'string', required: true }, outcome: { type: 'string', required: true }, contribution: { type: 'string', required: true }, issues: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      app.store.evaluate(String(args.id), session, { taskId: String(args.taskId), outcome: String(args.outcome), contribution: String(args.contribution), issues: String(args.issues ?? '') })
      return { evaluated: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_finish',
    description: '结束目标。完成后不能再派发任务。',
    parameters: { id: { type: 'string', required: true }, status: { type: 'string', required: true }, report: { type: 'string', required: true }, reason: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, String(args.id), session => {
      app.store.finishGoal(String(args.id), session, String(args.status), String(args.report), args.reason ? String(args.reason) : undefined)
      return { status: args.status }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_submit',
    description: '执行者提交当前任务的正式结果。只有正在执行的会话可以调用。产物由文件工具写进工作区，提交里只给路径，不要把文件正文放进参数。',
    parameters: {
      summary: { type: 'string', required: true },
      fields: { type: 'object', required: true, additionalProperties: true },
      artifacts: { type: 'object', additionalProperties: true },
    },
    output,
    execute(args, exec) {
      const session = caller(exec)
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      // The program fills in the task, the session, the contract version and
      // the artifact hashes. The model only states the result and the paths.
      const body = {
        summary: String(args.summary ?? ''),
        fields: (args.fields ?? {}) as Record<string, unknown>,
        artifacts: (args.artifacts ?? {}) as Record<string, string>,
      }
      try { return Promise.resolve(app.store.submitFromCaller(session, body)) }
      catch (error) { return Promise.resolve({ code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) }) }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_review',
    description: '验收者提交 PASS、REVISE 或 REJECT。执行者不能调用。',
    parameters: { verdict: { type: 'string', required: true }, defects: { type: 'array' }, evidence: { type: 'array' }, verification: { type: 'array' }, score: { type: 'number' } },
    output,
    execute(args, exec) {
      const session = caller(exec)
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      const verdict = args.verdict === 'PASS' || args.verdict === 'REVISE' || args.verdict === 'REJECT' ? args.verdict : undefined
      if (!verdict) return Promise.resolve({ code: 'CONTRACT', error: '结论必须是 PASS、REVISE 或 REJECT' })
      try {
        return Promise.resolve(app.store.reviewFromCaller(session, {
          verdict, score: typeof args.score === 'number' ? args.score : undefined,
          defects: Array.isArray(args.defects) ? args.defects.map(String) : [],
          evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
          verification: Array.isArray(args.verification) ? args.verification : [],
        }))
      } catch (error) {
        return Promise.resolve({ code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  registerContextTools(ctx, defineTool)
  registerMemoryTools(ctx, defineTool)
  registerSecretaryTools(ctx, defineTool)
}

function resolveTask(store: LongTermStore, goalId: string, token: string): string {
  const tasks = store.tasks(goalId)
  const local = tasks.find(task => task.id === token || task.identifier === token || task.title === token)
  if (local) return local.id
  try {
    const meta = store.meta(token)
    if (String(meta['long_term_id']) !== goalId) throw new LoopError('AUTH', '不能把别的目标的任务接进这条路线')
  } catch (error) {
    if (error instanceof LoopError && error.code === 'AUTH') throw error
  }
  throw new LoopError('DEP', `找不到路线节点 ${token}`)
}
