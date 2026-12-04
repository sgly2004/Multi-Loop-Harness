import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { abortGoal, CursorRoleModel } from '../src/cursor-model.ts'
import { schedulePrompt } from '../src/host.ts'
import { LongTermEngine } from '../src/engine.ts'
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
  const created = store.createGoal({ actorId: 'user:ada', title: '并行', goal: '两个独立探针', workspace: join(root, 'ws'), mandate: mandate() })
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
        return { text: JSON.stringify({ verdict: 'PASS', score: 1, defects: [], evidence: ['submission'], verification: ['host excerpt'] }), sessionId: 'reviewer' }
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
      return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'completed', report: '定时到了' }] }), sessionId: 'owner' }
    },
  }
  await engine.run(created.id, model)
  await new Promise(resolve => setTimeout(resolve, 800))
  await engine.run(created.id, model)
  assert.equal(store.goal(created.id)['status'], 'completed')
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
  assert.ok(view.tasks.every(task => task.evaluation))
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
