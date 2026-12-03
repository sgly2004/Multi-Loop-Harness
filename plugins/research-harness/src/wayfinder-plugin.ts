import { projectTools, registerTools } from './plugin.ts'

export const name = 'wayfinder'
export const inject = ['tools']

export function apply(ctx: { tools: { register: (tool: unknown) => void } }, config: { dataDir?: string } | undefined): void {
  registerTools(ctx, projectTools, config)
}
