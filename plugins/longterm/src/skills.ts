import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface ResolvedSkill {
  readonly name: string
  readonly version: string
  readonly path: string
}

const roots = [
  join(import.meta.dirname, '../skills'),
  join(import.meta.dirname, '../../../.dsh-home/skills'),
]

export interface LoadedSkill extends ResolvedSkill {
  readonly body: string
}

/** Resolve a skill file and record a content hash. Missing skills return null. */
export function listSkills(): string[] {
  const root = roots[0]
  if (!root || !existsSync(root)) return []
  return readdirSync(root).filter(name => existsSync(join(root, name, 'SKILL.md')))
}

export function resolveSkill(name: string): ResolvedSkill | null {
  const loaded = loadSkill(name)
  if (!loaded) return null
  return { name: loaded.name, version: loaded.version, path: loaded.path }
}

/** Load the skill body. A missing file or a hash mismatch returns null. */
export function loadSkill(name: string, expectedVersion?: string): LoadedSkill | null {
  for (const root of roots) {
    const path = join(root, name, 'SKILL.md')
    if (!existsSync(path)) continue
    const body = readFileSync(path, 'utf8')
    const version = createHash('sha256').update(body).digest('hex').slice(0, 16)
    if (expectedVersion && expectedVersion !== version) return null
    return { name, version, path, body }
  }
  return null
}
