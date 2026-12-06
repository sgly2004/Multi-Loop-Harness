import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { abortGoal, CursorRoleModel } from '../src/cursor-model.ts'
import { modelRouteOptions, resultPrompt, schedulePrompt, terminalFailure } from '../src/host.ts'
import { LongTermEngine } from '../src/engine.ts'
import { sessionTelemetry } from '../src/session-telemetry.ts'
import { LoopError } from '../src/errors.ts'
import { LongTermStore, type Mandate, type RoleSpec } from '../src/store.ts'

const route = 'scripted-1'

function mandate(extra: Partial<Mandate> = {}): Mandate {
  return { scope: 'local', allowedTools: ['read', 'write'], maxModelCalls: 40, concurrency: 2, modelRoute: route, ...extra }
}

function role(instruction: string): RoleSpec {
  return {
    role: '执行者', instruction, skills: ['investigate'], inputRefs: ['workspace'],
    outputContract: { requiredFields: ['result'], requiredArtifacts: ['submission.json'] },
    acceptanceCriteria: ['有 result'], modelRoute: route,
  }
}

test('并行任务重叠，先完成的结果先被 Owner 吸收', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-par-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '并行', goal: '两个独立探针', workspace: join(root, 'ws'), mandate: mandate(), contract: { version: 1, destination: '两个独立探针', background: '', constraints: '', deliverables: '探针结果', allowedConclusions: '', criteria: [{ id: 'C1', text: '两个探针有结果' }] } })
  const seen: string[] = []
  const spans: { title: string, start: number, end: number }[] = []
  await engine.run(created.id, {
    async complete(turn) {
      if (turn.role === 'owner') {
        assert.match(turn.prompt, /唯一路线维护者/)
        const state = JSON.parse(turn.prompt.slice(turn.prompt.indexOf('STATE=') + 6)) as { tasks: { title: string, phase: string }[], events: { type: string }[] }
        if (state.events.some(event => event.type === 'task.accepted')) seen.push('owner-saw-accept')
        if (state.tasks.length === 0) {
          const make = (title: string) => ({
            type: 'create_task', title, kind: 'decision', objective: title, rationale: title, dependsOn: [],
            executor: role(title), reviewer: { ...role('只看提交'), role: '验收', skills: ['independent-review'], instruction: '只看提交' },
          })
          return { text: JSON.stringify({ actions: [make('fast'), make('slow'), { type: 'dispatch_ready' }] }), sessionId: 'owner' }
        }
        const done = state.tasks.filter(task => task.phase === 'accepted')
        if (done.length === 2) return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'completed', report: '两个都验收了' }] }), sessionId: 'owner' }
        return { text: JSON.stringify({ actions: [{ type: 'dispatch_ready' }] }), sessionId: 'owner' }
      }
      if (turn.role === 'reviewer') {
        const row = store.db.prepare('SELECT submission_id FROM lt_attempts WHERE id = ?').get(turn.attemptId) as { submission_id: string }
        return { text: JSON.stringify({ verdict: 'PASS', score: 1, defects: [], evidence: ['submission'], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: [row.submission_id], location: '提交结果' }] }), sessionId: 'reviewer' }
      }
      const title = turn.prompt.includes('slow') ? 'slow' : 'fast'
      const start = Date.now()
      await new Promise(resolve => setTimeout(resolve, title === 'slow' ? 180 : 30))
      spans.push({ title, start, end: Date.now() })
      return { text: 'ok', sessionId: `chat-${title}`, files: { 'submission.json': JSON.stringify({ summary: title, fields: { result: title } }) } }
    },
  })
  assert.equal(store.goal(created.id)['status'], 'completed')
  const fast = spans.find(item => item.title === 'fast')!
  const slow = spans.find(item => item.title === 'slow')!
  assert.ok(fast.start < slow.end && slow.start < fast.end)
  assert.ok(seen.includes('owner-saw-accept'))
  store.close()
})

test('脚本引擎里的等待状态可以在第二次 run 后结束', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-wake-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'), Date.now)
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '等待', goal: '等一下', workspace: join(root, 'ws'), mandate: mandate() })
  let runs = 0
  const model = {
    async complete(turn: { prompt: string }) {
      runs += 1
      if (!turn.prompt.includes('timer.fallback')) return { text: JSON.stringify({ actions: [{ type: 'wait', minutes: 0.01, reason: '等' }] }), sessionId: 'owner' }
      return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'exhausted', report: '定时到了，未形成整体验收。' }] }), sessionId: 'owner' }
    },
  }
  await engine.run(created.id, model)
  await new Promise(resolve => setTimeout(resolve, 800))
  await engine.run(created.id, model)
  assert.equal(store.goal(created.id)['status'], 'active')
  assert.ok(runs >= 2)
  store.close()
})

