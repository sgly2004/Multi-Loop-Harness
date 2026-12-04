# Long term Loop：迁移与回滚

## 复用

- 任务权威来自 [DSH-taskboard](https://github.com/shengsheng90/DSH-taskboard) commit `69a3db3b46ee04a960968af64a26f0ac901c82a5` 的 `domain/` 与 `sqlite/`。上游 sqlite 与 lifecycle 测试 26 项已通过。
- 本地 DeepSeek Harness 是 `0.2.3-alpha.3`，上游 peer 锁定 `0.1.6-alpha.1`。因此没有挂载上游 Typert 页面和 `TaskboardAutomationCoordinator`，避免第二套派发器。
- 扩展了 owner 开放派发，以及 reviewer 在已落库的 PASS / REVISE / REJECT 之后才能 accept、退回或取消。执行者不能把自己标成完成。

## 运行链

- 新循环在 `plugins/longterm`。Wayfinder 插件改为它的入口，侧栏名称是 Long term。
- 旧 `task_*` 工具和科研调度工具不再注册。对应插件已移到 `Archive/`。
- 数据库是 `.dsh-home/longterm/longterm.sqlite`，不覆盖 `research-harness`。

## 回滚

1. 把 `Archive/task`、`Archive/autoresearch`、`Archive/research-harness` 移回 `plugins/`，再恢复 Wayfinder 入口和 profile 里的插件列表。
2. 旧科研库没有被这条链写入。
3. 停掉新的 preview 或 real run 进程后再恢复旧插件，避免两套调度同时运行。

## 验证记录

脚本化闭环（不是真实模型）已通过 `node --experimental-strip-types --test plugins/longterm/test/loop.test.ts`：

- 场景 A：并行探针、方案 B 先 REVISE 再 PASS、取消方案 A、替换汇总依赖、新任务「实现方案 B」、里程碑后结束。数据库在 `workspace/longterm-evidence/scenario-a.sqlite`。
- 场景 B：没有材料时以 exhausted 结束，不另造正结果。
- 场景 C：无提交不通过、重复提交不重复执行、执行者不能验收或拖到 done、旧提交拒绝、停止后旧验收拒绝、技能缺失不派发、换模型被拒绝、重启能看到未结束的 attempt、等待有一次定时唤醒。

页面截图（同一份场景 A 数据库，预览 `http://127.0.0.1:8766`）：

- `workspace/longterm-evidence/overview.png`
- `workspace/longterm-evidence/issues.png`
- `workspace/longterm-evidence/detail.png`
- `workspace/longterm-evidence/runs.png`

真实模型端到端已完成。用户只给出目标「算出 f(4)」。模型 `grok-4.7-medium`，CLI 版本 `2026.12.02-8b70b6c`，单次调用超时 240 秒。第一次 150 秒超时的记录留在同一次排查里；成功的一次没有中途人工调度。

- 日志：`workspace/longterm-evidence/real-run.log`，事件：`workspace/longterm-evidence/real/loop.jsonl`，库：`workspace/longterm-evidence/real/real.sqlite`。
- 状态 `completed`，7 次模型调用，耗时 788146 ms。Owner 先把两个实现都标进 Fog，只创建探针任务。Executor 用工具实际调用：`impl/a.js` 抛出 `scheme A unavailable: missing native binding`，`impl/b.js` 的 `f(4)` 返回 17。独立 Reviewer PASS。Owner 吸收后写里程碑「放弃 impl/a.js，改走 impl/b.js」，Fog 清空，再创建落盘任务。第二次验收通过后结束。
- 交付文件 `workspace/longterm-evidence/real/ws/result.json` 为 `{"scheme":"impl/b.js","value":17}`。
- 页面是这份库的投影，预览 `http://127.0.0.1:8767`：`real-overview.png`、`real-issues.png`、`real-detail.png`、`real-runs.png`。

这次真实运行没有走出 REVISE、显式取消后替换依赖、证据不足结束、无提交拒绝、停止抢占和宿主重启。这些仍只由脚本化测试覆盖。DSH 应用内页面和原生会话深链没有在运行中的 profile 里打开；Runs 里的会话是 Cursor chat / 本地 session id。
