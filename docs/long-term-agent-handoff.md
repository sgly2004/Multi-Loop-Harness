# Long term Agent 核心 Loop：开发交接规格

版本：2026-12-04 · 第一优先级实施稿

**给 Coding Agent：这是改造任务，不是继续设计 AutoResearch 的任务。请先阅读本文，再检查当前 dsh-rsi 仓库的三个插件、数据库、宿主服务、现有测试与 profile 配置。以下接口和路径除明确列出的上游源码外均为目标设计，不假定现有仓库已实现。先产出简短的复用决策和实际文件映射，随后直接实现并运行测试，不要停在方案报告。**

## 1. 用户意图与交付边界

用户给出一个需要多会话才能完成的目标后，一个 Long term Agent 应当持续负责它，自己探索路线、提出决策问题、拆任务、设计子 Agent、安排执行及独立验收、吸收结果并继续推进；在等待期间释放模型运行资源，通过任务事件或定时任务唤醒自己。用户不负责日常调度，不必批准普通任务或验收，不必回复里程碑。只有真正超出已有授权、需要不可代答的用户信息或发生不可恢复阻断时才报告；无法继续时允许自主结束并诚实交付。

核心验收不是页面能打开，也不是创建了很多任务，而是**一次启动后，无人工中途推进，出现“调查 → 改变认识 → 改图 → 新任务 → 执行 → 验收 → 再推进 → 汇报/结束”的真实闭环**。

本期不做 SuperAgent、全局跨项目路由、RSI 自进化、MASS 优化训练、独立科研插件、科研专用八项门数据库、自动认识打分器、复杂矩阵探索引擎。轨迹和评价先可靠记录；后续再分析与优化。正常长程探索属于本期，RSI-top 式专门停滞分析和矩阵搜索外层属于后续；不把两者混淆。

### 三个旧插件怎么处理

| 旧插件 | 目标 | 保留/迁移 | 不再做 |
|---|---|---|---|
| research | 从新运行链退出 | 迁移通用有效 Skills、原始证据产物和历史记录；旧数据可读 | 科研专用 monitor、独立调度者、自动开研究任务 |
| longterm | 重写为 Long term Agent | 目标、已有 session/schedule 接口、可用事件与历史 | 固定阶段流水线、把 Wayfinder 等同于任务分解、一次性规划后退出 |
| Task | 优先复用开源 DSH 任务看板/存储，扩展 Execute–Review | Task 合同、独立验收、运行轨迹、既有提交协议中可靠部分 | 自造另一套通用看板、重复任务权威、把模型退出当 Done |

先在隔离 profile 和新数据库试跑；保留旧数据库、迁移清单、会话和产物。不直接删除旧插件历史、执行中任务或用户改动。确认新链有效后才移除旧插件的运行注册、定时器和工具入口，避免两套调度同时运行。

## 2. 开源参考：先复用，再补差异

### 2.1 首选任务基座：shengsheng90/DSH-taskboard

- 仓库：https://github.com/shengsheng90/DSH-taskboard
- 本次核对 tree：`69a3db3b46ee04a960968af64a26f0ac901c82a5`（tree 对象 ID，不是 commit ID；实施时自行记录实际 checkout commit）
- [架构文档](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/architecture.md)；[CLI 参考](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/cli.md)；[验收记录](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/acceptance-audit.md)
- Apache-2.0。上游已具备 SQLite、project/task、关系、claim、乐观版本、附件、评论、原生 Web UI、后台执行及 in_review。**上游验收是 human-only，并非现成的独立 Reviewer Agent**。需要扩展授权与事件语义，不要通过伪造 human actor 绕过。

源码阅读清单（本次已确认路径存在；标明具体阅读目标）：

