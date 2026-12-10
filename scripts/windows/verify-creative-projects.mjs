import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [runtime, daemon, outputDir, canvasAddress] = process.argv.slice(2)
const endpoint = new URL(daemon)
assert.equal(endpoint.protocol, 'http:')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
assert.equal(endpoint.username, '')
assert.equal(endpoint.password, '')
const openDesign = join(runtime, 'vendor', 'open-design')
const cli = join(openDesign, 'apps', 'daemon', 'bin', 'od.mjs')
const run = (args, input) => execFileSync(process.execPath, [cli, ...args, '--daemon-url', endpoint.origin], {
  cwd: openDesign,
  encoding: 'utf8',
  input,
  timeout: 30_000,
  windowsHide: true,
}).trim()

const html = '<!doctype html><html><head><title>CollWe Windows fixture</title></head><body><main>Installed OpenDesign</main></body></html>'
const { project } = JSON.parse(run(['project', 'create', '--name', 'CollWe Windows fixture', '--json']))
assert.equal(typeof project?.id, 'string')
run(['files', 'write', project.id, 'index.html'], html)
assert.equal(run(['files', 'read', project.id, 'index.html']), html)
const output = join(outputDir, 'open-design-fixture.html')
run(['export', 'index.html', '--project', project.id, '--format', 'html', '--out', output, '--json'])
assert.equal(readFileSync(output, 'utf8').trim(), html)
console.log('Installed OpenDesign: created a real project, read back its HTML, and exported identical bytes.')

const { canvasProject } = await import(pathToFileURL(join(runtime, 'plugins', 'infinite-canvas', 'src', 'project-ops.ts')).href)
// The Host publishes the address its canvas launcher really started. A fixed
// port here would talk to whichever service happens to own it.
assert.ok(canvasAddress, 'the installed Host must publish the Infinite Canvas address')
const canvasEndpoint = new URL(canvasAddress)
assert.equal(canvasEndpoint.protocol, 'http:')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(canvasEndpoint.hostname))
assert.equal(canvasEndpoint.username, '')
assert.equal(canvasEndpoint.password, '')
const canvas = canvasEndpoint.origin
const first = await canvasProject(canvas, { operation: 'create', name: 'CollWe Windows canvas A' })
const second = await canvasProject(canvas, { operation: 'create', name: 'CollWe Windows canvas B' })
assert.notEqual(first.projectId, second.projectId)
assert.equal((await canvasProject(canvas, { operation: 'get', projectId: first.projectId })).title, 'CollWe Windows canvas A')
assert.equal((await canvasProject(canvas, { operation: 'get', projectId: second.projectId })).title, 'CollWe Windows canvas B')
console.log('Installed Infinite Canvas: created and reloaded two distinct projects without an open canvas window.')
