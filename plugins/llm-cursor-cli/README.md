# @local/dsh-llm-cursor-cli

DeepSeek Harness 原生 `LlmAdapter`：把调模型层替换为官方 Cursor CLI
`/Users/liuqiyuan/.local/bin/agent`。DSH 的系统提示词、技能、沙箱和
`task_*` / `research_*` 工具仍由 DSH 自己执行；CLI 只用 `--mode ask`
做纯推理，工作区是不含 `.cursor/mcp.json` 的空隔离目录。

## 机制

- 注册 provider 路由 `cursor-cli`，模型目录可在 `cordis.patch.yml` 配置，默认包含已在本机 `agent models` 验证过的 `composer-2.5` 以及若干 Claude / GPT / Grok 模型。
- `finish.replayState.response` 记录 `{ kind, version, cursorChatId, syncedCount, prefixHash, model, toolsHash? }`。
  `prefixHash` 是对 `messages.slice(0, syncedCount)` 的稳定 SHA-256（只哈希角色与模型可见 content，不含 message id / source / replayState）。`syncedCount` 等于「本轮请求历史 + 本轮新 assistant 消息」。
- 下一轮 `stream()` 入口仅当 `model` 相同、`toolsHash` 相同，且 `hashPrefix(options.messages.slice(0, syncedCount)) === prefixHash` 时，才走增量 `--resume`：只把 `options.messages.slice(syncedCount)`（新的 user 或 `tool_result`）发给 `agent -p --mode ask --resume <cursorChatId>`，不重复发送上文。
- 一旦 compaction / fork / 历史改写导致 `prefixHash` 不一致，或模型变化，就自动 `agent create-chat` 开新 `cursorChatId` 并全量重同步。
- 工具协议：把 `options.tools` 注入提示词，要求模型输出
  `<dsh_tool_call>{"name":"...","arguments":{...}}</dsh_tool_call>`。
  适配器解析后按 DSH `StreamChunk` 发出 `text` / `tool-call`（`arguments` 保持原始 JSON 字符串），在 `finish` 前发 `usage`，`finish` 之后不再发 chunk。
- 遵守 `options.signal`：中止时杀掉 `agent` 子进程。

调试日志默认写到
`/Users/liuqiyuan/Documents/RSI/dsh-rsi/workspace/llm-cursor-cli-logs/adapter.jsonl`，
每轮会记录 mode、`cursorChatId`、incremental 消息数和增量字节数。
