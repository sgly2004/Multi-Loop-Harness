# #60 正常路径复杂性系统审计

审计对象：`plugins/longterm` 在**正常路径**上的条件、状态、提示与重复字段。
审计原则：只删除确认零引用的分支；无法确认的候选标「未核验」，不凭猜测删功能；
生产数据只用于判断分支是否被真实使用，不作为任何因果结论的来源。

## 0. 结论

- 删除 4 处确认零引用的死代码（`307816d`）。
- 修 1 处归因缺陷：验收准备失败一律记成 `skill.blocked`（`307816d`）。
- 修 3 处正常路径缺陷：输入截断质量分化、`create_task` 用标题当幂等键、宿主释放重复且会盖住用户停止（`ed3a5e9`）。
- 两条提交通道（原生工具 / 脚本回复）**隔离保留**，并用测试证明二者收敛到同一份规范化记录。
- 2 项标「未核验」：OpenDesign 热路径的历史重启动拼接（超出 longterm 范围）、`lt_runs.tool_json` 生产全空的原因。
- 本分支**尚未在真实 DSH 宿主上验证**（阶段五未做）。

## 1. 真实路径

### 1.1 正常路径（原生工具通道，生产使用）

1. Owner 调用 `longterm_create_task`（`tools.ts:85`）→ `store.createTask`（`store.ts:947`）。
2. 派发：`engine.launch`（`engine.ts:69`）/ `engine.dispatch`（`engine.ts:524`），宿主入口 `launchReady`（`host.ts:1139`）/ `dispatchGoal`（`host.ts:1145`）。
3. 执行回合 `executeOnce`（`engine.ts:340`）构造 `executorPrompt`（`engine.ts:873`），宿主 `DshRoleModel.child`（`host.ts:862`）派生子会话并 `restrictRole`（`host.ts:975`）收紧工具。
4. 模型调用 `longterm_submit`（`tools.ts:221`）→ `submitFromCaller`（`store.ts:869`）→ `recordSubmission(turnEnded=false)`（`store.ts:1443`）：写 `lt_submissions` 但 `turn_succeeded=0`，`applyPendingTransition`（`store.ts:1053`）**不推进任务**。
5. 宿主 `releaseAfterCommit`（`host.ts:1034`）轮询 `roleCommitted`（`host.ts:1011`），发现正式提交后发一次 `hook` 取消；`assertSuccessfulTurn`（`host.ts:761`）把「宿主释放」判为成功但不是正常结束。
6. 回合结束后 `markTurnSucceeded`（`store.ts:1032`）→ `advanceSubmittedTask`（`store.ts:1062`）→ 任务进入 `in_review`。
7. 验收回合 `reviewOnce`（`engine.ts:624`）→ `beginReview`（`store.ts:1657`）→ `reviewBound`（`engine.ts:660`）→ `reviewerPrompt`（`engine.ts:900`）。
8. 验收者用 `longterm_observe`（`tools.ts:255` → `store.ts:905`）取得绑定产物版本的观察，再用 `longterm_review`（`tools.ts:268` → `store.ts:887`）记录结论；回合结束后 `applyRecordedVerdict`（`store.ts:1083`）才推进任务。

### 1.2 脚本通道（`CursorRoleModel` 与测试使用）

`executeOnce` 中 `reply.source !== 'tool'` 时，把回复里的文件写入尝试目录、读取 `submission.json`，再调用 `store.submit`（回合已结束）直接进入验收。
它与原生通道共用 `normalizeSubmissionBody` 与同一张 `lt_submissions`，测试 `issue60-normal-path.test.ts` 断言二者字段集合一致。

### 1.3 异常路径

- **提交被拒**：`recordSubmission` 在写库前返回（`store.ts:1456`、`store.ts:1474`），不产生提交行，因此宿主不会释放角色，模型可以在同一回合内补齐再提交。
- **回合失败但已有提交**：`markExitWithoutSubmission`（`store.ts:1521`）保留交付，按 `failure_kind` 区分基础设施恢复与语义返工。
- **验收准备失败**：`reviewBound` 的 catch 按 `LoopError.code === 'SKILL'` 区分 `skill.blocked` 与 `review.prepare_failed`。
- **用户暂停 / 取消 / 目标结束 / 纪元变化**：`pauseGoal`（`host.ts:449`）、`stopGoal`（`host.ts:479`）、`pauseTask`；宿主释放前用 `releaseStillOurs`（`host.ts:1070`）判断是否仍由自己释放。
- **重启恢复**：`store.recover`（`store.ts:1921`）与 `repairReviewed`（`store.ts:1621`）。

## 2. 逐项清单

