/** Install immutable product assets beside a user's CollWe profile. */
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

const bundles = ['wayfinder', 'collwe-models', 'open-design', 'infinite-canvas']

export function installCollweRuntime(profile: string): void {
  const source = join((process as NodeJS.Process & { resourcesPath: string }).resourcesPath, 'collwe')
  if (!existsSync(source)) return // DSH's development profile has no packaged assets.
  const manifest = JSON.parse(readFileSync(join(source, 'collwe-manifest.json'), 'utf8')) as { collweCommit?: string }
  const commit = manifest.collweCommit
  if (!commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('CollWe runtime: invalid source commit')
  const home = process.env.DSH_HOME
  if (!home) throw new Error('CollWe runtime: DSH_HOME is missing')
  const runtime = join(home, 'collwe-runtime', commit)
  console.info('CollWe runtime: installing product payload', { commit, runtime })
  const ready = join(runtime, '.ready')
  if (!existsSync(ready)) {
    const temporary = `${runtime}.install-${process.pid}`
    rmSync(temporary, { recursive: true, force: true })
    mkdirSync(join(home, 'collwe-runtime'), { recursive: true })
    try {
      cpSync(source, temporary, { recursive: true, dereference: true })
      const od = join(temporary, 'vendor', 'open-design')
      const links = JSON.parse(readFileSync(join(temporary, 'open-design-links.json'), 'utf8')) as { path: string, target: string }[]
      for (const link of links) {
        const target = join(runtime, 'vendor', 'open-design', link.target)
        const destination = join(od, link.path)
        mkdirSync(join(destination, '..'), { recursive: true })
        symlinkSync(target, destination, 'junction')
      }
      // Build outputs are copied to user storage because OpenDesign patches
      // its own sources and must never write inside the installed application.
      writeFileSync(join(temporary, '.ready'), `${commit}\n`)
      if (existsSync(runtime)) rmSync(runtime, { recursive: true, force: true })
      renameSync(temporary, runtime)
    } catch (error) {
      rmSync(temporary, { recursive: true, force: true })
      const reason = error instanceof Error ? error.message : String(error)
      console.error('CollWe runtime: product payload install failed', { commit, runtime, reason })
      throw new Error(`CollWe runtime: product payload install failed (${reason})`)
    }
  }

  const pluginRoot = join(runtime, 'plugins')
  const nodeBin = join(runtime, 'node24', 'node.exe')
  const openDesign = join(runtime, 'vendor', 'open-design')
  const canvas = join(runtime, 'vendor')
  const config = (value: string): string => JSON.stringify(value)
  writeFileSync(join(pluginRoot, 'wayfinder', 'cordis.patch.yml'),
    '- insert:\n    - id: wayfinder\n      name: "@local/dsh-wayfinder"\n')
  writeFileSync(join(pluginRoot, 'open-design', 'cordis.patch.yml'),
    `- insert:\n    - id: open-design\n      name: "@local/dsh-open-design"\n      config:\n        runtimeMode: packaged\n        sourceDir: ${config(openDesign)}\n        nodeBin: ${config(nodeBin)}\n`)
  writeFileSync(join(pluginRoot, 'infinite-canvas', 'cordis.patch.yml'),
    `- insert:\n    - id: infinite-canvas\n      name: "@local/dsh-infinite-canvas"\n      config:\n        vendorDir: ${config(canvas)}\n        nodeBin: ${config(nodeBin)}\n    - id: mcp-infinite-canvas\n      name: "@deepseek-ai/dsh-mcp-manager/server"\n      config:\n        serverName: infinite_canvas\n        transport: streamable-http\n        url: http://127.0.0.1:17371/mcp\n        startupTimeoutMs: 10000\n        toolLoading: eager\n`)

  const scope = join(profile, 'node_modules', '@local')
  mkdirSync(scope, { recursive: true })
  for (const bundle of bundles) {
    const link = join(scope, `dsh-${bundle}`)
    const target = join(pluginRoot, bundle)
    if (existsSync(link)) {
      if (!lstatSync(link).isSymbolicLink()) throw new Error(`CollWe runtime: existing plugin is not a managed link: ${link}`)
      const resolved = realpathSync(link)
      if (resolved !== realpathSync(target)) {
        // Only replace links from a previous CollWe runtime version.
        const managed = realpathSync(join(home, 'collwe-runtime'))
        const existing = relative(managed, resolved)
        if (!existing || existing === '..' || existing.startsWith(`..${sep}`) || isAbsolute(existing)) {
          throw new Error(`CollWe runtime: existing plugin belongs to another installation: ${link}`)
        }
        rmSync(link)
      } else continue
    }
    symlinkSync(target, link, 'junction')
  }
  const path = join(profile, 'package.json')
  const profileManifest = JSON.parse(readFileSync(path, 'utf8')) as { dsh?: { profile?: { bundles?: string[] } } }
  const selected = profileManifest.dsh?.profile?.bundles
  if (!Array.isArray(selected)) throw new Error('CollWe runtime: desktop profile has no bundle list')
  for (const bundle of bundles) {
    const name = `@local/dsh-${bundle}`
    if (!selected.includes(name)) selected.push(name)
  }
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(profileManifest, null, 2)}\n`)
  renameSync(temporary, path)
  console.info('CollWe runtime: profile bundles updated', { commit, bundles })
}
