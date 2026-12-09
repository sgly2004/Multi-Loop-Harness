import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { canvasProject } from '../src/project-ops.ts'
import { canvasStatus, startCanvas, stopCanvas } from '../src/launcher.ts'

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>(resolve => probe.close(() => resolve()))
  return port
}

test('真实上游支持条件写、实例归属、节点写入与关闭恢复', { skip: !process.env.COLLWE_CANVAS_VENDOR }, async () => {
  const vendorDir = process.env.COLLWE_CANVAS_VENDOR!
  const directory = mkdtempSync(join(tmpdir(), 'collwe-canvas-ops-'))
  const port = await freePort()
  try {
    await startCanvas({ dataDir: directory, vendorDir, nodeBin: process.execPath, port })
    assert.equal(canvasStatus().state, 'ready', canvasStatus().error)
    const running = canvasStatus()
    const endpoint = running.url
    assert.equal(endpoint, 'http://127.0.0.1:' + String(port))

    const health = await (await fetch(endpoint + '/health')).json() as { instanceId?: unknown, features?: Record<string, unknown> }
    assert.equal(health.instanceId, running.instanceId, '健康检查要报告本实例的身份')
    assert.equal(health.features?.conditionalProjectWrite, true, '上游必须支持条件写')

    const created = await canvasProject(endpoint, { operation: 'create', name: 'Ops-A', requestId: 'ops:1' }) as { projectId: string }
    const added = await canvasProject(endpoint, {
      operation: 'addNode',
      projectId: created.projectId,
      node: { id: 'n1', type: 'text', x: 10, y: 20, content: 'hello' },
    }) as { nodes: number }
    assert.equal(added.nodes, 1)

    const stored = await canvasProject(endpoint, { operation: 'get', projectId: created.projectId }) as { updatedAt: string }
    const path = '/api/storage/projects/' + encodeURIComponent(created.projectId)
    const conflict = await fetch(new URL(path, endpoint), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: { ...stored, updatedAt: stored.updatedAt }, clientId: 'other', expectedUpdatedAt: 'stale-version' }),
    })
    assert.equal(conflict.status, 409, '过期的版本必须被拒绝')
    await assert.rejects(
      canvasProject(endpoint, { operation: 'update', projectId: created.projectId, title: 'Ops-B' }, async (input, init) => {
        if (new URL(String(input)).pathname === '/health') return fetch(input, init)
        if (init?.method === 'PUT') {
          return Response.json({ error: 'STORAGE_CONFLICT' }, { status: 409 })
        }
        return fetch(input, init)
      }),
      /已被其他会话更新/,
    )

    const flow = await canvasProject(endpoint, {
      operation: 'applyOps',
      projectId: created.projectId,
      ops: [{ type: 'add-node', node: { id: 'n2', type: 'text', x: 1, y: 1 } }],
    })
    assert.ok(flow && typeof flow === 'object', '批量操作必须返回结果')

    stopCanvas()
    await new Promise(resolve => setTimeout(resolve, 500))
    await assert.rejects(fetch(endpoint + '/health'), '关闭之后服务不再回答')

    await startCanvas({ dataDir: directory, vendorDir, nodeBin: process.execPath, port })
    assert.equal(canvasStatus().state, 'ready', canvasStatus().error)
    assert.notEqual(canvasStatus().instanceId, running.instanceId, '重启后的实例是新实例')
    const survived = await canvasProject(canvasStatus().url, { operation: 'list' }) as unknown[]
    assert.ok(survived.length >= 1, '重启后项目数据还在')
  } finally {
    stopCanvas()
    rmSync(directory, { recursive: true, force: true })
  }
})
