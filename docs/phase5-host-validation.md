# 阶段五真实宿主验证

## 测试边界

试验使用 DeepSeek V4 Flash，同一条本地模型代理，以及本分支的 Wayfinder 和 Long Term 插件。DSH 运行时经 worktree 的符号链接来自 `dsh-rsi` 的本地检出，包含该检出已有的未提交改动。每轮使用独立 SQLite 库和工作区。生产宿主 3180、3189 和生产 SQLite 未参与试验。

单元测试命令为 `node --test 'plugins/longterm/test/*.test.ts'`。以下真实试验根据 DSH 持久会话、Long Term SQLite 记录和工作区产物核对。宿主因正式提交主动释放角色时，DSH 记下 `turn/end=aborted`、`cause=hook` 和 `longterm:committed-release`。表中的验收生效包括这种明确记录的成功释放。

## 真实场景

| 场景 | 独立核对结果 | 试验目录 |
| --- | --- | --- |
| 默认任务首次验收 | Executor 提交数值 `result=4`。Reviewer 通过 `longterm_observe` 获取按提交版本绑定的 `result`，一次 PASS 生效。 | `phase5-Ul2iqv` |
| 提交缺字段 | 同一 Executor 会话先提交 `fields={}`，再提交 `result=4`。只生成一条正式提交，随后 PASS。 | `phase5-Ul2iqv` |
| 发现实际缺陷并返工 | 第一次观察到 `result=5`，REVISE 生效。同一 Executor 会话接续，第二次正式提交 `result=4`，新 Reviewer 观察后 PASS。 | `phase5-Ul2iqv` |
| 暂停、重启、恢复 | 用户暂停正在执行的目标，重启保留其暂停状态。用户恢复后沿用原 Executor attempt ID 和 DSH 会话 ID，提交后 PASS。尝试没有新增失败或恢复计数。 | `phase5-hQvJi0` |
| 用户停止 | 用户停止正在运行的目标，目标为 `cancelled`，Executor 尝试为 `interrupted`。会话终态保留用户取消原因，无正式提交、验收或重试计数。 | `phase5-hQvJi0` |
| 能力缺失 | 合同要求音频观测，Reviewer 仅观察到数值字段后尝试 PASS。宿主拒绝，随后同一验收回合记录 BLOCKED。原提交保留，无 Executor 返工。 | `phase5-hQvJi0` |

原始数据放在 worktree 的 `.dsh-home-test` 下。各目录的 SQLite 保存尝试、预算、提交、验收、观测及事件。原生会话保存在同一隔离目录内的 `sessions`，按 `lt_attempts.cursor_chat_id` 或 `lt_goals.dsh_session_id` 定位。会话文件达到可读取的持久化边界后可用 `zstd -dc` 解码。每个试验目录的 `evidence.json` 从 SQLite 和会话事件中提取字段、终态、工具调用及按角色汇总的 token。Cookie、启动日志和凭据文件留在隔离目录。

## 真实试验带来的修复

- `ce04b4a` 让默认任务仅要求提交字段。Reviewer 提示从实际提交生成可调用的字段和文件观察参数。历史任务仍可观察原有结构化提交里的字段。
- `ef2aed6` 移除通用 `independent-review` 技能残留的 `marker` 实验要求。真实日志显示 Reviewer 曾确认 `result=4` 后仍依据该规则要求返工。
- `e73de4d` 允许任务指标声明 `requiresObservation`，例如 `{"text":"听取访谈并判断语音是否可辨","requiresObservation":"audio"}`。宿主核对类型和同 Reviewer、同提交的观测 ID。真实反例中，未声明类型的音频指标曾被错误的数值观测判为 PASS。显式声明后相同的观测无法通过。旧字符串指标继续兼容，语义相关性仍由 Reviewer 判断。
- `3961116` 保留用户控制操作的状态和预算。真实第一轮停止试验中，迟到的回调曾把已中断尝试覆盖为 `execution_error`。

## 计量口径

`lt_goals.model_calls` 记录 Long Term 的角色调度计费次数。DSH 同一回合里可发生多次模型请求，因此使用会话 `assistant/message.usage` 分别汇总输入、缓存读取和输出。中断请求没有完成响应时，逐条保留终止事件。没有网关账单时不估算货币费用。

| 场景 | 模型完成响应数，Owner / Executor / Reviewer | 未缓存输入 / 缓存读取 / 输出 token |
| --- | ---: | ---: |
| 默认首次 PASS | 4 / 1 / 2 | 52,036 / 81,664 / 1,840 |
| 缺字段后原回合修正 | 11 / 2 / 2 | 36,976 / 317,184 / 3,754 |
| 实际缺陷后返工 | 7 / 2 / 4 | 24,675 / 239,360 / 3,671 |
| 显式音频能力缺失 | 2 / 1 / 3 | 12,062 / 51,712 / 1,262 |

