---
name: open-design
description: 用户要幻灯片、PPT、演示文稿、封面、海报、原型或按设计系统出图时使用。通过本机 OpenDesign 官方 od CLI 选择模板和设计系统、创建项目，并在项目对话里启动生成。不要自己写成品文件代替这次对话。
---

这是 CollWe 里的设计能力。用户不必说出 OpenDesign。只有设计、幻灯片、海报、原型这类请求才用它。

调用工具 `open_design`。它执行固定版本 open-design-v0.27.3 的官方 `od`，并连到本插件自己的 daemon。不要另起一套 OpenDesign，不要改 profile，不要把密钥写进参数。

生成必须发生在 OpenDesign 的项目对话里。你负责选定模板、设计系统和项目，然后用 `run start` 把用户的需求交给这条对话。不要在协作会话里写好 index.html 或 pptx 再 `files write` 进去。

`args` 是字符串数组。较长的正文放在 `stdin`。已核对的命令：

1. `["skill","list","--json"]` 看 mode 为 deck 的模板。`["design-systems","list","--json"]` 看设计系统。封面选一个 deck 模板，并选一份 `show` 能返回 body 的设计系统。记下真实 id。
2. `["skill","show","<模板 id>"]` 读取完整 body。`["design-systems","show","<id>"]` 的 body 是 DESIGN.md。把这两份正文里的工作流要求写进下一步的 message，不要只凭目录名称。
3. `["project","create","--name","...","--skill","<模板 id>","--design-system","<设计系统 id>","--json"]`。使用返回的 `project.id` 和 `conversationId`。结果里的 studioPath 是 CollWe 设计页。
4. `["run","start","--project","<project id>","--conversation","<conversationId>","--agent","deepseek-harness","--model","<CollWe 当前默认文本模型路由>","--message","<设计任务>","--json"]`。默认文本模型路由由宿主配置决定，用 `open_design_project` 的 run 操作时不要自己写死模型。message 用用户的原话，并要求对话里的执行器按刚读到的模板和设计系统，在这个项目里写出规定文件。不要附上你已经写好的 HTML。执行器是本机 DSH，不是云账号。
5. 用返回的 runId 轮询 `["run","info","<runId>"]`，直到状态结束。失败就把错误告诉用户，不要改成自己 `files write`。
6. 结束后 `["files","read","<project id>","index.html"]` 确认文件在项目里。`["export","index.html","--project","<id>","--format","pptx","--deck","--json"]`。这一版的 `od export` PPTX 依赖桌面渲染器；`tools-dev run web` 下会返回 desktop renderer unavailable。把这个限制告诉用户，不要把截图塞进 PPTX。
7. 回复里给出 Markdown 链接 `[在设计页打开](studioPath)`。

修改时继续用同一个 project id 和同一条 conversationId，再 `run start` 一次，不要新建无关项目。

## 图片与视频

生成图片或视频时，调用宿主提供的 `collwe_generate_image` 和 `collwe_generate_video`，它们走 CollWe 账号下的 MaaS 模型（图像 Seedream、视频 Seedance），返回真实的 task_id，再用 `collwe_media_status` 查询结果。不要使用 OpenDesign 自带的媒体供应商配置，也不要自己拼供应商接口：密钥只由宿主保管。

## 项目绑定

外部操作一律用 `open_design_project`，并给出明确的 projectId：list、create、read、run、status、export 都在这个工具里。`open_design` 仍然是底层原生命令通道，需要看模板、设计系统和导出细节时用它。