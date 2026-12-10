import assert from 'node:assert/strict'
import test from 'node:test'
import { canvasProject } from '../src/project-ops.ts'

test('native storage creates and reads separate projects and retries without overwriting', async () => {
  const records = new Map<string, { key: string, value: Record<string, unknown> | null }>()
  let writes = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    const id = decodeURIComponent(path.slice('/api/storage/projects/'.length))
    if (path === '/health') return Response.json({ ok: true, protocolVersion: 12 })
    if (path === '/api/storage/projects') return Response.json([...records.values()])
    if (init?.method === 'PUT') {
      writes += 1
      const { value } = JSON.parse(String(init.body)) as { value: Record<string, unknown> }
      const row = { key: id, value }
      records.set(id, row)
      return Response.json(row)
    }
    return Response.json(records.get(id) ?? null)
  }
  const base = 'http://127.0.0.1:17372'
  const [first, concurrent] = await Promise.all([
    canvasProject(base, { operation: 'create', name: 'Alpha', requestId: 'session:call1' }, fetcher),
    canvasProject(base, { operation: 'create', name: 'Alpha', requestId: 'session:call1' }, fetcher),
  ]) as [{ projectId: string, reused: boolean }, { projectId: string }]
  assert.equal(first.projectId, concurrent.projectId)
  const second = await canvasProject(base, { operation: 'create', name: 'Beta', requestId: 'session:call2' }, fetcher) as { projectId: string }
  assert.notEqual(first.projectId, second.projectId)
  const again = await canvasProject(base, { operation: 'create', name: 'Alpha', requestId: 'session:call1' }, fetcher) as { projectId: string, reused: boolean }
  assert.equal(again.projectId, first.projectId)
  assert.equal(again.reused, true)
  assert.equal(writes, 2)
  assert.equal((await canvasProject(base, { operation: 'get', projectId: first.projectId }, fetcher) as { title: string }).title, 'Alpha')
  assert.equal((await canvasProject(base, { operation: 'list' }, fetcher) as unknown[]).length, 2)
  await assert.rejects(canvasProject(base, { operation: 'create', name: 'overwrite', requestId: 'session:call1' }, fetcher), /不能覆盖/)
  assert.equal(writes, 2)
})

test('project operations reject nonlocal endpoints and invalid project paths', async () => {
  await assert.rejects(canvasProject('http://example.com', { operation: 'list' }), /本机/)
  const health: typeof fetch = async () => Response.json({ ok: true, protocolVersion: 12 })
  await assert.rejects(canvasProject('http://127.0.0.1:1', { operation: 'get', projectId: '../outside' }, health), /projectId/)
  await assert.rejects(canvasProject('http://127.0.0.1:1', { operation: 'create', name: '   ' }, health), /名称/)
  await assert.rejects(canvasProject('http://127.0.0.1:1', { operation: 'list' }, async () => Response.json({ ok: true })), /受支持/)
})
