import { contextApi } from "@/api/context";
import {
  SettingsGroup,
  SettingsItem,
  SettingsPage,
  SettingsPageHeader,
  SettingsSection,
  SettingsToggle,
} from "@/components/settings/SettingsScaffold";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const FILTER_KEY = "mlh-context-filters";

export function contextReturnHref(): string {
  const search = sessionStorage.getItem(FILTER_KEY) || "";
  return search ? `/context?${search}` : "/context";
}

export function ContextSettings() {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [excludeText, setExcludeText] = useState("");
  const [retainDays, setRetainDays] = useState("");
  const [budgetText, setBudgetText] = useState("");
  const [ruleMatch, setRuleMatch] = useState("");
  const [ruleTag, setRuleTag] = useState("");
  const [ruleSource, setRuleSource] = useState("capture");
  const [scheduleId, setScheduleId] = useState("");

  const timelineQuery = useQuery({
    queryKey: ["settings", "timeline"],
    queryFn: () => contextApi.getTimeline(),
  });
  const rulesQuery = useQuery({
    queryKey: ["context", "rules"],
    queryFn: async () => {
      const response = await fetch("/api/context/rules", { credentials: "same-origin" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "标签规则读取失败");
      return (body?.rules ?? []) as { id: string; enabled: boolean; sourceKind: string; matchText: string; tag: string }[];
    },
  });
  const subscriptionsQuery = useQuery({
    queryKey: ["context", "subscriptions"],
    queryFn: async () => {
      const response = await fetch("/api/context/subscriptions", { credentials: "same-origin" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "订阅读取失败");
      return Array.isArray(body) ? body as { id?: string; scheduleId?: string; scope?: string; tags?: string[] }[] : [];
    },
  });
  const memoryQuery = useQuery({
    queryKey: ["memory", "config"],
    queryFn: async () => {
      const response = await fetch("/api/memory/config", { credentials: "same-origin" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "记忆配置读取失败");
      return body as { budget?: number };
    },
  });

  useEffect(() => {
    const config = timelineQuery.data?.config;
    if (!config) return;
    setExcludeText((config.exclude ?? []).join("\n"));
    setRetainDays(String(Math.round((config.retainMs || 0) / 86400000)));
  }, [timelineQuery.data]);

  useEffect(() => {
    if (memoryQuery.data?.budget) setBudgetText(String(memoryQuery.data.budget));
  }, [memoryQuery.data]);

  const timelineMutation = useMutation({
    mutationFn: contextApi.patchTimeline,
    onSuccess: async () => {
      setError("");
      await queryClient.invalidateQueries({ queryKey: ["settings", "timeline"] });
    },
    onError: (reason: Error) => setError(reason.message),
  });
  const config = timelineQuery.data?.config;
  const status = timelineQuery.data?.status as { platform?: string; collecting?: boolean; capabilities?: { id: string; state: string; detail: string }[] } | undefined;

  return (
    <SettingsPage>
      <div className="flex items-center justify-between gap-3">
        <SettingsPageHeader icon={SlidersHorizontal} title="上下文设置" description="和全局设置读写同一套采集、订阅与记忆配置" />
        <Link className="text-sm text-primary" to={contextReturnHref()}>返回原始记录</Link>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {timelineQuery.isError ? <p className="text-sm text-destructive">{(timelineQuery.error as Error).message}</p> : null}
      <SettingsSection title="标签规则">
        <SettingsGroup>
          {rulesQuery.isError ? <SettingsItem title="规则读取失败" description={(rulesQuery.error as Error).message} /> : null}
          {(rulesQuery.data ?? []).map(rule => (
            <SettingsItem key={rule.id} title={rule.tag} description={`${rule.enabled ? "启用" : "停用"} · ${rule.sourceKind || "全部来源"} · 匹配「${rule.matchText}」。原文不改写。`} />
          ))}
          {rulesQuery.data && rulesQuery.data.length === 0 ? <SettingsItem title="还没有规则" description="匹配到的记录会追加标签，原始正文保持不变。" /> : null}
        </SettingsGroup>
        <form className="mt-3 flex flex-wrap items-end gap-2 text-sm" onSubmit={event => {
          event.preventDefault();
          const next = [...(rulesQuery.data ?? []), { sourceKind: ruleSource, matchText: ruleMatch, tag: ruleTag, enabled: true }];
          void fetch("/api/context/rules", {
            method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
            body: JSON.stringify({ rules: next }),
          }).then(async response => {
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || "规则没有保存");
            setRuleMatch("");
            setRuleTag("");
            setError("");
            await queryClient.invalidateQueries({ queryKey: ["context", "rules"] });
          }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
        }}>
          <label>来源
            <select className="ml-2 rounded-md border border-border bg-card px-2 py-1" value={ruleSource} onChange={event => setRuleSource(event.target.value)}>
              <option value="capture">随手记</option>
              <option value="machine">本机时间线</option>
              <option value="subscription">订阅</option>
              <option value="">全部</option>
            </select>
          </label>
          <label>包含
            <input className="ml-2 w-32 rounded-md border border-border bg-card px-2 py-1" value={ruleMatch} onChange={event => setRuleMatch(event.target.value)} />
          </label>
          <label>标签
            <input className="ml-2 w-24 rounded-md border border-border bg-card px-2 py-1" value={ruleTag} onChange={event => setRuleTag(event.target.value)} />
          </label>
          <button type="submit" className="rounded-md border border-border px-2 py-1">保存规则</button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">采集模型凭据在设置的模型页。Context 没有自己的模型调用，不会假装已经转写。</p>
      </SettingsSection>
      <SettingsSection title="本机时间线">
        <SettingsGroup>
          <SettingsItem
            title="采集前台应用"
            description={typeof timelineQuery.data?.status === "string" ? String(timelineQuery.data.status) : "写入 sourceKind=machine 的原始记录"}
            action={(
              <SettingsToggle
                checked={Boolean(config?.enabled)}
                disabled={timelineQuery.isLoading || timelineMutation.isPending}
                aria-label="切换时间线采集"
                onClick={() => { void timelineMutation.mutateAsync({ enabled: !config?.enabled }); }}
              />
            )}
          />
          <SettingsItem
            title="暂停采集"
            description="暂停后保留已有记录，不再追加"
            action={(
              <SettingsToggle
                checked={Boolean(config?.paused)}
                disabled={!config || timelineMutation.isPending}
                aria-label="暂停本机时间线"
                onClick={() => { void timelineMutation.mutateAsync({ paused: !config?.paused }); }}
              />
            )}
          />
          <SettingsItem
            title="包含窗口标题"
            action={(
              <SettingsToggle
                checked={Boolean(config?.windowTitle)}
                disabled={!config?.enabled || timelineMutation.isPending}
                aria-label="切换窗口标题"
                onClick={() => { void timelineMutation.mutateAsync({ windowTitle: !config?.windowTitle }); }}
              />
            )}
          />
          <SettingsItem title="系统权限" description={(status?.capabilities ?? []).map(item => `${item.id}: ${item.state}，${item.detail}`).join(" ") || "正在读取宿主权限状态。"} />
        </SettingsGroup>
        <label className="mt-3 block text-sm">
          排除的应用，一行一个
          <textarea
            className="mt-1 w-full rounded-md border border-border bg-card px-2 py-1"
            rows={4}
            value={excludeText}
            onChange={event => setExcludeText(event.target.value)}
            onBlur={() => {
              const exclude = excludeText.split("\n").map(line => line.trim()).filter(Boolean);
              void timelineMutation.mutateAsync({ exclude });
            }}
          />
        </label>
        <label className="mt-3 block text-sm">
          保留天数
          <input
            className="mt-1 w-32 rounded-md border border-border bg-card px-2 py-1"
            value={retainDays}
            onChange={event => setRetainDays(event.target.value)}
            onBlur={() => {
              const days = Number(retainDays);
              if (!Number.isFinite(days) || days < 0) {
                setError("保留天数需要是非负数字");
                return;
              }
              void timelineMutation.mutateAsync({ retainMs: Math.round(days * 86400000) });
            }}
          />
        </label>
      </SettingsSection>
      <SettingsSection title="订阅与拉取">
        <SettingsGroup>
          {subscriptionsQuery.isError ? <SettingsItem title="订阅读取失败" description={(subscriptionsQuery.error as Error).message} /> : null}
          {(subscriptionsQuery.data ?? []).map(item => (
            <SettingsItem key={item.id || item.scheduleId} title={item.scheduleId || item.id || "订阅"} description={`范围 ${item.scope || "未记录"} · 标签 ${(item.tags ?? []).join("、") || "无"}`} />
          ))}
          {subscriptionsQuery.data && subscriptionsQuery.data.length === 0 ? <SettingsItem title="没有订阅" description="绑定一个已经存在的 DSH Schedule，不另建调度器。" /> : null}
        </SettingsGroup>
        <form className="mt-3 flex items-end gap-2 text-sm" onSubmit={event => {
          event.preventDefault();
          void fetch("/api/context/subscriptions", {
            method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
            body: JSON.stringify({ scheduleId, scope: "global", tags: ["subscription"] }),
          }).then(async response => {
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || "订阅没有绑定");
            setScheduleId("");
            setError("");
            await queryClient.invalidateQueries({ queryKey: ["context", "subscriptions"] });
          }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
        }}>
          <label>已有 Schedule
            <input className="ml-2 w-56 rounded-md border border-border bg-card px-2 py-1" value={scheduleId} onChange={event => setScheduleId(event.target.value)} />
          </label>
          <button type="submit" className="rounded-md border border-border px-2 py-1">绑定</button>
        </form>
      </SettingsSection>
      <SettingsSection title="反馈">
        <SettingsGroup>
          <SettingsItem title="本地记录" description="反馈保存在原始记录里，来源是 feedback。没有第二份使用范围策略。" />
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection title="Memory">
        <SettingsGroup>
          <SettingsItem title="整理周期" description="整理没有独立周期。整理记录页可以按次运行现有 Dreaming，不会另建调度。" />
          <SettingsItem title="秘书" description="启用和配置只在插件页。这里不重复开关。" />
        </SettingsGroup>
        <form
          className="mt-3 text-sm"
          onSubmit={event => {
            event.preventDefault();
            const budget = Number(budgetText);
            void fetch("/api/memory/config", {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ budget }),
            }).then(async response => {
              const body = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(body.error || "预算没有保存");
              setError("");
              await queryClient.invalidateQueries({ queryKey: ["memory", "config"] });
            }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
          }}
        >
          <label>
            注入预算（字节）
            <input className="ml-2 w-32 rounded-md border border-border bg-card px-2 py-1" value={budgetText} onChange={event => setBudgetText(event.target.value)} />
          </label>
          <button type="submit" className="ml-2 rounded-md border border-border px-2 py-1">保存预算</button>
          {memoryQuery.isError ? <p className="mt-2 text-destructive">{(memoryQuery.error as Error).message}</p> : null}
        </form>
      </SettingsSection>
    </SettingsPage>
  );
}
