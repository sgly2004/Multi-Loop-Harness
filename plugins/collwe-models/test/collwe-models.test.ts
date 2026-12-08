import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'collwe-models-'))

const { createMaasClient, MaasError, listModels, submitImage, imageStatus, submitVideo, videoStatus, billingSummary, transactions } = await import('../src/maas.ts')
const { readDefaults, setDefault, clearDefault, accountUsable, MODEL_CATEGORIES } = await import('../src/store.ts')

interface Call { url: string, init: RequestInit }

function stubFetch(responder: (call: Call) => { status?: number, body: unknown }): { calls: Call[], fetchImpl: typeof fetch } {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), init }
    calls.push(call)
    const answer = responder(call)
    const status = answer.status ?? 200
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

describe('CollWe 宿主 MaaS 客户端', () => {
  it('推理 Key 只走 Bearer 头，不出现在查询串里', async () => {
    const { calls, fetchImpl } = stubFetch(() => ({ body: [] }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com/', apiKey: 'sk-test', fetchImpl })
    await listModels(client, { capability: 'image' })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url.startsWith('https://weibusui.com/v1/account/catalog/models'), true)
    assert.match(calls[0].url, /capability=image/)
    const headers = calls[0].init.headers as Record<string, string>
    assert.equal(headers.authorization, 'Bearer sk-test')
    assert.equal(calls[0].url.includes('sk-test'), false)
  })

  it('账户 JWT 与推理 Key 是两条独立的通道', async () => {
    const { calls, fetchImpl } = stubFetch(() => ({ body: { id: 'u1' } }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', apiKey: 'sk-test', token: 'jwt-test', fetchImpl })
    await client.request('/api/auth/me', { auth: 'user' })
    await client.request('/v1/account/billing/summary', { auth: 'api-key' })
    const userHeader = (calls[0].init.headers as Record<string, string>).authorization
    const keyHeader = (calls[1].init.headers as Record<string, string>).authorization
    assert.equal(userHeader, 'Bearer jwt-test')
    assert.equal(keyHeader, 'Bearer sk-test')
  })

  it('缺少凭据时明确报错，而不是发出匿名请求', async () => {
    const { calls, fetchImpl } = stubFetch(() => ({ body: {} }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', fetchImpl })
    await assert.rejects(() => client.request('/v1/account/catalog/models', { auth: 'api-key' }), (error: unknown) => {
      assert.ok(error instanceof MaasError)
      assert.equal(error.status, 401)
      return true
    })
    assert.equal(calls.length, 0)
  })

  it('后端错误保留状态码和原因', async () => {
    const { fetchImpl } = stubFetch(() => ({ status: 400, body: { detail: '参数不合法' } }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', apiKey: 'sk-test', fetchImpl })
    await assert.rejects(() => client.request('/v1/video/submit', { method: 'POST', auth: 'api-key', body: {} }), (error: unknown) => {
      assert.ok(error instanceof MaasError)
      assert.equal(error.status, 400)
      assert.equal(error.message, '参数不合法')
      return true
    })
  })

  it('图像与视频的状态查询读取真实字段', async () => {
    const { calls, fetchImpl } = stubFetch(call => (call.url.includes('/images/status/')
      ? { body: { task_id: 'img-1', status: 'done', data: [{ url: 'https://cdn/x.png' }] } }
      : { body: { task_id: 'vid-1', status: 'succeeded', video_url: 'https://cdn/x.mp4' } }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', apiKey: 'sk-test', fetchImpl })
    const image = await imageStatus(client, 'img-1')
    assert.equal(image.status, 'done')
    assert.equal(image.data?.[0]?.url, 'https://cdn/x.png')
    const video = await videoStatus(client, 'vid-1')
    assert.equal(video.status, 'succeeded')
    assert.equal(video.video_url, 'https://cdn/x.mp4')
    assert.equal(calls.length, 2)
  })

  it('提交生成任务返回真实 task_id', async () => {
    const { fetchImpl } = stubFetch(call => (call.url.endsWith('/v1/images/generations')
      ? { body: { task_id: 'img-9', status: 'queued', model: 'seedream-5-0-lite' } }
      : { body: { task_id: 'vid-9', status: 'queued' } }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', apiKey: 'sk-test', fetchImpl })
    const image = await submitImage(client, { model: 'seedream-5-0-lite', prompt: 'x' })
    assert.equal(image.task_id, 'img-9')
    const video = await submitVideo(client, { model: 'seedance-2-0-mini', prompt: 'x' })
    assert.equal(video.task_id, 'vid-9')
  })

  it('余额与流水读取账号真实数据', async () => {
    const { calls, fetchImpl } = stubFetch(call => (call.url.includes('/billing/summary')
      ? { body: { balance: { balance: '12.5' }, total_recharged: '100', total_consumed: '20', entry_count: 3 } }
      : { body: { entries: [{ id: 'e1' }], total: 1, page: 1, page_size: 20 } }))
    const client = createMaasClient({ baseUrl: 'https://weibusui.com', apiKey: 'sk-test', fetchImpl })
    const summary = await billingSummary(client)
    assert.equal(summary.balance.balance, '12.5')
    const list = await transactions(client, { page: 2, pageSize: 10 })
    assert.equal(list.total, 1)
    assert.match(calls[1].url, /page=2/)
    assert.match(calls[1].url, /page_size=10/)
  })
})

describe('CollWe 默认模型配置', () => {
  it('三类模型各自独立设置默认值', () => {
    setDefault('text', { provider: 'collwe', model: 'deepseek-v4-flash' })
    setDefault('image', { provider: 'collwe', model: 'seedream-5-0-lite' })
    setDefault('video', { provider: 'collwe', model: 'seedance-2-0-mini' })
    const defaults = readDefaults()
    assert.equal(defaults.text?.model, 'deepseek-v4-flash')
    assert.equal(defaults.image?.model, 'seedream-5-0-lite')
    assert.equal(defaults.video?.model, 'seedance-2-0-mini')
  })

  it('改图像默认不影响文本和视频', () => {
    setDefault('image', { provider: 'collwe', model: 'seedream-5-0-pro' })
    const defaults = readDefaults()
    assert.equal(defaults.image?.model, 'seedream-5-0-pro')
    assert.equal(defaults.text?.model, 'deepseek-v4-flash')
    assert.equal(defaults.video?.model, 'seedance-2-0-mini')
  })

  it('默认值在重新读取后仍然存在', () => {
    setDefault('video', { provider: 'collwe', model: 'seedance-2-5' })
    assert.equal(readDefaults().video?.model, 'seedance-2-5')
  })

  it('清除某一类只影响这一类', () => {
    clearDefault('video')
    const defaults = readDefaults()
    assert.equal(defaults.video, undefined)
    assert.equal(defaults.image?.model, 'seedream-5-0-pro')
    assert.equal(defaults.text?.model, 'deepseek-v4-flash')
  })

  it('默认模型只接受三类', () => {
    assert.deepEqual(MODEL_CATEGORIES, ['text', 'image', 'video'])
  })
})

describe('MaaS 账号会话', () => {
  it('没有会话时不可用', () => {
    assert.equal(accountUsable(undefined), false)
  })

  it('过期会话不可用', () => {
    assert.equal(accountUsable({ token: 't', userId: 'u', expiresAt: Date.now() - 1000 }), false)
  })

  it('未过期会话可用', () => {
    assert.equal(accountUsable({ token: 't', userId: 'u', expiresAt: Date.now() + 60_000 }), true)
  })
});
