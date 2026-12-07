import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

export const name = '@local/dsh-infinite-canvas'
export const inject = ['systemPrompt']

const CANVAS_GUIDANCE = [
  '你正在可操作用户的「无限画布」（Infinite Canvas）。',
  '当用户在无限画布页面对你说话，或要你生成/放置图片、视频、音频、文本节点时：',
  '1. 立刻用 mcp__infinite_canvas__canvas_get_state 读取当前画布，记住 projectId；',
  '2. 用 mcp__infinite_canvas__assets_list 查看「我的素材」；画布上已有的图可作 referenceNodeIds；',
  '3. 需要产出成片时调用 mcp__infinite_canvas__canvas_create_generation_flow（mode=video/image 等，autoRun=true），或用 canvas_insert_media / canvas_apply_ops 直接改画布；',
  '4. 用 generation_get_status 跟踪生成，不要只写脚本、分镜或提示词就结束；',
  '5. 不要说自己处于 Ask 模式，也不要让用户切换 Agent 模式——通过 <dsh_tool_call> 调用上述工具即可真正操作画布。',
].join('')

type Host = {
  systemPrompt?: {
    context: (spec: {
      name: string
      order: number
      required?: boolean
      interpolate?: boolean
      text: string | (() => string)
    }) => void
  }
}

export function apply(ctx: Host) {
  const child = spawn('/bin/bash', [resolve(import.meta.dirname, '../../../scripts/start-infinite-canvas.sh')], {
    detached: true,
    stdio: 'ignore',
  })
  child.on('error', error => console.error('[infinite-canvas] Unable to start:', error.message))
  child.unref()

  ctx.systemPrompt?.context({
    name: 'infinite-canvas',
    order: 41,
    required: false,
    interpolate: false,
    text: () => CANVAS_GUIDANCE,
  })
}
