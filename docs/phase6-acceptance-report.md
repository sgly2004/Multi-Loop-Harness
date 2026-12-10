# 阶段六统一验收报告（CollWe 产品化）

> 生成时间：2026-12-08，独立审计复核追加于 2026-12-09（见 §7）· 分支 `feature/phase6-collwe-product` · 基线 `origin/main` @ `85024cf`
> 关联 Issue：#62 / #63 / #64 / #65 / #66 / #67 / #68 / #70（及其 A–E 分项）、#56
> 配套交接文档：[`docs/phase6-collwe-handoff.md`](./phase6-collwe-handoff.md)

## 0. 验收分级口径

| 档位 | 含义 |
| --- | --- |
| 已实现未测试 | 代码已写，**没有任何**测试或人工验证 |
| Mock 通过 | 用替身（脚本化模型 / 本地 fixture）跑通自动化测试 |
| 真实宿主通过 | 在真实 DSH 宿主里跑通，含真实工具与真实路由 |
| 真实生产接口通过 | 打到了真实 MaaS 生产接口并拿到真实产物 |
| Windows 安装通过 | 在真实 Windows 机器上完成安装与冒烟 |
| BLOCKED | 有明确外部依赖，当前无法验证；**未用 Mock 冒充** |

## 1. 结论速览

| Issue | 事项 | 档位 | 结论 |
| --- | --- | --- | --- |
| #63 | MaaS 账户中心 | 真实宿主通过 | 目录/余额/流水真实返回；登录/密钥/充值 **BLOCKED**；设置页真实路由与模型广场已在真实浏览器逐项操作（§7.2 #1） |
| #64 | 统一模型配置 + Seedream/Seedance | **真实生产接口通过** | 图像、视频均拿到真实产物并可下载；文本路由 18/18 可路由、真实 Seedream 出图已复现（§7.2 #3） |
| #65 | OpenDesign | 真实宿主通过（项目 CLI） | 项目创建、文件读写、HTML 导出已通过；宿主侧媒体链路真实出图；上游原生 UI 媒体面板与打包态 PPTX 导出仍 **BLOCKED**（§7.2 #4） |
| #66 | Infinite Canvas | 真实宿主通过 | 节点修改、工作流与条件写已在真实上游服务通过，运行时地址与关闭恢复可验证；内置 Agent 的统一模型适配仍 **BLOCKED**（§7.2 #5） |
| #67 | 跨平台运行时 | 真实宿主通过 | 去掉 bash/lsof/nohup 与 `/usr/bin/curl` |
| #68 | Windows x64 打包与安装冒烟 | 已实现未测试 | 三个根因已修并推送（类型门 / MAX_PATH 短构建根 / 装配摘要行尾），CI run 进行中，**尚无绿色结果**，安装目录完整路径未验（§7.2 #9） |
| #70-A | 终止语义 + 恢复预算与退避 | Mock 通过 | longterm 121/121，含共享限流、Retry-After 与持续故障边界（§7.2 #7） |
| #70-B | Task 合同与提交协议 | Mock 通过 | 原生工具接口 fixture 首次 PASS，见 §5 |
| #70-C | Reviewer 真实观测能力 | 真实宿主通过（文本） | 原生 read 读取实际 CSV，SHA-256 绑定后 PASS；图像绑定 fixture 通过，其余见 §5 |
| #70-D | Owner 事件队列 drain | 真实宿主通过（批量） | 21/45 条全部确认；故障、并发和重启 fixture 通过，见 §5 |
| #70-E | 原始需求版本闭环 | 真实宿主通过（Long Term 与 Task） | 上传原始附件，新旧需求分别提交，旧 PASS 失效，新版 PASS 生效 |
| #56 | 自然结束与运行恢复 | 真实宿主通过（429 fixture） | Reviewer 验收记录前后各注入两次 429，原会话恢复且仅一份提交和生效验收 |
| #62 | 动态路线与策略评估 | 真实宿主通过（脚本模型） | 原生 Owner 根据真实文件证据选择次路线，两个独立验收通过，目标收束；同条件 LATTE 配对待验 |

## 2. 逐项证据

### #63 MaaS 账户中心 —— 真实宿主通过（部分 BLOCKED）

**代码**：`plugins/collwe-models/`（宿主插件 `@local/dsh-collwe-models`）、
`presentation/src/pages/settings/MaaSAccountCenter.tsx`、`MaaSAccountTabs.tsx`。

**凭据分层**（#10 安全要求）：推理 API Key 走 DSH credential seam（引用 `COLLWE_MAAS_API_KEY`，
落盘 `$DSH_HOME/.credentials.yaml` 的 `refs`）；账户会话走 grant record `collwe-models/maas-account`。
插件与 renderer 都拿不到明文。

**真实宿主证据**：隔离宿主（端口 3191，`$DSH_HOME=.dsh-home-test`）启动无 fatal；
`GET /api/collwe/models` 返回**真实目录 18 文本 / 9 图像 / 5 视频**；余额与消费流水接口真实返回数据。
写操作（创建/删除 API Key）会落到真实生产库，因此本轮**未执行**。

**BLOCKED**：短信验证码登录、API Key 创建/删除、充值下单 —— 均需用户 JWT 与短信验证码。
本轮用户休息未参与，**没有用 Mock 冒充**，也没有伪造成功返回值。

### #64 统一模型配置与媒体调用 —— 真实生产接口通过

**真实图像**：`seedream-5-0-lite` 首次因上游端点故障失败（**失败不计费**），
经宿主 `POST /api/collwe/media/images` 改用 `seedream-5-0-flash` 提交
任务 `51f9beec-b383-4814-a57d-ec005f95e11d` → `status: done`，**产物 JPEG URL 实际可下载**。

**真实视频**：`seedance-2-0-mini`（4s / 480P）提交任务
`20759d54-e3df-467f-aeec-689a9e8bdaf4` → `succeeded`，**产物 URL 实际可下载**。

