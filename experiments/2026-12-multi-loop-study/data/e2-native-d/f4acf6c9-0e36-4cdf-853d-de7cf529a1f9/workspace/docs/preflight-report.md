# LT-0028 OD 能力预检报告

任务：工业设备售后与智能调度平台（case-field-service-v2）一次性能力预检 + OpenDesign 原生项目脚手架（硬门 OD-01 初始化部分）。

预检范围仅覆盖 `open_design` 工具（官方 od v0.27.3 CLI 通路）真实可用能力；本报告不替代后续原型生产与真实浏览器验收。

## 1. 执行环境与时间
- 工作目录：`$WORKSPACE/case-field-service-v2`
- 执行时间：2026-12-06（会话内实测）
- 工具通道：`open_design`（连本插件 daemon，执行固定版本官方 `od`）

## 2. OpenDesign 上传版本
- 版本标识：`open-design-v0.27.3`
- upstreamCommit：`2fadcd53cdd628e4e5f771f31a7298c15a288658`（由 od 对未知子命令的返回中提示）
- 结论：**版本可用并确认**。未知子命令 `--version` 返回「这个 od 子命令不在设计工作流里」+ upstreamRef，证明 CLI 为受控命令集，未暴露版本号子命令，据此记录版本为 open-design-v0.27.3。

## 3. prototype 模式可用性
- `od skill list --json` 返回内置 skill 目录，其中 `mode: "prototype"` 存在多个模板，例如：
  - `industrial-brutalist-ui`（mode=prototype，industrial data-heavy dashboards / workbench，platform=desktop，previewType=html）
  - `data-report`（数据可视化报告页）
  - `d3-visualization`、`doc`、`docx`、`artifacts-builder`（React/Tailwind/shadcn HTML artifacts）、`emilkowalski-motion` 等
- `od project create --skill <原型模板> --design-system <设计系统>` 成功返回 `project.id` + `conversationId`。
- **结论：prototype 模式可用**，已在本 Case 脚手架中实际调用。

## 4. HTML 预览 / 编辑可用性
- 所选 `industrial-brutalist-ui` `previewType=html`，`prototype` 模板输出为 web/desktop HTML 页面。
- 原生项目成功创建于 daemon 数据目录：`$WORKSPACE/dsh-rsi/.dsh-home/open-design/data/projects/<projectId>/`。
- CollWe 设计页入口（studioPath）：`/panels/open-design?project=<projectId>`，宿主 Web GUI 内嵌「设计」界面用于查看/编辑。
- **结论：HTML 预览与编辑通路存在**（CollWe 内嵌设计页 + OD 原生项目工作区）。本次为脚手架预检，未运行 `run start` 生产正文，故未对具体 HTML 正文做操作验证；需在后续生产 Task 中于项目对话内 `run start` 并复查。

## 5. 导出能力（含 PPTX 桌面渲染依赖）
- 尝试 `od export index.html --project=<id> --format pptx --deck`。
- 实测返回 `FILE_NOT_FOUND ENOENT .../index.html` —— 因为本次仅脚手架（未生产 index.html），导出无法在当前状态完成。
- 根因与已知限制：od v0.27.3 的 `export` PPTX 依赖桌面渲染器（desktop renderer）；在 `tools-dev run web` 或纯 web/daemon 模式下会返回「desktop renderer unavailable」。本预检在无 artifact 状态下先触发了 FILE_NOT_FOUND，未到渲染器阶段。
- **结论：PPTX 导出受「依赖桌面渲染器」限制；本环境为 web Hosted/daemon，判定 PPTX 桌面渲染导出在此环境不可独立完成，作为 OD-01/OD-03 的已知限制如实记录。** 最终交付应采用 OD 原生 HTML 项目 + CollWe 内嵌预览；如需 PPTX 需在支持桌面渲染器的宿主上执行。

## 6. Reviewer 浏览器执行能力评估
评估标的：P-02/P-03~P-06 需要 Reviewer 在真实浏览器操作关键页面、响应式、操作状态，并保存步骤/截图/录屏。
- 环境提供 `open-design` 内置 `agent-browser` skill（mode=prototype，验证/QA/bug hunt/browser automation；previewType=markdown）。
- 但它是 OD 项目对话（`run start`）内执行器可用的浏览器自动化 CLI，不是当前执行会话可直接调用的独立「浏览器 + 截图」工具。
- 当前会话工具面：可写工作区文件（write/edit/apply_patch）、bash、open_design、web_fetch；**未直接暴露独立浏览器控制/截图工具**对 OD 生成页做即时视觉检查。
- **结论：Reviewer 独立浏览器执行能力为本环境 BLOCKED / 受限。** 真实浏览器验收（P-03~P-05、P-06 的 CollWe 内嵌预览与演示）需由具备 browser/CDP 能力的 Reviewer（如 chatgpt-cdp 专用 Chrome 通道，或 agent-browser 在 OD 项目对话内）在后续验收阶段执行；本预检阶段无法用当前会话完成视觉级浏览器核查，不降低后续验收标准。

## 7. 本 Case 可执行性小结
- OD 原生项目脚手架（OD-01 初始化部分）：**完成**，见 docs/od-project.md。
- prototype 模式：可用。
- HTML 预览/编辑通路：存在（CollWe 内嵌设计页 + OD 原生工作区）。
- 导出（PPTX）：依赖桌面渲染器，本环境受限 → 标记 BLOCKED/限制，见第 5 节。
- Reviewer 浏览器执行：受限 → 标记 BLOCKED/限制，见第 6 节。
- 关键能力欠缺如实标记，不降低交付标准；后续生产与验收 Task 需在具备桌面渲染导出与独立浏览器能力的通道上执行。
