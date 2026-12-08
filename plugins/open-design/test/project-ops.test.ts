import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { projectCommand } from '../src/project-ops.ts'

test('项目操作必须绑定明确的 projectId', () => {
  const plan = projectCommand({ operation: 'read', file: 'index.html' })
  assert.ok('error' in plan)
  assert.match(String(plan.error), /projectId/)
})

test('读取项目文件用原生 od 命令', () => {
  const plan = projectCommand({ operation: 'read', projectId: 'p1', file: 'index.html' })
  assert.ok(!('error' in plan))
  assert.deepEqual(plan.args, ['files', 'read', 'p1', 'index.html'])
})

test('创建项目带上模板和设计系统', () => {
  const plan = projectCommand({ operation: 'create', name: 'OD-A', skill: 'guizang', designSystem: 'ds1' })
  assert.ok(!('error' in plan))
  assert.deepEqual(plan.args, ['project', 'create', '--name', 'OD-A', '--skill', 'guizang', '--design-system', 'ds1', '--json'])
})

test('创建项目必须有名称', () => {
  const plan = projectCommand({ operation: 'create' })
  assert.ok('error' in plan)
})

test('开始生成需要项目对话和正文', () => {
  assert.ok('error' in projectCommand({ operation: 'run', projectId: 'p1' }))
  assert.ok('error' in projectCommand({ operation: 'run', projectId: 'p1', conversationId: 'c1' }))
  const plan = projectCommand({ operation: 'run', projectId: 'p1', conversationId: 'c1', message: '做一页封面', model: 'collwe/deepseek-v4-flash' })
  assert.ok(!('error' in plan))
  assert.deepEqual(plan.args, ['run', 'start', '--project', 'p1', '--conversation', 'c1', '--agent', 'deepseek-harness', '--model', 'collwe/deepseek-v4-flash', '--message', '做一页封面', '--json'])
})

test('查询状态和导出', () => {
  assert.deepEqual(projectCommand({ operation: 'status', projectId: 'p1', runId: 'r1' }).args, ['run', 'info', 'r1'])
  const exported = projectCommand({ operation: 'export', projectId: 'p1', file: 'index.html' })
  assert.ok(!('error' in exported))
  assert.deepEqual(exported.args, ['export', 'index.html', '--project', 'p1', '--format', 'pptx', '--deck', '--json'])
})

test('列出项目不依赖当前打开的项目', () => {
  const plan = projectCommand({ operation: 'list' })
  assert.ok(!('error' in plan))
  assert.deepEqual(plan.args, ['project', 'list', '--json'])
})