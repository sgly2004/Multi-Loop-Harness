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
type ProjectOperation =
  | 'list'
  | 'create'
  | 'get'
  | 'update'
  | 'addNode'
  | 'updateNode'
  | 'deleteNode'
  | 'delete'
  | 'applyOps'
  | 'generationFlow'
type ProjectRequest = {
  operation: ProjectOperation
  projectId?: string
  name?: string
  requestId?: string
  title?: string
  node?: Record<string, unknown>
  ops?: unknown[]
  flow?: Record<string, unknown>
  mode?: string
  /** Instance the host owns; the request is refused when another one answers. */
  instanceId?: string
}

const projectIdPattern = /^[A-Za-z0-9_-]+$/
const pendingCreates = new Map<string, { title: string, result: Promise<unknown> }>()

/**
 * Use the workbench server's own project storage, node operations and
 * generation flow.
 *
 * The upstream project write has no compare-and-swap, so every write here
 * carries the updatedAt it was read at. The patched upstream compares it
 * inside the same committed write and refuses a document that moved on, so a
 * host tool and the canvas UI cannot silently drop one another's write.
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
  const request = async (path: string, init?: RequestInit): Promise<Response> => {
    const response = await fetcher(new URL(path, url), {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      if (response.status === 409) {
        throw new Error('画布项目已被其他会话更新，请重新读取后再写入')
      }
      throw new Error(`画布项目服务返回 HTTP ${response.status}`)
    }
    return response
  }
  const json = async (path: string, init?: RequestInit): Promise<unknown> => {
    const response = await request(path, init)
    return response.json()
  }
  const health = await json('/health') as { ok?: unknown, protocolVersion?: unknown, instanceId?: unknown }
  if (health?.ok !== true || health.protocolVersion !== 12) throw new Error('目标服务不是受支持的 Infinite Canvas 实例')
  if (input.instanceId && health.instanceId !== input.instanceId) {
    throw new Error('该地址上的画布服务不是本宿主启动的实例')
  }
  if (input.operation === 'list') {
    const rows = await json('/api/storage/projects')
    if (!Array.isArray(rows)) throw new Error('画布项目列表格式无效')
    return rows.flatMap((row: ProjectRecord) => row?.value
      ? [{ projectId: row.key, title: row.value.title, updatedAt: row.value.updatedAt }]
      : [])
  }
  if (input.operation === 'get') {
    const projectId = input.projectId?.trim() ?? ''
    if (!projectIdPattern.test(projectId)) throw new Error('读取画布需要明确的 projectId')
    const row = await json('/api/storage/projects/' + encodeURIComponent(projectId)) as ProjectRecord | null
    if (!row?.value || row.key !== projectId || row.value.id !== projectId) throw new Error('找不到指定画布项目')
    return row.value
  }
  if (input.operation === 'applyOps' || input.operation === 'generationFlow') {
    return callCanvasTool(fetcher, url, input)
  }
  if (input.operation === 'delete') {
    const projectId = input.projectId?.trim() ?? ''
    if (!projectIdPattern.test(projectId)) throw new Error('删除画布需要明确的 projectId')
    await request('/api/storage/projects/' + encodeURIComponent(projectId), { method: 'DELETE' })
    return { projectId, deleted: true }
  }
  if (input.operation === 'create') {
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
      const existing = await json(path) as ProjectRecord | null
      if (existing) {
        if (existing.value?.id === projectId && existing.value.title === title) return { projectId, project: existing.value, reused: true }
        throw new Error('画布项目 ID 已存在，不能覆盖')
      }
      const now = new Date().toISOString()
      const project: ProjectDocument = {
        schemaVersion: 1, id: projectId, title, createdAt: now, updatedAt: now,
        nodes: [], connections: [], viewport: { x: 0, y: 0, k: 1 }, backgroundMode: 'lines', showImageInfo: false,
      }
      const saved = await json(path, {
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
  if (input.operation === 'update' || input.operation === 'addNode' || input.operation === 'updateNode' || input.operation === 'deleteNode') {
    const projectId = input.projectId?.trim() ?? ''
    if (!projectIdPattern.test(projectId)) throw new Error('修改画布需要明确的 projectId')
    const path = '/api/storage/projects/' + encodeURIComponent(projectId)
    const current = await json(path) as ProjectRecord | null
    if (!current?.value || current.key !== projectId || current.value.id !== projectId) throw new Error('找不到指定画布项目')
    const document: ProjectDocument = { ...current.value, nodes: [...(current.value.nodes ?? [])] }
    if (input.operation === 'update') {
      const title = input.title?.trim()
      if (!title) throw new Error('修改画布需要新的项目名称')
      document.title = title
    }
    if (input.operation === 'addNode') {
      const node = input.node
      if (!node || typeof node !== 'object') throw new Error('新增画布节点需要节点内容')
      document.nodes.push(canvasNode(node))
    }
    if (input.operation === 'updateNode') {
      const node = input.node
      const id = typeof node?.id === 'string' ? node.id : ''
      if (!id) throw new Error('修改画布节点需要节点 ID')
      const index = document.nodes.findIndex(item => (item as { id?: unknown })?.id === id)
      if (index < 0) throw new Error('找不到要修改的画布节点')
      document.nodes[index] = canvasNode({ ...(document.nodes[index] as Record<string, unknown>), ...node }, id)
    }
    if (input.operation === 'deleteNode') {
      const id = typeof input.node?.id === 'string' ? input.node.id : ''
      if (!id) throw new Error('删除画布节点需要节点 ID')
      const before = document.nodes.length
      document.nodes = document.nodes.filter(item => (item as { id?: unknown })?.id !== id)
      if (document.nodes.length === before) throw new Error('找不到要删除的画布节点')
    }
    document.updatedAt = new Date().toISOString()
    const saved = await json(path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        value: document,
        clientId: 'collwe:' + projectId,
        expectedUpdatedAt: current.value.updatedAt,
      }),
    }) as ProjectRecord
    if (saved?.key !== projectId || saved.value?.id !== projectId) throw new Error('画布服务没有确认修改')
    return { projectId, project: saved.value, nodes: saved.value.nodes?.length ?? 0 }
  }
  throw new Error('当前不支持此画布项目操作')
}


/**
 * Build a node the upstream actually accepts.
 *
 * The upstream validates every node against its own shape: id, type, title,
 * position, width and height. A node the host invents with other field names
 * is rejected by the server, so the node is built here in the upstream's
 * terms and anything else is kept as metadata.
 */
