import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LongTermStore } from '../src/store.ts'

function open(): LongTermStore {
  const root = mkdtempSync(join(tmpdir(), 'lt70-budget-'))
  return new LongTermStore(join(root, 'db.sqlite'))
}

function goal(instance: LongTermStore, maxModelCalls: number): string {
  const created = instance.createGoal({
    actorId: 'human', title: '预算', goal: '验证预算分离', workspace: '/tmp',
    mandate: { scope: 'local', allowedTools: ['read'], maxModelCalls, concurrency: 1, modelRoute: 'scripted-1' },
  })
  return created.id
}

test('基础设施恢复不消耗有效工作预算', () => {
  const instance = open()
  const id = goal(instance, 2)
  instance.charge(id, 'infra')
  instance.charge(id, 'infra')
  assert.equal(instance.callsLeft(id), 2, '有效工作预算没有被基础设施恢复消耗')
  assert.equal(instance.actualCalls(id), 2, '实际调用次数照实记录')
  instance.charge(id, 'work')
  assert.equal(instance.callsLeft(id), 1)
  assert.equal(instance.actualCalls(id), 3)
  instance.close()
})

test('有效工作预算用完后不再接受新的工作调用', () => {
  const instance = open()
  const id = goal(instance, 1)
  instance.charge(id, 'work')
  assert.equal(instance.callsLeft(id), 0)
  assert.throws(() => instance.charge(id, 'work'), /预算/)
  instance.close()
})

test('实际调用达到授权上限时不再继续调用', () => {
  const instance = open()
  const id = goal(instance, 1)
  instance.charge(id, 'infra')
  instance.charge(id, 'infra')
  assert.throws(() => instance.charge(id, 'infra'), /预算/)
  instance.close()
})