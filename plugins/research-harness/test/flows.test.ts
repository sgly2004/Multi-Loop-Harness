import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FlowError, openHarness, type Harness } from '../src/index.ts'

const creator = 'session-creator'
const executor = 'session-executor'
const reviewer = 'session-reviewer'
const planner = 'session-planner'

function harness(): Harness {
  return openHarness(join(mkdtempSync(join(tmpdir(), 'harness-')), 'harness.sqlite'), { now: () => 1_700_000_000_000 })
}

function contract(extra: Record<string, unknown> = {}) {
  return {
    actorSessionId: creator,
    title: '复现基线',
    type: 'Task',
    objective: '在固定评测上复现分数。',
    motivation: '没有基线就不能比较新机制。',
    criteria: [
      { id: 'AC-01', text: '分数落在原报告区间', dependsOn: ['AC-03'] },
      { id: 'AC-02', text: '配置差异已写明' },
      { id: 'AC-03', text: '汇总能从逐样本日志重算' },
    ],
    ...extra,
  }
}

test('task DF-01 到 DF-07', () => {
  const app = harness()
  assert.throws(() => app.task.create({ ...contract(), objective: ' ' }), (error: FlowError) => error.code === 'E1')
  assert.throws(() => app.task.create({ ...contract(), dependencies: ['T-404'] }), (error: FlowError) => error.code === 'E2')
  const created = app.task.create({ ...contract(), idempotencyKey: 'create-1', start: true })
  assert.equal(app.task.create({ ...contract(), idempotencyKey: 'create-1', start: true }).id, created.id)
  assert.equal(created.status, 'ready')
  assert.deepEqual(app.task.skillsFor('Task'), ['task'])
  app.task.registerSkill('Research', 'literature')
  assert.ok(app.task.skillsFor('Research').includes('literature'))

  const started = app.task.start({ taskId: created.id, actorSessionId: executor })
  assert.equal(started.executorSessionId, executor)
  assert.throws(() => app.task.start({ taskId: created.id, actorSessionId: 'other' }), (error: FlowError) => error.code === 'E5')
  assert.throws(() => app.task.update({ ...contract(), taskId: created.id, actorSessionId: executor }), (error: FlowError) => error.code === 'E3')
  const pending = app.task.update({ ...contract(), taskId: created.id, actorSessionId: creator, objective: '改成新的目标，但这一轮仍用旧合同。' })
  assert.equal(pending.pending, true)
  assert.throws(() => app.task.submit({ taskId: created.id, actorSessionId: 'other', roundGeneration: started.roundGeneration, artifacts: ['evidence/log.json'], summary: '完成' }), (error: FlowError) => error.code === 'E7')
  assert.throws(() => app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: started.roundGeneration, artifacts: [' '], summary: '完成' }), (error: FlowError) => error.code === 'E8')
  const submission = app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: started.roundGeneration, artifacts: ['evidence/log.json'], evidence: ['evidence/log.json'], summary: '汇总已重算', findings: ['区间吻合'], limitations: ['只覆盖这批样本'], unresolved: [] })
  assert.throws(() => app.task.review({ taskId: created.id, actorSessionId: executor, submissionId: submission.submissionId, checks: passChecks(), verdict: 'PASS' }), (error: FlowError) => error.code === 'E11')
  assert.throws(() => app.task.review({ taskId: created.id, actorSessionId: reviewer, submissionId: submission.submissionId, checks: passChecks(), verdict: 'PASS', newCriteria: [{ id: 'AC-99', text: '额外要求' }] }), (error: FlowError) => error.code === 'E4')
  const revised = app.task.review({
    taskId: created.id, actorSessionId: reviewer, submissionId: submission.submissionId, verdict: 'REVISE',
    checks: [
      { criterionId: 'AC-01', verdict: 'PASS', evidence: 'evidence/log.json' },
      { criterionId: 'AC-02', verdict: 'PENDING', method: '对照配置' },
      { criterionId: 'AC-03', verdict: 'FAIL', evidence: 'evidence/log.json', finding: '汇总表与重算不一致' },
    ],
  })
  assert.equal(revised.status, 'executing')
  assert.equal(revised.resumedExecutorSessionId, executor)
  const view = app.task.get(created.id) as { attempt: number, feedback: string, contract: { revision: number } }
  assert.equal(view.attempt, 2)
  assert.match(view.feedback, /失去依据|不一致/)
  assert.equal(view.contract.revision, 1)

  const second = app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: started.roundGeneration, artifacts: ['evidence/log-v2.json'], evidence: ['evidence/log-v2.json'], summary: '已按原合同修复' })
  const done = app.task.review({ taskId: created.id, actorSessionId: reviewer, submissionId: second.submissionId, checks: passChecks(), verdict: 'PASS' })
  assert.notEqual(done.status, 'done')
  const afterContract = app.task.get(created.id) as { status: string, contract: { objective: string } }
  assert.equal(afterContract.status, 'ready')
  assert.match(afterContract.contract.objective, /新的目标/)

  const again = app.task.start({ taskId: created.id, actorSessionId: executor })
  const third = app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: again.roundGeneration, artifacts: ['evidence/log-v3.json'], evidence: ['evidence/log-v3.json'], summary: '新合同下的提交' })
  assert.equal(app.task.review({ taskId: created.id, actorSessionId: reviewer, submissionId: third.submissionId, checks: passChecks(), verdict: 'PASS' }).status, 'done')
  app.close()
})

