/**
 * Host-owned state for the CollWe account center and the unified model
 * configuration.
 *
 * Two things live here, and they are deliberately different kinds of state:
 *
 * - Credentials are stored through the DSH credential seam, not in this file.
 *   The inference key is a *reference* (an environment-variable name) so the
 *   native text provider route resolves it per request; the account session is
 *   a *grant record* owned by this plugin.
 * - The per-category default model is plain configuration. It is stored as
 *   JSON next to the other CollWe state under DSH_HOME, never in the
 *   repository, so a restart keeps the choice and a fresh install starts
 *   empty.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { MaasModel } from './maas.ts'

/** The three model categories CollWe exposes. Each one has its own default. */
export type ModelCategory = 'text' | 'image' | 'video'

export const MODEL_CATEGORIES: ModelCategory[] = ['text', 'image', 'video']

export interface ModelRef {
  /** Provider route key, e.g. `collwe` for the MaaS-backed route. */
  provider: string
  /** Model id inside that provider, e.g. `seedream-5-0-lite`. */
  model: string
}

export type DefaultModels = Partial<Record<ModelCategory, ModelRef>>

/** The environment-variable name the native text provider route resolves. */
export const MAAS_API_KEY_REF = 'COLLWE_MAAS_API_KEY'

/** The credential record this plugin owns for the signed-in MaaS account. */
export const MAAS_ACCOUNT_KEY = 'collwe-models/maas-account'
/** The record that says which account an inference key belongs to. */
export const MAAS_KEY_OWNER_KEY = 'collwe-models/maas-key-owner'
/** The owner of a key that was bound while no account was signed in. */
export const STANDALONE_KEY_OWNER = 'standalone'

export interface MaasAccountState {
  token: string
  userId: string
  /** Absolute expiry in milliseconds since the epoch. */
  expiresAt: number
  user?: { id?: string, displayName?: string | null, nickName?: string | null, phone?: string | null }
}

function collweDir(): string {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('CollWe 模型配置需要 DSH_HOME')
  return join(home, 'collwe')
}

function defaultsPath(): string {
  return join(collweDir(), 'models.json')
}

/** The last catalog the host read, so a restart can serve the route before the network answers. */
export function catalogPath(): string {
  return join(collweDir(), 'catalog.json')
}

export function readCachedCatalog(): MaasModel[] | undefined {
  try {
    const raw = readFileSync(catalogPath(), 'utf8')
    const parsed = JSON.parse(raw) as { models?: unknown }
    if (!Array.isArray(parsed.models)) return undefined
    return parsed.models as MaasModel[]
  } catch {
    return undefined
  }
}

export function writeCachedCatalog(models: MaasModel[]): void {
  try {
    mkdirSync(collweDir(), { recursive: true })
    writeFileSync(catalogPath(), JSON.stringify({ at: Date.now(), models }, null, 2))
  } catch { /* the cache is an optimisation, not a requirement */ }
}

export function readDefaults(): DefaultModels {
  try {
    const raw = readFileSync(defaultsPath(), 'utf8')
    const parsed = JSON.parse(raw) as DefaultModels
    const clean: DefaultModels = {}
    for (const category of MODEL_CATEGORIES) {
      const ref = parsed?.[category]
      if (ref && typeof ref.provider === 'string' && typeof ref.model === 'string' && ref.provider && ref.model) {
        clean[category] = { provider: ref.provider, model: ref.model }
      }
    }
    return clean
  } catch {
    return {}
  }
}

export function writeDefaults(defaults: DefaultModels): DefaultModels {
  const path = defaultsPath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(defaults, null, 2)}\n`, { mode: 0o600 })
  return readDefaults()
}

export function setDefault(category: ModelCategory, ref: ModelRef): DefaultModels {
  const defaults = readDefaults()
  defaults[category] = { provider: ref.provider, model: ref.model }
  return writeDefaults(defaults)
}

export function clearDefault(category: ModelCategory): DefaultModels {
  const defaults = readDefaults()
  delete defaults[category]
  return writeDefaults(defaults)
}

/** Whether a stored account session is still usable. */
export function accountUsable(account: MaasAccountState | undefined, now = Date.now()): boolean {
  if (!account?.token) return false
  if (!account.expiresAt) return true
  return account.expiresAt > now
}
