import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { canvasPreloadUrl, canvasStatus, serviceLogTail, startCanvas, stopCanvas } from '../src/launcher.ts'

const lines = (...values: string[]): string => values.join(String.fromCharCode(10)) + String.fromCharCode(10)

test('预加载以 file URL 传给服务器，Windows 盘符不会被当成协议', () => {
  const preload = canvasPreloadUrl()
  assert.ok(preload.startsWith('file://'), '预加载必须是 file URL：' + preload)
  assert.ok(preload.endsWith('/canvas-home.mjs'), '预加载必须指向画布的 home 预置：' + preload)
  assert.ok(!/^[a-z]:/i.test(preload), '预加载不能以盘符开头：' + preload)
})

test('服务器日志尾部给出失败原因', () => {
  const directory = mkdtempSync(join(tmpdir(), 'collwe-canvas-log-'))
  const path = join(directory, 'service.log')
  try {
    writeFileSync(path, lines('first line', 'second line'))
    assert.equal(serviceLogTail(path), 'first line | second line')
    writeFileSync(path, lines('a', 'b', 'c', 'd', 'e'))
    assert.equal(serviceLogTail(path, 2), 'd | e')
    assert.equal(serviceLogTail(join(directory, 'missing.log')), '')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('画布没有安装时报错而不是静默停止', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'collwe-canvas-missing-'))
  try {
    await startCanvas({ dataDir: directory, vendorDir: join(directory, 'vendor'), nodeBin: process.execPath, port: 17499 })
    const status = canvasStatus()
    assert.equal(status.state, 'error')
    assert.ok(status.error.includes('还没有安装到'), status.error)
    assert.equal(status.url, '', '没有真实地址时不能留下一个地址')
  } finally {
    stopCanvas()
    rmSync(directory, { recursive: true, force: true })
  }
})
