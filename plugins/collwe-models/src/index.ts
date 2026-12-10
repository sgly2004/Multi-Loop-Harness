/**
 * CollWe account center and unified model configuration.
 *
 * This plugin is the single place that knows about MaaS credentials, the model
 * catalog, the per-category default model and the media protocols. The
 * desktop UI and the creative plugins both come through here, so a key is
 * stored once and a default model is decided once.
 *
 * Design rules that the code enforces:
 *
 * - The account JWT and the inference API key are different secrets. The JWT
 *   identifies the person; the key authorizes model calls. The key lives under
 *   a credential *reference* so the native text provider route can resolve it
 *   per request, and the session lives in a grant record this plugin owns.
 * - No endpoint hands a secret to the renderer. The UI reads what it needs
 *   through these routes and never sees the key itself.
 * - Signing out clears the stored session, the cached catalog and the default
 *   models that pointed at that account, so a later switch cannot use the
 *   previous account's credentials.
 */

import { defineTool } from './define-tool.ts'
import {
  MaasError,
  billingSummary,
  createApiKey,
  createRecharge,
  currentUser,
  deleteApiKey,
  imageStatus,
  listApiKeys,
  listModels,
  listProviders,
  loginWithSms,
  modelParams,
  orderStatus,
  sendSmsCode,
  smsSendStatus,
  submitImage,
  submitVideo,
  syncOrder,
  transactions,
  videoStatus,
  type MaasClient,
  type MaasModel,
} from './maas.ts'
import {
  MAAS_ACCOUNT_KEY,
  MAAS_API_KEY_REF,
  MAAS_KEY_OWNER_KEY,
  MODEL_CATEGORIES,
  STANDALONE_KEY_OWNER,
  accountUsable,
  clearDefault,
  readCachedCatalog,
  readDefaults,
  setDefault,
  writeCachedCatalog,
  writeDefaults,
  type MaasAccountState,
  type ModelCategory,
  type ModelRef,
} from './store.ts'

export const name = '@local/dsh-collwe-models'
export const inject = ['connection', 'tools', 'credentials', 'piAiProviders']

/** The provider route the native DSH text models of MaaS are served under. */
export const MAAS_PROVIDER = 'collwe'
/** The name the MaaS provider is shown under in the product. */
export const MAAS_PROVIDER_LABEL = 'CollWe'

export interface CollWeModelsConfig {
  /** MaaS deployment origin. */
  baseUrl?: string
  /** Where the MaaS API key and the account session come from. */
  dataDir?: string
}

interface CredentialSeam {
  resolve(ref: string): Promise<{ value: string, source: string } | undefined>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
  readRecord(key: string): Promise<{ kind: string, payload?: unknown } | undefined>
  modifyRecord(key: string, mutate: (current: { kind: string, payload?: unknown } | undefined) => Promise<{ kind: string, payload?: unknown } | undefined>): Promise<unknown>
  deleteRecord(key: string): Promise<void>
}

interface ToolHost {
  tools: { register: (tool: unknown) => void }
}

interface FetchRoute {
  path: string
  methods: string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response> | Response
}

/** The native DSH provider registry: the route of the MaaS text models lives here. */
interface ProviderRoute {
  (): void
  replace(profile: unknown): void
}

interface ProviderRegistry {
  register(provider: string, profile: unknown): ProviderRoute
}

interface PluginContext extends ToolHost {
  connection: { fetch: { register: (route: FetchRoute) => unknown } }
  credentials?: CredentialSeam
  config?: CollWeModelsConfig
  piAiProviders?: ProviderRegistry
}

interface HostState {
  ctx: PluginContext
  baseUrl: string
  catalog: { at: number, models: MaasModel[] } | undefined
  /** The native route the CollWe text models are served under. */
  route: ProviderRoute | undefined
  /** The model ids that route serves right now. */
  routed: string[]
}

let state: HostState | undefined

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function baseUrlOf(config: CollWeModelsConfig | undefined): string {
  return (config?.baseUrl || process.env.COLLWE_MAAS_BASE_URL || 'https://weibusui.com').trim().replace(/\/+$/, '')
}

/**
 * The host-side view of the CollWe model configuration.
 *
 * Other plugins import this instead of talking to MaaS themselves, so the
 * credential, the catalog and the default model stay in one place.
 */
