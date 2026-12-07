import assert from 'node:assert/strict'
import test from 'node:test'
import { assertArgs } from '../src/cli.ts'
import { studioPath, UPSTREAM_COMMIT, UPSTREAM_REF } from '../src/runtime.ts'

test('只放行官方设计工作流命令', () => {
  assert.doesNotThrow(() => assertArgs(['project', 'list', '--json']))
  assert.doesNotThrow(() => assertArgs(['skills', 'show', 'guizang-ppt']))
  assert.doesNotThrow(() => assertArgs(['daemon', 'status', '--json']))
  assert.doesNotThrow(() => assertArgs(['run', 'start', '--project', 'p1', '--conversation', 'c1', '--json']))
  assert.doesNotThrow(() => assertArgs(['conversation', 'list', 'p1']))
  assert.throws(() => assertArgs(['daemon', 'stop']))
  assert.throws(() => assertArgs(['run', 'redesign']))
  assert.throws(() => assertArgs(['project', 'delete', 'p1']))
  assert.throws(() => assertArgs(['mcp', 'install', 'cursor']))
})

test('设计页入口使用面板 id，不暴露数据目录', () => {
  assert.equal(studioPath('proj-1'), '/panels/open-design?project=proj-1')
  assert.equal(UPSTREAM_REF, 'open-design-v0.27.3')
  assert.equal(UPSTREAM_COMMIT, '2fadcd53cdd628e4e5f771f31a7298c15a288658')
})
