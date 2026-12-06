import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TaskboardError } from '../../taskboard/vendor/lib/domain/index.js'
import { extractJson, LongTermEngine } from '../src/engine.ts'
import { LoopError } from '../src/errors.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'scripted-1'

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 40, concurrency: 4, modelRoute: route, ...extra }
}

function role(name: string, skill: string, instruction: string): RoleSpec {
  return {
    role: name,
    instruction,
    skills: [skill],
    inputRefs: ['workspace'],
    outputContract: { requiredArtifacts: ['submission.json'], requiredFields: ['result'] },
    acceptanceCriteria: ['fields.result 必须来自这次提交'],
    modelRoute: route,
  }
}

function temp(): string {
  return join(mkdtempSync(join(tmpdir(), 'lt-')), 'lt.sqlite')
}

function open(path: string, now = () => 1_700_000_000_000) {
  const store = new LongTermStore(path, now)
  return { store, engine: new LongTermEngine(store, join(path, '..', 'loop.jsonl')) }
}

test('场景 A：脚本化模型自主改路线并完成', async () => {
  const path = temp()
  const { store, engine } = open(path)
  const created = store.createGoal({
    actorId: 'user:ada',
    title: '把 f(4) 算出来',
    goal: '在本地两个方案里找出能算 f(n)=n*n+1 的实现，并交付 f(4)。',
    contract: { version: 1, destination: '在本地两个方案里找出能算 f(n)=n*n+1 的实现，并交付 f(4)。', background: '', constraints: '', deliverables: 'f(4)', allowedConclusions: '', criteria: [{ id: 'C1', text: '交付经检验的 f(4)' }] },
    workspace: join(path, '..', 'ws'),
    mandate: mandate(),
  })
  const view = await engine.run(created.id, scenarioA(store)) as View
  assert.equal(view.status, 'completed')
  assert.match(String(view.finalReport), /17/)
  assert.ok(view.map.fog.length > 0)
  const titles = Object.fromEntries(view.tasks.map(task => [task.title, task]))
  assert.equal(titles['方案 A 探针'].phase, 'accepted')
  assert.equal(titles['方案 B 探针'].attemptCount, 1)
  assert.deepEqual(titles['方案 B 探针'].reviews.map(review => review.verdict), ['PASS'])
  assert.equal(titles['实现方案 A'].phase, 'cancelled')
  assert.equal(titles['实现方案 B'].phase, 'accepted')
  assert.equal(titles['汇总'].phase, 'accepted')
  assert.equal(titles['汇总'].blockers.length, 0)
  assert.ok(view.milestones.length >= 1)
  assert.equal(view.runs.every(run => run.model === route), true)
  assert.equal(view.tasks.every(task => task.phase !== 'executing' && task.phase !== 'reviewing'), true)
  const createdB = store.trace.findIndex(item => item.type === 'task.created' && (item.detail as { taskId: string }).taskId === titles['实现方案 B'].id)
  const reviewedC = store.trace.findIndex(item => item.type === 'task.reviewed' && (item.detail as { taskId: string }).taskId === titles['选择方案'].id)
  assert.ok(createdB > reviewedC)
  assert.ok(store.trace.some(item => item.type === 'dependency.replaced'))
  assert.equal(store.trace.filter(item => item.type === 'task.created').every(item => String((item.detail as { by: string }).by).startsWith('owner:')), true)
  store.close()
  if (process.env.LONGTERM_SAVE) copyFileSync(path, process.env.LONGTERM_SAVE)
})

test('场景 B：证据不足时结束，不编造正结果', async () => {
  const path = temp()
  const { store, engine } = open(path)
  const created = store.createGoal({
    actorId: 'user:ada', title: '寻找不存在的材料', goal: '找到一份满足目标的本地材料。', workspace: join(path, '..', 'ws'), mandate: mandate(),
  })
  const view = await engine.run(created.id, scenarioB()) as View
  assert.equal(view.status, 'exhausted')
  assert.match(String(view.finalReport), /未找到/)
  assert.equal(view.tasks.length, 1)
  assert.equal(view.tasks[0].phase, 'accepted')
  assert.match(JSON.stringify(view.tasks[0].submissions), /no source found/)
  store.close()
})

