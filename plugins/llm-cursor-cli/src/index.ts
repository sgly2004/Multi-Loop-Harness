/** Register the cursor-cli provider route on the DSH LLM seam. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import { CursorCliAdapter } from './adapter.ts'
import { Config, resolveOptions } from './config.ts'

export const name = 'llm-cursor-cli'
export const inject = ['llm']
export { Config, resolveOptions, DEFAULT_MODELS } from './config.ts'
export { CursorCliAdapter } from './adapter.ts'
export {
  decideResume,
  hashPrefix,
  parseToolCalls,
  wrapReplayState,
  readReplayState,
} from './protocol.ts'

export function apply(ctx: Context, config: Config): void {
  const adapter = new CursorCliAdapter(() => resolveOptions(config))
  ctx.effect(() => ctx.llm.registerAdapter(['cursor-cli'], adapter))
}
