import {
  SettingsGroup,
  SettingsItem,
  SettingsPage,
  SettingsPageHeader,
  SettingsSection,
  SettingsToggle,
} from "@/components/settings/SettingsScaffold";
import { Button } from "@/components/ui/button";
import { contextApi, fetchSecretary, patchSecretary } from "@/api/context";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Cpu, Palette, Puzzle, Sparkles, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AppearanceSettingsSection } from "@/pages/settings/AppearanceSettingsSection";

function SettingsSidebar() {
  const location = useLocation();
  const items = [
    { to: "/settings/account", label: "账号与余额", icon: Wallet },
    { to: "/settings/appearance", label: "通用设置", icon: Palette },
    { to: "/settings/models", label: "模型", icon: Cpu },
    { to: "/settings/plugins", label: "插件管理", icon: Puzzle },
    { to: "/settings/presets", label: "Agent 预设", icon: Sparkles },
    { to: "/settings/capture", label: "数据管理", icon: Brain },
  ];
  const activeIndex = items.findIndex((item) => location.pathname.startsWith(item.to));

  return (
  <>
    <ColumnTitle title="设置" description="账号与偏好" />
    <SlidingContextNav activeIndex={activeIndex} ariaLabel="设置">
      {items.map((item) => (
        <ContextItem
          key={item.to}
          to={item.to}
          icon={item.icon}
          label={item.label}
          active={location.pathname.startsWith(item.to)}
          slidingActiveIndicator
        />
      ))}
    </SlidingContextNav>
  </>
  );
}

type DshAccount = {
  error?: string;
  status?: string;
  profile?: { name?: string | null; contact?: string | null; avatarUrl?: string | null } | null;
  profileStatus?: string | null;
  balance?: { currency: string; balance: string }[];
  balanceStatus?: string | null;
  links?: { usageUrl?: string; topUpUrl?: string } | null;
};

