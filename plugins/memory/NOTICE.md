# 迁移说明

## 直接迁入

- `vendor/dsh-memory/`：`text.js`、`markdown.js`、`search.js`、`fsutil.js`
  - 来源：https://github.com/douglarek/dsh-memory
  - commit：`00c8493cf81ac5d2229f666a348a1a705c4bf916`
  - 许可证：MIT
  - 未改这些文件。检索用它的 CJK 分词和 BM25。没有迁入它的 `store.js`：那套目录把 `MEMORY.md` 当成由 topics 生成的索引，和这里 L2 笔记、L3 wiki、L4 有界注入不是同一层。
- `vendor/claude-cookbooks/prompts/`：`lead_system.md`、`analyzer_system.md`、`organizer_system.md`
  - 来源：https://github.com/anthropics/claude-cookbooks `managed_agents/example_data/memory_distill/prompts`
  - 许可证：MIT
  - 文件按上游原文保存。运行时在提示词后面追加输出合同：分析器写独立候选 JSON，组织者写变更集，不并发改同一份 `MEMORY.md`。`memory_distill_utils.py` 依赖 Claude Managed Agents API，没有迁入。

## 读过但没有搬运行时

- OpenClaw `extensions/memory-core` 只注册宿主工具，搜索实现在 OpenClaw runtime，并且 `buildFtsQuery` 只保留 ASCII token，不能做中文检索。
- OpenClaw memory-wiki / gateway / cron 没有迁入。
- haitang1/dsh-memory 的 `automation.js` 绑定它自己的 store 和调度循环。原子写用的是上面 douglarek `writeFileAtomic` 的同一做法（临时文件后 rename），没有再装第二套 store。
- memsearch 需要向量服务，本期不作为依赖。