test('task 预算、阻塞、取消、暂停和恢复', () => {
  const app = harness()
  const created = app.task.create({ ...contract(), attemptBudget: 1, start: true })
  app.task.start({ taskId: created.id, actorSessionId: executor })
  const submission = app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: 1, artifacts: ['a.json'], evidence: ['a.json'], summary: '失败' })
  const blocked = app.task.review({ taskId: created.id, actorSessionId: reviewer, submissionId: submission.submissionId, verdict: 'REVISE', checks: failChecks() })
  assert.equal(blocked.status, 'blocked')
  assert.equal((app.task.get(created.id) as { blockReason: string }).blockReason, 'budget')
  assert.throws(() => app.task.control({ taskId: created.id, actorSessionId: executor, action: 'reopen', reason: '再来' }), (error: FlowError) => error.code === 'E11')
  assert.equal(app.task.control({ taskId: created.id, actorSessionId: creator, action: 'reopen', reason: '追加预算后重开' }).status, 'ready')

  const other = app.task.create({ ...contract(), title: '另一个', start: true })
  app.task.start({ taskId: other.id, actorSessionId: executor })
  const submitted = app.task.submit({ taskId: other.id, actorSessionId: executor, roundGeneration: 1, artifacts: ['b.json'], evidence: ['b.json'], summary: '暂停前已提交' })
  assert.equal(app.task.control({ taskId: other.id, actorSessionId: creator, action: 'pause', reason: '验收先停一下' }).status, 'paused')
  assert.equal(app.task.control({ taskId: other.id, actorSessionId: creator, action: 'resume', reason: '继续验收' }).status, 'reviewing')
  assert.equal(app.task.review({ taskId: other.id, actorSessionId: reviewer, submissionId: submitted.submissionId, verdict: 'BLOCKED', checks: failChecks() }).status, 'blocked')
  assert.equal((app.task.get(other.id) as { blockReason: string }).blockReason, 'contract')
  const cancelled = app.task.create({ ...contract(), title: '会取消', start: true })
  app.task.start({ taskId: cancelled.id, actorSessionId: executor })
  app.task.control({ taskId: cancelled.id, actorSessionId: creator, action: 'cancel', reason: '事实已变' })
  assert.equal(app.task.control({ taskId: cancelled.id, actorSessionId: creator, action: 'cancel', reason: '再取消' }).idempotent, true)
  assert.throws(() => app.task.submit({ taskId: cancelled.id, actorSessionId: executor, roundGeneration: 1, artifacts: ['c.json'], summary: '迟到的提交' }), (error: FlowError) => error.code === 'E7')
  app.task.create({ ...contract(), title: '无法恢复', start: true })
  const lost = app.task.list({ status: 'ready' }) as { id: string }[]
  const lostId = lost[lost.length - 1].id
  app.task.start({ taskId: lostId, actorSessionId: executor })
  assert.equal(app.task.markUnrecoverable({ taskId: lostId, actorSessionId: creator }).status, 'failed')
  assert.throws(() => app.task.control({ taskId: lostId, actorSessionId: creator, action: 'reopen', reason: '' }), (error: FlowError) => error.code === 'E7')
  assert.equal(app.task.control({ taskId: lostId, actorSessionId: creator, action: 'reopen', reason: '换一个执行会话' }).status, 'ready')
  app.close()
})

