import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'

test('SDK D handoff uses isolated submit-only tool with local fake model', { timeout: 60000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'native-d-fixture-'))
  const artifact = join(root, 'blob'), bytes = Buffer.from('fixture artifact')
  writeFileSync(artifact, bytes)
  const manifest = { strategy: 'D', provenance: 'reconstructed-submitted-control', source: 'synthetic test fixture', title: 'fixture', objective: 'report fixture', contract: { requiredArtifacts: ['report.md'], requiredFields: ['result'] }, files: [{ path: 'report.md', blob: artifact, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }], reviewedContext: 'The fixture artifact contains fixture artifact.' }
  const path = join(root, 'manifest.json'); writeFileSync(path, JSON.stringify(manifest))
  const requests: any[] = []
  const server = createServer((req, res) => {
    let data = ''; req.setEncoding('utf8'); req.on('data', chunk => { data += chunk }); req.on('end', () => {
      requests.push(JSON.parse(data))
      const choices = requests.length === 1 ? [
        { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'longterm_submit', arguments: JSON.stringify({ body: { fields: { result: 'fixture artifact' } } }) } }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
      ] : [{ choices: [{ index: 0, delta: { role: 'assistant', content: 'submitted' }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(choices.map(value => `data: ${JSON.stringify(value)}\n\n`).join('') + 'data: [DONE]\n\n')
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  try {
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('no port')
    const run = promisify(execFile)
    const result = await run(process.execPath, ['--experimental-strip-types', 'plugins/longterm/experiments/native-d.mjs', resolve('deepseek-harness'), path, join(root, 'trials')], { cwd: process.cwd(), env: { PATH: process.env.PATH, EXPERIMENT_LLM_API_KEY: 'fake-fixture', E2_FIXTURE_BASE_URL: `http://127.0.0.1:${address.port}` }, timeout: 45000 })
    const outcome = JSON.parse(result.stdout.trim())
    assert.equal(outcome.status, 'completed', JSON.stringify(outcome))
    assert.equal(outcome.review.verdict, 'PASS')
    assert.ok(requests.length >= 1)
    const tools = requests[0].tools.map((tool: any) => tool.function.name)
    assert.deepEqual(tools, ['longterm_submit'])
    const saved = JSON.parse(readFileSync(join(root, 'trials', outcome.trialId, 'raw.json'), 'utf8'))
    assert.equal(saved.provenance, 'reconstructed-submitted-control')
  } finally { await new Promise<void>(done => server.close(() => done())) }
})
