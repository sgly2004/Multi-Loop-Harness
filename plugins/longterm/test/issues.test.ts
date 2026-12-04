import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { abortGoal, CursorRoleModel } from '../src/cursor-model.ts'
import { LongTermEngine } from '../src/engine.ts'
import { LoopError } from '../src/errors.ts'
import { watchWait } from '../src/host.ts'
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

test('等待到期后由定时器调用 run，而不是测试再手动调用', async () => {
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
  const first = engine.run(created.id, model)
  await new Promise(resolve => setTimeout(resolve, 20))
  watchWait(() => {
    const raw = store.goal(created.id)['wait_json']
    return raw ? JSON.parse(String(raw)) as { at: number, fired?: boolean } : null
  }, () => { void engine.run(created.id, model) }, Date.now)
  await first
  await new Promise(resolve => setTimeout(resolve, 900))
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
