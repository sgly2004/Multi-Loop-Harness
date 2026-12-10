/**
 * Starting the Infinite Canvas server.
 *
 * The workbench is an upstream package that runs as its own server. The
 * previous launcher was a shell script: it needed bash, lsof, nohup and a
 * node binary that only existed in a macOS development checkout, so the
 * plugin could not run on an installed copy of the product. The launcher here
 * uses the same runtime the host itself runs on and asks the server whether
 * it is alive over HTTP.
 *
 * Every request the host makes goes to the address this launcher actually
 * started. The instance id written next to the data directory proves that a
 * request reached the instance this host owns, and a port that another
 * service already holds is not taken over: the launcher moves to a free port
 * and reports the address it really uses.
 */

import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

export const CANVAS_PORT = 17371

export interface CanvasLauncherConfig {
  /** Where the host keeps its user data. */
  dataDir: string
  /** Root of the installed Infinite Canvas package. */
  vendorDir: string
  /** Node binary to run the server with. */
  nodeBin: string
  port?: number
}

export interface CanvasHealth {
  ok?: unknown
  protocolVersion?: unknown
  instanceId?: unknown
  features?: Record<string, unknown>
}

export interface CanvasStatus {
  state: "stopped" | "starting" | "ready" | "error"
  url: string
  pid: number | null
  error: string
  /** Identity of the instance this host started. */
  instanceId: string
  /** Whether the running upstream supports conditional project writes. */
  conditionalWrite: boolean
}

let child: ChildProcess | undefined
let status: CanvasStatus = { state: "stopped", url: "", pid: null, error: "", instanceId: "", conditionalWrite: false }

export function canvasStatus(): CanvasStatus {
  return { ...status }
}

function publish(next: Partial<CanvasStatus>): void {
  status = { ...status, ...next }
}

function appPath(config: CanvasLauncherConfig): string {
  return join(config.vendorDir, "infinite-canvas", "node_modules", "@basketikun", "infinite-canvas", "dist", "index.js")
}

/** Whether the server answers. A response of any status means it is up. */
export async function serverResponds(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    return true
  } catch {
    return false
  }
}

/** Read the health document of a canvas server, or null when it is not one. */
export async function canvasHealth(url: string, timeoutMs = 2000): Promise<CanvasHealth | null> {
  try {
    const response = await fetch(url + "/health", { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return null
    return await response.json() as CanvasHealth
  } catch {
    return null
  }
}

/** A port nothing listens on right now. */
export async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", resolve)
  })
  const address = probe.address()
  const port = typeof address === "object" && address ? address.port : 0
  await new Promise<void>(resolve => probe.close(() => resolve()))
  return port
}

function readPid(dataDir: string): number {
  try {
    return Number(readFileSync(join(dataDir, "service.pid"), "utf8").trim()) || 0
  } catch {
    return 0
  }
}

function readInstance(dataDir: string): string {
  try {
    return readFileSync(join(dataDir, "service.instance"), "utf8").trim()
  } catch {
    return ""
  }
}

/**
 * The last lines of the server's own log.
 *
 * The server explains itself there. Without them a failed start is a silent
 * stop, and nobody can tell a port clash from a broken installation.
 */
export function serviceLogTail(path: string, lines = 12): string {
  try {
    const text = readFileSync(path, "utf8")
    return text.split("\n").map(line => line.trim()).filter(Boolean).slice(-lines).join(" | ")
  } catch {
    return ""
  }
}

/**
 * The preload the server is started with.
 *
 * It is a file URL on purpose: a raw Windows path is read as a URL with the
 * scheme of the drive letter, and the server refuses to start on it, so the
 * workbench never comes up on Windows.
 */
export function canvasPreloadUrl(): string {
  return pathToFileURL(fileURLToPath(new URL("./canvas-home.mjs", import.meta.url))).href
}

