/**
 * The one submission schema.
 *
 * A formal submission carries the semantic result and the artifact paths. Task
 * identity, session, contract version, epoch and artifact hashes are facts the
 * program already knows and fills in itself.
 *
 * Artifact content is never part of a submission. The file tools write the
 * artifact into the workspace; the submission references it by path. Resending
 * the content would duplicate large payloads and let a later call overwrite a
 * frozen delivery.
 */

/** What the model supplies. */
export interface SubmissionBody {
  /** One line describing the result. */
  summary: string
  /** The semantic result values the output contract asks for. */
  fields: Record<string, unknown>
  /** Contract artifact name to the path it was written to. */
  artifacts: Record<string, string>
}

/** The parts of the output contract the schema needs. */
export interface SubmissionContract {
  requiredArtifacts?: string[]
}

/** Facts the program fills in, so the model never has to state them. */
export interface SubmissionFacts {
  taskId: string
  contractVersion: number
  executionEpoch: number
  artifacts: Record<string, { path: string, hash: string }>
}

export interface NormalizedSubmission {
  body: SubmissionBody
  violations: string[]
}

/** What a submission call reports back. */
export interface SubmissionResult {
  submissionId: string
  /** True when the submission was already on record. */
  recovered: boolean
  /** True when the submission was refused and nothing was written. */
  rejected?: boolean
  accepted: boolean
  /** Why the submission was refused. */
  violations: string[]
  /** The facts the program filled in. */
  facts?: SubmissionFacts
}

const RESERVED = new Set(['summary', 'fields', 'artifacts', 'files'])

/**
 * Normalize a submission into the single schema the task loop accepts.
 *
 * Older bodies that put the field values at the top level are still accepted
 * and are stored in the canonical place, so history stays readable without
 * giving new tasks a second format.
 */
export function normalizeSubmissionBody(body: unknown, contract: SubmissionContract = {}): NormalizedSubmission {
  const violations: string[] = []
  const empty: SubmissionBody = { summary: '', fields: {}, artifacts: {} }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { body: empty, violations: ['提交不是对象'] }
  const record = body as Record<string, unknown>
  if ('files' in record) {
    violations.push('提交不要再带 files 正文：用 DSH 文件工具把产物写进工作区，再把产物路径填进 artifacts')
  }
  const summary = typeof record['summary'] === 'string' ? record['summary'].trim() : ''
  const artifactNames = new Set((contract.requiredArtifacts ?? []).filter(name => name !== 'submission.json'))
  const fields: Record<string, unknown> = {}
  const artifacts: Record<string, string> = {}
  const claimed = record['artifacts']
  const explicit = claimed !== null && typeof claimed === 'object' && !Array.isArray(claimed)
    ? claimed as Record<string, unknown>
    : {}
  if (claimed !== undefined && (claimed === null || typeof claimed !== 'object' || Array.isArray(claimed))) {
    violations.push('artifacts 必须是产物名到路径的对象')
  }
  for (const [key, value] of Object.entries(record)) {
    if (RESERVED.has(key)) continue
    if (artifactNames.has(key)) {
      const path = typeof value === 'string' ? value : ''
      if (!path.trim()) {
        violations.push(`产物 ${key} 的路径不能为空`)
        continue
      }
      if (explicit[key] !== undefined && String(explicit[key]) !== path) {
        violations.push(`产物 ${key} 给了两个不同的路径`)
        continue
      }
      artifacts[key] = path
      continue
    }
    fields[key] = value
  }
  for (const [key, value] of Object.entries(explicit)) {
    if (typeof value !== 'string' || !value.trim()) {
      violations.push(`产物 ${key} 的路径必须是非空字符串`)
      continue
    }
    if (artifacts[key] !== undefined && artifacts[key] !== value) {
      violations.push(`产物 ${key} 给了两个不同的路径`)
      continue
    }
    artifacts[key] = value
  }
  const source = record['fields']
  if (source !== undefined && (source === null || typeof source !== 'object' || Array.isArray(source))) {
    violations.push('fields 必须是对象')
  } else if (source !== null && typeof source === 'object' && !Array.isArray(source)) {
    for (const [key, value] of Object.entries(source as Record<string, unknown>)) fields[key] = value
  }
  if (!summary && !Object.keys(fields).length && !Object.keys(artifacts).length && !artifactNames.size) violations.push('提交缺少结果')
  return { body: { summary, fields, artifacts }, violations }
}
