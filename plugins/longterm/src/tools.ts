import { defineTool } from '../../../deepseek-harness/packages/core/tools/lib/index.js'
import { LoopError } from './errors.ts'
import { runtime, startRun, stopGoal, type LongTermConfig } from './host.ts'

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
    execute(args) {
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
}
