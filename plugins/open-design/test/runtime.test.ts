import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isLoopbackUrl, packagedProductionReady } from '../src/runtime.ts'

test('packaged Windows runtime requires every upstream production entry', () => {
  const root = mkdtempSync(join(tmpdir(), 'open-design-runtime-'))
  try {
    assert.equal(packagedProductionReady(root), false)
    const files = [
      'apps/packaged/dist/headless.mjs',
      'apps/daemon/dist/sidecar/index.js',
      'apps/web/dist/sidecar/index.js',
      'apps/web/.next/BUILD_ID',
    ]
    for (const file of files) {
      const path = join(root, file)
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, 'built')
    }
    assert.equal(packagedProductionReady(root), true)
    rmSync(join(root, files[2]!), { force: true })
    assert.equal(packagedProductionReady(root), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaged service URLs must be HTTP loopback endpoints', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:41000'), true)
  assert.equal(isLoopbackUrl('http://localhost:41000'), true)
  assert.equal(isLoopbackUrl('http://[::1]:41000'), true)
  assert.equal(isLoopbackUrl('https://127.0.0.1:41000'), false)
  assert.equal(isLoopbackUrl('http://192.168.1.8:41000'), false)
  assert.equal(isLoopbackUrl('file:///tmp/app'), false)
})