test('wayfinder 与 research 的全部数据流', () => {
  const app = harness()
  assert.throws(() => app.wayfinder.create({ actorSessionId: planner, title: '空', destination: '', constraints: [], completion: [], profile: 'general' }), (error: FlowError) => error.code === 'E1')
  assert.throws(() => app.wayfinder.create({ actorSessionId: planner, title: '错', destination: '有目的', constraints: [], completion: ['完成'], profile: 'unknown' }), (error: FlowError) => error.code === 'E2')
  const project = app.wayfinder.create({ actorSessionId: planner, title: 'Computer Use', destination: '找出决策变差的机制。', consequences: '能单独验证改进或边界。', constraints: ['不训练新的大模型'], completion: ['贡献还在'], profile: 'autoresearch', budget: 10, domain: 'computer-use' })
  assert.equal(app.research.has(project.id), true)
  const ordinary = app.wayfinder.create({ actorSessionId: planner, title: '普通项目', destination: '把交付做完。', constraints: [], completion: ['交付在'], profile: 'general' })
  assert.equal(ordinary.id.length > 0, true)
  assert.equal(app.research.has(ordinary.id), false)

  const opened = app.wayfinder.context({ projectId: project.id, actorSessionId: planner })
  const problem = app.research.define({ projectId: project.id, kind: 'problem', statement: '长程操作里，决策质量为什么下降？' })
  const hypothesis = app.research.define({ projectId: project.id, kind: 'hypothesis', problemId: problem.id, statement: '一步前瞻具有足够的决策价值。' })
  const claim = app.research.define({ projectId: project.id, kind: 'claim', problemId: problem.id, statement: '轻量隐空间前瞻可以改善长程决策。', competing: ['朴素方法能得到同样效果'], subclaims: ['隐空间留得住决策要用的信息'] })
  const baseline = app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: opened.wakeId, understanding: ['评测还没有复现。'], paths: ['先复现基线，再做对照。'], fog: ['还不知道失败机制。'], note: '第一批任务',
    createTasks: [{ ...contract(), idempotencyKey: `${opened.wakeId}:baseline`, projectId: project.id, start: true }],
  })
  assert.equal(baseline.taskIds.length, 1)
  const baselineId = baseline.taskIds[0]
  assert.throws(() => app.wayfinder.update({ projectId: project.id, actorSessionId: planner, wakeId: opened.wakeId, understanding: [], paths: [], fog: [], note: '已消费' }), (error: FlowError) => error.code === 'E3')

  runToDone(app, baselineId)
  const waiting = app.wayfinder.context({ projectId: project.id, actorSessionId: planner })
  const oracle = app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: waiting.wakeId, understanding: ['基线已经复现。'], paths: ['对照可以准备，结论仍等适用性。'], fog: ['还不知道需要怎样的解决机制。'], note: '吸收基线',
    absorbTaskIds: [baselineId],
    createTasks: [{ ...contract(), title: 'Oracle 对照', idempotencyKey: `${waiting.wakeId}:oracle`, useCondition: { taskId: baselineId, relation: 'baseline_consistent' }, start: true, dependencies: [baselineId] }],
  })
  const oracleId = oracle.taskIds[0]
  runToDone(app, oracleId, { gpu: 10 })
  const applicability = (app.wayfinder.get(project.id) as { applicability: { task_id: string, state: string, absorbed: number }[], status: string }).applicability
  assert.equal(applicability.find(item => item.task_id === oracleId)?.state, 'applicable')
  assert.equal((app.wayfinder.get(project.id) as { status: string }).status, 'exhausted')
  assert.throws(() => app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: app.wayfinder.context({ projectId: project.id, actorSessionId: planner }).wakeId,
    understanding: ['预算用尽。'], paths: [], fog: [], note: '不能再派发', absorbTaskIds: [oracleId],
    createTasks: [{ ...contract(), title: '不该出现', idempotencyKey: 'nope', start: true }],
  }), (error: FlowError) => error.code === 'E5')

  const recorded = app.research.update({ projectId: project.id, ref: 'evidence/oracle.json', summary: '当前条件没有观察到一步前瞻的收益。', effect: 'weaken', directType: 'hypothesis', directId: hypothesis.id, indirectType: 'claim', indirectId: claim.id, sourceTaskId: oracleId })
  assert.equal(recorded.effective, true)
  const status = app.research.status(project.id) as { hypotheses: { id: string, status: string }[], problems: { status: string }[], claims: { status: string }[] }
  assert.equal(status.hypotheses.find(item => item.id === hypothesis.id)?.status, 'weakened')
  assert.equal(status.problems[0].status, 'open')
  assert.notEqual(status.claims[0].status, 'contradicted')
  assert.throws(() => app.research.update({ projectId: project.id, ref: ' ', summary: '空', effect: 'support', directType: 'claim', directId: claim.id }), (error: FlowError) => error.code === 'E2')

  const reading = app.research.monitor(project.id)
  assert.equal(typeof reading.stalled, 'boolean')
  app.research.diagnose({ projectId: project.id, actorSessionId: planner, stalled: true, reason: '窗口内没有新认识，资源集中在状态预测。' })
  const explored = app.research.explore({
    projectId: project.id, actorSessionId: planner,
    explorers: [
      { name: 'Explorer A', viewpoint: '失败轨迹', proposals: [{ problem: '不可逆动作是否更重要？', bottleneck: '都挤在预测上', mechanism: '先看动作不可逆', firstQuestion: '不可逆错误占多少？', verbalized: 0.11 }] },
      { name: 'Explorer C', viewpoint: '历史搁置', proposals: [{ problem: '不可逆动作是否更重要？', bottleneck: '都挤在预测上', mechanism: '先看动作不可逆', firstQuestion: '不可逆错误占多少？', verbalized: 0.11 }] },
      { name: 'Explorer B', viewpoint: '加大模型', proposals: [{ problem: '扩大参数是否有用？', bottleneck: '预测价值未知', mechanism: '先加大模型', firstQuestion: '分数变不变？', verbalized: 0.4 }] },
    ],
  })
  assert.equal(explored.proposalIds.length, 2)
  assert.throws(() => app.research.explore({ projectId: project.id, actorSessionId: planner, explorers: [] }), (error: FlowError) => error.code === 'E5')
  const tasksBefore = (app.task.list({ projectId: project.id }) as unknown[]).length
  assert.equal((app.task.list({ projectId: project.id }) as unknown[]).length, tasksBefore)

  const fresh = app.wayfinder.create({ actorSessionId: planner, title: '验收项目', destination: '做出还能独立指认的贡献。', constraints: [], completion: ['贡献还在'], profile: 'autoresearch', budget: 100 })
  const wake = app.wayfinder.context({ projectId: fresh.id, actorSessionId: planner })
  app.research.define({ projectId: fresh.id, kind: 'problem', statement: '问题还在。' })
  const submitted = app.wayfinder.submit({ projectId: fresh.id, actorSessionId: planner })
  assert.ok(submitted.acceptanceTaskId)
  runToDone(app, submitted.acceptanceTaskId!, {}, 'negated')
  assert.equal((app.wayfinder.get(fresh.id) as { status: string }).status, 'running')
  const passed = app.wayfinder.create({ actorSessionId: planner, title: '可通过', destination: '交付已齐。', constraints: [], completion: ['贡献还在'], profile: 'autoresearch' })
  const acceptance = app.wayfinder.submit({ projectId: passed.id, actorSessionId: planner }).acceptanceTaskId!
  runToDone(app, acceptance, {}, 'pass')
  assert.equal((app.wayfinder.get(passed.id) as { status: string }).status, 'accepted')

  const pendingWork = app.task.create({ ...contract(), title: '还没做', start: false })
  const mechanical = app.wayfinder.create({ actorSessionId: planner, title: '软件', destination: '交付完成。', constraints: [], completion: [pendingWork.id], profile: 'software-engineering' })
  assert.deepEqual(app.wayfinder.submit({ projectId: mechanical.id, actorSessionId: planner }).gaps, [pendingWork.id])
  const own = app.task.create({ ...contract(), projectId: mechanical.id, start: true })
  runToDone(app, own.id)
  const mechanicalProject = app.wayfinder.create({ actorSessionId: planner, title: '软件完成', destination: '交付完成。', constraints: [], completion: [own.id], profile: 'software-engineering' })
  assert.equal(app.wayfinder.submit({ projectId: mechanicalProject.id, actorSessionId: planner }).status, 'accepted')

  assert.equal(app.wayfinder.control({ projectId: fresh.id, action: 'pause', reason: '先停' }).status, 'paused')
  assert.throws(() => app.wayfinder.context({ projectId: fresh.id, actorSessionId: planner }), (error: FlowError) => error.code === 'E11')
  assert.equal(app.wayfinder.recover().replayed.length >= 0, true)
  assert.ok(wake.wakeId)
  app.close()
})

