import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertArgs, runOd } from './cli.ts'
import { openDesignConfig, runtimeStatus, startRuntime, stopRuntime, UPSTREAM_COMMIT, UPSTREAM_REF } from './runtime.ts'

const SKILL = readFileSync(join(import.meta.dirname, '../skills/open-design/SKILL.md'), 'utf8')
const BODY = SKILL.replace(/^---[\s\S]*?---\n/, '')

type Host = {
  tools: { register: (tool: unknown) => void }
  skills?: { register: (skill: unknown) => void }
  systemPrompt?: { context: (spec: unknown) => void }
  effect?: (callback: () => void) => unknown
  connection: { fetch: { register: (route: unknown) => unknown } }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

export async function apply(ctx: Host, config?: { dataDir?: string, sourceDir?: string, nodeBin?: string, daemonPort?: number, webPort?: number, upstreamRef?: string, upstreamCommit?: string }): Promise<void> {
  const resolved = openDesignConfig(config)
  const stop = startRuntime(resolved)
  ctx.effect?.(() => stop)
  ctx.skills?.register({
    name: 'open-design',
    description: '用户要幻灯片、PPT、演示文稿、封面、海报或原型时使用。创建 OpenDesign 项目后，用 run start 在项目对话里生成，不要在协作会话里写好文件再导入。',
    whenToUse: '设计、幻灯片、PPT、封面、海报、原型。普通问答、任务和长程不要用。',
    source: 'runtime',
    content: BODY,
  })
  ctx.systemPrompt?.context({
    name: 'open-design',
    order: 40,
    required: false,
    interpolate: false,
    text: () => '设计、幻灯片、PPT、封面和原型请求加载 open-design skill。用 open_design 创建项目后，必须 run start 在该项目对话里生成，不要自己写文件再导入。其他请求不要用它。',
  })
  const { defineTool } = await import('../../../deepseek-harness/packages/core/tools/lib/index.js')
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  ctx.tools.register(defineTool({
    name: 'open_design',
    description: '调用本插件启动的 OpenDesign 官方 od CLI，完成幻灯片、封面、海报或原型的项目、模板、设计系统、文件和导出。先看 help，再读所选模板的 SKILL.md 和 DESIGN.md。不要用它做与设计无关的事。',
    parameters: {
      args: { type: 'array', items: { type: 'string' }, required: true },
      stdin: { type: 'string' },
    },
    output,
    async execute(args: { args?: string[], stdin?: string }, exec: { agent?: { id?: string } }) {
      const list = Array.isArray(args.args) ? args.args.map(String) : []
      try {
        assertArgs(list)
        return await runOd(list, args.stdin ? String(args.stdin) : '', undefined, exec?.agent?.id || '')
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error), upstreamRef: UPSTREAM_REF, upstreamCommit: UPSTREAM_COMMIT }
      }
    },
  }))
  ctx.connection.fetch.register({
    path: '/api/open-design/status',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: () => json(runtimeStatus()),
  })
  ctx.connection.fetch.register({
    path: '/api/open-design/stop',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: () => {
      stopRuntime()
      return json(runtimeStatus())
    },
  })
}

export const name = '@local/dsh-open-design'
export const inject = ['connection', 'tools', 'skills', 'systemPrompt']
