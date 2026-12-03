import { harnessFrom, registerTools, projectTools } from '../../research-harness/src/plugin.ts'

export const name = '@local/dsh-wayfinder'
export const inject = ['tools', 'connection']

interface Host {
  tools: { register: (tool: unknown) => void }
  connection: { fetch: { register: (route: Route) => () => void } }
}

interface Route {
  path: string
  methods: string[]
  requestBody: 'buffered'
  fetch: () => Response
}

export function apply(ctx: Host, config: { dataDir?: string } | undefined): void {
  registerTools(ctx, projectTools, config)
  const app = harnessFrom(config)
  ctx.connection.fetch.register({
    path: '/api/dsh-wayfinder/board',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: () => json({ projects: app.wayfinder.board() }),
  })
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