export async function startCanvas(config: CanvasLauncherConfig): Promise<() => void> {
  const app = appPath(config)
  const nodeBin = config.nodeBin || process.execPath
  mkdirSync(config.dataDir, { recursive: true })
  if (!existsSync(app)) {
    publish({ state: "error", url: "", pid: null, error: "Infinite Canvas 还没有安装到 " + app })
    return stopCanvas
  }
  const instanceId = randomUUID()
  let port = config.port ?? CANVAS_PORT
  let url = "http://127.0.0.1:" + String(port)

  // A server this host started before is ours only when it reports the
  // instance id we wrote next to the data directory. Anything else on the
  // port is a foreign service: the launcher takes a free port instead.
  const running = await canvasHealth(url)
  if (running) {
    const ours = readInstance(config.dataDir)
    if (ours && running.instanceId === ours) {
      publish({ state: "ready", url, pid: readPid(config.dataDir) || null, error: "", instanceId: ours, conditionalWrite: running.features?.conditionalProjectWrite === true })
      return stopCanvas
    }
    port = await freePort()
    url = "http://127.0.0.1:" + String(port)
  }

  const canvasHome = join(config.dataDir, "home")
  mkdirSync(canvasHome, { recursive: true })
  // The preload is handed over as a file URL. A raw Windows path such as
  // "D:\...\canvas-home.mjs" is read as a URL with the scheme "d", and the
  // server refuses to start on it, so the workbench never comes up on
  // Windows while the same code works on macOS and Linux.
  const preload = canvasPreloadUrl()
  const logPath = join(config.dataDir, "service.log")
  const out = openSync(logPath, "a")
  const proc = spawn(nodeBin, ["--import", preload, app, "serve", "--data-dir", config.dataDir, "--port", String(port)], {
    cwd: config.vendorDir,
    env: { ...process.env, COLLWE_CANVAS_HOME: canvasHome, COLLWE_CANVAS_INSTANCE_ID: instanceId },
    detached: false,
    stdio: ["ignore", out, out],
  })
  closeSync(out)
  child = proc
  let stopped = false
  let ready = false
  proc.once("error", (error) => {
    stopped = true
    if (child !== proc) return
    child = undefined
    publish({ state: "error", pid: null, error: error.message })
  })
  proc.once("exit", (code) => {
    stopped = true
    if (child !== proc) return
    child = undefined
    if (ready) {
      publish({ state: "stopped", pid: null, error: code ? "Infinite Canvas 退出 " + String(code) : "" })
      return
    }
    // The server left before it was ready. It says why in its own log, so
    // the reason is reported instead of a stop that explains nothing.
    const reason = "退出码 " + String(code ?? "未知")
    const tail = serviceLogTail(logPath)
    publish({ state: "error", pid: null, error: "Infinite Canvas 启动失败（" + reason + "）" + (tail ? "：" + tail : "") })
  })
  writeFileSync(join(config.dataDir, "service.pid"), String(proc.pid || ""))
  writeFileSync(join(config.dataDir, "service.instance"), instanceId)
  publish({ state: "starting", url, pid: proc.pid ?? null, error: "", instanceId, conditionalWrite: false })
  const until = Date.now() + 20_000
  while (!stopped && child === proc && Date.now() < until) {
    const health = await canvasHealth(url)
    if (stopped || child !== proc) break
    if (health && health.ok === true && health.protocolVersion === 12) {
      ready = true
      publish({ state: "ready", url, pid: proc.pid ?? null, error: "", instanceId, conditionalWrite: health.features?.conditionalProjectWrite === true })
      return stopCanvas
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (!stopped && child === proc) {
    stopCanvas()
    const tail = serviceLogTail(logPath)
    publish({ state: "error", url, pid: null, error: "Infinite Canvas 没有在 20 秒内就绪" + (tail ? "：" + tail : "") })
  }
  return stopCanvas
}

export function stopCanvas(): void {
  const proc = child
  child = undefined
  if (!proc?.pid) {
    publish({ state: "stopped", pid: null })
    return
  }
  try { process.kill(proc.pid, "SIGTERM") } catch { /* already gone */ }
  publish({ state: "stopped", pid: null })
}
