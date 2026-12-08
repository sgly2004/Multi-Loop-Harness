/**
 * Starting the Infinite Canvas server.
 *
 * The workbench is an upstream package that runs as its own server. The
 * previous launcher was a shell script: it needed bash, lsof, nohup and a
 * node binary that only existed in a macOS development checkout, so the
 * plugin could not run on an installed copy of the product. The launcher here
 * uses the same runtime the host itself runs on and asks the server whether
 * it is alive over HTTP.
 */

import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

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

export interface CanvasStatus {
  state: "stopped" | "starting" | "ready" | "error"
  url: string
  pid: number | null
  error: string
}

let child: ChildProcess | undefined
let status: CanvasStatus = { state: "stopped", url: "", pid: null, error: "" }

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

function readPid(dataDir: string): number {
  try {
    return Number(readFileSync(join(dataDir, "service.pid"), "utf8").trim()) || 0
  } catch {
    return 0
  }
}

export async function startCanvas(config: CanvasLauncherConfig): Promise<() => void> {
  const port = config.port ?? CANVAS_PORT
  const url = "http://127.0.0.1:" + String(port)
  const app = appPath(config)
  const nodeBin = config.nodeBin || process.execPath
  mkdirSync(config.dataDir, { recursive: true })
  if (await serverResponds(url)) {
    publish({ state: "ready", url, pid: readPid(config.dataDir) || null, error: "" })
    return stopCanvas
  }
  if (!existsSync(app)) {
    publish({ state: "error", url, pid: null, error: "Infinite Canvas 还没有安装到 " + app })
    return stopCanvas
  }
  const log = join(config.dataDir, "service.log")
  const out = openAppend(log)
  const proc = spawn(nodeBin, [app, "serve", "--data-dir", config.dataDir, "--port", String(port)], {
    cwd: config.vendorDir,
    detached: false,
    stdio: ["ignore", out.fd, out.fd],
  })
  child = proc
  writeFileSync(join(config.dataDir, "service.pid"), String(proc.pid || ""))
  publish({ state: "starting", url, pid: proc.pid ?? null, error: "" })
  const ready = await waitForServer(url, 20_000)
  publish(ready
    ? { state: "ready", url, pid: proc.pid ?? null, error: "" }
    : { state: "error", url, pid: proc.pid ?? null, error: "Infinite Canvas 没有在 20 秒内就绪" })
  proc.on("exit", (code) => {
    if (child === proc) child = undefined
    publish({ state: "stopped", pid: null, error: code ? "Infinite Canvas 退出 " + String(code) : "" })
  })
  return stopCanvas
}

async function waitForServer(url: string, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await serverResponds(url)) return true
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  return false
}

function openAppend(path: string): { fd: number } {
  try {
    return { fd: openSync(path, "a") }
  } catch {
    return { fd: -1 }
  }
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