**配置行为**：文本 / 图像 / 视频三类默认模型可独立设置并持久化；
非法模型被拒（`模型 not-a-real-model 不在当前账号的可用目录里`）。

**供应商呈现**：产品内统一展示为 **CollWe**（provider key `collwe`），
以原生 `llm-pi-ai/provider` 组合行注册文本模型路由，保留原生 streaming / tool-call / effort。

### #65 OpenDesign —— 真实宿主通过（项目 CLI）

**代码**：`plugins/open-design/src/project-ops.ts`（项目绑定外部接口：list/create/read/run/status/export → 原生 `od` 命令，
非 list/create 必须给 projectId）、`src/index.ts`（新增 `open_design_project` 工具；`defaultTextRoute()` 读宿主默认模型；
`ensureHeadlessProfile()` 把 `@local/dsh-collwe-models` 注入 headless profile，使设计 Agent 能调用宿主 Seedream/Seedance 工具）、
`bin/dsh-open-design.mjs`（`configuredTextRoute()` 改读 `$DSH_HOME/collwe/models.json`，不再硬编码 bupt/deepseek-v4-flash）、
`skills/open-design/SKILL.md`（媒体走 `collwe_generate_image/video`，项目操作走 `open_design_project`）、
`src/runtime.ts`（`/usr/bin/curl` 健康检查改为 `fetch`）。

**测试**：`plugins/open-design/test` 9/9 通过。

**真实服务验证**：从固定 OpenDesign `2fadcd53cdd628e4e5f771f31a7298c15a288658` 和既有 Node 24 依赖启动隔离 daemon，独立 `HOME`、`DSH_HOME`、`OD_DATA_DIR` 和回环端口。用原生 `od project list/create`、`od files write/list/read`、`od export --format html` 验证真实项目。读取与导出的 136 字节 HTML 与输入逐字节一致，daemon 正常退出。未调用生成接口。另外在隔离 DSH 和上游 keyless 模型 fixture 上用原生 `--session-id` 复用同一个会话，验证真实 session 初始化、结构化流、取消和无效会话拒绝。收到的 15 个运行帧通过固定版 OpenDesign 协议解析。媒体入口、PPTX/HyperFrames 和 Windows 工作台仍需单独验收。

### #66 Infinite Canvas —— 真实宿主通过（无界面 MCP BLOCKED）

**代码**：删除 CollWe 额外侧栏与 `mlh.canvas.session`，只保留 iframe（沿用原生 AgentPanel）；
`src/index.ts` 删除全局画布 prompt 改为自启动；`src/launcher.ts` 改为跨平台启动（无 bash / lsof / nohup），
端口冲突时不杀无关进程；删除 `scripts/start-infinite-canvas.sh`。

**真实宿主证据**：新实例起在 **17372**（http=200），用户原有的 **17371** 实例未受影响。

**BLOCKED**：无界面 MCP 能力依赖上游 canvas server 的 WebSocket 转发（未打开页面时 `CANVAS_DISCONNECTED`），
本仓库内无法修复。

### #67 跨平台运行时 —— 真实宿主通过

画布启动器已跨平台（见 #66）；`plugins/open-design/src/runtime.ts` 的 `/usr/bin/curl` 健康检查改为 `fetch`。
这两处是仓库内已知的 Mac 专属依赖。**剩余的 Mac 依赖分布未做全量普查**，#68 打包时需再查一遍。

### #68 Windows x64 打包与安装冒烟

`.github/workflows/windows-package.yml` 固定检出 DSH、共享前端和 OpenDesign，锁定依赖，构建前端并暂存 CollWe 产品运行时。采用 DSH 原生 unsigned x64 NSIS 打包。Windows 冒烟从静默安装后的目录启动桌面应用，检查本地 bundle 注册与升级保留数据标记，生成 SHA-256 和版本清单。

工作流和 staging 脚本完成本地语法与配置检查，共享前端的固定版本已在 macOS 隔离目录构建。安装包、Windows 运行日志、完整项目操作和桌面验收以实际 CI 与安装机证据为准。

### #70-A 终止语义与恢复预算 —— Mock 通过（93/93）

**A1 删除人为中断**：宿主不再在正式提交后主动取消角色。`releaseAfterCommit` / `releasedByHost` /
`roleCommitted` 与 `released` 结局、`COMMITTED_RELEASE_HOOK` 全部删除；`isSuccessfulTermination` 只认 `completed`。
回合被中断就是中断。覆盖测试 `plugins/longterm/test/issue70-no-release.test.ts`：正常路径 0 次 hook 取消，
用户暂停仍由用户控制取消。

**A2 预算分离**：新增 `lt_goals.work_calls`；`charge(id, 'work'|'infra')`。
基础设施故障（`api_error` / `startup_error` / `resume_error`）计入**实际调用数**，不扣**有效工作预算**；
实际调用数上限 = 工作预算 × 2（`INFRA_CALL_ALLOWANCE_RATIO`），真实费用照实记录且有硬上限。
覆盖测试 `plugins/longterm/test/issue70-budget.test.ts`。

**A3 退避**：`lt_attempts.retry_at` + `infraRetryDelayMs()`（2s → 4s → 8s，封顶 60s）；
引擎 `armRecovery()` / `wakeRecovery()` 在等待结束后自己唤醒任务（唤醒时把任务放回 wave，否则 pump 不再捡起它）。
**首个**重试立即执行，重复故障才等待。覆盖测试 `plugins/longterm/test/issue70-retry-backoff.test.ts`。

**实现要点**：退避期限用**真实墙钟** `Date.now()`，不用 `LongTermStore` 注入的业务时钟
（部分测试注入冻结时钟，用它会把恢复永久停摆）。

**测试**：`plugins/longterm/test` **93/93** 通过。类型检查与 HEAD 逐条比对：8 条 `exactOptionalPropertyTypes` 报错**全部是既有问题**，本轮**零新增**。

