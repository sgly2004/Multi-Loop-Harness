import { join } from "node:path"
import { defineTool } from "../../toolkit/src/define-tool.ts"
import { canvasProject, type ProjectOperation } from "./project-ops.ts"
import { canvasStatus, startCanvas, stopCanvas, CANVAS_PORT } from "./launcher.ts"

export const name = "@local/dsh-infinite-canvas"
export const inject = ["tools"]

const OPERATIONS: ProjectOperation[] = [
  'list', 'create', 'get', 'update', 'addNode', 'updateNode', 'deleteNode', 'delete', 'applyOps', 'generationFlow',
]

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** How the canvas MCP server is registered with the host. */
interface McpRegistration {
  registered: boolean
  url: string
  error: string
}

const mcpState = {
  available: false,
  registration: { registered: false, url: '', error: '' } as McpRegistration,
}

/**
 * The address the launcher really started.
 *
 * There is deliberately no fallback port here. A fallback points the host at
 * whatever service happens to sit on the fixed port, which may be another
 * product's workbench instead of this host's own.
 */
function runtimeUrl(): string {
  const status = canvasStatus()
  if (!status.url) throw new Error("Infinite Canvas 还没有就绪：" + (status.error || status.state))
  return status.url
}

/**
 * The status the host publishes. It carries the address the launcher really
 * started and how the canvas MCP server was registered, so a caller can tell
 * the workbench of this host apart from a foreign one on the same port.
 */
function statusPayload(): Record<string, unknown> {
  const status = canvasStatus()
  let mcp = mcpState.registration
  if (!mcp.registered && !mcp.error && status.state === "ready" && !mcpState.available) {
    mcp = { registered: false, url: "", error: "宿主没有 MCP 管理服务" }
  }
  return { ...status, mcp }
}

/**
 * The Infinite Canvas workbench.
 *
 * The workbench is the upstream application and it carries its own sidebar
 * agent. CollWe used to add a second conversation beside it, bound to a
 * session kept in the browser storage; that duplicated the sidebar, bound
 * every canvas to whichever session happened to be stored last, and leaked
 * the canvas prompt into unrelated sessions. The workbench is embedded as it
 * is, and the canvas instructions stay where they belong: with the canvas.
 *
 * Every call goes to the address the launcher really started, not to a fixed
 * port, and the request carries the instance id this host owns so a foreign
 * service on that port is refused instead of used.
 *
 * No prompt is injected globally on purpose. The canvas agent gets its own
 * instructions from the workbench itself.
 */
export function apply(ctx: {
  tools: { register: (tool: unknown) => void },
  connection?: { fetch: { register: (route: unknown) => unknown } },
  inject?: (names: string[], callback: (scope: any) => void) => unknown,
  effect?: (callback: () => void) => unknown
}, config?: { dataDir?: string, vendorDir?: string, nodeBin?: string, port?: number }) {
  const home = process.env.DSH_HOME || ""
  const dataDir = config?.dataDir || (home ? join(home, "infinite-canvas-data") : "")
  const vendorDir = config?.vendorDir || (home ? join(home, "vendor") : "")
  if (!dataDir || !vendorDir) {
    console.error("[infinite-canvas] 需要 DSH_HOME 才能启动画布服务")
    return
  }
  const port = config?.port ?? CANVAS_PORT
  ctx.tools.register(defineTool({
    name: "infinite_canvas_project",
    description: "操作 Infinite Canvas 真实项目：列出、创建、读取、修改项目和节点、删除项目、按批量操作改画布、创建生成流程。修改必须指定 projectId，创建使用调用身份保证重试幂等；写入按读到的版本提交，别人改过就拒绝覆盖。",
    parameters: {
      operation: { type: "string", required: true, enum: OPERATIONS },
      projectId: { type: "string" },
      name: { type: "string" },
      title: { type: "string" },
      node: { type: "object" },
      ops: { type: "array" },
      flow: { type: "object" },
      mode: { type: "string" },
    },
    output: { schema: { type: "object", additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: "text", text: JSON.stringify(value) }] },
    async execute(args: { operation: ProjectOperation, projectId?: string, name?: string, title?: string, node?: Record<string, unknown>, ops?: unknown[], flow?: Record<string, unknown>, mode?: string }, exec?: { callId?: string, agent?: { id?: string } }) {
      try {
        const requestId = exec?.callId && exec.agent?.id ? `${exec.agent.id}:${exec.callId}` : undefined
        const running = canvasStatus()
        const result = await canvasProject(runtimeUrl(), {
          ...args,
          ...(requestId ? { requestId } : {}),
          ...(running.instanceId ? { instanceId: running.instanceId } : {}),
        })
        return { result }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))
  const canvas = startCanvas({ dataDir, vendorDir, nodeBin: config?.nodeBin || process.execPath, port })

  // The host publishes the address it really uses. The client reads it to
  // embed the workbench, and the installation smoke reads it to prove that
  // the workbench on that address belongs to this host.
  //
  // The route is injected rather than declared: a profile without the
  // connection service still loads the workbench, it just has no route.
  ctx.inject?.(["connection"], (scope) => {
    scope.connection.fetch.register({
      path: "/api/infinite-canvas/status",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: () => json(statusPayload()),
    })
  })

  // The MCP server is registered with the address the launcher reports, after
  // the workbench is up. A fixed port in a configuration file cannot follow
  // the launcher to a free port when the preferred one is taken.
  //
  // The registration is bound to this plugin through the disposer holder, so
  // unloading the plugin withdraws the canvas tools with it.
  //
  // An effect runs its body right away and disposes what the body returns,
  // so the body here returns the cleanup instead of doing it.
  let disposeMcp: (() => void) | undefined
  let unloaded = false
  ctx.effect?.(() => () => {
    unloaded = true
    disposeMcp?.()
  })
  ctx.inject?.(["mcpManager"], (scope) => {
    mcpState.available = true
    void canvas.then(() => {
      const status = canvasStatus()
      if (status.state !== "ready" || !status.url) return
      const url = status.url + "/mcp"
      try {
        let dispose: (() => void) | undefined
        scope.effect(() => {
          dispose = scope.mcpManager.register("infinite_canvas", {
            transport: "streamable-http",
            url,
            startupTimeoutMs: 30_000,
            toolLoading: "eager",
          })
          return dispose
        })
        mcpState.registration = { registered: true, url, error: "" }
        if (unloaded) {
          dispose?.()
          mcpState.registration = { registered: false, url: "", error: "插件已经卸载" }
          return
        }
        disposeMcp = dispose
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        mcpState.registration = { registered: false, url: "", error: message }
        console.error("[infinite-canvas] MCP 服务器注册失败：", error)
      }
    })
  })

  // The workbench belongs to this host, so it stops with the host. An effect
  // runs its body right away, so the cleanup is what the body returns.
  ctx.effect?.(() => () => stopCanvas())
}

export { canvasStatus } from "./launcher.ts"
