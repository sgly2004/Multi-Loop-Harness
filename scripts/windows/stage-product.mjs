import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

const repository = resolve(import.meta.dirname, '../..')
const output = resolve(process.argv[2] ?? join(repository, '.packaging/windows/product'))
const openDesign = resolve(process.argv[3] ?? join(repository, 'reference/open-design'))
const canvas = resolve(process.argv[4] ?? join(repository, '.packaging/windows/canvas'))
const node = resolve(process.argv[5] ?? process.execPath)
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim()
const odCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: openDesign, encoding: 'utf8' }).trim()
if (odCommit !== '2fadcd53cdd628e4e5f771f31a7298c15a288658') throw new Error('OpenDesign commit mismatch')
const productionRuntimeFiles = [
  'apps/packaged/dist/headless.mjs',
  'apps/daemon/dist/sidecar/index.js',
  'apps/web/dist/sidecar/index.js',
  'apps/web/.next/BUILD_ID',
]
const missingProductionRuntimeFiles = productionRuntimeFiles.filter(path => !existsSync(join(openDesign, path)))
if (missingProductionRuntimeFiles.length) {
  throw new Error(`OpenDesign production runtime has not been built: ${missingProductionRuntimeFiles.join(', ')}. Build packaged headless, daemon sidecar, web sidecar, and Next server output before staging.`)
}
if (!existsSync(join(openDesign, 'node_modules')) || !existsSync(join(canvas, 'node_modules', '@basketikun', 'infinite-canvas', 'dist', 'index.js'))) {
  throw new Error('Creative dependencies have not been installed')
}
for (const file of ['mount.js', 'presentation.css']) {
  if (!existsSync(join(repository, 'presentation', 'dist-client', file))) throw new Error(`Missing frontend asset: ${file}`)
}
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
const plugins = ['wayfinder', 'longterm', 'context', 'memory', 'super-agent', 'taskboard', 'toolkit', 'collwe-models', 'open-design', 'infinite-canvas']
for (const name of plugins) {
  const src = join(repository, 'plugins', name)
  cpSync(src, join(output, 'plugins', name), {
    recursive: true,
    filter: path => !/[/\\](?:test|tests|node_modules|\.git)(?:[/\\]|$)/.test(path),
  })
}
writeFileSync(join(output, 'plugins', 'wayfinder', 'cordis.patch.yml'),
  '- insert:\n    - id: wayfinder\n      name: "@local/dsh-wayfinder"\n')
cpSync(join(repository, 'presentation', 'dist-client'), join(output, 'presentation', 'dist-client'), { recursive: true })
// npm workspace links are recorded, not dereferenced into repeated dependency
// trees. Junctions are reconstructed against the user's installed copy.
const links = []
function copyOpenDesign(path, destination) {
  const relativePath = relative(openDesign, path).replaceAll('\\', '/')
  if (relativePath === 'apps/web/.next/cache' || relativePath.startsWith('apps/web/.next/cache/')) return
  const info = lstatSync(path)
  if (info.isSymbolicLink()) {
    const target = realpathSync(path)
    const rel = relative(openDesign, target)
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`OpenDesign link escapes checkout: ${path}`)
    if (statSync(target).isDirectory()) {
      links.push({ path: relative(openDesign, path), target: rel })
    } else {
      cpSync(target, destination)
    }
    return
  }
  if (!info.isDirectory()) {
    cpSync(path, destination)
    return
  }
  mkdirSync(destination, { recursive: true })
  for (const name of readdirSync(path)) {
    if (name === '.git') continue
    copyOpenDesign(join(path, name), join(destination, name))
  }
}
copyOpenDesign(openDesign, join(output, 'vendor', 'open-design'))
writeFileSync(join(output, 'open-design-links.json'), JSON.stringify(links))
cpSync(canvas, join(output, 'vendor', 'infinite-canvas'), { recursive: true, dereference: true })
mkdirSync(join(output, 'node24'), { recursive: true })
cpSync(node, join(output, 'node24', 'node.exe'))
const canvasVersion = JSON.parse(readFileSync(join(canvas, 'node_modules', '@basketikun', 'infinite-canvas', 'package.json'), 'utf8')).version
if (canvasVersion !== '1.0.0') throw new Error('Infinite Canvas version mismatch')
writeFileSync(join(output, 'collwe-manifest.json'), JSON.stringify({
  collweCommit: commit,
  dshCommit: '841f76d3c51966375ebed9b25512ebce4ac02079',
  sharedCommit: '920709366690ea7a075abafade517e1e604ecb05',
  openDesignCommit: odCommit,
  openDesignRuntime: 'packaged-headless',
  infiniteCanvasVersion: canvasVersion,
}, null, 2) + '\n')
