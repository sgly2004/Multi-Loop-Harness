import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type FetchRoute = {
  path: string
  methods: string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response> | Response
}

type Localized = string | { en: string, [locale: string]: string }

type BundleRow = { rowId?: string, moduleName?: string, enabled?: boolean }

type BundleInfo = {
  name: string
  version?: string
  description?: string
  enabled: boolean
  installed: boolean
  removable: boolean
  official: boolean
  availability: string
  readOnlyReason?: string
  meta?: { title?: Localized, description?: Localized, icon?: string, error?: string }
  rows?: BundleRow[]
}

type SurfaceHost = {
  connection: { fetch: { register: (route: FetchRoute) => unknown } }
  pluginManager?: {
    listBundles: () => Promise<BundleInfo[]>
    setBundleEnabled: (name: string, enabled: boolean) => Promise<unknown>
  }
  deepseekAccount?: {
    getState: () => Promise<{ status: string, links?: { usageUrl?: string, topUpUrl?: string } }>
    getProfile: (client: AccountClient) => Promise<{ status: string, value?: { name?: string | null, contact?: string | null, avatarUrl?: string | null, id?: string | null } } | null>
    getBalance: (client: AccountClient) => Promise<{ status: string, value?: { currency: string, balance: string }[], bonusWallets?: { currency: string, balance: string }[] } | null>
    signOut: (client: AccountClient) => Promise<unknown>
  }
  workspaceRegistry?: {
    list: () => { id: string, title: string, path: string, createdAt: string, updatedAt: string, getSessionHeaders: () => { id: string, createdAt: number, cwd?: string, origin?: string }[] }[]
    create?: (path: string, title?: string) => Promise<{ id: string, title: string, path: string, attachSession: (sessionId: string) => Promise<void> }>
  }
  sessions?: {
    get: (id: string) => { id: string, snapshotEvents?: () => { type?: string, data?: unknown }[] } | undefined
    list?: () => { id: string, header?: { cwd?: string } }[]
  }
  sessionTitle?: { get: (session: { id: string }) => { title?: string } | undefined }
  sessionPersistence?: {
    stat: (id: string) => Promise<{ eventCount?: number, header?: { cwd?: string, createdAt?: number } } | undefined>
    open: (id: string, access: 'read') => Promise<{ read: (offset?: number, length?: number) => Promise<{ events: { type?: string, data?: unknown }[] }>, [Symbol.asyncDispose]: () => Promise<void> }>
  }
  llm?: {
    listProviders: () => { id: string, name?: string }[]
    listModels: (provider: string) => Promise<{ id: string, name: string, description?: string }[]>
  }
  agentPresets?: {
    compositionInventory: () => Promise<{ id: string, name?: string, isDefault: boolean, broken?: string, rows: unknown[] }[]>
  }
}

type AccountClient = { version: string, locale: string, timezoneOffsetSeconds: number }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function textOf(value: Localized | undefined): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  return value['zh-cn'] || value.zh || value.en || ''
}

function chooseFolder(): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.reject(new Error('当前系统还不能弹出文件夹选择框'))
  return new Promise((resolve, reject) => {
    const child = spawn('osascript', ['-e', 'POSIX path of (choose folder with prompt "选择工作区文件夹")'])
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', reject)
    child.on('close', code => {
      const errorText = Buffer.concat(err).toString()
      if (code === 0) {
        resolve(Buffer.concat(out).toString().trim().replace(/\/$/, '') || null)
        return
      }
      if (errorText.includes('-128') || /cancel/i.test(errorText)) {
        resolve(null)
        return
      }
      reject(new Error(errorText.trim() || '无法选择文件夹'))
    })
  })
}

async function adoptMatchingSessions(ctx: SurfaceHost, workspace: { path: string, attachSession: (sessionId: string) => Promise<void> }): Promise<void> {
  let sessions: { id: string, header?: { cwd?: string } }[] = []
  try {
    sessions = ctx.sessions?.list?.() ?? []
  } catch {
    return
  }
  let canonical = workspace.path
  try { canonical = realpathSync(workspace.path) } catch { /* the registry path is already canonical */ }
  for (const session of sessions) {
    const cwd = session.header?.cwd
    if (!cwd) continue
    let resolved = ''
    try { resolved = realpathSync(cwd) } catch { continue }
    if (resolved !== canonical) continue
    try { await workspace.attachSession(String(session.id)) } catch { /* already accounted, or the header cannot be attached */ }
  }
}