export function collweModels(): { baseUrl: string, defaults: () => ReturnType<typeof readDefaults> } {
  if (!state) throw new Error('CollWe 模型配置还没有初始化')
  return { baseUrl: state.baseUrl, defaults: readDefaults }
}

/** The account an inference key belongs to. */
async function keyOwnerOf(ctx: PluginContext): Promise<string> {
  const seam = ctx.credentials
  if (!seam) return STANDALONE_KEY_OWNER
  const record = await seam.readRecord(MAAS_KEY_OWNER_KEY)
  const payload = record?.payload as { owner?: unknown } | undefined
  const owner = payload?.owner
  return typeof owner === 'string' && owner ? owner : STANDALONE_KEY_OWNER
}

async function storeKeyOwner(ctx: PluginContext, owner: string): Promise<void> {
  const seam = ctx.credentials
  if (!seam) return
  await seam.modifyRecord(MAAS_KEY_OWNER_KEY, async () => ({ kind: 'grant', payload: { owner } }))
}

/**
 * The inference key of the account that is allowed to spend it.
 *
 * A key belongs to one account. Another account must never be able to spend
 * it, so a key whose owner is not the signed-in account is not returned at
 * all: the call fails with a clear error instead of charging the wrong
 * account.
 */
async function apiKeyOf(ctx: PluginContext): Promise<string | undefined> {
  const seam = ctx.credentials
  const resolved = seam ? await seam.resolve(MAAS_API_KEY_REF) : undefined
  const key = resolved?.value ?? process.env[MAAS_API_KEY_REF]
  if (!key || !key.trim()) return undefined
  const owner = await keyOwnerOf(ctx)
  const account = await accountOf(ctx)
  const current = account && accountUsable(account) ? String(account.userId) : STANDALONE_KEY_OWNER
  if (owner !== current) return undefined
  return key.trim()
}

async function storeApiKey(ctx: PluginContext, value: string, owner: string): Promise<void> {
  const key = value.trim()
  if (!key) throw new MaasError(400, 'MaaS API Key 不能为空')
  const seam = ctx.credentials
  if (seam) {
    await seam.set(MAAS_API_KEY_REF, key)
    await storeKeyOwner(ctx, owner)
    return
  }
  process.env[MAAS_API_KEY_REF] = key
}

/** Remove the inference key and the account it belonged to. */
async function clearApiKey(ctx: PluginContext): Promise<void> {
  const seam = ctx.credentials
  if (seam) {
    await seam.unset(MAAS_API_KEY_REF)
    await seam.deleteRecord(MAAS_KEY_OWNER_KEY)
    return
  }
  delete process.env[MAAS_API_KEY_REF]
}

async function accountOf(ctx: PluginContext): Promise<MaasAccountState | undefined> {
  const seam = ctx.credentials
  if (!seam) return undefined
  const record = await seam.readRecord(MAAS_ACCOUNT_KEY)
  const payload = record?.payload as MaasAccountState | undefined
  return payload && typeof payload.token === 'string' ? payload : undefined
}

async function storeAccount(ctx: PluginContext, value: MaasAccountState | undefined): Promise<void> {
  const seam = ctx.credentials
  if (!seam) return
  if (!value) {
    await seam.deleteRecord(MAAS_ACCOUNT_KEY)
    return
  }
  await seam.modifyRecord(MAAS_ACCOUNT_KEY, async () => ({ kind: 'grant', payload: value }))
}

/** Build a client for one credential brand. */
async function client(ctx: PluginContext, auth: 'api-key' | 'user'): Promise<MaasClient> {
  const baseUrl = state?.baseUrl ?? baseUrlOf(ctx.config)
  const { createMaasClient } = await import('./maas.ts')
  if (auth === 'api-key') {
    const apiKey = await apiKeyOf(ctx)
    if (!apiKey) throw new MaasError(401, '还没有绑定 MaaS API Key')
    return createMaasClient({ baseUrl, apiKey })
  }
  const account = await accountOf(ctx)
  if (!account || !accountUsable(account)) throw new MaasError(401, 'MaaS 账号未登录或登录已过期')
  return createMaasClient({ baseUrl, token: account.token })
}

function errorResponse(error: unknown): Response {
  if (error instanceof MaasError) return json({ error: error.message, status: error.status }, error.status === 0 ? 502 : error.status)
  const message = error instanceof Error ? error.message : String(error)
  return json({ error: message }, 400)
}

