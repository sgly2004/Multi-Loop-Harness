import { spawn } from 'node:child_process'
import { extractJson, type RoleModel, type RoleReply, type RoleTurn } from './engine.ts'

export function buildCursorArgs(turn: RoleTurn & { chatId: string }): string[] {
  const args = [
    '-p', '--resume', turn.chatId, '--output-format', 'text', '--model', turn.modelRoute,
    '--workspace', turn.cwd, '--trust',
  ]
  if (turn.tools) args.push('--force')
  else args.push('--mode', 'ask')
  args.push(turn.prompt)
  return args
}

const live = new Map<string, Set<AbortController>>()

export function abortGoal(goalId: string): number {
  const group = live.get(goalId)
  if (!group) return 0
  for (const controller of group) controller.abort()
  live.delete(goalId)
  return group.size
}

export class CursorRoleModel implements RoleModel {
  private readonly agentBin: string
  private readonly timeoutMs: number
  constructor(agentBin: string, timeoutMs = 180_000) {
    this.agentBin = agentBin
    this.timeoutMs = timeoutMs
  }

  async complete(turn: RoleTurn): Promise<RoleReply> {
    const controller = new AbortController()
    if (turn.goalId) {
      const group = live.get(turn.goalId) ?? new Set()
      group.add(controller)
      live.set(turn.goalId, group)
    }
    if (turn.signal) turn.signal.addEventListener('abort', () => controller.abort(), { once: true })
    try {
      const chatId = turn.resumeSessionId ?? await createChat(this.agentBin, this.timeoutMs, controller.signal)
      turn.rememberSession?.(chatId)
      // The historical Cursor experiment client has no DSH tool registry.
      // Adapt its response to the same in-turn submission used by the host.
      const prompt = turn.submit
        ? `${turn.prompt}
此实验 CLI 未注册 DSH 工具。请用 JSON 返回同一份 longterm_submit 参数。`
        : turn.prompt
      const args = buildCursorArgs({ ...turn, prompt, chatId })
      console.error(`cursor ${turn.role} promptChars=${turn.prompt.length} tools=${turn.tools} resume=${Boolean(turn.resumeSessionId)}`)
      const output = await run(this.agentBin, args, turn.cwd, this.timeoutMs, controller.signal)
      if (turn.submit) {
        let body: unknown
        try { body = extractJson(output) } catch { /* no formal result */ }
        if (body !== undefined) turn.submit(body)
      }
      return { text: output, sessionId: chatId }
    } finally {
      if (turn.goalId) live.get(turn.goalId)?.delete(controller)
    }
  }
}

function createChat(agentBin: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  return run(agentBin, ['create-chat'], process.cwd(), Math.min(timeoutMs, 30_000), signal).then(text => {
    const match = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    if (!match) throw new Error(`create-chat 没有返回会话：${text.slice(0, 200)}`)
    return match[0]
  })
}

function run(command: string, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('cursor agent 已取消'))
      return
    }
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const stop = () => { child.kill('SIGTERM') }
    signal?.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`cursor agent 超时 stderr=${stderr.slice(0, 400)}`))
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, childSignal) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) {
        reject(new Error(`cursor agent 已取消 exit=${code} signal=${childSignal}`))
        return
      }
      if (code !== 0 && stdout.trim().length === 0) {
        reject(new Error(`agent exit ${code}: ${stderr.slice(0, 500)}`))
        return
      }
      resolve(stdout.trim() || stderr.trim())
    })
  })
}
