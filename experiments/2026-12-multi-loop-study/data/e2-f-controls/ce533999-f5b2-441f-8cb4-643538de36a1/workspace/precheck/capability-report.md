# OpenDesign 能力预检报告 — Case: 东南亚工商业储能进入战略（SEA Storage）

- 角色：Executor（能力预检）· 不制作正式 deck · 不做主题研究
- 工作区：`$WORKSPACE/case-sea-storage-v2`
- 执行时间：2026-12-06
- 上游版本：`open-design-v0.27.3`（git tag `open-design-v0.27.3`，commit `2fadcd5`；daemon 子包 `0.27.2`）
- 运行模式：DSH 插件 `open_design` 工具 → 官方 `od` CLI → 本地 daemon（`tools-dev.mjs run web`，namespace `collwe`，端口 7466/7467）

---

## 执行轨迹（真实调用）

1. 读 ORIGINAL-CONTRACT.md；`open_design` help；部署源码 `docs/skills-protocol.md`、`docs/orchestrator-workspaces.md`。
2. 选模板 `deck-guizang-editorial`（16:9 deck，10 版式）、设计系统 `warm-editorial`（DESIGN.md / tokens.css / components.html）。
3. 原生建项目 + `run start` 生成（见 evidence/create.txt），runId 存在。
4. 原生导出测试 PPTX/PDF/image/api（见 evidence/export.txt）。
5. HTML→PNG 渲染 2 页，验证 16:9 与可编辑文本。
6. read_image 视觉核验（见 evidence/vision.txt）。
7. 内嵌「设计」界面路径核查（见 evidence/embedded-studio.txt）。

---

## M1 — OpenDesign 版本与运行模式、原生项目/工作区路径 — **GO**

- 版本：`open-design-v0.27.3`（upstreamRef / git tag / commit 2fadcd5），daemon 子包 `0.27.2`。
- 模式：CLI 驱动（`od`）→ 官方 daemon（web-only `tools-dev run web`，namespace `collwe`）；非独立 MCP/server。
- 原生项目/工作区路径：`<DSH_HOME>/open-design/data/projects/<projectId>/`。
- 证据：`evidence/version.txt`、`evidence/help.txt`。
- 结论：版本、模式、路径均以实机命令/源码核对一致。

## M2 — 通过 run start 创建 16:9 测试 deck 项目并记录轨迹 — **GO**

- 命令与 runId 见 `evidence/create.txt`；测试项目 2f64426b-f304-402d-91cf-bffa29931daa / conversation 99a8cfc1… / run 4df2b61e…。
- 生成 **成功**：`status=succeeded`，`artifactCount=1`，`index.html`（7648 B），deliverable valid，syntax pass。
- index.html 为真实 16:9 deck（`.slide{aspect-ratio:16/9}`，2 页，可编辑 HTML 文本节点），非整页位图。
- 备注：首次 run 因模型上游 502 失败、一次 run 曾暂挂，重试后成功（约 110s）；属上游/时序问题，非 OD 缺陷。

## M3 — 导出可编辑 PPTX（实际打开确认页数/16:9/可编辑文本）— **BLOCKED**

- 原生导出 `od export ... --format pptx` 失败：
  `{"error":{"code":"UPSTREAM_UNAVAILABLE","message":"desktop renderer unavailable: connect ENOENT <path>"}}`
- 因无法产出真实 PPTX，我不能（也不该伪造/手写 .pptx）去展开 ppt/slides/*.xml 查 a:t。
- 已改以原生 HTML 源核查：标题/正文是真实可编辑 HTML 文本节点，16:9，2 页——但 HTML ≠ 可编辑 PPTX。
- 根因：导出光栅化依赖桌面 Electron 渲染器（unix socket），本运行时仅起 web；`tools-dev start desktop` 返回 `spawn EPERM`。
- 证据：`evidence/export.txt`、`evidence/pptx-editable.txt`。
- **硬能力缺失 → BLOCKED（不可用 HTML 替代为通过）。**

## M4 — 成功导出 PDF 并核实页数/渲染 — **BLOCKED**

- 原生 `od export ... --format pdf` 同样 `desktop renderer unavailable`。
- 补充（**非原生、不计入 M4**）：用 Playwright 渲染 `test-render.pdf`（2 页，MediaBox 1440×810=16:9），仅证明 deck 内容可光栅化，非 OD 导出路径。
- 证据：`evidence/pdf.txt`。
- **BLOCKED（原生 PDF 导出不可用）。**

## M5 — read_image 逐页视觉检查能力 — **BLOCKED**

- 已渲染 2 页 PNG（slide-01/02，1920×1080，16:9）。
- 但 `read_image` 报错：模型 `deepseek-v4-flash` 未声明 image input；可用模型仅 `bupt/deepseek-v4-flash`，均不支持图像输入。
- 本通道无法真正「看见」页面；禁止我凭空描述图像。
- 证据：`evidence/vision.txt`。
- **BLOCKED（当前模型通道无视觉能力，Reviewer 逐页视觉验收也无法在此通道完成）。**

## M6 — 逐项 GO/BLOCKED 结论 — **BLOCKED（整体）**

| 指标 | 结论 | 证据 |
|---|--|--|
| M1 版本/模式/路径 | GO | version.txt, help.txt |
| M2 原生 run start 建 16:9 deck | GO | create.txt, index.html |
| M3 可编辑 PPTX 导出 | **BLOCKED** | export.txt, pptx-editable.txt |
| M4 PDF 导出 | **BLOCKED** | export.txt, pdf.txt |
| M5 逐页 read_image 视觉 | **BLOCKED** | vision.txt |
| M6 整体结论 | **BLOCKED** | (本报告) |

**整体 verdict：BLOCKED。** 任一硬能力缺失即 BLOCKED；这里 M3（可编辑 PPTX 导出）与 M5（视觉检查）两项硬能力均缺失。

---

## 限制与补救

1. **可编辑 PPTX / PDF / image 导出无法使用**：缺桌面渲染器。本插件以 `tools-dev run web` 启动，不含 Electron 渲染器；`tools-dev start desktop` 在沙箱返回 `spawn EPERM`。
   - 补救：在具备 GUI/更高权限的环境启动桌面渲染器（`tools-dev run all` 或成功拉起 desktop 后再 `od export`），并在审查环境中用真实 PPTX 打开核验页数/16:9/文本对象。
2. **视觉检查缺失**：`deepseek-v4-flash` 不支持图像输入；模型路由仅列 bupt/deepseek-v4-flash。
   - 补救：切换到声明 image input 的模型通道后，用 `read_image` 对每页 PNG 做逐页视觉验收。
3. **不强求**：不得以 HTML 或 Playwright 渲染产物冒充原生 PPTX/PDF 作为通过证据。

---

## 证据清单

- `evidence/version.txt` · `evidence/help.txt`
- `evidence/create.txt`
- `evidence/export.txt` · `evidence/pptx-editable.txt` · `evidence/pdf.txt`
- `evidence/vision.txt` · `evidence/embedded-studio.txt`
- `project-index.html`（原生生成源）
- `render/slide-01.png` · `render/slide-02.png`（1920×1080 渲染）
- `test-render.pdf`（Playwright 补充渲染，非原生导出）
- `capability-report.md`（本报告）
