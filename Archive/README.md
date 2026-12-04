# Archive

这些插件已经退出运行链，避免和 `plugins/longterm` 的通用循环混在一起。

- `task`：旧任务工具和看板
- `autoresearch`：旧科研调度。工具已不再注册
- `research-harness`：上面两者共用的固定阶段存储
- `doc`：当时为这三个插件写的说明

当前入口是 `plugins/wayfinder`，循环实现在 `plugins/longterm`。
