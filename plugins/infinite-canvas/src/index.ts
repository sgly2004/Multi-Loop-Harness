import { join } from "node:path"
import { defineTool } from "../../toolkit/src/define-tool.ts"
import { canvasProject, type ProjectOperation } from "./project-ops.ts"
import { canvasStatus, startCanvas, stopCanvas, CANVAS_PORT } from "./launcher.ts"

export const name = "@local/dsh-infinite-canvas"
export const inject = ["tools"]

const OPERATIONS: ProjectOperation[] = [
  'list', 'create', 'get', 'update', 'addNode', 'updateNode', 'deleteNode', 'delete', 'applyOps', 'generationFlow',
]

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
export function apply(ctx: { tools: { register: (tool: unknown) => void }, effect?: (callback: () => void) => unknown }, config?: { dataDir?: string, vendorDir?: string, nodeBin?: string, port?: number }) {
  const home = process.env.DSH_HOME || ""
  const dataDir = config?.dataDir || (home ? join(home, "infinite-canvas-data") : "")
  const vendorDir = config?.vendorDir || (home ? join(home, "vendor") : "")
  if (!dataDir || !vendorDir) {
    console.error("[infinite-canvas] 需要 DSH_HOME 才能启动画布服务")
    return
  }
  const port = config?.port ?? CANVAS_PORT
  const runtimeUrl = (): string => canvasStatus().url || "http://127.0.0.1:" + String(port)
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
  void startCanvas({ dataDir, vendorDir, nodeBin: config?.nodeBin || process.execPath, port })
  ctx.effect?.(() => stopCanvas)
}

export { canvasStatus } from "./launcher.ts"
