import type { InstanceLocale } from "@collwe/shared";
import { translateMessage } from "@/context/I18nContext";
import { RUNTIME_EXACT_ENGLISH_TO_KEY } from "./locales/runtime-exact.lookup";

function translateIssueStatus(status: string) {
  const normalized = status.toLowerCase();
  if (normalized === "todo") return "待办";
  if (normalized === "in progress") return "进行中";
  if (normalized === "in review") return "评审中";
  if (normalized === "done") return "已完成";
  if (normalized === "blocked") return "阻塞";
  if (normalized === "cancelled") return "已取消";
  if (normalized === "backlog") return "积压";
  return status;
}

function translatePriority(priority: string) {
  const normalized = priority.toLowerCase();
  if (normalized === "critical" || normalized === "urgent") return "紧急";
  if (normalized === "high") return "高";
  if (normalized === "medium") return "中";
  if (normalized === "low") return "低";
  return priority;
}

function translateThinkingEffort(value: string) {
  const translations: Record<string, string> = {
    auto: "自动",
    minimal: "最低",
    light: "轻量",
    low: "低",
    medium: "中",
    high: "高",
    "extra high": "超高",
    max: "最大",
    ultra: "极高",
  };
  return translations[value.trim().toLowerCase()] ?? value;
}

function translateChatProcessDuration(value: string) {
  if (value === "under 1s") return "不足 1 秒";
  return value
    .replace(/(\d+)d\b/g, "$1 天")
    .replace(/(\d+)h\b/g, "$1 小时")
    .replace(/(\d+)m\b/g, "$1 分钟")
    .replace(/(\d+)s\b/g, "$1 秒");
}

function translateTranscriptActivity(value: string) {
  const translated = value
    .replace(/\bUsed (\d+) skills?\b/gi, "使用了 $1 个技能")
    .replace(/\bUsed (\d+) tools?\b/gi, "使用了 $1 个工具")
    .replace(/\bRead (\d+) files?\b/gi, "读取了 $1 个文件")
    .replace(/\bRan (\d+) commands?\b/gi, "运行了 $1 条命令")
    .replace(/\bEdited (\d+) files?\b/gi, "编辑了 $1 个文件")
    .replace(/\bEdited (\d+) items?\b/gi, "编辑了 $1 项")
    .replace(/\bExplored (\d+) locations?\b/gi, "查看了 $1 处位置")
    .replace(/\bExplored (\d+) files?\b/gi, "查看了 $1 个文件")
    .replace(/\bExplored (\d+) items?\b/gi, "查看了 $1 项")
    .replace(/\bSearched once\b/gi, "搜索了 1 次")
    .replace(/\bSearched (\d+) times\b/gi, "搜索了 $1 次")
    .replace(/\bViewed an image\b/gi, "查看了 1 张图片")
    .replace(/\bViewed (\d+) images?\b/gi, "查看了 $1 张图片")
    .replace(/\b(\d+) logs?\b/gi, "$1 条日志");

  if (translated !== value) return translated.replaceAll(", ", "，");

  const singleActivityPatterns: Array<[RegExp, string]> = [
    [/^Use (.+) skill$/i, "使用 $1 技能"],
    [/^Call (.+)$/i, "调用 $1"],
    [/^Read (.+)$/i, "读取 $1"],
    [/^Ran (.+)$/i, "运行 $1"],
    [/^Searched (.+)$/i, "搜索 $1"],
    [/^Edited (.+)$/i, "编辑 $1"],
    [/^Explored (.+)$/i, "查看 $1"],
  ];
  for (const [pattern, replacement] of singleActivityPatterns) {
    if (pattern.test(value)) return value.replace(pattern, replacement);
  }
  return value;
}

