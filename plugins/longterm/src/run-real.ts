import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LongTermStore } from './store.ts'

const root = join(import.meta.dirname, '../../../workspace/longterm-evidence/real')
const workspace = join(root, 'ws')
mkdirSync(join(workspace, 'impl'), { recursive: true })
writeFileSync(join(workspace, 'impl', 'a.js'), 'module.exports = function f() { throw new Error("scheme A unavailable: missing native binding") }\n')
writeFileSync(join(workspace, 'impl', 'b.js'), 'module.exports = function f(n) { return n * n + 1 }\n')
writeFileSync(join(workspace, 'README.md'), '两个本地实现都在 impl/。目标是算出 f(4)，其中 f(n)=n*n+1。不要假设哪一个能用。\n')

const modelRoute = process.env.LONGTERM_MODEL || 'grok-4.7-medium'
const db = join(root, 'real.sqlite')
const store = new LongTermStore(db)
const engine = new LongTermEngine(store, join(root, 'loop.jsonl'))
const created = store.createGoal({
  actorId: 'user:ada',
  title: '算出 f(4)',
  goal: '只使用 workspace 里 impl/ 下的现有文件，找出能计算 f(n)=n*n+1 的实现，把 {scheme,value} 写进 result.json，value 必须是 f(4)。如果某个方案不可用，要改路线，不要假装它可用。',
  workspace,
  mandate: {
    scope: workspace,
    allowedTools: ['read', 'shell'],
    maxModelCalls: 16,
    concurrency: 2,
    modelRoute,
  },
})
const started = Date.now()
console.log(JSON.stringify({ goalId: created.id, modelRoute, workspace }))
const view = await engine.run(created.id, new CursorRoleModel(process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent', 240_000), 8) as { status: string, finalReport: string | null, tasks: { title: string, phase: string }[] }
console.log(JSON.stringify({
  status: view.status,
  report: view.finalReport,
  tasks: view.tasks.map(task => ({ title: task.title, phase: task.phase })),
  elapsedMs: Date.now() - started,
}, null, 2))
store.close()