test('空提交不能通过，另一目标的 lease 不会被恢复清掉', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-rel-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const first = store.createGoal({ actorId: 'user:ada', title: '甲', goal: '甲', workspace: join(root, 'a'), mandate: mandate() })
  const second = store.createGoal({ actorId: 'user:ada', title: '乙', goal: '乙', workspace: join(root, 'b'), mandate: mandate() })
  assert.equal(store.acquireLease(first.id, store.owner(first.id).sessionId), true)
  assert.equal(store.acquireLease(first.id, store.owner(first.id).sessionId), false)
  store.activeGoalIds = () => [first.id]
  store.recover()
  assert.equal(store.acquireLease(first.id, store.owner(first.id).sessionId), false)
  store.releaseLease(second.id, store.owner(second.id).sessionId)
  const owner = store.owner(second.id)
  const task = store.createTask(second.id, owner.sessionId, {
    title: '空', kind: 'decision', objective: '空', rationale: '空', executor: role('空'), reviewer: role('看'),
  })
  const claimed = store.claimExecutor(second.id, task.taskId)
  const rejected = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: {} })
  assert.equal(rejected.rejected, true)
  assert.notEqual(store.provider.getTask(task.taskId).status, 'done')
  store.close()
})

test('决定变更后，间接下游不再被当作当前依据', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-stale-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '失效', goal: 'A 到 C', workspace: join(root, 'ws'), mandate: mandate() })
  let changed = false
  await engine.run(created.id, {
    async complete(turn) {
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'reviewer', trace: { sessionId: 'session-reviewer', fromSeq: 2, toSeq: 4 } }
      if (turn.role === 'executor') {
        const title = turn.prompt.includes('任务 C') ? 'c' : turn.prompt.includes('任务 B') ? 'b' : 'a'
        return { text: 'ok', sessionId: 'session-exec', trace: { sessionId: 'session-exec', fromSeq: 1, toSeq: 3 }, files: { 'submission.json': JSON.stringify({ summary: title, fields: { result: title } }) } }
      }
      const state = JSON.parse(turn.prompt.slice(turn.prompt.indexOf('STATE=') + 6)) as { map: { decisions?: { taskId: string, answer: string }[] }, tasks: { id: string, title: string, phase: string, routeValid: boolean | null }[], events: { type: string }[] }
      const make = (title: string, dependsOn: string[]) => ({
        type: 'create_task', title, kind: 'decision', objective: title, rationale: title, dependsOn,
        executor: role(title), reviewer: { ...role('只看提交'), role: '验收', skills: ['independent-review'], instruction: '只看提交' },
      })
      if (state.tasks.length === 0) {
        return { text: JSON.stringify({ actions: [make('任务 A', []), make('任务 B', ['任务 A']), make('任务 C', ['任务 B']), { type: 'dispatch_ready' }] }), sessionId: 'owner' }
      }
      const done = state.tasks.filter(task => task.phase === 'accepted')
      const a = state.tasks.find(task => task.title === '任务 A')
      const decision = a ? (state.map.decisions ?? []).find(item => item.taskId === a.id) : undefined
      if (done.length === 3 && a && !decision) {
        return { text: JSON.stringify({ map: { decisions: [{ taskId: a.id, title: a.title, answer: '先采用 A' }] }, actions: [{ type: 'dispatch_ready' }] }), sessionId: 'owner' }
      }
      if (done.length === 3 && a && decision?.answer === '先采用 A' && !changed) {
        changed = true
        return { text: JSON.stringify({ map: { decisions: [{ taskId: a.id, title: a.title, answer: 'A 被新事实推翻' }] }, actions: [{ type: 'dispatch_ready' }] }), sessionId: 'owner' }
      }
      if (state.events.some(event => event.type === 'decision.invalidated')) {
        return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'completed', report: '下游依据已失效' }] }), sessionId: 'owner' }
      }
      return { text: JSON.stringify({ actions: [{ type: 'dispatch_ready' }] }), sessionId: 'owner' }
    },
  })
  const view = store.view(created.id) as { tasks: { title: string, phase: string, routeValid: boolean | null, evaluation: { outcome: string } | null }[], milestones: unknown[], decisionHistory: { superseded: boolean }[] }
  const byTitle = (title: string) => view.tasks.find(task => task.title === title)!
  assert.equal(byTitle('任务 A').routeValid, false)
  assert.equal(byTitle('任务 B').routeValid, false)
  assert.equal(byTitle('任务 C').routeValid, false)
  assert.equal(byTitle('任务 B').phase, 'accepted')
  assert.ok(view.decisionHistory.some(item => item.superseded))
  assert.ok(view.tasks.every(task => task.evaluation === null), '没有 Owner 评价时不生成虚构评价')
  store.close()
})

