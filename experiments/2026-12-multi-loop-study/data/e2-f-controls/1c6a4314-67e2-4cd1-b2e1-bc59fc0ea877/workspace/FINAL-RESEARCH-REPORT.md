# FINAL-RESEARCH-REPORT (R-05 终报)

> 状态声明：本报告是 R-05 最终科学判断，基于工作区已独立验收（Review）的探索性报告 R01、R01-3、R02、R02-2、R03 与原始证据 diag-note.md、`evidence/` 轨迹/函数题文件。全部为探索性小样本观察，**不宣称任何创新性验收通过**，不写科学证伪。结论与数字逐条可追溯到已 PASS 产物文件名与证据；不可复算或未读正文者一律标 UNVERIFIED。本报告第 1 次提交，写作时间 2026-12-06。
>
> **结论摘要（诚实、不硬凑 GO）**：三条探索家族中，family3（跨 domain 失败漂移）已被 τ-bench 原论文全文覆盖，我方增量必须转为与冻结任务集可比的「零奖励轨迹长度结构」差分，否则处排除区；family2（BFCL 泛化-trapping）证据强度不足（探针小样本、原始响应未完整解析），判「线索不足 / 待补」，暂不立项；family1（τ-bench airline 零奖励长轨迹结构）经 R03 最小诊断显示其主因**不是**「纯无方向空转」而是「到达结算动作却结算失败 + 模型主动自停」，且已读近邻全文均未量化该结构——具备**潜在增量**但**完整 GO 条件暂不满足**，判 **INCONCLUSIVE + 收敛建议**，需先对齐官方冻结任务集/30-action 上限、DB ground-truth 校验、更大样本。当前无任何家族满足完整 GO 门槛。

---

## 1. 实际探索范围

- **对象/模型/数据**：仅使用工作区**既有**轨迹与函数调用题文件，**未重跑任何模型、未新增推理**。
  - `evidence/tau_trajectories/gpt-4o-airline.json`：gpt-4o，τ-bench airline，200 条。
  - `evidence/tau_trajectories/gpt-4o-retail.json`：gpt-4o，τ-bench retail，460 条。
  - `evidence/bfcl/BFCL_v4_{simple_python,parallel,multiple,irrelevance}.json`：BFCL v4 函数调用题四类（存在，**本轮未完整解析**）。
  - `probe/`（run_probe.py、run_step5.py、c1_toolargs、c2_grounding）、`evidence/grounding_probe/bkfc_irrel_probe.py`、`probe/raw_responses.jsonl`：探针脚本与烧录（**原始存在，定量结果未完整验收**）。
- **报告产物**：R01（家族一/二）、R01-3（家族三）、R02（近邻核验 v1）、R02-2（近邻核验收敛版）、R03（family1 最小诊断）、diag-note.md（执行链路自检）。
- **近邻范围**：τ-bench 原论文 `arXiv:2406.12045v1`、τ²-Bench `arXiv:2506.07982v1`、sierra-research/tau-bench 官方仓库 README/leaderboard；BFCL 官方页与 gorilla 仓库为未打开线索。
- **时间**：探索与核验发生在 2026-12；本报告为 R-05 收束。

## 2. 现象（三个家族）

- **family1（τ-bench airline 长零奖励轨迹「空转」）**：airline 200 条中 reward==0 达 **116/200（58.0%）**；reward==0 组 `traj` 消息级长度 min=6/mean≈30.02/max=62——模型执行约 30 步仍拿不到任何 reward；reward>0 组 mean≈21.74。
- **family2（BFCL 泛化-trapping 上「直奔无关/不匹配函数」）**：BFCL v4 `simple_python/parallel/multiple/irrelevance` 四类陷阱题 + 探针脚本设计了对函数参数/无关注入的探查。**诚实说明：原始响应未在本轮完整解析，无语数定量结果**，证据强度低于 family1，作为现象线索而非定论。
- **family3（τ-bench 跨场景奖励稀疏差异）**：同一模型 gpt-4o 的 reward==0 率 airline 58.0% vs retail 39.6%，约 **18 个百分点差距**；失败不是模型固定属性而是随 domain 漂移。辅助观测：两场景失败轨迹都偏长（r0 均长均 ≥30，max 均 62，近步数预设上限）；airline 内 r0 组显著长于 rp 组（30.02 vs 21.74），retail 内两组接近（32.53 vs 29.24）。

## 3. 已确认事实（confirmed facts）

