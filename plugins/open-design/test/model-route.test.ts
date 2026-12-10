import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { defaultTextRoute } from '../src/index.ts'

function withHome<T>(home: string | undefined, run: () => T): T {
  const previous = process.env.DSH_HOME
  if (home === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = home
  try {
    return run()
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

test('没有配置文本模型时不返回硬编码路由', () => {
  const home = mkdtempSync(join(tmpdir(), 'collwe-open-design-route-'))
  withHome(home, () => {
    assert.equal(defaultTextRoute(), null)
  })
  withHome(undefined, () => {
    assert.equal(defaultTextRoute(), null)
  })
})

test('宿主配置的文本模型就是设计代理使用的路由', () => {
  const home = mkdtempSync(join(tmpdir(), 'collwe-open-design-route-'))
  mkdirSync(join(home, 'collwe'), { recursive: true })
  writeFileSync(join(home, 'collwe', 'models.json'), JSON.stringify({ text: { provider: 'collwe', model: 'seed-text' } }))
  withHome(home, () => {
    assert.equal(defaultTextRoute(), 'collwe/seed-text')
  })
})
