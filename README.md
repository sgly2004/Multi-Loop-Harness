# Multi-Loop-Harness

DeepSeek Harness 之外的长期 Agent 循环。官方运行时是本地的 `deepseek-harness/`（[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) `0.2.3-alpha.3`），不纳入本仓库。

## 当前插件

- `plugins/longterm`：通用 Execute–Review Loop
- `plugins/wayfinder`：Long term 在 DSH 里的入口
- `plugins/taskboard`：复用 DSH-taskboard 的任务存储、关系和状态
- `plugins/llm-cursor-cli`：Cursor CLI 模型适配
- `plugins/context`：原始记录
- `plugins/memory`：笔记、wiki、核心记忆和整理
- `plugins/super-agent`：秘书
- `plugins/shell`：三栏工作台

## 已停用

`Archive/` 保存上一轮固定阶段的 Task、AutoResearch 和 research-harness。它们不再挂到运行中的 profile，只留作对照。
