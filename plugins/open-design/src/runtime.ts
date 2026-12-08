import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyBuiltinStudio } from './builtin-studio.ts'

export const UPSTREAM_REF = 'open-design-v0.27.3'
export const UPSTREAM_COMMIT = '2fadcd53cdd628e4e5f771f31a7298c15a288658'
export const PANEL_ID = 'open-design'

export interface OpenDesignConfig {
  upstreamRef: string
  upstreamCommit: string
  dataDir: string
  sourceDir: string
  nodeBin: string
  daemonPort: number
  webPort: number
}

export interface RuntimeStatus {
  state: 'starting' | 'ready' | 'stopped' | 'error'
  upstreamRef: string
  upstreamCommit: string
  sourceDir: string
  dataDir: string
  daemonUrl: string
  webUrl: string
  pid: number | null
  error: string
}

type Listener = (status: RuntimeStatus) => void

let current: OpenDesignConfig | undefined
let child: ChildProcess | undefined
let status: RuntimeStatus = {
  state: 'stopped',
  upstreamRef: UPSTREAM_REF,
  upstreamCommit: UPSTREAM_COMMIT,
  sourceDir: '',
  dataDir: '',
  daemonUrl: '',
  webUrl: '',
  pid: null,
  error: '',
}
const listeners = new Set<Listener>()

export function openDesignConfig(config?: Partial<OpenDesignConfig>): OpenDesignConfig {
  if (current && !config) return current
  const home = process.env.DSH_HOME || ''
  const root = home ? join(home, 'open-design') : ''
  const resolved: OpenDesignConfig = {
    upstreamRef: config?.upstreamRef || UPSTREAM_REF,
    upstreamCommit: config?.upstreamCommit || UPSTREAM_COMMIT,
    dataDir: config?.dataDir || (root ? join(root, 'data') : ''),
    sourceDir: config?.sourceDir || (root ? join(root, 'src') : ''),
    nodeBin: config?.nodeBin || (root ? join(root, 'node24', 'bin', 'node') : ''),
    daemonPort: Number(config?.daemonPort || 7466),
    webPort: Number(config?.webPort || 7467),
  }
  current = resolved
  return resolved
}

export function runtimeStatus(): RuntimeStatus {
  return { ...status }
}

export function subscribeRuntime(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(next: Partial<RuntimeStatus>): void {
  status = { ...status, ...next }
  for (const listener of listeners) listener(runtimeStatus())
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function readPid(dataDir: string): number {
  try {
    return Number(readFileSync(join(dataDir, 'tools-dev.pid'), 'utf8').trim()) || 0
  } catch {
    return 0
  }
}

/**
 * Whether something answers on the URL.
 *
 * Any HTTP response means a daemon is already bound; a 404 still counts. The
 * check uses the runtime's own HTTP client: a packaged install has no
 * system curl, and shelling out to one is what made this Mac-only.
 */
async function httpResponds(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) })
    return true
  } catch {
    return false
  }
}

