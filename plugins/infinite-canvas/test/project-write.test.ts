import assert from 'node:assert/strict'
import test from 'node:test'

import { canvasProject } from '../src/project-ops.ts'

type Row = { key: string, value: Record<string, unknown> | null }

function project(id: string, title: string): Record<string, unknown> {
  return {
    schemaVersion: 1, id, title, createdAt: 'T0', updatedAt: 'T0',
    nodes: [], connections: [], viewport: { x: 0, y: 0, k: 1 }, backgroundMode: 'lines', showImageInfo: false,
  }
}

function server(options: { instanceId?: string, moveOnRead?: boolean } = {}) {
  const records = new Map<string, Row>()
  let clock = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/health') {
      return Response.json({ ok: true, protocolVersion: 12, ...(options.instanceId ? { instanceId: options.instanceId } : {}) })
    }
    const id = decodeURIComponent(path.slice('/api/storage/projects/'.length))
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { value: Record<string, unknown>, expectedUpdatedAt?: string }
      const previous = records.get(id)
      if (body.expectedUpdatedAt !== undefined && previous?.value?.updatedAt !== body.expectedUpdatedAt) {
        return Response.json({ error: 'STORAGE_CONFLICT' }, { status: 409 })
      }
      clock += 1
      const row: Row = { key: id, value: { ...body.value, updatedAt: 'T' + String(clock) } }
      records.set(id, row)
      return Response.json(row)
    }
    if (init?.method === 'DELETE') {
      records.delete(id)
      return Response.json({ key: id, value: null })
    }
    const row = records.get(id) ?? null
    if (options.moveOnRead && row?.value) {
      // Another writer commits right after this read: the reader keeps the
      // version it saw, the stored document moved on.
      clock += 1
      records.set(id, { key: id, value: { ...row.value, updatedAt: 'T' + String(clock) } })
      return Response.json(row)
    }
    return Response.json(row)
  }
  return { fetcher, records }
}

test('节点写入按读到的版本提交', async () => {
  const { fetcher, records } = server()
  records.set('p1', { key: 'p1', value: project('p1', 'Alpha') })
  const added = await canvasProject('http://127.0.0.1:17372', {
    operation: 'addNode',
    projectId: 'p1',
    node: { id: 'n1', type: 'text', x: 1, y: 2, content: 'hello' },
  }, fetcher) as { nodes: number }
  assert.equal(added.nodes, 1)
  const updated = await canvasProject('http://127.0.0.1:17372', {
    operation: 'updateNode',
    projectId: 'p1',
    node: { id: 'n1', content: 'changed' },
  }, fetcher) as { nodes: number }
  assert.equal(updated.nodes, 1)
  const removed = await canvasProject('http://127.0.0.1:17372', {
    operation: 'deleteNode',
    projectId: 'p1',
    node: { id: 'n1' },
  }, fetcher) as { nodes: number }
  assert.equal(removed.nodes, 0)
})

test('版本冲突时写入被拒绝而不是覆盖别人的修改', async () => {
  const { fetcher, records } = server({ moveOnRead: true })
  records.set('p1', { key: 'p1', value: project('p1', 'Alpha') })
  await assert.rejects(
    canvasProject('http://127.0.0.1:17372', {
      operation: 'update',
      projectId: 'p1',
      title: 'Beta',
    }, fetcher),
    /已被其他会话更新/,
  )
})

test('不是本宿主启动的实例不被使用', async () => {
  const { fetcher } = server({ instanceId: 'other-instance' })
  await assert.rejects(
    canvasProject('http://127.0.0.1:17372', { operation: 'list', instanceId: 'mine' }, fetcher),
    /不是本宿主启动的实例/,
  )
})
