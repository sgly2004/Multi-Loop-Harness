/** Project only diagnostic metadata; never persist prompts, messages, tool arguments or credentials. */
export function sessionTelemetry(events: { seq?: number, type?: string, data?: unknown }[], after: number): Record<string, unknown> {
  const records: Record<string, unknown>[] = []
  const scalar = (value: unknown): string | number | boolean | undefined =>
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined
  const pick = (source: unknown, keys: string[]): Record<string, unknown> => {
    if (!source || typeof source !== 'object') return {}
    const row = source as Record<string, unknown>
    return Object.fromEntries(keys.flatMap(key => scalar(row[key]) === undefined ? [] : [[key, scalar(row[key])]]))
  }
  const priorHeader = events.filter(event => Number(event.seq) <= after && event.type === 'request/header').at(-1)
  if (priorHeader && !events.some(event => Number(event.seq) > after && event.type === 'request/header')) {
    const prior = (priorHeader.data && typeof priorHeader.data === 'object' ? priorHeader.data : {}) as Record<string, unknown>
    const header = (prior.header && typeof prior.header === 'object' ? prior.header : {}) as Record<string, unknown>
    records.push({ seq: priorHeader.seq, type: 'request/header', inherited: true, ...pick(header.config, ['provider', 'model', 'reasoningEffort', 'maxTokens']) })
  }
  for (const event of events) {
    if (Number(event.seq) <= after || !event.type) continue
    const data = (event.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>
    let detail: Record<string, unknown> | undefined
    if (event.type === 'request/header') {
      const header = (data.header && typeof data.header === 'object' ? data.header : {}) as Record<string, unknown>
      detail = { ...pick(header.config, ['provider', 'model', 'reasoningEffort', 'maxTokens']), ...pick(data, ['reason', 'startsSeries']) }
    } else if (event.type === 'request/context' || event.type === 'model/selection') detail = pick(data, ['provider', 'model', 'reasoningEffort', 'contextWindow'])
    else if (event.type === 'assistant/message') detail = pick(data.usage, ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'])
    else if (event.type === 'assistant/chunk') {
      const chunk = data.chunk as Record<string, unknown> | undefined
      if (chunk?.type === 'finish') {
        const reason = chunk.reason as Record<string, unknown> | undefined
        detail = { ...pick(reason, ['kind']), ...pick(reason?.failure, ['code', 'status']) }
      }
    } else if (event.type === 'turn/end') {
      const reason = data.reason as Record<string, unknown> | undefined
      // The cancel cause distinguishes a host release after a commit from a user,
      // parent or disposal cancellation, so record kind plus its reason string.
      const cause = reason?.reason as Record<string, unknown> | undefined
      detail = {
        ...pick(reason, ['kind']),
        ...pick(reason?.error, ['code', 'status']),
        ...(cause ? { cause: scalar(cause['kind']), reason: scalar(cause['reason']) } : {}),
      }
    } else if (event.type === 'tool/call') detail = pick(data, ['name'])
    else if (event.type === 'tool/result') detail = { ...pick(data.error, ['code', 'name']) }
    else if (event.type === 'llm/retry') detail = { ...pick(data, ['provider', 'retry', 'delayMs']), ...pick(data.failure, ['code', 'status']) }
    else if (event.type.startsWith('compaction/')) detail = pick(data, ['shadowedTokenCount', 'provider', 'model', 'maxTokens'])
    else if (event.type.startsWith('schedule/')) detail = pick(data, ['operation'])
    if (detail) records.push({ seq: event.seq, type: event.type, ...detail })
  }
  return { events: records }
}
