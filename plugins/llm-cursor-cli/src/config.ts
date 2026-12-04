/** Plugin configuration and the advertised Cursor CLI model catalog. */

import z from '@deepseek-ai/schemastery'

/** One selectable Cursor CLI model. */
export interface CursorCliModelEntry {
  readonly id: string
  readonly name: string
  readonly contextWindow: number
}

/** Default models observed as available on this machine via `agent models`. */
export const DEFAULT_MODELS: readonly CursorCliModelEntry[] = [
  { id: 'composer-2.5', name: 'Composer 2.5', contextWindow: 128000 },
  { id: 'grok-4.7-medium', name: 'Grok 4.7 Medium', contextWindow: 128000 },
  { id: 'composer-2.5-fast', name: 'Composer 2.5 Fast', contextWindow: 128000 },
  { id: 'auto', name: 'Auto', contextWindow: 128000 },
  { id: 'gpt-5.2', name: 'GPT-5.2', contextWindow: 128000 },
  { id: 'gpt-5.3-codex', name: 'Codex 5.3', contextWindow: 128000 },
  { id: 'claude-sonnet-5-thinking-high', name: 'Claude Sonnet 5 Thinking', contextWindow: 200000 },
  { id: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5', contextWindow: 200000 },
  { id: 'claude-opus-5-thinking-high', name: 'Claude Opus 5 Thinking', contextWindow: 200000 },
  { id: 'cursor-grok-4.5-high', name: 'Grok 4.5', contextWindow: 128000 },
  { id: 'grok-4.7-high', name: 'Grok 4.7 High', contextWindow: 128000 },
]

const defaultAgentBin = '/Users/liuqiyuan/.local/bin/agent'
const defaultWorkspace = '/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/cursor-cli-empty'
const defaultDebugLogDir = '/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/llm-cursor-cli-logs'

const ModelEntry = z.object({
  id: z.string(),
  name: z.string().default(''),
  contextWindow: z.number().default(128000),
})

/** Cordis / schemastery plugin config. */
export const Config = z.object({
  agentBin: z.string().default(defaultAgentBin),
  workspace: z.string().default(defaultWorkspace),
  debugLogDir: z.string().default(defaultDebugLogDir),
  discoverModels: z.boolean().default(false),
  requestTimeoutMs: z.number().default(8 * 60 * 1000),
  models: z.array(ModelEntry).default(DEFAULT_MODELS.map((entry) => ({ ...entry }))),
})

export type Config = z.infer<typeof Config>

/** Detached, resolved options used by one adapter generation. */
export interface CursorCliOptions {
  readonly agentBin: string
  readonly workspace: string
  readonly debugLogDir: string
  readonly discoverModels: boolean
  readonly requestTimeoutMs: number
  readonly models: readonly CursorCliModelEntry[]
}

/** Flatten live config into a plain options snapshot. */
export function resolveOptions(config: Config): CursorCliOptions {
  const models = (config.models ?? DEFAULT_MODELS).map((entry) => ({
    id: entry.id,
    name: entry.name && entry.name.length > 0 ? entry.name : entry.id,
    contextWindow: entry.contextWindow > 0 ? entry.contextWindow : 128000,
  }))
  return {
    agentBin: config.agentBin || process.env.CURSOR_AGENT_BIN || defaultAgentBin,
    workspace: config.workspace || defaultWorkspace,
    debugLogDir: config.debugLogDir || defaultDebugLogDir,
    discoverModels: Boolean(config.discoverModels),
    requestTimeoutMs: config.requestTimeoutMs > 0 ? config.requestTimeoutMs : 8 * 60 * 1000,
    models: models.length > 0 ? models : DEFAULT_MODELS,
  }
}