function AccountSettingsSection() {
  const [account, setAccount] = useState<DshAccount | null>(null);
  const [loadError, setLoadError] = useState("");
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("账号读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        setAccount((body as { account?: DshAccount }).account ?? null);
        setLoadError("");
      })
      .catch(reason => setLoadError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  const name = account?.profile?.name || (account?.status === "credential-stored" ? "已登录" : "");
  const contact = account?.profile?.contact || "";
  const balance = account?.balance?.[0];

  return (
    <>
      <SettingsPageHeader icon={Wallet} title="账号与余额" description="DSH 账号、余额和登出" />
      <SettingsSection>
        <SettingsGroup>
          {loadError ? <SettingsItem title="账号" description={loadError} /> : null}
          {account?.error ? <SettingsItem title="账号" description={account.error} /> : null}
          <SettingsItem title={name || "账号状态"} description={contact || account?.status || "正在读取"} />
          <SettingsItem
            title="充值余额"
            description={balance ? `${balance.currency} ${balance.balance}` : (account?.balanceStatus === "failed" ? "余额读取失败" : "正在读取")}
          />
          {logoutError ? <SettingsItem title="登出" description={logoutError} /> : (
            <SettingsItem
              title="登出"
              description="退出当前 DSH 账号"
              action={(
                <Button
                  type="button"
                  size="sm"
                  disabled={signingOut || account?.status !== "credential-stored"}
                  onClick={() => {
                    setLogoutError(null);
                    setSigningOut(true);
                    void fetch("/api/dsh/account/sign-out", { method: "POST", credentials: "same-origin" })
                      .then(async response => {
                        const body = await response.json() as { error?: string };
                        if (!response.ok) throw new Error(body.error || "登出失败 " + response.status);
                        window.location.reload();
                      })
                      .catch((error: unknown) => setLogoutError(error instanceof Error ? error.message : String(error)))
                      .finally(() => setSigningOut(false));
                  }}
                >
                  登出
                </Button>
              )}
            />
          )}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function CaptureSettingsSection() {
  const queryClient = useQueryClient();
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [secretaryError, setSecretaryError] = useState<string | null>(null);

  const timelineQuery = useQuery({
    queryKey: ["settings", "timeline"],
    queryFn: () => contextApi.getTimeline(),
    retry: false,
  });

  const secretaryQuery = useQuery({
    queryKey: ["settings", "secretary"],
    queryFn: () => fetchSecretary(),
    retry: false,
  });

  const timelineMutation = useMutation({
    mutationFn: (patch: { enabled?: boolean; windowTitle?: boolean }) => contextApi.patchTimeline(patch),
    onSuccess: () => {
      setTimelineError(null);
      void queryClient.invalidateQueries({ queryKey: ["settings", "timeline"] });
    },
    onError: (error: Error) => setTimelineError(error.message),
  });

  const secretaryMutation = useMutation({
    mutationFn: (patch: { enabled: boolean }) => patchSecretary(patch),
    onSuccess: () => {
      setSecretaryError(null);
      void queryClient.invalidateQueries({ queryKey: ["settings", "secretary"] });
    },
    onError: (error: Error) => setSecretaryError(error.message),
  });

  const timelineConfig = timelineQuery.data?.config;
  const secretaryEnabled = secretaryQuery.data?.config?.enabled ?? false;

  return (
    <>
      <SettingsPageHeader icon={Brain} title="采集与记忆" description="时间线与秘书能力" />
      {timelineQuery.isError ? (
        <p className="text-sm text-destructive">{(timelineQuery.error as Error).message}</p>
      ) : null}
      {secretaryQuery.isError ? (
        <p className="text-sm text-destructive">{(secretaryQuery.error as Error).message}</p>
      ) : null}
      {timelineError ? <p className="text-sm text-destructive">{timelineError}</p> : null}
      {secretaryError ? <p className="text-sm text-destructive">{secretaryError}</p> : null}
      <SettingsSection title="时间线采集">
        <SettingsGroup>
          <SettingsItem
            title="采集前台应用"
            description="写入 Context 时间线原始记录"
            action={(
              <SettingsToggle
                checked={Boolean(timelineConfig?.enabled)}
                disabled={timelineQuery.isLoading || timelineMutation.isPending}
                aria-label="切换时间线采集"
                onClick={() => {
                  void timelineMutation.mutateAsync({ enabled: !timelineConfig?.enabled });
                }}
              />
            )}
          />
          <SettingsItem
            title="包含窗口标题"
            description="在时间线中附带窗口标题"
            action={(
              <SettingsToggle
                checked={Boolean(timelineConfig?.windowTitle)}
                disabled={timelineQuery.isLoading || timelineMutation.isPending || !timelineConfig?.enabled}
                aria-label="切换窗口标题采集"
                onClick={() => {
                  void timelineMutation.mutateAsync({ windowTitle: !timelineConfig?.windowTitle });
                }}
              />
            )}
          />
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection title="秘书">
        <SettingsGroup>
          <SettingsItem
            title="启用秘书"
            description="允许秘书循环处理意图与日程"
            action={(
              <SettingsToggle
                checked={secretaryEnabled}
                disabled={secretaryQuery.isLoading || secretaryMutation.isPending}
                aria-label="切换秘书"
                onClick={() => {
                  void secretaryMutation.mutateAsync({ enabled: !secretaryEnabled });
                }}
              />
            )}
          />
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function ModelsSettingsSection() {
  const [providers, setProviders] = useState<{ id: string; name: string; error?: string; models: { id: string; name: string }[] }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/dsh/models", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("模型读取失败 " + response.status);
        return response.json();
      })
      .then(body => setProviders((body as { providers: typeof providers }).providers ?? []))
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);
  return (
    <>
      <SettingsPageHeader icon={Cpu} title="模型" description="当前 DSH 已注册的模型" />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {providers.map(provider => (
        <SettingsSection key={provider.id || provider.error} title={provider.name || provider.id || "模型"}>
          <SettingsGroup>
            {provider.error ? <SettingsItem title="读取失败" description={provider.error} /> : null}
            {provider.models.map(model => <SettingsItem key={model.id} title={model.name} description={model.id} />)}
            {!provider.error && provider.models.length === 0 ? <SettingsItem title="没有模型" description="这个提供方没有返回模型" /> : null}
          </SettingsGroup>
        </SettingsSection>
      ))}
    </>
  );
}

function PresetsSettingsSection() {
  const [items, setItems] = useState<{ id: string; name: string; isDefault: boolean; broken: string; rows: number }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("预设读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        const presets = (body as { presets?: { error?: string; items?: typeof items } }).presets;
        if (presets?.error) setError(presets.error);
        setItems(presets?.items ?? []);
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);
  return (
    <>
      <SettingsPageHeader icon={Sparkles} title="Agent 预设" description="当前配置里的 Agent 预设" />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <SettingsSection>
        <SettingsGroup>
          {items.map(item => (
            <SettingsItem key={item.id} title={item.name} description={`${item.isDefault ? "默认 · " : ""}${item.rows} 行${item.broken ? ` · ${item.broken}` : ""}`} />
          ))}
          {items.length === 0 && !error ? <SettingsItem title="没有预设" description="宿主没有返回 Agent 预设" /> : null}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function PluginSettingsSection() {
  const [items, setItems] = useState<{ name: string; title: string; enabled: boolean }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/dsh/surface", { credentials: "same-origin" })
      .then(response => {
        if (!response.ok) throw new Error("插件读取失败 " + response.status);
        return response.json();
      })
      .then(body => {
        const plugins = (body as { plugins?: { error?: string; items?: typeof items } }).plugins;
        if (plugins?.error) setError(plugins.error);
        setItems(plugins?.items ?? []);
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);
  return (
    <>
      <SettingsPageHeader icon={Puzzle} title="插件管理" description="启用和停用在插件页" />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <SettingsSection>
        <SettingsGroup>
          {items.map(item => <SettingsItem key={item.name} title={item.title} description={item.enabled ? "已启用" : "已停用"} />)}
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function SettingsMain() {
  const location = useLocation();
  let section = <AccountSettingsSection />;
  if (location.pathname.includes("/settings/appearance")) {
    section = <AppearanceSettingsSection />;
  } else if (location.pathname.includes("/settings/models")) {
    section = <ModelsSettingsSection />;
  } else if (location.pathname.includes("/settings/plugins")) {
    section = <PluginSettingsSection />;
  } else if (location.pathname.includes("/settings/presets")) {
    section = <PresetsSettingsSection />;
  } else if (location.pathname.includes("/settings/capture")) {
    section = <CaptureSettingsSection />;
  }

  return <SettingsPage>{section}</SettingsPage>;
}

export function SettingsPageRoute() {
  const location = useLocation();
  if (location.pathname === "/settings" || location.pathname === "/settings/") {
    return <Navigate to="/settings/account" replace />;
  }

  return (
    <AppShell sidebar={<SettingsSidebar />}>
      <SettingsMain />
    </AppShell>
  );
}