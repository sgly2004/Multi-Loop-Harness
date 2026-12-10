import { registerLongTermTools } from '../../longterm/src/tools.ts'
import { apply as applyLongTerm, type LongTermConfig } from '../../longterm/src/host.ts'
import { apply as applyContext } from '../../context/src/index.ts'
import { apply as applyMemory } from '../../memory/src/index.ts'
import { apply as applySecretary } from '../../super-agent/src/index.ts'
import { registerSurface } from './surface.ts'

export const name = '@local/dsh-wayfinder'
export const inject = [
  'connection', 'tools', 'jobs', 'schedule', 'sessionController', 'agents', 'sessions', 'subagents', 'systemPrompt',
  'pluginManager', 'deepseekAccount', 'workspaceRegistry', 'sessionTitle', 'sessionPersistence', 'llm', 'agentPresets', 'attachments',
]

export function apply(ctx: { connection: { fetch: { register: (route: unknown) => unknown } }, tools: { register: (tool: unknown) => void } }, config: LongTermConfig | undefined): void {
  const host = ctx as Parameters<typeof applyContext>[0] & Parameters<typeof applyMemory>[0] & Parameters<typeof applySecretary>[0]
  applyContext(host)
  applyMemory(host)
  applySecretary(host)
  applyLongTerm(ctx, config)
  registerLongTermTools(ctx, config)
  registerSurface(ctx as Parameters<typeof registerSurface>[0])
}
