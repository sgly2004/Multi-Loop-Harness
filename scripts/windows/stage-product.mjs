import { createHash } from 'node:crypto'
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
// The installed canvas upstream needs the conditional project write and the
// instance identity. The patch is applied to the staged copy, and the result
// is checked against the digest the patch produces.
{
  const patchFile = join(repository, 'patches', 'infinite-canvas', 'infinite-canvas-1.0.0-collwe-runtime.patch')
  const staged = join(output, 'vendor', 'infinite-canvas')
  const target = join(staged, 'node_modules', '@basketikun', 'infinite-canvas', 'dist', 'index.js')
  const pristine = '4ce1d78dcb857bfedc0ed92e4d3ca924128f4ee8a6b0285c757a5626157dd123'
  const patched = '0fd2f9a17c78ebc50147d951068416b183315015fd37fa1330ed0966e3de3219'
  // The Windows patch tool rewrites the file it touches in text mode, so the
  // staged copy can differ from the verified artifact by line endings only.
  // Normalise the bytes back to LF and then compare the exact digest, so the
  // shipped runtime stays byte-identical to the artifact verified on macOS.
  const normalize = (file) => {
    const current = readFileSync(file)
    const normalized = Buffer.from(current.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
    if (!normalized.equals(current)) writeFileSync(file, normalized)
    return normalized
  }
  const digest = (file) => createHash('sha256').update(normalize(file)).digest('hex')
  const before = digest(target)
  if (before !== pristine) {
    if (before !== patched) throw new Error(`Infinite Canvas upstream drifted: ${before}`)
  } else {
    execFileSync('patch', ['-p1', '-d', staged, '--no-backup-if-mismatch', '-r', '-'], { input: readFileSync(patchFile), stdio: ['pipe', 'inherit', 'inherit'] })
  }
  const after = digest(target)
  if (after !== patched) throw new Error(`Infinite Canvas runtime patch did not apply: ${after}`)
}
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