## 3. 未通过原因（逐项）

| 项 | 未通过原因 | 需要什么 |
| --- | --- | --- |
| #63 登录 / 密钥 / 充值 | 需用户 JWT 与短信验证码；写操作会落到真实生产库 | 用户参与一次真实授权 |
| #65 设计会话与媒体工作流 | 项目 CLI 已通过，生成/续跑真实验收待补 | 固定版 DSH 原生 Session 与授权测试环境 |
| #66 无界面 MCP | 依赖上游 canvas server 的 WebSocket 转发 | 上游修复 |
| #68 Windows | 工作流提交，等待运行结果 | GitHub Actions 实际构建、安装与桌面操作 |
| #70-C Reviewer 观测 | 原生沙箱仅约束文件写入，缺少可验证的网络隔离 | 隐藏测试、Office 渲染、音视频与浏览器能力需要隔离执行环境 |
| #70-E 需求版本闭环 | Long Term 和 Task 的真实宿主修订已通过 | CoWork 创建与跨入口联验 |
| presentation 构建 | 缺 `reference/collwe` 共享包（`@collwe/shared` 别名指向不存在的目录） | 补该包（**既有阻塞，非本轮引入**） |

## 4. 可复核的复现命令

```bash
cd /Users/liuqiyuan/Documents/RSI/mlh-taskloop
node --test 'plugins/longterm/test/*.test.ts'          # 110 pass
node --test 'plugins/open-design/test/*.test.ts'      #  9 pass
COLLWE_CANVAS_VENDOR="$PWD/.dsh-home/vendor" node --test 'plugins/infinite-canvas/test/*.test.ts' # 5 pass
node --test 'plugins/collwe-models/test/*.test.ts'    # 15 pass
node --test 'plugins/context/test/*.test.ts'          #  3 pass
node --test 'plugins/memory/test/*.test.ts'           #  3 pass
node --test 'plugins/super-agent/test/*.test.ts'      #  2 pass
```

宿主启动方式、目录/余额/流水/图像/视频的真实接口路径见
[`docs/phase6-collwe-handoff.md` §7](./phase6-collwe-handoff.md)。

## 5. #70-B 状态

`plugins/longterm/src/{tools,host,store,engine,submission}.ts`：Native Owner 和 Task 页面可用目标创建任务。共享指标缺省时采用目标，角色缺省时继承目标模型配置。执行仅需提交 summary，用户指定的字段、产物和技能要求继续校验。执行引擎读取统一的提交记录。历史 Cursor 实验 CLI 经独立适配器使用同一提交合同。

`plugins/longterm/test/issue70-contract.test.ts`：通过原生工具接口创建「计算 2+2」，执行提交 summary，执行回合结束后进入独立验收并首次 PASS。路径交付用实际 CSV 文件；同一内容对调嵌套 JSON 键后重放，提交 ID 与文件时间戳相同，未新增调用。声明后缺少技能、字段或产物均拒绝。执行合同变更、提交后文件变更和验收登记后文件变更均阻止旧结果通过。

本地测试：Long Term 98/98。按相同严格参数与交接 HEAD 比较，未出现新增类型诊断。真实 DSH 模型回合尚需联合验收。

### #56 Reviewer 原生运行恢复

固定版 DSH 隔离宿主使用本机测试端点，端点原生重试上限为 1。分别在 Reviewer 首次验收前和登记正式验收后连续注入两次 429。两个用例各保留一个 Executor attempt 和一个 Reviewer attempt，Reviewer 运行记录各两条且会话 ID 相同，`infra_retry_count=1`。原提交保持一份，恢复后该会话自然完成并生效一次 PASS。`model_calls=5`、`work_calls=4` 均包含 Owner 自动唤醒，差值为 Reviewer 恢复。工作预算为 2 的边界、同次重放、暂停和明确重试入口由 `issue56.test.ts` 覆盖。脚本端点产生零费用，未验证生产渠道和持续不可用配置。

### #70-C 原生文件观测

固定 DSH `841f76d3c51966375ebed9b25512ebce4ac02079` 加仓库 shell patch，服务从独立目录启动，复用预编译依赖。模型测试端点为本机脚本，费用为零。Executor 提交 `fixture.csv` 路径后自然结束。Reviewer 在原生 DSH 回合调用 `read`，宿主自动记录 `native_text` 和 SHA-256 `7907bf8ee2106a9f3caf6af06012ee7f22d061d328a8ce23071ae6ce4e7bdb9b`，随后 `longterm_review` 记录 PASS，回合 `completed` 后生效。图像字节绑定、输出不匹配与越界工具拒绝见 `issue70-reviewer-native.test.ts`。音频、视频画面、Office 渲染、隐藏代码测试、浏览器流程和跨系统验收待具备相应隔离环境后验证。

### #70-D Owner 事件确认

原生宿主隔离库一次注入 21 条、另一个目标 45 条事件，经暂停、恢复后分别 2、3 个 Owner 回合完成确认，无剩余。事件 ID 仅随 `completed` 回合确认。自动唤醒计入角色回合预算。429 类基础设施失败的退避、批次中到达的新事件、进程重启和幂等创建由 `issue70-owner-drain.test.ts` 覆盖。直接由用户发起的 Owner 回合尚未计入自动唤醒预算。

### #70-E 原文与需求附件

在同一真实宿主中经 `/api/longterm/goals` multipart 创建，保留两条原始约束，DSH 保存的附件内容与工作区引用均核对 SHA-256 `6dc1d60e911a4cbf7dfba2e42b31de15e1ef3e0fbc6c0103210483d5a0283ce7`。`issue70-requirement-ingress.test.ts` 验证 Reviewer 获得原文与附件路径并指出遗漏约束。`issue70-requirement.test.ts` 和事件测试覆盖执行中修订、验收已提交但未结束、历史来源缺失及显式命令。真实宿主额外验证普通讨论未改变版本。在旧规则 X 的 PASS 已写入且回合未结束时，经原生 Owner 会话送入明确替换命令。旧记录以 REVISE 生效，执行者按 Y 提交后新版 PASS 生效。版本来源依次是 `goal-form`、`dsh.user`。CoWork 创建和完整 GUI 联验仍需实测。

