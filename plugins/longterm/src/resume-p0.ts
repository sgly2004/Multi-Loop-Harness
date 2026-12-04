import { join } from 'node:path'
import { CursorRoleModel } from './cursor-model.ts'
import { LongTermEngine } from './engine.ts'
import { LongTermStore } from './store.ts'

const root = join(import.meta.dirname, '../../../workspace/longterm-evidence/p0')
const store = new LongTermStore(join(root, 'p0.sqlite'))
const goalId = String((store.db.prepare(`SELECT id FROM lt_goals ORDER BY created_at DESC LIMIT 1`).get() as { id: string }).id)
const engine = new LongTermEngine(store, join(root, 'loop.jsonl'))
const started = Date.now()
console.log(JSON.stringify({ resume: goalId, status: store.goal(goalId)['status'], calls: store.goal(goalId)['model_calls'] }))
const view = await engine.run(goalId, new CursorRoleModel(process.env.LONGTERM_AGENT || '/Users/liuqiyuan/.local/bin/agent', 420_000), 8) as {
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