function canvasNode(node: Record<string, unknown>, id?: string): Record<string, unknown> {
  const position = (node.position && typeof node.position === 'object' ? node.position : {}) as Record<string, unknown>
  const metadata = (node.metadata && typeof node.metadata === 'object' ? node.metadata : {}) as Record<string, unknown>
  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if (!['id', 'type', 'title', 'position', 'x', 'y', 'width', 'height', 'metadata'].includes(key)) extra[key] = value
  }
  return {
    id: id ?? (typeof node.id === 'string' && node.id ? node.id : randomUUID()),
    type: typeof node.type === 'string' && node.type ? node.type : 'text',
    title: typeof node.title === 'string' && node.title ? node.title : (typeof node.type === 'string' ? node.type : 'text'),
    position: {
      x: Number(position.x ?? node.x ?? 0),
      y: Number(position.y ?? node.y ?? 0),
    },
    width: Number(node.width ?? 200),
    height: Number(node.height ?? 100),
    metadata: { ...metadata, ...extra },
  }
}

/**
 * Call one canvas tool through the server's own MCP endpoint.
 *
 * The upstream exposes its node and generation operations as MCP tools. The
 * host reaches them over the same loopback address the rest of the plugin
 * uses, so a workflow runs without an open canvas page.
 */
async function callCanvasTool(fetcher: typeof fetch, url: URL, input: ProjectRequest): Promise<unknown> {
  const post = async (body: unknown, sessionId?: string): Promise<Response> => {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    if (sessionId) headers['mcp-session-id'] = sessionId
    return fetcher(new URL('/mcp', url), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  }
  const name = input.operation === 'applyOps' ? 'canvas_apply_ops' : 'canvas_create_generation_flow'
  const args = input.operation === 'applyOps'
    ? { ops: Array.isArray(input.ops) ? input.ops : [] }
    : { ...(input.flow ?? {}), ...(input.mode ? { mode: input.mode } : {}) }
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  let response = await post(call)
  if (!response.ok) {
    const text = await response.text()
    if (!/session/i.test(text)) throw new Error(`画布 MCP 调用失败: HTTP ${response.status} ${text.slice(0, 200)}`)
    const initialize = await post({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'collwe', version: '1' } },
    })
    if (!initialize.ok) throw new Error('画布 MCP 会话初始化失败')
    const sessionId = initialize.headers.get('mcp-session-id') ?? undefined
    response = await post(call, sessionId)
  }
  if (!response.ok) throw new Error(`画布 MCP 调用失败: HTTP ${response.status}`)
  return response.json()
}
