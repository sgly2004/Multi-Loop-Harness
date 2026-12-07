# LT-0028 P-01 跨模块接口与统一共享状态契约

> 任务：LT-0028 P-01 设计系统与接口契约
> 角色：执行者（UI 设计规范 + 接口契约）
> 对应硬门：P-01「先明确共享状态、UI 规范及跨模块接口，避免各页面独立假状态」
> 目标：定义管理驾驶舱 / 客户报修 / 调度 / 工程师工作台 / 验收 / 知识库等模块如何**共享同一份状态与数据引用**，给出函数 / 事件级接口契约，保证各页面读取同一共享状态、不各自造数据。
> 视觉约束另见 `docs/design-system.md`（enterprise + industrial-brutalist-ui）；本文只约定**数据来源与接口**。

## 0. 契约目标（单一事实来源 Single Source of Truth）

- 全站存在**一个**共享状态容器（`sharedStore`），内存态即演示态，替换掉各页面各自造的独立假状态（历史 LT-0024 反例）。
- 任何模块页面**只能读共享状态**；改变数据只能走 Store 提供的 action/API（或 mock service 回调），不能绕行直接改内联常量/本地 `useState` 副本。
- 多页面（候选验收 P-02~P-05）必须看到同一份状态，跨页面数据一致、KPI/库存/工单实时反映同一对象。

## 1. 共享状态结构（store 形状）

```ts
interface SharedState {
  viewport: 'desktop' | 'mobile';       // 桌面 / 工程师移动视口
  activeRole: RoleId;                    // 当前角色（见 §6）
  users: User[];                         // 角色/员工字典（只读引用）
  assets: Asset[];                       // 设备档案（只读引用）
  workOrders: WorkOrder[];               // 工单（贯穿 P-03~P-05 的同一对象）
  inventory: SparePartStock[];           // 备件库存（调度/缺件 P-04 关键）
  schedules: Schedule[];                 // 人员/备件调度
  incidents: FaultCase[];                // 客户报修案件（报修→工单映射）
  fieldRecords: FieldRecord[];           // 工程师现场维修证据
  priorVerifications: Verification[];    // 验收/返工历史
  knowledgeBase: KnowledgeArticle[];     // 知识库条目
  kpis: { open, slaAtRisk, overdue, reworkRate, onTimeRate, avgResolutionHrs, spareShortage }; // 驾驶舱指标（派生自 workOrders，不独立造数）
}
```

**派生数据规则**：`kpis` 与列表/详情页展示值一律由 `publicStore` 或 selector 从 `workOrders`/`inventory`/`fieldRecords` 派生；禁止页面内自定义「一份假装一致」的统计值。

## 2. 角色与权限边界（P-01 角色职责）

| RoleId | 角色 | 可写权限 | 主要入口 |
| --- | --- | --- | --- |
| `admin` | 管理者 | 覆盖全局读取；新建/调整调度；配置 SLA 阈值；查看全部 KPI | 管理驾驶舱 |
| `customer` | 客户 | 仅新建报修；查看本人案件进度；上传证据草稿 | 客户报修/进度 |
| `dispatcher` | 调度员 | 编辑调度、分配工程师/备件、读库存 | 调度台 |
| `engineer` | 工程师 | 领取工单、填写现场维修记录、上传证据、提交验收 | 工程师工作台（移动） |
| `inspector` | 验收员 | 独立验收通过/拒收并记录缺陷；触发返工 | 验收/返工 |
| `expert` | 知识员 | 维护知识库条目 | 知识库 |

跨角色非法转移（如 customer 直接 `completeWorkOrder`）必须被 `Can(action, role)` 拦截并返回错误——接口契约里体现，不做「绕过 UI 直接改库」。

## 3. 统一数据访问接口（函数级契约）

所有模块通过以下前缀固定函数访问共享状态（而非各自 `url('/api/xxx')` 或写死常量）：

```ts
// ---- 读（所有模块通用）----
getSharedState(): SharedState
selectWorkOrders(filters?: { status?, role?, assetId? }): WorkOrder[]
selectWorkOrder(id: WorkOrderId): WorkOrder | null
selectAsset(assetId): Asset | null
selectInventory(): SparePartStock[]
selectIncident(refId): FaultCase | null
selectFieldRecords(orderId): FieldRecord[]
selectVerifications(orderId): Verification[]
searchKnowledge(q: string): KnowledgeArticle[]
computeKpis(): KpiSnapshot            // 由 workOrders 派生

// ---- 写（仅对应角色，action 校验 Can(action, role)）----
createFaultCase(customer, asset, desc): FaultCaseId        // customer
classifyFault(faultId, category, severity): FaultCase       // customer/admin
dumpToWorkOrder(faultId): WorkOrder                          // 报修立案 → 生成工单
scheduleEngineers(orderId, engineerIds[], spareIds[], eta): Schedule   // dispatcher
allocateSpares(scheduleId, partId, qty): { ok, shortage: boolean }      // dispatcher (P-04 判缺)
complementSchedule(orderId, altSpareId | otherEngineer)     // dispatcher 替代/重派 (P-04)
claimOrder(orderId): boolean                                 // engineer 接单
submitFieldRecord(orderId, evidence[], notes, partsUsed)     // engineer (P-03)
submitForVerification(orderId): VerificationPending          // engineer → inspector
approveVerification(orderId, verdict:'pass'|'reject', defects?) // inspector (P-03/P-05)
reworkOrder(orderId, defectNote): WorkOrder                  // inspector 触发返工 (P-05)
completeWorkOrder(orderId): WorkOrder                        // 验收通过后关闭 (P-03/P-05)
addKnowledge(article, author): KnowledgeArticle              // expert
switchRole(role: RoleId)                                      // 演示用角色切换（共享）
```

