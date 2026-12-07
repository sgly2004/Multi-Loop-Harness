# Evidence Manifest (R-04 证据清单，随 R-05 终报)

> 状态声明：以下每一项标注**可复算 / 不可复算 / UNVERIFIED**。原始文件未改动；禁止占位符、禁止用报告覆盖原始数据。Reviewer 可从原始记录复算关键指标。核验时间 2026-12-06。

## A. 已 PASS（已独立验收）报告清单

| 报告 | 内容 | 关键证据值（可复算标注） | 来源证据 |
|---|---|---|---|
| `R01.md` | 现象家族一/二定义 | family1：airline reward==0 58.0%；reward=0 组前 50 条 traj len min=10/mean≈32.2/max=62 | 自 `diag-note.md` + 内联只读聚合，**可复算** |
| `R01-3.md` | 现象家族三（跨 domain） | airline r0=58.0%（116/200）/rp=42.0%（84/200）；retail r0=39.6%（182/460）/rp=60.4%（278/460）；r0 均长 airline≈30.02、retail≈32.53，max=62 | 复算脚本内联于报告 §可复算说明，**可复算**（本次已独立复核一致） |
| `R02.md` | 近邻核验 v1 | 三个近邻全文判定：family3 被覆盖、family1 未覆盖 | URL/DOI/章节记录，**fulltext=VERIFIED（依读取记录）** |
| `R02-2.md` | 近邻核验收敛版 | 近邻1本次会话独立复查 HTTP 200；区分 family3 被覆盖 / family1 剩余 | **近邻1 URL 可复算；近邻2/3 依 R02 已读记录** |
| `R03.md` | family1 最小诊断 | 指标 A 结算到达率 75.0%（87/116）、指标 B 自停率 86.2%（100/116）、指标 C 最大工具重复 r0 均值 3.01 vs rp 2.02 | 对 `gpt-4o-airline.json` 只读聚合，**可复算** |
| `diag-note.md` | 执行链路自检 | airline records=200、r0=116/0.58/mean0.42；retail records=460、r0=182/0.3957/mean0.604 | 命令+原始输出粘贴，**可复算**（本次复核一致） |

## B. 原始证据文件清单

| 文件 | 状态 | 说明 |
|---|---|---|
| `evidence/tau_trajectories/gpt-4o-airline.json` | **可复算** | gpt-4o airline 200 条；reward 直方图 {0:116,1:84}；字段 task_id,reward,info,traj,trial。本次只读复核通过。 |
| `evidence/tau_trajectories/gpt-4o-retail.json` | **可复算** | gpt-4o retail 460 条；reward {0:182,1:278}。本次只读复核通过。 |
| `evidence/bfcl/BFCL_v4_{simple_python,parallel,multiple,irrelevance}.json` | **存在 / 本轮未解析 → 部分 UNVERIFIED** | BFCL v4 函数调用题四类；定量结论未产生。 |
| `probe/raw_responses.jsonl` | **存在 / UNVERIFIED** | 家族二探针原始烧录，未在本轮完整解析。 |
| `probe/run_probe.py`、`run_step5.py`、`probe/c1_toolargs`、`probe/c2_grounding`、`evidence/grounding_probe/bkfc_irrel_probe.py` | **存在 / 原始** | family2 探针脚本；结果未完整验收，仅作线索。 |

## C. 近邻证据清单（Reviewer 可独立打开）

| 近邻 | 链接/记录 | 状态 |
|---|---|---|
| τ-bench 原论文 | `arXiv:2406.12045v1` (2024-06-17)；DOI `10.48550/arXiv.2406.12045`；全文 https://arxiv.org/html/2406.12045v1 | **fulltext=VERIFIED**；本会话独立复查 HTTP 200 |
| τ²-Bench | `arXiv:2506.07982v1` (2025-06-09)；DOI `10.48550/arXiv.2506.07982`；https://arxiv.org/html/2506.07982v1 | **fulltext=VERIFIED（依 R02 已读记录）** |
| sierra-research/tau-bench | https://github.com/sierra-research/tau-bench | **fulltext=VERIFIED（依 R02 已读记录）** |
| BFCL 官方页 / gorilla | https://gorilla.cs.berkeley.edu/leaderboard.html 、https://github.com/ShishirPatil/gorilla | **UNVERIFIED（未打开）** |

**可复算性约定**：A、B 中「可复算」项，可由上述原始 JSON 与报告内联脚本/手工验算独立重算；C 中「VERIFIED」表示全文已读核验，URL 可打开；标 UNVERIFIED 者不作出任何事实主张。