test('启动许可、事实变化和人工覆盖', () => {
  const app = harness()
  const project = app.wayfinder.create({ actorSessionId: planner, title: '路径', destination: '先确认再训练。', constraints: [], completion: ['有结论'], profile: 'general' })
  const wake = app.wayfinder.context({ projectId: project.id, actorSessionId: planner })
  const parent = app.task.create({ ...contract(), title: '前置', start: true })
  const child = app.task.create({ ...contract(), title: '训练', dependencies: [parent.id], start: false })
  assert.equal(child.status, 'backlog')
  runToDone(app, parent.id)
  assert.equal((app.task.get(child.id) as { status: string }).status, 'backlog')
  app.task.grantStart(child.id, true)
  assert.equal((app.task.get(child.id) as { status: string }).status, 'ready')
  const updated = app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: wake.wakeId, understanding: ['前置做完，但决定先不训练。'], paths: ['训练先留着。'], fog: [], note: '不自动开工',
    taskActions: [{ taskId: child.id, action: 'hold', reason: '路径还没有决定要训练。' }],
  })
  assert.equal(updated.revisionId.startsWith('M-'), true)
  assert.equal((app.task.get(child.id) as { status: string }).status, 'backlog')
  const probe = app.task.create({ ...contract(), title: '探针', projectId: project.id, start: true })
  runToDone(app, probe.id)
  const next = app.wayfinder.context({ projectId: project.id, actorSessionId: planner })
  app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: next.wakeId, understanding: ['事实被否定，训练不再需要。'], paths: ['不再训练。'], fog: [], note: '关闭',
    decisions: [{ statement: '不再训练预测器。', evidence: '前置结论不支持。', supersedes: undefined }],
    taskActions: [{ taskId: child.id, action: 'cancel', reason: '依据已被否定：预测没有收益。' }],
  })
  assert.equal((app.task.get(child.id) as { status: string }).status, 'cancelled')
  assert.throws(() => app.wayfinder.update({
    projectId: project.id, actorSessionId: planner, wakeId: 'W-missing', understanding: [], paths: [], fog: [], note: '无事实',
    taskActions: [{ taskId: child.id, action: 'cancel', reason: ' ' }],
  }), (error: FlowError) => error.code === 'E7' || error.code === 'E11')

  const override = app.task.create({ ...contract(), title: '人工覆盖', start: true })
  app.task.start({ taskId: override.id, actorSessionId: executor })
  const submission = app.task.submit({ taskId: override.id, actorSessionId: executor, roundGeneration: 1, artifacts: ['d.json'], evidence: ['d.json'], summary: '有保留' })
  assert.equal(app.task.review({ taskId: override.id, actorSessionId: reviewer, submissionId: submission.submissionId, verdict: 'PASS', overrideReason: '人确认这版可用', checks: failChecks() }).status, 'done')
  const listed = app.task.list({ status: 'done' }) as { id: string }[]
  assert.ok(listed.some(item => item.id === override.id))
  app.task.registerValidator({ name: '产物存在', type: 'Task' })
  const checked = app.task.runValidators(submission.submissionId)
  assert.equal(checked.every(item => item.ok), true)
  const recovered = app.task.recover()
  assert.ok(Array.isArray(recovered.tasks))
  app.close()
})