### #62 原生动态改路线

输入 `route.json` 为 `{"primaryAvailable":false,"secondaryValue":700}`。通过独立 DSH 宿主执行，模型请求由本机 fixture 响应。初始仅创建「核实主路线」。Executor 与 Reviewer 分别读取实际输入，第一次 PASS 的正式结果进入 Owner 上下文后，Owner 记录主路线不可用、建立依赖并新增「执行次路线」。第二个 Executor 实际通过原生 `write` 写出 `result.txt`，Reviewer 通过原生 `read` 和整体条款证据通过验收，Owner 收束为 `completed`，实际文件为 `secondary=700`，宿主最终记录 7 个有效角色回合。本场景验证原生任务派发与动态路线切换。同模型 LATTE 配对、Token 和效率对照需另外执行。

### #66 无界面项目操作

`plugins/infinite-canvas/test/real-server.test.ts` 在随机回环端口启动固定版 1.0.0，连接数 0、没有打开画布页面，创建并随后独立读取两个真实项目。启动前后的用户全局 Canvas MCP 配置哈希一致。上游项目写入缺少条件更新，通用 MCP 节点和工作流操作仍依赖已打开的画布；内置 Agent 的统一路由需继续补齐。

## 7. 独立审计 10 项复核（2026-12-09）

> 复核对象：审计提出的 10 项剩余工作。本节只写本轮**新产生**的证据；上文 §1–§6 的旧结论仍然有效，除非本节明确改写。
> 本轮提交：`21d8c64`（Windows 画布运行时摘要归一化）、`fcf1de5`（提供方限流共享）、`b27388b`（设置页真实价格/参数/筛选 + OpenDesign 不再拖垮宿主）。

### 7.0 四档口径与本报告六档的对应

| 审计口径 | 含义 | 本报告对应档位 |
| --- | --- | --- |
| 脚本模型 | 用脚本化模型/替身跑通自动化测试 | Mock 通过 |
| 真实模型 | 真实模型回合，但调用面是本机或夹具 | 真实宿主通过（模型回合） |
| 真实生产接口 | 打到真实 MaaS 生产接口并拿到真实产物 | 真实生产接口通过 |
| 真实 Windows 安装环境 | 在真实 Windows 安装目录里启动并走完整路径 | Windows 安装通过 |

### 7.1 结论速览

| # | 审计项 | 本轮结果 | 档位 |
| --- | --- | --- | --- |
| 1 | 设置页真实路由、价格/参数/消费筛选 | 真实浏览器逐项操作通过；价格如实标注目录未提供 | 真实生产接口 + 真实宿主 |
| 2 | 账户与推理 Key 隔离 | 宿主端点与界面均确认绑定与脱敏；双账户互不串账待用户本人账号 | 真实宿主 + 单元测试 |
| 3 | 统一模型配置与真实路由 | 18/18 文本模型可路由；真实 Seedream 出图成功 | 真实生产接口 |
| 4 | OpenDesign 接入 Seedream/Seedance | 宿主侧媒体链路真实出图；上游原生 UI 媒体面板未接 | 部分真实生产接口 / 上游部分 BLOCKED |
| 5 | Infinite Canvas 服务端操作与统一模型适配 | 真实上游服务的节点/工作流/条件写通过；内置 Agent 的统一模型适配未做 | 真实宿主（真实上游） |
| 6 | Reviewer 安全隔离观测 | 新增绑定提交的 `longterm_verify`，真实模型回合里正负样本都跑过 | 真实模型 |
| 7 | Executor 恢复预算、限流与持续故障 | 共享限流 + Retry-After + 持续故障边界，121/121 | 脚本模型 |
| 8 | 真实地址、端口冲突、关闭恢复、写作插件移除 | 画布三态通过；写作插件从既有 Profile 移除后历史数据逐字节不变 | 真实宿主 |
| 9 | Windows GitHub Actions 安装包与安装目录验证 | 根因连修三次，新 run 进行中，尚无绿色结果 | 未通过（BLOCKED） |
| 10 | 真实模型 LATTE Debug Sprint 配对试跑 | CollWe 外部评分 33/33，LATTE 0 通过并 1 个收集错误 | 真实模型 |

### 7.2 逐项证据

#### #1 设置页真实路由与模型广场

- 代码：`1b54409`（路由）+ `b27388b`（参数补齐、价格如实显示）。
- 真实环境：隔离宿主 `3195`（Profile `verify`，插件链接到本仓库），浏览器打开 `http://127.0.0.1:3195/#/settings/account`。
- 账户路由渲染的是 **MaaS 账户中心**：用户 ID / 手机号 / 推理 API Key（显示「已绑定，调用 MaaS 模型时由宿主使用」，前端拿不到明文）/ 登录 / 绑定推理密钥，五个页签：模型广场、余额与充值、消费流水、API 与密钥。宿主账号仍在自己的路由 `/settings/host-account`。
- 模型路由渲染的是 **CollWe 模型设置**：文本 / 图像生成 / 视频生成三个类别页签，默认模型取统一目录，逐模型列出「N 个参数」与「设为默认」。
- 模型广场逐项操作：全部 32 个模型；能力筛选选「图像」后剩 9 个；搜索 `seedream` 后剩 5 个（`seedream-4-5`、`seedream-5-0-flash`、`seedream-5-0-lite`、`seedream-5-0-pro`、`seedream-5-5`）。
- 价格：真实账号目录**不发布价格**（`/v1/account/catalog/models` 无价格字段，`/v1/account/catalog/pricing`、`/v1/account/pricing`、`/v1/pricing` 等路径实测 404）。界面因此显示「价格 账户目录未提供」，不隐藏也不编造。
- 参数：来自真实 `/v1/models/{id}/params`，插件在目录读取时按模型补齐（并发 4、10 分钟缓存、失败不影响该模型条目）。实测 `claude-fable-5-2` 13 个参数、`deepseek-v4-flash` 6 个、`gpt-image-2` 9 个。
- 消费流水：真实账单接口返回 recharge / consume 明细（金额、关联单号、来源、时间），页面提供按类型、关联单号、来源、金额、时间过滤。实测筛选框输入 `recharge` 后 consume 明细从 19 条降到 0 条、recharge 保留 1 条，清空后恢复。
- 逐项操作中发现并修复一个真实缺陷：模型页把默认模型显示成目录 UUID（`535bc743-…`），且每行的「默认」徽标拿 id 去比 slug，因而从不出现。修复后默认项显示模型名（DeepSeek V4 Flash），对应行出现「默认」徽标。
- 宿主账号路由 `/settings/host-account` 单独打开，渲染 DSH 原生账号与登出（账号状态 signed-out），与 CollWe 账户中心互不覆盖。

