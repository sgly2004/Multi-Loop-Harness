import type { Db } from './db.ts'
import { json, nextId, parse, txn } from './db.ts'
import { fail } from './errors.ts'
import type { TerminalResult } from './task.ts'

export interface ApplicabilitySource {
  applicabilityOf(taskId: string): string
}

export interface ProposalDraft {
  problem: string
  bottleneck: string
  mechanism: string
  firstQuestion: string
  verbalized: number
}

const ACCEPTANCE = [
  ['value', '问题真实且有价值'],
  ['gap', '已有工作足以说明差距'],
  ['naive', '朴素方法被分析或验证过'],
  ['finding', '存在可独立表述的新发现或新机制'],
  ['isolation', '该贡献没有被已有方法或简单替代解释消掉'],
  ['evidence', '核心主张有可复核证据'],
  ['consistency', '结论与推导或实验一致'],
  ['limits', '范围、限制和成本已经写明'],
] as const

export class ResearchService {
  private readonly db: Db
  private readonly applicability: ApplicabilitySource
  private readonly now: () => number
  private readonly windowSize: number
  private readonly concentration: number

  constructor(db: Db, applicability: ApplicabilitySource, now: () => number, windowSize = 6, concentration = 0.8) {
    this.db = db
    this.applicability = applicability
    this.now = now
    this.windowSize = windowSize
    this.concentration = concentration
  }

  init(projectId: string, domain: string | undefined): void {
    if (this.has(projectId)) return
    this.db.prepare(`INSERT INTO research_states(project_id, domain, stall_state, cooldown, created_at) VALUES (?, ?, 'observing', 0, ?)`).run(projectId, domain ?? null, this.now())
  }

  has(projectId: string): boolean {
    return Boolean(this.db.prepare('SELECT project_id FROM research_states WHERE project_id = ?').get(projectId))
  }

  define(input: { projectId: string, kind: 'problem' | 'hypothesis' | 'claim', statement: string, problemId?: string, competing?: string[], subclaims?: string[] }): { id: string } {
    this.mustState(input.projectId)
    if (!input.statement.trim()) fail('E1', '科研对象必须有表述')
    const id = nextId(this.db, input.kind, input.kind === 'problem' ? 'Q-' : input.kind === 'hypothesis' ? 'H-' : 'CL-')
    if (input.kind === 'problem') this.db.prepare(`INSERT INTO research_problems(id, project_id, statement, status, created_at) VALUES (?, ?, ?, 'open', ?)`).run(id, input.projectId, input.statement.trim(), this.now())
    if (input.kind === 'hypothesis') this.db.prepare(`INSERT INTO research_hypotheses(id, project_id, problem_id, statement, status, created_at) VALUES (?, ?, ?, ?, 'candidate', ?)`).run(id, input.projectId, input.problemId ?? null, input.statement.trim(), this.now())
    if (input.kind === 'claim') {
      this.db.prepare(`INSERT INTO research_claims(id, project_id, problem_id, statement, competing_json, status, created_at) VALUES (?, ?, ?, ?, ?, 'candidate', ?)`).run(id, input.projectId, input.problemId ?? null, input.statement.trim(), json(input.competing ?? []), this.now())
      for (const statement of input.subclaims ?? []) {
        this.db.prepare('INSERT INTO research_subclaims(id, claim_id, statement) VALUES (?, ?, ?)').run(nextId(this.db, 'subclaim', 'SC-'), id, statement)
      }
    }
    return { id }
  }

  update(input: { projectId: string, ref: string, summary: string, effect: 'support' | 'weaken' | 'refute' | 'unanswered', directType: 'problem' | 'hypothesis' | 'claim', directId: string, indirectType?: 'problem' | 'hypothesis' | 'claim', indirectId?: string, sourceTaskId?: string }): { id: string, effective: boolean } {
    return txn(this.db, () => {
      this.mustState(input.projectId)
      if (!input.ref.trim()) fail('E2', '没有证据引用就不能改认识')
      const applicability = input.sourceTaskId ? this.applicability.applicabilityOf(input.sourceTaskId) : 'applicable'
      const effective = applicability === 'applicable' && input.effect !== 'unanswered'
      const id = nextId(this.db, 'evidence', 'E-')
      this.db.prepare(`INSERT INTO evidence_refs(id, project_id, source_task_id, ref, summary, effect, direct_type, direct_id, indirect_type, indirect_id, applicability, condition_text, effective, expired, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?)`).run(id, input.projectId, input.sourceTaskId ?? null, input.ref.trim(), input.summary.trim(), input.effect, input.directType, input.directId, input.indirectType ?? null, input.indirectId ?? null, applicability, effective ? 1 : 0, this.now())
      if (effective) this.recompute(input.projectId)
      this.db.prepare(`UPDATE research_states SET cooldown = 0 WHERE project_id = ?`).run(input.projectId)
      return { id, effective }
    })
  }

