import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LongTermStore, type GoalContract, type RoleSpec } from '../src/store.ts'
import { LongTermEngine } from '../src/engine.ts'

const contract: GoalContract = { version: 1, destination: '研究并交付报告', background: '', constraints: '', deliverables: '报告', allowedConclusions: '有证据的否定结论', criteria: [{ id: 'C1', text: '报告包含观察及限制' }] }
const mandate = { scope: 'local', allowedTools: ['read'], maxModelCalls: 10, concurrency: 1, modelRoute: 'scripted-1' }
const role = (role: string): RoleSpec => ({ role, instruction: role, skills: [role === 'reviewer' ? 'independent-review' : 'investigate'], inputRefs: [], outputContract: { requiredFields: ['result'], requiredArtifacts: ['report.md'] }, modelRoute: 'scripted-1' })

test('合同门禁要求真实独立审查、最终报告和没有未完成任务，并识别后续覆盖', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: 'test', goal: contract.destination, workspace: join(root, 'ws'), mandate, contract })
  const owner = store.owner(id).sessionId
  assert.throws(() => store.finishGoal(id, owner, 'completed', ''), /最终结果为空/)
  const task = store.createTask(id, owner, { title: '报告', kind: 'execution', objective: '报告', rationale: '合同', executor: role('executor'), reviewer: role('reviewer'), metrics: ['报告包含观察及限制'], verificationPlan: '检查报告' })
  assert.throws(() => store.finishGoal(id, owner, 'completed', '结果'), /未完成工作/)
  const claimed = store.claimExecutor(id, task.taskId)
  writeFileSync(join(claimed.dir, 'report.md'), '负结果，已检查观察及限制')
  const submitted = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { fields: { result: '负结果' } } })
  const reviewer = store.beginReview(task.taskId, submitted.submissionId)
  store.review({ taskId: task.taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['report.md'], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: ['report.md'], location: '第 1 节，观察及限制' }] })
  assert.deepEqual(store.completionProblems(id, '有证据的否定结论'), [])
  writeFileSync(join(claimed.dir, 'report.md'), 'PLACEHOLDER')
  assert.throws(() => store.finishGoal(id, owner, 'completed', '报告'), /C1/)
  assert.equal(store.goal(id).status, 'active')
  writeFileSync(join(claimed.dir, 'report.md'), '负结果，已检查观察及限制')
  store.finishGoal(id, owner, 'completed', '有证据的否定结论')
  assert.equal(store.goal(id).status, 'completed')
  assert.equal(store.goalOutcome(id), 'achieved')
  store.close()
})

test('历史无合同不能通过；收束不取消未完成任务', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-legacy-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: 'legacy', goal: '旧目标', workspace: join(root, 'ws'), mandate })
  const owner = store.owner(id).sessionId
  const task = store.createTask(id, owner, { title: '工作', kind: 'execution', objective: '工作', rationale: '工作', executor: role('executor'), reviewer: role('reviewer') })
  assert.throws(() => store.finishGoal(id, owner, 'completed', 'report'), /未记录原始整体验收标准/)
  store.stop(id, 'human')
  assert.notEqual(store.provider.getTask(task.taskId).status, 'canceled')
  assert.equal(store.goal(id).status, 'cancelled')
  store.close()
})

test('Owner 用同一张地图更新认识、迷雾和选定路线，重复更新不产生修订', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-map-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: 'map', goal: contract.destination, workspace: join(root, 'ws'), mandate, contract })
  const owner = store.owner(id).sessionId
  const task = store.createTask(id, owner, { title: '证据', kind: 'execution', objective: '证据', rationale: '依据', executor: role('executor'), reviewer: role('reviewer'), metrics: ['结果'], verificationPlan: '检查' })
  const claimed = store.claimExecutor(id, task.taskId)
  writeFileSync(join(claimed.dir, 'report.md'), '观察')
  const submitted = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { fields: { result: '观察' } } })
  const reviewer = store.beginReview(task.taskId, submitted.submissionId)
  store.review({ taskId: task.taskId, submissionId: submitted.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['report.md'] })
  const next = store.createTask(id, owner, { title: '后继', kind: 'execution', objective: '后继', rationale: '待做', executor: role('executor'), reviewer: role('reviewer') })
  const patch = { known: [{ id: 'K1', title: '观察', content: '有范围的结论', sourceNodeIds: [task.taskId], evidenceRefs: [submitted.submissionId], status: 'active' as const }], fog: [{ id: 'F1', title: '未知', description: '影响目标', sourceNodeIds: [task.taskId], relatedNodeIds: [next.taskId], status: 'partial' as const, resolvedByKnownIds: ['K1'] }], selectedTaskIds: [next.taskId] }
  assert.equal(store.updateMap(id, patch, owner), true)
  const revision = store.goal(id).map_revision
  assert.equal(store.updateMap(id, patch, owner), false)
  assert.equal(store.goal(id).map_revision, revision)
  const view = store.view(id) as { map: { known: unknown[], fog: unknown[] }, inProgress: { id: string }[] }
  assert.equal(view.map.known.length, 1)
  assert.equal(view.map.fog.length, 1)
  assert.equal(view.inProgress[0].id, next.taskId)
  assert.throws(() => store.updateMap(id, { known: [{ ...patch.known[0], evidenceRefs: ['不存在'] }] }, owner), /不存在/)
  store.close()
})

