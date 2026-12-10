/**
 * MaaS client used by the CollWe host.
 *
 * The host owns every MaaS credential. The account JWT and the inference API
 * key are different secrets with different lifetimes: the JWT identifies the
 * person (profile, balance, transactions, key management) and the API key
 * authorizes model calls. They are therefore read from different stores and
 * travel in different headers. Nothing outside this module ever sees either
 * one, so a creative plugin cannot keep a second copy of the key.
 */

export type MaasAuth = 'api-key' | 'user' | 'none'

export interface MaasClient {
  readonly baseUrl: string
  request(path: string, options?: { method?: string, body?: unknown, auth?: MaasAuth, query?: Record<string, string | number | boolean | undefined> }): Promise<any>
}

/** A MaaS answer that is not a success. The status is kept so callers can tell a rejected request from an outage. */
export class MaasError extends Error {
  readonly status: number
  readonly detail: unknown
  constructor(status: number, message: string, detail?: unknown) {
    super(message)
    this.name = 'MaasError'
    this.status = status
    this.detail = detail
  }
}

export interface MaasClientOptions {
  baseUrl: string
  /** Inference key, sent as a bearer token on API-key routes. */
  apiKey?: string
  /** Account token, sent as a bearer token on user routes. */
  token?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 30_000

function trimBase(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function createMaasClient(options: MaasClientOptions): MaasClient {
  const baseUrl = trimBase(options.baseUrl)
  const doFetch = options.fetchImpl ?? globalThis.fetch
  if (!doFetch) throw new Error('这个宿主没有可用的 fetch，MaaS 调用需要 HTTP 客户端')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return {
    baseUrl,
    async request(path, requestOptions = {}) {
      const method = requestOptions.method ?? 'GET'
      const auth = requestOptions.auth ?? 'none'
      const url = new URL(baseUrl + path)
      for (const [key, value] of Object.entries(requestOptions.query ?? {})) {
        if (value === undefined) continue
        url.searchParams.set(key, String(value))
      }
      const headers: Record<string, string> = { accept: 'application/json' }
      let body: string | undefined
      if (requestOptions.body !== undefined) {
        headers['content-type'] = 'application/json'
        body = JSON.stringify(requestOptions.body)
      }
      if (auth === 'api-key') {
        if (!options.apiKey) throw new MaasError(401, '没有绑定 MaaS 推理 API Key')
        headers.authorization = `Bearer ${options.apiKey}`
      }
      if (auth === 'user') {
        if (!options.token) throw new MaasError(401, 'MaaS 账号未登录')
        headers.authorization = `Bearer ${options.token}`
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let response: Response
      try {
        const init: RequestInit = { method, headers, signal: controller.signal }
        if (body !== undefined) init.body = body
        response = await doFetch(url.toString(), init)
      } catch (error) {
        throw new MaasError(0, `MaaS 请求失败：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        clearTimeout(timer)
      }
      const text = await response.text()
      let parsed: unknown
      if (text) {
        try { parsed = JSON.parse(text) } catch { parsed = text }
      }
      if (!response.ok) {
        throw new MaasError(response.status, maasMessage(parsed, response.status), parsed)
      }
      return parsed
    },
  }
}

function maasMessage(detail: unknown, status: number): string {
  if (detail && typeof detail === 'object') {
    const record = detail as Record<string, unknown>
    const message = record['detail'] ?? record['error'] ?? record['message']
    if (typeof message === 'string' && message) return message
    if (Array.isArray(message) && message.length) {
      const first = message[0] as { msg?: string, message?: string }
      const text = first?.msg ?? first?.message
      if (text) return text
    }
  }
  if (typeof detail === 'string' && detail) return detail
  return `MaaS 请求失败（HTTP ${status}）`
}

// ---------- catalog ----------

export interface MaasModel {
  id: string
  name: string
  slug: string
  capability: string
  vendor?: string
  description?: string | null
  is_active?: boolean
  metadata_?: Record<string, unknown>
  params?: MaasParam[]
  pricing_preview?: unknown
  /** Whether a call can reach this model on the provider route. */
  routable?: boolean
}

export interface MaasParam {
  param_key: string
  display_name?: string
  description?: string | null
  body_path?: string
  param_type?: string
  ui_widget?: string
  validation_rules?: { options?: string[] } | null
  default_value?: unknown
  example_value?: unknown
  is_required?: boolean
  display_order?: number
}

export async function listModels(client: MaasClient, options: { capability?: string | undefined, detailed?: boolean | undefined } = {}): Promise<MaasModel[]> {
  const rows = await client.request('/v1/account/catalog/models', {
    auth: 'api-key',
    query: { capability: options.capability, detailed: options.detailed ? true : undefined },
  })
  return Array.isArray(rows) ? rows as MaasModel[] : []
}

export async function listProviders(client: MaasClient): Promise<{ key?: string, name?: string, model_count?: number }[]> {
  const rows = await client.request('/v1/account/catalog/providers', { auth: 'api-key' })
  return Array.isArray(rows) ? rows as { key?: string, name?: string, model_count?: number }[] : []
}

export async function modelParams(client: MaasClient, modelId: string): Promise<MaasParam[]> {
  const body = await client.request(`/v1/models/${encodeURIComponent(modelId)}/params`, { auth: 'api-key' })
  const params = (body as { params?: MaasParam[] } | null)?.params
  return Array.isArray(params) ? params : []
}

// ---------- account ----------

export async function sendSmsCode(client: MaasClient, phone: string): Promise<void> {
  await client.request('/api/auth/sms/send-code', { method: 'POST', body: { phone }, auth: 'none' })
}

export async function smsSendStatus(client: MaasClient, phone: string): Promise<{ status: string, reason?: string | null }> {
  const body = await client.request('/api/auth/sms/send-status', { auth: 'none', query: { phone } })
  return body as { status: string, reason?: string | null }
}

export interface MaasLogin {
  access_token: string
  token_type?: string
  user_id: string
  expires_in: number
  requires_phone_binding?: boolean
}

export async function loginWithSms(client: MaasClient, phone: string, code: string): Promise<MaasLogin> {
  const body = await client.request('/api/auth/sms/login', { method: 'POST', body: { phone, code }, auth: 'none' })
  return body as MaasLogin
}

export interface MaasUser {
  id: string
  email?: string | null
  phone?: string | null
  contact_phone?: string | null
  display_name?: string | null
  nick_name?: string | null
  wechat_nickname?: string | null
  wechat_avatar_url?: string | null
}

export async function currentUser(client: MaasClient): Promise<MaasUser> {
  return await client.request('/api/auth/me', { auth: 'user' }) as MaasUser
}

// ---------- billing ----------

export interface MaasBillingSummary {
  balance: { user_id?: string, balance: string, updated_at?: string }
  total_recharged: string
  total_consumed: string
  total_deducted?: string
  entry_count: number
}

export async function billingSummary(client: MaasClient): Promise<MaasBillingSummary> {
  return await client.request('/v1/account/billing/summary', { auth: 'api-key' }) as MaasBillingSummary
}

export interface MaasTransactions {
  entries: Record<string, unknown>[]
  total: number
  page: number
  page_size: number
  filtered_consume_summary?: { total_consumed?: string, by_capability?: Record<string, string>, consume_row_count?: number } | null
}

export async function transactions(client: MaasClient, query: { page?: number | undefined, pageSize?: number | undefined, datePreset?: string | undefined, apiKeyIds?: string | undefined } = {}): Promise<MaasTransactions> {
  return await client.request('/v1/account/billing/transactions', {
    auth: 'api-key',
    query: {
      page: query.page ?? 1,
      page_size: query.pageSize ?? 20,
      date_preset: query.datePreset,
      api_key_ids: query.apiKeyIds,
    },
  }) as MaasTransactions
}

// ---------- api keys ----------

export interface MaasApiKey {
  id: string
  name: string
  key_prefix: string
  is_active: boolean
  rate_limit_rpm?: number | null
  expires_at?: string | null
  spend_limit?: string | null
  settled_spend?: string
  last_used_at?: string | null
  created_at: string
}

export async function listApiKeys(client: MaasClient): Promise<MaasApiKey[]> {
  const rows = await client.request('/api/keys/', { auth: 'user' })
  return Array.isArray(rows) ? rows as MaasApiKey[] : []
}

/** The plaintext key is returned once, at creation, and cannot be read again. */
export interface MaasCreatedKey {
  id: string
  name: string
  key: string
  key_prefix: string
}

export async function createApiKey(client: MaasClient, body: { name: string, rateLimitRpm?: number | undefined, expiresAt?: string | undefined, spendLimit?: string | undefined }): Promise<MaasCreatedKey> {
  return await client.request('/api/keys/', {
    method: 'POST',
    auth: 'user',
    body: {
      name: body.name,
      rate_limit_rpm: body.rateLimitRpm,
      expires_at: body.expiresAt,
      spend_limit: body.spendLimit,
    },
  }) as MaasCreatedKey
}

export async function deleteApiKey(client: MaasClient, keyId: string): Promise<void> {
  await client.request(`/api/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE', auth: 'user' })
}

// ---------- media ----------

export interface MaasImageSubmit {
  task_id: string
  status: string
  model?: string
}

export interface MaasImageStatus {
  task_id: string
  status: 'queued' | 'processing' | 'done' | 'failed' | string
  data?: { url?: string }[]
  error?: string | null
}

export interface MaasVideoSubmit {
  task_id: string
  status: string
  warnings?: string[]
  upstream_task_id?: string | null
}

export interface MaasVideoStatus {
  task_id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'expired' | string
  video_url?: string | null
  error?: string | null
}

export async function submitImage(client: MaasClient, body: Record<string, unknown>): Promise<MaasImageSubmit> {
  return await client.request('/v1/images/generations', { method: 'POST', auth: 'api-key', body }) as MaasImageSubmit
}

export async function imageStatus(client: MaasClient, taskId: string): Promise<MaasImageStatus> {
  return await client.request(`/v1/images/status/${encodeURIComponent(taskId)}`, { auth: 'api-key' }) as MaasImageStatus
}

export async function submitVideo(client: MaasClient, body: Record<string, unknown>): Promise<MaasVideoSubmit> {
  return await client.request('/v1/video/submit', { method: 'POST', auth: 'api-key', body }) as MaasVideoSubmit
}

export async function videoStatus(client: MaasClient, taskId: string): Promise<MaasVideoStatus> {
  return await client.request(`/v1/video/status/${encodeURIComponent(taskId)}`, { auth: 'api-key' }) as MaasVideoStatus
}

/**
 * Upload a local file and get a URL the media endpoints accept as a reference.
 *
 * The key is passed in rather than read off the client so the upload path
 * cannot fall back to an unauthenticated request.
 */
export async function uploadAsset(client: MaasClient, apiKey: string, file: { filename: string, contentType: string, bytes: Uint8Array }): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([file.bytes as unknown as BlobPart], { type: file.contentType }), file.filename)
  const response = await fetch(client.baseUrl + '/v1/storage/upload', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
  })
  const body = await response.json().catch(() => null) as { url?: string } | null
  if (!response.ok || !body?.url) throw new MaasError(response.status, maasMessage(body, response.status), body)
  return body.url
}

// ---------- recharge ----------

export interface MaasRechargeOrder {
  order_id: string
  channel: string
  amount: string
  status: string
  expires_at?: string | null
  code_url?: string | null
  pay_url?: string | null
}

export interface MaasOrderStatus {
  order_id: string
  status: string
  amount: string
  channel: string
  created_at: string
  expires_at?: string | null
  paid_at?: string | null
  closed_at?: string | null
}

/** Create a recharge order. The order is not paid until the channel confirms it. */
export async function createRecharge(client: MaasClient, body: { amount: string, channel: 'wechat' | 'alipay' }): Promise<MaasRechargeOrder> {
  return await client.request('/api/payment/recharge', { method: 'POST', auth: 'user', body }) as MaasRechargeOrder
}

export async function orderStatus(client: MaasClient, orderId: string): Promise<MaasOrderStatus> {
  return await client.request(`/api/payment/orders/${encodeURIComponent(orderId)}`, { auth: 'user' }) as MaasOrderStatus
}

/** Ask the channel whether the order was paid. */
export async function syncOrder(client: MaasClient, orderId: string): Promise<MaasOrderStatus> {
  return await client.request(`/api/payment/orders/${encodeURIComponent(orderId)}/sync`, { method: 'POST', auth: 'user' }) as MaasOrderStatus
}