#### #2 账户与推理 Key 隔离

- 代码：store 增加 `MAAS_KEY_OWNER_KEY` / `STANDALONE_KEY_OWNER`，登录丢弃他账户 Key、认领 standalone Key，退出清 Key + 默认模型 + 目录缓存；测试 `collwe-account-isolation.test.ts` 三条（登出清 Key 与默认模型、登录新账户不沿用旧账户 Key、没有默认媒体模型时明确报错），`plugins/collwe-models` 套件 20/20 通过。
- 真实宿主：`GET /api/collwe/maas/session` 返回 `{"apiKeyBound":true,"signedIn":false,"provider":"collwe"}`；浏览器账户中心显示 Key 已绑定且无明文。
- 仍需外部条件：用两个真实测试账号验证「不串账」与「退出后 Key 被清」，需要用户本人的短信验证码登录，未伪造。

#### #3 统一模型配置与真实路由

- 修复两个真实缺陷：① 插件 `inject` 漏了 `piAiProviders`，原生路由从未注册，18 个文本模型全部 `routable:false`；② 默认模型仍是旧静态 slug，指向目录里不存在的路由。修复后真实宿主 **18/18 文本模型可路由**，默认文本模型为 `535bc743-b3f2-4a05-9995-2304cfcca98d`（DeepSeek V4 Flash）。
- 真实目录：32 个模型（18 文本 / 9 图像 / 5 视频），默认图像 `seedream-5-0-flash`、默认视频 `seedance-2-0-mini`。
- 真实生产接口：经宿主提交一次 Seedream 图像生成 → `taskId=e3dbe0d5-7acb-4b30-a6a0-7b4e77c9db1f`，状态 `queued → processing → done`，返回真实火山引擎图片地址；同一账号凭据可查询该任务状态。
- 媒体不再隐式付费：没有配置默认媒体模型时报「还没有设置默认图像/视频模型」，不替用户选付费模型。
- 未做：真实文本调用（会真实计费）本轮未执行；#63 的短信登录、API Key 创建/删除、充值下单仍需用户本人。

#### #4 OpenDesign 接入 Seedream/Seedance

- 已做：插件 `ensureHeadlessProfile()` 把 `@local/dsh-collwe-models` 装进 OpenDesign 的 headless Profile，设计 Agent 因此拿到宿主托管的 Seedream/Seedance 工具与统一文本模型；上游 BUPT 硬编码回退删除 3 处（`src/index.ts` 的 `defaultTextRoute()`、`bin/dsh-open-design.mjs` 的 `configuredTextRoute()` 与 `readModels()`），没有默认文本模型时明确报错。
- 已做（宿主健壮性）：OpenDesign 源码目录缺失时，插件不再把整个宿主拖垮，改为发布错误状态。真实宿主 `3195`（使用本仓库插件）启动日志中不再出现 `ENOENT ... layout.tsx` 崩溃；旧副本仍会崩溃，说明修复确实生效。
- 真实生产接口：同 #3 的 Seedream 出图即 OpenDesign 设计会话可调用的同一条宿主媒体链路。
- 未做（BLOCKED）：上游 `nexu-io/open-design@2fadcd53` 的原生 UI 媒体面板与 Agent 内部媒体工具仍走它自己的 provider；接 Seedream/Seedance 需要维护上游补丁并重建 Web/daemon，本轮没有产出该补丁，也没有在本地构建出打包态 OpenDesign 运行时，因此「真实设计生成 + 项目修订 + PPTX 导出」未重新验证。

#### #5 Infinite Canvas 服务端操作与统一模型适配

- 已做：维护可复现上游补丁 `patches/infinite-canvas/infinite-canvas-1.0.0-collwe-runtime.patch`（条件写 + 实例标识）；插件侧 `project-ops.ts` 支持 `update/addNode/updateNode/deleteNode/delete/applyOps/generationFlow`，条件写按读到的 `updatedAt` 提交、冲突 409 明确报错；MCP 经 `POST /mcp` 调 `canvas_apply_ops` / `canvas_create_generation_flow`。
- 真实上游验证（`plugins/infinite-canvas/test/real-upstream-ops.test.ts`）：`/health` 报告 `instanceId` 与 `features.conditionalProjectWrite:true`；节点写入成功；过期版本写入被拒 409；MCP 批量操作返回结果；关闭后端口不响应；重启后是新实例且项目数据仍在。
- 未做（BLOCKED）：原生 ToolLoopAgent 与文本/图像/视频节点的统一模型适配未实现，上游 MCP 工具仍使用画布自己的 provider。

#### #6 Reviewer 安全隔离下的观测能力

