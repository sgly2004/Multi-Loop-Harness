# Multi-Loop Harness 实验分析交接

这是 2026 年 12 月 7 日的工程修复与实验记录。先读下表的机器可读入口，再按 trial ID 检查响应、评估及产物。完整未脱敏记录由原操作工作区留存。

| 阶段 | 分析入口 | 读数边界 |
| --- | --- | --- |
| E1 | [60 个样本](data/e1/adjudicated.jsonl) · [分类统计](data/e1/adjudication-summary.json) · [历史 cost rows](data/e1/public-cost-rows.json) | 一行一个执行尝试。会话级成本可能被多次引用，按实际会话 ID 去重。样本行指向只含可公开事件字段的压缩轨迹。 |
| E2 | [覆盖状态](data/e2-first-batch-status.json) · [A/B](data/e2-ab-native/index.jsonl) · [C](data/e2-native-c/index.jsonl) · [D](data/e2-native-d/index.jsonl) · [F](data/e2-f-controls/index.jsonl) · [独立验收](data/e2-eval-standard.json) | 八个重建状态的试跑。A/B 记录恢复失败，E 缺授权模型。区分正式提交、文件检查、拒绝理由与实质正确性。 |
| E3 | [32 格台账](data/e3/matrix.json) · [A0/A1 基线](data/e3/baseline.jsonl) · [冻结输入](data/e3/manifest.json) · [分析 A3 两次尝试](data/e3/analysis-A3-attempts.json) | 16 个 Flash 单元有结果，其中 3 个超时。16 个第二模型单元缺授权。PPTX、生成代码、外部检查及脱敏会话事件按单元保留。 |
| E4 | [单元台账](data/e4/ledger.json) · [27 条尝试](data/e4/results.jsonl) · [配对结果](data/e4/SUMMARY.md) · [原始请求与产物目录](data/e4/runs) | 24 个 Flash 单元有可评分记录，另有 3 次 429 首尝试。第二模型未运行。P1 可选协议也被模型执行，不能把 P1/P2 当成干净的协议义务对照。 |

## 工程与出处

- 基础工程和交接位于此分支继承的 `3c34634`。定位过的确定性故障、复现和补丁见 [Issue #28](https://github.com/sgly2004/Multi-Loop-Harness/issues/28#issuecomment-7463361423) 和 [63 项测试的原始输出](data/integration-tests.txt)。
- OpenDesign 的 [补丁](data/open-design-fix.patch) 及 [发布源码](../../plugins/open-design) 来自已验证的本地提交 `e231f0e`。冷热测试用本地替身核验真实子进程入参，热路径是重放。
- 原始定义和外部证据见 [LT-0020 事件](https://github.com/sgly2004/Multi-Loop-Harness/issues/33#issuecomment-7460832316)、[历史 cost rows](https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117) 和 [相关工作](data/RELATED-WORK.md)。

## 公开数据的范围

仓库公开。E1 只导出结构化审计、计量事件及历史产物索引。E2/E3 会话保留适合复核的路由、工具类型、用量和终止证据，选取受控运行的可见输出与可公开产物。完整历史 prompt、隐含上下文、原始 SQLite、凭据文件和 DSH 用户目录留在原工作区。E4 的受控输入、请求响应文件和产物完整纳入，路径和凭据类字符串经统一清理。

[FILES.json](data/FILES.json) 记录该导出包的实际校验值。运行 `python3 experiments/2026-12-multi-loop-study/verify_bundle.py` 可核对数据完整性与试跑分母。历史和试跑配置里的哈希仍对应原始文件；规范化路径后的导出副本以 FILES.json 为准。托管服务和工作区配置已清理，E1 历史抽样脚本与原运行脚本作为复现参考附带，重新调用模型需要各自配置授权环境。
