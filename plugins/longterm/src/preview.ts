import { createServer } from 'node:http'
import { LongTermStore } from './store.ts'

const path = process.argv[2]
const port = Number(process.argv[3] || 8765)
if (!path) throw new Error('usage: preview.ts <sqlite> [port]')
const store = new LongTermStore(path)
const goals = store.db.prepare('SELECT id, title, status FROM lt_goals ORDER BY created_at').all() as { id: string, title: string, status: string }[]

createServer((request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  if (url.pathname === '/api/board') {
    const id = url.searchParams.get('id') || goals[0]?.id
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify({ goals, goal: id ? store.view(id) : null }))
    return
  }
  const id = url.searchParams.get('id') || goals[0]?.id
  const tab = url.searchParams.get('tab') || 'overview'
  const taskId = url.searchParams.get('task') || ''
  const goal = id ? store.view(id) as Goal : null
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  response.end(render(goal, tab, taskId, goals))
}).listen(port, '127.0.0.1', () => {
  console.log(`preview http://127.0.0.1:${port}`)
})

interface Goal {
  id: string
  title: string
  status: string
  goal: string
  ownerSessionId: string
  modelCalls: number
  callsLeft: number
  budget: { maxModelCalls: number, concurrency: number }
  map: { destination: string, fog: string[], outOfScope: string[], constraints: string[], decisions: { taskId: string, title: string, answer: string }[] }
  frontier: { id: string, title: string }[]
  milestones: { id: string, title: string, status: string, criteria: string, report: { body?: string } | null }[]
  counts: { running: number, reviewing: number, blocked: number }
  runs: { id: string, role: string, taskId: string | null, model: string, state: string, sessionId: string, error: string | null }[]
  tasks: Task[]
  wait: { reason: string } | null
  finalReport: string | null
}
interface Task {
  id: string
  identifier: string
  title: string
  phase: string
  kind: string
  objective: string
  rationale: string
  attemptCount: number
  attemptBudget: number
  contractVersion: number
  executor: { role: string, instruction: string, modelRoute: string, skills: string[], resolvedSkills?: { name: string, version: string }[], outputContract: unknown }
  reviewer: { role: string, instruction: string, skills: string[], acceptanceCriteria?: string[] }
  blockers: { title: string, identifier: string }[]
  attempts: { id: string, n: number, role: string, status: string, sessionId: string }[]
  reviews: { verdict: string, score: number | null, defects: string[], sessionId: string }[]
  evaluation: { outcome: string, contribution: string } | null
  activity: { kind: string, actor: string }[]
}