/**
 * The catalog every surface reads.
 *
 * It is fetched with the inference key and cached briefly, because the model
 * list changes rarely and the settings page asks for it on every open.
 */
/** The declared parameters of a model, cached because they rarely change. */
const paramsCache = new Map<string, { at: number, params: MaasModel['params'] }>()
const PARAMS_CACHE_MS = 10 * 60_000

/**
 * Attach the parameters a model declares.
 *
 * The account catalogue names the models but does not carry the parameters
 * they accept, so those are read from the model itself. The reads are free,
 * bounded and cached, so a settings page that opens often does not ask the
 * provider again for the same catalogue.
 */
async function attachParams(apiClient: MaasClient, models: MaasModel[]): Promise<void> {
  const now = Date.now()
  const pending: MaasModel[] = []
  for (const model of models) {
    const cached = paramsCache.get(model.id)
    if (cached && now - cached.at < PARAMS_CACHE_MS) {
      model.params = cached.params
      continue
    }
    pending.push(model)
  }
  let cursor = 0
  const workers = Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (cursor < pending.length) {
      const model = pending[cursor++]
      try {
        const params = await modelParams(apiClient, model.id)
        model.params = params
        paramsCache.set(model.id, { at: Date.now(), params })
      } catch {
        // A model that does not answer keeps its catalogue entry without
        // parameters, and the page shows no parameter line for it.
      }
    }
  })
  await Promise.all(workers)
}

async function catalogOf(ctx: PluginContext, options: { capability?: string | undefined, detailed?: boolean | undefined, force?: boolean | undefined, params?: boolean | undefined } = {}): Promise<MaasModel[]> {
  const now = Date.now()
  const cache = state?.catalog
  const fresh = cache && now - cache.at < 60_000
  let models: MaasModel[]
  if (!fresh || options.force) {
    const apiClient = await client(ctx, 'api-key')
    models = await listModels(apiClient, { capability: options.capability, detailed: options.detailed })
    if (state) state.catalog = { at: now, models }
  } else {
    models = options.capability ? cache.models.filter(model => model.capability === options.capability) : cache.models
  }
  // The parameters are attached on every read, not only when the catalogue
  // is fetched: a cached catalogue entry has to show its parameters too.
  if (options.params) await attachParams(await client(ctx, 'api-key'), models)
  return models
}

/**
 * The native route profile of the CollWe provider.
 *
 * The model list is the live catalog, not a fixed list of names: a model the
 * product shows as available has to be one a call can reach.
 */
function providerProfile(baseUrl: string, models: MaasModel[]): Record<string, unknown> {
  const origin = baseUrl.replace(/\/+$/, '')
  return {
    apiKeyEnv: MAAS_API_KEY_REF,
    displayName: MAAS_PROVIDER_LABEL,
    api: 'openai-completions',
    baseURL: origin + '/v1',
    models: models.filter(model => model.capability === 'chat').map(model => ({ id: model.id, name: model.name })),
  }
}

/**
 * Publish the CollWe text models on the native provider route.
 *
 * The route carries the catalog the host read, so the native model picker and
 * the CollWe marketplace show the same models. A host without that registry
 * keeps the route it already has, and the marketplace says so.
 */
/** The native provider registry, if this host has one. */
function providerRegistryOf(ctx: PluginContext): ProviderRegistry | undefined {
  try {
    return (ctx as { piAiProviders?: ProviderRegistry }).piAiProviders
  } catch {
    // A host without the pi-ai adapter has no CollWe text route.
    return undefined
  }
}

function registerProviderRoute(ctx: PluginContext): void {
  const registry = providerRegistryOf(ctx)
  if (!registry || !state || state.route) return
  const cached = readCachedCatalog() ?? []
  try {
    state.route = registry.register(MAAS_PROVIDER, providerProfile(state.baseUrl, cached))
    state.routed = cached.filter(model => model.capability === 'chat').map(model => model.id)
  } catch (error) {
    console.error('CollWe 模型路由注册失败，原生提供方保持原样：' + (error instanceof Error ? error.message : String(error)))
  }
}