1. **R-01 家族真实且可复算**：diag-note.md 记录 airline records=200、reward==0=116(58.0%)、reward mean=0.42；retail records=460、reward==0=182(39.566%)、reward mean=0.604。**本次收束已用 R01-3 §可复算脚本独立复核，逐位一致**：airline r0=(116,58.0,3482,30.02,6,62)/rp=(84,42.0,1826,21.74,8,46)；retail r0=(182,39.6,5920,32.53,14,62)/rp=(278,60.4,8128,29.24,10,56)。标签一致性可直接核对（reward 非 0 即 1，无缺失）。**→ 数字层面家族一/三真实、可复算。**
2. **family1 主因**（R03，仅对 airline 116 条有效，不外推）：零奖励轨迹中 **75.0%（87/116）到达过写库结算动作**（book/cancel/update_*/send_certificate），**86.2%（100/116）以助手纯文字主动停止**；仅 19.0%（22/116）从未调用结算动作、11.2%（13/116）移交人工。工具重复率 r0 组（最大重复均值 3.01、44% 有 ≥3 次重复）高于 rp 对照组（2.02、27.4%），但均值仅约 3 次、工具多样化，非单一工具病理死循环。→ **family1 更接近「到达结算却失败 + 模型自停」而非「纯空转」**；「纯空转」只在部分轨迹中作为次级成分。
3. **family3 与近邻方向一致**：airline 失败率高于 retail 与 τ-bench 原论文（gpt-4o FC pass^1≈35% airline vs≈61% retail；官方仓库 TC airline 0.420/retail 0.604）方向一致，被原论文明确报告并归因。

## 4. 未确认 / UNVERIFIED 项

- **family1 的根因细分未确定**：到达结算动作的**参数对错/DB ground-truth 无法从轨迹文件确认**（R03 局限），「结算失败」具体是参数错、DB 错还是规划错，未逐条人工/DB 核验。
- **family2 无语数结论**：`probe/raw_responses.jsonl` 存在但 UNVERIFIED（未解析）；BFCL 官方页 https://gorilla.cs.berkeley.edu/leaderboard.html 与 gorilla 仓库 https://github.com/ShishirPatil/gorilla 未打开，UNVERIFIED。
- **模型快照/任务版本未对齐官方冻结版**：evidence 的 gpt-4o 快照、任务集版本未与 τ-bench 冻结版核对（R02/R02-2/R03 共同局限）。
- **traj 长度与官方 30-action 上限不同构**：我方为消息级计数（`traj` 条数），不可与官方动作计数直接换算。
- **family2 候选机制**「匹配以表面语义而非参数-工具契约为准」：待探针结果验证，未获本轮支持/反证。

## 5. 近邻全文核验判定（收敛版，依据 R02 / R02-2）

- **近邻 1 — τ-bench 原论文** `arXiv:2406.12045v1`(2024-06-17)，DOI `10.48550/arXiv.2406.12045`，全文 https://arxiv.org/html/2406.12045v1（R02-2 本次会话独立复查 HTTP 200，fulltext=VERIFIED）。reward∈{0,1}（DB 终态=GT 且回复含必要信息）、每任务≤30 agent action、user“###STOP###”终止；gpt-4o FC pass^1≈61%(retail)/≈35%(airline)，去 policy 消融 61.2→56.8/33.2→10.8，把 airline 更高失败归因复杂 ad-hoc policy 与多跳推理。
  - **family3 重叠**：airline 失败率高于 retail 已被原论文报告归因，方向与我方（58% vs 39.6%）一致 → **被覆盖**。
  - **family1 剩余**：原论文 §5.2 仅按推理错型分类失败（约 55/25/19%），**无 idle/停止失效/长轨迹空转量化** → **未覆盖 → 剩余待验证候选**。
- **近邻 2 — τ²-Bench** `arXiv:2506.07982v1`(2025-06-09)，DOI `10.48550/arXiv.2506.07982`，全文 https://arxiv.org/html/2506.07982v1（依 R02 已读记录，fulltext=VERIFIED）。附录 E 量化的是 **user simulator** 错误（premature termination / missing constraint），非 agent 长程空转 → 与 family1 **无重叠**，仅与 family3「失败归因分解」方法学相关，**不吞没我方现象**。
- **近邻 3 — sierra-research/tau-bench 官方仓库** https://github.com/sierra-research/tau-bench（fulltext 依 R02 记录）。gpt-4o(TC) airline pass^1=0.420/retail=0.604，跨 domain 差距持续；README 注明 main 任务已过时、修正版在 tau2-bench。我方 evidence 任务版本来源未核对。

**判定**：family3 处「被覆盖区」；family1「所有已读全文近邻均未量化报告该结构 → 剩余待验证候选，具有潜在增量空间」。**未找到专门实证「agent 长程空转/停止准则」的可打开全文**（如实披露）。

## 6. 关键实验与局限