function render(goal: Goal | null, tab: string, taskId: string, goals: { id: string, title: string, status: string }[]): string {
  if (!goal) return '<p>没有目标</p>'
  const task = goal.tasks.find(item => item.id === taskId)
  const body = task ? taskHtml(goal, task) : tab === 'issues' ? issuesHtml(goal) : tab === 'milestones' ? milesHtml(goal) : tab === 'runs' ? runsHtml(goal) : overviewHtml(goal)
  const nav = ['overview', 'issues', 'milestones', 'runs'].map(name => `<a href="?id=${goal.id}&tab=${name}">${name}</a>`).join(' ')
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(goal.title)}</title>
<style>
  body { margin: 0; font: 13px/1.45 ui-sans-serif, system-ui, sans-serif; background: #f6f5f2; color: #1d1c1a; }
  header, main { padding: 16px 22px; }
  header { display: flex; justify-content: space-between; border-bottom: 1px solid #e4e0d8; }
  h1 { font-size: 18px; margin: 0; }
  .meta { color: #6d6a64; font-size: 12px; }
  nav a { margin-right: 12px; color: inherit; }
  .split { display: grid; grid-template-columns: minmax(0,2fr) minmax(220px,1fr); gap: 16px; }
  article, aside section, .card { border: 1px solid #e4e0d8; border-radius: 10px; padding: 12px; margin-bottom: 10px; background: white; }
  table { width: 100%; border-collapse: collapse; }
  td, th { text-align: left; padding: 6px; border-bottom: 1px solid #eee; }
  a.row { display: grid; grid-template-columns: 80px 1fr 90px 80px; gap: 8px; padding: 8px 0; border-bottom: 1px solid #eee; color: inherit; text-decoration: none; }
</style>
<header><div><div class="meta">Long term</div><h1>${escapeHtml(goal.title)}</h1><div class="meta">${escapeHtml(goal.status)} · ${escapeHtml(goal.ownerSessionId)} · 调用 ${goal.modelCalls}/${goal.budget.maxModelCalls}</div></div>
<div class="meta">${goals.map(item => item.title).join(' · ')}</div></header>
<main><nav>${nav}</nav>${body}</main>`
}

function overviewHtml(goal: Goal): string {
  const latest = goal.milestones.at(-1)
  return `<div class="split"><div>
    <article><h2>Destination</h2><p>${escapeHtml(goal.map.destination)}</p><p class="meta">${escapeHtml((goal.map.constraints || []).join(' · ') || '约束未记录')}</p></article>
    <article><h2>最近汇报</h2><p>${latest ? escapeHtml(latest.title) : '还没有里程碑'}</p><p>${latest?.report?.body ? escapeHtml(latest.report.body) : '未记录'}</p></article>
    <article><h2>Frontier（${goal.frontier.length}）</h2>${goal.frontier.map(task => `<p><a href="?id=${goal.id}&tab=issues&task=${task.id}">${escapeHtml(task.title)}</a></p>`).join('') || '<p class="meta">当前没有可执行任务</p>'}</article>
    <article><h2>Decisions so far</h2>${goal.map.decisions.map(item => `<p>${escapeHtml(item.title)}：${escapeHtml(item.answer)}</p>`).join('') || '<p class="meta">还没有被证据改写的决策</p>'}</article>
    <article><h2>Not yet specified</h2>${goal.map.fog.map(item => `<p>${escapeHtml(item)}</p>`).join('') || '<p class="meta">没有留下 Fog</p>'}</article>
    <p class="meta">Out of scope：${escapeHtml(goal.map.outOfScope.join('、') || '未记录')}</p>
  </div><aside>
    <section><h2>当前状态</h2><p>Owner: ${escapeHtml(goal.status)}</p><p>${goal.wait ? '等待：' + escapeHtml(goal.wait.reason) : '等待：没有挂起的唤醒'}</p></section>
    <section><h2>资源</h2><p>剩余调用 ${goal.callsLeft}</p><p>并发上限 ${goal.budget.concurrency}</p></section>
    <section><h2>里程碑</h2>${goal.milestones.map(item => `<p>${item.status === 'reached' ? '✓' : '○'} ${escapeHtml(item.title)}</p>`).join('')}</section>
    <section><h2>计数</h2><p>运行 ${goal.counts.running} · 待验收 ${goal.counts.reviewing} · 阻塞 ${goal.counts.blocked}</p><p class="meta">${escapeHtml(goal.finalReport || '')}</p></section>
  </aside></div>`
}

function issuesHtml(goal: Goal): string {
  const groups = new Map<string, Task[]>()
  for (const task of goal.tasks) {
    const rows = groups.get(task.phase) ?? []
    rows.push(task)
    groups.set(task.phase, rows)
  }
  return [...groups.entries()].map(([phase, rows]) => `<section class="card"><h2>${escapeHtml(phase)} (${rows.length})</h2>${rows.map(task => `<a class="row" href="?id=${goal.id}&tab=issues&task=${task.id}"><span class="meta">${escapeHtml(task.identifier)}</span><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(task.kind)}</span><span>${task.attemptCount}/${task.attemptBudget}</span></a>`).join('')}</section>`).join('')
}

function milesHtml(goal: Goal): string {
  return goal.milestones.map(item => `<article><h2>${escapeHtml(item.title)}</h2><p class="meta">${escapeHtml(item.status)} · ${escapeHtml(item.criteria)}</p><p>${escapeHtml(item.report?.body || '报告未记录')}</p></article>`).join('') || '<p>还没有汇报。</p>'
}

function runsHtml(goal: Goal): string {
  return `<table><tr><th>角色</th><th>模型</th><th>状态</th><th>会话</th><th>错误</th></tr>${goal.runs.map(run => `<tr><td>${escapeHtml(run.role)}</td><td>${escapeHtml(run.model)}</td><td>${escapeHtml(run.state)}</td><td>${escapeHtml(run.sessionId)}</td><td>${escapeHtml(run.error || '—')}</td></tr>`).join('')}</table>`
}

function taskHtml(goal: Goal, task: Task): string {
  return `<p><a href="?id=${goal.id}&tab=issues">← Issues</a></p><div class="split"><article>
    <h1>${escapeHtml(task.identifier)} · ${escapeHtml(task.title)}</h1>
    <p>${escapeHtml(task.objective)}</p><p class="meta">${escapeHtml(task.rationale)}</p>
    <section><h2>Contract v${task.contractVersion}</h2><p>产出：${escapeHtml(JSON.stringify(task.executor.outputContract))}</p><p>验收：${escapeHtml((task.reviewer.acceptanceCriteria || []).join('；'))}</p></section>
    <section><h2>Executor</h2><p>${escapeHtml(task.executor.role)}</p><p>${escapeHtml(task.executor.instruction)}</p><p class="meta">${escapeHtml(JSON.stringify(task.executor.resolvedSkills || task.executor.skills))} · ${escapeHtml(task.executor.modelRoute)}</p></section>
    <section><h2>Reviewer</h2><p>${escapeHtml(task.reviewer.role)}</p><p>${escapeHtml(task.reviewer.instruction)}</p></section>
    <section><h2>Attempts</h2>${task.attempts.map(attempt => `<p>#${attempt.n} ${escapeHtml(attempt.role)} · ${escapeHtml(attempt.status)} · ${escapeHtml(attempt.sessionId)}</p>`).join('')}</section>
    <section><h2>Reviews</h2>${task.reviews.map(review => `<p>${escapeHtml(review.verdict)} ${review.score ?? ''} ${escapeHtml(review.defects.join('；'))}</p>`).join('')}</section>
    <section><h2>最终评价</h2><p>${task.evaluation ? escapeHtml(task.evaluation.outcome + ' · ' + task.evaluation.contribution) : '未记录'}</p></section>
  </article><aside><section><p>Status ${escapeHtml(task.phase)}</p><p>Kind ${escapeHtml(task.kind)}</p><p>Budget ${task.attemptCount}/${task.attemptBudget}</p><p>Blocked by ${escapeHtml(task.blockers.map(item => item.title).join(', ') || '无')}</p></section></aside></div>`
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
