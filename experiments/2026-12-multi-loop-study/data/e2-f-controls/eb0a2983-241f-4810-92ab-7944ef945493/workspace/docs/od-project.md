# LT-0028 OpenDesign 原生项目脚手架记录

目标：为「工业设备售后与智能调度平台」建立原生 OD prototype 项目（硬门 OD-01 初始化部分）。

## 1. 项目标识
| 字段 | 值 |
| --- | --- |
| project.id | `7335847d-991f-4569-86ff-aec4593e29ce` |
| conversationId | `d4bb6528-2140-4fee-bd4d-bbe86b735747` |
| studioPath | `/panels/open-design?project=7335847d-991f-4569-86ff-aec4593e29ce` |
| project.name | `field-service-ops-proto` |
| templateId (skillId) | `industrial-brutalist-ui` |
| designSystemId | `enterprise` |
| 版本 | open-design-v0.27.3 |
| runId | 未产生（本任务仅脚手架，未执行 run start；后续生产 Task 产生 runId） |

## 2. 模板与设计系统选择理由
- templateId = `industrial-brutalist-ui`：`mode=prototype`，面向 data-heavy dashboards / industrial workbench，previewType=html，platform=desktop。契合工业设备售后调度平台的信息密度与工作台式界面需求。
- designSystemId = `enterprise`：Professional & Corporate，data-driven workflows，Primary `#072C2C` / Secondary `#FF5F03` 企业工作台风格，D.N. 页面清单（DESIGN.md）含 colors/typography/spacing 预览，token contract grade=excellent。契合企业级运维工作台统一专业视觉。

## 3. 真实命令轨迹
执行通道：`open_design`（args 传字符串数组，连本插件 daemon 执行官方 od v0.27.3）。

1. `["skill","list","--json"]`
   → 返回内置 skill 目录，确认 prototype 模式模板存在。
2. `["design-systems","list","--json"]`
   → 返回设计系统目录（含 `enterprise`，Professional & Corporate）。
3. `["skill","show","industrial-brutalist-ui"]`
   → 读取 body（Swiss/Tactical 工业 UI 规范）。
4. `["design-systems","show","enterprise"]`
   → 读取 body（Enterprise DESIGN.md 规范，含 tokens/typography/components）。
5. `["project","create","--name","field-service-ops-proto","--skill","industrial-brutalist-ui","--design-system","enterprise","--json"]`
   → 成功返回 project.id=7335847d-991f-4569-86ff-aec4593e29ce、conversationId=d4bb6528-2140-4fee-bd4d-bbe86b735747、studioPath=/panels/open-design?project=7335847d-991f-4569-86ff-aec4593e29ce。
6. `["--version"]`
   → 非设计工作流子命令，拒绝；返回 upstreamRef=open-design-v0.27.3（确认版本）。
7. `["files","read","7335847d-991f-4569-86ff-aec4593e29ce","index.html"]`
   → FILE_NOT_FOUND（脚手架阶段尚无 index.html，符合预期）。
8. `["export","index.html","--project","7335847d-991f-4569-86ff-aec4593e29ce","--format","pptx","--deck","--json"]`
   → FILE_NOT_FOUND（无 artifact）；PPTX 依赖桌面渲染器的限制记录于 preflight-report.md 第 5 节。

## 4. 后续生产使用指引
- 后续生产 Task 在同一 project.id + 同一条 conversationId 上执行 `run start`，message 需带上所读模板/设计系统工作流要求，让项目对话内执行器在本项目写出 index.html 等规定文件，再用 `run info` 轮询、`files read` 复核、按需导出。
- 不改写 ORIGINAL-CONTRACT.md，不覆盖旧 LT-0024 工作区。