test('规划唤醒不被执行会话认领，错误字段会指出名字', () => {
  const app = harness()
  const project = app.wayfinder.create({ actorSessionId: planner, title: '认领', destination: '规划会话才能接手。', constraints: [], completion: ['任务完成'], profile: 'general' })
  const created = app.task.create({ ...contract(), projectId: project.id, start: true, asks: ['先读合同', '再交产物'] })
  assert.equal((app.task.get(created.id) as { asks: string }).asks, '先读合同, 再交产物')
  app.task.start({ taskId: created.id, actorSessionId: executor })
  assert.throws(() => app.wayfinder.context({ projectId: project.id, actorSessionId: executor }), (error: FlowError) => error.code === 'E3')
  const claimed = app.wayfinder.context({ projectId: project.id, actorSessionId: planner })
  assert.throws(() => app.wayfinder.context({ projectId: project.id, actorSessionId: 'session-other' }), (error: FlowError) => error.code === 'E3')
  const released = app.wayfinder.recover({ projectId: project.id, releaseClaim: true })
  assert.deepEqual(released.released, [claimed.wakeId])
  assert.equal(app.wayfinder.context({ projectId: project.id, actorSessionId: planner }).wakeId, claimed.wakeId)
  assert.throws(() => app.task.create({ ...contract(), asks: { bad: true } }), (error: FlowError) => error.code === 'E1' && error.message.includes('asks'))
  assert.throws(() => app.task.submit({ taskId: created.id, actorSessionId: executor, roundGeneration: 1, artifacts: [{ path: 'x' }] as never, summary: '完成' }), (error: FlowError) => error.code === 'E1' && error.message.includes('artifacts'))
  assert.throws(() => app.wayfinder.update({ projectId: project.id, actorSessionId: planner, wakeId: claimed.wakeId, understanding: '一段话' as never, paths: [], fog: [], note: '坏类型' }), (error: FlowError) => error.code === 'E1' && error.message.includes('understanding'))
  const map = (app.wayfinder.get(project.id) as { map: { actorSessionId: string, createdAt: number } }).map
  assert.equal(map.actorSessionId, planner)
  assert.equal(typeof map.createdAt, 'number')
  app.close()
})

