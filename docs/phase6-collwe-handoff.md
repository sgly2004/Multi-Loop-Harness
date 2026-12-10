# CollWe 阶段六交接说明（#63/#64/#65/#66/#67/#70-A）

> 交接时间：2026-12-08 · 分支 `feature/phase6-collwe-product` · 基线 `origin/main` @ `85024cf`
> 本文档面向接手本轮的下一位 Agent / 工程师。所有结论都以本仓库内可复现的命令为准。

## 1. 当前节点

| 项 | 值 |
| --- | --- |
| 仓库 | `/Users/liuqiyuan/Documents/RSI/mlh-taskloop`（`origin/main` 的 worktree） |
| 分支 | `feature/phase6-collwe-product`（已推送，已设置 upstream） |
| 提交 | `b5a71eb` #70-A 退避唤醒 · `3f2c8a7` #70-A 终止与预算 · `f2e7961` #65/#66/#67 · `2e29fa5` #63/#64 · `40ae852` 本文档 |
| PR | 未创建：<https://github.com/sgly2004/Multi-Loop-Harness/pull/new/feature/phase6-collwe-product> |
| 工作树 | 干净（仅 `.dsh-home`、`deepseek-harness` 两个符号链接未跟踪，**不要提交**） |
| 测试 | 127 个用例 / 7 个套件全绿（见 §4） |

本轮是**按 Issue 分组的功能交付**，不是一次性大重构。三次提交的边界互不重叠，可单独 review。

## 2. 一句话结论

产品侧（账户中心、统一模型配置、创作插件、跨平台运行时）已在**真实 MaaS 生产接口**上跑通图像与视频生成，
文本通道走本地 BUPT 网关；核心机制侧完成了 #70-A（终止语义 + 恢复预算与退避）。
**未完成**：#70-B/C/D、#68 Windows 打包、MaaS 短信登录与充值链路的端到端验证、逐项 Issue 更新与最终验收报告。

## 3. 已交付内容与验收分级

验收分级口径：**已实现未测试 / Mock 通过 / 真实宿主通过 / 真实生产接口通过 / Windows 安装通过 / BLOCKED**。

### #63 MaaS 账户中心 — 真实宿主通过（登录链路 BLOCKED）
- 新增宿主插件 `plugins/collwe-models/`（`@local/dsh-collwe-models`），承载账户中心全部 HTTP 路由与 6 个宿主工具。
- 路由前缀 `/api/collwe/maas/*`（session / sms / login / logout / api-key / catalog / billing / keys / recharge），
  `/api/collwe/models`、`/api/collwe/models/default`、`/api/collwe/media/{images,videos}`。
- 前端：`presentation/src/pages/settings/MaaSAccountCenter.tsx` + `MaaSAccountTabs.tsx`
  （模型广场 / 余额充值 / 消费流水 / API 与密钥），已接入 `SettingsPage.tsx` 路由。
- **凭据分层**：推理 API Key 走 DSH credential seam（引用 `COLLWE_MAAS_API_KEY`，落盘 `$DSH_HOME/.credentials.yaml` 的 `refs`），
  账户会话走 grant record `collwe-models/maas-account`。插件与 renderer 都拿不到明文。
- 验证：`/api/collwe/models` 返回真实目录 **18 文本 / 9 图像 / 5 视频**；余额与流水接口真实返回。
- **BLOCKED**：短信验证码登录、API Key 创建/删除、充值下单需用户 JWT 与短信验证码，本轮用户休息未参与，**未做任何模拟替代**。

### #64 统一模型配置 + Seedream/Seedance — 真实生产接口通过
- 文本 / 图像 / 视频三类默认模型独立设置并持久化；非法模型被拒（"模型 not-a-real-model 不在当前账号的可用目录里"）。
- 图像：`seedream-5-0-lite` 首次因上游端点故障失败（**失败不计费**），改用 `seedream-5-0-flash` 提交
  `51f9beec-b383-4814-a57d-ec005f95e11d` → `status: done`，产物 JPEG URL 可下载。
- 视频：`seedance-2-0-mini` 4s/480P → `20759d54-e3df-467f-aeec-689a9e8bdaf4` → `succeeded`，产物 URL 可下载。
- 供应商在产品内统一展示为 **CollWe**（provider key `collwe`），以原生 `llm-pi-ai/provider` 组合行注册文本路由，
  保留原生 streaming / tool-call / effort。

