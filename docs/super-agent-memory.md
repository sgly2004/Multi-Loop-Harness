# Super Agent 与 Memory

基准仍是 `4284516`。Agent Loop、Task Loop、Long Term Loop 没有重写。这一层只加秘书、原始记录和记忆。

## 边界

- Context 保存原始记录。它不保存认识，也不复制 DSH Session 日志。
- Memory 保存笔记、wiki 和有界的 `MEMORY.md`。检索用 douglarek/dsh-memory 的中文 BM25，不启向量库。
- Dreaming 读 Cookbook 的 Lead / Analyzer / Organizer 提示词。分析器只交候选 JSON，组织者交变更集。发布前做来源、凭据和版本检查。模型的 PASS 不会单独把内容写成事实。
- Super Agent 记录意图、绑定、收件和简报。周期要求走宿主 Schedule，传达走已有会话的 followup。它不创建第二套执行器。
- 执行模型和验收模型分别写在任务合同里，Owner 仍用目标的授权模型。

## 数据

- `context/context.sqlite`：`records`、`subscriptions`、`timeline_config`。
- `memory/{global,workspaces/<scope>}/{notes,wiki,MEMORY.md}`，外加 `revision.json` 和 `dreaming/reports`。
- `secretary/secretary.sqlite`：`intents`、`inbox`、`briefs`、`config`。
- 原生日程仍在 `storages/schedule.json`。任务和路线仍在 Long term / Taskboard。

## 触发

- 用户或工具调用 `context_append`、`memory_write`、`intent_put`。
- `agent/created` 时注入不超过预算的核心记忆，并标明它不能扩大权限。
- Long term 的事件和任务终态进入秘书收件。授权事项固定为 `needs_user`。
- 整理由 `POST /api/memory/dream` 启动。没有 DSH 会话时返回 503，不假装已经整理。
- 本机时间线默认关闭。只有打开后才读前台应用名。会议录制没有做。

## 迁移

见 `plugins/memory/NOTICE.md`。
