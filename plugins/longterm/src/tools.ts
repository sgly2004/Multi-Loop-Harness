import { createHash } from 'node:crypto'
import { defineTool } from '../../toolkit/src/define-tool.ts'
import { registerContextTools } from '../../context/src/index.ts'
import { registerMemoryTools } from '../../memory/src/index.ts'
import { registerSecretaryTools } from '../../super-agent/src/index.ts'
import { LoopError } from './errors.ts'
import { arm, dispatchGoal, runtime, startRun, stopGoal, type LongTermConfig } from './host.ts'
import { LongTermStore, normalizeMetrics, type GoalMap, type RoleInput } from './store.ts'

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
  const goalId = (args: { id?: unknown }, exec: { agent?: { id?: string } }): string => {
    if (typeof args.id === 'string' && args.id) return args.id
    const session = caller(exec)
    const row = session && app.store.db.prepare('SELECT id FROM lt_goals WHERE dsh_session_id = ? OR owner_session_id = ?').get(session, session) as { id: string } | undefined
    return row?.id ?? ''
  }
  const guard = async (exec: { agent?: { id?: string } }, id: string, run: (session: string) => Promise<unknown> | unknown) => {
    const session = caller(exec)
    if (!session || !id) return { code: 'AUTH', error: '没有绑定的 Owner 目标或会话' }
    try {
      app.store.assertOwner(id, session)
      return await run(session)
    } catch (error) {
      return { code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) }
    }
  }
  ctx.tools.register(defineTool({
    name: 'longterm_get',
    description: '按需读取目标详情，或指定 taskId 读取单个任务的提交、验收和证据。',
    parameters: { id: { type: 'string' }, taskId: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), () => {
      const id = goalId(args, exec)
      return args.taskId ? app.store.inspectTask(id, String(args.taskId)) : app.store.view(id)
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_map',
    description: '更新路线地图。只提交这次要改的字段。内容没有变化时不会产生新修订。',
    parameters: { id: { type: 'string' }, patch: { type: 'object', required: true, additionalProperties: true } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      const patch = { ...(args.patch as Partial<GoalMap>) }
      if ('links' in (args.patch as object)) throw new LoopError('CONTRACT', '路线关系用 longterm_relate 建立、修改或删除，不要写进地图补丁')
      return { updated: app.store.updateMap(goalId(args, exec), patch, session) }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_create_task',
    description: '创建一个任务。目标必填，可按任务需要自定义共享验收指标、执行者和验收者。',
    parameters: {
      id: { type: 'string' }, title: { type: 'string', required: true }, objective: { type: 'string', required: true },
      rationale: { type: 'string' },
      executor: { type: 'object', additionalProperties: true },
      reviewer: { type: 'object', additionalProperties: true },
      dependsOn: { type: 'array' }, kind: { type: 'string' },
      metrics: { type: 'array', description: '任务验收指标。需要指定观测方式时可用对象，其中 text 是指标正文，requiresObservation 是观测类型，例如 audio。' },
      verificationPlan: { type: 'string' },
    },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      const id = goalId(args, exec)
      const input: Parameters<LongTermStore['createTask']>[2] = {
        title: String(args.title),
        kind: args.kind === 'execution' ? 'execution' : 'decision',
        objective: String(args.objective),
        rationale: String(args.rationale ?? ''),
        dependsOn: Array.isArray(args.dependsOn) ? args.dependsOn.map(String) : [],
        ...(Array.isArray(args.metrics) ? { metrics: normalizeMetrics(args.metrics) } : {}),
        ...(typeof args.verificationPlan === 'string' ? { verificationPlan: args.verificationPlan } : {}),
        ...(args.executor ? { executor: args.executor as RoleInput } : {}),
        ...(args.reviewer ? { reviewer: args.reviewer as RoleInput } : {}),
      }
      return app.store.createTask(id, session, { ...input, idempotencyKey: creationKey(input) })
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_relate',
    description: '建立、修改或删除两个任务之间的路线关系。blocks 为 true 才是执行依赖；为 false 只记录认识来源，不挡住任务。',
    parameters: {
      id: { type: 'string' }, from: { type: 'string', required: true }, to: { type: 'string', required: true },
      reason: { type: 'string' }, blocks: { type: 'boolean' }, remove: { type: 'boolean' },
    },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      const id = goalId(args, exec)
      const fromId = resolveTask(app.store, id, String(args.from))
      const toId = resolveTask(app.store, id, String(args.to))
      app.store.linkRoute(id, session, fromId, toId, String(args.reason ?? ''), args.blocks === true, args.remove === true)
      return { from: fromId, to: toId, blocks: args.blocks === true, removed: args.remove === true }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_confirm_contract',
    description: '确认一个任务唯一的验收指标和验收方案。旧任务两套指标不一致时，先确认再继续验收。',
    parameters: {
      id: { type: 'string' }, taskId: { type: 'string', required: true },
      metrics: { type: 'array', required: true }, verificationPlan: { type: 'string', required: true },
    },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      const metrics = normalizeMetrics(args.metrics)
      app.store.confirmContract(goalId(args, exec), session, String(args.taskId), metrics, String(args.verificationPlan))
      return { confirmed: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_cancel_task',
    description: '取消一个尚未结束的任务。',
    parameters: { id: { type: 'string' }, taskId: { type: 'string', required: true }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      app.store.cancelTask(goalId(args, exec), session, String(args.taskId), String(args.reason))
      return { cancelled: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_replace_dependency',
    description: '改一个任务未来要依赖的上游。已经验收的旧交付不会因此重新变成有效依据。',
    parameters: { id: { type: 'string' }, taskId: { type: 'string', required: true }, remove: { type: 'array' }, add: { type: 'array' }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      app.store.replaceDependency(goalId(args, exec), session, String(args.taskId), (args.remove as string[] | undefined) ?? [], (args.add as string[] | undefined) ?? [], String(args.reason))
      return { updated: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_dispatch',
    description: '派出当前依赖已满足的任务。调用后立即返回，每个任务自己执行并验收，结束后另起消息通知。',
    parameters: { id: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => dispatchGoal(goalId(args, exec), session)),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_wait',
    description: '登记一次未来的原生日程并结束本回合。已有未到期的等待时不会推迟时间。不要再调用 wait_agent。',
    parameters: { id: { type: 'string' }, minutes: { type: 'number', required: true }, reason: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), () => {
      const minutes = Number(args.minutes)
      if (!Number.isFinite(minutes) || minutes <= 0) throw new LoopError('CONTRACT', '等待时间须为正数')
      const wait = app.store.setWait(goalId(args, exec), { at: app.store.now() + minutes * 60_000, reason: String(args.reason), fired: false })
      if (!wait.unchanged) arm(goalId(args, exec))
      return { waiting: true, minutes, unchanged: wait.unchanged, yield: true }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_milestone',
    description: '记录或达成一个里程碑，并送进当前会话。',
    parameters: { id: { type: 'string' }, title: { type: 'string', required: true }, objective: { type: 'string', required: true }, body: { type: 'string', required: true }, criteria: { type: 'string' }, taskIds: { type: 'array' }, milestoneId: { type: 'string' }, status: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), () => app.store.milestone(goalId(args, exec), {
      title: String(args.title), objective: String(args.objective), criteria: String(args.criteria ?? ''), body: String(args.body), taskIds: Array.isArray(args.taskIds) ? args.taskIds.map(String) : [],
      status: args.status === 'planned' || args.status === 'superseded' || args.status === 'cancelled' ? args.status : 'reached',
      milestoneId: args.milestoneId ? String(args.milestoneId) : undefined,
    })),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_evaluate',
    description: '对一个已经结束的任务写下最终评价。',
    parameters: { id: { type: 'string' }, taskId: { type: 'string', required: true }, outcome: { type: 'string', required: true }, contribution: { type: 'string', required: true }, issues: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      app.store.evaluate(goalId(args, exec), session, { taskId: String(args.taskId), outcome: String(args.outcome), contribution: String(args.contribution), issues: String(args.issues ?? '') })
      return { evaluated: args.taskId }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_finish',
    description: '结束目标。完成后不能再派发任务。',
    parameters: { id: { type: 'string' }, status: { type: 'string', required: true }, report: { type: 'string', required: true }, reason: { type: 'string' } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), session => {
      app.store.finishGoal(goalId(args, exec), session, String(args.status), String(args.report), args.reason ? String(args.reason) : undefined)
      return { status: args.status }
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_submit',
    description: '执行者提交当前任务的正式结果。只有正在执行的会话可以调用。产物由文件工具写进工作区，提交里只给路径，不要把文件正文放进参数。',
    parameters: {
      summary: { type: 'string', required: true },
      fields: { type: 'object', additionalProperties: true },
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
    name: 'longterm_retry_review',
    description: '资源补齐后由 Owner 恢复已阻塞的验收，复用原提交，不重做执行。',
    parameters: { id: { type: 'string' }, taskId: { type: 'string', required: true } },
    output,
    execute: (args, exec) => guard(exec, goalId(args, exec), async session => {
      const id = goalId(args, exec)
      app.store.retryBlockedReview(id, String(args.taskId), session)
      return dispatchGoal(id, session)
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_observe',
    description: '独立验收时只读观察提交。kind=field 时 artifact 必须是提交 fields 中的字段名（例如 {"artifact":"result","kind":"field"}），不是 submission.json；text 返回绑定产物指定行；media 只返回媒体元数据，不能证明视听内容质量。',
    parameters: { artifact: { type: 'string', required: true, description: 'field 使用提交 fields 的字段名；其他类型使用提交时绑定的合同产物名。' }, kind: { type: 'string', required: true, description: 'field、text、syntax 或 media' }, startLine: { type: 'number' }, lineCount: { type: 'number' } },
    output,
    execute(args, exec) {
      const session = caller(exec)
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      if (args.kind !== 'text' && args.kind !== 'media' && args.kind !== 'field' && args.kind !== 'syntax') return Promise.resolve({ code: 'CONTRACT', error: '未知观察类型' })
      try { return Promise.resolve(app.store.observeFromCaller(session, String(args.artifact), args.kind, typeof args.startLine === 'number' ? args.startLine : 1, typeof args.lineCount === 'number' ? args.lineCount : 100)) }
      catch (error) { return Promise.resolve({ code: error instanceof LoopError ? error.code : String(error).includes('CAPABILITY_UNAVAILABLE') ? 'CAPABILITY_UNAVAILABLE' : 'ERROR', error: error instanceof Error ? error.message : String(error) }) }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'longterm_review',
    description: '验收者提交 PASS、REVISE、REJECT 或能力不足时的 BLOCKED。执行者不能调用。',
    parameters: { verdict: { type: 'string', required: true }, defects: { type: 'array', items: { type: 'string' } }, evidence: { type: 'array', items: { type: 'string' } }, verification: { type: 'array' }, score: { type: 'number' } },
    output,
    execute(args, exec) {
      const session = caller(exec)
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      const verdict = args.verdict === 'PASS' || args.verdict === 'REVISE' || args.verdict === 'REJECT' || args.verdict === 'BLOCKED' ? args.verdict : undefined
      if (!verdict) return Promise.resolve({ code: 'CONTRACT', error: '结论必须是 PASS、REVISE、REJECT 或 BLOCKED' })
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
  ctx.tools.register(defineTool({
    name: 'longterm_verify',
    description: '独立验收时运行一条验证命令，例如测试套件或数据复算。命令在提交产物的工作区副本上执行，不经过 shell，也不会改动被验收的产物；结果作为与本次提交绑定的观测记录下来。缺少这条能力时不要凭猜测给 PASS。',
    parameters: {
      command: { type: 'array', items: { type: 'string' }, required: true, description: '参数数组，第一个是程序名。不使用 shell 语法。' },
      timeoutMs: { type: 'number' },
    },
    output,
    execute(args, exec) {
      const session = caller(exec)
      if (!session) return Promise.resolve({ code: 'AUTH', error: '没有会话' })
      const command = Array.isArray(args.command) ? args.command.map(String) : []
      if (!command.length || command.length > 32 || command.some(part => !part || part.includes('\0'))) {
        return Promise.resolve({ code: 'CONTRACT', error: '验证命令必须是非空的参数数组' })
      }
      try {
        return app.store.verifyFromCaller(session, command, typeof args.timeoutMs === 'number' ? args.timeoutMs : 60_000)
      } catch (error) {
        return Promise.resolve({ code: error instanceof LoopError ? error.code : 'ERROR', error: error instanceof Error ? error.message : String(error) })
      }
    },
  }))
  registerContextTools(ctx, defineTool)
  registerMemoryTools(ctx, defineTool)
  registerSecretaryTools(ctx, defineTool)
}

/**
 * The key that makes a retried create_task idempotent.
 *
 * The title alone is not an identity: two different tasks may share a title,
 * and keying on it silently handed back the first task for the second one. The
 * whole creation intent is hashed instead, so an identical retry still
 * deduplicates while a different task gets its own row.
 */
function creationKey(input: unknown): string {
  return createHash('sha256').update(stableStringify(input)).digest('hex').slice(0, 32)
}

/** Serialize with sorted keys so a retry in another key order is still the same intent. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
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
