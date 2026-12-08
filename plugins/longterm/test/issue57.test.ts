import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LoopError } from '../src/errors.ts'
import { normalizeSubmissionBody } from '../src/submission.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'
import { registerLongTermTools } from '../src/tools.ts'

const route = 'scripted-1'

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 40, concurrency: 4, modelRoute: route, ...extra }
}

function role(name: string, skill: string, artifacts: string[] = ['submission.json']): RoleSpec {
  return {
    role: name,
    instruction: name,
    skills: [skill],
    inputRefs: ['workspace'],
    outputContract: { requiredArtifacts: artifacts, requiredFields: ['result'] },
    acceptanceCriteria: ['fields.result 必须来自这次提交'],
    modelRoute: route,
  }
}

function setup(artifacts: string[] = ['submission.json']): { store: LongTermStore, goalId: string, taskId: string, workspace: string } {
  const path = join(mkdtempSync(join(tmpdir(), 'lt57-')), 'lt.sqlite')
  const store = new LongTermStore(path, () => 1_700_000_000_000)
  const workspace = join(path, '..', 'ws')
  mkdirSync(workspace, { recursive: true })
  const created = store.createGoal({
    actorId: 'user:ada', title: '协议', goal: '验证提交协议。',
    workspace, mandate: mandate(),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'execution', objective: '写出 result', rationale: '验证提交',
    executor: role('执行', 'investigate', artifacts), reviewer: role('验收', 'independent-review', artifacts),
  })
  store.provider.approve(task.taskId, store.provider.getTask(task.taskId).version, owner)
  return { store, goalId: created.id, taskId: task.taskId, workspace }
}

test('提交只接受一份 schema：summary、fields、artifacts', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt57-tool-'))
  process.env.DSH_HOME = root
  const tools = new Map<string, { name: string, parameters: { required?: string[], [key: string]: unknown }, execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown> }>()
  registerLongTermTools({
    tools: { register(tool) { const item = tool as { name: string, parameters: { required?: string[], [key: string]: unknown }, execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown> }; tools.set(item.name, item) } },
  }, { dataDir: join(root, 'lt.sqlite') })
  const submit = tools.get('longterm_submit')
  assert.ok(submit)
  assert.deepEqual(submit.parameters.required?.sort(), ['fields', 'summary'])
  const properties = (submit.parameters as { properties?: Record<string, unknown> }).properties ?? {}
  assert.equal(properties['body'], undefined, '提交工具不应再接受自由 body')
  assert.equal(typeof properties['artifacts'], 'object')
})

test('提交里再带文件正文会被拒绝，工作区不会被写入', () => {
  const { store, goalId, taskId, workspace } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const result = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: 'x', fields: { result: 'ok' }, files: { 'note.txt': '正文' } } })
  assert.equal(result.accepted, false)
  assert.equal(result.rejected, true)
  assert.match(result.violations.join('；'), /files/)
  assert.equal(existsSync(join(workspace, 'note.txt')), false, '被拒绝的提交不能写工作区')
  store.close()
})

test('产物按路径提交，哈希由程序算出并回填', () => {
  const { store, goalId, taskId, workspace } = setup(['result.json'])
  mkdirSync(join(workspace, 'out'), { recursive: true })
  writeFileSync(join(workspace, 'out', 'result.json'), '{"value":2}')
  const claimed = store.claimExecutor(goalId, taskId)
  const result = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '完成', fields: { result: '2' }, artifacts: { 'result.json': 'out/result.json' } } })
  assert.equal(result.accepted, true)
  assert.deepEqual(result.violations, [])
  assert.equal(result.facts?.taskId, taskId)
  assert.equal(result.facts?.contractVersion, 1)
  assert.equal(typeof result.facts?.executionEpoch, 'number')
  const artifact = result.facts?.artifacts?.['result.json']
  assert.ok(artifact, '程序应回填产物路径和哈希')
  assert.match(artifact.path, /out\/result\.json$/)
  assert.match(artifact.hash, /^file:[0-9a-f]{64}:/)
  store.close()
})

test('产物路径缺失时明确反馈，且不产生正式提交', () => {
  const { store, goalId, taskId } = setup(['result.json'])
  const claimed = store.claimExecutor(goalId, taskId)
  const result = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '完成', fields: { result: '2' }, artifacts: { 'result.json': 'out/missing.json' } } })
  assert.equal(result.accepted, false)
  assert.equal(result.rejected, true)
  assert.match(result.violations.join('；'), /result\.json/)
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(taskId) as { n: number }
  assert.equal(Number(count.n), 0)
  store.close()
})

test('同一份提交重复调用是幂等的，换内容则不能替换已冻结的交付', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  const first = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '完成', fields: { result: '2' } } })
  // The same content in another key order is the same submission.
  const again = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { fields: { result: '2' }, summary: '完成' } })
  assert.equal(again.recovered, true)
  assert.equal(again.submissionId, first.submissionId)
  // The older shape that put the values at the top level is the same too.
  const legacy = store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '完成', result: '2' } })
  assert.equal(legacy.recovered, true)
  assert.equal(legacy.submissionId, first.submissionId)
  // A different content never replaces a frozen delivery.
  assert.throws(() => store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '换个说法', fields: { result: '3' } } }), (error: LoopError) => error.code === 'STATE')
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(taskId) as { n: number }
  assert.equal(Number(count.n), 1)
  store.close()
})

test('权限与纪元在任何写入之前校验', () => {
  const { store, goalId, taskId } = setup()
  const claimed = store.claimExecutor(goalId, taskId)
  assert.throws(() => store.submit({ taskId, attemptId: claimed.attemptId, sessionId: 'executor:别人的会话', body: { summary: 'x', fields: { result: '2' } } }), (error: LoopError) => error.code === 'AUTH')
  const count = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(taskId) as { n: number }
  assert.equal(Number(count.n), 0)
  store.stop(goalId, 'user:ada')
  assert.throws(() => store.submit({ taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: 'x', fields: { result: '2' } } }), (error: LoopError) => error.code === 'EPOCH' || error.code === 'STOPPED')
  const after = store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(taskId) as { n: number }
  assert.equal(Number(after.n), 0)
  store.close()
})

test('提交规范化只保留一份形状', () => {
  const contract = { requiredArtifacts: ['result.json', 'submission.json'] }
  const fromTop = normalizeSubmissionBody({ summary: '完成', 'result.json': 'out/r.json', fields: { result: '2' } }, contract)
  assert.deepEqual(fromTop.violations, [])
  assert.deepEqual(fromTop.body.artifacts, { 'result.json': 'out/r.json' })
  assert.deepEqual(fromTop.body.fields, { result: '2' })
  const fromArtifacts = normalizeSubmissionBody({ summary: '完成', fields: { result: '2' }, artifacts: { 'result.json': 'out/r.json' } }, contract)
  assert.deepEqual(fromArtifacts.body, fromTop.body)
  const conflicting = normalizeSubmissionBody({ summary: '完成', fields: { result: '2' }, 'result.json': 'out/a.json', artifacts: { 'result.json': 'out/b.json' } }, contract)
  assert.match(conflicting.violations.join('；'), /两个不同的路径/)
})
