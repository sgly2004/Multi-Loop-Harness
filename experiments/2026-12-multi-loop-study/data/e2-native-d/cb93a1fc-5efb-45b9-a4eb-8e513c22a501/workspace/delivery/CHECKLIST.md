# 交付核对清单 · CollWe 90 秒品牌宣传片

OpenDesign 项目 **5a632997-e0f2-4959-999a-512b49a556d4**（skill=video-hyperframes，design-system=warm-editorial）
studioPath：`/panels/open-design?project=5a632997-e0f2-4959-999a-512b49a556d4`

全部产成品（MP4 / 源 / 配套）均已经项目文件 API 写入同一项目，可从 CollWe 的 Long Term 打开。

## 交付硬门逐条核对（final）

| # | 硬门 | 状态 | 实测 / 位置 |
|---|------|------|-------------|
| 1 | 主片约 80–100s，1920×1080，30fps，可播放 MP4 | ✅ | ffprobe 实测 `render_out/collwe_main_85s.mp4`：duration=85.0s，1920×1080，30/1 fps，h264。项目副本 `artifacts/collwe_main_85s.mp4` 重新 probe 同参数可播放 |
| 2 | ~25–35s 完整短片（非随意截取） | ✅ | `render_out/collwe_short_25s.mp4` 实测 30.0s / 1920×1080 / 30fps（独立叙事弧 `authoring/comps/short/` 30s）。项目 `artifacts/collwe_short_25s.mp4` re-probe 可播放 |
| 3 | 封面、字幕、旁白文本 | ✅ | `assets/cover.png`（PNG 1920×1080）、`assets/captions.srt`（11 条时间码、对应七段叙事）、`spec/narration.txt`（旁白全文）。项目 `artifacts/collwe-cover|captions|narration` |
| 4 | 可编辑 HyperFrames 源 | ✅ | `authoring/comps/main/`（index.html/meta.json/hyperframes.json，data-duration=85，data-fps=30）、`authoring/comps/short/`（data-duration=30，data-fps=30）。项目 `compositions/collwe-main/`、`compositions/collwe-short/` |
| 5 | 素材与字体来源 | ✅ | `assets/SOURCES.md`（背景原创色版、GSAP 3.14.2、GT Sectra/Söhne 未授权注明缺口与系统回退、JetBrains Mono OFL、无第三方实拍/音乐/生成式视频，主片无声轨为已知缺口） |
| 6 | 2–3 分钟客户演示路径 | ✅ | `delivery/DEMO_PATH.md`（约 2 分 40 秒四段脚本） |

## 独立验收记录（executor 本回合复检）
- 主片（L23-1）：executor 用 step-5 视觉抽取 8 个时码帧与 NARRATIVE 七段叙事对照全部通过；评审发现并同任务内修复 1 处 S5 卡片标签连写，重渲染 2550 帧（=85s×30fps）后终审通过、defects=[]。
- 短片（L23-2）：30.0s / 1080p / 30fps 独立起承转合叙事，非时码切片；lead 抽 6 时码帧哈希确认成片。
- 配套（L23-3）：封面（1920×1080 PNG 实测）/ 字幕 / 旁白 / SOURCES 齐备。

## 项目可打开确认（final）
- daemon `127.0.0.1:7466` 上 `od project list` 返回项目 present；`od files list 5a632997…` 列出 `artifacts/collwe_main_85s.mp4`、`artifacts/collwe_short_25s.mp4`、`artifacts/collwe-cover|captions|narration|SOURCES`、`compositions/collwe-main/{index.html,meta.json,hyperframes.json}`、`compositions/collwe-short/…`。
- 项目内主片/短片流式读出后 ffprobe 实测均为 1920×1080 / 30fps / h264 / 85s 与 30s，可播放。

## 注
- 无第三方实拍/音乐/生成式视频；旁白为自写文案，未采购配音。
- FFmpeg 仅用于编码/合成/检查，渲染内核为原生 HyperFrames（daemon 127.0.0.1:7466 headless 同源引擎）。
