#!/usr/bin/env node
/**
 * Collect the measurable outcome of one CollWe Debug Sprint trial.
 *
 * Usage: node collect.mjs <trial-dir>
 *
 * Reads the Long Term database of the trial and the DSH session logs of the
 * same run, and writes trial/collwe-metrics.json. Nothing here trusts a
 * framework's internal PASS: the external score is produced separately by
 * score.py.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const repo = resolve(import.meta.dirname, '../../..')
const testHome = join(repo, '.dsh-home-test')
const trial = resolve(process.argv[2])
const marker = trial.split('/').filter(Boolean).pop()

const database = new DatabaseSync(join(trial, 'longterm.sqlite'), { readOnly: true })
const rows = (table) => database.prepare(`SELECT * FROM ${table}`).all()
const goals = rows('lt_goals')
const goal = goals[0] ?? {}
const tasks = rows('lt_task_meta')
const deps = rows('lt_deps')
const attempts = rows('lt_attempts')
const runs = rows('lt_runs')
const submissions = rows('lt_submissions')
const reviews = rows('lt_reviews')
const events = rows('lt_events')
const wakes = rows('lt_wakes')
const mapRevisions = rows('lt_map_revisions')
const milestones = rows('lt_milestones')
database.close()

const roleBySession = new Map()
if (goal.dsh_session_id) roleBySession.set(goal.dsh_session_id, 'owner')
for (const attempt of attempts) {
  if (attempt.cursor_chat_id) roleBySession.set(attempt.cursor_chat_id, attempt.role)
}

const sessionsRoot = join(testHome, 'sessions')
const sessionDirs = []
if (existsSync(sessionsRoot)) {
  for (const slug of readdirSync(sessionsRoot)) {
    if (!slug.includes(marker)) continue
    const slugPath = join(sessionsRoot, slug)
    for (const entry of readdirSync(slugPath)) {
      const file = join(slugPath, entry, 'session.v4.jsonl.zstd')
      if (existsSync(file)) sessionDirs.push({ id: entry, file })
    }
  }
}

const tokens = { owner: {}, executor: {}, reviewer: {} }
const toolCalls = { owner: {}, executor: {}, reviewer: {} }
const modelResponses = { owner: 0, executor: 0, reviewer: 0 }
for (const session of sessionDirs) {
  const role = roleBySession.get(session.id) ?? 'unknown'
  const raw = execFileSync('zstd', ['-qdc', session.file], { maxBuffer: 256 * 1024 * 1024 }).toString('utf8')
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'assistant/message') {
      const usage = event.data?.usage ?? {}
      modelResponses[role] = (modelResponses[role] ?? 0) + 1
      const bucket = tokens[role] ?? (tokens[role] = {})
      for (const field of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens']) {
        bucket[field] = (bucket[field] ?? 0) + Number(usage[field] ?? 0)
      }
    }
    if (event.type === 'tool/call') {
      const bucket = toolCalls[role] ?? (toolCalls[role] = {})
      const name = String(event.data?.name ?? 'unknown')
      bucket[name] = (bucket[name] ?? 0) + 1
    }
  }
}

const taskTitles = new Map(tasks.map(task => [task.task_id, task.title]))
const ownerCreatedTasks = tasks.filter(task => task.created_by === 'owner' || task.rationale === 'Owner')
const followUp = tasks.length - 1
const revisions = reviews.filter(review => review.verdict === 'REVISE').length

const metrics = {
  trial,
  goal: {
    id: goal.id,
    title: goal.title,
    status: goal.status,
    finish_reason: goal.finish_reason,
    model_calls: goal.model_calls,
    work_calls: goal.work_calls,
    created_at: goal.created_at,
    updated_at: goal.updated_at,
  },
  tasks: tasks.map(task => ({
    id: task.task_id,
    title: task.title,
    kind: task.kind,
    status: task.status,
    phase: task.phase,
    created_at: task.created_at,
  })),
  dependencies: deps.map(dep => ({ task: dep.task_id, depends_on: dep.depends_on })),
  attempts: attempts.map(attempt => ({
    role: attempt.role,
    task: taskTitles.get(attempt.task_id) ?? attempt.task_id,
    status: attempt.status,
    failure_kind: attempt.failure_kind,
    infra_retry_count: attempt.infra_retry_count,
    recovery_count: attempt.recovery_count,
    started_at: attempt.started_at,
    ended_at: attempt.ended_at,
  })),
  runs: runs.map(run => ({
    role: run.role,
    task: taskTitles.get(run.task_id) ?? run.task_id,
    state: run.state,
    started_at: run.started_at,
    ended_at: run.ended_at,
    error: run.error,
  })),
  submissions: submissions.map(submission => ({
    task: taskTitles.get(submission.task_id) ?? submission.task_id,
    summary: submission.summary,
    fields: submission.fields_json,
    artifacts: submission.artifacts_json,
    created_at: submission.created_at,
  })),
  reviews: reviews.map(review => ({
    task: taskTitles.get(review.task_id) ?? review.task_id,
    verdict: review.verdict,
    applied: review.applied,
    defects: review.defects_json,
    created_at: review.created_at,
  })),
  eventTypes: events.reduce((acc, event) => {
    acc[event.type] = (acc[event.type] ?? 0) + 1
    return acc
  }, {}),
  ownerWakes: wakes.length,
  mapRevisions: mapRevisions.length,
  milestones: milestones.map(milestone => ({ title: milestone.title, status: milestone.status })),
  routeChanges: {
    tasksCreated: tasks.length,
    followUpTasks: followUp,
    ownerCreatedTasks: ownerCreatedTasks.length,
    milestones: milestones.map(milestone => milestone.title),
    mapRevisions: mapRevisions.length,
  },
  repeatedWork: {
    revisions,
    attemptsPerTask: attempts.reduce((acc, attempt) => {
      const title = taskTitles.get(attempt.task_id) ?? attempt.task_id
      acc[title] = (acc[title] ?? 0) + 1
      return acc
    }, {}),
  },
  tokens,
  toolCalls,
  modelResponses,
  sessions: sessionDirs.length,
}
writeFileSync(join(trial, 'collwe-metrics.json'), JSON.stringify(metrics, null, 2))
console.log(JSON.stringify({
  status: goal.status,
  tasks: tasks.length,
  ownerWakes: wakes.length,
  tokens,
  modelResponses,
  revisions,
}, null, 2))