function accountClient(): AccountClient {
  return {
    version: '0.2.3',
    locale: 'zh-CN',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

function messageFromEvent(event: { type?: string, data?: unknown }): { role: string, text: string } | null {
  const type = String(event.type || '')
  if (!type.endsWith('/message')) return null
  const data = event.data as { message?: { role?: string, content?: unknown }, role?: string, content?: unknown } | undefined
  const message = type === 'user/message' ? data : data?.message
  if (!message) return null
  const role = String(message.role || (type.startsWith('assistant') ? 'assistant' : type.startsWith('user') ? 'user' : ''))
  const content = message.content
  let text = ''
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    text = content.map(part => {
      if (typeof part === 'string') return part
      if (!part || typeof part !== 'object') return ''
      const record = part as { text?: string, content?: string }
      return record.text || record.content || ''
    }).join('')
  }
  text = text.trim()
  if (!text) return null
  return { role: role || 'message', text: text.slice(0, 4000) }
}

function titleFromEvents(events: { type?: string, data?: unknown }[]): string {
  let title = ''
  for (const event of events) {
    if (event.type !== 'session/title') continue
    const data = event.data as { title?: string } | undefined
    if (data?.title) title = data.title
  }
  return title
}

export function registerSurface(ctx: SurfaceHost): void {
  ctx.connection.fetch.register({
    path: '/api/dsh/surface',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      const client = accountClient()
      const account = await readAccount(ctx, client)
      const plugins = await readPlugins(ctx)
      const workspaces = readWorkspaces(ctx)
      const presets = await readPresets(ctx)
      return json({ account, plugins, workspaces, presets })
    },
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/timeline',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      const plugins = await readPlugins(ctx)
      const items = Array.isArray(plugins.items) ? plugins.items as { name?: string, version?: string, enabled?: boolean }[] : []
      const timeline = items.find(item => String(item.name).includes('timeline'))
      return json({
        packageVersion: '0.2.3-alpha.3',
        installedName: timeline?.name ?? null,
        installedVersion: timeline?.version ?? null,
        enabled: Boolean(timeline?.enabled),
        guidanceScope: 'nearest-installation',
        limitation: '固定版本的 Timeline 若从根插件启用，规划提示会进入该作用域下没有更近安装的 Agent，包括 Long Term Owner。它的暂停和继续只是给 Agent 的检查点请求，不是 Harness 停止。本接口不启用插件。Context 的本机时间线不是这个插件。',
      })
    },
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/models',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => json({ providers: await readModels(ctx) }),
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/plugins',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async request => {
      if (request.method === 'GET') return json(await readPlugins(ctx))
      if (!ctx.pluginManager) return json({ error: '宿主没有插件管理' }, 503)
      const body = await request.json() as { name?: string, enabled?: boolean }
      const name = String(body.name || '')
      if (!name || typeof body.enabled !== 'boolean') return json({ error: '需要 name 和 enabled' }, 400)
      try {
        const result = await ctx.pluginManager.setBundleEnabled(name, body.enabled)
        return json({ name, enabled: body.enabled, result })
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/account/sign-out',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      if (!ctx.deepseekAccount) return json({ error: '宿主没有账号服务' }, 503)
      try {
        await ctx.deepseekAccount.signOut(accountClient())
        return json({ ok: true })
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/reveal',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = await request.json() as { path?: string }
      const target = String(body.path || '')
      if (!target || !existsSync(target) || !statSync(target).isDirectory()) return json({ error: '文件夹不存在' }, 400)
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      const child = spawn(command, [target], { stdio: 'ignore', detached: true })
      child.unref()
      return json({ ok: true, path: target })
    },
  })

  ctx.connection.fetch.register({
    path: '/api/dsh/workspaces',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      if (!ctx.workspaceRegistry?.create) return json({ error: '宿主没有工作区' }, 503)
      const body = await request.json() as { path?: string, pick?: boolean }
      let target = String(body.path || '')
      if (body.pick) {
        try {
          const picked = await chooseFolder()
          if (!picked) return json({ cancelled: true })
          target = picked
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 400)
        }
      }
      if (!target) return json({ error: '需要文件夹路径' }, 400)
      try {
        const workspace = await ctx.workspaceRegistry.create(target)
        await adoptMatchingSessions(ctx, workspace)
        return json({ id: String(workspace.id), title: workspace.title, path: workspace.path })
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  })

  const clientDir = join(dirname(fileURLToPath(import.meta.url)), '../../../presentation/dist-client')
  for (const file of ['mount.js', 'presentation.css']) {
    ctx.connection.fetch.register({
      path: `/api/mlh/${file}`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: () => {
        try {
          const body = readFileSync(join(clientDir, file))
          const type = file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
          return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-store' } })
        } catch (error) {
          return new Response(error instanceof Error ? error.message : String(error), { status: 404 })
        }
      },
    })
  }

  ctx.connection.fetch.register({
    path: '/api/dsh/session',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async request => {
      const id = new URL(request.url).searchParams.get('id') || ''
      if (!id) return json({ error: '缺少 id' }, 400)
      return json(await readSession(ctx, id))
    },
  })
}

