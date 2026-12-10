import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermEngine } from '../src/engine.ts'
import { LongTermStore } from '../src/store.ts'
import { runtime } from '../src/host.ts'
import { registerLongTermTools } from '../src/tools.ts'

function fixture(native = false) {
  const workspace = mkdtempSync(join(tmpdir(), 'lt70-contract-'))
  process.env.DSH_HOME = workspace
  const config = { dataDir: join(workspace, 'lt.sqlite') }
  const store = native ? runtime(config).store : new LongTermStore(config.dataDir)
  const engine = native ? runtime(config).engine : new LongTermEngine(store)
  const goal = store.createGoal({
    actorId: 'user:test', title: '合同', goal: '核对结果', workspace,
    mandate: { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 12, concurrency: 1, modelRoute: 'fixture' },
  })
  const owner = store.owner(goal.id).sessionId
  function create(executor?: Parameters<typeof store.createTask>[2]['executor']) {
    return store.createTask(goal.id, owner, {
      title: '交付', objective: '计算 2+2', kind: 'execution', rationale: '',
      ...(executor ? { executor } : {}),
    }).taskId
  }
  return { workspace, config, store, engine, goal, owner, create }
}

test('目标和 summary 经原生工具创建、提交和验收，首次通过', async () => {
  const { config, store, engine, goal, owner } = fixture(true)
  const tools = new Map<string, { execute(args: Record<string, unknown>, exec: unknown): Promise<unknown> }>()
  registerLongTermTools({ tools: { register(tool) {
    const item = tool as { name: string, execute(args: Record<string, unknown>, exec: unknown): Promise<unknown> }
    tools.set(item.name, item)
  } } }, config)
  const input = { id: goal.id, title: '加法', objective: '计算 2+2' }
  const { taskId } = await tools.get('longterm_create_task')!.execute(input, { agent: { id: owner } }) as { taskId: string }
  assert.deepEqual(store.contractView(taskId).metrics, [input.objective])
  const executor = JSON.parse(String(store.meta(taskId)['executor_json']))
  assert.deepEqual(executor.skills, ['investigate'])
  assert.equal(executor.modelRoute, 'fixture')
  engine.launch(goal.id, {
    async complete(turn) {
      const chat = `fixture-${turn.role}`
      store.rememberChat(turn.attemptId!, chat)
      const caller = { agent: { id: chat } }
      if (turn.role === 'executor') {
        const result = await tools.get('longterm_submit')!.execute({ summary: '2+2 等于 4' }, caller) as { accepted: boolean }
        assert.equal(result.accepted, true)
        assert.equal(store.provider.getTask(taskId).status, 'in_progress')
      } else {
        assert.match(turn.prompt, /2\+2 等于 4/)
        await tools.get('longterm_review')!.execute({ verdict: 'PASS', defects: [], evidence: ['独立计算得 4'] }, caller)
      }
      return { text: '', sessionId: chat, source: 'tool' }
    },
  })
  await engine.whenIdle(goal.id)
  assert.equal(store.provider.getTask(taskId).status, 'done')
  assert.equal(store.goal(goal.id)['model_calls'], 2)
  const row = store.db.prepare("SELECT id FROM lt_attempts WHERE task_id = ? AND role = 'executor'").get(taskId)
  assert.equal(existsSync(join(store.goal(goal.id)['workspace'] as string, '.longterm', 'attempts', String(row?.['id']), 'submission.json')), false)
  store.close()
})

test('路径产物无需预声明，验收可读取实际 CSV，重放不写盘或扣费', () => {
  const { workspace, store, goal, create } = fixture()
  const taskId = create()
  const claim = store.claimExecutor(goal.id, taskId)
  const path = join(workspace, 'report.csv')
  writeFileSync(path, 'name,count\na,4\n')
  const input = { ...claim, taskId, body: { summary: '合计 4', fields: { totals: { a: 4, b: 0 } }, artifacts: { csv: 'report.csv' } } }
  const first = store.submitDuringTurn(input)
  assert.equal(first.accepted, true)
  const before = statSync(path).mtimeMs
  const again = store.submitDuringTurn({ ...input, body: { ...input.body, fields: { totals: { b: 0, a: 4 } } } })
  assert.equal(again.submissionId, first.submissionId)
  assert.equal(again.recovered, true)
  assert.equal(statSync(path).mtimeMs, before)
  assert.equal(store.goal(goal.id)['model_calls'], 0)
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions').get()?.['n'], 1)
  store.markTurnSucceeded(claim.attemptId)
  const reviewer = store.beginReview(taskId, first.submissionId)
  store.rememberChat(reviewer.attemptId, 'csv-review')
  assert.match(JSON.stringify(store.observeFromCaller('csv-review', 'csv', 'text')), /name,count/)
  store.close()
})

test('声明的字段、产物和技能检查仍然生效', () => {
  const { store, goal, create } = fixture()
  const blocked = create({ skills: ['unknown-fixture-skill'] })
  assert.throws(() => store.claimExecutor(goal.id, blocked), { code: 'SKILL' })
  const taskId = create({ outputContract: { requiredFields: ['total'], requiredArtifacts: ['report.csv'] } })
  const claim = store.claimExecutor(goal.id, taskId)
  const result = store.submitDuringTurn({ ...claim, taskId, body: { summary: '合计 4' } })
  assert.equal(result.accepted, false)
  assert.match(result.violations.join(' '), /total.*report\.csv/)
  store.close()
})

test('合同快照和提交后的产物变化均拒绝，变化的文件不能进入验收', () => {
  const { workspace, store, goal, create } = fixture()
  const path = join(workspace, 'report.csv')
  writeFileSync(path, '4')
  const taskId = create()
  const claim = store.claimExecutor(goal.id, taskId)
  const input = { ...claim, taskId, body: { summary: '合计 4', artifacts: { csv: 'report.csv' } } }
  const version = store.db.prepare('UPDATE lt_task_meta SET contract_version = ? WHERE task_id = ?')
  version.run(2, taskId)
  assert.throws(() => store.submitDuringTurn(input), { code: 'STALE' })
  version.run(1, taskId)
  const record = store.submitDuringTurn(input)
  assert.equal(record.facts?.contractVersion, 1)
  writeFileSync(path, '5')
  assert.throws(() => store.submitDuringTurn(input), { code: 'STALE' })
  store.markTurnSucceeded(claim.attemptId)
  assert.equal(store.submissionProducerTurnSucceeded(record.submissionId), false)
  assert.notEqual(store.provider.getTask(taskId).status, 'in_review')
  store.close()
})

test('判定记录之后文件变化，回合结束时不能生效为 PASS', () => {
  const { workspace, store, goal, create } = fixture()
  const path = join(workspace, 'report.csv')
  writeFileSync(path, '4')
  const taskId = create()
  const claim = store.claimExecutor(goal.id, taskId)
  const sub = store.submit({ ...claim, taskId, body: { summary: '合计 4', artifacts: { csv: 'report.csv' } } })
  const reviewer = store.beginReview(taskId, sub.submissionId)
  store.reviewDuringTurn({ taskId, submissionId: sub.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: [] })
  writeFileSync(path, '5')
  store.markTurnSucceeded(reviewer.attemptId)
  assert.equal(store.provider.getTask(taskId).status, 'todo')
  assert.equal(store.db.prepare('SELECT verdict FROM lt_reviews WHERE submission_id = ?').get(sub.submissionId)?.['verdict'], 'REVISE')
  store.close()
})
