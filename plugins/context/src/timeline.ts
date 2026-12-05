import { execFile } from 'node:child_process'
import type { ContextStore } from './store.ts'

export interface TimelineCapability {
  id: string
  state: 'not_requested' | 'allowed' | 'denied' | 'unsupported' | 'error'
  detail: string
}

export interface TimelineStatus {
  platform: NodeJS.Platform
  collecting: boolean
  capabilities: TimelineCapability[]
  lastError: string
}

let timer: NodeJS.Timeout | undefined
let lastError = ''
let frontmost: (exclude: string[]) => Promise<{ app: string, title?: string } | { error: string } | { skipped: true }> = probeFrontmost

export function setFrontmostProbe(probe: typeof frontmost): void {
  frontmost = probe
}

export function timelineStatus(store: ContextStore): TimelineStatus {
  const config = store.timelineConfig()
  const supported = process.platform === 'darwin' || process.platform === 'win32'
  const state = !supported ? 'unsupported' : !config.enabled ? 'not_requested' : lastError ? 'denied' : 'allowed'
  return {
    platform: process.platform,
    collecting: config.enabled && !config.paused && state === 'allowed',
    capabilities: [
      { id: 'frontmost-app', state, detail: supported ? '前台应用名。默认关闭，同意后才采集。' : '当前进程的平台没有采集器。' },
      { id: 'window-title', state: !config.windowTitle ? 'not_requested' : state, detail: '窗口标题需要单独打开，仍不读取窗口内容。' },
      { id: 'screenshot', state: 'not_requested', detail: '截图未授权，本模块不采集。' },
      { id: 'meeting-record', state: 'unsupported', detail: '不做会议录制。' },
    ],
    lastError,
  }
}

export function syncTimeline(store: ContextStore): void {
  const config = store.timelineConfig()
  if (timer) { clearInterval(timer); timer = undefined }
  if (!config.enabled || config.paused) return
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    lastError = `平台 ${process.platform} 没有前台应用采集器`
    return
  }
  const tick = () => { void sample(store) }
  timer = setInterval(tick, 60_000)
  timer.unref?.()
  void sample(store)
}

async function sample(store: ContextStore): Promise<void> {
  const config = store.timelineConfig()
  if (!config.enabled || config.paused) return
  const result = await frontmost(config.exclude)
  if ('skipped' in result) return
  if ('error' in result) {
    lastError = result.error
    return
  }
  lastError = ''
  const minute = Math.floor(Date.now() / 60_000)
  store.append({
    sourceKind: 'machine',
    sourceRef: `frontmost:${result.app}`,
    originalText: config.windowTitle && result.title ? `${result.app} · ${result.title}` : result.app,
    tags: ['frontmost-app'],
    scope: 'global',
    idempotencyKey: `machine:${result.app}:${minute}`,
    writerSessionId: 'timeline',
  })
  const cutoff = Date.now() - config.retainMs
  const stale = store.search({ sourceKind: 'machine', limit: 200 }).filter(record => record.occurredAt < cutoff)
  for (const record of stale) store.remove(record.id)
}

function probeFrontmost(exclude: string[]): Promise<{ app: string, title?: string } | { error: string } | { skipped: true }> {
  const command = process.platform === 'darwin'
    ? ['osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true']]
    : ['powershell.exe', ['-NoProfile', '-Command', "(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty ProcessName)"]]
  return new Promise(resolve => {
    execFile(command[0] as string, command[1] as string[], { timeout: 4000 }, (error, stdout) => {
      if (error) {
        resolve({ error: error.message.includes('不允许') || error.message.includes('not allowed') || error.message.includes('1002') ? '辅助功能权限被拒绝' : error.message })
        return
      }
      const app = stdout.trim()
      if (!app) { resolve({ error: '没有读到前台应用' }); return }
      if (exclude.some(name => name.toLowerCase() === app.toLowerCase())) { resolve({ skipped: true }); return }
      resolve({ app })
    })
  })
}