- 新增 `longterm_verify` 工具：验收者在**提交产物的工作区副本**上运行一条命令（参数数组、`execFile`、不经 shell），结果作为与提交绑定的观测入库（`lt_reviewer_observations.detail_json`）；`host.ts` 把它列入 `reviewerExclusiveTools`，执行者会话被拒；验收提示词同步说明用法。
- 测试 `plugins/longterm/test/issue70-reviewer-verify.test.ts` 三条：正样本在副本执行且产物不变；负样本失败命令如实记录 `exitCode=1`；角色隔离用例中执行者会话被 AUTH 拒绝。
- 真实模型证据（#10 试跑）：Reviewer 曾两次返回 BLOCKED，理由是「缺少可执行命令的 Shell 环境，无法运行 python3 -m pytest」；执行者补交 `pytest_output_raw` / `pytest_summary` 后 Reviewer PASS。该缺口随后由 `longterm_verify` 覆盖，而不是给 Reviewer 开放任意 shell。
- 未做（BLOCKED）：PPT 渲染、视频画面检查、浏览器验证仍只能通过 `longterm_verify` 执行命令间接完成，没有做成独立观测类型；上游原生 PPT/视频/浏览器通道未接入。

#### #7 Executor 恢复预算边界、限流与持续故障

- 已有：`4a6251b` 让基础设施恢复走独立额度，`issue70-recovery-budget.test.ts` 覆盖「剩余工作预算只有一次」的边界。
- 本轮新增（`fcf1de5`）：提供方限流按**提供方**而非单个任务记账——新增 `lt_rate_limits` 表，`Retry-After` 由宿主从 DSH 自己上报的 `llm/retry` 事件（`delayMs`）与 `turn/end` 状态读取，限流窗口对同一提供方上的所有任务生效（`needsRecovery` / `canRetryReview` / `recoveryRetryAt` 都读同一窗口）。
- 边界用例（`plugins/longterm/test/issue70-rate-limit.test.ts`，6 条）：首次 API 失败不消耗有效工作预算；提供方要求的等待被遵守且记在提供方上；同一提供方的另一个任务必须等窗口结束；验收侧同样共享窗口；持续故障停在 `infra_blocked` 而不是空转；提供方恢复后任务自己走完且等待不计有效工作预算。
- longterm 测试从 115 升到 **121 全通过**。
- 档位说明：本轮限流是脚本模型注入的故障信号，**没有**对真实提供方打 429。

#### #8 真实运行时地址、端口冲突、关闭恢复与写作插件移除

- 画布地址本轮收口（此前报告口径与代码不一致，已订正）：画布端口**不再写死**。`plugins/infinite-canvas/client.js` 的 iframe、`plugins/infinite-canvas/cordis.patch.yml` 与 `scripts/windows/collwe-runtime.ts` 生成的 MCP 行、`scripts/windows/verify-creative-projects.mjs` 的项目接口，全部改为消费宿主发布的真实地址。
- 宿主新增 `GET /api/infinite-canvas/status`，返回 `state/url/pid/instanceId/conditionalWrite` 以及画布 MCP 的注册状态。画布 MCP 改由插件用上游原生机制 `ctx.mcpManager.register('infinite_canvas', { url: <真实地址>/mcp })` 动态注册，静态 YAML 行已删除——静态行写死的端口在端口被占用换端口时会把 MCP 指到别人的服务。
- 真实宿主实测（隔离 Home `.dsh-home-test`，Profile `verify`，画布端口 17372，同时 17371 被另一个实例占用）：状态路由返回 `url=http://127.0.0.1:17372`、`instanceId=d0c015de-…`、`conditionalProjectWrite=true`，`mcp.registered=true`、`mcp.url=http://127.0.0.1:17372/mcp`——MCP 指向的是本宿主真实地址，不是固定端口。
- `src/index.ts` 的 `runtimeUrl()` 去掉了固定端口兜底：画布没就绪时直接报错，不会打到占用该端口的外部实例。
- 修复一个真实缺陷：`ctx.effect` 的语义是「立刻执行函数体、把返回值当作卸载时的清理」，原来的 `ctx.effect(() => stopCanvas)` 因此在**启动时**就停画布、卸载时反而不停——这正是 17372 上残留了自 12 月 8 日起无人回收的孤儿画布进程的原因。改为 `ctx.effect(() => () => stopCanvas())` 后，宿主退出即回收画布进程（实测：停宿主后 17372 不再监听），重启是新实例且项目数据仍在。
- 端口冲突自动换端口且不抢占；实例归属靠 `/health` 的 `instanceId` 与 `features.conditionalProjectWrite` 判定。
- 写作插件移除（真实 Profile）：隔离 Home `.dsh-home-story`，Profile `story` 先带 `@oh-story/dsh` 与 `@local/dsh-story-library` 启动，浏览器侧栏出现「写作」；随后从**既有 Profile** 中移除这两个包（bundles、dependencies、node_modules 链接），重新启动：
  - 启动诊断 **0 个失败插件**，界面正常；
  - 侧栏不再出现「写作」，「设计」「无限画布」等其余入口不受影响；
  - 历史数据逐字节不变：工作区产物 `ws1/submission.json` 的 sha256 前后同为 `c3ddaaa8bb9d040e27541c2ac2feb9f69c3425c369cf6143d295bc2a1f092be2`，`storages/workspace.json` 同为 `52d94691f9121ebeaf46a690f0298ea3cf54c9cdebc1240b76c9afb6a143d67d`，75 个会话投影缓存文件全部保留。

#### #9 Windows GitHub Actions 完整安装包