test('视频技术检查的 Task PASS 不自动满足画面与音轨合同', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-video-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const videoContract = { ...contract, destination: '品牌片', criteria: [{ id: 'C1', text: '核心叙事有真实产品画面和原创动效' }, { id: 'C2', text: '音轨与画面同步并经实际检查' }] }
  const { id } = store.createGoal({ actorId: 'human', title: '片', goal: '品牌片', workspace: join(root, 'ws'), mandate, contract: videoContract })
  const owner = store.owner(id).sessionId
  const task = store.createTask(id, owner, { title: '技术检查', kind: 'execution', objective: '检查文件', rationale: '检查格式', executor: role('executor'), reviewer: role('reviewer'), metrics: ['可播放'], verificationPlan: '检查文件' })
  const claimed = store.claimExecutor(id, task.taskId)
  writeFileSync(join(claimed.dir, 'report.md'), '视频存在，时长与分辨率符合')
  const submitted = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { fields: { result: '技术参数' } } })
  const review = store.beginReview(task.taskId, submitted.submissionId)
  store.review({ taskId: task.taskId, submissionId: submitted.submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS', defects: [], evidence: ['report.md'], verification: [{ op: 'ffprobe', ok: true, detail: '可播放' }] })
  assert.throws(() => store.finishGoal(id, owner, 'completed', '完成'), /C1.*C2/)
  assert.equal(store.provider.getTask(task.taskId).status, 'done')
  store.close()
})

test('脚本引擎和原生结束入口共享同一合同门禁', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-engine-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: '门禁', goal: contract.destination, workspace: join(root, 'ws'), mandate, contract })
  const owner = store.owner(id).sessionId
  assert.throws(() => store.finishGoal(id, owner, 'completed', '自述完成'), /没有经独立验收/)
  await new LongTermEngine(store).run(id, { async complete() { return { text: JSON.stringify({ actions: [{ type: 'finish', status: 'completed', report: '自述完成' }] }), sessionId: 'owner' } } })
  assert.equal(store.goal(id).status, 'active')
  assert.ok(store.pendingEvents(id).some(event => String(event.payload_json).includes('没有经独立验收')))
  store.close()
})

test('合同变更须由创建用户授权并保留版本，旧版本验收不自动沿用', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-version-'))
  const store = new LongTermStore(join(root, 'data.sqlite'))
  const { id } = store.createGoal({ actorId: 'human', title: '版本', goal: contract.destination, workspace: join(root, 'ws'), mandate, contract })
  const owner = store.owner(id).sessionId
  const task = store.createTask(id, owner, { title: '报告', kind: 'execution', objective: '报告', rationale: '合同', executor: role('executor'), reviewer: role('reviewer'), metrics: ['报告'], verificationPlan: '检查' })
  const claimed = store.claimExecutor(id, task.taskId)
  writeFileSync(join(claimed.dir, 'report.md'), '结果')
  const submitted = store.submit({ taskId: task.taskId, attemptId: claimed.attemptId, sessionId: claimed.sessionId, body: { fields: { result: '结果' } } })
  const review = store.beginReview(task.taskId, submitted.submissionId)
  store.review({ taskId: task.taskId, submissionId: submitted.submissionId, reviewerSessionId: review.sessionId, verdict: 'PASS', defects: [], evidence: ['report.md'], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: ['report.md'], location: '报告' }] })
  assert.deepEqual(store.completionProblems(id, '结果'), [])
  const revised = { ...contract, version: 2, destination: '补充后的目标' }
  assert.throws(() => store.reviseGoalContract(id, owner, 1, revised, '用户更改目标'), /只有创建目标的用户/)
  store.reviseGoalContract(id, 'human', 1, revised, '用户更改目标')
  assert.throws(() => store.reviseGoalContract(id, 'human', 1, revised, '重复'), /版本已变化/)
  assert.match(store.completionProblems(id, '结果').join(' '), /C1/)
  const view = store.view(id) as { contractHistory: unknown[], map: { destination: string } }
  assert.equal(view.contractHistory.length, 2)
  assert.equal(view.map.destination, revised.destination)
  assert.equal(store.goal(id).goal, contract.destination)
  store.close()
})

