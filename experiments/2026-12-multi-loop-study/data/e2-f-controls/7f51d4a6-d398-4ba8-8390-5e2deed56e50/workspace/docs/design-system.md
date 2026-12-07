# LT-0028 P-01 设计规范 — 统一专业企业工作台视觉语言

> 任务：LT-0028 P-01 设计系统与接口契约
> 角色：执行者（UI 设计规范 + 接口契约）
> 对应硬门：P-01「先明确共享状态、UI 规范及跨模块接口，避免各页面独立假状态」；P-02「统一专业企业工作台设计系统」
> 上游选型：见 `docs/od-project.md` — templateId=`industrial-brutalist-ui`, designSystemId=`enterprise`, project.id=`7335847d-991f-4569-86ff-aec4593e29ce`（open-design-v0.27.3）
> 本文依据 `open_design ["design-systems","show","enterprise"]` 实测返回的 DESIGN.md 与 `["skill","show","industrial-brutalist-ui"]` 返回的 SKILL.md 沉淀。

## 0. 规范定位与一致性契约

设计系统负责描述「长什么样」、接口契约（`contracts.md`）负责「数据从哪来」。两者共同保证：各页面渲染同一份共享状态、不各自造假数据、不出现风格漂移。

- 权威来源：`designSystemId=enterprise` 的 DESIGN.md（本文件的色彩 / 排版 / 组件 / 反馈基线）。
- 结构增强：`industrial-brutalist-ui` 的 SKILL.md 提供「刚性网格 / 数据密度 / 表格分区 / 单色强调」的工业工作台纪律，在不破坏 enterprise 企业专业感的前提下提升信息能效。
- 一致性硬约束：任何颜色、字号、间距若不在本文件 token 中，禁止直接硬编码；同一语义（如表单必填、状态色、错误）必须复用到全站同一 token/组件。

## 1. 设计系统选型（上游已确定）

| 维度 | 值 | 来源 |
| --- | --- | --- |
| 设计系统 | `enterprise`（Professional & Corporate） | `docs/od-project.md`、`design-systems show enterprise` |
| 模板 | `industrial-brutalist-ui`（mode=prototype, platform=desktop, previewType=html） | `docs/od-project.md`、`skill show industrial-brutalist-ui` |
| 项目 | `field-service-ops-proto`（7335847d-991f-4569-86ff-aec4593e29ce） | `docs/od-project.md` |
| 风格意图 | clean, high-contrast, enterprise；data-driven workflows | DESIGN.md §1 |

设计基调：**专业企业运维工作台**。界面干净、高对比、结构化，服务于管理驾驶舱、客户报修、调度、工程师工作台、验收/返工、知识库等数据密集型页面。engineering 组织感由 brutalist 模板的刚性网格与表格分区强化，但整体保持 enterprise 的企业专业可读性。

## 2. 色彩系统（DESIGN.md §2 / §9）

企业工作台上的颜色只承担语义，不承担装饰。

| Token | 值 | 用途 |
| --- | --- | --- |
| Primary | `#072C2C` | CTA / 主操作 / 强调（唯一主强调） |
| Secondary | `#FF5F03` | 次强调 / 焦点/高亮标记 |
| Success | `#16A34A` | 成功、验收通过、在线、已关闭 |
| Warning | `#D97706` | 告警、待处理、需注意、低库存接近阈值 |
| Danger | `#DC2626` | 错误、拒绝、故障、逾期、缺件阻塞 |
| Surface | `#EDEADE` | 大背景 / 卡片 / 面板底色 |
| Text | `#111827` | 正文（保证对比度） |
| Neutral/边框 | `#EDEADE` 派生 + 边框用中性灰 | 分隔线与表格线 |

规则：
- Primary（`#072C2C`）仅用于主 CTA 与强调，Resting/hover/active/disabled/loading 状态必须显式区分。
- 状态色语义全局统一：Success=通过/在线/关闭；Warning=待处理/告警；Danger=错误/拒绝/阻塞。报表线图与工单状态徽章必须复用这些 token。
- **反模式**：不允许为了「好看」引入 token 外颜色；同一种状态在驾驶舱、工单列表、工程师端必须是同一种颜色（见 `contracts.md` 状态枚举映射）。

## 3. 排版系统（DESIGN.md §3 / SKILL §3）

- 字体族：display=Oswald，primary=Ubuntu，mono=Ubuntu Mono（enterprise 指定）。
- 字重：100–900（宜用 400/500/600/700）。
- **桌面优先 expressive scale**：仪表盘标题可放大体现层级；正文保持扫描性（高可读性、充分字距）。
- 工业工作台纪律（brutalist 增强，仅在结构头部与元数据上采用）：
  - 结构标题：大写、紧凑字距（`-0.02em` ~ `-0.03em`），行高 0.95~1；突出数据区块标题。
  - 数据/元数据：小号等宽/技术字体（10–14px），字距 0.05em~0.1em；用于工单号、设备号、时间戳、KPI 数字。使用 `Ubuntu Mono`（enterprise 家族），不必引入额外字体。
