import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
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

/** Resolve a skill file and record a content hash. Missing skills return null. */
export function resolveSkill(name: string): ResolvedSkill | null {
  for (const root of roots) {
    const path = join(root, name, 'SKILL.md')
    if (!existsSync(path)) continue
    const body = readFileSync(path)
    return { name, version: createHash('sha256').update(body).digest('hex').slice(0, 16), path }
  }
  return null
}
