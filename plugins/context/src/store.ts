import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type SourceKind = 'capture' | 'machine' | 'subscription' | 'feedback'

export interface RawRecord {
  id: string
  sourceKind: SourceKind
  sourceRef: string
  occurredAt: number
  ingestedAt: number
  scope: string
  tags: string[]
  originalText: string
  media: { path: string, name: string, mime: string }[]
  derivedText: string
  derivedStatus: 'none' | 'pending' | 'ready' | 'failed'
  derivedMeta: Record<string, unknown>
  deletedAt: number | null
}

export interface AppendInput {
  sourceKind: SourceKind
  sourceRef: string
  occurredAt?: number
  scope?: string
  tags?: string[]
  originalText?: string
  media?: { name: string, mime: string, bytes?: Buffer }[]
  idempotencyKey: string
  writerSessionId: string
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  ingested_at INTEGER NOT NULL,
  scope TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  original_text TEXT NOT NULL,
  media_json TEXT NOT NULL,
  derived_text TEXT NOT NULL,
  derived_status TEXT NOT NULL,
  derived_meta_json TEXT NOT NULL,
  deleted_at INTEGER,
  idempotency_key TEXT NOT NULL UNIQUE,
  writer_session_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS record_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id TEXT NOT NULL,
  patch_json TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  rule_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS timeline_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL,
  paused INTEGER NOT NULL,
  exclude_json TEXT NOT NULL,
  retain_ms INTEGER NOT NULL,
  window_title INTEGER NOT NULL
);
INSERT OR IGNORE INTO timeline_config(id, enabled, paused, exclude_json, retain_ms, window_title)
VALUES (1, 0, 0, '[]', 604800000, 0);
CREATE TABLE IF NOT EXISTS tag_rules (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  position INTEGER NOT NULL,
  source_kind TEXT NOT NULL,
  match_text TEXT NOT NULL,
  tag TEXT NOT NULL
);
`

export class ContextStore {
  readonly db: DatabaseSync
  readonly root: string
  private readonly now: () => number

  constructor(dbPath: string, now = () => Date.now()) {
    this.now = now
    this.root = dbPath === ':memory:' ? '' : dirname(dbPath)
    if (this.root) mkdirSync(join(this.root, 'attachments'), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA foreign_keys = ON')
    if (dbPath !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec(SCHEMA)
  }

  append(input: AppendInput): { record: RawRecord, created: boolean } {
    const key = input.idempotencyKey.trim()
    if (!key) throw new Error('缺少幂等键')
    if (!input.writerSessionId) throw new Error('缺少写入会话')
    const prior = this.db.prepare('SELECT * FROM records WHERE idempotency_key = ?').get(key) as Record<string, unknown> | undefined
    if (prior) return { record: this.row(prior), created: false }
    const id = `rec-${randomUUID()}`
    const at = this.now()
    const media = (input.media ?? []).map(item => {
      const path = this.root ? join(this.root, 'attachments', `${id}-${item.name}`) : `${id}-${item.name}`
      if (this.root && item.bytes) writeFileSync(path, item.bytes)
      return { path, name: item.name, mime: item.mime }
    })
    const text = input.originalText ?? ''
    const tags = this.applyTagRules(input.sourceKind, text, input.tags ?? [])
    const derivedStatus = text.trim() ? 'none' : (media.length ? 'pending' : 'none')
    this.db.prepare(`INSERT INTO records(id, source_kind, source_ref, occurred_at, ingested_at, scope, tags_json, original_text, media_json, derived_text, derived_status, derived_meta_json, idempotency_key, writer_session_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, '{}', ?, ?)`).run(
      id, input.sourceKind, input.sourceRef, input.occurredAt ?? at, at, input.scope || 'global',
      JSON.stringify(tags), text, JSON.stringify(media), derivedStatus, key, input.writerSessionId,
    )
    return { record: this.get(id), created: true }
  }

  get(id: string): RawRecord {
    const row = this.db.prepare('SELECT * FROM records WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!row || row['deleted_at']) throw new Error(`记录 ${id} 不存在`)
    return this.row(row)
  }

  search(query: { sourceKind?: string, scope?: string, tag?: string, text?: string, before?: number, limit?: number }): RawRecord[] {
    const clauses = ['deleted_at IS NULL']
    const args: (string | number)[] = []
    if (query.sourceKind) { clauses.push('source_kind = ?'); args.push(query.sourceKind) }
    if (query.scope) { clauses.push('scope = ?'); args.push(query.scope) }
    if (query.before) { clauses.push('occurred_at < ?'); args.push(query.before) }
    if (query.text) { clauses.push('(original_text LIKE ? OR derived_text LIKE ? OR source_ref LIKE ?)'); const like = `%${query.text}%`; args.push(like, like, like) }
    if (query.tag) { clauses.push('tags_json LIKE ?'); args.push(`%${JSON.stringify(query.tag)}%`) }
    const limit = Math.min(query.limit ?? 50, 200)
    const rows = this.db.prepare(`SELECT * FROM records WHERE ${clauses.join(' AND ')} ORDER BY occurred_at DESC LIMIT ?`).all(...args, limit) as Record<string, unknown>[]
    return rows.map(row => this.row(row))
  }

  setDerived(id: string, status: RawRecord['derivedStatus'], text: string, meta: Record<string, unknown>): void {
    const current = this.get(id)
    this.db.prepare('UPDATE records SET derived_status = ?, derived_text = ?, derived_meta_json = ? WHERE id = ?').run(status, text, JSON.stringify(meta), id)
    this.db.prepare('INSERT INTO record_history(record_id, patch_json, at) VALUES (?, ?, ?)').run(id, JSON.stringify({ derivedStatus: status, from: current.derivedStatus }), this.now())
  }

  remove(id: string): void {
    const row = this.db.prepare('SELECT media_json, deleted_at FROM records WHERE id = ?').get(id) as { media_json?: string, deleted_at?: number } | undefined
    if (!row || row.deleted_at) return
    const media = JSON.parse(row.media_json || '[]') as { path: string }[]
    for (const item of media) {
      if (this.root && item.path.startsWith(this.root)) rmSync(item.path, { force: true })
    }
    this.db.prepare('UPDATE records SET deleted_at = ?, original_text = ?, derived_text = ?, media_json = ? WHERE id = ?').run(this.now(), '', '', '[]', id)
  }

  feedback(input: { sessionId: string, messageId: string, rating: 'positive' | 'negative', note?: string, writerSessionId: string }): { record: RawRecord, created: boolean } {
    const ref = `feedback:${input.sessionId}:${input.messageId}`
    return this.append({
      sourceKind: 'feedback',
      sourceRef: ref,
      originalText: `${input.rating}${input.note ? `\n${input.note}` : ''}`,
      tags: [input.rating],
      idempotencyKey: ref,
      writerSessionId: input.writerSessionId,
      scope: 'global',
    })
  }

  withdrawFeedback(sessionId: string, messageId: string): void {
    const ref = `feedback:${sessionId}:${messageId}`
    const row = this.db.prepare('SELECT id FROM records WHERE source_ref = ? AND deleted_at IS NULL').get(ref) as { id?: string } | undefined
    if (row?.id) this.remove(row.id)
  }

  bindSubscription(input: { scheduleId: string, scope?: string, tags?: string[], rule?: unknown }): void {
    this.db.prepare(`INSERT INTO subscriptions(id, schedule_id, scope, tags_json, rule_json, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(schedule_id) DO UPDATE SET scope = excluded.scope, tags_json = excluded.tags_json, rule_json = excluded.rule_json`).run(
      `sub-${input.scheduleId}`, input.scheduleId, input.scope || 'global', JSON.stringify(input.tags ?? []), JSON.stringify(input.rule ?? {}), this.now(),
    )
  }

  subscriptions(): { id: string, scheduleId: string, scope: string, tags: string[], rule: unknown }[] {
    return (this.db.prepare('SELECT * FROM subscriptions ORDER BY created_at').all() as Record<string, unknown>[]).map(row => ({
      id: String(row['id']),
      scheduleId: String(row['schedule_id']),
      scope: String(row['scope']),
      tags: JSON.parse(String(row['tags_json'])) as string[],
      rule: JSON.parse(String(row['rule_json'])),
    }))
  }

  timelineConfig(): { enabled: boolean, paused: boolean, exclude: string[], retainMs: number, windowTitle: boolean } {
    const row = this.db.prepare('SELECT * FROM timeline_config WHERE id = 1').get() as Record<string, unknown>
    return {
      enabled: Number(row['enabled']) === 1,
      paused: Number(row['paused']) === 1,
      exclude: JSON.parse(String(row['exclude_json'])) as string[],
      retainMs: Number(row['retain_ms']),
      windowTitle: Number(row['window_title']) === 1,
    }
  }

  tagRules(): { id: string, enabled: boolean, position: number, sourceKind: string, matchText: string, tag: string }[] {
    return (this.db.prepare('SELECT * FROM tag_rules ORDER BY position, id').all() as Record<string, unknown>[]).map(row => ({
      id: String(row['id']),
      enabled: Number(row['enabled']) === 1,
      position: Number(row['position']),
      sourceKind: String(row['source_kind']),
      matchText: String(row['match_text']),
      tag: String(row['tag']),
    }))
  }

  saveTagRules(rules: { id?: string, enabled?: boolean, sourceKind?: string, matchText?: string, tag?: string }[]): { id: string, enabled: boolean, position: number, sourceKind: string, matchText: string, tag: string }[] {
    const cleaned = rules.map((rule, index) => ({
      id: rule.id?.trim() || `rule-${index + 1}`,
      enabled: rule.enabled !== false,
      position: index,
      sourceKind: rule.sourceKind?.trim() || '',
      matchText: rule.matchText?.trim() || '',
      tag: rule.tag?.trim() || '',
    })).filter(rule => rule.tag && rule.matchText)
    this.db.exec('DELETE FROM tag_rules')
    const insert = this.db.prepare('INSERT INTO tag_rules(id, enabled, position, source_kind, match_text, tag) VALUES (?, ?, ?, ?, ?, ?)')
    for (const rule of cleaned) insert.run(rule.id, rule.enabled ? 1 : 0, rule.position, rule.sourceKind, rule.matchText, rule.tag)
    return this.tagRules()
  }

  private applyTagRules(sourceKind: string, text: string, tags: string[]): string[] {
    const next = [...tags]
    for (const rule of this.tagRules()) {
      if (!rule.enabled) continue
      if (rule.sourceKind && rule.sourceKind !== sourceKind) continue
      if (!text.includes(rule.matchText) || next.includes(rule.tag)) continue
      next.push(rule.tag)
    }
    return next
  }

  setTimeline(patch: Partial<{ enabled: boolean, paused: boolean, exclude: string[], retainMs: number, windowTitle: boolean }>): void {
    const current = this.timelineConfig()
    const next = { ...current, ...patch }
    this.db.prepare('UPDATE timeline_config SET enabled = ?, paused = ?, exclude_json = ?, retain_ms = ?, window_title = ? WHERE id = 1').run(
      next.enabled ? 1 : 0, next.paused ? 1 : 0, JSON.stringify(next.exclude), next.retainMs, next.windowTitle ? 1 : 0,
    )
  }

  close(): void { this.db.close() }

  private row(row: Record<string, unknown>): RawRecord {
    return {
      id: String(row['id']),
      sourceKind: String(row['source_kind']) as SourceKind,
      sourceRef: String(row['source_ref']),
      occurredAt: Number(row['occurred_at']),
      ingestedAt: Number(row['ingested_at']),
      scope: String(row['scope']),
      tags: JSON.parse(String(row['tags_json'])) as string[],
      originalText: String(row['original_text']),
      media: JSON.parse(String(row['media_json'])) as RawRecord['media'],
      derivedText: String(row['derived_text']),
      derivedStatus: String(row['derived_status']) as RawRecord['derivedStatus'],
      derivedMeta: JSON.parse(String(row['derived_meta_json'])) as Record<string, unknown>,
      deletedAt: row['deleted_at'] == null ? null : Number(row['deleted_at']),
    }
  }
}