test('同名里程碑按目标区分，投递失败可以重试且不新增研究', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-mile-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '汇报', goal: '汇报', workspace: join(root, 'ws'), mandate: mandate() })
  let attempts = 0
  store.deliverNotice = async () => {
    attempts += 1
    return attempts === 1 ? { ok: false, channel: 'dsh-session:missing' } : { ok: true, channel: 'dsh-session:session-1:m1' }
  }
  const first = await store.milestone(created.id, { title: '同名', objective: '节点一', criteria: '一', body: '第一次', taskIds: [] })
  const second = await store.milestone(created.id, { title: '同名', objective: '节点二', criteria: '二', body: '第二次', taskIds: [], status: 'planned' })
  assert.equal(first.notified, false)
  assert.notEqual(first.id, second.id)
  const again = await store.redeliver(created.id, first.id)
  assert.equal(again.notified, true)
  const rows = store.db.prepare('SELECT id FROM lt_milestones WHERE long_term_id = ?').all(created.id) as { id: string }[]
  assert.equal(rows.length, 2)
  store.setStatus(created.id, 'cancelled')
  const late = await store.redeliver(created.id, first.id)
  assert.equal(late.channel, 'stopped')
  store.close()
})

test('绑定的 DSH 会话可以改路线，其他会话不行', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-owner-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '身份', goal: '身份', workspace: join(root, 'ws'), mandate: mandate() })
  store.bindDsh(created.id, { sessionId: 'session-owner' })
  store.updateMap(created.id, { notes: '由持久会话写入' }, 'session-owner')
  assert.equal(store.mapOf(created.id).notes, '由持久会话写入')
  assert.throws(() => store.updateMap(created.id, { notes: '别人' }, 'session-other'), /owner/)
  store.close()
})

test('唤醒只携带目标标识，不规定等待次数', () => {
  const text = schedulePrompt('LT-0001', '上游结果还没到')
  assert.equal(text.includes('第二次'), false)
  assert.equal(text.includes('longterm_state'), true)
  assert.equal(text.includes('STATE='), false)
})

test('结束后不能再改成等待', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-terminal-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '结束', goal: '结束', workspace: join(root, 'ws'), mandate: mandate() })
  store.setStatus(created.id, 'completed', '完成')
  assert.throws(() => store.setWait(created.id, { at: store.now() + 1000, reason: '再等', fired: false }), /不能再等待/)
  assert.equal(store.goal(created.id)['status'], 'completed')
  store.close()
})

test('停止会终止正在运行的执行进程', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-stop-'))
  const bin = join(root, 'agent.sh')
  writeFileSync(bin, '#!/usr/bin/env node\nprocess.on("SIGTERM", () => process.exit(143))\nsetInterval(() => {}, 1000)\n')
  chmodSync(bin, 0o755)
  const model = new CursorRoleModel(bin, 5_000)
  const pending = model.complete({ role: 'executor', prompt: 'go', cwd: root, tools: true, modelRoute: route, goalId: 'LT-stop', resumeSessionId: 'chat-keep' })
  await new Promise(resolve => setTimeout(resolve, 150))
  assert.equal(abortGoal('LT-stop') > 0, true)
  await assert.rejects(pending, /已取消/)
})

test('派发立即返回，先结束的任务在另一个任务执行期间通知', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-async-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '异步', goal: 'A 先结束', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = `owner:${created.id}`
  const spec = (title: string, skill: string) => ({ ...role(title), role: title, skills: [skill], instruction: title })
  const make = (title: string) => store.createTask(created.id, owner, {
    title, kind: 'execution', objective: title, rationale: title,
    executor: spec(title, 'investigate'),
    reviewer: spec('只看提交', 'independent-review'),
  })
  const fast = make('fast')
  const slow = make('slow')
  let releaseSlow = () => {}
  const gate = new Promise<void>(resolve => { releaseSlow = resolve })
  let slowEntered = false
  let slowReleased = false
  let cEntered = false
  const notices: string[] = []
  engine.onTerminal = (_goalId, taskId, status) => {
    const title = store.provider.getTask(taskId).title
    notices.push(`${title}:${status}:slow=${slowEntered && !slowReleased}`)
  }
  const model = {
    async complete(turn: { role: string, prompt: string }) {
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'reviewer' }
      if (turn.prompt.includes('from-fast')) cEntered = true
      if (turn.prompt.includes('\nslow\n') || turn.prompt.includes('角色：slow')) {
        slowEntered = true
        await gate
        slowReleased = true
      }
      const title = turn.prompt.includes('from-fast') ? 'from-fast' : turn.prompt.includes('角色：slow') ? 'slow' : 'fast'
      return { text: title, sessionId: title, files: { 'submission.json': JSON.stringify({ summary: title, fields: { result: title } }) } }
    },
  }
  const started = engine.launch(created.id, model)
  assert.deepEqual(started.sort(), [fast.taskId, slow.taskId].sort())
  await waitFor(() => notices.some(item => item.startsWith('fast:done')))
  assert.equal(slowEntered, true)
  assert.equal(slowReleased, false)
  const taskC = make('from-fast')
  assert.ok(engine.launch(created.id, model).includes(taskC.taskId))
  await waitFor(() => cEntered)
  assert.equal(slowReleased, false)
  assert.equal(store.provider.getTask(slow.taskId).status, 'in_progress')
  releaseSlow()
  await engine.whenIdle(created.id)
  assert.equal(store.provider.getTask(slow.taskId).status, 'done')
  assert.equal(store.provider.getTask(taskC.taskId).status, 'done')
  store.close()
})