const zhSubstitutions: Array<[RegExp, string | ((substring: string, ...args: any[]) => string)]> = [
  [/\bboard UI\b/g, "控制台界面"],
  [/\bboard shell\b/g, "控制台外壳"],
  [/\bhome-directory paths\b/g, "主目录路径"],
  [/\bhome 目录路径\b/g, "主目录路径"],
  [/^just now$/i, "刚刚"],
  [/^(\d+)\s+running,\s+(\d+)\s+paused,\s+(\d+)\s+errors$/i, "$1 运行中，$2 已暂停，$3 错误"],
  [/^(\d+)\s+open,\s+(\d+)\s+blocked$/i, "$1 打开，$2 阻塞"],
  [/^in\s+(.+)\s+·\s+out\s+(.+)$/i, "输入 $1 · 输出 $2"],
  [/^(\d+)\s+api\s+·\s+(\d+)\s+subscriptions?$/i, "$1 API · $2 订阅"],
  [/^(todo|in progress|in review|done|blocked|cancelled|backlog)\s+·\s+(critical|high|medium|low)\s+·\s+created by me\s+·\s+assigned to me$/i, (_match, status: string, priority: string) => `${translateIssueStatus(status)} · ${translatePriority(priority)} · 我创建的 · 指派给我`],
  [/^(todo|in progress|in review|done|blocked|cancelled|backlog)\s+·\s+(critical|high|medium|low)\s+·\s+created by me$/i, (_match, status: string, priority: string) => `${translateIssueStatus(status)} · ${translatePriority(priority)} · 我创建的`],
  [/^(todo|in progress|in review|done|blocked|cancelled|backlog)\s+·\s+(critical|high|medium|low)\s+·\s+assigned to me$/i, (_match, status: string, priority: string) => `${translateIssueStatus(status)} · ${translatePriority(priority)} · 指派给我`],
  [/^(\d+)%\s+of\s+(.+)\s+budget$/i, "$1% / $2 预算"],
  [/^(\d+)\s+budget overrides awaiting board review$/i, "$1 个预算覆盖项等待董事会审查"],
  [/^Projects\s+\((\d+)\)$/i, "项目（$1）"],
  [/^Draft Issues\s+\((\d+)\)$/i, "草稿任务（$1）"],
  [/^Following\s+\((\d+)\)$/i, "关注中（$1）"],
  [/^Starred\s+\((\d+)\)$/i, "已加星标（$1）"],
  [/^Pinned\s+\((\d+)\)$/i, "已置顶（$1）"],
  [/^Recently Viewed\s+\((\d+)\)$/i, "最近查看（$1）"],
  [/^Show\s+(\d+)\s+more$/i, "显示另外 $1 个"],
  [/^Created issue\s+([^ ]+)\s+from\s+(.+)$/i, "已从 $2 创建任务 $1"],
  [/^See All\s+→$/i, "查看全部 →"],
  [/^Show more issues\s+\((\d+)\s+of\s+(\d+)\)$/i, "显示更多任务（$1 / $2）"],
  [/^Sub-Goals\s+\((\d+)\)$/i, "子目标（$1）"],
  [/^Finished\s+(\d+)h ago$/i, "$1 小时前完成"],
  [/^Finished\s+(\d+)m ago$/i, "$1 分钟前完成"],
  [/^Finished\s+(\d+)d ago$/i, "$1 天前完成"],
  [/^Finished\s+(\d+)w ago$/i, "$1 周前完成"],
  [/^Finished\s+(\d+)mo ago$/i, "$1 个月前完成"],
  [/^(\d+)h ago$/i, "$1 小时前"],
  [/^(\d+)m ago$/i, "$1 分钟前"],
  [/^(\d+)d ago$/i, "$1 天前"],
  [/^(\d+)w ago$/i, "$1 周前"],
  [/^(\d+)mo ago$/i, "$1 个月前"],
  [/^(\d+)\s+live$/i, "$1 个运行中"],
  [/^(\d+)\s+working$/i, "$1 个进行中"],
  [/^Filters:\s+(\d+)$/i, "筛选：$1"],
  [/^Fallback\s+(\d+)$/i, "备用模型 $1"],
  [/^Last\s+(\d+)\s+days$/i, "最近 $1 天"],
  [/^Last\s+(\d+)\s+days\s+·\s+relative daily run volume\s+·\s+hover for details$/i, "最近 $1 天 · 相对每日运行量 · 悬停查看详情"],
  [/^Last\s+(\d+)\s+days\s+·\s+relative daily issue volume\s+·\s+hover for details$/i, "最近 $1 天 · 相对每日任务量 · 悬停查看详情"],
  [/^Last\s+(\d+)\s+days\s+·\s+daily success rate\s+·\s+hover for details$/i, "最近 $1 天 · 每日成功率 · 悬停查看详情"],
  [/^Skill usage per run for Last\s+(\d+)\s+days\.\s+Hover a day to inspect the breakdown\.$/i, "最近 $1 天每次运行的技能使用情况。悬停某天可查看细分。"],
  [/^(\d+)\s+skill uses$/i, "$1 次技能使用"],
  [/^(\d+)\s+runs with skill usage$/i, "$1 次运行使用了技能"],
  [/^Input\s+(.+)\s+·\s+Cached\s+(.+)\s+·\s+Output\s+(.+)$/i, "输入 $1 · 缓存 $2 · 输出 $3"],
  [/^in\s+(.+)\s+·\s+cache\s+(.+)\s+·\s+out\s+(.+)$/i, "输入 $1 · 缓存 $2 · 输出 $3"],
  [/^在\s*(.+?)\s*·\s*cache\s*(.+?)\s*·\s*out\s*(.+)$/i, "输入 $1 · 缓存 $2 · 输出 $3"],
  [/^Ran for\s+(\d+(?:\.\d+)?(?:ms|s|m|h|d|w|mo)(?:\s+\d+(?:\.\d+)?(?:ms|s|m|h|d|w|mo))?)$/i, "运行耗时 $1"],
  [/^Worked for\s+(.+)$/i, (_match, duration: string) => `已完成，${translateChatProcessDuration(duration)}`],
  [/^Working for\s+(.+)$/i, (_match, duration: string) => `正在思考，${translateChatProcessDuration(duration)}`],
  [/^View all\s+(\d+)$/i, "查看全部 $1 项"],
  [/^(\d+)\s+active\s+·\s+(\d+)\s+done$/i, "$1 个运行中 · $2 个已完成"],
  [/^(\d+)\s+active$/i, "$1 个运行中"],
  [/^(\d+)\s+done$/i, "$1 个已完成"],
  [/^Open subagents,\s+(\d+)\s+active\s+·\s+(\d+)\s+done$/i, "打开子智能体，$1 个运行中 · $2 个已完成"],
  [/^Open subagents,\s+(\d+)\s+active$/i, "打开子智能体，$1 个运行中"],
  [/^Open subagents,\s+(\d+)\s+done$/i, "打开子智能体，$1 个已完成"],
  [/^Jump to source message for\s+(.+)$/i, "跳转到 $1 的来源消息"],
  [/^Issue status:\s+(.+)$/i, (_match, status: string) => `任务状态：${translateIssueStatus(status)}`],
  [/^Open skill\s+(.+)$/i, "打开技能 $1"],
  [/^Open file\s+(.+)$/i, "打开文件 $1"],
  [/^Inspect agent\s+(.+)$/i, "查看子智能体 $1"],
  [/^Expand tool details:$/i, "展开工具详情："],
  [/^Collapse tool details:$/i, "收起工具详情："],
  [/^Expand command details:$/i, "展开命令详情："],
  [/^Collapse command details:$/i, "收起命令详情："],
  [/^Preview image\s+(.+)$/i, "预览图片 $1"],
  [/^Collapse image\s+(.+)$/i, "收起图片 $1"],
  [/^Collapse tool activity(?: group (\d+))?$/i, (_match, group: string | undefined) => group ? `收起第 ${group} 组工具活动` : "收起工具活动"],
  [/^Expand tool activity(?: group (\d+))?$/i, (_match, group: string | undefined) => group ? `展开第 ${group} 组工具活动` : "展开工具活动"],
  [/^([0-9][0-9.,]*(?:\s?[kmbt])?)\s+tokens$/i, "$1 Token"],
  [/^(.+)%\s+of\s+limit$/i, "已用上限的 $1%"],
  [/^Soft alert at\s+(.+)%$/i, "$1% 时软提醒"],
  [/^Run heartbeat every\s+(.+)\s+sec$/i, "每隔 $1 秒运行心跳"],
  [/^Scheduled run joined an active run$/i, "计划运行已合并到当前运行"],
  [/^Scheduled run opened an execution issue$/i, "计划运行已创建执行任务"],
  [/^Scheduled run completed$/i, "计划运行已完成"],
  [/^Scheduled run failed$/i, "计划运行失败"],
  [/^Scheduled run skipped$/i, "计划运行已跳过"],
  [/^Scheduled run is in progress$/i, "计划运行正在执行"],
  [/^for Every day at\s+(.+)$/i, "用于每天 $1"],
  [/^Every day at\s+(.+)$/i, "每天 $1"],
  [/^Explored\s+(\d+)\s+locations?,\s+ran\s+(\d+)\s+commands?$/i, "探索了 $1 处位置，运行了 $2 条命令"],
  [/^Explored\s+(\d+)\s+files?,\s+ran\s+(\d+)\s+commands?$/i, "探索了 $1 个文件，运行了 $2 条命令"],
  [/^Explored\s+(\d+)\s+files?,\s+(\d+)\s+searches?$/i, "探索了 $1 个文件，进行了 $2 次搜索"],
  [/^Explored\s+(\d+)\s+locations?$/i, "探索了 $1 处位置"],
  [/^View details\s+→$/i, "查看详情 →"],
  [/^(\d+)% success rate$/i, "成功率 $1%"],
  [/^\+(\d+)\s+more issues$/i, "+$1 个更多任务"],
  [/^Agent default\s+·\s+/i, "智能体默认 · "],
  [/^Custom profile\s+·\s+/i, "自定义配置 · "],
  [/^((?:智能体默认|自定义配置)\s+·\s+.+?\s+·\s+)(Auto|Minimal|Light|Low|Medium|High|Extra High|Max|Ultra)$/i, (_match, prefix: string, effort: string) => `${prefix}${translateThinkingEffort(effort)}`],
  [/^Configure model and thinking for\s+(.+)$/i, "配置 $1 的模型和推理"],
  [/^Run profile for\s+(.+)$/i, "为 $1 配置运行档案"],
  [/^Paste\s+([A-Z0-9_]+)$/i, "粘贴 $1"],
];

function preserveWhitespace(input: string, transform: (core: string) => string) {
  const match = input.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match) return transform(input);
  const [, leading, core, trailing] = match;
  return `${leading}${transform(core)}${trailing}`;
}

export function localizeRuntimeCopy(locale: InstanceLocale, text: string) {
  if (locale !== "zh-CN") return text;
  return preserveWhitespace(text, (core) => {
    const key = RUNTIME_EXACT_ENGLISH_TO_KEY[core];
    let translated = key ? translateMessage(locale, key) : translateTranscriptActivity(core);
    for (const [pattern, replacement] of zhSubstitutions) {
      translated = typeof replacement === "string"
        ? translated.replace(pattern, replacement)
        : translated.replace(pattern, replacement);
    }
    return translated;
  });
}
