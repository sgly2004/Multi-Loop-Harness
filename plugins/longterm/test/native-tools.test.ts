import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermEngine, type RoleReply, type RoleTurn } from '../src/engine.ts'
import { buildOwnerInput } from '../src/owner-input.ts'
import { LongTermStore, type RoleSpec } from '../src/store.ts'
import { registerLongTermTools } from '../src/tools.ts'

test('真实工具能创建合同、改路线，并走到执行和验收', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-native-'))
  process.env.DSH_HOME = root
  const tools = new Map<string, { name: string, parameters: { required?: string[] }, execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown> }>()
  registerLongTermTools({
    tools: { register(tool) { const item = tool as { name: string, parameters: { required?: string[] }, execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown> }; tools.set(item.name, item) } },
  }, { dataDir: join(root, 'lt.sqlite') })
  const store = (await import('../src/host.ts')).runtime({ dataDir: join(root, 'lt.sqlite') }).store
  const engine = (await import('../src/host.ts')).runtime({ dataDir: join(root, 'lt.sqlite') }).engine
  const created = store.createGoal({
    actorId: 'user:ada', title: '原生', goal: '看清调用链', workspace: join(root, 'ws'),
    mandate: { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 20, concurrency: 2, modelRoute: 'scripted-1' },
  })
  const owner = store.owner(created.id).sessionId
  const exec = { agent: { id: owner } }
  const create = tools.get('longterm_create_task')
  const relate = tools.get('longterm_relate')
  const confirm = tools.get('longterm_confirm_contract')
  assert.ok(create && relate && confirm)
  assert.ok(create.parameters.required?.includes('metrics'))
  assert.ok(create.parameters.required?.includes('verificationPlan'))
  await assert.rejects(() => create.execute({ id: created.id, title: '缺指标', objective: 'x', rationale: 'x', executor: {}, reviewer: {} }, exec), /metrics|verificationPlan/)
  const role = (name: string, skill: string, artifacts: string[] = ['submission.json']) => ({
    role: name, instruction: name, skills: [skill], inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'], requiredArtifacts: artifacts }, modelRoute: 'scripted-1',
  })
  const made = await create.execute({
    id: created.id, title: '探针', objective: '得到 2', rationale: '先看调用链',
    metrics: ['结果等于 2'], verificationPlan: '隐藏样本：注入故障后仍得到 2',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  const other = store.createGoal({
    actorId: 'user:ada', title: '另一个', goal: '别的', workspace: join(root, 'other'),
    mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 4, concurrency: 1, modelRoute: 'scripted-1' },
  })
  const foreign = await create.execute({
    id: other.id, title: '外部', objective: '外部', rationale: '外部',
    metrics: ['有结果'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, { agent: { id: store.owner(other.id).sessionId } }) as { taskId: string }
  const denied = await relate.execute({ id: created.id, from: foreign.taskId, to: made.taskId, reason: '跨目标', blocks: false }, exec) as { code?: string }
  assert.equal(denied.code, 'AUTH')
  const missing = await relate.execute({ id: created.id, from: '不存在', to: made.taskId, reason: '没有', blocks: false }, exec) as { code?: string }
  assert.equal(missing.code, 'DEP')
  const upstream = await create.execute({
    id: created.id, title: '来源', objective: '提供依据', rationale: '认识来源',
    metrics: ['有依据'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  await relate.execute({ id: created.id, from: upstream.taskId, to: made.taskId, reason: '只作认识来源', blocks: true }, exec)
  assert.equal(store.blockers(made.taskId).length, 1)
  await relate.execute({ id: created.id, from: upstream.taskId, to: made.taskId, reason: '只作认识来源', blocks: false }, exec)
  assert.equal(store.blockers(made.taskId).length, 0)
  const dep = store.db.prepare('SELECT 1 FROM lt_deps WHERE task_id = ? AND depends_on = ?').get(made.taskId, upstream.taskId)
  assert.equal(dep, undefined)
  await relate.execute({ id: created.id, from: upstream.taskId, to: made.taskId, reason: '只作认识来源', blocks: false }, exec)
  const view = store.view(created.id) as { tasks: { id: string, metrics: string[] | null, verificationPlan: string | null, sources: { blocks: boolean }[] }[] }
  const probe = view.tasks.find(task => task.id === made.taskId)
  assert.deepEqual(probe?.metrics, ['结果等于 2'])
  assert.equal(probe?.verificationPlan, '隐藏样本：注入故障后仍得到 2')
  assert.equal(probe?.sources[0]?.blocks, false)
  const mapRejected = await tools.get('longterm_map')!.execute({ id: created.id, patch: { links: [] } }, exec) as { code?: string }
  assert.equal(mapRejected.code, 'CONTRACT')
  const prompts: string[] = []
  engine.launch(created.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      prompts.push(turn.prompt)
      if (turn.role === 'executor') {
        return { text: 'ok', sessionId: 'exec', files: { 'submission.json': JSON.stringify({ summary: '探针', fields: { result: '2' } }) } }
      }
      return { text: JSON.stringify({ verdict: 'PASS', score: 1, defects: [], evidence: ['结果等于 2'] }), sessionId: 'review' }
    },
  })
  await engine.whenIdle(created.id)
  const executorPrompt = prompts.find(prompt => prompt.includes('角色：executor') && prompt.includes('结果等于 2'))
  const reviewerPrompt = prompts.find(prompt => prompt.includes('角色：reviewer') && prompt.includes('得到 2'))
  assert.match(executorPrompt ?? '', /结果等于 2/)
  assert.doesNotMatch(executorPrompt ?? '', /隐藏样本/)
  assert.match(reviewerPrompt ?? '', /结果等于 2/)
  assert.match(reviewerPrompt ?? '', /隐藏样本/)
  const state = buildOwnerInput(store, created.id, [{ id: 'initial', type: 'start' }], [], 0)
  assert.match(state, /longterm_relate/)
  assert.match(state, /longterm_confirm_contract/)
  assert.equal(tools.has('longterm_state'), false)
  const inspected = await tools.get('longterm_get')!.execute({ taskId: made.taskId }, exec) as { id: string }
  assert.equal(inspected.id, made.taskId)
  assert.match(readFileSync(new URL('../skills/longterm-owner/SKILL.md', import.meta.url), 'utf8'), /你是这个长期目标的唯一路线维护者/)
  assert.match(readFileSync(new URL('../skills/longterm-owner/SKILL.md', import.meta.url), 'utf8'), /longterm_relate/)

  const conflicted = store.createTask(created.id, owner, {
    title: '旧冲突', kind: 'decision', objective: '旧任务', rationale: '两套指标',
    executor: { ...role('executor', 'investigate'), acceptanceCriteria: ['执行口径'] },
    reviewer: { ...role('reviewer', 'independent-review'), acceptanceCriteria: ['验收口径'] },
  })
  const claimed = store.claimExecutor(created.id, conflicted.taskId)
  writeFileSync(join(claimed.dir, 'submission.json'), JSON.stringify({ summary: '旧', fields: { result: '1' } }))
  const submitted = store.submit({ taskId: conflicted.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '旧', fields: { result: '1' } } })
  const bound = store.beginReview(conflicted.taskId, submitted.submissionId)
  const reviewed = store.review({ taskId: conflicted.taskId, submissionId: submitted.submissionId, reviewerSessionId: bound.sessionId, verdict: 'PASS', defects: [], evidence: [] })
  assert.equal(reviewed.status, 'todo')
  assert.match(JSON.stringify(store.view(created.id)), /Owner 还没有确认同一份指标/)
  await confirm.execute({ id: created.id, taskId: conflicted.taskId, metrics: ['唯一指标'], verificationPlan: '' }, exec)
  assert.equal(store.contractView(conflicted.taskId).conflict, false)

  const broken = await create.execute({
    id: created.id, title: '认领失败', objective: '目录不可写', rationale: '中途失败',
    metrics: ['能写'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  chmodSync(join(root, 'ws', '.longterm', 'attempts'), 0o555)
  assert.throws(() => store.claimExecutor(created.id, broken.taskId))
  chmodSync(join(root, 'ws', '.longterm', 'attempts'), 0o755)
  const detail = store.provider.getTaskDetail(broken.taskId, { activityLimit: 1 })
  assert.equal(detail.activeClaim, undefined)
  const running = store.db.prepare(`SELECT id FROM lt_attempts WHERE task_id = ? AND status = 'running'`).get(broken.taskId)
  assert.equal(running, undefined)

  mkdirSync(join(root, 'ws', 'pack'))
  const directory = await create.execute({
    id: created.id, title: '目录证据', objective: '不能把目录当完整证据', rationale: '范围',
    metrics: ['点名文件'], verificationPlan: '',
    executor: role('executor', 'investigate', ['pack']), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  const dirClaim = store.claimExecutor(created.id, directory.taskId)
  const dirSubmit = store.submit({
    taskId: directory.taskId, attemptId: dirClaim.attemptId, sessionId: dirClaim.sessionId,
    body: { summary: '目录', fields: { result: '1' }, pack: 'pack' },
  })
  assert.equal(dirSubmit.rejected, true)
  assert.match(dirSubmit.violations.join(' '), /目录/)

  const sealed = await create.execute({
    id: created.id, title: '读不到', objective: '初始化失败', rationale: '验收前读文件',
    metrics: ['读得到'], verificationPlan: '',
    executor: role('executor', 'investigate', ['secret.txt']), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  const sealClaim = store.claimExecutor(created.id, sealed.taskId)
  const secret = join(root, 'ws', 'secret.txt')
  writeFileSync(secret, 'hidden')
  chmodSync(secret, 0)
  const sealSubmit = store.submit({
    taskId: sealed.taskId, attemptId: sealClaim.attemptId, sessionId: sealClaim.sessionId,
    body: { summary: '藏', fields: { result: '1' }, 'secret.txt': 'secret.txt' },
  })
  assert.equal(sealSubmit.rejected, true)
  assert.match(sealSubmit.violations.join(' '), /无法读取/)
  chmodSync(secret, 0o644)
  const initTask = await create.execute({
    id: created.id, title: '验收初始化', objective: '合同读失败', rationale: '初始化',
    metrics: ['有结果'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, exec) as { taskId: string }
  const initClaim = store.claimExecutor(created.id, initTask.taskId)
  writeFileSync(join(initClaim.dir, 'submission.json'), JSON.stringify({ summary: '初始化', fields: { result: '1' } }))
  const initSubmit = store.submit({
    taskId: initTask.taskId, attemptId: initClaim.attemptId, sessionId: initClaim.sessionId,
    body: { summary: '初始化', fields: { result: '1' } },
  })
  store.db.prepare('UPDATE lt_task_meta SET metrics_json = ? WHERE task_id = ?').run('{', initTask.taskId)
  let modelCalled = false
  await engine.reviewSubmission(created.id, initTask.taskId, initSubmit.submissionId, {
    async complete() { modelCalled = true; throw new Error('验收不该调用模型') },
  })
  assert.equal(modelCalled, false)
  const reviewerAttempt = store.db.prepare(`SELECT status FROM lt_attempts WHERE task_id = ? AND role = 'reviewer'`).get(initTask.taskId) as { status: string }
  assert.equal(reviewerAttempt.status, 'failed')
  assert.equal(store.provider.getTask(initTask.taskId).status, 'in_review')

  const short = store.createGoal({
    actorId: 'user:ada', title: '预算', goal: '只剩一次', workspace: join(root, 'short'),
    mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls: 1, concurrency: 1, modelRoute: 'scripted-1' },
  })
  await create.execute({
    id: short.id, title: '差一次', objective: '执行需要两次', rationale: '预算',
    metrics: ['有结果'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, { agent: { id: store.owner(short.id).sessionId } })
  engine.launch(short.id, { async complete() { throw new Error('预算不足不该执行') } })
  await engine.whenIdle(short.id)
  assert.equal(store.goal(short.id)['status'], 'active')
  assert.equal(Number(store.goal(short.id)['model_calls']), 0)
  const notice = store.db.prepare(`SELECT type FROM lt_events WHERE long_term_id = ? AND type = 'budget.short'`).get(short.id) as { type: string }
  assert.equal(notice.type, 'budget.short')

  const resume = store.createGoal({
    actorId: 'user:ada', title: '接续', goal: '第二次调用要计费', workspace: join(root, 'resume'),
    mandate: { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 8, concurrency: 1, modelRoute: 'scripted-1' },
  })
  await create.execute({
    id: resume.id, title: '接续任务', objective: '原会话停了', rationale: '计费',
    metrics: ['有结果'], verificationPlan: '',
    executor: role('executor', 'investigate'), reviewer: role('reviewer', 'independent-review'),
  }, { agent: { id: store.owner(resume.id).sessionId } })
  engine.launch(resume.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: [] }), sessionId: 'review-2' }
      if (turn.prompt.includes('原会话已确认不可用')) {
        return { text: 'ok', sessionId: 'next', files: { 'submission.json': JSON.stringify({ summary: '接上', fields: { result: '1' } }) } }
      }
      if (turn.resumeSessionId) throw new Error('会话不存在')
      return { text: '', source: 'tool', sessionId: 'dead-session' }
    },
  })
  await engine.whenIdle(resume.id)
  assert.equal(store.provider.getTask(store.tasks(resume.id)[0].id).status, 'done')
  const runs = store.db.prepare(`SELECT role, state, error FROM lt_runs WHERE long_term_id = ?`).all(resume.id)
  assert.equal(Number(store.goal(resume.id)['model_calls']), 4, JSON.stringify(runs))
})

test('接续不占用其他预留，旧合同不能按新指标通过', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-budget-'))
  const db = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(db)
  const created = db.createGoal({
    actorId: 'user:ada', title: '预算', goal: '留下验收预留', workspace: join(root, 'ws'),
    mandate: { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 4, concurrency: 2, modelRoute: 'scripted-1' },
  })
  const owner = db.owner(created.id).sessionId
  const spec = (name: string, skill: string): RoleSpec => ({
    role: name, instruction: name, skills: [skill], inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'], requiredArtifacts: ['submission.json'] }, modelRoute: 'scripted-1',
  })
  const task = db.createTask(created.id, owner, {
    title: '接续', kind: 'execution', objective: '接上', rationale: '预算',
    metrics: ['有结果'], verificationPlan: '',
    executor: spec('executor', 'investigate'), reviewer: spec('reviewer', 'independent-review'),
  })
  assert.equal(db.reserve(created.id, 1), true)
  let continued = false
  engine.launch(created.id, {
    async complete(turn: RoleTurn): Promise<RoleReply> {
      if (turn.prompt.includes('原会话已确认不可用')) {
        continued = true
        return { text: 'ok', files: { 'submission.json': JSON.stringify({ summary: '接上', fields: { result: '1' } }) } }
      }
      if (turn.resumeSessionId) throw new Error('会话不存在')
      return { text: '', source: 'tool', sessionId: 'dead-session' }
    },
  })
  await engine.whenIdle(created.id)
  assert.equal(continued, false)
  assert.equal(db.held(created.id), 1)
  assert.equal(Number(db.goal(created.id)['model_calls']), 2)
  assert.notEqual(db.provider.getTask(task.taskId).status, 'done')
  db.release(created.id, 1)

  const versioned = db.createTask(created.id, owner, {
    title: '版本', kind: 'execution', objective: '绑定版本', rationale: '合同',
    metrics: ['旧指标'], verificationPlan: '旧方案',
    executor: spec('executor', 'investigate'), reviewer: spec('reviewer', 'independent-review'),
  })
  const claimed = db.claimExecutor(created.id, versioned.taskId)
  writeFileSync(join(claimed.dir, 'submission.json'), JSON.stringify({ summary: '旧', fields: { result: '1' } }))
  const submitted = db.submit({ taskId: versioned.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '旧', fields: { result: '1' } } })
  assert.equal(submitted.accepted, true)
  const version = db.db.prepare('SELECT contract_version FROM lt_submissions WHERE id = ?').get(submitted.submissionId) as { contract_version: number }
  assert.equal(Number(version.contract_version), 1)
  assert.throws(() => db.confirmContract(created.id, owner, versioned.taskId, ['新指标'], ''), /不能改合同/)
  db.db.prepare('UPDATE lt_task_meta SET contract_version = contract_version + 1 WHERE task_id = ?').run(versioned.taskId)
  const bound = db.beginReview(versioned.taskId, submitted.submissionId)
  const reviewed = db.review({
    taskId: versioned.taskId, submissionId: submitted.submissionId, reviewerSessionId: bound.sessionId,
    verdict: 'PASS', defects: [], evidence: [],
  })
  assert.equal(reviewed.status, 'todo')
  const defects = db.db.prepare('SELECT defects_json FROM lt_reviews WHERE submission_id = ?').get(submitted.submissionId) as { defects_json: string }
  assert.match(defects.defects_json, /不能按新指标验收/)
  db.close()
})