  ingest(result: TerminalResult): void {
    if (!result.projectId || !this.has(result.projectId) || result.provisional) return
    if (result.outcome !== 'completed') return
    if (result.evidence.length === 0) return
    const direct = this.defaultTarget(result.projectId)
    if (!direct) return
    this.update({
      projectId: result.projectId,
      ref: result.evidence[0],
      summary: result.summary,
      effect: 'unanswered',
      directType: direct.type,
      directId: direct.id,
      sourceTaskId: result.taskId,
    })
  }

  onApplicability(taskId: string, state: string): void {
    const rows = this.db.prepare('SELECT * FROM evidence_refs WHERE source_task_id = ? AND expired = 0').all(taskId) as { id: string, project_id: string, effect: string }[]
    for (const row of rows) {
      const effective = state === 'applicable' && row.effect !== 'unanswered'
      const expired = state === 'expired' || state === 'inapplicable' ? 0 : 0
      this.db.prepare('UPDATE evidence_refs SET applicability = ?, effective = ?, expired = ? WHERE id = ?').run(state, effective ? 1 : 0, state === 'expired' ? 1 : expired, row.id)
      this.recompute(row.project_id)
    }
  }

  monitor(projectId: string): { stalled: boolean, stallState: string, readingId: string, reason: string, diagnosisRequired: boolean } {
    this.mustState(projectId)
    const running = (this.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND status = 'executing'`).get(projectId) as { n: number }).n
    const recentEvidence = (this.db.prepare('SELECT COUNT(*) AS n FROM evidence_refs WHERE project_id = ? AND effective = 1 ORDER BY created_at DESC').get(projectId) as { n: number }).n
    const purposes = this.db.prepare(`SELECT purpose, COUNT(*) AS n FROM tasks WHERE project_id = ? GROUP BY purpose`).all(projectId) as { purpose: string | null, n: number }[]
    const total = purposes.reduce((sum, row) => sum + row.n, 0)
    const concentration = total === 0 ? 0 : Math.max(...purposes.map(row => row.n)) / total
    const state = this.db.prepare('SELECT cooldown, stall_state FROM research_states WHERE project_id = ?').get(projectId) as { cooldown: number, stall_state: string }
    const openRun = this.db.prepare(`SELECT id FROM exploration_runs WHERE project_id = ? AND status = 'running'`).get(projectId)
    const stalled = recentEvidence === 0 && concentration >= this.concentration && total >= 2 && state.cooldown === 0 && !openRun
    const reason = stalled ? '窗口内没有新的有效认识，而且任务集中在一个方向。有任务在执行并没有单独否定这次判断。' : running > 0 && recentEvidence > 0 ? '最近有新的有效认识。' : '还没有形成停滞。'
    const id = nextId(this.db, 'reading', 'RD-')
    this.db.prepare(`INSERT INTO research_readings(id, project_id, window_activities, new_understanding, concentration, running_tasks, stalled, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, projectId, this.windowSize, recentEvidence, concentration, running, stalled ? 1 : 0, reason, this.now())
    const stallState = openRun ? 'intervening' : stalled ? 'suspected' : recentEvidence > 0 ? 'progressing' : 'observing'
    this.db.prepare('UPDATE research_states SET stall_state = ? WHERE project_id = ?').run(stallState, projectId)
    return { stalled, stallState, readingId: id, reason, diagnosisRequired: stalled }
  }

  diagnose(input: { projectId: string, actorSessionId: string, stalled: boolean, reason: string }): { stallState: string } {
    this.mustState(input.projectId)
    if (!input.reason.trim()) fail('E4', '诊断必须写出依据')
    const stallState = input.stalled ? 'triggered' : 'progressing'
    this.db.prepare('UPDATE research_states SET stall_state = ? WHERE project_id = ?').run(stallState, input.projectId)
    return { stallState }
  }

  explore(input: { projectId: string, actorSessionId: string, initial?: boolean, explorers: { name: string, viewpoint: string, proposals: ProposalDraft[] }[] }): { runId: string, proposalIds: string[] } {
    return txn(this.db, () => {
      const state = this.mustState(input.projectId)
      if (this.db.prepare(`SELECT id FROM exploration_runs WHERE project_id = ? AND status = 'running'`).get(input.projectId)) fail('E7', '已有探索还没结束')
      if (!input.initial && state.stall_state !== 'triggered') fail('E5', '没有确认的停滞诊断，不能开始探索')
      if (state.cooldown && !input.initial) fail('E5', '同一次停滞已经干预过，要有新的研究活动才能再探索')
      const runId = nextId(this.db, 'run', 'X-')
      const flat = input.explorers.flatMap(explorer => explorer.proposals.map(proposal => ({ ...proposal, source: explorer.name })))
      const groups = new Map<string, typeof flat>()
      for (const proposal of flat) {
        const key = `${proposal.problem.trim().toLowerCase()}|${proposal.mechanism.trim().toLowerCase()}`
        groups.set(key, [...(groups.get(key) ?? []), proposal])
      }
      this.db.prepare(`INSERT INTO exploration_runs(id, project_id, status, trigger_json, raw_count, deduped_count, outcome, created_at, finished_at) VALUES (?, ?, 'finished', ?, ?, ?, ?, ?, ?)`).run(runId, input.projectId, json({ actorSessionId: input.actorSessionId, initial: Boolean(input.initial) }), flat.length, groups.size, '提案已交给 Wayfinder，尚未评价是否带来新认识', this.now(), this.now())
      for (const explorer of input.explorers) {
        this.db.prepare('INSERT INTO exploration_explorers(id, run_id, name, viewpoint) VALUES (?, ?, ?, ?)').run(nextId(this.db, 'explorer', 'EX-'), runId, explorer.name, explorer.viewpoint)
      }
      const proposalIds: string[] = []
      for (const group of groups.values()) {
        const first = group[0]
        if (first.verbalized < 0 || first.verbalized > 1) fail('E4', 'verbalized 是普通规划提出该方向的估计概率，范围是 0 到 1')
        const id = nextId(this.db, 'proposal', 'PR-')
        this.db.prepare(`INSERT INTO exploration_proposals(id, run_id, project_id, problem, bottleneck, mechanism, first_question, verbalized, sources_json, status, disposition, reason, task_id, map_revision_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', NULL, NULL, NULL, NULL, ?)`).run(id, runId, input.projectId, first.problem, first.bottleneck, first.mechanism, first.firstQuestion, first.verbalized, json([...new Set(group.map(item => item.source))]), this.now())
        proposalIds.push(id)
      }
      this.db.prepare(`UPDATE research_states SET stall_state = 'intervening', cooldown = 1 WHERE project_id = ?`).run(input.projectId)
      return { runId, proposalIds }
    })
  }

  disposeProposal(input: { proposalId: string, disposition: 'map' | 'task' | 'defer' | 'decline', reason: string, taskId?: string, mapRevisionId?: string }): void {
    const status = input.disposition === 'decline' ? 'declined' : input.disposition === 'defer' ? 'deferred' : 'accepted'
    const changed = this.db.prepare(`UPDATE exploration_proposals SET status = ?, disposition = ?, reason = ?, task_id = ?, map_revision_id = ? WHERE id = ? AND status = 'proposed'`).run(status, input.disposition, input.reason, input.taskId ?? null, input.mapRevisionId ?? null, input.proposalId)
    if (changed.changes === 0) fail('E6', '提案不存在或已经处置')
  }

  acceptanceCriteria(projectId: string): { id: string, text: string }[] {
    this.mustState(projectId)
    return ACCEPTANCE.map(([id, text]) => ({ id, text }))
  }

  board(): unknown[] {
    const rows = this.db.prepare('SELECT project_id FROM research_states ORDER BY project_id').all() as { project_id: string }[]
    return rows.map(row => {
      const projectId = row.project_id
      const runs = this.db.prepare('SELECT id, status, trigger_json, raw_count, deduped_count, outcome, created_at FROM exploration_runs WHERE project_id = ? ORDER BY created_at DESC').all(projectId)
      const reading = this.db.prepare('SELECT window_activities, new_understanding, concentration, running_tasks, stalled, reason, created_at FROM research_readings WHERE project_id = ? ORDER BY created_at DESC LIMIT 1').get(projectId)
      const project = this.db.prepare('SELECT title, destination, status FROM projects WHERE id = ?').get(projectId) as { title: string, destination: string, status: string } | undefined
      return { projectId, title: project?.title ?? projectId, destination: project?.destination ?? '', projectStatus: project?.status ?? '', ...(this.status(projectId) as object), runs, reading }
    })
  }

  status(projectId: string): unknown {
    this.mustState(projectId)
    return {
      problems: this.db.prepare('SELECT id, statement, status FROM research_problems WHERE project_id = ?').all(projectId),
      hypotheses: this.db.prepare('SELECT id, problem_id, statement, status FROM research_hypotheses WHERE project_id = ?').all(projectId),
      claims: this.db.prepare('SELECT id, statement, status, competing_json FROM research_claims WHERE project_id = ?').all(projectId),
      evidence: this.db.prepare('SELECT id, ref, summary, effect, direct_type, direct_id, applicability, effective, expired FROM evidence_refs WHERE project_id = ? ORDER BY id').all(projectId),
      stallState: (this.db.prepare('SELECT stall_state, cooldown FROM research_states WHERE project_id = ?').get(projectId) as { stall_state: string, cooldown: number }),
    }
  }

  query(input: { projectId: string, problemId?: string, hypothesisId?: string, claimId?: string }): unknown[] {
    if (input.claimId) return this.db.prepare(`SELECT * FROM evidence_refs WHERE project_id = ? AND ((direct_type = 'claim' AND direct_id = ?) OR (indirect_type = 'claim' AND indirect_id = ?))`).all(input.projectId, input.claimId, input.claimId) as unknown[]
    if (input.hypothesisId) return this.db.prepare(`SELECT * FROM evidence_refs WHERE project_id = ? AND direct_type = 'hypothesis' AND direct_id = ?`).all(input.projectId, input.hypothesisId) as unknown[]
    if (input.problemId) return this.db.prepare(`SELECT * FROM evidence_refs WHERE project_id = ? AND direct_type = 'problem' AND direct_id = ?`).all(input.projectId, input.problemId) as unknown[]
    return this.db.prepare('SELECT * FROM evidence_refs WHERE project_id = ? ORDER BY id').all(input.projectId) as unknown[]
  }

  private recompute(projectId: string): void {
    const hypotheses = this.db.prepare('SELECT id FROM research_hypotheses WHERE project_id = ?').all(projectId) as { id: string }[]
    for (const hypothesis of hypotheses) {
      const effects = this.effects('hypothesis', hypothesis.id)
      this.db.prepare('UPDATE research_hypotheses SET status = ? WHERE id = ?').run(statusFromEffects(effects), hypothesis.id)
    }
    const claims = this.db.prepare('SELECT id FROM research_claims WHERE project_id = ?').all(projectId) as { id: string }[]
    for (const claim of claims) {
      const effects = this.effects('claim', claim.id)
      this.db.prepare('UPDATE research_claims SET status = ? WHERE id = ?').run(statusFromEffects(effects), claim.id)
    }
    const problems = this.db.prepare('SELECT id FROM research_problems WHERE project_id = ?').all(projectId) as { id: string }[]
    for (const problem of problems) {
      const hypothesesOfProblem = this.db.prepare('SELECT status FROM research_hypotheses WHERE problem_id = ?').all(problem.id) as { status: string }[]
      const open = hypothesesOfProblem.length === 0 || hypothesesOfProblem.some(item => item.status !== 'contradicted')
      this.db.prepare('UPDATE research_problems SET status = ? WHERE id = ?').run(open ? 'open' : 'open', problem.id)
    }
  }

  private effects(type: string, id: string): string[] {
    return (this.db.prepare(`SELECT effect FROM evidence_refs WHERE effective = 1 AND expired = 0 AND direct_type = ? AND direct_id = ?`).all(type, id) as { effect: string }[]).map(row => row.effect)
  }

  private defaultTarget(projectId: string): { type: 'hypothesis' | 'claim', id: string } | null {
    const hypothesis = this.db.prepare('SELECT id FROM research_hypotheses WHERE project_id = ? ORDER BY id LIMIT 1').get(projectId) as { id: string } | undefined
    if (hypothesis) return { type: 'hypothesis', id: hypothesis.id }
    const claim = this.db.prepare('SELECT id FROM research_claims WHERE project_id = ? ORDER BY id LIMIT 1').get(projectId) as { id: string } | undefined
    return claim ? { type: 'claim', id: claim.id } : null
  }

  private mustState(projectId: string): { stall_state: string, cooldown: number } {
    return (this.db.prepare('SELECT stall_state, cooldown FROM research_states WHERE project_id = ?').get(projectId) as { stall_state: string, cooldown: number } | undefined) ?? fail('E1', '这个项目没有科研状态')
  }
}

function statusFromEffects(effects: string[]): string {
  if (effects.length === 0) return 'candidate'
  if (effects.every(effect => effect === 'refute')) return 'contradicted'
  if (effects.includes('refute') || effects.includes('weaken')) return effects.includes('support') ? 'contested' : 'weakened'
  if (effects.every(effect => effect === 'support')) return 'supported'
  return 'candidate'
}
