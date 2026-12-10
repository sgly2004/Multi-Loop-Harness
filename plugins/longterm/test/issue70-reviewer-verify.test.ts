import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LongTermStore } from '../src/store.ts'

function setup(name: string) {
  const root = mkdtempSync(join(tmpdir(), name))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  const goal = store.createGoal({
    actorId: 'human', title: '检查', goal: '核对结果', workspace: root,
    mandate: { scope: root, allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'fixture' },
  })
  const taskId = store.createTask(goal.id, store.owner(goal.id).sessionId, {
    title: '结果', kind: 'execution', objective: '算出结果', rationale: '',
  }).taskId
  const file = join(root, 'result.txt')
  writeFileSync(file, 'value=4\n')
  const claim = store.claimExecutor(goal.id, taskId)
  const submission = store.submit({ ...claim, taskId, body: { summary: '4', artifacts: { result: 'result.txt' } } })
  const review = store.beginReview(taskId, submission.submissionId)
  store.rememberChat(review.attemptId, 'verify-reviewer')
  return { root, store, goal, taskId, file, submission, review, claim }
}

test('验收者可以在产物副本上运行验证命令，产物本身不被改动', async () => {
  const { root, store, file, review } = setup('review-verify-')
  const before = readFileSync(file, 'utf8')
  const result = await store.verifyFromCaller('verify-reviewer', [
    process.execPath,
    '-e',
    'const fs=require("fs");fs.writeFileSync("touched.txt","x");process.stdout.write(fs.readFileSync("result.txt","utf8").trim())',
  ]) as { exitCode: number | null, stdout: string, observationId: string, artifact: string, kind: string }
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout.trim(), 'value=4')
  assert.equal(result.artifact, 'result')
  assert.equal(result.kind, 'command')
  assert.equal(readFileSync(file, 'utf8'), before, '被验收的产物不能被验证命令改动')
  assert.equal(existsSync(join(root, 'touched.txt')), false, '验证命令只写在副本里')
  const row = store.db.prepare('SELECT * FROM lt_reviewer_observations').get() as Record<string, unknown>
  assert.equal(row['kind'], 'command')
  assert.equal(row['artifact'], 'result')
  const detail = JSON.parse(String(row['detail_json'])) as { command: string[], exitCode: number }
  assert.equal(detail.exitCode, 0)
  assert.ok(detail.command.length >= 2)
  store.close()
})

test('失败的验证命令如实记录，不能被当成通过', async () => {
  const { store } = setup('review-verify-fail-')
  const result = await store.verifyFromCaller('verify-reviewer', [
    process.execPath,
    '-e',
    'process.stderr.write("2 tests failed");process.exit(1)',
  ]) as { exitCode: number | null, stdout: string, stderr: string, timedOut: boolean }
  assert.equal(result.exitCode, 1)
  assert.equal(result.timedOut, false)
  assert.match(result.stderr, /2 tests failed/)
  const row = store.db.prepare('SELECT * FROM lt_reviewer_observations').get() as Record<string, unknown>
  assert.equal(row['kind'], 'command')
  const detail = JSON.parse(String(row['detail_json'])) as { exitCode: number, stderr: string }
  assert.equal(detail.exitCode, 1)
  assert.match(detail.stderr, /2 tests failed/)
  store.close()
})

test('执行者会话不能运行验证命令', async () => {
  const { store, claim } = setup('review-verify-role-')
  store.rememberChat(claim.attemptId, 'executor-session')
  await assert.rejects(store.verifyFromCaller('executor-session', ['node', '-e', 'process.stdout.write("x")']), { code: 'AUTH' })
  await assert.rejects(store.verifyFromCaller('unknown-session', ['node', '-e', 'process.stdout.write("x")']), { code: 'AUTH' })
  store.close()
})
