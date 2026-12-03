import { registerTools, taskTools } from './plugin.ts'

export const name = 'task'
export const inject = ['tools']

export function apply(ctx: { tools: { register: (tool: unknown) => void } }, config: { dataDir?: string } | undefined): void {
  registerTools(ctx, taskTools, config)
}
