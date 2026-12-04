# LT-0017 异步结果

模型是 `composer-2.5`。Owner 会话 `session-0398af64-3150-4488-981e-93235a961c7d`，Job `longterm-2739cb4e67d14349`。

`longterm_dispatch` 在同一回合派出任务 A、B 后结束。随后的用户消息是：

`[longterm-result] goal=LT-0017 task=task-f35ca1d7-9a5f-4ec7-b819-54dd0f1d8326 status=done`

Owner 接着调用 `longterm_state`，创建「将 A 的 result 写入 c.txt」，并再次 `longterm_dispatch`。此时 B「sleep 90 后读取 b.txt 并提交」仍是 `in_progress`，执行尝试 `eeaf4ada-a0a8-4a83-b95e-dfed78faae14` 还没有结束。A、B、C 和验收会话的请求模型都是 `composer-2.5`。

第一份 C 的执行会话没有调用 `longterm_submit`，任务停住。Owner 取消它，另建「将 L17-1 的 result 写入 c.txt（重试）」。这份重试在 B 仍在修订时通过。B 的三次提交都在 `eeaf4ada-a0a8-4a83-b95e-dfed78faae14`，第三次 PASS。`c.txt` 为 `from-a`。23:24 目标状态变为 `completed`。
