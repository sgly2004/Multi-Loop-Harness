import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { canvasProject } from '../src/project-ops.ts'
import { canvasStatus, startCanvas, stopCanvas } from '../src/launcher.ts'

test('pinned upstream stores real projects headlessly and isolates its MCP configuration', { skip: !process.env.COLLWE_CANVAS_VENDOR }, async () => {
  const vendorDir = process.env.COLLWE_CANVAS_VENDOR!
  const directory = mkdtempSync(join(tmpdir(), 'collwe-canvas-real-'))
  const configPath = join(homedir(), '.infinite-canvas', 'canvas-mcp.json')
  const digest = () => existsSync(configPath) ? createHash('sha256').update(readFileSync(configPath)).digest('hex') : null
  const previous = digest()
  const socket = createServer()
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve))
  const address = socket.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  try {
    await startCanvas({ dataDir: directory, vendorDir, nodeBin: process.execPath, port })
    assert.equal(canvasStatus().state, 'ready', canvasStatus().error)
    const endpoint = `http://127.0.0.1:${port}`
    const health = await (await fetch(endpoint + '/health')).json() as { clients: number, hasCanvas: boolean }
    assert.equal(health.clients, 0)
    assert.equal(health.hasCanvas, false)
    const created = await canvasProject(endpoint, { operation: 'create', name: 'Canvas-A', requestId: 'fixture:1' }) as { projectId: string }
    const other = await canvasProject(endpoint, { operation: 'create', name: 'Canvas-B', requestId: 'fixture:2' }) as { projectId: string }
    assert.notEqual(created.projectId, other.projectId)
    assert.equal((await canvasProject(endpoint, { operation: 'get', projectId: created.projectId }) as { title: string }).title, 'Canvas-A')
    assert.equal((await canvasProject(endpoint, { operation: 'list' }) as unknown[]).length, 2)
    assert.equal(digest(), previous)
    assert.equal(existsSync(join(directory, 'home', '.infinite-canvas', 'canvas-mcp.json')), true)
  } finally {
    stopCanvas()
    for (let i = 0; i < 50; i += 1) {
      try { await fetch(`http://127.0.0.1:${port}/health`) } catch { break }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    rmSync(directory, { recursive: true, force: true })
  }
})