/** Bring the route up to date with the catalog the bound key may use. */
async function refreshProviderRoute(ctx: PluginContext): Promise<void> {
  // The registry may only appear after this plugin was applied.
  registerProviderRoute(ctx)
  if (!state?.route) return
  try {
    const models = await catalogOf(ctx, { force: true })
    writeCachedCatalog(models)
    state.route.replace(providerProfile(state.baseUrl, models))
    state.routed = models.filter(model => model.capability === 'chat').map(model => model.id)
  } catch (error) {
    // The route keeps the models it had. The catalog is read again later.
  }
}

/** The three categories CollWe exposes, with their available models. */
async function unifiedCatalog(ctx: PluginContext): Promise<{ categories: Record<ModelCategory, MaasModel[]>, defaults: Record<string, ModelRef | undefined>, provider: string, providerLabel: string }> {
  // The model page shows what each model declares, so the parameters are read
  // here as well and not only in the marketplace tab.
  const models = await catalogOf(ctx, { params: true })
  const categories: Record<ModelCategory, MaasModel[]> = { text: [], image: [], video: [] }
  for (const model of models) {
    if (model.capability === 'chat') categories.text.push(model)
    else if (model.capability === 'image') categories.image.push(model)
    else if (model.capability === 'video') categories.video.push(model)
  }
  const defaults = readDefaults()
  // A model is only offered as available when a call can reach it.
  const routed = new Set(state?.routed ?? [])
  for (const model of categories.text) model.routable = routed.has(model.id)
  // A default that names a model the real catalog does not serve would send
  // every call to a route that does not exist. The catalog ids are what the
  // route serves; the earlier static registration used slugs, so a slug is
  // pointed at the model the catalog really has.
  for (const category of MODEL_CATEGORIES) {
    const ref = defaults[category]
    if (!ref) continue
    const models = categories[category]
    if (models.some(model => model.id === ref.model)) continue
    const bySlug = models.find(model => model.slug === ref.model)
    if (!bySlug) continue
    defaults[category] = { provider: ref.provider, model: bySlug.id }
  }
  writeDefaults(defaults)
  return { categories, defaults: defaults as Record<string, ModelRef | undefined>, provider: MAAS_PROVIDER, providerLabel: MAAS_PROVIDER_LABEL }
}

function parseBody<T>(request: Request): Promise<T> {
  return request.json().catch(() => ({}) as T)
}

function textParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name)
  return value && value.trim() ? value.trim() : undefined
}