async function readAccount(ctx: SurfaceHost, client: AccountClient) {
  if (!ctx.deepseekAccount) return { error: '宿主没有账号服务' }
  try {
    const state = await ctx.deepseekAccount.getState()
    const profile = state.status === 'credential-stored' ? await ctx.deepseekAccount.getProfile(client) : null
    const balance = state.status === 'credential-stored' ? await ctx.deepseekAccount.getBalance(client) : null
    return {
      status: state.status,
      links: state.links ?? null,
      profile: profile?.status === 'ready' ? profile.value ?? null : null,
      profileStatus: profile?.status ?? null,
      balance: balance?.status === 'ready' ? balance.value ?? [] : [],
      bonusWallets: balance?.status === 'ready' ? balance.bonusWallets ?? [] : [],
      balanceStatus: balance?.status ?? null,
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

async function readPlugins(ctx: SurfaceHost) {
  if (!ctx.pluginManager) return { error: '宿主没有插件管理', items: [] as unknown[] }
  try {
    const bundles = await ctx.pluginManager.listBundles()
    const items = bundles
      .filter(bundle => bundle.installed || bundle.enabled || bundle.availability !== 'missing')
      .map(bundle => ({
        name: bundle.name,
        title: textOf(bundle.meta?.title) || bundle.name,
        description: textOf(bundle.meta?.description) || bundle.description || '',
        version: bundle.version || '',
        enabled: bundle.enabled,
        installed: bundle.installed,
        removable: bundle.removable,
        official: bundle.official,
        availability: bundle.availability,
        readOnlyReason: bundle.readOnlyReason || '',
        icon: bundle.meta?.icon || '',
        error: bundle.meta?.error || '',
        rows: (bundle.rows || []).map(row => ({
          id: row.rowId || row.moduleName || '',
          moduleName: row.moduleName || '',
          enabled: Boolean(row.enabled),
        })),
      }))
    return { items }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), items: [] }
  }
}

function readWorkspaces(ctx: SurfaceHost) {
  if (!ctx.workspaceRegistry) return { error: '宿主没有工作区', items: [] as unknown[] }
  try {
    const items = ctx.workspaceRegistry.list().map(workspace => ({
      id: String(workspace.id),
      title: workspace.title,
      path: workspace.path,
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
      sessions: workspace.getSessionHeaders().map(header => {
        const live = ctx.sessions?.get(String(header.id))
        const liveTitle = live && ctx.sessionTitle ? ctx.sessionTitle.get(live)?.title : ''
        return {
          id: String(header.id),
          title: liveTitle || '',
          createdAt: header.createdAt,
          cwd: header.cwd || workspace.path,
          origin: header.origin || '',
        }
      }),
    }))
    return { items }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), items: [] }
  }
}

async function readPresets(ctx: SurfaceHost) {
  if (!ctx.agentPresets) return { error: '宿主没有 Agent 预设', items: [] as unknown[] }
  try {
    const presets = await ctx.agentPresets.compositionInventory()
    return {
      items: presets.map(preset => ({
        id: preset.id,
        name: preset.name || preset.id,
        isDefault: preset.isDefault,
        broken: preset.broken || '',
        rows: preset.rows.length,
      })),
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), items: [] }
  }
}

async function readModels(ctx: SurfaceHost) {
  if (!ctx.llm) return [{ id: '', name: '', error: '宿主没有模型服务', models: [] }]
  const providers = ctx.llm.listProviders()
  const listed = []
  for (const provider of providers) {
    try {
      const models = await ctx.llm.listModels(provider.id)
      listed.push({
        id: provider.id,
        name: provider.name || provider.id,
        models: models.map(model => ({ id: model.id, name: model.name, description: model.description || '' })),
      })
    } catch (error) {
      listed.push({
        id: provider.id,
        name: provider.name || provider.id,
        error: error instanceof Error ? error.message : String(error),
        models: [],
      })
    }
  }
  return listed
}

async function readSession(ctx: SurfaceHost, id: string) {
  const live = ctx.sessions?.get(id)
  const liveTitle = live && ctx.sessionTitle ? ctx.sessionTitle.get(live)?.title || '' : ''
  if (!ctx.sessionPersistence) {
    const events = live?.snapshotEvents?.() ?? []
    return { id, title: liveTitle || titleFromEvents(events), messages: events.map(messageFromEvent).filter(Boolean) }
  }
  try {
    const stat = await ctx.sessionPersistence.stat(id)
    const count = stat?.eventCount ?? 0
    const handle = await ctx.sessionPersistence.open(id, 'read')
    try {
      const offset = count > 80 ? count - 80 : 0
      const slice = await handle.read(offset, 80)
      const messages = slice.events.map(messageFromEvent).filter((item): item is { role: string, text: string } => Boolean(item))
      return {
        id,
        title: liveTitle || titleFromEvents(slice.events),
        cwd: stat?.header?.cwd || '',
        createdAt: stat?.header?.createdAt || 0,
        messages,
      }
    } finally {
      await handle[Symbol.asyncDispose]()
    }
  } catch (error) {
    return { id, title: liveTitle, messages: [], error: error instanceof Error ? error.message : String(error) }
  }
}
