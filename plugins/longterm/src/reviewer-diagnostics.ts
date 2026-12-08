/** Bounded observations; only fixed, isolated diagnostic programs may run. */
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { TextDecoder } from 'node:util'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const MAX_BYTES = 1024 * 1024
const MAX_LINES = 200

export type ReviewerObservation = {
  artifact: string
  sha256: string
  bytes: number
  startLine: number
  endLine: number
  text: string
}

/** Probe metadata only; this cannot establish visual or audio quality. */
export function probeMediaArtifact(root: string, artifact: string): { artifact: string, sha256: string, metadata: unknown } {
  return isolatedDiagnostic(root, artifact, 'media')
}

/** Parse JavaScript without executing it; does not prove runtime behavior. */
export function checkNodeSyntax(root: string, artifact: string): { artifact: string, sha256: string, metadata: unknown } {
  if (!/\.(?:js|cjs|mjs)$/.test(artifact)) throw new Error('syntax check supports JavaScript files only')
  return isolatedDiagnostic(root, artifact, 'syntax')
}

function isolatedDiagnostic(root: string, artifact: string, kind: 'media' | 'syntax'): { artifact: string, sha256: string, metadata: unknown } {
  if (process.platform !== 'darwin') throw new Error('CAPABILITY_UNAVAILABLE: no supported isolation')
  const executable = kind === 'media' ? '/opt/homebrew/bin/ffprobe' : '/opt/homebrew/bin/node'
  const sandbox = '/usr/bin/sandbox-exec'
  if (!artifact || isAbsolute(artifact) || artifact.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) throw new Error('invalid artifact path')
  const base = realpathSync(root)
  let path = base
  for (const part of artifact.split('/')) {
    path = resolve(path, part)
    if (lstatSync(path).isSymbolicLink()) throw new Error('symlinks are not allowed')
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0))
  let bytes: Buffer
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || before.size > 64 * 1024 * 1024) throw new Error('artifact is not a bounded regular file')
    bytes = readFileSync(fd)
    const after = fstatSync(fd)
    if (bytes.length > 64 * 1024 * 1024 || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) throw new Error('artifact changed during observation')
  } finally { closeSync(fd) }
  const parent = mkdtempSync(resolve(tmpdir(), 'lt-review-'))
  const isolated = resolve(parent, kind === 'syntax' ? `input${artifact.slice(artifact.lastIndexOf('.'))}` : 'input')
  const forbidden = resolve(parent, 'forbidden')
  try {
    writeFileSync(isolated, bytes, { mode: 0o600 })
    writeFileSync(forbidden, 'isolation-check', { mode: 0o600 })
    // No shell, network, writes, or access to the original workspace. Paths are
    // fixed by the host and the copied artifact has no attacker-chosen name.
    const profile = `(version 1)(deny default)(allow process*)(allow sysctl-read)(allow mach-lookup)(allow file-read* (subpath "/usr") (subpath "/System") (subpath "/opt/homebrew") (literal "/dev/null") (literal "${realpathSync(isolated)}"))`
    const options = { encoding: 'utf8' as const, timeout: 10000, maxBuffer: 512 * 1024, env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent' } }
    const check = spawnSync(sandbox, ['-p', profile, '/bin/cat', forbidden], options)
    const allowed = spawnSync(sandbox, ['-p', profile, '/bin/cat', isolated], options)
    if (check.error || check.status === null || check.status === 0 || check.stdout.includes('isolation-check') || allowed.error || allowed.status !== 0) throw new Error('CAPABILITY_UNAVAILABLE: sandbox isolation check failed')
    const args = kind === 'media' ? ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,wav,flac,mp3,ogg,aac', '-show_format', '-show_streams', '-of', 'json', isolated] : ['--check', isolated]
    const result = spawnSync(sandbox, ['-p', profile, executable, ...args], options)
    if (result.error || result.status === null) throw new Error('CAPABILITY_UNAVAILABLE: diagnostic unavailable or timed out')
    if (kind === 'media' && result.status !== 0) throw new Error(`CAPABILITY_UNAVAILABLE: media probe failed: ${result.stderr.slice(0, 1000)}`)
    const metadata = kind === 'media' ? JSON.parse(result.stdout) : { syntaxValid: result.status === 0, diagnostic: result.stderr.slice(0, 4000) }
    return { artifact, sha256: createHash('sha256').update(bytes).digest('hex'), metadata }
  } finally { rmSync(parent, { recursive: true, force: true }) }
}

/**
 * Observe a regular UTF-8 file under a trusted attempt directory. The digest
 * binds the returned lines to the exact bytes read. This is not a sandbox for
 * running untrusted programs or a visual/audio inspection capability.
 */
export function observeTextArtifact(root: string, artifact: string, startLine = 1, lineCount = 100): ReviewerObservation {
  if (!artifact || isAbsolute(artifact) || artifact.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) throw new Error('invalid artifact path')
  if (!Number.isSafeInteger(startLine) || startLine < 1 || !Number.isSafeInteger(lineCount) || lineCount < 1 || lineCount > MAX_LINES) throw new Error('invalid line range')
  const base = realpathSync(root)
  const file = resolve(base, artifact)
  const rel = relative(base, file)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('artifact outside attempt directory')
  let current = base
  for (const part of rel.split(sep)) {
    current = resolve(current, part)
    if (lstatSync(current).isSymbolicLink()) throw new Error('symlinks are not allowed')
  }
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0))
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || before.size > MAX_BYTES) throw new Error('artifact is not a bounded regular file')
    const bytes = readFileSync(fd)
    const after = fstatSync(fd)
    if (bytes.length > MAX_BYTES || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) throw new Error('artifact changed during observation')
    if (bytes.includes(0)) throw new Error('artifact is not UTF-8 text')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const lines = text.split(/\r?\n/)
    if (startLine > lines.length) throw new Error('line starts past the end of the artifact')
    const selected = lines.slice(startLine - 1, startLine - 1 + lineCount)
    return { artifact: rel, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, startLine, endLine: startLine + selected.length - 1, text: selected.join('\n') }
  } finally { closeSync(fd) }
}
