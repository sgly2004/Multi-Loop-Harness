import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../src/index.ts'
import { CANVAS_PORT } from '../src/launcher.ts'

interface Route {
  path: string
  methods?: string[]
  fetch: () => Response
}

interface Tool {
  name?: string
  execute?: (args: unknown, exec?: unknown) => Promise<unknown>
}

/** A host that records the routes, tools and MCP registrations of a plugin. */
function harness() {
  const routes: Route[] = []
  const tools: Tool[] = []
  const registrations: { name: string, entry: { url?: string } }[] = []
  const scope = {
    connection: { fetch: { register: (route: Route) => { routes.push(route) } } },
    mcpManager: {
      register: (name: string, entry: { url?: string }) => {
        registrations.push({ name, entry })
        return () => {}
      },
    },
    effect: (body: () => unknown) => body(),
  }
  const ctx = {
    tools: { register: (tool: Tool) => { tools.push(tool) } },
    inject: (names: string[], callback: (scope: unknown) => void) => {
      for (const name of names) {
        if (name === 'connection' || name === 'mcpManager') callback(scope)
      }
    },
    effect: (body: () => unknown) => body(),
  }
  return { routes, tools, registrations, ctx }
}

test('画布地址由宿主发布，不回落到固定端口', async () => {
  const home = mkdtempSync(join(tmpdir(), 'collwe-canvas-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const { routes, tools, registrations, ctx } = harness()
  try {
    // The vendor tree holds no workbench, so the launcher never gets an
    // address. That is exactly the case a fixed port used to paper over.
    apply(ctx as never, { dataDir: join(home, 'canvas'), vendorDir: join(home, 'vendor') })

    const route = routes.find(item => item.path === '/api/infinite-canvas/status')
    assert.ok(route, '宿主必须发布画布状态路由')
    assert.deepEqual(route!.methods, ['GET'])
    const payload = await route!.fetch().json() as Record<string, unknown>
    assert.equal(payload['state'], 'error')
    assert.equal(payload['url'], '', '没有真实地址时不能编造一个')
    assert.notEqual(payload['url'], 'http://127.0.0.1:' + String(CANVAS_PORT))
    assert.ok(payload['mcp'], '状态里必须说明画布 MCP 的注册情况')
    assert.equal((payload['mcp'] as { registered: unknown }).registered, false)

    const tool = tools.find(item => item.name === 'infinite_canvas_project')
    assert.ok(tool, '插件必须注册项目工具')
    const result = await tool!.execute!({ operation: 'list' }) as { error?: string }
    assert.ok(result.error, '画布没就绪时工具必须报错')
    assert.ok(!result.error!.includes(String(CANVAS_PORT)), '报错不能指向固定端口：' + result.error)
    assert.equal(registrations.length, 0, '没有真实地址时不得注册画布 MCP')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  }
})

test('出货路径里不再写死画布端口', () => {
  const root = join(import.meta.dirname, '..', '..', '..')
  const files = [
    join(root, 'plugins', 'infinite-canvas', 'client.js'),
    join(root, 'plugins', 'infinite-canvas', 'cordis.patch.yml'),
    join(root, 'plugins', 'infinite-canvas', 'src', 'index.ts'),
    join(root, 'scripts', 'windows', 'collwe-runtime.ts'),
    join(root, 'scripts', 'windows', 'verify-creative-projects.mjs'),
  ]
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    assert.ok(!text.includes('17371'), file + ' 仍然写死了画布端口')
  }
})
