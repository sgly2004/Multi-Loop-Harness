import { createHash, randomUUID } from 'node:crypto'

type ProjectDocument = {
  schemaVersion: 1
  id: string
  title: string
  createdAt: string
  updatedAt: string
  nodes: unknown[]
  connections: unknown[]
  viewport: { x: number, y: number, k: number }
  backgroundMode: string
  showImageInfo: boolean
}
type ProjectRecord = { key: string, value: ProjectDocument | null }
type ProjectOperation = 'list' | 'create' | 'get'
type ProjectRequest = { operation: ProjectOperation, projectId?: string, name?: string, requestId?: string }

const projectIdPattern = /^[A-Za-z0-9_-]+$/
const pendingCreates = new Map<string, { title: string, result: Promise<unknown> }>()

/**
 * Use the workbench server's own project storage and change notifications.
 * Its project PUT endpoint has no compare-and-swap, so existing documents
 * are only read here. Mutations require a server-side concurrency primitive.
 */
export async function canvasProject(
  baseUrl: string,
  input: ProjectRequest,
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const url = new URL(baseUrl)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'http:') {
    throw new Error('画布项目服务必须位于本机')
  }
  const request = async (path: string, init?: RequestInit): Promise<unknown> => {
    const response = await fetcher(new URL(path, url), {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`画布项目服务返回 HTTP ${response.status}`)
    return response.json()
  }
  const health = await request('/health') as { ok?: unknown, protocolVersion?: unknown }
  if (health?.ok !== true || health.protocolVersion !== 12) throw new Error('目标服务不是受支持的 Infinite Canvas 实例')
  if (input.operation === 'list') {
    const rows = await request('/api/storage/projects')
    if (!Array.isArray(rows)) throw new Error('画布项目列表格式无效')
    return rows.flatMap((row: ProjectRecord) => row?.value
      ? [{ projectId: row.key, title: row.value.title, updatedAt: row.value.updatedAt }]
      : [])
  }
  if (input.operation === 'get') {
    const projectId = input.projectId?.trim() ?? ''
    if (!projectIdPattern.test(projectId)) throw new Error('读取画布需要明确的 projectId')
    const row = await request('/api/storage/projects/' + encodeURIComponent(projectId)) as ProjectRecord | null
    if (!row?.value || row.key !== projectId || row.value.id !== projectId) throw new Error('找不到指定画布项目')
    return row.value
  }
  if (input.operation !== 'create') throw new Error('当前不支持此画布项目操作')
  const title = input.name?.trim() ?? ''
  if (!title) throw new Error('创建画布需要项目名称')
  const projectId = input.requestId
    ? 'collwe_' + createHash('sha256').update(input.requestId).digest('hex').slice(0, 32)
    : randomUUID()
  const lockKey = url.origin + ':' + projectId
  const pending = pendingCreates.get(lockKey)
  if (pending) {
    if (pending.title !== title) throw new Error('画布项目 ID 已存在，不能覆盖')
    return pending.result
  }
  const result = (async () => {
    const path = '/api/storage/projects/' + encodeURIComponent(projectId)
    const existing = await request(path) as ProjectRecord | null
    if (existing) {
      if (existing.value?.id === projectId && existing.value.title === title) return { projectId, project: existing.value, reused: true }
      throw new Error('画布项目 ID 已存在，不能覆盖')
    }
    const now = new Date().toISOString()
    const project: ProjectDocument = {
      schemaVersion: 1, id: projectId, title, createdAt: now, updatedAt: now,
      nodes: [], connections: [], viewport: { x: 0, y: 0, k: 1 }, backgroundMode: 'lines', showImageInfo: false,
    }
    const saved = await request(path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: project, clientId: 'collwe:' + projectId }),
    }) as ProjectRecord
    if (saved?.key !== projectId || saved.value?.id !== projectId) throw new Error('画布服务没有确认项目创建')
    return { projectId, project: saved.value, reused: false }
  })()
  pendingCreates.set(lockKey, { title, result })
  try { return await result } finally { pendingCreates.delete(lockKey) }
}