export function apply(ctx: PluginContext, config?: CollWeModelsConfig): void {
  state = { ctx, baseUrl: baseUrlOf(config), catalog: undefined, route: undefined, routed: [] }
  registerProviderRoute(ctx)
  void refreshProviderRoute(ctx)

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/session',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch() {
      try {
        const account = await accountOf(ctx)
        const signedIn = accountUsable(account)
        let user: { id?: string, displayName?: string | null, phone?: string | null } | null = null
        if (signedIn && account) {
          try {
            const me = await currentUser(await client(ctx, 'user'))
            user = { id: me.id, displayName: me.display_name ?? me.nick_name ?? null, phone: me.phone ?? me.contact_phone ?? null }
          } catch {
            user = account.user ?? null
          }
        }
        return json({
          baseUrl: state?.baseUrl,
          apiKeyBound: Boolean(await apiKeyOf(ctx)),
          signedIn,
          user,
          provider: MAAS_PROVIDER,
          providerLabel: MAAS_PROVIDER_LABEL,
        })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/sms/send-code',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = await parseBody<{ phone?: string }>(request)
        const phone = String(body.phone ?? '').trim()
        if (!phone) return json({ error: '请输入手机号' }, 400)
        const { createMaasClient } = await import('./maas.ts')
        await sendSmsCode(createMaasClient({ baseUrl: state?.baseUrl ?? baseUrlOf(config) }), phone)
        return json({ ok: true, phone })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/sms/send-status',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const phone = textParam(new URL(request.url), 'phone') ?? ''
        const { createMaasClient } = await import('./maas.ts')
        return json(await smsSendStatus(createMaasClient({ baseUrl: state?.baseUrl ?? baseUrlOf(config) }), phone))
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/login',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = await parseBody<{ phone?: string, code?: string }>(request)
        const phone = String(body.phone ?? '').trim()
        const code = String(body.code ?? '').trim()
        if (!phone || !code) return json({ error: '请填写手机号和验证码' }, 400)
        const { createMaasClient } = await import('./maas.ts')
        const result = await loginWithSms(createMaasClient({ baseUrl: state?.baseUrl ?? baseUrlOf(config) }), phone, code)
        const account: MaasAccountState = {
          token: result.access_token,
          userId: result.user_id,
          expiresAt: Date.now() + Math.max(0, (result.expires_in ?? 0) - 30) * 1000,
        }
        try {
          const me = await currentUser(await client(ctx, 'user'))
          account.user = { id: me.id, displayName: me.display_name ?? me.nick_name ?? null, phone: me.phone ?? me.contact_phone ?? null }
        } catch { /* the profile is read again on the next session read */ }
        await storeAccount(ctx, account)
        // The inference key belongs to one account. A key of another account is
        // dropped instead of carried into the new session; a key the user bound
        // without an account joins the account that just signed in.
        const owner = await keyOwnerOf(ctx)
        if (owner !== STANDALONE_KEY_OWNER && owner !== account.userId) await clearApiKey(ctx)
        else await storeKeyOwner(ctx, account.userId)
        if (state) state.catalog = undefined
        await refreshProviderRoute(ctx)
        return json({ signedIn: true, user: account.user ?? { id: result.user_id, displayName: null, phone } })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/logout',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch() {
      try {
        await storeAccount(ctx, undefined)
        // The inference key is the account's money. Signing out has to take it
        // away, or the next account would spend the previous one's key.
        await clearApiKey(ctx)
        if (state) state.catalog = undefined
        // The defaults of the signed-out account must not survive it: the next
        // account would otherwise inherit a route it never chose.
        for (const category of MODEL_CATEGORIES) clearDefault(category)
        await refreshProviderRoute(ctx)
        return json({ signedIn: false })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/api-key',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = await parseBody<{ key?: string }>(request)
        const account = await accountOf(ctx)
        // A key is bound to the account that is signed in. Without an account
        // it stays standalone and only serves this installation until an
        // account signs in.
        const owner = account && accountUsable(account) ? String(account.userId) : STANDALONE_KEY_OWNER
        await storeApiKey(ctx, String(body.key ?? ''), owner)
        if (state) state.catalog = undefined
        await refreshProviderRoute(ctx)
        return json({ apiKeyBound: true, owner })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/catalog',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        const capability = textParam(url, 'capability')
        const detailed = url.searchParams.get('detailed') === 'true'
        const models = await catalogOf(ctx, { capability, detailed, params: true })
        const providers = await listProviders(await client(ctx, 'api-key'))
        return json({ providers, models, provider: MAAS_PROVIDER, providerLabel: MAAS_PROVIDER_LABEL })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/billing/summary',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch() {
      try {
        return json(await billingSummary(await client(ctx, 'api-key')))
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/billing/transactions',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        return json(await transactions(await client(ctx, 'api-key'), {
          page: Number(url.searchParams.get('page') ?? '1') || 1,
          pageSize: Number(url.searchParams.get('pageSize') ?? '20') || 20,
          datePreset: textParam(url, 'datePreset'),
          apiKeyIds: textParam(url, 'apiKeyIds'),
        }))
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/keys',
    methods: ['GET', 'POST', 'DELETE'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'GET') return json(await listApiKeys(await client(ctx, 'user')))
        if (request.method === 'POST') {
          const body = await parseBody<{ name?: string, rateLimitRpm?: number, expiresAt?: string, spendLimit?: string }>(request)
          const name = String(body.name ?? '').trim()
          if (!name) return json({ error: '请填写密钥名称' }, 400)
          return json(await createApiKey(await client(ctx, 'user'), {
            name,
            rateLimitRpm: body.rateLimitRpm,
            expiresAt: body.expiresAt,
            spendLimit: body.spendLimit,
          }), 201)
        }
        const keyId = textParam(new URL(request.url), 'keyId')
        if (!keyId) return json({ error: '缺少 keyId' }, 400)
        await deleteApiKey(await client(ctx, 'user'), keyId)
        return json({ deleted: true, keyId })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/maas/recharge',
    methods: ['POST', 'GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'GET') {
          const orderId = textParam(new URL(request.url), 'orderId')
          if (!orderId) return json({ error: '缺少 orderId' }, 400)
          return json(await orderStatus(await client(ctx, 'user'), orderId))
        }
        const body = await parseBody<{ amount?: string | number, channel?: string, orderId?: string }>(request)
        if (body.orderId) return json(await syncOrder(await client(ctx, 'user'), String(body.orderId)))
        const amount = String(body.amount ?? '').trim()
        const channel = body.channel === 'alipay' ? 'alipay' : 'wechat'
        if (!amount || Number(amount) <= 0) return json({ error: '请输入充值金额' }, 400)
        return json(await createRecharge(await client(ctx, 'user'), { amount, channel }), 201)
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/models',
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch() {
      try {
        return json(await unifiedCatalog(ctx))
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/models/default',
    methods: ['POST', 'DELETE'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'DELETE') {
          const category = textParam(new URL(request.url), 'category') as ModelCategory
          if (!MODEL_CATEGORIES.includes(category)) return json({ error: '未知的模型类别' }, 400)
          return json({ defaults: clearDefault(category) })
        }
        const body = await parseBody<{ category?: string, provider?: string, model?: string }>(request)
        const category = String(body.category ?? '') as ModelCategory
        if (!MODEL_CATEGORIES.includes(category)) return json({ error: '未知的模型类别' }, 400)
        const provider = String(body.provider ?? MAAS_PROVIDER)
        const model = String(body.model ?? '').trim()
        if (!model) return json({ error: '缺少模型' }, 400)
        // The default has to name a model the account can actually use.
        const available = await catalogOf(ctx, { capability: category === 'text' ? 'chat' : category })
        const match = available.find(item => item.slug === model)
        if (!match) return json({ error: `模型 ${model} 不在当前账号的可用目录里` }, 400)
        return json({ defaults: setDefault(category, { provider, model }) })
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/media/images',
    methods: ['POST', 'GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'GET') {
          const taskId = textParam(new URL(request.url), 'taskId')
          if (!taskId) return json({ error: '缺少 taskId' }, 400)
          return json(await imageStatus(await client(ctx, 'api-key'), taskId))
        }
        const body = await parseBody<Record<string, unknown>>(request)
        const payload = mediaPayload(body, 'image')
        const result = await submitImage(await client(ctx, 'api-key'), payload)
        return json({ taskId: result.task_id, status: result.status, model: result.model, kind: 'image' }, 201)
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/collwe/media/videos',
    methods: ['POST', 'GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'GET') {
          const taskId = textParam(new URL(request.url), 'taskId')
          if (!taskId) return json({ error: '缺少 taskId' }, 400)
          return json(await videoStatus(await client(ctx, 'api-key'), taskId))
        }
        const body = await parseBody<Record<string, unknown>>(request)
        const payload = mediaPayload(body, 'video')
        const result = await submitVideo(await client(ctx, 'api-key'), payload)
        return json({ taskId: result.task_id, status: result.status, warnings: result.warnings ?? [], kind: 'video' }, 201)
      } catch (error) {
        return errorResponse(error)
      }
    },
  })

  registerTools(ctx)
}

