import type { SecretaryStore, Binding } from './store.ts'

export interface SchedulePort {
  create(input: { title: string, prompt: string, at: string, sessionId: string }): Promise<{ id: string }>
  remove(id: string): Promise<void>
}

export interface MessagePort {
  send(input: { sessionId: string, text: string }): Promise<{ ref: string }>
}

/** 把一句持续性要求落成意图。具体工作对象由后续 bind 记录，不在这里创建任务。 */
export function specify(store: SecretaryStore, input: { utterance: string, objective: string, constraints?: string[], reporting?: string, sourceRef: string, operationKey: string }) {
  if (!store.config().enabled) throw new Error('秘书已停用')
  return store.putIntent(input)
}

export async function bindSchedule(store: SecretaryStore, schedules: SchedulePort, input: { intentId: string, sessionId: string, at: string, title: string }): Promise<{ id: string, created: boolean }> {
  const intent = store.intent(input.intentId)
  const existing = intent.bindings.find(item => item.kind === 'schedule')
  if (existing) return { id: existing.ref, created: false }
  const created = await schedules.create({
    title: input.title,
    at: input.at,
    sessionId: input.sessionId,
    prompt: `秘书意图 ${intent.id}。先读取意图和已有绑定，再把新信息写入 context。不要另建调度器。原话：${intent.utterance}`,
  })
  store.bind(intent.id, { kind: 'schedule', ref: created.id })
  return { id: created.id, created: true }
}

export async function convey(store: SecretaryStore, messages: MessagePort, input: { intentId: string, ownerSessionId: string, text: string, needsAuthorization: boolean }): Promise<{ ref: string }> {
  if (input.needsAuthorization) throw new Error('扩大授权必须由用户确认，秘书不能转达成已授权')
  const sent = await messages.send({ sessionId: input.ownerSessionId, text: input.text })
  store.bind(input.intentId, { kind: 'session', ref: input.ownerSessionId })
  return sent
}

export function absorb(store: SecretaryStore, event: { eventId: string, sourceKind: string, sourceRef: string, occurredAt: number, summary: string, authorization: boolean }) {
  if (!store.config().enabled) return { skipped: true as const }
  if (event.sourceKind === 'brief') return { skipped: true as const }
  return store.ingest(event)
}

export function digest(store: SecretaryStore, now: number): { notify: string[], digest: string[], held: string[] } {
  const notify: string[] = []
  const digestIds: string[] = []
  const held: string[] = []
  for (const item of store.inbox('pending')) {
    if (item.authorization) { held.push(item.eventId); continue }
    const important = /失败|阻塞|里程碑|预算|权限/.test(item.summary)
    if (important) notify.push(item.eventId)
    else if (now - item.occurredAt >= 0) digestIds.push(item.eventId)
  }
  return { notify, digest: digestIds, held }
}

export async function disable(store: SecretaryStore, schedules: SchedulePort): Promise<string[]> {
  const removed: string[] = []
  for (const intent of store.intents()) {
    for (const binding of intent.bindings) {
      if (binding.kind !== 'schedule') continue
      await schedules.remove(binding.ref)
      removed.push(binding.ref)
    }
  }
  store.setConfig({ enabled: false })
  return removed
}

export function bindingKinds(bindings: Binding[]): string[] {
  return bindings.map(item => item.kind)
}
