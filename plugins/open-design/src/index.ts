import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '../../toolkit/src/define-tool.ts'
import { assertArgs, runOd } from './cli.ts'
import { projectCommand, PROJECT_OPERATIONS } from './project-ops.ts'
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

/**
 * The model route the design agent runs on.
 *
 * The host owns the default text model. The design agent inherits it instead
 * of carrying a route of its own, so a change in the model settings reaches
 * the next design run.
 */
export function defaultTextRoute(): string | null {
  const home = process.env.DSH_HOME || ''
  if (!home) return null
  try {
    const raw = JSON.parse(readFileSync(join(home, 'collwe', 'models.json'), 'utf8')) as { text?: { provider?: string, model?: string } }
    const ref = raw?.text
    if (ref?.provider && ref?.model) return ref.provider + '/' + ref.model
  } catch { /* no host configuration yet */ }
  // No hardcoded route: without a configured text model the design run is
  // refused instead of falling back to a development channel.
  return null
}

/**
 * Make sure the headless profile carries the host plugin.
 *
 * The design agent runs in its own headless DSH process. The media tools the
 * host provides - the MaaS image and video generation - live in that host
 * plugin, so the profile the design agent boots from has to include it.
 * Otherwise the agent would keep using the upstream media providers and the
 * account credentials would live in a second place.
 */
export function ensureHeadlessProfile(): void {
  const home = process.env.DSH_HOME || ''
  if (!home) return
  const profile = join(home, 'profiles', 'headless')
  const manifest = join(profile, 'package.json')
  const target = join(import.meta.dirname, '..', '..', 'collwe-models')
  try {
    let pkg: { dsh?: { profile?: { bundles?: string[] } }, dependencies?: Record<string, string> } = {}
    try {
      pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    } catch {
      pkg = {}
    }
    pkg.dsh ??= {}
    pkg.dsh.profile ??= {}
    const bundles = pkg.dsh.profile.bundles ?? []
    if (!bundles.includes('@local/dsh-collwe-models')) bundles.push('@local/dsh-collwe-models')
    pkg.dsh.profile.bundles = bundles
    pkg.dependencies ??= {}
    pkg.dependencies['@local/dsh-collwe-models'] = 'link:' + target
    mkdirSync(profile, { recursive: true })
    writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n')
    const link = join(profile, 'node_modules', '@local', 'dsh-collwe-models')
    mkdirSync(join(profile, 'node_modules', '@local'), { recursive: true })
    try {
      if (!existsSync(link)) symlinkSync(target, link)
    } catch { /* the profile installs it on the next bootstrap */ }
  } catch { /* the profile is optional */ }
}

export async function apply(ctx: Host, config?: { runtimeMode?: 'development' | 'packaged', dataDir?: string, sourceDir?: string, nodeBin?: string, daemonPort?: number, webPort?: number, upstreamRef?: string, upstreamCommit?: string }): Promise<void> {
  const resolved = openDesignConfig(config)
  const stop = await startRuntime(resolved)
  ctx.effect?.(() => stop)
  ensureHeadlessProfile()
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
  ctx.tools.register(defineTool({
    name: 'open_design_project',
    description: '按项目操作 OpenDesign：列出项目、创建项目、读取项目文件、启动或继续项目对话里的生成、查询生成状态、导出项目文件。除 list 和 create 外都必须给出明确的 projectId，不依赖当前打开的项目。模型默认继承 CollWe 的文本模型配置。',
    parameters: {
      operation: { type: 'string', required: true },
      projectId: { type: 'string' },
      conversationId: { type: 'string' },
      file: { type: 'string' },
      name: { type: 'string' },
      skill: { type: 'string' },
      designSystem: { type: 'string' },
      message: { type: 'string' },
      model: { type: 'string' },
      runId: { type: 'string' },
      format: { type: 'string' },
    },
    output,
    async execute(args: Record<string, unknown>, exec: { agent?: { id?: string } }) {
      try {
        const operation = String(args.operation ?? '')
        if (!PROJECT_OPERATIONS.includes(operation as never)) {
          return { error: '未知操作 ' + operation + '，可用：' + PROJECT_OPERATIONS.join('、') }
        }
        const route = args.model ? String(args.model) : defaultTextRoute()
        if (!route) {
          return { error: 'CollWe 还没有设置默认文本模型，请先在模型设置里选择一个文本模型。' }
        }
        const plan = projectCommand({
          operation: operation as never,
          projectId: args.projectId ? String(args.projectId) : undefined,
          conversationId: args.conversationId ? String(args.conversationId) : undefined,
          file: args.file ? String(args.file) : undefined,
          name: args.name ? String(args.name) : undefined,
          skill: args.skill ? String(args.skill) : undefined,
          designSystem: args.designSystem ? String(args.designSystem) : undefined,
          message: args.message ? String(args.message) : undefined,
          model: route,
          runId: args.runId ? String(args.runId) : undefined,
          format: args.format ? String(args.format) : undefined,
        })
        if ('error' in plan) return { error: plan.error }
        const result = await runOd(plan.args, '', undefined, exec?.agent?.id || '')
        return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, projectId: result.projectId, studioPath: result.studioPath }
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