function passChecks() {
  return [
    { criterionId: 'AC-01', verdict: 'PASS' as const, evidence: 'evidence/log.json' },
    { criterionId: 'AC-02', verdict: 'PASS' as const, evidence: 'evidence/log.json' },
    { criterionId: 'AC-03', verdict: 'PASS' as const, evidence: 'evidence/log.json' },
  ]
}

function failChecks() {
  return [
    { criterionId: 'AC-01', verdict: 'PENDING' as const },
    { criterionId: 'AC-02', verdict: 'PENDING' as const },
    { criterionId: 'AC-03', verdict: 'FAIL' as const, finding: '重算不一致' },
  ]
}

function runToDone(app: Harness, taskId: string, resourceUsage: Record<string, number> = {}, scientific?: 'pass' | 'insufficient' | 'negated') {
  const task = app.task.get(taskId) as { status: string }
  if (task.status === 'backlog') app.task.grantStart(taskId, true)
  const started = app.task.start({ taskId, actorSessionId: executor })
  const submission = app.task.submit({ taskId, actorSessionId: executor, roundGeneration: started.roundGeneration, artifacts: [`evidence/${taskId}.json`], evidence: [`evidence/${taskId}.json`], summary: `${taskId} 已完成`, resourceUsage })
  const criteria = ((app.task.get(taskId) as { contract: { criteria: { id: string }[] } }).contract.criteria).map(item => ({ criterionId: item.id, verdict: 'PASS' as const, evidence: `evidence/${taskId}.json` }))
  app.task.review({ taskId, actorSessionId: reviewer, submissionId: submission.submissionId, checks: criteria, verdict: 'PASS', scientificResult: scientific })
}
