import { registerLongTermTools } from '../../longterm/src/tools.ts'
import { apply as applyLongTerm, type LongTermConfig } from '../../longterm/src/host.ts'

export const name = '@local/dsh-wayfinder'
export const inject = ['connection', 'tools', 'jobs', 'schedule', 'sessionController', 'agents', 'sessions', 'subagents']

export function apply(ctx: { connection: { fetch: { register: (route: unknown) => unknown } }, tools: { register: (tool: unknown) => void } }, config: LongTermConfig | undefined): void {
  applyLongTerm(ctx, config)
  registerLongTermTools(ctx, config)
}
