import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { abortGoal, CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LoopError } from './errors.ts'
import { LongTermStore } from './store.ts'
import type { RoleModel, RoleReply, RoleTurn } from './engine.ts'

const root = join(process.cwd(), 'workspace/longterm-evidence/faults')
mkdirSync(root, { recursive: true })
const agent = process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent'
const evidence: Record<string, unknown> = {}

function role(name: 'owner' | 'executor' | 'reviewer'): RoleTurn {
  return {
    role: name,
    prompt: '不要完成任务，不要写文件。保持这次调用，直到进程被取消。',
    cwd: root,
    tools: name === 'executor',
    modelRoute: 'grok-4.7-medium',
    goalId: `fault-${name}`,
  }
}

async function stopRole(name: 'owner' | 'executor' | 'reviewer'): Promise<void> {
  const model = new CursorRoleModel(agent, 90_000)
  const pending = model.complete(role(name))
  await new Promise(resolve => setTimeout(resolve, 8_000))
  const killed = abortGoal(`fault-${name}`)
  const outcome = await pending.then(reply => ({ resolved: reply.text.slice(0, 120) }), error => ({
    error: error instanceof Error ? error.message : String(error),
  }))
  evidence[name] = { killed, ...outcome }
}

class RecordingModel implements RoleModel {
  lastPrompt = ''
  async complete(turn: RoleTurn): Promise<RoleReply> {
    this.lastPrompt = turn.prompt
    const failed = turn.prompt.includes('"ok":false')
    return {
      text: JSON.stringify(failed
        ? { verdict: 'REJECT', score: 0, defects: ['重跑失败'], evidence: ['exit 非 0'] }
        : { verdict: 'PASS', score: 1, defects: [], evidence: [] }),
      sessionId: 'reviewer:fault',
    }
  }
}