| 项 | 位置 | 存在理由 | 历史调用率（生产只读统计） | 故障影响 | 处置 |
|---|---|---|---|---|---|
| `locateArtifact` 的历史顶层声明回退 | `store.ts:2209` | 兼容 #57 之前的提交 | **承重**：167 条提交中仅 3 条带 `artifacts` 键，33 条有证据绑定 | 删掉会让人无法定位历史产物 | 保留 |
| 脚本通道（`submission.json` / 回复 JSON） | `engine.ts:340` 内 | 脚本模型与全部测试依赖 | **未核验**：`lt_runs.tool_json` 生产全空，无法判定比例 | 与原生通道并存，易误以为两套语义 | 隔离保留 + 收敛测试 |
| `skillBlock` 非空硬门 | `engine.ts:951` | 防止角色没有技能 | 新任务已被 `assertRole`（`store.ts:2249`）覆盖，仅对历史行有意义 | 无 | 保留 |
| `verificationPlan` 必填且允许空串 | `tools.ts:85` | 强制 Owner 显式决定验收方案 | 171 个任务中 108 个为空串 | 无（不改合同，避免影响阶段三） | 保留 |
| `metrics` 必填且非空 | `tools.ts:85` | 执行者与验收者共用一份指标 | 171 个任务中 `metrics_conflict` 为 0 | 无 | 保留 |
| 输入截断三处（文件 / 提交体 / 上游提交） | `engine.ts:985` | 控制提示词体积 | 无法统计 | 裸切 2000 字符会切出非法 JSON，且模型无法分辨短值与截断 | **已修**：统一 `excerpt()`，说明真实长度与读取路径 |
| `create_task` 幂等键 | `tools.ts:302` | 让重试不产生重复任务 | `lt_idempotency` 171 行 | 用标题当键会让同名不同目标的任务静默返回旧任务 | **已修**：完整创建意图的稳定哈希 + `reused` 标记 |
| 宿主释放轮询 | `host.ts:1034` | 提交后尽快结束角色回合 | 无法统计 | 重复发 `hook` 取消；取消抛错成为定时器未捕获异常；会盖住用户暂停 | **已修**：只释放一次、失败只记事件、`releaseStillOurs` 守卫 |
| 验收准备失败归因 | `engine.ts:660` | 让 Owner 知道该修什么 | 生产 `task.skill_blocked` 仅 1 次 | 误报会要求 Owner 去修完好的技能 | **已修** |
| `verifySubmission` / `artifactExcerpt` / `openEngine` / `artifactChecks` / `newRunId` | engine / store / cursor-model | 无 | 零引用 | 无 | **已删** |
| `describeInput` 的 256KB 上限与二进制检测 | `engine.ts:991` | 防止把大文件或二进制塞进提示词 | 无法统计 | 无 | 保留 |
| `acceptedUpstream` 的 `basisStale` 分支 | `engine.ts:1036` | 路线失效后不把旧交付当依据 | 生产 `decision.invalidated` 1220 次 | 无 | 保留 |
| `roleCommitted` 只看角色产物 | `host.ts:1011` | 任务状态要等回合结束才变，等状态会永远等不到 | 无法统计 | 无 | 保留 |
| `terminalFailure` 只认 `turn/end` 的 error/blocked | `host.ts:747` | 只把真实运行故障算基础设施错误 | 无法统计 | 无 | 保留 |
| `INFRASTRUCTURE_FAILURES` 曾是空集 | `termination.ts` | 原本想区分基础设施与语义失败 | 生产 `task.failed` 80720 次（认领失败循环） | 空集使该区分失效 | #56 已修 |

## 3. 生产数据（只读统计）

来源：`/Users/liuqiyuan/Documents/RSI/dsh-rsi/.dsh-home/longterm/longterm.sqlite`，37,666,816 字节，最后写入 2026-12-06 23:19，用 `sqlite3 -readonly` 读取。

**限制（必须一起读）**：该库由 `dsh-rsi` 的 WIP 代码写入，**早于本分支**：
`lt_attempts` 没有 `failure_kind` / `infra_retry_count` / `turn_succeeded`，`lt_submissions` 没有 `turn_succeeded`，`lt_reviews` 没有 `applied`，且**不存在 `lt_reviewer_observations` 表**。
因此它只能说明「哪些分支被真实使用过」，不能说明本分支的行为，也不作为任何实验结论的依据。

| 维度 | 数值 |
|---|---|
| 目标 | completed 14 / cancelled 6 / exhausted 5 / paused 2 / failed 1（共 28） |
| 任务 | canceled 99 / done 61 / blocked 6 / backlog 4 / todo 1（共 171） |
| 执行尝试 | submitted 160 / exit_without_submission 112 / orphaned 15 / contract_invalid 6 / canceled 1 / interrupted 1 |
| 验收尝试 | REVISE 82 / PASS 61 / failed 12 / REJECT 7 / orphaned 6 / needs_recovery 1 |
| 运行记录 | executor failed 296 / finished 166 / running 5；reviewer finished 154 / failed 17 / running 4；owner finished 49 / failed 3 |
| 提交 | 167 条；带 `artifacts` 键 3 条；有证据绑定 33 条；`contract_ok` 151 条 |
| 提交体顶层键数 | 0 键 1 / 1 键 5 / 2 键 48 / 3 键 72 / 4 键 26 / 5 键 3 / 6 键 5 / 8、9、10、11 键各 1 |
| 验收结论 | REVISE 82 / PASS 61 / REJECT 7（共 150） |
| 事件 | `task.failed` 80720（LT-0020 58162、LT-0021 11225、LT-0022 7485、LT-0024 3745、LT-0019 40；2026-12-06 单日 80670）、`decision.invalidated` 1220、`task.accepted` 61、`task.orphaned` 24、`reviewer.failed` 22、`timer.fallback` 13、`task.rejected` 7、`task.contract_invalid` 6、`owner.retry` 4、`task.skill_blocked` 1、`budget.short` 1 |
| 任务元信息 | 171 条：`skill_block` 2、`user_paused` 0、`metrics_conflict` 0、验收方案为空 108 |
| 幂等记录 | `lt_idempotency` 171 行 |
| 工具记录 | `lt_runs.tool_json` 在全部角色上均为空（**未核验**原因） |