- 连续失败与根因推进：类型门 → 打包态运行时冒烟（Windows MAX_PATH 致 lxml `_elementpath` DLL 加载失败）→ 装配阶段画布运行时摘要不符。
- 第三个根因已定位并修复（`21d8c64`）：Windows 上的 GNU `patch` 以文本模式重写文件，把 LF 变成 CRLF，摘要由 `0fd2f9a1…` 变成 `28b4a41d…`。本地按 CRLF 复算与 CI 的失败摘要**完全一致**，据此把装配与校验改成先归一化行尾再比对严格摘要，使出货产物与在 macOS 上验证过的字节一致。
- 第四个根因（run `48239040067`）：安装器构建阶段 NSIS 报 `!include: could not find ... \.desktop-build\targets\win-x64\installer-ui\strings.nsh`，脚本第 137 行中止。上游 `installer.nsh` 按**检出目录**定位安装器文案，而短构建根把产物挪到了 `C:\b`，两边路径不一致。修复（`df5c4ed`）：产物仍走短根，安装器 UI 一律写回检出目录 `.desktop-build/targets/<target>/installer-ui`，与上游脚本的查找位置一致；本地已验证两侧路径相等、补丁在固定版检出上 `git apply --check` 干净。
- 第五个根因（run `48242078326`）：安装器**已成功构建**，失败移到安装目录冒烟：`Installed profile lacks @local/dsh-wayfinder`。原因是竞态而非功能缺失——桌面 Profile 的 `package.json` 由 `createPluginProfile` 先写出，而产品载荷（OpenDesign 检出 + 画布 npm 树 + node24）要整包拷贝完才登记四个 bundle，冒烟脚本在拷贝完成前就读了清单。修复：冒烟脚本改为等待「清单里出现四个 bundle」这一真实就绪信号（最长 20 分钟），并把应用的 stdout/stderr 重定向到文件，失败时连同清单一起报出；运行时安装过程补上开始/成功/失败日志。本地用合成载荷跑通安装器：拷贝、插件链接、`cordis.patch.yml`、`.ready` 标记与清单追加全部正确。
- 第六个根因（run `48245315405`）：**Windows 上应用本体完全正常启动**，失败全在脚本侧。工件 `installed-stdout.txt` 显示 `CollWe runtime: installing product payload {commit:'99c16e6…'}` → `profile bundles updated {bundles:['wayfinder','collwe-models','open-design','infinite-canvas']}` → `dsh web: http://127.0.0.1:58085/?token=…`；`installed-stderr.txt` 显示 `DevTools listening on ws://127.0.0.1:58059/devtools/browser/…`；`installation.txt` 显示 `Installed process remained alive and desktop profile contains all four CollWe bundles`。冒烟脚本只在 `$appDataDir` 下递归找 `DevToolsActivePort` 文件，而这个构建把 DevTools 端口只写在 stderr，所以脚本在第 119 行断言失败。修复：主路径改为解析 stderr 的 `DevTools listening on ws://127.0.0.1:<port>/`，文件搜索作兜底，失败信息带上 stderr 尾巴便于下次定位。
- 冒烟断言深度同步提高（此前只看 HTTP 200 与 `bodyLength ≥ 20`，绿色不能代表真实路径）：账户路由断言真实 provider 与登录/Key 状态；统一模型目录断言 `categories` 里 text/image/video 的真实条目数；画布断言宿主发布的真实地址、`/health` 协议版本 12、以及 MCP 服务器注册在这个地址上；任务侧断言**真实 DSH Session**（`dshSessionId` 非空，由 `sessionController.create` 创建）、真实任务（`executor.role=executor`、`reviewer.role=reviewer`、`reviewer.skills` 含 `independent-review`、`attemptBudget` 非零）。
- 同一段调用在本地真实宿主（端口 3195，Profile `verify`）上跑通，作为 Windows 安装态断言的可信基线：目标 `LT-0002`、任务 `task-5aab161f-…`、`dshSessionId=session-a2c8ea77-…`、`phase=executing`、`attemptBudget=3`、`reviewerSkills=independent-review`。
- 第七个根因（run `48462237638`）：**安装包这次构建成功了**（`Build installer and verify bundled DSH runtime` 步骤通过，产出 `C:\b\targets\win-x64\unsigned-artifacts\win-unpacked\CollWe.exe` 与 NSIS 安装包），失败仍全在脚本侧，而且已经越过前六次都没走到的路段——脚本第 158 行报 `Cannot convert the "System.Object[]" value of type "System.Object[]" to type "System.Uri"`。原因是 `/json/list` 返回的 JSON 数组在 PowerShell 里被当成**一个数组元素**，`Where-Object` 的成员枚举让整个数组通过筛选，`Select-Object -First 1` 于是交回一个数组，类型转换随之失败。修复：先显式摊平目标列表，再用 `@(...)[0]` 取单个目标，并把 Uri 转换写成 `([Uri]($target.webSocketDebuggerUrl))` 去掉优先级歧义。
- 第七个根因（run `48462237638`）：**安装包这次构建成功了**（`Build installer and verify bundled DSH runtime` 通过，产出 `C:\b\targets\win-x64\unsigned-artifacts\CollWe-0.2.3-alpha.3-win-x64-unsigned.exe`），失败仍全在脚本侧，而且已经越过前六次都没走到的路段——脚本第 158 行报 `Cannot convert the "System.Object[]" value of type "System.Object[]" to type "System.Uri"`。原因是 `/json/list` 返回的 JSON 数组在 PowerShell 里被当成**一个数组元素**，`Where-Object` 的成员枚举让整个数组通过筛选，`Select-Object -First 1` 于是交回一个数组，类型转换随之失败。修复：先显式摊平目标列表，再用 `@(...)[0]` 取单个目标，并把 Uri 转换写成 `([Uri]($target.webSocketDebuggerUrl))` 去掉优先级歧义。
- 第七次失败同时暴露了一个交付缺陷：**安装包构建出来了却没被留住**。`Upload installer and manifest` 默认 `if: success()`，冒烟一失败整步跳过；而产物在短构建根 `C:\b` 下，诊断工件又只收 `.packaging/` 与 `packaging-runs/`，于是 exe 既没上传也不在工件里。修复：安装成功即把安装包、摘要与 manifest 复制进 `.packaging/windows/artifacts/`（不再等到脚本末尾），上传步骤改为 `if: ${{ !cancelled() }}` 且缺文件只 warn——**冒烟失败不再吞掉已经构建出来的安装包**。修复后同一提交的 run 里安装包已作为工件上传（`collwe-windows-x64-unsigned-48466176352-1`，1.26 GB）。
- 第八个根因（run `48466176352`）：脚本已越过 DevTools 发现，进入 WebSocket 与产品页面断言，失败点前移到新增的画布就绪检查——**Windows 安装态里画布服务根本没起来**。两个真实原因：(1) 启动器把预加载脚本以**裸 Windows 路径**传给 `node --import`，Node 会把 `D:\...` 当成 URL 的 scheme（`d:`）而拒绝加载，服务器起不来；这在 macOS/Linux 上不会发生，因为 `/...` 不是 scheme。(2) 启动器把「子进程在就绪前退出」报成 `state=stopped` 且 `error` 为空，失败原因被吞掉，冒烟只能等到超时才知道地址没出现。修复：预加载改用 `file://` URL（`pathToFileURL`），子进程未就绪就退出时报 `state=error` 并附上退出码与服务器自己的日志尾部；冒烟脚本在 `error`/`stopped` 时立即失败并把画布 `service.log` 收进诊断工件。
- 状态：run `48462237638`（`fed70f0`）在安装目录冒烟失败，修复后新 run 进行中，**尚无绿色 run**。安装包**已经能构建出来**（档位：真实 Windows 安装环境下的构建产物），但「安装包实际启动并走账户/统一模型/真实 Session/Task/Reviewer/两个创作插件」仍未取得证据，档位记为未通过，不用「已产出 exe」冒充安装通过。Reviewer 的**实际执行与结论**（真实模型跑一整轮验收）本轮仍未取证：无凭据的 CI 只能证明 Reviewer 角色、技能与预算被真实写入任务，不能证明 Reviewer 跑完给出结论；该证据仍依赖真实模型与真实 Windows 环境。