### #65 OpenDesign — Mock 通过（上游 CLI 未安装，真实项目流程 BLOCKED）
- `plugins/open-design/src/project-ops.ts`：项目绑定外部接口（list/create/read/run/status/export → 原生 `od` 命令），
  非 list/create 必须给 projectId。
- 新增 `open_design_project` 工具；`defaultTextRoute()` 读宿主默认模型；`ensureHeadlessProfile()` 把
  `@local/dsh-collwe-models` 注入 headless profile，设计 Agent 因而能调用宿主的 Seedream/Seedance 工具。
- `bin/dsh-open-design.mjs` 的 `configuredTextRoute()` 改读 `$DSH_HOME/collwe/models.json`，不再硬编码 bupt/deepseek-v4-flash。
- **BLOCKED**：上游 OpenDesign CLI 未安装在 `.dsh-home/vendor`（只有 infinite-canvas），无法真实跑 `od` 项目流程。

### #66 Infinite Canvas — 真实宿主通过（无界面 MCP 能力 BLOCKED）
- 删除 CollWe 额外侧栏与 `mlh.canvas.session`，只保留 iframe（沿用原生 AgentPanel）；删除全局画布 prompt，改为自启动。
- `plugins/infinite-canvas/src/launcher.ts` 改为跨平台启动（无 bash / lsof / nohup），端口冲突不杀无关进程；
  删除 `scripts/start-infinite-canvas.sh`。
- 验证：新实例起在 **17372**（http=200），用户原有的 17371 实例未受影响。
- **BLOCKED**：无界面 MCP 依赖上游 canvas server 的 WebSocket 转发，未打开页面时 `CANVAS_DISCONNECTED`，本仓库内无法修复。

### #67 跨平台运行时 — 真实宿主通过
- 画布启动器（见上）已跨平台；`plugins/open-design/src/runtime.ts` 的 `/usr/bin/curl` 健康检查改为 `fetch`。
- **#68 依赖本项**，Windows 打包尚未开始（见 §5）。

### #70-A 终止语义与恢复预算 — Mock 通过（91/91）
提交 `3f2c8a7`。三件事：
1. **删除 `releaseAfterCommit`**：宿主不再在正式提交后主动取消角色。
   `released` 结局与 `COMMITTED_RELEASE_HOOK` 一并删除，`isSuccessfulTermination` 只认 `completed`。
   回合被中断就是中断，不能伪装成正常结束；角色提交后自然结束。
2. **基础设施恢复与有效工作预算分离**：新增 `work_calls` 列；`charge(id, 'work'|'infra')`。
   基础设施故障（`api_error` / `startup_error` / `resume_error`）计入**实际调用数**，不扣**有效工作预算**；
   实际调用数上限 = 工作预算 × 2（`INFRA_CALL_ALLOWANCE_RATIO`），真实费用如实记录且有硬上限。
3. **恢复退避**：`lt_attempts.retry_at` + `infraRetryDelayMs()`（2s 起步，指数退避 2s→4s→8s，封顶 60s）；
   引擎 `armRecovery()` / `wakeRecovery()` 负责在等待结束后自己唤醒任务（唤醒时要把任务放回 wave，否则 pump 不再捡起它）。
   覆盖测试：`plugins/longterm/test/issue70-retry-backoff.test.ts`（首个重试立即发生 / 重复故障才等待 / 退避结束后引擎自己叫醒 / 恢复不扣工作预算）。

> **实现要点（接手者必读）**：退避期限用**真实墙钟** `Date.now()`，不用 store 注入的业务时钟
> （`LongTermStore` 构造函数第二参数可注入，部分测试用冻结时钟 `() => 1_700_000_000_000`）。
> 用注入时钟会把恢复永久停摆。**首个**基础设施重试立即执行（`used > 0` 才退避），
> 否则会破坏 issue56「提交已记录但回合失败 → 恢复原角色再执行一次」的既有语义。

## 4. 测试与类型检查（可复现）

