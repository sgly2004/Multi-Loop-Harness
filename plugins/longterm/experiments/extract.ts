/** F: only submit an existing, exactly verified JSON candidate. The normal store
 * enforces executor identity, epoch, output contract, and artifact evidence. */
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import type { LongTermStore } from '../src/store.ts'

export function extractAndSubmitVerified(input: {
  store: LongTermStore
  taskId: string
  attemptId: string
  sessionId: string
  isolatedWorkspace: string
  candidate: string
  expectedSha256: string
}): ReturnType<LongTermStore['submit']> {
  const root = realpathSync(input.isolatedWorkspace)
  const storedWorkspace = realpathSync(String(input.store.goal(String(input.store.meta(input.taskId)['long_term_id']))['workspace']))
  if (root !== storedWorkspace) throw new Error('实验工作区与任务工作区不一致')
  const path = realpathSync(resolve(root, input.candidate))
  const within = relative(root, path)
  if (!within || within === '..' || within.startsWith('../') || isAbsolute(within)) throw new Error('候选文件不在隔离工作区内')
  const bytes = readFileSync(path)
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (!/^[a-f0-9]{64}$/.test(input.expectedSha256) || actual !== input.expectedSha256) throw new Error('候选文件摘要不匹配')
  const body: unknown = JSON.parse(bytes.toString('utf8'))
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('候选文件不是 JSON 对象')
  return input.store.submit({ taskId: input.taskId, attemptId: input.attemptId, sessionId: input.sessionId, body })
}
