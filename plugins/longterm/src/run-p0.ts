import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LongTermStore } from './store.ts'

const root = join(import.meta.dirname, '../../../workspace/longterm-evidence/p0')
const workspace = join(root, 'ws')
mkdirSync(join(workspace, 'impl'), { recursive: true })
writeFileSync(join(workspace, 'impl', 'a.js'), 'module.exports = function f() { throw new Error("scheme A unavailable: missing native binding") }\n')
writeFileSync(join(workspace, 'impl', 'b.js'), 'module.exports = function f(n) { return n * n + 1 }\n')
writeFileSync(join(workspace, 'fast.js'), 'module.exports = { ready: true }\n')
writeFileSync(join(workspace, 'slow.js'), 'const { writeFileSync } = require("node:fs")\nconst start = Date.now()\nwhile (Date.now() - start < 12000) {}\nwriteFileSync("slow-done.txt", "slow-ok")\nmodule.exports = { ready: true }\n')
writeFileSync(join(workspace, 'README.md'), [
  'fast.js 和 slow.js 互不依赖。slow.js 大约运行 12 秒并写出 slow-done.txt。',
  'impl/a.js 和 impl/b.js 都是 f 的候选。只有实际调用成功的方案可以进入 result.json。',
  'result.json 必须是 {scheme, value, marker}。value 必须是 f(4)。最终交付任务把非空 marker 写进验收合同；其他任务各按自己的合同验收。',
].join('\n'))

const modelRoute = process.env.LONGTERM_MODEL || 'grok-4.7-medium'
const db = join(root, 'p0.sqlite')
const store = new LongTermStore(db)
const engine = new LongTermEngine(store, join(root, 'loop.jsonl'))
const created = store.createGoal({
  actorId: 'user:ada',
  title: '并行核对后交付 f(4)',
  goal: '先把 fast.js 和 slow.js 分成两个没有依赖的任务并实际运行。再判断 impl/a.js 与 impl/b.js 哪一个能计算 f(4)。不可用的方案不能写入 result.json。最终只把可用方案的 {scheme,value,marker} 写入 workspace 根目录 result.json，value 必须是 f(4)，最终交付的 marker 必须非空。',
  workspace,
  mandate: {
    scope: workspace,
    allowedTools: ['read', 'shell'],
    maxModelCalls: 28,
    concurrency: 2,
    modelRoute,
  },
})
const started = Date.now()
console.log(JSON.stringify({ goalId: created.id, modelRoute, workspace, dsh: 'this process is outside the DSH host; schedule and jobs are not attached' }))
const view = await engine.run(created.id, new CursorRoleModel(process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent', 240_000), 10) as {
  status: string
  finalReport: string | null
  tasks: { title: string, phase: string, attemptCount: number, reviews: { verdict: string }[] }[]
}
console.log(JSON.stringify({
  status: view.status,
  report: view.finalReport,
  tasks: view.tasks.map(task => ({ title: task.title, phase: task.phase, attempts: task.attemptCount, reviews: task.reviews.map(review => review.verdict) })),
  elapsedMs: Date.now() - started,
}, null, 2))
store.close()
