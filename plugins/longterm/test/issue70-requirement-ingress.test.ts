import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, runtime } from '../src/host.ts'

test('创建页面请求上传原始附件，验收者可读取相同字节和用户约束', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lt70-ingress-'))
  const config = { dataDir: join(root, 'db.sqlite') }
  const routes = new Map<string, { fetch(request: Request): Promise<Response> }>()
  const stored = new Map<string, string>()
  apply({
    connection: { fetch: { register(route: { path: string, fetch(request: Request): Promise<Response> }) { routes.set(route.path, route) } } },
    attachments: {
      async saveFile(input: { data: Uint8Array, name: string }) {
        const digest = createHash('sha256').update(input.data).digest('hex')
        const path = join(root, digest)
        writeFileSync(path, input.data)
        stored.set(digest, path)
        return { attachmentId: `sha256:${digest}`, bytes: input.data.length, name: input.name }
      },
      fileHostPath(ref: { attachmentId: string }) { return stored.get(ref.attachmentId.slice(7)) },
      imageHostPath() { return undefined },
    },
  } as never, config)
  const goal = {
    title: '核对材料', goal: '核对 A 和 B', workspace: root,
    requirement: { text: '必须核对 A\n必须核对 B', source: { kind: 'goal-form' } },
    contract: { version: 1, destination: '核对 A 和 B', background: '', constraints: '', deliverables: '', allowedConclusions: '', criteria: [{ id: 'C1', text: '检查 A 和 B' }] },
  }
  const data = new FormData()
  data.append('goal', JSON.stringify(goal))
  data.append('attachment', new File(['附件要求：必须核对 B'], 'evidence.txt', { type: 'text/plain' }))
  const response = await routes.get('/api/longterm/goals')!.fetch(new Request('http://local/api/longterm/goals', { method: 'POST', body: data }))
  assert.equal(response.status, 200)
  const { id } = await response.json() as { id: string }
  const { store, engine } = runtime(config)
  const requirement = store.requirementContext(id) as { effective: { requirement: { text: string, attachments: { path: string }[] } }[] }
  assert.equal(requirement.effective[0]!.requirement.text, '必须核对 A\n必须核对 B')
  const path = requirement.effective[0]!.requirement.attachments[0]!.path
  assert.equal(readFileSync(join(root, path), 'utf8'), '附件要求：必须核对 B')
  const task = store.createTask(id, store.owner(id).sessionId, { title: '执行', kind: 'execution', objective: '核对 A', rationale: '' })
  engine.launch(id, {
    async complete(turn) {
      if (turn.role === 'executor') turn.submit!({ summary: '完成 A' })
      else {
        assert.match(turn.prompt, /必须核对 B/)
        assert.ok(turn.prompt.includes(path))
        assert.match(readFileSync(join(root, path), 'utf8'), /必须核对 B/)
        return { text: JSON.stringify({ verdict: 'REVISE', defects: ['遗漏 B'], evidence: ['附件'] }), sessionId: 'reviewer' }
      }
      return { text: '', sessionId: 'executor' }
    },
  })
  await engine.whenIdle(id)
  const review = store.db.prepare('SELECT defects_json FROM lt_reviews WHERE task_id = ?').get(task.taskId)
  assert.match(String(review?.['defects_json']), /遗漏 B/)
  store.close()
})
