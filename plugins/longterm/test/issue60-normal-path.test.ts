import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { RoleReply, RoleTurn } from '../src/engine.ts'
import { registerLongTermTools } from '../src/tools.ts'

interface RegisteredTool {
  name: string
  parameters: { required?: string[] }
  execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown>
}

const root = mkdtempSync(join(tmpdir(), 'lt60-normal-'))
process.env.DSH_HOME = root
const dataDir = join(root, 'lt.sqlite')
const tools = new Map<string, RegisteredTool>()
registerLongTermTools({
  tools: { register(tool) { const item = tool as RegisteredTool; tools.set(item.name, item) } },
}, { dataDir })
const host = await import('../src/host.ts')
const store = host.runtime({ dataDir }).store
const engine = host.runtime({ dataDir }).engine

function role(name: string, skill: string, artifacts: string[]) {
  return {
    role: name, instruction: name, skills: [skill], inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'], requiredArtifacts: artifacts }, modelRoute: 'scripted-1',
  }
}

function count(table: string, taskId: string): number {
  const row = store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE task_id = ?`).get(taskId) as { n: number }
  return Number(row.n)
}

function goal(title: string, workspace: string): { id: string, owner: string } {
  const created = store.createGoal({
    actorId: 'user:ada', title, goal: '一条任务走完执行和验收',
    workspace,
    mandate: { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 20, concurrency: 1, modelRoute: 'scripted-1' },
  })
  return { id: created.id, owner: store.owner(created.id).sessionId }
}

test('正常路径：执行者回合内用原生工具提交，回合结束后才验收，验收者凭真实观察给 PASS', async () => {
  const created = goal('原生通道', join(root, 'native'))
  const exec = { agent: { id: created.owner } }
  const made = await tools.get('longterm_create_task')!.execute({
    id: created.id, title: '算术', objective: '得到 2', rationale: '验证正常路径',
    metrics: ['结果等于 2'], verificationPlan: '读报告文件里的结果',
    executor: role('executor', 'investigate', ['submission.json', 'report.txt']),
    reviewer: role('reviewer', 'independent-review', ['submission.json']),
  }, exec) as { taskId: string }
  const taskId = made.taskId

  engine.launch(created.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      if (turn.role === 'executor') {
        const chatId = 'exec-chat'
        store.rememberChat(turn.attemptId as string, chatId)
        // The artifact is written by the session's own file tools; the commit
        // only names the path.
        writeFileSync(join(root, 'native', 'report.txt'), 'result=2\n')
        const submitted = await tools.get('longterm_submit')!.execute({
          summary: '得到 2', fields: { result: '2' }, artifacts: { 'report.txt': 'report.txt' },
        }, { agent: { id: chatId } }) as { accepted?: boolean, facts?: { artifacts?: Record<string, { path: string, hash: string }> } }
        assert.equal(submitted.accepted, true)
        assert.ok(submitted.facts?.artifacts?.['report.txt']?.hash, '程序应回填产物哈希')
        // The turn is still running, so nothing may move yet.
        assert.equal(store.provider.getTask(taskId).status, 'in_progress')
        assert.equal(count('lt_reviews', taskId), 0)
        return { text: '', source: 'tool', sessionId: chatId }
      }
      const chatId = 'rev-chat'
      store.rememberChat(turn.attemptId as string, chatId)
      const observed = await tools.get('longterm_observe')!.execute({
        artifact: 'report.txt', kind: 'text', startLine: 1, lineCount: 10,
      }, { agent: { id: chatId } }) as { id: string }
      await tools.get('longterm_review')!.execute({
        verdict: 'PASS', defects: [], evidence: ['report.txt'],
        verification: [{ metricIndex: 0, observationIds: [observed.id], location: 'report.txt 第 1 行 result=2' }],
      }, { agent: { id: chatId } })
      // The reviewer turn has not ended either, so the task must not close.
      assert.equal(store.provider.getTask(taskId).status, 'in_review')
      return { text: '', source: 'tool', sessionId: chatId }
    },
  })
  await engine.whenIdle(created.id)

  assert.equal(store.provider.getTask(taskId).status, 'done')
  assert.equal(count('lt_submissions', taskId), 1, '一条正式提交')
  assert.equal(count('lt_reviews', taskId), 1, '一条验收记录')
  const submission = store.db.prepare('SELECT body_json, evidence_json, turn_succeeded FROM lt_submissions WHERE task_id = ?').get(taskId) as { body_json: string, evidence_json: string, turn_succeeded: number }
  const body = JSON.parse(submission.body_json) as Record<string, unknown>
  assert.deepEqual(Object.keys(body).sort(), ['artifacts', 'fields', 'summary'], '提交只有结果和路径，没有文件正文')
  assert.equal(submission.turn_succeeded, 1)
  assert.match(submission.evidence_json, /report\.txt/)
  const observation = store.db.prepare('SELECT kind, artifact FROM lt_reviewer_observations WHERE submission_id = (SELECT id FROM lt_submissions WHERE task_id = ?)').get(taskId) as { kind: string, artifact: string }
  assert.equal(observation.kind, 'text')
  assert.equal(observation.artifact, 'report.txt')
  // The runtime is a process-wide singleton, so the store stays open for the
  // next test in this file.
})

test('脚本通道与原生工具通道收敛到同一份提交记录', async () => {
  const created = goal('脚本通道', join(root, 'script'))
  const exec = { agent: { id: created.owner } }
  const made = await tools.get('longterm_create_task')!.execute({
    id: created.id, title: '算术', objective: '得到 2', rationale: '对比两条通道',
    metrics: ['结果等于 2'], verificationPlan: '',
    executor: role('executor', 'investigate', ['submission.json']),
    reviewer: role('reviewer', 'independent-review', ['submission.json']),
  }, exec) as { taskId: string }
  const taskId = made.taskId

  engine.launch(created.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      if (turn.role === 'executor') {
        return { text: 'ok', sessionId: 'exec-script', files: { 'submission.json': JSON.stringify({ summary: '得到 2', fields: { result: '2' } }) } }
      }
      const chatId = 'rev-script'
      store.rememberChat(turn.attemptId as string, chatId)
      const observed = await tools.get('longterm_observe')!.execute({
        artifact: 'result', kind: 'field',
      }, { agent: { id: chatId } }) as { id: string }
      await tools.get('longterm_review')!.execute({
        verdict: 'PASS', defects: [], evidence: ['result'],
        verification: [{ metricIndex: 0, observationIds: [observed.id], location: '提交字段 result' }],
      }, { agent: { id: chatId } })
      return { text: '', source: 'tool', sessionId: chatId }
    },
  })
  await engine.whenIdle(created.id)

  assert.equal(store.provider.getTask(taskId).status, 'done')
  assert.equal(count('lt_submissions', taskId), 1)
  assert.equal(count('lt_reviews', taskId), 1)
  const submission = store.db.prepare('SELECT body_json FROM lt_submissions WHERE task_id = ?').get(taskId) as { body_json: string }
  const body = JSON.parse(submission.body_json) as Record<string, unknown>
  assert.deepEqual(Object.keys(body).sort(), ['artifacts', 'fields', 'summary'], '脚本通道也走同一份规范化，字段集合与原生通道一致')
  assert.equal((body['fields'] as Record<string, unknown>)['result'], '2')
})

test('同名任务各自成立，只有完全相同的重试才复用并说明', async () => {
  const created = goal('幂等', join(root, 'idem'))
  const exec = { agent: { id: created.owner } }
  const create = tools.get('longterm_create_task')!
  const base = {
    id: created.id, title: '同名', metrics: ['有结果'], verificationPlan: '',
    executor: role('executor', 'investigate', ['submission.json']),
    reviewer: role('reviewer', 'independent-review', ['submission.json']),
  }
  const first = await create.execute({ ...base, objective: '目标 A', rationale: '理由 A' }, exec) as { taskId: string, reused?: boolean }
  const second = await create.execute({ ...base, objective: '目标 B', rationale: '理由 B' }, exec) as { taskId: string, reused?: boolean }
  assert.notEqual(first.taskId, second.taskId, '同名不同目标必须是两个任务')
  assert.equal(first.reused, undefined)
  const retry = await create.execute({ ...base, objective: '目标 A', rationale: '理由 A' }, exec) as { taskId: string, reused?: boolean }
  assert.equal(retry.taskId, first.taskId, '完全相同的重试仍然幂等')
  assert.equal(retry.reused, true, '重试要说明自己复用了已有任务')
  assert.equal(store.tasks(created.id).length, 2)
})

test('输入过长时说明截断长度和读取路径', async () => {
  const created = goal('截断', join(root, 'cut'))
  const exec = { agent: { id: created.owner } }
  const made = await tools.get('longterm_create_task')!.execute({
    id: created.id, title: '读长输入', objective: '读', rationale: '截断',
    metrics: ['有结果'], verificationPlan: '',
    executor: { ...role('executor', 'investigate', ['submission.json']), inputRefs: ['big.txt'] },
    reviewer: role('reviewer', 'independent-review', ['submission.json']),
  }, exec) as { taskId: string }
  mkdirSync(join(root, 'cut'), { recursive: true })
  writeFileSync(join(root, 'cut', 'big.txt'), 'x'.repeat(3000))
  let prompt = ''
  engine.launch(created.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      if (turn.role === 'executor') {
        prompt = turn.prompt
        return { text: 'ok', sessionId: 'exec-cut', files: { 'submission.json': JSON.stringify({ summary: 's', fields: { result: '1' } }) } }
      }
      return { text: JSON.stringify({ verdict: 'REJECT', defects: ['只测提示词'], evidence: [] }), sessionId: 'rev-cut' }
    },
  })
  await engine.whenIdle(created.id)
  assert.match(prompt, /共 3000 字符/, '截断必须说明真实长度')
  assert.match(prompt, /完整内容按路径读取/, '截断必须给出读取完整内容的途径')
  assert.equal(store.provider.getTask(made.taskId).status !== 'in_progress', true)
  store.close()
})