/**
 * Build the MaaS request body from what the caller asked for.
 *
 * Only the parameters the model actually declares are sent. The defaults come
 * from the account's own default model, so a caller that names no model still
 * gets the model the user configured.
 */
function mediaPayload(body: Record<string, unknown>, kind: 'image' | 'video'): Record<string, unknown> {
  const defaults = readDefaults()
  // No silent paid default: a model that was never configured is not chosen
  // for the user. The caller has to say which model it means.
  const model = String(body.model ?? defaults[kind]?.model ?? '')
  if (!model) throw new MaasError(400, kind === 'image' ? '还没有设置默认图像模型' : '还没有设置默认视频模型')
  const payload: Record<string, unknown> = { model, prompt: String(body.prompt ?? '') }
  const ratio = body.ratio
  if (typeof ratio === 'string' && ratio) payload.ratio = ratio
  const resolution = body.resolution
  if (typeof resolution === 'string' && resolution) payload.resolution = resolution
  if (kind === 'video') {
    const duration = Number(body.duration)
    if (Number.isFinite(duration) && duration > 0) payload.duration = duration
    const generateAudio = body.generateAudio
    if (typeof generateAudio === 'boolean') payload.generate_audio = generateAudio
    const returnLastFrame = body.returnLastFrame
    if (typeof returnLastFrame === 'boolean') payload.return_last_frame = returnLastFrame
  }
  const references = Array.isArray(body.referenceImageUrls) ? body.referenceImageUrls.filter(item => typeof item === 'string' && item) : []
  if (references.length) payload.reference_image_urls = references
  return payload
}

