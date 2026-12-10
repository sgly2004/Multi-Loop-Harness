import {
  SettingsGroup,
  SettingsItem,
  SettingsPage,
  SettingsPageHeader,
  SettingsSection,
} from "@/components/settings/SettingsScaffold";
import { Button } from "@/components/ui/button";
import { nativeHost } from "@/host/native";
import { AppShell, ColumnTitle } from "@/shell/AppShell";
import { ContextItem, SlidingContextNav } from "@/shell/ContextNav";
import { Cpu, Palette, Sparkles, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AppearanceSettingsSection } from "@/pages/settings/AppearanceSettingsSection";
import { MaaSAccountCenter } from "@/pages/settings/MaaSAccountCenter";
import { ModelSettingsSection } from "@/pages/settings/ModelSettingsSection";

function SettingsSidebar() {
  const location = useLocation();
  const items = [
    { to: "/settings/account", label: "MaaS 账户", icon: Wallet },
    { to: "/settings/host-account", label: "宿主账号", icon: Wallet },
    { to: "/settings/appearance", label: "通用设置", icon: Palette },
    { to: "/settings/models", label: "模型", icon: Cpu },
    { to: "/settings/presets", label: "Agent 预设", icon: Sparkles },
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

function NativeSettings({ id, icon, title, description }: { id: string; icon: typeof Cpu; title: string; description: string }) {
  const host = nativeHost();
  return (
    <>
      <SettingsPageHeader icon={icon} title={title} description={description} />
      <div className="min-h-[520px] overflow-auto">
        {host?.renderSettings ? host.renderSettings(id) : <p className="text-sm text-destructive">当前页面没有接上 DSH 的原生设置。</p>}
      </div>
    </>
  );
}

function SettingsMain() {
  const location = useLocation();
  // The account center and the model configuration are the CollWe ones: they
  // carry the account, the key and the per-category defaults. The native
  // surfaces stay where they are the only truth, like the agent presets.
  let section = <MaaSAccountCenter />;
  if (location.pathname.includes("/settings/host-account")) {
    section = <AccountSettingsSection />;
  } else if (location.pathname.includes("/settings/appearance")) {
    section = <AppearanceSettingsSection />;
  } else if (location.pathname.includes("/settings/models")) {
    section = <ModelSettingsSection />;
  } else if (location.pathname.includes("/settings/presets")) {
    section = <NativeSettings id="agent-presets" icon={Sparkles} title="Agent 预设" description="DSH 原生预设。创建、编辑和默认选择都走宿主。" />;
  }
  return <SettingsPage>{section}</SettingsPage>;
}

export function SettingsPageRoute() {
  const location = useLocation();
  if (location.pathname === "/settings" || location.pathname === "/settings/") {
    return <Navigate to="/settings/account" replace />;
  }
  if (location.pathname.startsWith("/settings/plugins")) return <Navigate to="/plugins" replace />;
  if (location.pathname.startsWith("/settings/capture")) return <Navigate to="/context/settings" replace />;

  return (
    <AppShell sidebar={<SettingsSidebar />}>
      <SettingsMain />
    </AppShell>
  );
}