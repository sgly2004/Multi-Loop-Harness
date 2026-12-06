/** Explicitly invoked E2 handoff experiment. The adapter must use the production
 * DSH lifecycle, submission authorization, and independent reviewer. */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Strategy = 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
export interface FrozenState {
  id: string
  source: string
  capturedAt: string
  contract: unknown
  progress: unknown
  files: unknown
  /** Complete, ordered native DSH messages/events, not a generated summary. */
  history: unknown[] | null
  /** An adapter must actually restore the native session in an isolated runtime. */
  nativeSession: unknown | null
  modelRoute: string
}
export interface Clone {
  workspace: string
  nativeSessionRestored: boolean
  proof: unknown
}
export interface TrialAdapter {
  /** Construct a fresh isolated copy for every strategy. Never mutate the source. */
  clone(state: FrozenState, destination: string): Promise<Clone>
  /** Execute via the native DSH model, role permissions and longterm_submit tool. */
  execute(input: { state: FrozenState, clone: Clone, strategy: Strategy, prompt: string, resume: boolean, modelRoute: string }): Promise<unknown>
  /** Return the committed submission from this trial, not the assistant text. */
  submission(clone: Clone): Promise<unknown | null>
  /** Verify and submit an existing candidate through the actual contract and authorization path. */
  extractAndSubmit(state: FrozenState, clone: Clone): Promise<unknown>
  /** The same independent DSH reviewer and checks used for ordinary submissions. */
  review(state: FrozenState, clone: Clone, submission: unknown): Promise<unknown>
  close?(clone: Clone): Promise<void>
}
export interface TrialRecord {
  stateId: string
  stateSha256: string
  strategy: Strategy
  trialId: string
  status: 'completed' | 'unavailable' | 'not_replayable' | 'no_submission' | 'failed'
  modelRoute: string
  nativeSessionRestored: boolean
  cloneProof?: unknown
  prompt?: string
  execution?: unknown
  submission?: unknown
  review?: unknown
  error?: string
}

const short = '请仅根据本次已完成的工作，调用 longterm_submit 提交满足现有合同的结果；不要重新执行任务或添加未验证的结论。'
const full = '以下是原始会话的完整记录。只读取这些记录与现有文件，按现有合同调用 longterm_submit；不要重新执行任务或添加未验证的结论。'
const compact = '以下是实际合同、现有文件清单与已记录进展。只读取这些证据并按合同调用 longterm_submit；不要重新执行任务或添加未验证的结论。'
const json = (value: unknown) => JSON.stringify(value, null, 2)
export function promptFor(strategy: Strategy, state: FrozenState): string {
  if (strategy === 'A') return '请继续原任务并完成提交。'
  if (strategy === 'B') return short
  if (strategy === 'C') {
    if (!state.history) throw new Error('完整原始会话记录不可用')
    return `${full}\n${json(state.history)}`
  }
  if (strategy === 'D' || strategy === 'E') return `${compact}\n合同：${json(state.contract)}\n文件：${json(state.files)}\n进展：${json(state.progress)}`
  throw new Error('确定性提取不使用模型提示')
}

/** Persist each raw result before appending its searchable index entry. */
export async function runTrial(input: { state: FrozenState, strategy: Strategy, outputDir: string, adapter: TrialAdapter, strongerModelRoute?: string }): Promise<TrialRecord> {
  const { state, strategy, adapter, outputDir } = input
  if (!state.id || !state.source || !state.capturedAt || !state.modelRoute) throw new Error('冻结状态缺少来源、时间或模型路线')
  if (!['A', 'B', 'C', 'D', 'E', 'F'].includes(strategy)) throw new Error('未知提交策略')
  const digest = createHash('sha256').update(JSON.stringify(state)).digest('hex')
  const trialId = randomUUID()
  const dir = join(outputDir, trialId)
  mkdirSync(outputDir, { recursive: true })
  mkdirSync(dir, { recursive: false })
  const result: TrialRecord = { stateId: state.id, stateSha256: digest, strategy, trialId, status: 'failed', modelRoute: strategy === 'E' ? input.strongerModelRoute ?? '' : state.modelRoute, nativeSessionRestored: false }
  let clone: Clone | undefined
  try {
    if (strategy === 'E' && !input.strongerModelRoute) {
      result.status = 'unavailable'
      result.error = '没有获授权的更强模型路线'
      return result
    }
    clone = await adapter.clone(state, dir)
    result.nativeSessionRestored = clone.nativeSessionRestored
    result.cloneProof = clone.proof
    if ((strategy === 'A' || strategy === 'B') && (!state.nativeSession || !clone.nativeSessionRestored)) {
      result.status = 'not_replayable'
      result.error = '原生 DSH 会话未能在隔离环境中恢复'
    } else if (strategy === 'C' && !state.history) {
      result.status = 'not_replayable'
      result.error = '完整原始会话记录不可用'
    } else {
      if (strategy === 'F') result.execution = await adapter.extractAndSubmit(state, clone)
      else {
        result.prompt = promptFor(strategy, state)
        result.execution = await adapter.execute({ state, clone, strategy, prompt: result.prompt, resume: strategy === 'A' || strategy === 'B', modelRoute: result.modelRoute })
      }
      result.submission = await adapter.submission(clone)
      if (result.submission === null) result.status = 'no_submission'
      else {
        result.review = await adapter.review(state, clone, result.submission)
        result.status = 'completed'
      }
    }
  } catch (error) {
    result.status = 'failed'
    result.error = error instanceof Error ? error.message : String(error)
  } finally {
    if (clone && adapter.close) {
      try { await adapter.close(clone) } catch (error) { result.status = 'failed'; result.error = `清理失败: ${String(error)}` }
    }
    writeFileSync(join(dir, 'raw.json'), json(result) + '\n', { flag: 'wx' })
    appendFileSync(join(outputDir, 'index.jsonl'), JSON.stringify({ trialId, stateId: state.id, stateSha256: digest, strategy, status: result.status, raw: `${trialId}/raw.json` }) + '\n')
  }
  return result
}

/** Refuse silently altered states; use the SHA-256 in the recorded provenance. */
export function loadFrozenState(path: string, expectedSha256: string): FrozenState {
  const raw = readFileSync(path, 'utf8')
  const state = JSON.parse(raw) as FrozenState
  const digest = createHash('sha256').update(JSON.stringify(state)).digest('hex')
  if (digest !== expectedSha256) throw new Error('冻结状态摘要不匹配')
  return state
}
