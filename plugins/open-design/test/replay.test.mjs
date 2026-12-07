import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const shim = resolve('bin/dsh-open-design.mjs')
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'od-replay-'))
  const home = join(root, '.dsh-home')
  const bin = join(root, '.tools', 'node', 'bin')
  mkdirSync(bin, { recursive: true }); mkdirSync(join(root, 'deepseek-harness')); mkdirSync(home)
  const fake = join(bin, 'node')
  writeFileSync(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const a=process.argv.slice(2);const p=a[a.indexOf('--patch')+1];fs.appendFileSync(process.env.CAPTURE,JSON.stringify({prompt:a.at(-1),patch:fs.readFileSync(p,'utf8'),patchPath:p,cwd:process.env.OD_PROJECT_DIR,currentFile:fs.existsSync(process.env.OD_PROJECT_DIR+'/index.html')?fs.readFileSync(process.env.OD_PROJECT_DIR+'/index.html','utf8'):null})+'\\n');setTimeout(()=>{console.log(JSON.stringify({type:'final',text:'saved design state',reason:{kind:'completed'}}))},100);\n`)
  chmodSync(fake, 0o755)
  return { root, home, capture: join(root, 'capture.jsonl') }
}
function run(f, command) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [shim, '--stdio'], { env: { ...process.env, DSH_HOME: f.home, CAPTURE: f.capture } })
    let out = ''; let err = ''
    child.stdout.on('data', b => { out += b }); child.stderr.on('data', b => { err += b })
    child.on('error', reject); child.on('close', code => code ? reject(new Error(err)) : resolveResult(out.trim().split('\n').map(JSON.parse)))
    child.stdin.end(JSON.stringify(command) + '\n')
  })
}
function captures(f) { return readFileSync(f.capture, 'utf8').trim().split('\n').map(JSON.parse) }

test('fresh and resumed runs forward the original brief, last result, current instruction and project', async () => {
  const f = fixture(); const cwd = join(f.root, 'project'); mkdirSync(cwd)
  writeFileSync(join(cwd, 'index.html'), 'old file')
  const cold = await run(f, { type: 'execute', request_id: 'cold', cwd, prompt: 'ORIGINAL BRIEF', model: { provider: 'bupt', id: 'deepseek-v4-flash' } })
  assert.equal(cold.at(-1).status, 'completed')
  writeFileSync(join(cwd, 'index.html'), 'current file')
  const hot = await run(f, { type: 'execute', request_id: 'hot', resume_session_id: 'session-cold', cwd, prompt: 'CHANGE THE TITLE' })
  assert.equal(hot.at(-1).status, 'completed')
  const [first, second] = captures(f)
  assert.equal(first.prompt, 'ORIGINAL BRIEF')
  assert.match(second.prompt, /ORIGINAL BRIEF/); assert.match(second.prompt, /saved design state/)
  assert.match(second.prompt, /CHANGE THE TITLE/); assert.match(second.prompt, /current files in the project directory are authoritative/i)
  assert.equal(second.cwd, cwd); assert.equal(second.currentFile, 'current file')
  assert.notEqual(first.patchPath, second.patchPath)
  assert.match(first.patch, /bupt/); assert.match(second.patch, /deepseek-v4-flash/)
  const rejected = await run(f, { type: 'execute', request_id: 'wrong', resume_session_id: 'session-cold', cwd: join(f.root, 'other'), prompt: 'x' })
  assert.equal(rejected.at(-1).resume_rejected, true)
  assert.equal(captures(f).length, 2)
})

test('parallel distinct sessions use isolated model patches', async () => {
  const f = fixture(); const cwd = join(f.root, 'project'); mkdirSync(cwd)
  const commands = ['alpha', 'beta'].map(id => ({ type: 'execute', request_id: id, cwd, prompt: id, model: { provider: id, id: `${id}-model` } }))
  const results = await Promise.all(commands.map(command => run(f, command)))
  assert.ok(results.every(result => result.at(-1).status === 'completed'))
  const rows = captures(f); assert.equal(rows.length, 2); assert.notEqual(rows[0].patchPath, rows[1].patchPath)
  for (const row of rows) assert.match(row.patch, new RegExp(`${row.prompt}-model`))
})

test('a missing replay state is rejected without forwarding a prompt', async () => {
  const f = fixture(); const cwd = join(f.root, 'project'); mkdirSync(cwd)
  const result = await run(f, { type: 'execute', request_id: 'missing', resume_session_id: 'missing', cwd, prompt: 'must not run' })
  assert.equal(result.at(-1).resume_rejected, true)
  assert.throws(() => readFileSync(f.capture))
})