```bash
cd /Users/liuqiyuan/Documents/RSI/mlh-taskloop
node --test 'plugins/longterm/test/*.test.ts'        # 91 pass
node --test 'plugins/open-design/test/*.test.ts'    #  9 pass
node --test 'plugins/infinite-canvas/test/*.test.ts'#  2 pass
node --test 'plugins/collwe-models/test/*.test.ts'  # 15 pass
node --test 'plugins/context/test/*.test.ts'        #  3 pass
node --test 'plugins/memory/test/*.test.ts'         #  3 pass
node --test 'plugins/super-agent/test/*.test.ts'    #  2 pass
```

> 注意：必须用 glob 形式传参，`node --test <dir>` 不会跑到用例。

类型检查（longterm 不在 harness tsconfig 内，需手动跑）：
```bash
/Users/liuqiyuan/Documents/RSI/dsh-rsi/deepseek-harness/node_modules/.bin/tsc --ignoreConfig --noEmit \
  --target es2024 --module esnext --moduleResolution bundler --strict --skipLibCheck \
  --allowImportingTsExtensions --exactOptionalPropertyTypes --noUncheckedIndexedAccess \
  --noUnusedLocals --noUnusedParameters \
  --typeRoots /Users/liuqiyuan/Documents/RSI/dsh-rsi/deepseek-harness/node_modules/@types --types node \
  plugins/longterm/src/store.ts plugins/longterm/src/engine.ts plugins/longterm/src/host.ts \
  plugins/collwe-models/src/*.ts plugins/toolkit/src/define-tool.ts
```
**当前输出 8 条 `exactOptionalPropertyTypes` 报错，全部为既有问题**（已与 `HEAD` 版逐条比对，数量与内容完全一致）。
本轮改动**零新增**类型错误。不要把这些既有报错当成回归。

## 5. 未完成清单（建议接手顺序）

| 优先级 | 事项 | 说明 |
| --- | --- | --- |
| P0 | **逐项更新 Issue + 统一验收报告** | 用户明确要求按 §3 的六档口径提交报告。当前 **一个 Issue 都还没更新**。 |
| P0 | **#70-B** 简化 Task 合同与提交协议 | fields / artifacts / skills / verificationPlan 硬门。 |
| P1 | **#70-C** 恢复 Reviewer 真实观测能力 | 原生工具 + 跨平台诊断。 |
| P1 | **#70-D** 修复 Owner 事件队列 drain 与漏唤醒 | |
| P1 | **#68** Windows x64 打包与安装冒烟 | 依赖 #67 与两插件集成，需真实 GitHub Actions 运行。 |
| P2 | MaaS 登录/充值/密钥端到端验证 | 需用户参与（短信验证码 / 充值授权）。 |
| P2 | presentation 构建 | 缺 `reference/collwe` 共享包（`@collwe/shared` 别名指向不存在的目录），**既有阻塞**，非本轮引入。 |

### 花费上限的实际边界（接手者注意）

- 每个 goal 的硬上限：`mandate.maxModelCalls` 是**有效工作预算**，实际调用数上限 = 工作预算 × 2
  （`INFRA_CALL_ALLOWANCE_RATIO`）；宿主默认 24（`plugins/longterm/src/host.ts`），即单 goal 实际最多 48 次调用。
- **未实现**：账户级累计花费上限。MaaS 侧有余额与流水接口，但宿主不读它做拦截。
  用户给的「20 条 / 30 元」是**本轮测试授权**，不是产品功能。
  若要把它变成产品能力，需要在 #63 账户中心里加一条「本会话剩余额度」检查并与 `charge()` 联动。

## 6. 阻塞项与原因

| 阻塞 | 原因 | 谁能解 |
| --- | --- | --- |
| MaaS 短信登录 / API Key 创建 / 充值下单 | 需用户 JWT 与短信验证码 | 用户参与 |
| OpenDesign 真实 `od` 项目流程 | 上游 CLI 未安装在 `.dsh-home/vendor` | 装上游 CLI |
| Infinite Canvas 无界面 MCP | 上游 canvas server 的 WebSocket 转发 | 上游修复 |
| Windows 安装验证 | 需真实 Windows 机器 GUI 截图与操作记录 | 用户设备 |
| presentation 构建 | `@collwe/shared` 别名指向不存在目录 | 补 `reference/collwe` 包 |
| DSH session-resume 参数 | CLI 未发现该参数，OpenDesign「真实 resume」未解决 | 查 DSH 上游 |

