import { registerTools, researchTools } from './plugin.ts'

export const name = 'autoresearch'
export const inject = ['tools']

export function apply(ctx: { tools: { register: (tool: unknown) => void } }, config: { dataDir?: string } | undefined): void {
  registerTools(ctx, researchTools, config)
}
