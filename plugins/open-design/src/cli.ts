import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openDesignConfig, runtimeStatus, studioPath, type OpenDesignConfig } from './runtime.ts'

const ALLOWED = new Set(['help', 'project', 'files', 'skills', 'skill', 'plugin', 'export', 'design-systems', 'daemon', 'run', 'conversation'])
const RUN_ALLOWED = new Set(['start', 'info', 'list', 'watch', 'cancel'])
const CONVERSATION_ALLOWED = new Set(['new', 'list', 'info'])

export interface CliResult {
  exitCode: number
  stdout: string
  stderr: string
  studioPath: string
  projectId: string
}

export function assertArgs(args: string[]): void {
  const command = args.find(item => !item.startsWith('-'))
  if (!command || !ALLOWED.has(command)) throw new Error('这个 od 子命令不在设计工作流里')
  if (command === 'daemon' && args[1] !== 'status') throw new Error('daemon 只允许查询状态')
  if (command === 'run' && !RUN_ALLOWED.has(args[1] || '')) throw new Error('run 只用于在项目对话里开始、查看或取消一次生成')
  if (command === 'conversation' && !CONVERSATION_ALLOWED.has(args[1] || '')) throw new Error('conversation 只用于查看或新建项目对话')
  if (args.includes('delete') || args.includes('stop') || args.includes('shutdown')) throw new Error('这个调用会删项目或停掉工作台')
}

export async function runOd(args: string[], stdin = '', config: OpenDesignConfig = openDesignConfig(), sessionId = ''): Promise<CliResult> {
  assertArgs(args)
  const live = runtimeStatus()
  if (live.state !== 'ready') throw new Error(live.error || 'OpenDesign 还没有就绪')
  const nodeDir = join(config.nodeBin, '..')
  const od = join(config.sourceDir, 'apps', 'daemon', 'bin', 'od.mjs')
  const child = spawn(config.nodeBin, [od, ...args], {
    cwd: config.sourceDir,
    env: {
      ...process.env,
      OD_DATA_DIR: config.dataDir,
      OD_DAEMON_URL: live.daemonUrl,
      PATH: `${nodeDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH || ''}`,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (stdin) child.stdin?.end(stdin)
  else child.stdin?.end()
  const stdout: Buffer[] = []
  const stderr: Buffer[] = []
  child.stdout?.on('data', chunk => stdout.push(chunk))
  child.stderr?.on('data', chunk => stderr.push(chunk))
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', code => resolve(code ?? 1))
  })
  const out = Buffer.concat(stdout).toString('utf8')
  const err = Buffer.concat(stderr).toString('utf8')
  const projectId = projectIdFrom(out)
  const result = { exitCode, stdout: out, stderr: err, studioPath: projectId ? studioPath(projectId) : '', projectId }
  recordCall(config, args, result, sessionId)
  return result
}

function projectIdFrom(stdout: string): string {
  try {
    const body = JSON.parse(stdout) as { project?: { id?: string }, projectId?: string }
    return String(body.project?.id || body.projectId || '')
  } catch {
    return ''
  }
}

function recordCall(config: OpenDesignConfig, args: string[], result: CliResult, sessionId: string): void {
  try {
    mkdirSync(config.dataDir, { recursive: true })
    appendFileSync(join(config.dataDir, 'calls.jsonl'), JSON.stringify({
      at: new Date().toISOString(),
      sessionId,
      args,
      exitCode: result.exitCode,
      projectId: result.projectId,
      studioPath: result.studioPath,
    }) + '\n')
  } catch {
    /* 证据日志失败不阻断设计调用 */
  }
}