async function failedRerun(): Promise<void> {
  const dir = join(root, 'rerun')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'result.json'), '{"ok":true}\n')
  const store = new LongTermStore(join(root, 'rerun.sqlite'))
  const engine = new LongTermEngine(store)
  const goal = store.createGoal({
    actorId: 'user:fault',
    title: '重跑失败必须被拒绝',
    goal: '核对命令',
    workspace: dir,
    mandate: { scope: dir, allowedTools: ['read', 'shell'], maxModelCalls: 4, concurrency: 1, modelRoute: 'grok-4.7-medium' },
  })
  if (!goal) throw new Error('没有创建目标')
  const owner = String(store.goal(goal.id)['owner_session_id'])
  const createdTask = store.createTask(goal.id, owner, {
    title: '声称成功', kind: 'execution',
    objective: '核对',
    rationale: '故障注入',
    executor: { role: '执行', instruction: '运行', skills: ['investigate'], inputRefs: [], outputContract: { requiredArtifacts: ['result.json'], requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
    reviewer: { role: '验收', instruction: '重跑失败就 REJECT', skills: ['investigate'], inputRefs: [], outputContract: { requiredArtifacts: ['result.json'], requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
  })
  const taskId = createdTask.taskId
  store.provider.approve(taskId, store.provider.getTask(taskId).version, store.owner(goal.id))
  const claimed = store.claimExecutor(goal.id, taskId)
  const submitted = store.submit({
    taskId,
    attemptId: claimed.attemptId,
    sessionId: claimed.sessionId,
    body: { ok: true, command: 'node -e "process.exit(2)"' },
  })
  const reviewer = new RecordingModel()
  await engine.reviewSubmission(goal.id, taskId, submitted.submissionId, reviewer)
  evidence.rerun = {
    rejectedSubmit: submitted.rejected,
    promptHasExit: reviewer.lastPrompt.includes('exit 2'),
    taskStatus: store.provider.getTask(taskId).status,
  }
}

function restartChild(): Promise<void> {
  const db = join(root, 'restart.sqlite')
  const child = spawn(process.execPath, ['--experimental-strip-types', '-e', `
    import { LongTermStore } from './plugins/longterm/src/store.ts'
    const store = new LongTermStore(${JSON.stringify(db)})
    const goal = store.createGoal({ actorId: 'user:fault', title: '重启', goal: '留下未提交的执行', workspace: ${JSON.stringify(root)}, mandate: { scope: ${JSON.stringify(root)}, allowedTools: ['read'], maxModelCalls: 2, concurrency: 1, modelRoute: 'grok-4.7-medium' } })
    const owner = String(store.goal(goal.id).owner_session_id)
    const taskId = store.createTask(goal.id, owner, { title: '未完成', kind: 'execution', objective: '崩溃', rationale: '故障', executor: { role: '执行', instruction: '写', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' }, reviewer: { role: '验收', instruction: '看', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' } }).taskId
    store.provider.approve(taskId, store.provider.getTask(taskId).version, store.owner(goal.id))
    store.claimExecutor(goal.id, taskId)
    setInterval(() => {}, 1000)
  `], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] })
  return new Promise((resolve, reject) => {
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('close', (code, signal) => {
      const store = new LongTermStore(db)
      const goalId = (store.db.prepare('SELECT id FROM lt_goals').get() as { id: string } | undefined)?.id
      const recovered = goalId ? store.recover(goalId) : { orphaned: [], commands: [] }
      evidence.restart = { exit: code, signal, orphaned: recovered.orphaned.length, task: goalId ? store.tasks(goalId)[0]?.status : null, stderr: stderr.slice(0, 400) }
      resolve()
    })
    child.on('error', reject)
    setTimeout(() => child.kill('SIGKILL'), 1500)
  })
}

function storeFaults(): void {
  const db = join(root, 'store.sqlite')
  const store = new LongTermStore(db)
  const goal = store.createGoal({
    actorId: 'user:fault', title: '存储故障', goal: '合同、重复、预算、过期', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 1, concurrency: 1, modelRoute: 'grok-4.7-medium' },
  })
  if (!goal) throw new Error('没有创建目标')
  const owner = String(store.goal(goal.id)['owner_session_id'])
  const taskId = store.createTask(goal.id, owner, {
    title: '合同', kind: 'execution', objective: '提交', rationale: '故障',
    executor: { role: '执行', instruction: '写', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
    reviewer: { role: '验收', instruction: '看', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
  }).taskId
  store.enqueue(goal.id, 'task.accepted', { taskId }, 'same')
  store.enqueue(goal.id, 'task.accepted', { taskId }, 'same')
  const duplicates = Number((store.db.prepare('SELECT COUNT(*) AS n FROM lt_events WHERE dedupe_key = ?').get('same') as { n: number }).n)
  const emptyTask = store.createTask(goal.id, owner, {
    title: '空提交', kind: 'execution', objective: '提交', rationale: '故障',
    executor: { role: '执行', instruction: '写', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
    reviewer: { role: '验收', instruction: '看', skills: ['investigate'], inputRefs: [], outputContract: { requiredFields: ['ok'] }, modelRoute: 'grok-4.7-medium' },
  })
  const emptyId = emptyTask.taskId
  store.provider.approve(emptyId, store.provider.getTask(emptyId).version, store.owner(goal.id))
  const emptyClaim = store.claimExecutor(goal.id, emptyId)
  const empty = store.submit({ taskId: emptyId, attemptId: emptyClaim.attemptId, sessionId: emptyClaim.sessionId, body: {} })
  store.provider.approve(taskId, store.provider.getTask(taskId).version, store.owner(goal.id))
  const claimed = store.claimExecutor(goal.id, taskId)
  const first = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { ok: false } })
  const reviewer = store.beginReview(taskId, first.submissionId)
  store.review({ taskId, submissionId: first.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'REVISE', defects: ['先改'], evidence: [] })
  const secondClaim = store.claimExecutor(goal.id, taskId)
  const second = store.submit({ taskId, attemptId: secondClaim.attemptId, sessionId: secondClaim.sessionId, body: { ok: true } })
  let stale = ''
  try {
    store.review({ taskId, submissionId: first.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: [] })
  } catch (error) {
    stale = error instanceof LoopError ? error.code : String(error)
  }
  let budget = ''
  try {
    store.charge(goal.id)
    store.charge(goal.id)
  } catch (error) {
    budget = error instanceof LoopError ? error.code : String(error)
  }
  evidence.store = {
    duplicateRows: duplicates,
    emptyRejected: empty.rejected,
    emptyStatus: store.provider.getTask(emptyId).status,
    stale,
    secondSubmission: second.submissionId.length > 0,
    budget,
    modelRoute: store.mandate(goal.id).modelRoute,
  }
}

if (process.env.SKIP_STOPS === '1') {
  Object.assign(evidence, JSON.parse(readFileSync(join(root, 'evidence.json'), 'utf8')))
} else {
  await stopRole('owner')
  await stopRole('executor')
  await stopRole('reviewer')
  writeFileSync(join(root, 'evidence.json'), JSON.stringify(evidence, null, 2))
}
await restartChild()
storeFaults()
await failedRerun()
writeFileSync(join(root, 'evidence.json'), JSON.stringify(evidence, null, 2))
console.log(JSON.stringify(evidence, null, 2))
