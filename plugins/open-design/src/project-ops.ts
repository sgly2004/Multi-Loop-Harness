/**
 * The project operations an outside agent needs.
 *
 * Every operation names the project it works on. The OpenDesign workbench
 * keeps a currently open project, but an outside agent must not depend on
 * whatever happens to be open: a task that runs in the background has to
 * address its own project.
 *
 * The command lines are the native od CLI, so the upstream stays the single
 * implementation of the design workflow.
 */

export type ProjectOperation =
  | "list"
  | "create"
  | "read"
  | "run"
  | "status"
  | "export"

export interface ProjectOperationInput {
  operation: ProjectOperation
  /** Project the operation works on. Required for everything but list and create. */
  projectId?: string | undefined
  /** Project conversation the run continues. */
  conversationId?: string | undefined
  /** File inside the project, for read and export. */
  file?: string | undefined
  /** Project name, for create. */
  name?: string | undefined
  /** Template id, for create. */
  skill?: string | undefined
  /** Design system id, for create. */
  designSystem?: string | undefined
  /** The design request, for run. */
  message?: string | undefined
  /** Model route of the design agent, for run. */
  model?: string | undefined
  /** Run identifier, for status. */
  runId?: string | undefined
  /** Export format, for export. */
  format?: string | undefined
}

/** The native command line for one operation, or the reason it cannot run. */
export function projectCommand(input: ProjectOperationInput): { args: string[] } | { error: string } {
  const operation = input.operation
  if (operation === "list") return { args: ["project", "list", "--json"] }
  if (operation === "create") {
    const name = (input.name ?? "").trim()
    if (!name) return { error: "创建项目需要名称" }
    const args = ["project", "create", "--name", name]
    if (input.skill) args.push("--skill", input.skill)
    if (input.designSystem) args.push("--design-system", input.designSystem)
    args.push("--json")
    return { args }
  }
  const projectId = (input.projectId ?? "").trim()
  if (!projectId) return { error: "这个操作需要明确的 projectId，不能依赖当前打开的项目" }
  if (operation === "read") {
    const file = (input.file ?? "").trim()
    if (!file) return { error: "读取项目文件需要文件名" }
    return { args: ["files", "read", projectId, file] }
  }
  if (operation === "run") {
    const conversationId = (input.conversationId ?? "").trim()
    const message = (input.message ?? "").trim()
    if (!conversationId) return { error: "开始生成需要项目的 conversationId" }
    if (!message) return { error: "开始生成需要设计任务正文" }
    const args = ["run", "start", "--project", projectId, "--conversation", conversationId, "--agent", "deepseek-harness"]
    if (input.model) args.push("--model", input.model)
    args.push("--message", message, "--json")
    return { args }
  }
  if (operation === "status") {
    const runId = (input.runId ?? "").trim()
    if (!runId) return { error: "查询状态需要 runId" }
    return { args: ["run", "info", runId] }
  }
  const file = (input.file ?? "index.html").trim()
  const args = ["export", file, "--project", projectId, "--format", (input.format ?? "pptx").trim()]
  if ((input.format ?? "pptx") === "pptx") args.push("--deck")
  args.push("--json")
  return { args }
}

/** The operations the tool accepts, for its description. */
export const PROJECT_OPERATIONS: ProjectOperation[] = ["list", "create", "read", "run", "status", "export"]