`task.failed` 的 80670 条集中在一天、四个目标上，是 `c4a3865` 修掉的认领失败循环；这是本分支保留「失败原因必须如实记录」的直接依据。

## 4. 未核验项

1. **OpenDesign 热路径拼接历史重启动**：属于 `plugins/open-design`，超出 longterm 范围，本轮未读其代码，未核验。
2. **`lt_runs.tool_json` 生产全空**：无法判断是采集缺失、还是当时确实没有工具调用记录，因此**无法给出两条提交通道的历史比例**。
3. **宿主释放加固在真实会话上的表现**：只在 `issue60-host-release.test.ts` 的假 agent 上验证；真实 DSH 会话对 `cancel({kind:'hook'})` 的记录方式未验证。
4. **本分支全部改动在真实宿主上的行为**：阶段五已启动。隔离宿主（端口 3191、隔离 DB、`deepseek-v4-flash`）上跑通了「创建任务 → 执行者真实提交 → 回合正常结束 → 验收回合」，`infra_retry_count` / `recovery_count` 均为 0，事件无失败风暴；但**验收始终无法通过**，原因见 `HANDOFF-phase4-to-phase5.md` 第 5.3 节（`longterm_observe` 在 `kind=field` 时要求 `artifact` 为字段名，模型三次都传了产物名；`submission.json` 又永远不可被 `kind=text` 观察）。其余场景与 LATTE 对照仍未做。

## 5. 交接固定提交与 main 的差异

分支 `feature/issue-56-57-taskloop`，基线 `origin/main` @ `05b607a`。相对 main 共 9 个提交：

| 提交 | 主题 | 来源 |
|---|---|---|
| `c4a3865` | Stop long-term claim failure loops and preserve failure causes | cherry-pick 自 `experiment/multi-loop-reliability` |
| `98ebfbf` | Record native session outcomes and bounded telemetry | cherry-pick 自 `experiment/multi-loop-reliability` |
| `d7b4452` | Advance a long-term task only after its role turn really ended（#56） | 本工作 |
| `a400ea1` | Converge the long-term submission on one schema（#57） | 本工作 |
| `3da11af` | Preserve the source and versions of long-term requirements（#61） | 阶段三 |
| `2307f17` | Wake the owner with current evidence and dispatch ready work（#58、#61） | 阶段三 |
| `b19b289` | Bind reviewer decisions to observed submission evidence（#59） | 阶段三 |
| `307816d` | Name the real reason a review could not start（#60） | 本工作 |
| `ed3a5e9` | Keep the normal path honest about what it cut, reused and released（#60） | 本工作 |

`git diff --stat origin/main..HEAD`：22 个文件，+2681 / -458。
新增源文件：`owner-input.ts`、`reviewer-diagnostics.ts`、`session-telemetry.ts`、`submission.ts`、`termination.ts`。
新增测试：`issue56`、`issue57`、`issue58`、`issue59-diagnostics`、`issue60`、`issue60-normal-path`、`issue60-host-release`、`issue61`、`termination`。

工作区未跟踪且**不入库**：`mlh-taskloop/.dsh-home`（指向生产数据目录的符号链接）、`mlh-taskloop/deepseek-harness`（指向 `dsh-rsi/deepseek-harness` 的符号链接）。

## 6. 验证

- `node --test 'plugins/longterm/test/*.test.ts'`：87 项全绿。
- `tsc --ignoreConfig --noEmit`（longterm 六个模块）：117 个既有错误，与本轮改动前一致，无新增；被删除的 4 个 `TS6133` 已消失。
- **未做**：真实 DSH 宿主上的其余场景验证、与 LATTE 的配对实验。

## 7. 真实宿主验证（阶段五，已启动）

隔离宿主与场景一的原始记录、暴露的真实缺陷与建议修复方向，见工作区根目录的 `HANDOFF-phase4-to-phase5.md` 第 5 节。
本次验证中插件来自本分支（`plugins/wayfinder/src/index.ts` 相对导入 `../../longterm/src/*`，profile 的 `@local/dsh-wayfinder` 解析到本分支），宿主运行时是 `dsh-rsi` 的 harness（含未提交 WIP）。
