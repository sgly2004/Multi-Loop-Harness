import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2])
const required = [
  'presentation/dist-client/mount.js',
  'presentation/dist-client/presentation.css',
  'plugins/wayfinder/src/index.ts',
  'plugins/collwe-models/src/index.ts',
  'plugins/open-design/src/index.ts',
  'plugins/infinite-canvas/src/index.ts',
  'vendor/open-design/apps/daemon/bin/od.mjs',
  'vendor/open-design/apps/packaged/dist/headless.mjs',
  'vendor/open-design/apps/daemon/dist/sidecar/index.js',
  'vendor/open-design/apps/web/dist/sidecar/index.js',
  'vendor/open-design/apps/web/.next/BUILD_ID',
  'vendor/open-design/tools/dev/dist/index.mjs',
  'vendor/infinite-canvas/node_modules/@basketikun/infinite-canvas/dist/index.js',
  'node24/node.exe',
  'collwe-manifest.json',
  'open-design-links.json',
]
const missing = required.filter(path => !existsSync(join(root, path)))
if (missing.length) throw new Error(`CollWe runtime payload is incomplete: ${missing.join(', ')}`)
const manifest = JSON.parse(readFileSync(join(root, 'collwe-manifest.json'), 'utf8'))
if (!/^[a-f0-9]{40}$/.test(manifest.collweCommit)
  || manifest.dshCommit !== '841f76d3c51966375ebed9b25512ebce4ac02079'
  || manifest.openDesignCommit !== '2fadcd53cdd628e4e5f771f31a7298c15a288658'
  || manifest.openDesignRuntime !== 'packaged-headless'
  || manifest.infiniteCanvasVersion !== '1.0.0') throw new Error('CollWe runtime manifest is invalid')
console.log('CollWe product payload present')