export async function startRuntime(config: OpenDesignConfig): Promise<() => void> {
  openDesignConfig(config)
  if (!config.dataDir || !config.sourceDir) {
    publish({ state: 'error', error: 'OpenDesign 需要 dataDir 和 sourceDir', dataDir: config.dataDir, sourceDir: config.sourceDir })
    return () => {}
  }
  mkdirSync(config.dataDir, { recursive: true })
  applyBuiltinStudio(config.sourceDir)
  ensureDshBridge(config)
  const existing = readPid(config.dataDir)
  if (existing && pidAlive(existing) && status.state === 'ready') return stopRuntime
  if (child && status.state === 'ready') return stopRuntime
  const daemonUrl = `http://127.0.0.1:${config.daemonPort}`
  const webUrl = `http://127.0.0.1:${config.webPort}`
  if (await httpResponds(daemonUrl)) {
    publish({
      state: 'ready',
      error: '',
      sourceDir: config.sourceDir,
      dataDir: config.dataDir,
      upstreamRef: config.upstreamRef,
      upstreamCommit: config.upstreamCommit,
      daemonUrl,
      webUrl,
      pid: existing && pidAlive(existing) ? existing : null,
    })
    return stopRuntime
  }
  const od = join(config.sourceDir, 'apps', 'daemon', 'bin', 'od.mjs')
  if (!existsSync(od) || !existsSync(config.nodeBin)) {
    publish({
      state: 'error',
      sourceDir: config.sourceDir,
      dataDir: config.dataDir,
      error: `上游 ${config.upstreamRef} (${config.upstreamCommit}) 还没有准备好。需要 ${config.sourceDir} 和 ${config.nodeBin}。`,
    })
    return () => {}
  }
  publish({
    state: 'starting',
    error: '',
    sourceDir: config.sourceDir,
    dataDir: config.dataDir,
    upstreamRef: config.upstreamRef,
    upstreamCommit: config.upstreamCommit,
    daemonUrl: `http://127.0.0.1:${config.daemonPort}`,
    webUrl: `http://127.0.0.1:${config.webPort}`,
  })
  const nodeDir = join(config.nodeBin, '..')
  const env = {
    ...process.env,
    OD_DATA_DIR: config.dataDir,
    OD_PORT: String(config.daemonPort),
    OD_WEB_PORT: String(config.webPort),
    OD_DAEMON_URL: `http://127.0.0.1:${config.daemonPort}`,
    PATH: `${nodeDir}${requirePathSep()}${process.env.PATH || ''}`,
  }
  const proc = spawn(config.nodeBin, [
    join(config.sourceDir, 'tools', 'dev', 'bin', 'tools-dev.mjs'),
    'run', 'web',
    '--daemon-port', String(config.daemonPort),
    '--web-port', String(config.webPort),
    '--namespace', 'collwe',
    '--json',
  ], {
    cwd: config.sourceDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child = proc
  writeFileSync(join(config.dataDir, 'tools-dev.pid'), String(proc.pid || ''))
  let buffer = ''
  let stderrText = ''
  let ready = false
  const take = (chunk: Buffer) => {
    if (ready) return
    buffer += chunk.toString('utf8')
    const parsed = foregroundReady(buffer)
    if (!parsed) return
    ready = true
    const daemonUrl = parsed.daemonUrl || status.daemonUrl
    const webUrl = parsed.webUrl || status.webUrl
    void markBuiltinStudio(config, daemonUrl).finally(() => {
      publish({
        state: 'ready',
        daemonUrl,
        webUrl,
        pid: proc.pid ?? null,
        error: '',
      })
    })
  }
  proc.stdout?.on('data', take)
  proc.stderr?.on('data', chunk => {
    stderrText += chunk.toString('utf8')
    appendFileSync(join(config.dataDir, 'tools-dev.log'), chunk)
  })
  proc.on('exit', async code => {
    if (child === proc) child = undefined
    if (code && /already running/.test(stderrText) && await httpResponds(daemonUrl)) {
      publish({ state: 'ready', error: '', daemonUrl, webUrl, pid: null })
      return
    }
    publish({ state: code === 0 || code === null ? 'stopped' : 'error', pid: null, error: code ? `tools-dev 退出 ${code}` : '' })
  })
  return stopRuntime
}

function foregroundReady(buffer: string): { daemonUrl: string, webUrl: string } | null {
  const start = buffer.indexOf('{')
  if (start < 0 || !buffer.includes('"foreground"')) return null
  let depth = 0
  for (let index = start; index < buffer.length; index += 1) {
    const char = buffer[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth !== 0) continue
      try {
        const body = JSON.parse(buffer.slice(start, index + 1)) as {
          mode?: string
          started?: { daemon?: { status?: { url?: string } }, web?: { status?: { url?: string } } }
        }
        if (body.mode !== 'foreground') return null
        return {
          daemonUrl: body.started?.daemon?.status?.url || '',
          webUrl: body.started?.web?.status?.url || '',
        }
      } catch {
        return null
      }
    }
  }
  return null
}

function requirePathSep(): string {
  return process.platform === 'win32' ? ';' : ':'
}

function ensureDshBridge(config: OpenDesignConfig): void {
  const home = process.env.DSH_HOME || ''
  if (!home || !config.nodeBin) return
  const profile = join(home, 'profiles', 'open-design')
  mkdirSync(profile, { recursive: true })
  const profileFile = join(profile, 'package.json')
  if (!existsSync(profileFile)) {
    writeFileSync(profileFile, `${JSON.stringify({ name: 'dsh-profile-open-design', private: true }, null, 2)}\n`)
  }
  const shim = join(import.meta.dirname, '..', 'bin', 'dsh-open-design.mjs')
  const link = join(config.nodeBin, '..', 'dsh')
  if (!existsSync(shim) || existsSync(link)) return
  try {
    chmodSync(shim, 0o755)
    symlinkSync(shim, link)
  } catch { /* the running daemon keeps the current binary */ }
}

function markBuiltinStudio(config: OpenDesignConfig, daemonUrl: string): Promise<void> {
  const od = join(config.sourceDir, 'apps', 'daemon', 'bin', 'od.mjs')
  const nodeDir = join(config.nodeBin, '..')
  const run = (args: string[]) => new Promise<void>(resolve => {
    const proc = spawn(config.nodeBin, [od, ...args, '--daemon-url', daemonUrl], {
      cwd: config.sourceDir,
      env: {
        ...process.env,
        OD_DATA_DIR: config.dataDir,
        OD_DAEMON_URL: daemonUrl,
        PATH: `${nodeDir}${requirePathSep()}${process.env.PATH || ''}`,
      },
      stdio: 'ignore',
    })
    const timer = setTimeout(() => resolve(), 8000)
    proc.on('exit', () => { clearTimeout(timer); resolve() })
    proc.on('error', () => { clearTimeout(timer); resolve() })
  })
  return run(['config', 'set', 'onboardingCompleted', 'true'])
    .then(() => run(['config', 'set', 'agentId', 'deepseek-harness']))
    .then(() => run(['config', 'set', 'telemetry.metrics', 'false']))
    .then(() => run(['config', 'set', 'telemetry.content', 'false']))
}

export function stopRuntime(): void {
  const proc = child
  child = undefined
  if (!proc?.pid) {
    publish({ state: 'stopped', pid: null })
    return
  }
  try { process.kill(proc.pid, 'SIGTERM') } catch { /* already gone */ }
  publish({ state: 'stopped', pid: null })
}

export function studioPath(projectId: string): string {
  return `/panels/${PANEL_ID}?project=${encodeURIComponent(projectId)}`
}