#### #10 真实模型 LATTE Debug Sprint 配对试跑

- 固定条件：LATTE 官方 `tasks/debug_sprint`（33 个测试）、同一模型（DeepSeek V4 Flash 经 BUPT 网关）、同一外部评分器；基线 10/33。
- CollWe 侧（真实宿主）：Owner 建任务 → 执行者真实跑 pytest 修掉 8 个 bug → Reviewer 两次 **BLOCKED**（缺可执行命令的 Shell 环境）→ 执行者补交 `pytest_output_raw` / `pytest_summary` → Reviewer **PASS** → Owner 收束（里程碑 1、地图修订 3）。**外部评分 33/33 通过**；墙钟约 822.7 s；模型响应 Owner 31 / Executor 28 / Reviewer 17；token（输入/缓存读/输出）Owner 46,164 / 1,434,112 / 34,101，Executor 84,541 / 701,184 / 14,651，Reviewer 45,291 / 232,960 / 19,674；事件式 Owner 唤醒 0 次；路线变更 0 次（BLOCKED 在任务层解决）。
- LATTE 侧：Lead 正确分解为 8 个任务，但 1 teammate / 3 轮只做了第 1 个任务，并把 `signal_toolkit.py` 改成只剩 `zero_crossings`；内部 `run_tests` 返回码 2（收集错误）。**外部评分 0 通过 / 1 个收集错误**；墙钟 117.7 s；输入 34,381、输出 15,712；tasks_done 0/8。
- 口径：单任务、小预算、框架机制不同，**不据此比较效率**，只报告「同一任务上 CollWe 达全部测试通过、LATTE 未交付可用产物」。

### 7.3 本轮仍未完成（逐项对账）

| # | 仍未完成的部分 | 原因 |
| --- | --- | --- |
| 2 | 两个真实测试账号的互不串账、退出清 Key | 需要用户本人短信验证码登录 |
| 3 | 真实文本调用（计费）、Key 创建/删除、充值下单 | 需要用户本人账号与授权 |
| 4 | OpenDesign 原生 UI 媒体面板、Agent 内部媒体工具接 Seedream/Seedance；打包态设计生成与 PPTX 导出 | 上游固定版需补丁 + 重建，本地无打包态运行时 |
| 5 | 原生 ToolLoopAgent 与文本/图像/视频节点的统一模型适配 | 上游 MCP 工具自带 provider，需上游改动 |
| 6 | PPT 渲染 / 视频画面 / 浏览器验证的独立观测类型 | 目前只能经 `longterm_verify` 执行命令间接完成 |
| 7 | 真实提供方 429 的限流证据 | 本轮为脚本模型注入 |
| 9 | Windows 安装包在安装目录的完整路径验证 | CI 尚无绿色 run |
| — | 真实 Windows 机器的 GUI 截图与操作记录 | 依赖用户设备 |

## 6. 本轮明确没有做的事

- 没有把任何 BLOCKED 项用 Mock 冒充成通过。
- 没有创建新 Agent、胶水 Agent、平行项目数据库、重复模型配置或重复调度系统。
- 没有把 MaaS Key、账户 JWT 或用户私人会话写进仓库、日志、Issue 或本文档。
- 没有改动开发者本地工作区之外的任何生产状态；写操作一律未执行。
- 没有把本轮 CI 产出的安装包当成「Windows 安装通过」；安装目录里的完整路径尚未验证。
- 没有为真实提供方的 429 伪造证据；限流窗口只用脚本模型注入验证。
- 没有把 OpenDesign 上游的媒体面板改成 Seedream/Seedance；上游固定版仍是它自己的 provider。
- 没有在报告或 Issue 里写入 MaaS Key、账户 JWT、短信验证码或用户的私人会话内容。
- 没有关闭 #56–#61 中的任何 Issue（按 #70 联合交付要求，满足前保持 open）。