test('完成门禁拒绝空文件、不可读或缺失的必需产物证据，但允许内联结果', () => {
  const root = mkdtempSync(join(tmpdir(), 'lt-49-evidence-'))
  const store = new LongTermStore(join(root, 'db.sqlite'))
  try {
    const { id } = store.createGoal({ actorId: 'human', title: 'evidence', goal: contract.destination, workspace: join(root, 'ws'), mandate, contract })
    const owner = store.owner(id).sessionId
    const task = store.createTask(id, owner, { title: '报告', kind: 'execution', objective: '报告', rationale: '合同', executor: role('executor'), reviewer: role('reviewer') })
    const attempt = store.claimExecutor(id, task.taskId)
    writeFileSync(join(attempt.dir, 'report.md'), '')
    const submission = store.submit({ taskId: task.taskId, attemptId: attempt.attemptId, sessionId: attempt.sessionId, body: { fields: { result: '结果' } } })
    assert.equal(submission.accepted, true) // Historical behavior: the file can be readable but empty.
    const reviewer = store.beginReview(task.taskId, submission.submissionId)
    store.review({ taskId: task.taskId, submissionId: submission.submissionId, reviewerSessionId: reviewer.sessionId, verdict: 'PASS', defects: [], evidence: ['report.md'], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: [submission.submissionId], location: '报告' }] })
    assert.equal(store.criterionEvidence(id, 'C1'), null)
    assert.throws(() => store.finishGoal(id, owner, 'completed', '报告'), /C1/)
    for (const evidence of [{ 'report.md': 'unreadable' }, {}]) {
      store.db.prepare('UPDATE lt_submissions SET evidence_json = ? WHERE id = ?').run(JSON.stringify(evidence), submission.submissionId)
      assert.equal(store.criterionEvidence(id, 'C1'), null)
    }
    writeFileSync(join(attempt.dir, 'report.md'), '真实结果')
    const stamp = `file:${createHash('sha256').update('真实结果').digest('hex')}:${Buffer.byteLength('真实结果')}`
    store.db.prepare('UPDATE lt_submissions SET evidence_json = ?, contract_ok = 0 WHERE id = ?').run(JSON.stringify({ 'report.md': stamp }), submission.submissionId)
    assert.equal(store.criterionEvidence(id, 'C1'), null)
    store.db.prepare('UPDATE lt_submissions SET contract_ok = 1 WHERE id = ?').run(submission.submissionId)
    assert.ok(store.criterionEvidence(id, 'C1'))

    const inlineContract = { ...contract, destination: '内联报告' }
    const inline = store.createGoal({ actorId: 'human', title: 'inline', goal: inlineContract.destination, workspace: join(root, 'inline'), mandate, contract: inlineContract })
    const inlineOwner = store.owner(inline.id).sessionId
    const inlineRole = { ...role('executor'), outputContract: { requiredFields: ['result'], requiredArtifacts: ['submission.json'] } }
    const inlineTask = store.createTask(inline.id, inlineOwner, { title: '报告', kind: 'decision', objective: '报告', rationale: '合同', executor: inlineRole, reviewer: { ...inlineRole, role: 'reviewer', skills: ['independent-review'] } })
    const claim = store.claimExecutor(inline.id, inlineTask.taskId)
    const saved = store.submit({ taskId: inlineTask.taskId, attemptId: claim.attemptId, sessionId: claim.sessionId, body: { fields: { result: '观察和限制' } } })
    const check = store.beginReview(inlineTask.taskId, saved.submissionId)
    store.review({ taskId: inlineTask.taskId, submissionId: saved.submissionId, reviewerSessionId: check.sessionId, verdict: 'PASS', defects: [], evidence: [saved.submissionId], verification: [{ criterionId: 'C1', contractVersion: 1, verdict: 'satisfied', evidenceRefs: [saved.submissionId], location: 'fields.result' }] })
    assert.ok(store.criterionEvidence(inline.id, 'C1'))
    store.finishGoal(inline.id, inlineOwner, 'completed', '内联报告')
  } finally { store.close() }
})