| 功能 | 上游源码入口 | 要复用/改造的内容 |
|---|---|---|
| 状态、角色、关系、claim | [src/domain/types.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/domain/types.ts) | task id、版本、parent/blocks/related、claim 归属；新增受限 reviewer/owner 权限 |
| 授权 | [src/domain/policy.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/domain/policy.ts) | `requireHuman` 与意图式状态变更；增加正式的服务端 reviewer 判定而非移除全部检查 |
| 权威存储 | [src/sqlite/provider.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/sqlite/provider.ts)、[schema.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/sqlite/schema.ts) | `claim`, `submitReview`, `accept`, `returnForRework`, `addRelation`, `cancel`, `subscribe` 等实际存在；保留事务、版本与事件机制 |
| 执行 | [src/execution/index.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/execution/index.ts)、[src/automation/index.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/automation/index.ts) | 复用 Session、Workspace、模型选择、执行绑定；自动化不得与 Long term Agent 重复派发 |
| 工具 | [src/tool/index.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/tool/index.ts) | 已有 list/get/claim 等；增加受限提交、review、task final evaluation 和 owner 命令 |
| Web 与更新 | [src/client/index.tsx](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/client/index.tsx)、[controller.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/client/controller.ts)、[src/service/index.ts](https://github.com/shengsheng90/DSH-taskboard/blob/main/src/service/index.ts) | 原生 overlay、项目/任务视图、revision 长轮询与重连恢复；扩展 attempt/review/activity 面板 |
| 测试 | `tests/sqlite-provider.spec.ts`, `tests/lifecycle.spec.ts`, `tests/execution.spec.ts`, `tests/tool.spec.ts`, `tests/rpc-routes.spec.ts`, `examples/taskboard/browser-fixture.html` | 先运行上游测试，再增加真实 Agent 端到端闭环测试 |

第一步在隔离 profile 验证实际 DSH 版本、依赖、UI 与后台执行兼容性。若基座无法适配，记录具体编译/运行阻断，再用下述备选；不要因习惯直接重写。上游文档自身区分模块加载测试、模拟测试与真实模型测试，不可将其声称的支持等同于本项目已兼容。

### 2.2 备选与功能参考

| 项目 | 参考功能与入口 | 取舍 |
|---|---|---|
| [navid-kianfar/dsh-tasks-manager](https://github.com/navid-kianfar/dsh-tasks-manager) | `src/client/board/Kanban.tsx`, `ListView.tsx`, `TaskDetail.tsx`, `TaskCard.tsx`, `Toolbar.tsx`; `src/host/store.ts`, `run-owner.ts`, `db.ts`。本地项目 SQLite、编辑冲突检查、后台任务详情。 | 备选基座/页面拆分参考；原版后台完成不唤醒拥有者，依赖与 Reviewer 要额外处理。 |
| [Uddoo/dsh-dashboard](https://github.com/Uddoo/dsh-dashboard) | [架构](https://github.com/Uddoo/dsh-dashboard/blob/main/docs/architecture.md)、README Runtime/Board、WORKFLOW 说明；并发、工作区、运行状态、重试。 | 借鉴运行视图与执行保障，不启用另一套自主调度器，不要求接入 Linear 服务。 |
| [OpenAI Symphony SPEC](https://github.com/openai/symphony/blob/main/SPEC.md) | §7 orchestration states、issue claim、retry、reconciliation、workspace isolation。 | 参考执行可靠性，不让轮询器决定科研路线或替代 Long term Agent。 |
| [Beads](https://github.com/gastownhall/beads) | [ready 实现](https://github.com/gastownhall/beads/blob/main/cmd/bd/ready.go)、[quickstart](https://github.com/gastownhall/beads/blob/main/docs/getting-started/quickstart.md)、依赖图与 atomic claim。 | 参考 frontier 查询、领取、跨会话持久化，不引入第二个 issue database。 |
| [DeepSeek SuperAgent 原型](https://github.com/deepseek-ai/dsh-superagent-prototype) | [domain](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/001-domain.md)、[execution](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/003-execution.md)、[architecture](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/007-architecture.md)；`src/app/runtime.ts`, `passes.ts`, `notices.ts`, `src/core/engine.ts`（文档定位）。 | 只参考 Ticket/Assignment 分离、事件唤醒、授权、恢复；不新增 SuperAgent 接单体系。 |

另发现 `MistyBridge/dsh-agent-bus` 的插件目录声称支持真实 reviewer、DAG 与 durable ledger，但本次直接读取 GitHub 仓库失败，未核实实现。仅列为后续排查线索，不作为实施依赖。没有核验到可以直接替代本项目 Long term Agent 的完整 Wayfinder 自治开源实现；因此复用原 Skill + issue frontier + DSH session/schedule，保持薄层。

### 2.3 Wayfinder 正式依据

- [SKILL.md](https://github.com/mattpocock/skills/blob/main/skills/engineering/wayfinder/SKILL.md)（已阅读；blob `975d6bf9c0a49d18a651f3335e0b4dcf8650fe31`）
- [作者文档](https://github.com/mattpocock/skills/blob/main/docs/engineering/wayfinder.md)：Map/Fog/Frontier、四类 ticket、交接到 spec/implementation、常见错误。
- [MASS arXiv](https://arxiv.org/abs/2610.12176)：用户指定的 role/instruction/output contract 设计依据；本规格将 skills 与 input context 作为我们的扩展，不照搬论文训练流程。

原 Wayfinder 默认只规划，Research 可 AFK，Prototype/Grilling 有 HITL 要求。我们的长程 Agent 是自治扩展：对于可由事实、实验、推理或已授权偏好回答的问题自主解决；真正需要用户价值选择时不能伪造用户回答。执行任务与决策 ticket 都使用同一个 tracker，但两者语义不同，不把所有 implementation task 都当成 Wayfinder 决策。

## 3. Long term Agent：产品语义与持久化

每个长程任务仅有一个有权修改路线的 Long term Agent 身份。它可跨 turn/session 恢复，不是一直运行模型。普通任务和 Reviewer 是独立 session/执行实例。

最小状态（建议字段，适配现有 schema）：

```yaml
LongTerm:
  id: LT-01
  title: 当前强模型的 Agent 失败问题调查
  goal: 用户目标与交付要求
  mandate: {scope: ..., allowed_tools: ..., budget: ..., deadline: ...}
  status: active | waiting | paused | completed | exhausted | failed | cancelled
  owner_session_id: ...
  execution_epoch: 1
  map_revision: 1
  map: {destination: ..., notes: ..., fog: [...], out_of_scope: [...], decision_refs: [...]}
  project_ref: ...
  next_wakeup: ...
  event_cursor: ...
  milestone_refs: [...]
  final_report_ref: null
```

Map 是索引：决策详情只在相应 ticket 的 resolution/证据中；不复制完整历史。Fog 是尚不能精确描述的未知，不强行拆 issue。Out of scope 是明确排除的范围。已解决问题以名称+链接+一句答案显示。Frontier 由 tracker 查询产生，不在另一套表中手工维护。

Decision Ticket = 能够明确表达、但尚需解决的问题；Execution Task = 已知需要交付的工作。通过 `kind: decision | execution` 和 `method: research | prototype | reasoning | action` 区分（不要求 method 成为复杂枚举，按需扩展）。决策 ticket 记录问题、需要什么认识以及 resolution；执行任务记录交付目标。二者共享依赖、执行与验收机制。

依赖必须按有效 resolution 解除，而不是任何终态都解除。取消/失败/暂缓默认不满足依赖；Long term Agent 可以明确删除或替换依赖并记录理由。旧决策被新事实推翻时，记录 supersede，定位受影响的下游 task，取消、更新或重验；不得把旧合同提交用于新版本。

### 3.1 核心控制流

```mermaid
flowchart TD
  A[用户启动 Long term] --> B[读取 Goal Map Frontier 与预算]
  B --> C[Long term Agent 选择决策问题或执行任务]
  C --> D[设计 Executor 与 Reviewer 合同]
  D --> E[创建 Task 绑定依赖]
  E --> F[宿主原子认领并派发 Executor]
  F --> G[真实产物与正式提交]
  G --> H[独立 Reviewer]
  H -->|REVISE 且仍有预算| F
  H -->|PASS 或终止| I[唤醒 Long term Agent]
  I --> J[Task 最终评价 吸收结果 更新地图]
  J --> K{是否达到汇报节点或终点}
  K -->|里程碑| L[持久化报告并通知用户]
  L --> B
  K -->|继续| B
  K -->|终止| M[最终报告 停止派发]
```

宿主负责可靠执行、事件、状态和硬预算；Long term Agent 决定目标语义、选择路线、未知优先级、分支取舍。没有任务可运行时主动找出阻塞问题、改变路线或合法结束，不能只是等待所有 ticket 变 Done。暂时不需要另一个 Exploration Scheduler；必要时由负责人直接为不同路线分配小额探查任务，带回实际成果。

### 3.2 唤醒与并发

优先事件：任务终止（PASS/失败/取消/阻断）、需要 owner 处理的阻断、用户新指令、到达 deadline；定时任务用于无事件等待、检查进展和恢复，复用 DSH schedule。可合并同一批事件。每次唤醒读取当前状态与未消费事件，完成决策并持久化，再等待。默认不为每条 tool progress 唤醒。

- 每项目只有一个有效 owner 决策 lease；在 owner 正在运行时新事件入队，不再启动第二个 owner。event_id 去重，事务内记录状态变更及待派发命令，或提供等价可靠机制；重启后重放未确认命令。
- Waiting 必须具有可观测等待对象（task/job/时间/外部事件）及兜底唤醒，不允许进入无后续事件的静默等待。没有活跃任务且没有未来事件时，owner 必须自行继续探索、完成或诚实阻断。
- 用户停止优先于重试和 wake。取消/变更 execution_epoch 后旧提交和唤醒不能再派生任务；实际进程与外部操作按可用取消机制终止，未能撤回的副作用要记录。
- 预算在宿主派发入口检查，含失败、重试、各模型及定时唤醒。禁止自动提升 Grok 等高成本模型作为协议错误的通用恢复。所有任务共享 Long term 的授权上限。

建议参考 DSH 官方 `packages/session`, `packages/jobs`, `packages/subagent`, `packages/schedule` 的实际公开接口（https://github.com/deepseek-ai/deepseek-harness/tree/master/packages）。本地 schedule 最短间隔 60 秒的事实来自此前审计，实施时核对当前版本；不得每分钟无条件发模型消息。先用事件；兜底可设为下一次必要检查时间。

## 4. Multi-Agent Task：必须设计角色，而非只填任务描述

Long term Agent 创建 Task 时必须提供 Executor 和 Reviewer 的定义，并确定上下游信息传递。宿主校验实际角色身份、skill 可用性、版本和输入。Task 创建、派发前均需检查预算/依赖。

```yaml
Task:
  id: T-012
  long_term_id: LT-01
  kind: decision
  objective: 当前模型是否仍存在某类工具写入失败？
  rationale: 该答案决定是否继续调查这个方向
  dependencies: [{task_id: T-010, resolution_version: 2}]
  executor:
    role: Empirical Investigator
    instruction: 按已冻结样本运行现有评分器，保存完整轨迹与统计分母
    skills: [research-thinking, literature-trace]
    input_refs: [T-010/resolution@2, cases_manifest]
    output_contract: {required_artifacts: [raw_runs, results, limitations], required_fields: [scope, result, uncertainty]}
    model_route: composer-2.5
  reviewer:
    role: Independent Evidence Reviewer
    instruction: 检查证据真实存在，统计与结论匹配；不要替 Executor 补造结果
    skills: [supervisor-research]
    input_refs: [contract, submission, raw_artifacts]
    acceptance_criteria: [可复核, 如实区分工程失败与模型失败, 结论范围正确]
    output_contract: {verdict: PASS|REVISE|REJECT, score: ..., defects: [], evidence_refs: []}
  attempt_budget: 3
  resource_budget: ...
  contract_version: 1
```

模型 route 示例不是安装状态；运行前检查当前可用模型。Skills 要实际加载（记录 resolved skill 名称及版本/哈希），不存在的 skill 要报明确阻断或由 owner 修改合同，不允许静默忽略。Reviewer 读取原始产物与合同，不复用 Executor 的对话上下文；可同模型不同 session，但独立角色权限。用户已给充分授权时不要求真人验收。

### 4.1 Execute–Review Loop

推荐沿用上游状态并补充运行 phase，避免重复真相：

| 任务状态 | UI 显示 | 状态变更权限与语义 |
|---|---|---|
| backlog/todo | 待规划/Ready（有未满足依赖时标 Blocked） | owner 创建或开放派发；Ready 从权威依赖和 lease 推导 |
| in_progress | Executing / Revising | 宿主绑定 executor claim+attempt；不能自由拖到 Done |
| in_review | Submitted / Reviewing | Executor 正式提交后由宿主绑定 reviewer claim；reviewer 进行独立判断 |
| done | Accepted | 仅由有效 PASS 的宿主事务完成；用户仍可查看或显式管理任务，但不是默认验收路径 |
| blocked / failed(若基座无该状态则用终止原因) / canceled | Blocked / Failed / Cancelled | 记录原因，不满足知识依赖；有效结果保留 |

不要依赖模型文字“PASS”或 session 正常退出。必须存在 submission ID、产物引用、contract_version、attempt ID 和当前 execution_epoch。Reviewer 只对指定 submission 有权提交 review。Executor 自审、旧 review、跨任务 review 必须拒绝。

REVISE 带具体缺陷和可修复要求，剩余 attempt/budget 足够才重新派发；新 attempt 读取上一轮产物和反馈。缺少外部事实/合同不可解等不是同一文稿修订理由，应该返回 owner 决策。REJECT 或预算耗尽终止当前 task 并唤醒 owner。只允许一个有效的执行或评审 claim；所有重复命令幂等。上游的 human-only approve/accept/return 要改成具体角色授权，不能开放任意 `task_update(status=done)`。

持久化对象：

- Task：目标、合同、当前状态与关系。
- Attempt：执行实例、角色配置快照、session、实际 skills、起止时间、模型/消耗、trajectory ref、提交。
- Review：对应 submission、独立 reviewer session、verdict、score/rubric、缺陷、证据、轨迹。
- TaskEvaluation：Long term Agent 对整个 Task（含所有 attempts/reviews）的最终评价，含 outcome、对 Goal 的实际贡献、执行/验收问题、效率、原因与轨迹引用。即使取消或失败也记录；无法评价时显式 unknown，不补造评价。由 owner 吸收事件时完成并作为事件处理的持久化结果，不额外为每个 task 启动一个长期评审体系。

建议工具契约（名称可按现有工具统一）：`longterm_get`, `longterm_map_update`, `longterm_frontier`, `task_create`, `task_get`, `task_submit`, `task_review`, `task_evaluate`, `task_dispatch`, `longterm_wait`, `milestone_report`, `longterm_finish`。由 owner/worker/reviewer 的真实 session 身份授权，不靠调用方自报 role。所有任务执行前读取版本；提交回执须落库。

### 4.2 Long term Agent 基础提示词必须包含的行为

你是该长程目标的唯一维护者，而非一次性规划者。先以 Destination 确定范围；从广度探索当前未知，只给已经清晰的问题建 ticket；根据依赖查询 Frontier。每个任务都要设计 role、instruction、明确调用 skills、input context、output contract 和独立验收；并行只发生在依赖及资源允许时。任务结束后阅读实际结果、评价其全局贡献、修改地图和依赖。发现路线不再有效时，允许放弃、改变问题、实际探查替代路线；不因为原任务 PASS 就默认继续原路线。用证据而非活动量判断进展。没有事实的争论不能替代调查、实验、计算或仿真。等待时设置明确唤醒，不持续推理。阶段性成果主动汇报，不等待用户确认。目标满足则结束；资源或事实不足时如实终止，不强制正结果。

科研专属验收（问题存在、严重性、当前模型、已有工作、朴素方法、剩余贡献与可行性等）移到 AutoResearch/科研 Skills、具体 ticket 的合同与独立验收中。宿主只确保合同、产物、授权、验收状态真实，不实现一个科研语义裁判。

## 5. Milestone：阶段性汇报节点，不是审批节点

Milestone 表示值得向用户汇报的阶段进展，可由 owner 动态设置/修改/取消，汇报后自动继续。也可用失败或预算耗尽作为最终汇报。不是固定流水线阶段，不根据完成 task 数量自动达成。

```yaml
Milestone:
  id: M-02
  title: 完成工具失败现象的初步验证
  reporting_objective: 解释新事实如何改变路线
  criteria: ...
  status: planned | reached | superseded | cancelled
  event_start: ...
  event_end: ...
  report_ref: ...
  trajectory_refs: [...]
```

汇报包含：已取得结果（链接）、改变了哪些决策、仍然未知、下一步与风险、已用/剩余资源。保存消息送达状态，重试通知不得导致重复研究执行。未来 RSI 可用 event range 定位轨迹，本期不实现 Analyzer/Optimizer/Evaluator 自动链。没有达到 milestone 不代表没有可分析轨迹，失败/停滞也要保留。

## 6. 产品与 UI：按功能而不是按产品名参考

用户的主要操作是创建长程目标、查看当前路线、查看谁正在做什么、检查具体任务的真实产物与验收、查看阶段汇报，以及暂停/停止。不是每天拖卡分配任务。现有 DSH 会话是执行轨迹的权威来源，不要在任务看板内复制一个聊天客户端。

### 6.1 必看参考资料与具体对应关系

实施者请在浏览器打开这些文档与仓库截图，按下面列出的功能逐个检查。截图链接来自已经核对存在的仓库路径；本次环境不能下载这些图片，因此没有随本文打包图片本体，也不声称已逐张目视检查。Linear 文档中的图片同样请从文档页面打开。参考交互与信息层级，不复制商标或整套样式。

| 功能 | Linear 官方文档或实际截图 | 开源实现参考 | 我们必须实现的差异 |
|---|---|---|---|
| 项目概览 | [Projects](https://linear.app/docs/projects) 中 View your projects、Project documents、Milestones | [Taskboard Dashboard 截图](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/assets/taskboard-dashboard-latest.jpg) | 目标、当前路线、Fog、Frontier、决策索引、最近里程碑、当前运行与等待原因 |
| 看板 | [Board layout](https://linear.app/docs/board-layout)（有官方看板截图） | [DSH-taskboard board.jpg](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/assets/taskboard-board.jpg)、[dsh-tasks-manager board.png](https://github.com/navid-kianfar/dsh-tasks-manager/blob/main/docs/screenshots/tasks-board.png) | 按真实 lifecycle 分列，显示任务类型、负责角色、依赖、尝试次数；卡片不放大段文本 |
| 列表、筛选、显示选项 | [Display options](https://linear.app/docs/display-options) | [任务列表截图](https://github.com/navid-kianfar/dsh-tasks-manager/blob/main/docs/screenshots/tasks-list-view.png) | 按状态分组，filter type/milestone/agent/status；Frontier/Blocked 快筛；保留同一选择状态 |
| Issue 详情、属性与活动 | [Issue properties](https://linear.app/docs/issue-properties-home)、[Issue relations](https://linear.app/changelog/2020-03-11-issue-relations) | [DSH-taskboard detail.jpg](https://github.com/shengsheng90/DSH-taskboard/blob/main/docs/assets/taskboard-detail.jpg)、[dsh-tasks-manager detail.png](https://github.com/navid-kianfar/dsh-tasks-manager/blob/main/docs/screenshots/tasks-card-detail.png) | 真实 Executor/Reviewer 合同、全部 attempts、submission、review、最终评价、session deep link、依赖双向链接 |
| 里程碑 | [Project milestones](https://linear.app/docs/project-milestones) | Taskboard 项目级 UI 为基座 | 动态汇报节点，非 issue 完成数，不要求用户批准 |
| 进展报告 | [Updates](https://linear.app/docs/initiative-and-project-updates) 中 Updates tab 与 Progress reports | 现有 DSH 会话消息/报告事件 | 最新报告在 Overview，历史按时间列出，链接事实与路线变化，不显示虚假科研进度百分比 |
| 实时运行 | [dsh-dashboard README](https://github.com/Uddoo/dsh-dashboard) Runtime 描述 | [dashboard-board.jpg](https://github.com/Uddoo/dsh-dashboard/blob/main/docs/images/dashboard-board.jpg) | 运行角色、模型、task/session、开始/最后事件、attempt、预算、错误、下一步唤醒 |

首选基座前端在 `src/client/index.tsx` 已有 `TaskboardPage`, `Board`, `BoardColumn`, `TaskCard`, `ListView`, `TaskDetail`, `Dashboard`, `openTaskSession` 等函数；这些名字已核对源码。优先修改这些组件及 `controller.ts` 的读取投影；必要时拆小组件。备选插件则从 2.2 列出的文件进入。不是另造一套 Dashboard SPA。

### 6.2 导航与信息架构

复用原生 DSH sidebar 与 overlay，新增一个清晰的 Long term 入口（实际注册方式按宿主公开 API），列表显示各长程目标。选中一个目标进入同一个详情页：顶部标题、状态、负责人 session 链接、预算概况、暂停/恢复/停止；下方 tabs：Overview / Issues / Milestones / Runs。Issues 内部切换 List/Board；Issue Detail 从两者共用的详情组件打开，返回时保存筛选和滚动位置。不要用不同插件页面重复显示同一 Task。

非本期：Gantt、工作流拖拽编辑器、统计大屏、跨团队管理、外部 Linear 双向同步。首选基座已有这些功能可以保留不动或隐藏，不为其投入新工作。

### 6.3 Overview：用户和 owner 都应看清路线

以下为信息布局线框，不是上游截图。示例数据是虚构测试 fixture，不能当真实运行成果。

```text
┌────────────────────────────────────────────────────────────────────────┐
│ ← Long term    调查当前 Agent 失败问题       ● Active   [打开负责人]      │
│  已用 01:20 / 08:00    运行 2 · 待验收 1 · 阻塞 3     [暂停] [停止]      │
├────────────────────────────────────────────────────────────────────────┤
│ Overview        Issues        Milestones        Runs                   │
├──────────────────────────────────────────────┬─────────────────────────┤
│ Destination                                  │ 当前状态                 │
│ 找到有事实依据、值得投入的 LLM/Agent 问题。      │ Owner: waiting           │
│ 约束：单卡可研究性、允许空结果。                  │ 等待：T-12、T-15           │
│                                              │ 下次检查：10:30          │
│ 最近汇报                                     │                         │
│ M-01：已取得 benchmark 数据，尚未证实新模型失败  │ 资源                     │
│ [查看报告] [原始材料]                          │ 并发 2/3 · 9223 2/8       │
│                                              │                         │
│ Frontier（2）                                 │ 里程碑                   │
│ T-18 核验朴素说明对照                         │ ✓ M-01 初步调查          │
│ T-19 查清关键近邻实验边界                      │ ○ M-02 现象验证          │
│                                              │                         │
│ Decisions so far                              │ 活跃 Agent               │
│ T-10 已确认评分器允许多条合法路径 [详情]          │ Executor T-12 [会话]      │
│                                              │ Reviewer T-15 [会话]      │
│ Not yet specified（Fog）                      │                         │
│ 当前模型若仍失败，失败原因尚不清楚。              │                         │
│                                              │                         │
│ Out of scope：大规模训练、另造 Benchmark          │                         │
└──────────────────────────────────────────────┴─────────────────────────┘
```

左侧约 2/3，右侧属性约 1/3；窄屏属性可收起。目标及最新汇报靠上；可执行 Frontier 和依赖紧邻；Fog/Out of scope 不做卡片堆。任务标题优先于编号。Owner 的 waiting/active 由真实 session+lease 与等待事件投影。显示 next wakeup、原因和 session link；未知数据写“未记录”，不是 0。没有合格的进度测量则不显示“已完成 80%”。

### 6.4 Issues：列表为默认视图，看板为切换视图

```text
[搜索任务] [Frontier] [Blocked] [Type ▾] [Milestone ▾] [List | Board] [+ Issue]

Ready (2)
 T-18  验证普通工具说明能否消除残余失败  Decision  —         P1   未执行
 T-19  查清近邻论文的适用边界            Decision  —         P1   未执行
Executing (1)
 T-12  运行当前模型探针                  Execution Executor   1/3  03:24
Reviewing (1)
 T-15  检查评分器是否误判                Decision  Reviewer   2/3  00:51
Blocked (1)
 T-20  判断剩余研究价值                  Decision  T-12,T-19  —    未满足依赖
Accepted (1)
 T-10  核验原生评分器                    Decision  PASS       1/3  [结果]
```

列表字段：identifier、title、status/phase、kind、assignee/role、priority、blockers、attempt count、last update；用户可切换可见字段。Board 同数据按状态分组，列头显示数量，卡片仅显示 title+必要属性+阻塞标记。点击进入同一 Detail；拖拽只允许合法的意图式变更（例如调整 backlog 排序），不能拖进 Accepted 绕过 reviewer。任务计数来自完整权威查询，不按当前分页数组假装总数。空状态有明确原因。Blocked 点击显示上游具体任务；Ready 实时按有效依赖与 claim 计算。

### 6.5 Issue Detail：主页面 + 右侧属性栏

```text
┌──────────────────────────────────────────────────┬──────────────────────┐
│ ← Issues   T-12 · 当前模型探针       [Executing]    │ Properties           │
│ 当前要回答的问题：是否仍有真实失败？                  │ Status   Executing    │
│ 为什么做：决定是否继续投入这个方向。                   │ Kind     Decision     │
│                                                  │ Priority High         │
│ Overview | Agent Design | Attempts & Reviews      │ Owner    LT-01 ↗      │
│                                                  │ Milestone M-02        │
│ Contract v2                                       │ Budget   1/3 attempts │
│ 输入：cases.jsonl ↗   评分器版本 ↗                   │ Blocked by T-10 ↗     │
│ 产出：raw_runs / results / limitations            │ Blocking T-20 ↗       │
│ 验收：有原始输出、有分母、无隐藏答案。                  │ Updated  10:02        │
│                                                  │                      │
│ Attempts                                          │ [打开 Executor]       │
│ #1 Executor  09:35–09:50 · Submitted  [产物] [会话] │ [打开 Reviewer]       │
│    Reviewer  REVISE  6/10 · 缺失关键对照            │ [取消任务]             │
│ #2 Executor  Running · 03:24          [打开会话]    │                      │
│                                                  │                      │
│ Resolution / 最终评价                              │                      │
│ 尚未终止，暂无最终评价。                              │                      │
│                                                  │                      │
│ Activity                                          │                      │
│ 09:50 提交 → 09:52 REVISE → 09:53 派发 #2           │                      │
└──────────────────────────────────────────────────┴──────────────────────┘
```

Overview：问题/目标、理由、合同摘要、依赖、产物、resolution 与 owner 最终评价。Agent Design：分别展示 Executor 和 Reviewer 的 role、instruction、实际加载 Skills、model、input refs、output contract、acceptance criteria、合同版本；可折叠长文本，点击复制或定位 skill。Attempts & Reviews：按时间显示所有 attempt，展开 submission、原始产物、Reviewer verdict/score/缺陷、修订内容、运行成本和 session/trajectory deep link；不得只显示 latest PASS。Activity：谁、何时、基于哪个版本改变什么状态。右侧属性栏 sticky（窄屏折叠）；运行数据与业务状态分别显示。点击会话走 DSH 原生导航，不把 console 文字复制成假聊天记录。

合同/依赖编辑经有权限的命令提交，并做乐观版本检查；修改正在执行的合同需要 owner 明确变更并使旧执行失效，不静默替换。用户不必按 Accept，Reviewer 通过后由宿主更新；UI 若保留人工干预按钮，必须显式区别于自动独立验收。

### 6.6 Milestones / Runs

Milestones：按时间列出计划、已汇报、替换、取消状态。每条展示标题、criteria、报告、相关 task/证据、决策变化、时间及资源；点击可打开原始报告。默认只在汇报时通知用户，普通 task 完成不逐条打扰。报告为通知，不是 approval gate。

Runs：表格按 owner/Executor/Reviewer 分组或筛选，显示当前和历史 session、task、attempt、model、state（queued/running/waiting/finished/failed/canceled）、start/end、elapsed、last event、token（有数据才展示）、错误和重试。对 owner 展示当前等待对象及 next wakeup；打开实际 trajectory。技术信息默认折叠，不在 Overview 堆满 ID。

UI 总体要求：延续 DSH 原生色彩、字体、暗色模式和布局；密度接近 Linear 的 issue list；不做大量大号 KPI 卡片或重复工具条。Skeleton/loading/error/empty 状态明确；实时刷新基于上游 revision watch 或现有宿主事件，不每次刷新重挂载全部页面；切换 tab、重连与刷新后信息一致。浏览器端绝不能成为任务状态权威。演示数据与真实运行隔离。

## 7. 端到端验收：以用户实际场景为准

测试用 fixture 可以先使用一个可确定性评分的软件任务（例如调查两个本地实现，发现方案 A 不可用，改用 B，实现并独立测试），随后用真实 AutoResearch 小任务验证通用性。模拟 fixture 不等于真实模型 E2E。

### 场景 A：自主路线探索与修订

1. 用户只创建一个 Long term 目标并授权资源，不提供详细任务序列。
2. owner 创建两个并行 Research decision tickets，后续决策依赖二者；Map 保留未清晰 Fog。
3. Executor A 返回可复核事实，Reviewer PASS；Executor B 提交不充分，Reviewer REVISE，第二 attempt 才 PASS。
4. owner 每次被终止事件唤醒；完成 TaskEvaluation 并吸收新事实；发现原路线 A 不可行，显式取消/替换依赖，产生之前未规划的新 ticket；不自动解除取消任务的知识依赖。
5. 新任务自行完成独立验收；owner 汇报 milestone 后无需人输入继续运行；最后生成结果，释放 schedule/claim/资源。
6. 用户在 UI 可以从目标点开每个 task 的角色、合同、尝试、验收、原始材料、最终评价和原生会话。

通过标准：真实执行了新的分支，不是生成建议；没有人工创建后续任务或点击验收；运行轨迹能证明路线改变与依赖解除的依据。

### 场景 B：证据不足也能结束

没有找到满足目标的材料、实验受限或所有备选价值不足。owner 自主关闭/暂缓，报告已完成调查、未完成范围和下一步事实需求。不得为输出正结果强行生成候选，不把工程失败当科研负结论。科研结论在领域 Skill 与合同里处理；核心 Loop 不需要知道科学变量。

### 场景 C：运行可靠性与权限

| 测试 | 必须结果 |
|---|---|
| CLI exit 0 但没有必需提交 | 不 Accepted，保留明确失败或待提交状态 |
| 文件已落盘、提交回执丢失 | 恢复提交或查询已提交结果，不重复执行 |
| Executor 试图自行 PASS 或写 Done | 拒绝 |
| Reviewer 使用旧 submission/epoch | 拒绝 |
| 同时 dispatch 或重复任务事件 | 至多一个有效 claim/决策实例，不重复消耗 |
| owner 睡眠，任务验收完成 | 自动唤醒并吸收，随后可派发下一任务 |
| 无事件等待 | 定时兜底唤醒一次；没有合法后继则终止或重新调度，不永久悬挂 |
| Host 重启 | 恢复 owner、待处理事件、任务/attempt 与等待；不重复已完成任务 |
| 用户 stop 与晚到的 review/wakeup 竞争 | stop 优先；不得再派发；旧提交无效 |
| 预算耗尽/低成本模型故障 | 有界恢复或结束，不自动升级高价模型 |
| Skill 不存在/未加载 | 阻断或重新规划，不悄悄运行不同合同 |
| 页面刷新与重连 | 同一数据库投影，保留真实活动；无虚假进度或重复任务 |

必须执行至少一次真实模型 E2E，且全过程无人工中途调度。启动前用户授权的费用和权限不等于每个 task 需要人工确认。若真实模型或权限不可用，报告未验收，不以 mock 结果代替。保留日志、SQLite/事件快照、关键页面截图（Overview、Issues、Detail、Runs）、模型与配置版本。

## 8. 实施顺序与交付清单

按依赖推进，不要求一开始建设全部 UI：

1. 盘点旧代码与数据、锁定上游版本，在隔离 profile 试装首选基座；列复用清单与迁移映射。检查 `plugins/llm-cursor-cli/src/cli.ts` 已审计的 `buildAgentArgs()` 固定 `--mode ask` 问题，执行/验收必须具备实际工具调用或宿主可靠代提交；adapter/prompt/protocol 的具体修改需对照源码。
2. 先让 Task 基座支持正式 role/skill/contract、独立 reviewer、attempt、最终评价与安全状态迁移；完成单 Task 的 real submit→review→revise→pass 测试。禁用基座默认人工门作为自治任务的必经步骤，但保留明确授权/独立 reviewer 检查。
3. 实现 Long term owner、Map/Fog/Frontier、任务事件、等待与 schedule、终态。接通 Step 2；证明两个任务的结果能改变依赖，触发新任务；去除 research 的旧调度路径。先验证主闭环再优化页面。
4. 在可复用页面上实现 Overview/Issues/Detail/Milestones/Runs（参考第 6 节），完成完整状态投影。真实数据流先于视觉装饰。
5. 完成场景 A/B/C，实际运行新 profile；提交变更、测试命令及输出、实测截图、关键轨迹与资源记录、旧插件停用和可回退步骤、尚未完成的项。没有通过真实运行的功能不得声称交付成功。

最终交付包括：运行中的核心 Loop、更新后的 Long term/Task 插件、停用 research 调度后的配置、迁移/回滚说明、实际端到端证据。第一优先级只实现以上闭环；不要加 SuperAgent、RSI 自进化和科研专用编排，不以未来功能作为当前完成条件。

---

## 给 Coding Agent 的最后说明

核心不是“实现一个多 Agent 看板”，也不是“重做一个科研工作流”。核心是：一个拥有长期目标的 Agent 可以自己发现还不知道什么、生成当前真正需要解决的 Task、为 Task 设计合适的 Executor 与 Reviewer、可靠地完成执行和独立验收，并把获得的新认识用于下一次路线决策。所有页面、数据对象、事件和 Skill 的设计都要服务这个闭环。若实现方案存在冲突，先保证闭环和真实状态，再做界面和抽象扩展。