## 7. 环境速查

**DSH 固定版本**：`841f76d3c51966375ebed9b25512ebce4ac02079`
**MaaS 源码**：`/Users/liuqiyuan/Documents/Maas/Maas-web`
**文本模型通道**：本地代理 `http://127.0.0.1:18771/llm-gw/v1`（BUPT 网关，`deepseek-v4-flash`）

**启动隔离宿主**（当前 PID 52703，仍在 3191 监听，`/api/collwe/models` 返回 200）：
```bash
TEST=/Users/liuqiyuan/Documents/RSI/mlh-taskloop/.dsh-home-test
cd /Users/liuqiyuan/Documents/RSI/mlh-taskloop/deepseek-harness
set -a; . "$TEST/experiment-llm.env"; set +a
export DSH_HOME="$TEST"
nohup /Users/liuqiyuan/Documents/RSI/dsh-rsi/.tools/node/bin/node --import tsx/esm \
  apps/cli/src/bin.ts --profile web --patch "$TEST/isolation.yml" --no-open --port 3191 \
  > "$TEST/logs/web-3191.log" 2>&1 &
# token 在启动日志里；鉴权：curl -c cookies-3191.txt "http://127.0.0.1:3191/?token=$TOKEN"
```
- `isolation.yml` 已启用 infinite-canvas（port 17372）、禁用 oh-story。
- **不要杀**用户自己的 3180 / 3189 / 17371 进程。

**已验证的 MaaS 接口**（只需 API Key）：
- 目录 `GET https://weibusui.com/v1/account/catalog/models`（可带 `?capability=image&detailed=true`）
- 参数 `GET /v1/models/{model_id}/params`
- 余额 `GET /v1/account/billing/summary`；流水 `GET /v1/account/billing/transactions?page&page_size&date_preset`
- 图像 `POST /v1/images/generations` → `{task_id,status,model}`；`GET /v1/images/status/{task_id}` → `{task_id,status,data[].url,error}`
- 视频 `POST /v1/video/submit` → `{task_id,status,warnings}`；`GET /v1/video/status/{task_id}` → `{task_id,status,video_url,error}`

## 8. 凭据与安全红线

- MaaS 测试 Key 存放于 `.dsh-home-test/maas.env`（**未入库**，目录已进 `.git/info/exclude`）。
  **禁止**把 Key 写进仓库、日志、Issue 评论或本交接文档。
- 用户 JWT 与推理 API Key 是**两个独立 secret**，都不下发到 renderer、插件或日志。
- 提交时**禁止 `git add -A`**：`.dsh-home`、`deepseek-harness` 是符号链接。
  请用显式路径 `git add <path>`。
- 不得把开发者本地工作区、凭据、私人会话打入安装包。

## 9. 已知坑（不要重试）

1. `run_code` 里用模板字符串包裹含反引号或 `${}` 的代码会解析失败 —— 改用数组逐行拼接。
2. `tools.write` 覆盖未先 `read` 的文件会被拒绝。
3. bash 里含 `delete` 的 grep 模式会被权限网关拦截。
4. 插件静态 `import '../../../deepseek-harness/packages/core/tools/lib/index.js'` 会触发 ESM/CJS 竞态，
   **导致宿主启动 fatal**。已由新建的 `plugins/toolkit/src/define-tool.ts` 取代 —— 新插件一律用它。
5. 不要从 harness checkout 相对路径导入任何东西。
6. `LongTermStore` 的时钟是注入的：退避相关逻辑一律用 `Date.now()`。

## 10. 建议的接手动作序列

1. 读本文档 §3 与 §9，再读三次提交的 diff（`git show 2e29fa5` / `f2e7961` / `3f2c8a7`）。
2. 复跑 §4 的七套测试，确认基线全绿。
3. 拉起隔离宿主（§7），确认 `/api/collwe/models` 仍返回 200 与真实目录。
4. 做 #70-B（Task 合同硬门）—— 改动面最大，但测试基建齐全（longterm 已有 91 个用例）。
5. 做 #70-C / #70-D。
6. 起 PR，开始逐项更新 Issue 与写统一验收报告（§3 的六档口径）。
7. #68 Windows 打包：需要能跑 GitHub Actions 的仓库权限；验收要求真实 Windows 机器 GUI 截图与操作记录。