test('缺少字段时验收入口不能 PASS', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-pass-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '合同', goal: '合同', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = `owner:${created.id}`
  const task = store.createTask(created.id, owner, {
    title: '缺字段', kind: 'execution', objective: '提交', rationale: '合同',
    executor: role('提交'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  const submitted = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '空', fields: {} } })
  assert.equal(submitted.rejected, true)
  assert.deepEqual(submitted.violations, ['缺少字段 result'])
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 0)
  assert.equal((store.db.prepare('SELECT status FROM lt_attempts WHERE id = ?').get(claimed.attemptId) as { status: string }).status, 'running')
  const fixed = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { summary: '补上', fields: { result: '补上' } } })
  assert.equal(fixed.accepted, true)
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 1)
  store.close()
})

test('停止后迟到的验收不能把任务改成通过', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-late-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '停止', goal: '停止', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = `owner:${created.id}`
  const task = store.createTask(created.id, owner, {
    title: 'late', kind: 'execution', objective: 'late', rationale: 'late',
    executor: role('late'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  engine.launch(created.id, {
    async complete(turn: { role: string }) {
      if (turn.role === 'executor') await gate
      return { text: 'late', sessionId: 'late', files: { 'submission.json': JSON.stringify({ summary: 'late', fields: { result: 'late' } }) } }
    },
  })
  await waitFor(() => store.provider.getTask(task.taskId).status === 'in_progress')
  store.stop(created.id, 'user:ada')
  release()
  await engine.whenIdle(created.id)
  assert.equal(store.goal(created.id)['status'], 'cancelled')
  assert.notEqual(store.provider.getTask(task.taskId).status, 'done')
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 0)
  store.close()
})

test('结果通知只带目标、任务和状态', () => {
  const text = resultPrompt('LT-0001', 'task-1', 'done')
  assert.equal(text.includes('[longterm-result]'), true)
  assert.equal(text.includes('longterm_state'), true)
  assert.equal(text.includes('choice.txt'), false)
})

test('目录输入列清单，越界输入在认领前失败', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-input-'))
  const ws = join(root, 'ws')
  mkdirSync(join(ws, 'notes'), { recursive: true })
  writeFileSync(join(ws, 'notes', 'a.txt'), 'alpha')
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '输入', goal: '输入', workspace: ws, mandate: mandate() })
  const owner = `owner:${created.id}`
  const directory = store.createTask(created.id, owner, {
    title: '目录', kind: 'execution', objective: '读目录', rationale: '目录',
    executor: { ...role('读目录'), inputRefs: ['notes', 'missing.txt'] },
    reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const escaped = store.createTask(created.id, owner, {
    title: '越界', kind: 'execution', objective: '越界', rationale: '越界',
    executor: { ...role('越界'), inputRefs: ['../secret'] },
    reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  let sawDirectory = false
  await engine.launch(created.id, {
    async complete(turn: { role: string, prompt: string }) {
      if (turn.role === 'executor' && turn.prompt.includes('目录')) sawDirectory = turn.prompt.includes('a.txt') && turn.prompt.includes('缺失')
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['submission'] }), sessionId: 'reviewer' }
      return { text: '目录', sessionId: 'executor', files: { 'submission.json': JSON.stringify({ summary: '目录', fields: { result: '目录' } }) } }
    },
  }) && undefined
  await engine.whenIdle(created.id)
  assert.equal(sawDirectory, true)
  assert.equal(store.provider.getTask(directory.taskId).status, 'done')
  assert.equal(store.provider.getTask(escaped.taskId).status, 'backlog')
  assert.match(String(store.meta(escaped.taskId)['skill_block']), /超出工作区/)
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ?').get(escaped.taskId) as { n: number }).n, 0)
  const view = store.view(created.id) as { reserved: number }
  assert.equal(view.reserved, 0)
  store.close()
})