test('场景 C：权限、幂等、预算、重启和停止', async () => {
  const path = temp()
  const clock = { t: 1_700_000_000_000 }
  const { store, engine } = open(path, () => clock.t)
  const created = store.createGoal({
    actorId: 'user:ada', title: '可靠性', goal: '只验证控制流。', workspace: join(path, '..', 'ws'), mandate: mandate({ maxModelCalls: 4 }),
  })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '探针', kind: 'decision', objective: '写出 result', rationale: '验证提交',
    executor: role('执行', 'investigate', '探针'), reviewer: role('验收', 'independent-review', '只看提交'),
  })
  const blocked = store.createTask(created.id, owner.sessionId, {
    title: '坏技能', kind: 'decision', objective: 'x', rationale: 'x',
    executor: { ...role('执行', 'investigate', 'x'), skills: ['missing-skill'] },
    reviewer: role('验收', 'independent-review', 'x'),
  })
  assert.ok(blocked.skillBlock)
  assert.throws(() => store.claimExecutor(created.id, blocked.taskId), (error: LoopError) => error.code === 'SKILL')
  const split = store.createTask(created.id, owner.sessionId, {
    title: '换模型', kind: 'execution', objective: 'x', rationale: 'x',
    executor: { ...role('执行', 'investigate', 'x'), modelRoute: 'grok-expensive' },
    reviewer: { ...role('验收', 'independent-review', 'x'), modelRoute: 'composer-2.5' },
  })
  const splitMeta = store.meta(split.taskId)
  assert.equal(JSON.parse(String(splitMeta['executor_json'])).modelRoute, 'grok-expensive')
  assert.equal(JSON.parse(String(splitMeta['reviewer_json'])).modelRoute, 'composer-2.5')
  assert.throws(() => store.createTask(created.id, owner.sessionId, {
    title: '没模型', kind: 'execution', objective: 'x', rationale: 'x',
    executor: { ...role('执行', 'investigate', 'x'), modelRoute: '' },
    reviewer: role('验收', 'independent-review', 'x'),
  }), (error: LoopError) => error.code === 'ROUTE')

  const first = store.claimExecutor(created.id, task.taskId)
  assert.throws(() => store.claimExecutor(created.id, task.taskId))
  assert.throws(() => store.provider.moveStatus(task.taskId as never, store.provider.getTask(task.taskId).version, 'done', {
    kind: 'agent', actorId: first.sessionId, sessionId: first.sessionId, agentId: first.sessionId,
  }), (error: TaskboardError) => error.code === 'TASK_HUMAN_AUTHORITY_REQUIRED')
  store.markExitWithoutSubmission(task.taskId, first.attemptId, first.sessionId)
  assert.equal(store.provider.getTask(task.taskId).status, 'in_progress')
  assert.equal((store.db.prepare('SELECT status FROM lt_attempts WHERE id = ?').get(first.attemptId) as { status: string }).status, 'needs_recovery')
  store.markExitWithoutSubmission(task.taskId, first.attemptId, first.sessionId)
  store.markExitWithoutSubmission(task.taskId, first.attemptId, first.sessionId)
  assert.notEqual(store.provider.getTask(task.taskId).status, 'done')
  assert.equal(store.provider.getTask(task.taskId).status, 'blocked')

  const again = store.createTask(created.id, owner.sessionId, {
    title: '第二次', kind: 'execution', objective: '提交', rationale: '恢复',
    executor: role('执行', 'investigate', '第二次'), reviewer: role('验收', 'independent-review', '只看提交'),
    idempotencyKey: 'same',
  })
  const duplicate = store.createTask(created.id, owner.sessionId, {
    title: '第二次', kind: 'execution', objective: '提交', rationale: '恢复',
    executor: role('执行', 'investigate', '第二次'), reviewer: role('验收', 'independent-review', '只看提交'),
    idempotencyKey: 'same',
  })
  assert.equal(duplicate.taskId, again.taskId)
  const claimed = store.claimExecutor(created.id, again.taskId)
  const body = { summary: 'done', fields: { result: 'ok' } }
  const submitted = store.submit({ taskId: again.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  const recovered = store.submit({ taskId: again.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body })
  assert.equal(recovered.recovered, true)
  assert.equal(recovered.submissionId, submitted.submissionId)
  assert.throws(() => store.review({
    taskId: again.taskId, submissionId: submitted.submissionId, reviewerSessionId: claimed.sessionId, verdict: 'PASS', defects: [], evidence: [],
  }), (error: LoopError) => error.code === 'AUTH')
  const reviewer = store.beginReview(again.taskId, submitted.submissionId)
  store.review({
    taskId: again.taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'REVISE', defects: ['缺对照'], evidence: ['submission'],
  })
  assert.equal(store.provider.getTask(again.taskId).status, 'todo')
  const second = store.claimExecutor(created.id, again.taskId)
  const submitted2 = store.submit({ taskId: again.taskId, attemptId: second.attemptId, sessionId: second.sessionId, body })
  assert.throws(() => store.review({
    taskId: again.taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: [],
  }), (error: LoopError) => error.code === 'STALE')
  const reviewer2 = store.beginReview(again.taskId, submitted2.submissionId)
  store.stop(created.id, 'user:ada')
  assert.throws(() => store.review({
    taskId: again.taskId, submissionId: submitted2.submissionId, reviewerSessionId: reviewer2.sessionId, verdict: 'PASS', defects: [], evidence: [],
  }), (error: LoopError) => error.code === 'EPOCH')
  assert.throws(() => store.claimExecutor(created.id, again.taskId), (error: LoopError) => error.code === 'STOPPED' || error.code === 'EPOCH' || error.code === 'STATE')
  store.close()

  const restarted = new LongTermStore(path, () => clock.t)
  const recoveredState = restarted.recover()
  assert.equal(recoveredState.orphaned.length, 0)
  assert.equal((restarted.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE status = 'running'`).get() as { n: number }).n, 0)
  restarted.close()

  const waitPath = temp()
  const waitClock = { t: 1_000 }
  const waiting = open(waitPath, () => waitClock.t)
  const goal = waiting.store.createGoal({
    actorId: 'user:ada', title: '等待', goal: '等一下再结束。', workspace: join(waitPath, '..', 'ws'), mandate: mandate(),
  })
  const firstRun = await waiting.engine.run(goal.id, {
    async complete(turn) {
      if (turn.role !== 'owner') return { text: '{}', sessionId: 'x' }
      if (!turn.prompt.includes('timer.fallback')) return { text: JSON.stringify({ actions: [{ type: 'wait', minutes: 1, reason: '等材料' }] }), sessionId: 'owner' }
      return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'exhausted', report: '等到了，但无正式成果。' }] }), sessionId: 'owner' }
    },
  }) as View
  assert.equal(firstRun.status, 'waiting')
  waitClock.t += 61_000
  const secondRun = await waiting.engine.run(goal.id, {
    async complete() {
      return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'exhausted', report: '等到了，但无正式成果。' }] }), sessionId: 'owner' }
    },
  }) as View
  assert.equal(secondRun.status, 'exhausted')
  waiting.store.close()

  const budgetPath = temp()
  const budget = open(budgetPath)
  const budgetGoal = budget.store.createGoal({
    actorId: 'user:ada', title: '预算', goal: '不要升级模型。', workspace: join(budgetPath, '..', 'ws'), mandate: mandate({ maxModelCalls: 1 }),
  })
  const budgetView = await budget.engine.run(budgetGoal.id, {
    async complete() {
      return { text: JSON.stringify({ actions: [{ type: 'wait', minutes: 5, reason: '还想再叫一次模型' }] }), sessionId: 'owner' }
    },
  }) as View
  assert.equal(budgetView.modelRoute, route)
  assert.ok(budgetView.modelCalls <= 1)
  budget.store.close()
  void engine
  assert.equal(extractJson('说明\n```json\n{"ok":true}\n```').ok, true)
  const { buildCursorArgs } = await import('../src/cursor-model.ts')
  const executorArgs = buildCursorArgs({ role: 'executor', prompt: 'go', cwd: '/tmp/ws', tools: true, modelRoute: route, chatId: 'chat-1' })
  const reviewerArgs = buildCursorArgs({ role: 'reviewer', prompt: 'go', cwd: '/tmp/ws', tools: false, modelRoute: route, chatId: 'chat-2' })
  assert.equal(executorArgs.includes('--mode'), false)
  assert.equal(reviewerArgs.includes('ask'), true)
})

function scenarioA(store: LongTermStore): { complete(turn: { role: string, prompt: string, attemptId?: string }): Promise<{ text: string, sessionId: string, files?: Record<string, string> }> } {
  return {
    async complete(turn) {
      if (turn.role === 'executor') return executor(turn.prompt)
      if (turn.role === 'reviewer') {
        const result = reviewer(turn.prompt)
        if (turn.prompt.includes('汇总')) {
          const row = store.db.prepare('SELECT submission_id FROM lt_attempts WHERE id = ?').get(turn.attemptId) as { submission_id: string }
          const body = JSON.parse(result.text)
          body.verification = [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: [row.submission_id], location: '汇总结果' }]
          result.text = JSON.stringify(body)
        }
        return result
      }
      return { text: JSON.stringify(ownerA(JSON.parse(turn.prompt.slice(turn.prompt.indexOf('STATE=') + 6)))), sessionId: 'owner' }
    },
  }
}

function ownerA(state: { tasks: TaskView[] }) {
  const find = (title: string) => state.tasks.find(task => task.title === title)
  const exec = role('调查员', 'investigate', '按标题调查并写 fields.result')
  const rev = role('独立验收', 'independent-review', '只看提交里有没有 fields.result，不要补结果')
  const make = (title: string, kind: 'decision' | 'execution', dependsOn: string[] = []) => ({
    type: 'create_task', title, kind, objective: title, rationale: '路线需要这个事实', dependsOn, attemptBudget: 3, executor: { ...exec, instruction: title }, reviewer: rev,
  })
  if (!find('方案 A 探针')) {
    return {
      map: { fog: [{ id: 'F1', title: '替代实现边界', description: '方案 A 如果不可用，替代实现的边界还不清', sourceNodeIds: [], relatedNodeIds: [], status: 'open', resolvedByKnownIds: [] }], outOfScope: ['重写运行时'], notes: '' },
      actions: [
        make('方案 A 探针', 'decision'),
        make('方案 B 探针', 'decision'),
        make('选择方案', 'decision', ['方案 A 探针', '方案 B 探针']),
        make('实现方案 A', 'execution', ['选择方案']),
        make('汇总', 'execution', ['实现方案 A']),
        { type: 'dispatch_ready' },
      ],
    }
  }
  const a = find('方案 A 探针')!
  const b = find('方案 B 探针')!
  const chosen = find('选择方案')
  const built = find('实现方案 B')
  const summary = find('汇总')
  if (a.phase === 'accepted' && b.phase === 'accepted' && chosen && chosen.phase !== 'accepted') {
    return { evaluations: [evalOf(a, '方案 A 会抛错'), evalOf(b, '方案 B 可用')], actions: [{ type: 'dispatch_ready' }] }
  }
  if (chosen?.phase === 'accepted' && !built) {
    return {
      map: { decisions: [{ taskId: chosen.id, title: chosen.title, answer: '改用方案 B' }] },
      evaluations: [evalOf(chosen, '原路线 A 不可行')],
      actions: [
        make('实现方案 B', 'execution'),
        { type: 'replace_dependency', taskId: '汇总', remove: ['实现方案 A'], add: ['实现方案 B'], reason: '方案 A 抛错，汇总改依赖方案 B' },
        { type: 'cancel_task', taskId: '实现方案 A', reason: '方案 A 缺少 binding，不能再作为交付路线' },
        { type: 'milestone', title: '改走方案 B', objective: '说明为什么放弃 A', criteria: 'A 的失败和 B 的结果都已验收', body: '方案 A 抛错，后续改实现 B。', taskIds: [chosen.id] },
        { type: 'dispatch_ready' },
      ],
    }
  }
  if (built?.phase === 'accepted' && summary?.phase === 'accepted') {
    return {
      evaluations: [evalOf(built, 'f(4)=17'), evalOf(summary, '已交付')],
      actions: [{ type: 'finish', status: 'completed', report: 'f(4)=17，来自方案 B。方案 A 已取消。' }],
    }
  }
  return { actions: [{ type: 'dispatch_ready' }] }
}

function scenarioB(): { complete(turn: { role: string, prompt: string }): Promise<{ text: string, sessionId: string, files?: Record<string, string> }> } {
  return {
    async complete(turn) {
      if (turn.role === 'executor') {
        return { text: '提交', sessionId: 'exec', files: { 'submission.json': JSON.stringify({ summary: '没有材料', fields: { result: 'no source found' } }) } }
      }
      if (turn.role === 'reviewer') return reviewer(turn.prompt)
      const state = JSON.parse(turn.prompt.slice(turn.prompt.indexOf('STATE=') + 6)) as { tasks: TaskView[] }
      if (state.tasks.length === 0) {
        return {
          text: JSON.stringify({
            map: { fog: [{ id: 'F1', title: '材料是否存在', description: '材料是否存在还不知道', sourceNodeIds: [], relatedNodeIds: [], status: 'open', resolvedByKnownIds: [] }], outOfScope: ['编造候选'] },
            actions: [{
              type: 'create_task', title: '查找材料', kind: 'decision', objective: '查找材料', rationale: '没有材料就不能交付',
              executor: role('调查员', 'investigate', '查找材料'), reviewer: role('验收', 'independent-review', '核对提交'),
            }, { type: 'dispatch_ready' }],
          }),
          sessionId: 'owner',
        }
      }
      return {
        text: JSON.stringify({
          evaluations: [{ taskId: state.tasks[0].id, outcome: 'accepted', contribution: '证明没有材料', issues: '' }],
          actions: [{ type: 'finish', status: 'exhausted', report: '未找到满足目标的材料，不生成正结果候选。' }],
        }),
        sessionId: 'owner',
      }
    },
  }
}

function executor(prompt: string): { text: string, sessionId: string, files: Record<string, string> } {
  let result: string | undefined
  if (prompt.includes('方案 A 探针')) result = 'scheme A throws: missing binding'
  else if (prompt.includes('方案 B 探针') && prompt.includes('第 1 次') && !prompt.includes('缺少字段')) result = undefined
  else if (prompt.includes('方案 B 探针')) result = 'scheme B returns n*n+1'
  else if (prompt.includes('选择方案')) result = 'use B because A throws'
  else if (prompt.includes('实现方案 B')) result = 'f(4)=17'
  else if (prompt.includes('汇总')) result = 'delivered 17'
  else result = 'noted'
  const fields = result === undefined ? {} : { result }
  return {
    text: '已写入提交',
    sessionId: 'executor',
    files: { 'submission.json': JSON.stringify({ summary: result ?? '不完整', fields }) },
  }
}

function reviewer(prompt: string): { text: string, sessionId: string } {
  const body = JSON.parse(prompt.slice(prompt.indexOf('SUBMISSION=') + 'SUBMISSION='.length)) as { fields?: { result?: string } }
  if (!body?.fields?.result) {
    return { text: JSON.stringify({ verdict: 'REVISE', score: 3, defects: ['缺少 result'], evidence: ['submission.json'] }), sessionId: 'reviewer' }
  }
  return { text: JSON.stringify({ verdict: 'PASS', score: 9, defects: [], evidence: [body.fields.result] }), sessionId: 'reviewer' }
}

function evalOf(task: TaskView, contribution: string) {
  return { taskId: task.id, outcome: task.phase, contribution, issues: '' }
}

interface TaskView {
  id: string
  title: string
  phase: string
  attemptCount: number
  blockers: unknown[]
  reviews: { verdict: string }[]
  submissions: unknown[]
}

interface View {
  status: string
  finalReport: string | null
  map: { fog: string[] }
  tasks: TaskView[]
  milestones: unknown[]
  runs: { model: string }[]
  modelRoute: string
  modelCalls: number
}
