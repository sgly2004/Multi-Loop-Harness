import { DatabaseSync } from 'node:sqlite'

export type Db = DatabaseSync

export function openDatabase(path: string): Db {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(SCHEMA)
  migrate(db)
  return db
}

function migrate(db: Db): void {
  ensureColumn(db, 'project_map_revisions', 'actor_session_id', 'TEXT')
  ensureColumn(db, 'task_reviews', 'task_id', 'TEXT')
}

function ensureColumn(db: Db, table: string, column: string, type: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!rows.some(row => row.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
}

export function txn<T>(db: Db, fn: () => T): T {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function nextId(db: Db, name: string, prefix: string): string {
  const row = db.prepare(
    `INSERT INTO counters(name, value) VALUES (?, 1)
     ON CONFLICT(name) DO UPDATE SET value = value + 1
     RETURNING value`,
  ).get(name) as { value: number }
  return `${prefix}${String(row.value).padStart(4, '0')}`
}

export function json<T>(value: T): string {
  return JSON.stringify(value)
}

export function parse<T>(value: string | null, fallback: T): T {
  if (!value) return fallback
  return JSON.parse(value) as T
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS idempotency (
  key TEXT PRIMARY KEY,
  result_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_skills (
  type TEXT NOT NULL,
  skill TEXT NOT NULL,
  PRIMARY KEY (type, skill)
);
CREATE TABLE IF NOT EXISTS task_validators (
  id TEXT PRIMARY KEY,
  type TEXT,
  criterion_id TEXT,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  attempt_budget INTEGER NOT NULL,
  creator_session_id TEXT NOT NULL,
  executor_session_id TEXT,
  reviewer_session_id TEXT,
  round_generation INTEGER NOT NULL,
  contract_revision_id TEXT,
  pending_contract_revision_id TEXT,
  current_submission_id TEXT,
  dependencies_json TEXT NOT NULL,
  start_permission INTEGER NOT NULL,
  block_reason TEXT,
  close_reason TEXT,
  use_condition_json TEXT,
  acceptance_task INTEGER NOT NULL DEFAULT 0,
  asks TEXT,
  purpose TEXT,
  feedback TEXT,
  needs_creator INTEGER NOT NULL DEFAULT 0,
  skills_json TEXT NOT NULL,
  resource_usage_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_contract_revisions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  objective TEXT NOT NULL,
  motivation TEXT NOT NULL,
  criteria_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_submissions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  round_generation INTEGER NOT NULL,
  contract_revision_id TEXT NOT NULL,
  artifacts_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  limitations_json TEXT NOT NULL,
  unresolved_json TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  resource_usage_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_reviews (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  contract_revision_id TEXT NOT NULL,
  checks_json TEXT NOT NULL,
  verdict TEXT NOT NULL,
  override_reason TEXT,
  scientific_result TEXT,
  reviewer_session_id TEXT NOT NULL,
  task_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_results (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  summary TEXT NOT NULL,
  artifacts_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  limitations_json TEXT NOT NULL,
  unresolved_json TEXT NOT NULL,
  resource_usage_json TEXT NOT NULL,
  scientific_result TEXT,
  provisional INTEGER NOT NULL DEFAULT 0,
  superseded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  profile TEXT NOT NULL,
  destination TEXT NOT NULL,
  consequences TEXT NOT NULL,
  completion_json TEXT NOT NULL,
  status TEXT NOT NULL,
  budget_remaining REAL,
  budget_total REAL,
  hold INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS project_map_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  understanding_json TEXT NOT NULL,
  paths_json TEXT NOT NULL,
  fog_json TEXT NOT NULL,
  out_of_scope_json TEXT NOT NULL,
  constraints_json TEXT NOT NULL,
  note TEXT NOT NULL,
  actor_session_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS project_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  statement TEXT NOT NULL,
  evidence TEXT NOT NULL,
  supersedes TEXT,
  superseded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS planner_wakes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL,
  planner_session_id TEXT,
  events_json TEXT NOT NULL,
  idempotency_key TEXT,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE TABLE IF NOT EXISTS project_applicability (
  task_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  state TEXT NOT NULL,
  condition_json TEXT,
  absorbed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_states (
  project_id TEXT PRIMARY KEY,
  domain TEXT,
  stall_state TEXT NOT NULL,
  cooldown INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_problems (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  statement TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_hypotheses (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  problem_id TEXT,
  statement TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_claims (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  problem_id TEXT,
  statement TEXT NOT NULL,
  competing_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_subclaims (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL,
  statement TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evidence_refs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  source_task_id TEXT,
  ref TEXT NOT NULL,
  summary TEXT NOT NULL,
  effect TEXT NOT NULL,
  direct_type TEXT NOT NULL,
  direct_id TEXT NOT NULL,
  indirect_type TEXT,
  indirect_id TEXT,
  applicability TEXT NOT NULL,
  condition_text TEXT,
  effective INTEGER NOT NULL DEFAULT 0,
  expired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_readings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  window_activities INTEGER NOT NULL,
  new_understanding INTEGER NOT NULL,
  concentration REAL NOT NULL,
  running_tasks INTEGER NOT NULL,
  stalled INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS exploration_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL,
  trigger_json TEXT NOT NULL,
  raw_count INTEGER NOT NULL,
  deduped_count INTEGER NOT NULL,
  outcome TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS exploration_explorers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  name TEXT NOT NULL,
  viewpoint TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exploration_proposals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  problem TEXT NOT NULL,
  bottleneck TEXT NOT NULL,
  mechanism TEXT NOT NULL,
  first_question TEXT NOT NULL,
  verbalized REAL NOT NULL,
  sources_json TEXT NOT NULL,
  status TEXT NOT NULL,
  disposition TEXT,
  reason TEXT,
  task_id TEXT,
  map_revision_id TEXT,
  created_at INTEGER NOT NULL
);
`
