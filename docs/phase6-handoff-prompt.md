# 接手提示词（直接复制给下一个 Agent）

> 用途：把 CollWe 阶段六（Multi-Loop-Harness）的剩余工作交给一个新的 Agent。
> 配套文档：`docs/phase6-collwe-handoff.md`（交接说明）、`docs/phase6-acceptance-report.md`（统一验收报告）。

---

## 你的任务

你要接手一个正在进行的开发分支，把剩余工作做完。**先读这两个文件，它们是权威上下文：**

1. `/Users/liuqiyuan/Documents/RSI/mlh-taskloop/docs/phase6-collwe-handoff.md` —— 交接说明（已完成什么、命令、坑、红线）
2. `/Users/liuqiyuan/Documents/RSI/mlh-taskloop/docs/phase6-acceptance-report.md` —— 统一验收报告（六档分级 + 逐项证据）

## 仓库与当前状态

- 仓库：`/Users/liuqiyuan/Documents/RSI/mlh-taskloop`（worktree）
- 分支：`feature/phase6-collwe-product`，**已推送到 origin**
- 基线：`origin/main` @ `85024cf`
- 已合入的提交（按时间倒序）：
  - `877207e` 交接文档更新
  - `b5a71eb` #70-A 退避唤醒修复 + 退避测试
  - `40ae852` 交接文档
  - `3f2c8a7` #70-A 终止语义与恢复预算
  - `f2e7961` #65/#66/#67 创作插件与跨平台
  - `2e29fa5` #63/#64 账户中心与统一模型配置
- 工作树：干净（`.dsh-home`、`deepseek-harness` 是符号链接，**永远不要提交**）
- 测试基线：`node --test 'plugins/longterm/test/*.test.ts'` → **93 pass**
- 已向 Issue #63/#64/#65/#66/#67/#68/#70/#56 发布了进展评论（**不要重复发**）

## 已完成，不要重做

| 项 | 状态 |
| --- | --- |
| #63 MaaS 账户中心 | 真实宿主通过；登录/密钥/充值 **BLOCKED**（需用户短信验证码） |
| #64 统一模型配置 + Seedream/Seedance | **真实生产接口通过**（图像、视频都拿到真实可下载产物） |
| #65 OpenDesign | Mock 9/9；真实 `od` 项目流程 **BLOCKED**（上游 CLI 未安装） |
| #66 Infinite Canvas | 真实宿主通过（新实例 17372，http=200）；无界面 MCP **BLOCKED**（上游 WebSocket） |
| #67 跨平台运行时 | 真实宿主通过 |
| #70-A 终止语义 + 恢复预算 + 退避 | Mock 93/93，类型检查零新增错误 |

## 你要做的事（按这个顺序）

### P0-1：#70-B 简化 Task 合同与提交协议

背景：`plugins/longterm/` 对提交和任务合同设了过多硬门，一个普通自然语言任务也必须编造 fields/artifacts/skills/verificationPlan 才能跑通。这是 Issue #57/#60 审计出的核心问题。

**必须完成的改动**：

1. **默认允许 summary 作为完整语义结果**：`plugins/longterm/src/tools.ts` 里 `longterm_submit` 的 `fields` 目前 `required: true`（约 221–239 行）。改为可选，只给 `summary` 就是一次完整合法的提交。
2. **fields/artifacts 仅有实际需要才填写**：`plugins/longterm/src/store.ts` 约 2273–2282 行，每个角色必须 `skills` 非空、`outputContract` 至少一个 field/artifact，否则创建任务直接失败。放宽为可缺省，缺省时 summary 即完整结果。**但声明了就必须真的满足**。
3. **verificationPlan / skills 可选**：`longterm_create_task`（约 85–117 行）的 `metrics` 与 `verificationPlan` 目前都是 `required: true`，且 execute 里强制 `if (typeof args.verificationPlan !== 'string') throw`。改为可选；metrics 缺省时由程序从任务目标派生，不要要求模型填空字符串。
4. **默认配置由程序提供，特定任务可覆盖**：保持 `executor.modelRoute ?? mandate.modelRoute`；skills / outputContract 缺省时用程序侧合理默认（executor 默认 `investigate`、reviewer 默认 `independent-review`）。
5. **不要要求为每项生成无意义字段或空字符串**：凡是「必须写点什么否则报错」的检查，改成「没写就不写，程序兜底」。
6. **统一提交入口**：检查 `plugins/longterm/src/engine.ts` 约 464–485 行的 `writeReplyFiles` + `submission.json` + `extractJson` fallback —— 如果它仍是真实生产入口，统一到 `longterm_submit` 这一个提交契约；纯测试替身也走同一契约。**不要新造第二套协议，不要新起 Glue Agent。**
7. **提交幂等与漂移核对**（`store.ts` 约 1449–1500 行）：重复提交目前只比较规范化 JSON，且在「已存在」分支没有重新核验文件 hash；尝试起始也没有合同版本快照。补上：尝试开始时快照合同版本；已存在分支重新核验文件 hash；正式提交后文件或合同版本变化要被拒绝（不得把旧内容标记为新版本）；幂等比较不得因 JSON 字段顺序不同误判。
8. **历史数据继续可读**：老库必须照常打开，不做破坏性迁移。