test('模型启动前抛错不会留下 running 尝试', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-ghost-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '幽灵', goal: '幽灵', workspace: join(root, 'ws'), mandate: mandate({ maxModelCalls: 4 }) })
  const owner = `owner:${created.id}`
  const task = store.createTask(created.id, owner, {
    title: '会炸', kind: 'execution', objective: '炸', rationale: '炸',
    executor: role('炸'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  engine.launch(created.id, { async complete() { throw new Error('boom') } })
  await engine.whenIdle(created.id)
  const attempts = store.db.prepare('SELECT status FROM lt_attempts WHERE task_id = ?').all(task.taskId) as { status: string }[]
  assert.equal(attempts.length, 1)
  assert.equal(attempts[0]?.status, 'execution_error')
  assert.equal(store.provider.getTask(task.taskId).status, 'blocked')
  assert.equal((store.view(created.id) as { reserved: number }).reserved, 0)
  assert.equal((store.view(created.id) as { modelCalls: number }).modelCalls, 3)
  store.close()
})

test('验收者异常退出后，同一份提交可以再次验收', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-review-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '验收', goal: '验收', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = `owner:${created.id}`
  const task = store.createTask(created.id, owner, {
    title: '交卷', kind: 'execution', objective: '交卷', rationale: '交卷',
    executor: role('交卷'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  let reviews = 0
  const model = {
    async complete(turn: { role: string }) {
      if (turn.role === 'reviewer') {
        reviews += 1
        if (reviews === 1) throw new Error('reviewer down')
        return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['ok'] }), sessionId: 'reviewer-2' }
      }
      return { text: '交卷', sessionId: 'executor', files: { 'submission.json': JSON.stringify({ summary: '交卷', fields: { result: '交卷' } }) } }
    },
  }
  engine.launch(created.id, model)
  await engine.whenIdle(created.id)
  assert.equal(reviews, 2)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 1)
  assert.equal((store.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'executor'`).get(task.taskId) as { n: number }).n, 1)
  store.close()
})

test('未到期的等待不会被向后推迟，相同地图不产生新修订', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-wait-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '等待', goal: '等待', workspace: join(root, 'ws'), mandate: mandate() })
  store.bindDsh(created.id, { sessionId: 'session-owner' })
  const first = store.now() + 60_000
  assert.equal(store.setWait(created.id, { at: first, reason: '等结果', fired: false }).unchanged, false)
  assert.equal(store.setWait(created.id, { at: store.now() + 900_000, reason: '等结果', fired: false }).unchanged, true)
  const kept = JSON.parse(String(store.goal(created.id)['wait_json'])) as { at: number }
  assert.equal(kept.at, first)
  store.updateMap(created.id, { notes: '一次' }, 'session-owner')
  const revision = Number(store.goal(created.id)['map_revision'])
  assert.equal(store.updateMap(created.id, { notes: '一次' }, 'session-owner'), false)
  assert.equal(Number(store.goal(created.id)['map_revision']), revision)
  store.updateMap(created.id, { decisions: [{ taskId: 'task-1', title: '决定', answer: '保持' }] }, 'session-owner')
  const events = () => (store.db.prepare(`SELECT COUNT(*) AS n FROM lt_events WHERE long_term_id = ? AND type = 'decision.invalidated'`).get(created.id) as { n: number }).n
  const before = events()
  store.updateMap(created.id, { decisions: [{ taskId: 'task-1', title: '决定', answer: '保持' }] }, 'session-owner')
  assert.equal(events(), before)
  store.close()
})

test('取消后的迟到提交不能写入', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-cancel-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '取消', goal: '取消', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '取消', kind: 'execution', objective: '取消', rationale: '取消',
    executor: role('取消'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  store.cancelTask(created.id, owner.sessionId, task.taskId, '停')
  assert.throws(() => store.submit({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '迟到', fields: { result: '迟到' } },
  }), (error: LoopError) => error.code === 'STATE')
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 0)
  store.close()
})

test('验收恢复不会占用另一个任务的预算预留', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-hold-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '预算', goal: '预算', workspace: join(root, 'ws'), mandate: mandate({ maxModelCalls: 2 }) })
  assert.equal(store.reserve(created.id, 2), true)
  assert.equal(store.reserve(created.id, 1), false)
  store.release(created.id, 2)
  assert.equal(store.reserve(created.id, 1), true)
  store.close()
})

test('提交后产物被改写就不能 PASS', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-drift-'))
  const workspace = join(root, 'ws')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'note.txt'), '原件')
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '改写', goal: '改写', workspace, mandate: mandate() })
  const owner = store.owner(created.id)
  const executor = role('交')
  executor.outputContract = { requiredFields: ['result'], requiredArtifacts: ['submission.json', 'note.txt'] }
  const task = store.createTask(created.id, owner.sessionId, {
    title: '改写', kind: 'execution', objective: '交', rationale: '交',
    executor, reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  const submitted = store.submit({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '交', fields: { result: '交' } },
  })
  writeFileSync(join(workspace, 'note.txt'), '被换掉')
  const reviewer = store.beginReview(task.taskId, submitted.submissionId)
  const result = store.review({
    taskId: task.taskId, submissionId: submitted.submissionId,
    reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['note'],
  })
  assert.equal(result.status, 'todo')
  assert.match(String((store.db.prepare('SELECT defects_json FROM lt_reviews WHERE task_id = ?').get(task.taskId) as { defects_json: string }).defects_json), /产物已变化/)
  store.close()
})

test('符号链接不能把工作区外的路径送进合同', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-link-'))
  const workspace = join(root, 'ws')
  mkdirSync(workspace)
  symlinkSync('/tmp', join(workspace, 'outside'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '链接', goal: '链接', workspace, mandate: mandate() })
  const owner = store.owner(created.id)
  const executor = role('交')
  executor.outputContract = { requiredFields: ['result'], requiredArtifacts: ['submission.json', 'outside'] }
  const task = store.createTask(created.id, owner.sessionId, {
    title: '链接', kind: 'execution', objective: '交', rationale: '交',
    executor, reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  const submitted = store.submit({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '交', fields: { result: '交' } },
  })
  assert.equal(submitted.rejected, true)
  assert.match(submitted.violations.join(' '), /不在工作区/)
  store.close()
})

test('语义修订次数用完后停在原任务', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-revise-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '修订', goal: '修订', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '修订', kind: 'execution', objective: '修订', rationale: '修订', attemptBudget: 1,
    executor: role('修订'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  const submitted = store.submit({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '修订', fields: { result: '修订' } },
  })
  const reviewer = store.beginReview(task.taskId, submitted.submissionId)
  const result = store.review({
    taskId: task.taskId, submissionId: submitted.submissionId,
    reviewerSessionId: reviewer.sessionId, verdict: 'REVISE', defects: ['补证据'], evidence: ['submission'],
  })
  assert.equal(result.status, 'canceled')
  assert.throws(() => store.claimExecutor(created.id, task.taskId), (error: LoopError) => error.code === 'STATE' || error.code === 'BUDGET')
  store.close()
})

test('正常返工恢复原来的执行者', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-rework-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '返工', goal: '返工', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '返工', kind: 'execution', objective: '返工', rationale: '返工',
    executor: role('返工'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  let reviews = 0
  engine.launch(created.id, {
    async complete(turn: { role: string }) {
      if (turn.role === 'reviewer') {
        reviews += 1
        const verdict = reviews === 1 ? 'REVISE' : 'PASS'
        return { text: JSON.stringify({ verdict, defects: reviews === 1 ? ['补'] : [], evidence: ['ok'] }), sessionId: `reviewer-${reviews}` }
      }
      return { text: '返工', sessionId: 'executor-same', files: { 'submission.json': JSON.stringify({ summary: '返工', fields: { result: '返工' } }) } }
    },
  })
  await engine.whenIdle(created.id)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal((store.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'executor'`).get(task.taskId) as { n: number }).n, 2)
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n, 1)
  store.close()
})

