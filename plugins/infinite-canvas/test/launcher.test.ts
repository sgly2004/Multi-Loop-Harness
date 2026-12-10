import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import { serverResponds } from '../src/launcher.ts'

test('服务存活检查用 HTTP 而不是 lsof', async () => {
  const server = createServer((_request, response) => {
    response.statusCode = 404
    response.end('not found')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  try {
    assert.equal(await serverResponds('http://127.0.0.1:' + String(port)), true, '任何响应都算服务已绑定')
  } finally {
    server.close()
  }
})

test('没有服务时存活检查为否', async () => {
  assert.equal(await serverResponds('http://127.0.0.1:1', 300), false)
})