用例涉及不同提示、角色步骤和缓存命中。这些数字描述各次运行，不能据此估计版本间的效果。

## 原生多任务与 Owner 唤醒

在 `phase5-pKkzMT`，两个无依赖 Executor 相隔 2 毫秒开始，运行窗口重叠约 12.6 秒。两项交付分别为 12 和 16，独立验收均 PASS。第二条验收生效后 6 毫秒，宿主自动派出依赖两项结果的下游任务。下游提交 28 并 PASS。

Owner 持久会话收到了带提交和验收证据的唤醒上下文。会话随后调用过 `longterm_get` 查询详情。试验在第三项通过后结束，末尾事件的 Owner 确认消费保留待测。这个用例验证了原生并行、依赖解锁和结果内容传递。没有运行旧版配对基线，也没有测量动态改路线带来的收益。

## 重复提交

在 `phase5-zVHIag`，原生 Executor 同一工具批次调用两次相同的 `longterm_submit`。两次返回同一个 submission ID，第二次返回 `recovered=true`。SQLite 只有一条正式提交，随后一次 PASS。首次真实试验中第二次调用返回 AUTH，`60a35d1` 将原生入口接到已有的幂等核对，并保留暂停、终止以及尝试身份校验。

## 注入限流与会话恢复

在 `phase5-ynxbY9` 使用试验专用回环中继。中继对标记过的 Executor 请求先返回两次 HTTP 429，再将请求转发至现有模型代理。试验覆盖原生 DSH provider 重试耗尽后，Long Term 恢复已经启动的角色。

- 原始 `relay-events.jsonl` 顺序为 429、429、200、200。DSH 会话保存一次 `llm/retry`，随后 Long Term 把第一次 run 记为 API 错误。
- 该任务只有一个 Executor attempt。恢复后仍使用原 DSH 子会话。最终 `infra_retry_count=1`、`recovery_count=0`，只有一份正式提交，Reviewer 一次 PASS。
- 中继返回了 `Retry-After: 1`，本次 BUPT 的 `llm-pi-ai` 连接实际约 0.5 秒后重试。该试验验证了重试边界和恢复，未验证这条连接遵从 `Retry-After`。

## LATTE 与 CollWe 配对试跑

使用同一个六行 CSV、同一个五字段 EDA 合同、相同的 DeepSeek V4 Flash 和同一份外部评分脚本。评分独立重算行数、分组均值、最大值和最大值分组，并比对输入文件内容。原始 LATTE 代码为 `63e6faf`。评分器分别读取两个隔离工作区的结果文件。两个框架各产生一次可评分的输出。

| 指标 | CollWe | LATTE |
| --- | ---: | ---: |
| 独立正确性 | 5/5，输入文件未改 | 5/5，输入文件未改 |
| 框架内部状态 | 正式提交已保存，验收在试验到期时未形成结论 | 1/1 子任务完成，内部 `success=false` |
| 开始到产物写入或提交 | 33.181 秒至正式提交 | 92.130 秒至写出产物 |
| 完成模型响应 | 5，Executor 3 次，Reviewer 2 次 | 8，规划 5 次，执行阶段 3 次 |
| 输入与输出 | 未缓存输入 13,251，缓存读取 54,784，输出 867 | SDK 汇总输入 15,345，输出 1,830，缓存未单列 |

CollWe 使用已配置合同的一次执行和独立验收。LATTE 使用一个 teammate，允许三轮动态调度，按该只读写试跑要求禁用执行生成的脚本和内部测试。LATTE 运行器因此无法以内部测试状态报成功。这里按外部文件判断正确性。CollWe 内部验收超时仍是一项缺口。两个框架的初始调度方式、终止条件和 token 口径存在差异。本试跑只验证用同一外评做端到端比较的可行性，不能据此比较效率。原始 EDA、Debug Sprint、Text Processing 基准的配对重复仍待执行。

CollWe 数据在 `phase5-Qp7C73`；LATTE 的实际任务、事件、运行结果和双方评分脚本保存在 `.dsh-home-test/phase5-repro/paired-pilot`。

## 未覆盖范围

本轮验证了结构化字段和文本产物的提交与观测、单任务的用户控制、一次真实恢复和小型配对试跑。多任务动态改路线、完整附件版本链、多模态正负样本、真实音轨及视觉检查、独立隐藏测试，以及同一配置下的配对重复仍待完成。
