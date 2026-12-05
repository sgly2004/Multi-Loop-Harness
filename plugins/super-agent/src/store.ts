import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type IntentStatus = 'draft' | 'active' | 'fulfilled' | 'superseded' | 'canceled'
export type Disposition = 'notify' | 'digest' | 'archive' | 'needs_user'

export interface Intent {
  id: string
  sourceRef: string
  utterance: string
  objective: string
  constraints: string[]
  reporting: string
  scope: string
  status: IntentStatus
  revision: number
  bindings: Binding[]
}

export interface Binding {
  kind: 'session' | 'task' | 'longterm' | 'schedule' | 'skill' | 'memory' | 'trigger'
  ref: string
}

export interface InboxItem {
  eventId: string
  sourceKind: string
  sourceRef: string
  occurredAt: number
  summary: string
  authorization: boolean
  processingState: 'pending' | 'processing' | 'processed'
  disposition: Disposition | null
  briefId: string | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL,
  session_id TEXT,
  model TEXT NOT NULL,
  quiet TEXT NOT NULL,
  preference TEXT NOT NULL
);
INSERT OR IGNORE INTO config(id, enabled, session_id, model, quiet, preference) VALUES (1, 1, NULL, 'composer-2.5', '', '重要的立即说，普通的汇总');
CREATE TABLE IF NOT EXISTS intents (
  id TEXT PRIMARY KEY,
  source_ref TEXT NOT NULL,
  utterance TEXT NOT NULL,
  objective TEXT NOT NULL,
  constraints_json TEXT NOT NULL,
  reporting TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL,
  revision INTEGER NOT NULL,
  bindings_json TEXT NOT NULL,
  operation_key TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS inbox (
  event_id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  authorization INTEGER NOT NULL,
  processing_state TEXT NOT NULL,
  disposition TEXT,
  brief_id TEXT
);
CREATE TABLE IF NOT EXISTS briefs (
  id TEXT PRIMARY KEY,
  event_ids_json TEXT NOT NULL,
  body TEXT NOT NULL,
  delivered_ref TEXT,
  created_at INTEGER NOT NULL
);
`

export class SecretaryStore {
  readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(SCHEMA)
  }

  config(): { enabled: boolean, sessionId: string | null, model: string, quiet: string, preference: string } {
    const row = this.db.prepare('SELECT * FROM config WHERE id = 1').get() as Record<string, unknown>
    return {
      enabled: Number(row['enabled']) === 1,
      sessionId: row['session_id'] ? String(row['session_id']) : null,
      model: String(row['model']),
      quiet: String(row['quiet']),
      preference: String(row['preference']),
    }
  }

  setConfig(patch: Partial<{ enabled: boolean, sessionId: string | null, model: string, quiet: string, preference: string }>): void {
    const current = this.config()
    const next = { ...current, ...patch }
    this.db.prepare('UPDATE config SET enabled = ?, session_id = ?, model = ?, quiet = ?, preference = ? WHERE id = 1').run(
      next.enabled ? 1 : 0, next.sessionId, next.model, next.quiet, next.preference,
    )
  }

  putIntent(input: { utterance: string, objective: string, constraints?: string[], reporting?: string, scope?: string, sourceRef: string, operationKey: string }): Intent {
    const prior = this.db.prepare('SELECT id FROM intents WHERE operation_key = ?').get(input.operationKey) as { id?: string } | undefined
    if (prior?.id) return this.intent(prior.id)
    const id = `intent-${randomUUID()}`
    this.db.prepare(`INSERT INTO intents(id, source_ref, utterance, objective, constraints_json, reporting, scope, status, revision, bindings_json, operation_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1, '[]', ?)`).run(
      id, input.sourceRef, input.utterance, input.objective, JSON.stringify(input.constraints ?? []), input.reporting ?? '', input.scope || 'global', input.operationKey,
    )
    return this.intent(id)
  }

  intent(id: string): Intent {
    const row = this.db.prepare('SELECT * FROM intents WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!row) throw new Error(`意图 ${id} 不存在`)
    return this.intentRow(row)
  }

  intents(): Intent[] {
    return (this.db.prepare('SELECT * FROM intents ORDER BY revision').all() as Record<string, unknown>[]).map(row => this.intentRow(row))
  }

  revise(id: string, patch: { objective?: string, status?: IntentStatus, utterance?: string }): Intent {
    const current = this.intent(id)
    this.db.prepare('UPDATE intents SET objective = ?, status = ?, utterance = ?, revision = revision + 1 WHERE id = ?').run(
      patch.objective ?? current.objective, patch.status ?? current.status, patch.utterance ?? current.utterance, id,
    )
    return this.intent(id)
  }

  bind(id: string, binding: Binding): Intent {
    const current = this.intent(id)
    if (current.bindings.some(item => item.kind === binding.kind && item.ref === binding.ref)) return current
    const bindings = [...current.bindings, binding]
    this.db.prepare('UPDATE intents SET bindings_json = ?, revision = revision + 1 WHERE id = ?').run(JSON.stringify(bindings), id)
    return this.intent(id)
  }

  ingest(item: Omit<InboxItem, 'processingState' | 'disposition' | 'briefId'>): { item: InboxItem, created: boolean } {
    const prior = this.db.prepare('SELECT * FROM inbox WHERE event_id = ?').get(item.eventId) as Record<string, unknown> | undefined
    if (prior) return { item: this.inboxRow(prior), created: false }
    const disposition = item.authorization ? 'needs_user' : null
    this.db.prepare(`INSERT INTO inbox(event_id, source_kind, source_ref, occurred_at, summary, authorization, processing_state, disposition)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`).run(
      item.eventId, item.sourceKind, item.sourceRef, item.occurredAt, item.summary, item.authorization ? 1 : 0, disposition,
    )
    return { item: this.inboxItem(item.eventId), created: true }
  }

  inbox(state?: string): InboxItem[] {
    const rows = state
      ? this.db.prepare('SELECT * FROM inbox WHERE processing_state = ? ORDER BY occurred_at').all(state)
      : this.db.prepare('SELECT * FROM inbox ORDER BY occurred_at').all()
    return (rows as Record<string, unknown>[]).map(row => this.inboxRow(row))
  }

  resolve(eventId: string, disposition: Disposition, briefId: string | null): InboxItem {
    const current = this.inboxItem(eventId)
    if (current.authorization && disposition !== 'needs_user') throw new Error('授权事项不能被降级')
    this.db.prepare('UPDATE inbox SET disposition = ?, processing_state = ?, brief_id = ? WHERE event_id = ?').run(
      disposition, 'processed', briefId, eventId,
    )
    return this.inboxItem(eventId)
  }

  publishBrief(eventIds: string[], body: string, deliveredRef: string | null): { id: string } {
    const id = `brief-${randomUUID()}`
    this.db.prepare('INSERT INTO briefs(id, event_ids_json, body, delivered_ref, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id, JSON.stringify(eventIds), body, deliveredRef, Date.now(),
    )
    for (const eventId of eventIds) {
      const item = this.inboxItem(eventId)
      if (item.authorization) continue
      this.resolve(eventId, item.disposition === 'notify' ? 'notify' : 'digest', id)
    }
    return { id }
  }

  briefs(): { id: string, eventIds: string[], body: string, deliveredRef: string | null, createdAt: number }[] {
    return (this.db.prepare('SELECT * FROM briefs ORDER BY created_at DESC').all() as Record<string, unknown>[]).map(row => ({
      id: String(row['id']),
      eventIds: JSON.parse(String(row['event_ids_json'])) as string[],
      body: String(row['body']),
      deliveredRef: row['delivered_ref'] ? String(row['delivered_ref']) : null,
      createdAt: Number(row['created_at']),
    }))
  }

  close(): void { this.db.close() }

  private inboxItem(eventId: string): InboxItem {
    const row = this.db.prepare('SELECT * FROM inbox WHERE event_id = ?').get(eventId) as Record<string, unknown> | undefined
    if (!row) throw new Error(`收件 ${eventId} 不存在`)
    return this.inboxRow(row)
  }

  private intentRow(row: Record<string, unknown>): Intent {
    return {
      id: String(row['id']),
      sourceRef: String(row['source_ref']),
      utterance: String(row['utterance']),
      objective: String(row['objective']),
      constraints: JSON.parse(String(row['constraints_json'])) as string[],
      reporting: String(row['reporting']),
      scope: String(row['scope']),
      status: String(row['status']) as IntentStatus,
      revision: Number(row['revision']),
      bindings: JSON.parse(String(row['bindings_json'])) as Binding[],
    }
  }

  private inboxRow(row: Record<string, unknown>): InboxItem {
    return {
      eventId: String(row['event_id']),
      sourceKind: String(row['source_kind']),
      sourceRef: String(row['source_ref']),
      occurredAt: Number(row['occurred_at']),
      summary: String(row['summary']),
      authorization: Number(row['authorization']) === 1,
      processingState: String(row['processing_state']) as InboxItem['processingState'],
      disposition: row['disposition'] ? String(row['disposition']) as InboxItem['disposition'] : null,
      briefId: row['brief_id'] ? String(row['brief_id']) : null,
    }
  }
}