**验收测试**（写进 `plugins/longterm/test/`，命名风格照现有文件）：
- **B1**：最简单的自然语言任务（无额外 Skill、无 fields/artifacts，只有 summary）→ 首次即 PASS
- **B2**：真实文件路径交付（产物写进工作区、提交只给路径），不传正文 → 验收能读到产物
- **B4**：断线后重复提交同一份内容 → 不重复写文件、不重复收费、结果幂等
- 另加一条：**声明了** `requiredFields`/`requiredArtifacts`/`skills` 时，缺失**仍然**被拒绝（不能把能力检查一起放掉）

### P0-2：#70-C 恢复 Reviewer 真实观测能力

Reviewer 目前只允许 `longterm_observe` 和 `longterm_review`，连普通 read/bash 都没有；`reviewer-diagnostics.ts` 只支持 UTF8 文本、提交字段、ffprobe、JS syntax，且依赖 macOS 的 `/opt/homebrew/bin/ffprobe`、`/usr/bin/sandbox-exec`，Windows 直接 `CAPABILITY_UNAVAILABLE`。

要求：按既定产品决策恢复 DSH 原生 read、受控 Bash/Shell/测试、Office/PPT 渲染、图像/视频/音频、浏览器/原型验证能力。**优先复用 DSH 原生权限与跨平台内置 runtime**，在隔离工作区/临时目录操作，原产物与外部生产状态只读。**没有安全隔离就 BLOCKED，不要直接全开 shell。** 不要自己维护一套 Mac 专用 sandbox。

验收测试 C1–C7（用本地 fixture，无需付费生成）：C1 隐藏测试验证函数；C2 PPTX 真实渲染对比；C3 视频帧/音频检查（模型听不了音就 BLOCKED）；C4 CSV 独立复算；C5 原型真实业务流程对照；C6 验收尝试修改正式成果被隔离；C7 Windows/Mac 同一 fixture。

### P1：#70-D 修复 Owner 事件队列 drain 与漏唤醒

`plugins/longterm/src/host.ts` 约 562–571 / 611–642 行：`ownerStep` 每批 `slice(0,20)`，`queueOwnerWake` 记录全部 `pendingAtStart`；`settleOwnerStep` 在现有 `ownerWakes` job 内调用 `queueOwnerWake` 会被去重拒绝；finally 仅当出现「不在 pendingAtStart 中」的新 ID 才再唤醒。**可构造 21 条已有事件：前 20 消费，第 21 仍在初始集合，没人再触发**；同批次 Owner API error 不消费且没有新 ID，同样无后续唤醒。

要求：修成可靠有界 drain —— 成功则处理剩余待消费事件，失败则等待 runtime backoff/resume，不因重复 ID 永远遗漏；无进展不热循环；消费只在该回合真正成功后；重放任务操作幂等。**不要另加 Agent。**

验收：D1 一次注入 21/45 条事件、无后续新增，全部处理且无重复任务；D2 同批次 Owner API error 后恢复、重启/并发新事件，event ack 有序。

### P1：#70-E 原始需求版本真实闭环

底层版本机制已存在（`store.ts` 约 417–449、engine 注入、`store.ts` 约 1385–1397 旧 PASS stamp 检查）。缺的是：真实用户创建时绑定权威原文与可解析附件、用户可用的原生明确修订入口、提交绑定执行时需求版本、旧 PASS 不能静默满足新要求。

验收：E1 原文含 2 条约束 + 附件，Owner 有意遗漏其一，Reviewer 读到原文和附件并报告遗漏；E2 执行中明确把 X 改 Y（含验收已提交未结束窗口），旧版本标失效、新版本完成；E3 普通讨论不修订、暂停重启、历史 `source_missing`；E4 不要求 Owner 重抄用户消息。

### P2：#68 Windows x64 打包与安装冒烟

依赖 #67 与 #65/#66 集成，需真实 GitHub Actions 运行，验收要求**真实 Windows 机器 GUI 截图与操作记录**。当前未开始，没有任何 Windows 证据。

### P2：两个 BLOCKED 项的解锁

- #63 短信登录 / API Key 创建 / 充值下单：需用户参与一次真实授权（**必须由用户本人做，不要自己伪造**）
- #65 真实 `od` 项目流程：需先安装上游 OpenDesign CLI 到 `.dsh-home/vendor`

## 硬约束（违反会让工作作废）