- 层级恒为：标题 → 支撑文案 → 主操作（DESIGN.md §5）；同页不可用同一字号/字重平铺所有文本（反模式 §9）。

## 4. 间距与网格（DESIGN.md §4 / SKILL §5.8）

- Spacing 采用 **comfortable density 模式**：垂直节奏跨组件一致，列与模块对齐到可预测网格，禁止临时 offset。
- 用 CSS Grid 锚定布局；管理驾驶舱与调度台遵循「Blueprint Grid」刚性分区（brutalist）：用 `display:grid; gap:1px` 配父/子背景色生成细分割线，保持整洁企业感而不复制「厚重触感」装饰。
- 留白优先于边框/阴影来分隔关注点（DESIGN.md §5）。

## 5. 布局与组成（DESIGN.md §5 / §6）

企业工作台通用布局骨架（全站一致）：
- **顶部操作栏**：全局工单/告警入口、角色切换、会话信息（供 `contracts.md` 的角色切换共享）。
- **侧边/网格导航**：管理驾驶舱、客户报修、调度、工程师工作台、验收、知识库等模块路由（与 `contracts.md` 模块清单一致）。
- **内容面板**：数据表格（列表/详情）、表单（报修/调度/维修记录）、反馈区（toast/内联错误/抽屉验收结果）。
- 默认白/浅色 substrate（enterprise surface），避免 brutalist 的暗色 terminal 模式（未选用 Tactical Telemetry 暗色模式）；保持 high-contrast 企业可读性。

## 6. 表格规范（P-02 数据密度核心）

工单/设备/备件/人员列表统一表格规格：
- 表头：小号大写（Ubuntu/加粗，uppercase），列标题固定。
- 行：等宽/技术字体显示 ID、时间、数值（保证扫描性）；状态列用徽章复用状态 token。
- 分区：行间细分割线（1px，grid gap 或中性边框），无柔和圆角表格——保持企业 clean + 工业刚性。
- 密度：列表页（驾驶舱、调度、工单列表）采用 **bimodal density**（brutalist）：操作密集区紧凑、标题区留白，避免信息挤压和溢出。
- 可排序/筛选控件有 clear label、focus-visible 状态。

## 7. 表单规范（DESIGN.md §6）

- 输入：strong `focus-visible` 状态、清晰 label、predictable error messaging；strong/focus 显式且不刺眼。
- 主操作按钮用 Primary（`#072C2C`）；次要操作中性。
- 必填项（报修、调度、维修证据、验收结论）在表单级先用接近阈值检验；错误内联显示 Danger token，并说明修复方式。
- 移动视口（工程师工作台）下按钮/输入高度 ≥ 44px，避免误触（P-02）。

## 8. 反馈与反馈态（DESIGN.md §2 / §7）

- 动作反馈：toast/消息条与按钮状态（loading/disabled/success/error）成对出现；阻断错误（缺库存、缺资源、非法状态转移）必须给出可操作原因（见 `contracts.md` 反馈契约）。
- Motion：短促 Purposeful 过渡（150–250ms），稳定 easing；Primary 作为交互信号；hover/focus/active/disabled/loading 全显式。
- 空状态 / 无匹配结果：给引导文案与建议操作，不显示孤零零的空表。

## 9. 组件清单（全站共享，防漂移）

| 组件 | 规范要点 |
| --- | --- |
| Button | primary=Primary token；secondary=中性；loading/disabled 显式 |
| StatusBadge | 复用 Success/Warning/Danger/Primary 语义映射 |
| FormInput / Select | 强 focus-visible、label、内联错误 |
| DataTable | 表格§6；排序/筛选 |
| CardPanel | 统一间距/边距/elevation 策略 |
| Toast/Drawer | 成功/失败/待处理语义同 token |
| Modal | 验收确认、调度确认用；必填阻止非法提交 |

## 10. 与界面契约的衔接（防假状态）

- 所有渲染数值（KPI、工单、库存、人员）必须读取 `contracts.md` 定义的共享状态（`getSharedState()` + 订阅 `onSharedStateChange`），页面**不得**内联硬编码或 `useState` 造一份与全局不一致的本地数据。
- 状态枚举、角色权限、接口事件以 `contracts.md` 为唯一来源；本规范只约束这些状态如何被「展示」。

## 11. 来源与一致性

- DESIGN.md 来源：`open_design ["design-systems","show","enterprise","--json"]`（open-design-v0.27.3，built-in，token contract grade=excellent，score=100）。
- 模板 SKILL.md 来源：`open_design ["skill","show","industrial-brutalist-ui"]`。
- 选型记录：`docs/od-project.md`。
- 状态与接口：见 `docs/contracts.md`。二者与后续可运行行为（P-02~P-06）需保持一致，如实现偏离本规范需在验收记录中注明并修订本文。
