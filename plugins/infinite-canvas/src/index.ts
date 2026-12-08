import { join } from "node:path"
import { defineTool } from "../../toolkit/src/define-tool.ts"
import { canvasProject } from "./project-ops.ts"
import { startCanvas, stopCanvas, CANVAS_PORT } from "./launcher.ts"

export const name = "@local/dsh-infinite-canvas"
export const inject = ["tools"]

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
  ctx.tools.register(defineTool({
    name: "infinite_canvas_project",
    description: "列出、创建或读取 Infinite Canvas 真实项目。读取必须指定 projectId，创建使用调用身份保证重试幂等。画布节点写入及生成暂不可用。",
    parameters: {
      operation: { type: "string", required: true, enum: ["list", "create", "get"] },
      projectId: { type: "string" },
      name: { type: "string" },
    },
    output: { schema: { type: "object", additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: "text", text: JSON.stringify(value) }] },
    async execute(args: { operation: "list" | "create" | "get", projectId?: string, name?: string }, exec?: { callId?: string, agent?: { id?: string } }) {
      try {
        const requestId = exec?.callId && exec.agent?.id ? `${exec.agent.id}:${exec.callId}` : undefined
        const result = await canvasProject(`http://127.0.0.1:${port}`, { ...args, ...(requestId ? { requestId } : {}) })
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