# 阶段六统一验收报告（CollWe 产品化）

> 生成时间：2026-12-08 · 分支 `feature/phase6-collwe-product` · 基线 `origin/main` @ `85024cf`
> 关联 Issue：#63 / #64 / #65 / #66 / #67 / #68 / #70（及其 A–E 分项）、#56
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
| #63 | MaaS 账户中心 | 真实宿主通过 | 目录/余额/流水真实返回；登录/密钥/充值 **BLOCKED** |
| #64 | 统一模型配置 + Seedream/Seedance | **真实生产接口通过** | 图像、视频均拿到真实产物并可下载 |
| #65 | OpenDesign | Mock 通过 | 9/9；真实 `od` 项目流程 **BLOCKED** |
| #66 | Infinite Canvas | 真实宿主通过 | 固定版服务无界面列出、创建和读取项目；无界面节点修改与生成 **BLOCKED** |
| #67 | 跨平台运行时 | 真实宿主通过 | 去掉 bash/lsof/nohup 与 `/usr/bin/curl` |
| #68 | Windows x64 打包与安装冒烟 | 已实现未测试 | 工作流已接入固定版原生打包、静默安装和校验；等待真实 Windows 运行证据 |
| #70-A | 终止语义 + 恢复预算与退避 | Mock 通过 | longterm 93/93 |
| #70-B | Task 合同与提交协议 | Mock 通过 | 原生工具接口 fixture 首次 PASS，见 §5 |
| #70-C | Reviewer 真实观测能力 | 真实宿主通过（文本） | 原生 read 读取实际 CSV，SHA-256 绑定后 PASS；图像绑定 fixture 通过，其余见 §5 |
| #70-D | Owner 事件队列 drain | 真实宿主通过（批量） | 21/45 条全部确认；故障、并发和重启 fixture 通过，见 §5 |
| #70-E | 原始需求版本闭环 | 真实宿主通过（创建） | 原文和上传附件哈希核对通过；修订窗口与历史来源 fixture 通过，见 §5 |
| #56 | 删主动取消 + 修运行恢复 | Mock 通过 | Executor 恢复已验证；Reviewer 同会话基础设施恢复待验 |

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

### #65 OpenDesign —— Mock 通过（真实项目流程 BLOCKED）

**代码**：`plugins/open-design/src/project-ops.ts`（项目绑定外部接口：list/create/read/run/status/export → 原生 `od` 命令，
非 list/create 必须给 projectId）、`src/index.ts`（新增 `open_design_project` 工具；`defaultTextRoute()` 读宿主默认模型；
`ensureHeadlessProfile()` 把 `@local/dsh-collwe-models` 注入 headless profile，使设计 Agent 能调用宿主 Seedream/Seedance 工具）、
`bin/dsh-open-design.mjs`（`configuredTextRoute()` 改读 `$DSH_HOME/collwe/models.json`，不再硬编码 bupt/deepseek-v4-flash）、
`skills/open-design/SKILL.md`（媒体走 `collwe_generate_image/video`，项目操作走 `open_design_project`）、
`src/runtime.ts`（`/usr/bin/curl` 健康检查改为 `fetch`）。

**测试**：`plugins/open-design/test` 9/9 通过。

**BLOCKED**：上游 OpenDesign CLI 未安装在 `.dsh-home/vendor`（该目录只有 infinite-canvas），
无法真实跑 `od` 项目流程；DSH CLI 也未发现 session-resume 参数，「真实 resume」仍未解决（见 #65 本身的 OpenDesign resume 项）。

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
| #65 真实 `od` 项目流程 | 上游 OpenDesign CLI 未安装 | 安装上游 CLI |
| #66 无界面 MCP | 依赖上游 canvas server 的 WebSocket 转发 | 上游修复 |
| #68 Windows | 工作流提交，等待运行结果 | GitHub Actions 实际构建、安装与桌面操作 |
| #70-C Reviewer 观测 | 原生沙箱仅约束文件写入，缺少可验证的网络隔离 | 隐藏测试、Office 渲染、音视频与浏览器能力需要隔离执行环境 |
| #70-E 需求版本闭环 | 初始附件经原生宿主验证，中途修订与旧 PASS 失效经 fixture 验证 | CoWork 原文绑定和真实中途修订待验 |
| presentation 构建 | 缺 `reference/collwe` 共享包（`@collwe/shared` 别名指向不存在的目录） | 补该包（**既有阻塞，非本轮引入**） |

## 4. 可复核的复现命令

```bash
cd /Users/liuqiyuan/Documents/RSI/mlh-taskloop
node --test 'plugins/longterm/test/*.test.ts'          # 105 pass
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

### #70-C 原生文件观测

固定 DSH `841f76d3c51966375ebed9b25512ebce4ac02079` 加仓库 shell patch，服务从独立目录启动，复用预编译依赖。模型测试端点为本机脚本，费用为零。Executor 提交 `fixture.csv` 路径后自然结束。Reviewer 在原生 DSH 回合调用 `read`，宿主自动记录 `native_text` 和 SHA-256 `7907bf8ee2106a9f3caf6af06012ee7f22d061d328a8ce23071ae6ce4e7bdb9b`，随后 `longterm_review` 记录 PASS，回合 `completed` 后生效。图像字节绑定、输出不匹配与越界工具拒绝见 `issue70-reviewer-native.test.ts`。音频、视频画面、Office 渲染、隐藏代码测试、浏览器流程和跨系统验收待具备相应隔离环境后验证。

### #70-D Owner 事件确认

原生宿主隔离库一次注入 21 条、另一个目标 45 条事件，经暂停、恢复后分别 2、3 个 Owner 回合完成确认，无剩余。事件 ID 仅随 `completed` 回合确认。自动唤醒计入角色回合预算。429 类基础设施失败的退避、批次中到达的新事件、进程重启和幂等创建由 `issue70-owner-drain.test.ts` 覆盖。直接由用户发起的 Owner 回合尚未计入自动唤醒预算。

### #70-E 原文与需求附件

在同一真实宿主中经 `/api/longterm/goals` multipart 创建，保留两条原始约束，DSH 保存的附件内容与工作区引用均核对 SHA-256 `6dc1d60e911a4cbf7dfba2e42b31de15e1ef3e0fbc6c0103210483d5a0283ce7`。`issue70-requirement-ingress.test.ts` 验证 Reviewer 获得原文与附件路径并指出遗漏约束。`issue70-requirement.test.ts` 和事件测试覆盖执行中修订、验收已提交但未结束、历史来源缺失及显式命令。CoWork 和原生会话中途修订的完整 UI 流程仍需实测。

### #66 无界面项目操作

`plugins/infinite-canvas/test/real-server.test.ts` 在随机回环端口启动固定版 1.0.0，连接数 0、没有打开画布页面，创建并随后独立读取两个真实项目。启动前后的用户全局 Canvas MCP 配置哈希一致。上游项目写入缺少条件更新，通用 MCP 节点和工作流操作仍依赖已打开的画布；内置 Agent 的统一路由需继续补齐。

## 6. 本轮明确没有做的事

- 没有把任何 BLOCKED 项用 Mock 冒充成通过。
- 没有创建新 Agent、胶水 Agent、平行项目数据库、重复模型配置或重复调度系统。
- 没有把 MaaS Key、账户 JWT 或用户私人会话写进仓库、日志、Issue 或本文档。
- 没有改动开发者本地工作区之外的任何生产状态；写操作一律未执行。
- 没有关闭 #56–#61 中的任何 Issue（按 #70 联合交付要求，满足前保持 open）。