function registerTools(ctx: ToolHost): void {
  const output = {
    schema: { type: 'object' as const, additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
  const pluginCtx = ctx as unknown as PluginContext
  ctx.tools.register(defineTool({
    name: 'collwe_list_models',
    description: '列出 CollWe 账号可用的模型。capability 取 chat、image 或 video；不填返回全部。返回真实 slug，不要自己编模型名。',
    parameters: { capability: { type: 'string' } },
    output,
    async execute(args) {
      try {
        const capability = (args as { capability?: string }).capability
        const models = await catalogOf(pluginCtx, { capability: capability || undefined })
        return { models: models.map(model => ({ id: model.id, slug: model.slug, name: model.name, capability: model.capability, vendor: model.vendor })) }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'collwe_generate_image',
    description: '用 CollWe 配置的默认图像模型提交一次图像生成，返回真实 task_id。生成是异步的，之后用 collwe_media_status 查询，不要重复提交。',
    parameters: {
      prompt: { type: 'string', required: true },
      model: { type: 'string' },
      ratio: { type: 'string' },
      resolution: { type: 'string' },
      referenceImageUrls: { type: 'array', items: { type: 'string' } },
    },
    output,
    async execute(args) {
      try {
        const body = args as Record<string, unknown>
        const result = await submitImage(await client(pluginCtx, 'api-key'), mediaPayload(body, 'image'))
        return { taskId: result.task_id, status: result.status, model: result.model }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'collwe_generate_video',
    description: '用 CollWe 配置的默认视频模型提交一次视频生成，返回真实 task_id。生成是异步的，之后用 collwe_media_status 查询，不要重复提交。',
    parameters: {
      prompt: { type: 'string', required: true },
      model: { type: 'string' },
      ratio: { type: 'string' },
      duration: { type: 'number' },
      resolution: { type: 'string' },
      referenceImageUrls: { type: 'array', items: { type: 'string' } },
    },
    output,
    async execute(args) {
      try {
        const body = args as Record<string, unknown>
        const result = await submitVideo(await client(pluginCtx, 'api-key'), mediaPayload(body, 'video'))
        return { taskId: result.task_id, status: result.status, warnings: result.warnings ?? [] }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'collwe_media_status',
    description: '查询一次图像或视频生成任务的真实状态和产物地址。kind 取 image 或 video。',
    parameters: {
      kind: { type: 'string', required: true },
      taskId: { type: 'string', required: true },
    },
    output,
    async execute(args) {
      try {
        const { kind, taskId } = args as { kind?: string, taskId?: string }
        const apiClient = await client(pluginCtx, 'api-key')
        if (kind === 'video') {
          const status = await videoStatus(apiClient, String(taskId))
          return { taskId: status.task_id, status: status.status, videoUrl: status.video_url ?? null, error: status.error ?? null }
        }
        const status = await imageStatus(apiClient, String(taskId))
        return { taskId: status.task_id, status: status.status, urls: (status.data ?? []).map(item => item.url).filter(Boolean), error: status.error ?? null }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'collwe_set_default_model',
    description: '设置某一类别的默认模型。category 取 text、image 或 video。',
    parameters: {
      category: { type: 'string', required: true },
      model: { type: 'string', required: true },
    },
    output,
    async execute(args) {
      try {
        const { category, model } = args as { category?: string, model?: string }
        const key = String(category) as ModelCategory
        if (!MODEL_CATEGORIES.includes(key)) return { error: `未知类别 ${category}` }
        const available = await catalogOf(pluginCtx, { capability: key === 'text' ? 'chat' : key })
        if (!available.some(item => item.slug === model)) return { error: `模型 ${model} 不在可用目录里` }
        return { defaults: setDefault(key, { provider: MAAS_PROVIDER, model: String(model) }) }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'collwe_model_params',
    description: '读取一个模型的真实参数规格，例如画幅比例、分辨率档位和时长范围。',
    parameters: { modelId: { type: 'string', required: true } },
    output,
    async execute(args) {
      try {
        const modelId = String((args as { modelId?: string }).modelId ?? '')
        return { params: await modelParams(await client(pluginCtx, 'api-key'), modelId) }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }))
}