- **禁止 `git add -A`**：`.dsh-home`、`deepseek-harness` 是符号链接。用显式路径 `git add <file>`。
- **禁止把凭据写进仓库、日志、Issue 或文档**：MaaS 测试 Key 在 `.dsh-home-test/maas.env`（未入库，目录已在 `.git/info/exclude`）。用户 JWT 与推理 API Key 是两个独立 secret，都不下发到 renderer、插件或日志。
- **禁止用 Mock 成功冒充真实生产调用**。真实付费测试无授权时标 BLOCKED，不伪造。
- **不要新增**：Glue Agent、额外创作侧栏、平行项目数据库、重复模型配置、重复调度系统。
- **不要关闭 #56–#61**（按 #70 联合交付要求，满足前保持 open）。
- **不要杀**用户自己的 3180 / 3189 / 17371 进程。
- 基础设施故障不得消耗语义返工/有效工作预算，但真实费用如实记录。
- 不要把内部主动取消伪装成正常结束；角色提交后应自然结束。
- 不要改动刚完成的 #70-A 逻辑（`termination.ts`、`host.ts` 的释放相关、`engine.ts`/`store.ts` 的恢复预算与退避），那部分有测试保护。
- 不要从 harness checkout 相对路径导入任何东西（会触发 ESM/CJS 竞态，宿主启动 fatal）。新插件一律用 `plugins/toolkit/src/define-tool.ts`。

## 命令速查

```bash
cd /Users/liuqiyuan/Documents/RSI/mlh-taskloop

# 测试（必须用 glob，node --test <dir> 跑不到用例）
node --test 'plugins/longterm/test/*.test.ts'        # 93 pass
node --test 'plugins/open-design/test/*.test.ts'    #  9 pass
node --test 'plugins/infinite-canvas/test/*.test.ts'#  2 pass
node --test 'plugins/collwe-models/test/*.test.ts'  # 15 pass
node --test 'plugins/context/test/*.test.ts'        #  3 pass
node --test 'plugins/memory/test/*.test.ts'         #  3 pass
node --test 'plugins/super-agent/test/*.test.ts'    #  2 pass

# 类型检查（longterm 不在 harness tsconfig 内，需手动跑）
/Users/liuqiyuan/Documents/RSI/dsh-rsi/deepseek-harness/node_modules/.bin/tsc --ignoreConfig --noEmit \
  --target es2024 --module esnext --moduleResolution bundler --strict --skipLibCheck \
  --allowImportingTsExtensions --exactOptionalPropertyTypes --noUncheckedIndexedAccess \
  --noUnusedLocals --noUnusedParameters \
  --typeRoots /Users/liuqiyuan/Documents/RSI/dsh-rsi/deepseek-harness/node_modules/@types --types node \
  plugins/longterm/src/store.ts plugins/longterm/src/engine.ts plugins/longterm/src/host.ts
# 当前基线：8 条 exactOptionalPropertyTypes 报错，全是既有问题（与 HEAD 一致）。要求：零新增。
```

**启动隔离宿主**（当前仍在 3191 运行，`/api/collwe/models` 返回 200）：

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

**DSH 固定版本**：`841f76d3c51966375ebed9b25512ebce4ac02079` · **MaaS 源码**：`/Users/liuqiyuan/Documents/Maas/Maas-web` · **文本模型通道**：`http://127.0.0.1:18771/llm-gw/v1`（BUPT 网关，`deepseek-v4-flash`）

## 已知坑（不要重试）

1. `LongTermStore` 的时钟是注入的（构造函数第二参数），部分测试用冻结时钟 `() => 1_700_000_000_000`。**退避相关逻辑一律用 `Date.now()`**，用注入时钟会把恢复永久停摆。
2. `plugins/longterm/src/store.ts` 的 `needsRecovery()` 有 `retry_at` 门控；任务进入退避时会被移出 wave，所以 `wakeRecovery()` 必须把任务放回 wave，否则 pump 不再捡起它。
3. 提交工具里写操作会落到真实生产库 —— 没有用户授权时**不要执行**。
4. `tools.write` 覆盖未先 `read` 的文件会被拒绝。
5. bash 里含 `delete` 的 grep 模式会被权限网关拦截。

## 交付要求

每完成一项：
1. 跑通测试（数量只增不减，断言强度不降低）
2. 类型检查零新增错误
3. 用显式路径 `git add` + 英文 commit message 提交（说明做了什么和为什么）
4. 更新 `docs/phase6-acceptance-report.md` 对应章节的档位与证据
5. 在对应 GitHub Issue 下**追加**一条评论（不要重复已有内容），按 #70 要求给出：**代码、测试输入、终态、证据、未通过原因**

报告时如实区分六档：**已实现未测试 / Mock 通过 / 真实宿主通过 / 真实生产接口通过 / Windows 安装通过 / BLOCKED**。做不到的写清楚原因，不要粉饰。

---
