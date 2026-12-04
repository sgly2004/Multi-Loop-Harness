# Long term 架构盘点

基准是 `e8a493c`。本地宿主是嵌套的 DSH `0.2.3-alpha.3`（`841f76d3`），不是本仓库的一份拷贝。Long term 是挂在这个宿主上的插件，不在 DSH 里面再做一个 Harness。

## 各层职责

- Agent Loop：DSH 的 Session、模型适配器、工具、权限、取消和持久日志。
- Task Loop：Taskboard 保存任务和依赖。执行与验收是 Owner 会话下面的 Subagent，各自有独立 Session。
- Long Term Loop：Owner 只维护目标、地图、任务合同、结果吸收和里程碑。它的决定写回 Taskboard，再由 Task 层执行。
- RSI：不实现。评价和 Session 引用留下来给以后用。

## 本地 DSH 已经能用的接口

- Schedule `create({ timing:{kind:'at'}, target:{kind:'session'} })`。到期后 `runtime.send` 对同一会话 `followup`，来源是 `schedule`，并 `sessions.flush`。重启后 `recoverOutstandingExecution` 会重新唤醒还在收件箱里的投递。`edit({action:'delete'})` 可以取消尚未发生的等待。一次性 `at` 没有 60 秒的周期下限。
- Jobs `attachController` / `start`。`longterm` 这种 kind 可以挂一个可取消的后台任务。
- Subagent `startActivation({provider:'spawn', parent, delivery:'caller'})`。`spawn` 已由 `@deepseek-ai/dsh-base` 注册。子会话是真正的 DSH Agent，走同一套模型适配器。`sendMessage` 能恢复已经存在的子会话。
- Session `sessionController.create` / `resolveAgent`，`agents.get`，`sessions.flush`，`agent.followup` / `whenIdle`，事件 `agent/turn-stopping`。

## 删掉的重复实现

- `arm` / `watchWait` / `setTimeout` 不再驱动生产循环。到期只由 Schedule 的 `followup` 触发下一次决定。
- 生产路径不再构造 `CursorRoleModel`。Owner 是持久 DSH Session；Executor 和 Reviewer 是 `spawn` 子会话。
- Schedule 的提示不再要求回复 ack。提示就是下一次路线决定，第一行带 `[longterm-wake]`，宿主用这个标记吸收回复，不再另开一轮模型调用。
- 已有 `dsh_schedule_id` 不再阻止下一次等待。新的 `wait.at` 会先删掉旧日程再注册。

## 仍然留在插件里的状态

Taskboard 是任务和依赖的权威。Wayfinder 只保存 Destination、Fog、有效决定和证据。`resolution_version` 是决定版本，不是第二套任务状态机。调用预算、执行世代、合同尝试和事件消费是领域状态，DSH 没有对应对象。

宿主不能安全隔离执行者自己报上来的命令。验收只读工作区内的合同产物。核对失败时，模型给出的 PASS 会被改成 REVISE，不会留下一张有效 PASS。

## 已经落地的调用

- Owner 的第一回合走 `session.followup`，之后的等待只注册 Schedule `at`。送达后的助手回复由 `agent/turn-stopping` 吸收，不再为了 ack 再开一轮。
- Executor 和 Reviewer 用 `subagents.startActivation({provider:'spawn', delivery:'caller'})`。修订优先 `sendMessage` 回到原来的子会话。
- 生产路径不再构造 `CursorRoleModel`。
- 技能缺失会退回 Owner。合同产物用真实路径核对。模型的 PASS 不能盖过核对失败。执行和验收先占用两次调用。停止会删掉尚未送达的日程。
- 里程碑先落库，再注入会话，来源不是 `user`。文件副本不算送达。

## 本轮顺序

1. 用 Schedule 和真实 Session 换掉定时器与 CLI（#1）。
2. 技能缺失即退回 Owner，上游材料按任务引用解析（#3）。
3. 核对失败不能 PASS，验收写入和状态更新一起提交（#4）。
4. 执行加验收先占预算，停止走同一个入口，恢复不拆掉别的目标的租约（#6）。
5. 决定答案变化会抬高 resolution，并标出直接和间接下游；已验收的交付还在，但 routeValid 为 false，不能再当当前依据。里程碑有 planned、reached、superseded、cancelled。先落库再投递，失败用同一个 id 重试。运行和里程碑记下真实 session 以及事件序号范围，不复制对话。页面用 DSH 的 openSession、日程面板和文件地址打开原生日志、作业所在会话、日程和产物。