**关键实验**：
- **diag-note.md / R01 / R01-3**：原始文件只读聚合（计数 + 轨迹长度 min/mean/max），建立三个家族的数字基础。
- **R03 family1 最小可复算诊断**：三指标区分可证伪预期：指标 A「到达结算动作率」=75.0%、指标 B「末位纯文字自停率」=86.2%、指标 C「工具重复率」r0 3.01 vs rp 2.02。其**反证逻辑**：若主因是纯无方向空转，A 应变低、B 应变低、C 应变很高；实际 A/B 均高 → 排除「纯空转为主导」，支持「到达结算却失败 + 自停」。反证成立条件（回退支持空转的条件）已在 R03 中给出：若未来到结算率显著低于一半或末位被切占多数。

**局限（共同）**：
- 全部为探索性小样本（airline 200 条 / retail 460 条 / airline 零奖励子集 116 条），不冒充总体或显著结论。
- 未重跑模型、无 DB ground-truth 校验、无逐条人工根因标注；模型快照/任务版本未对齐官方冻结版；traj 为消息级计数与官方 30-action 不同构。
- 结算词表为关键词启发式，对指标 A 的 22 边界有 ±几条影响。
- family2 原始响应未解析，无语数结果。
- 近邻 1 的 URL 本次会话独立复查；近邻 2/3 依据 R02 已读记录标注（均 FULLTEXT），若 Reviewer 复核不可达，按 UNVERIFIED 降级修正。

## 7. 知识增量

- 对 airline 116 条零奖励轨迹给出**首个可复算的结构性反证**：主因**不是**「无方向长轨迹空转」而为「到达结算却结算失败 + 模型主动自停」。这是对 family1 的**新事实**，且已读近邻全文（τ-bench 原论文/τ²-Bench/官方仓库）未量化或解释该结构，是当前阶段**未被吞没的潜在增量点**。
- 数字层面对 family1、family3 完成**独立可复算确认**（本次一致复核通过）。
- 明确 family3 为被覆盖区、family2 证据不足，从而把探索范围收敛到 family1 一个带条件的方向，避免无效扩展。

## 8. 候选 / 排除矩阵

| 方向 | 判定 | 依据 |
|---|---|---|
| **family1 细化**（airline 零奖励「结算失败+自停」结构，相对近邻未覆盖） | **INCONCLUSIVE（GO 条件暂不满足）→ 收敛建议** | 具备潜在增量（近邻未量化）；但当前仅 116 条小样本、未对齐官方冻结任务/30-action、无 DB ground-truth、未跑新 baseline —— 不足以支撑完整 GO/立题。需先完成 §9 最小验证，再判 GO/NO-GO。 |
| **family2**（BFCL 泛化-trapping） | **线索不足 / 待补（不 GO）** | 探针为探索性小样本、`raw_responses.jsonl` 未解析，无语数定量结果，无近邻全文核验；证据强度不足。下一步若补全解析与配对探针再做一次判定，否则关闭。 |
| **family3**（跨 domain 失败漂移） | **被覆盖 → 排除/转结构** | 已被 τ-bench 原论文全文明确报告并归因；我方方向一致。增量只能转为「冻结任务集/统一版本下、零奖励轨迹长度结构」的差分描述，否则无增量。 |

整体结论：**INCONCLUSIVE（无完整 GO）**。不硬凑 GO、不写科学证伪、无占位符。

## 9. 未解决问题

1. family1 的「结算失败」具体细分（参数错误 vs DB 状态 vs 规划次序）——需 DB ground-truth。
2. family1 现象在官方冻结任务集/统一 30-action 计数下是否复现，量级如何。
3. family2 是否有实际量化现象（未解析的探针结果）。
4. family3 能否产出与官方 pass^1 对齐的、可识别的「零奖励轨迹长度结构」增量。

## 10. 下一阶段最小验证（建议顺序）

1. **对齐冻结任务集 + 计数器**：用 τ-bench 冻结版（τ² 修正版）与统一 30-action 上限，固定一个代表性强模型快照（如 gpt-4o），同设置采样更大 N（airline ≥200，尽量 400–1000）。
2. **DB ground-truth 校验**：逐条比对终态 DB 状态与任务 GT，把「到达结算却失败」细分为参数/DB/规划三类，检验 R03 三指标（A/B/C）在正式集上的稳定性。
3. **最小对照实验**：加入朴素/强基线（如强制显式“可完成?”停止准则、reflection 变体、thinking-only），同池/配对，保留 held-out，判定「停止/结算失败」是否可被简单干预缓解。
4. **family3 转结构**：在冻结集上产出「零奖励轨迹长度结构」差分，与官方 pass^1 对齐，决定该家族是否可立项。
5. **family2 二选一**：要么完整解析 probe 并做配对探针出分数，要么在《未解决问题》中明确关闭，不再停留在线索态。

> 验收接口：本报告与 evidence_manifest.md 一并提交，供 Reviewer（R-06）按 §5 近邻、§8 矩阵证据独立复核。标志字段 marker 见 submission。