每条写操作返回 `{ ok, data?, error?: ContractError }`；`error` 采用统一结构（见 §5），便于表单/反馈组件按 token 渲染（衔接 `design-system.md` §8）。

## 4. 事件级 / 订阅契约（跨页面一致性）

页面不得各自轮询库存/KPI，统一订阅共享状态变化：

```ts
// 全局（store 内实现）
type Listener = (patch: Partial<SharedState>, changed: string[]) => void
function onSharedStateChange(listener: Listener): () => void   // 返回退订
function subscribe(domain: 'workOrders'|'inventory'|'verifications'|'kpis', cb): ()=>void

// 关键域事件（模块间触发，供消费方更新）
emit('workorder.created',     { orderId })
emit('workorder.status',      { orderId, from, to })     // 状态机转移（P-01 工单状态机）
emit('schedule.shortage',     { scheduleId, partId })    // P-04 缺件阻塞
emit('schedule.readjusted',   { orderId, alt })          // P-04 替代/重派
emit('verification.req',      { orderId })
emit('verification.result',   { orderId, verdict, defects?, rework? })  // P-05 返回工单
emit('workorder.completed',   { orderId })
```

保证：客户视角、调度台、驾驶舱 KPI、工程师工作台在任一事件后都能退订/刷新到同一对象内存引用，避免「一页改、别页假」。

## 5. 契约错误 / 反馈契约（表单与异常流程接地）

统一结果对象，前端把 `code` 映射到 `design-system.md` 语义 token（form/feedback）：

```ts
type ContractError =
  | { code: 'NOT_AUTHORIZED', message: '当前角色无此操作权限' }
  | { code: 'INVALID_TRANSITION', message: '工作单当前状态不允许该操作' }   // P-01 状态机
  | { code: 'SPARE_SHORTAGE', message: '备件不足：<part> 可用 <avail>，需 <need>，不能错误调度' } // P-04
  | { code: 'RESOURCE_CONFLICT', message: '工程师当时段已被占用' }
  | { code: 'REQUIRED_FIELD', message: '缺少必填项：<field>' }            // 表单必填校验
  | { code: 'VERIFICATION_REJECTED', message: '缺陷：<defects>，工单进入返工' } // P-05
```

使用约定：
- 校验发生在 action 边界（服务层/Store action 内），页面 UI 只渲染 `error`，不在页面本地伪造失败。
- 阻断类（缺件、资源冲突、非法转移）用 Danger token 强反馈并保留可操作按钮（替代备件 / 重新调度），不允许「错误完成调度」。

## 6. 演示语义与角色切换（不冒充真实系统）

- 演示数据由种子（seed）统一注入 `sharedStore`，标注「演示数据 / 模拟 AI」，不声称真实工业系统集成或生产级安全。
- `switchRole(role)` 切换共享 `activeRole`，属演示机制，明确标注；不伪造真实客户、真实工程师或平台能力。
- 所有数据引用用稳定 ID（orderId/assetId/partId），保证跨页面「同一工单同一记录」可追踪（衔接 P-03~P-05）。

## 7. 模块 → 页面映射与接口依赖（一致性自检）

| 模块 | 页面 | 读取 | 仅写（角色） |
| --- | --- | --- | --- |
| 管理驾驶舱 | 驾驶舱/KPI | `computeKpis`、`selectWorkOrders` | —（只读派生） |
| 客户报修 | 报修/进度 | `selectIncident`、事件订阅 | customer 立案/分类 |
| 调度 | 调度台 | `selectWorkOrders`、`selectInventory`、人员 | dispatcher 调度/分配/补料 |
| 工程师工作台 | 移动工作台 | `selectWorkOrder`、`selectFieldRecords` | engineer 接单/记录/提交验收 |
| 验收/返工 | 验收抽屉页 | `selectVerifications`、`selectWorkOrder` | inspector 通过/拒收/返工 |
| 知识库 | 知识库 | `searchKnowledge` | expert 维护 |

**自检项**：若某页面需要新数据而未在 §1 状态或访问接口中出现，则它应复用/派生现有共享状态，而不是新增独立假状态；新增字段需先更新本文并同步 `design-system.md`（保持文档与可运行行为一致）。

## 8. 与后续可运行路径的一致性承诺

- P-03 正常 / P-04 缺件 / P-05 返工三条路径都必须在该契约上走通：状态机转移受 `INVALID_TRANSITION` 约束；缺件受 `SPARE_SHORTAGE` 约束并支持替代/重派；返工复用同一 orderId 且记录历史。
- 驾驶舱 KPI 必须与工单实体一致（派生）；任何页面显示的「已完成/缺件/缺陷」都必须可追溯到对应 WorkOrder 内存对象。
- 本契约 + `design-system.md` 是 P-02~P-06 实现的唯一数据与样式来源；实现若偏离，需在验收记录中修订本文后再继续。

## 9. 来源与一致性

- 上游选型：`docs/od-project.md`（OD 原生项目脚手架，开放硬门 OD-01 初始化部分）。
- 能力预检与限制：`docs/preflight-report.md`（PPTX 桌面渲染依赖、Reviewer 浏览器受限等如实记录）。
- 本文不改写 `ORIGINAL-CONTRACT.md`，不覆盖旧 LT-0024 工作区。