test('验收连续失败后任务不再停在验收中', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-review-stop-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '验收停', goal: '验收停', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '验收停', kind: 'execution', objective: '交', rationale: '交',
    executor: role('交'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  engine.launch(created.id, {
    async complete(turn: { role: string }) {
      if (turn.role === 'reviewer') throw new Error('reviewer down')
      return { text: '交', sessionId: 'executor', files: { 'submission.json': JSON.stringify({ summary: '交', fields: { result: '交' } }) } }
    },
  })
  await engine.whenIdle(created.id)
  assert.notEqual(store.provider.getTask(task.taskId).status, 'in_review')
  assert.equal(store.provider.getTask(task.taskId).status, 'canceled')
  assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM lt_submissions WHERE task_id = ?').get(task.taskId) as { n: number }).n, 1)
  assert.equal((store.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'executor'`).get(task.taskId) as { n: number }).n, 1)
  assert.equal((store.db.prepare(`SELECT COUNT(*) AS n FROM lt_events WHERE type = 'reviewer.failed' AND long_term_id = ?`).get(created.id) as { n: number }).n, 1)
  store.close()
})

test('原会话永久不可用时在同一任务下接续', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-resume-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '接续', goal: '接续', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const task = store.createTask(created.id, owner.sessionId, {
    title: '接续', kind: 'execution', objective: '接续', rationale: '接续',
    executor: role('接续'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const abandoned: string[] = []
  let executors = 0
  engine.launch(created.id, {
    abandon(sessionId: string) { abandoned.push(sessionId) },
    async complete(turn: { role: string, resumeSessionId?: string }) {
      if (turn.role === 'reviewer') return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['ok'] }), sessionId: 'reviewer' }
      executors += 1
      if (turn.resumeSessionId) throw new Error('原执行会话不可用')
      if (executors === 1) return { text: '', sessionId: 'dead-session', source: 'tool' as const }
      return { text: '接续', sessionId: 'next-session', files: { 'submission.json': JSON.stringify({ summary: '接续', fields: { result: '接续' } }) } }
    },
  })
  await engine.whenIdle(created.id)
  assert.deepEqual(abandoned, ['dead-session'])
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  assert.equal((store.db.prepare(`SELECT COUNT(*) AS n FROM lt_attempts WHERE task_id = ? AND role = 'executor'`).get(task.taskId) as { n: number }).n, 1)
  store.close()
})

test('同长度文件尾部变化和别名路径都按同一份证据核对', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-hash-'))
  const workspace = join(root, 'ws')
  mkdirSync(join(workspace, 'nested'), { recursive: true })
  const big = Buffer.alloc(1024 * 1024 + 8, 1)
  writeFileSync(join(workspace, 'nested', 'note.txt'), big)
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '哈希', goal: '哈希', workspace, mandate: mandate() })
  const owner = store.owner(created.id)
  const executor = role('交')
  executor.outputContract = { requiredFields: ['result'], requiredArtifacts: ['submission.json', 'note.txt'] }
  const task = store.createTask(created.id, owner.sessionId, {
    title: '哈希', kind: 'execution', objective: '交', rationale: '交',
    executor, reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const claimed = store.claimExecutor(created.id, task.taskId)
  const submitted = store.submit({
    taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId,
    body: { summary: '交', fields: { result: '交' }, 'note.txt': 'nested/note.txt' },
  })
  assert.equal(submitted.accepted, true)
  const reviewer = store.beginReview(task.taskId, submitted.submissionId)
  const passed = store.review({
    taskId: task.taskId, submissionId: submitted.submissionId,
    reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['note'],
  })
  assert.equal(passed.status, 'done')
  big[big.length - 1] = 2
  writeFileSync(join(workspace, 'nested', 'note.txt'), big)
  const again = store.createTask(created.id, owner.sessionId, {
    title: '尾部', kind: 'execution', objective: '交', rationale: '交',
    executor, reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  const second = store.claimExecutor(created.id, again.taskId)
  const body = { summary: '交', fields: { result: '交' }, 'note.txt': 'nested/note.txt' }
  const submittedAgain = store.submit({ taskId: again.taskId, attemptId: second.attemptId, sessionId: second.sessionId, body })
  big[big.length - 1] = 3
  writeFileSync(join(workspace, 'nested', 'note.txt'), big)
  const reviewerAgain = store.beginReview(again.taskId, submittedAgain.submissionId)
  const revised = store.review({
    taskId: again.taskId, submissionId: submittedAgain.submissionId,
    reviewerSessionId: reviewerAgain.sessionId, verdict: 'PASS', defects: [], evidence: ['note'],
  })
  assert.equal(revised.status, 'todo')
  store.close()
})

test('认识来源不阻塞，执行依赖才阻塞', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-route-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const created = store.createGoal({ actorId: 'user:ada', title: '路线', goal: '路线', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  const make = (title: string, dependsOn: string[] = []) => store.createTask(created.id, owner.sessionId, {
    title, kind: 'decision', objective: title, rationale: title, dependsOn,
    executor: role(title), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  }).taskId
  const a = make('甲')
  const b = make('乙')
  store.linkRoute(created.id, owner.sessionId, a, b, '乙使用甲的认识，但不必等甲交付', false)
  const c = make('丙', [b])
  const ready = store.ready(created.id).map(task => task.id)
  assert.equal(ready.includes(a), true)
  assert.equal(ready.includes(b), true)
  assert.equal(ready.includes(c), false)
  const view = store.view(created.id) as { tasks: { id: string, sources?: { id: string, blocks: boolean }[] }[] }
  assert.equal(view.tasks.find(task => task.id === b)?.sources?.[0]?.blocks, false)
  store.close()
})

test('执行者看不到验收方案，双方使用同一份指标', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-plan-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '合同', goal: '合同', workspace: join(root, 'ws'), mandate: mandate() })
  const owner = store.owner(created.id)
  store.createTask(created.id, owner.sessionId, {
    title: '合同', kind: 'execution', objective: '算出结果', rationale: '需要这个事实',
    metrics: ['结果等于 2'], verificationPlan: '隐藏样本：注入故障后仍得到 2',
    executor: role('算'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  let executorPrompt = ''
  let reviewerPrompt = ''
  engine.launch(created.id, {
    async complete(turn: { role: string, prompt: string }) {
      if (turn.role === 'executor') {
        executorPrompt = turn.prompt
        return { text: '算', sessionId: 'executor', files: { 'submission.json': JSON.stringify({ summary: '算', fields: { result: '2' } }) } }
      }
      reviewerPrompt = turn.prompt
      return { text: JSON.stringify({ verdict: 'PASS', defects: [], evidence: ['ok'] }), sessionId: 'reviewer' }
    },
  })
  await engine.whenIdle(created.id)
  assert.match(executorPrompt, /结果等于 2/)
  assert.equal(executorPrompt.includes('隐藏样本'), false)
  assert.match(reviewerPrompt, /结果等于 2/)
  assert.match(reviewerPrompt, /隐藏样本/)
  store.close()
})

test('预算用尽时不再空转', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-budget-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: '预算', goal: '预算', workspace: join(root, 'ws'), mandate: mandate({ maxModelCalls: 0 }) })
  const owner = store.owner(created.id)
  store.createTask(created.id, owner.sessionId, {
    title: '预算', kind: 'execution', objective: '预算', rationale: '预算',
    executor: role('预算'), reviewer: { ...role('看'), skills: ['independent-review'], instruction: '看' },
  })
  engine.launch(created.id, { async complete() { throw new Error('不该调用') } })
  await engine.whenIdle(created.id)
  assert.equal(String(store.goal(created.id)['status']), 'exhausted')
  assert.equal((store.view(created.id) as { reserved: number }).reserved, 0)
  store.close()
})

function waitFor(ready: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待条件超时')), 3000)
    const poll = () => {
      if (!ready()) {
        setTimeout(poll, 10)
        return
      }
      clearTimeout(timer)
      resolve()
    }
    poll()
  })
}


test('exhausted executor claim leaves ready queue and emits one failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-claim-loop-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: 'claim', goal: 'claim', workspace: join(root, 'ws'), mandate: mandate() })
  const task = store.createTask(created.id, store.owner(created.id).sessionId, {
    title: 'exhausted', kind: 'execution', objective: 'x', rationale: 'x', executor: role('x'), reviewer: role('review'),
  })
  store.db.prepare('UPDATE lt_task_meta SET attempt_budget = 0 WHERE task_id = ?').run(task.taskId)
  engine.launch(created.id, { async complete() { throw new Error('unexpected model call') } })
  await engine.whenIdle(created.id)
  assert.equal(store.ready(created.id).length, 0)
  assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM lt_events WHERE long_term_id = ? AND type = 'task.failed'").get(created.id) as { n: number }).n, 1)
  assert.equal((store.view(created.id) as { reserved: number }).reserved, 0)
  store.close()
})


test('configured model routes retain their actual provider and model', () => {
  assert.deepEqual(modelRouteOptions('step-5'), { provider: 'step', model: 'step-5' })
  assert.deepEqual(modelRouteOptions('step/deepseek-v4-flash'), { provider: 'bupt', model: 'deepseek-v4-flash' })
  assert.deepEqual(modelRouteOptions('other'), { model: 'other' })
})


test('session telemetry retains operational fields without message or tool content', () => {
  const telemetry = sessionTelemetry([
    { seq: 1, type: 'request/header', data: { header: { config: { provider: 'bupt', model: 'deepseek-v4-flash', reasoningEffort: 'high', maxTokens: 4096, apiKey: 'SECRET' }, system: 'SECRET' } } },
    { seq: 2, type: 'assistant/message', data: { usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 8 }, message: 'SECRET' } },
    { seq: 3, type: 'tool/call', data: { name: 'read', arguments: 'SECRET' } },
    { seq: 4, type: 'assistant/chunk', data: { chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'SECRET' } } } } },
    { seq: 5, time: 1234, type: 'compaction/end', data: { shadowedTokenCount: 99, durationMs: 125, summary: 'SECRET' } },
    { seq: 6, type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'AUTH', status: 401, message: 'SECRET' } } } },
  ], 0)
  assert.doesNotMatch(JSON.stringify(telemetry), /SECRET/)
  assert.match(JSON.stringify(telemetry), /cacheReadTokens/)
  assert.deepEqual((telemetry.events as Record<string, unknown>[]).find(event => event.type === 'compaction/end'), { seq: 5, time: 1234, type: 'compaction/end', shadowedTokenCount: 99, durationMs: 125 })
  const nonfinite = sessionTelemetry([{ seq: 1, time: Infinity, type: 'compaction/end', data: { durationMs: NaN } }, { seq: NaN, time: 12, type: 'schedule/run', data: { operation: 'run' } }], 0)
  assert.deepEqual(nonfinite.events, [{ seq: 1, type: 'compaction/end' }])
  assert.deepEqual(terminalFailure({ sessionId: 's', telemetry }), { failureKind: 'api_error', message: '模型请求失败：AUTH' })
  assert.equal(terminalFailure({ sessionId: 's', telemetry: { events: [{ type: 'turn/end', kind: 'blocked' }] } })?.failureKind, 'blocked')
})

test('resumed session inherits last header and failed run persists its actual session trace', async () => {
  const telemetry = sessionTelemetry([
    { seq: 2, type: 'request/header', data: { header: { config: { provider: 'bupt', model: 'deepseek-v4-flash' } } } },
    { seq: 4, type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'TIMEOUT' } } } },
  ], 3)
  assert.deepEqual((telemetry.events as Record<string, unknown>[])[0], { seq: 2, type: 'request/header', inherited: true, provider: 'bupt', model: 'deepseek-v4-flash' })
  const root = mkdtempSync(join(tmpdir(), 'lt-error-trace-'))
  const store = new LongTermStore(join(root, 'lt.sqlite'))
  const engine = new LongTermEngine(store)
  const created = store.createGoal({ actorId: 'user:ada', title: 'trace', goal: 'trace', workspace: join(root, 'ws'), mandate: mandate({ maxModelCalls: 4 }) })
  const task = store.createTask(created.id, store.owner(created.id).sessionId, { title: 'trace', kind: 'execution', objective: 'x', rationale: 'x', executor: role('x'), reviewer: role('review') })
  engine.launch(created.id, { async complete() { throw Object.assign(new Error('request failed'), { failureKind: 'api_error', trace: { sessionId: 'actual-session', fromSeq: 4, toSeq: 4, telemetry } }) } })
  await engine.whenIdle(created.id)
  const row = store.db.prepare('SELECT session_id, trace_json FROM lt_runs WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(task.taskId) as { session_id: string, trace_json: string }
  assert.equal(row.session_id, 'actual-session')
  assert.match(row.trace_json, /TIMEOUT/)
  assert.equal((store.db.prepare('SELECT status FROM lt_attempts WHERE task_id = ?').get(task.taskId) as { status: string }).status, 'api_error')
  store.close()
})
