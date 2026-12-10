import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  SettingsGroup,
  SettingsItem,
  SettingsPageHeader,
  SettingsSection,
} from "@/components/settings/SettingsScaffold";
import {
  collweApi,
  type MaasApiKey,
  type MaasBillingSummary,
  type MaasCreatedKey,
  type MaasModelEntry,
  type MaasRechargeOrder,
  type MaasSession,
  type MaasTransactions,
} from "@/api/collwe";
import { BalanceTab, CatalogTab, KeysTab, LedgerTab } from "./MaaSAccountTabs";
import { useCallback, useEffect, useState } from "react";
import { KeyRound, LogOut, RefreshCw, Wallet } from "lucide-react";

/**
 * The MaaS account center.
 *
 * The header shows who is signed in. Below it are exactly four tabs: the
 * model catalog, the balance and recharge, the consumption ledger and the
 * API keys. There is no skill market, no community and no online playground:
 * this is the account surface of the product, not a copy of the MaaS site.
 */
export function MaaSAccountCenter() {
  const [session, setSession] = useState<MaasSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [codeState, setCodeState] = useState<string>("");
  const [apiKeyInput, setApiKeyInput] = useState("");

  const refresh = useCallback(async () => {
    try {
      setSession(await collweApi.session());
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const sendCode = async () => {
    setBusy(true);
    try {
      await collweApi.sendCode(phone);
      setCodeState("验证码已发送");
      const status = await collweApi.smsStatus(phone);
      setCodeState(status.status === "delivered" ? "验证码已送达" : status.status + (status.reason ? "：" + status.reason : ""));
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const login = async () => {
    setBusy(true);
    try {
      await collweApi.login(phone, code);
      setCode("");
      setCodeState("");
      await refresh();
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await collweApi.logout();
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const bindKey = async () => {
    setBusy(true);
    try {
      await collweApi.bindApiKey(apiKeyInput);
      setApiKeyInput("");
      await refresh();
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const user = session?.user;

  return (
    <>
      <SettingsPageHeader
        icon={Wallet}
        title="MaaS 账户中心"
        description="CollWe 使用的模型账户、余额与密钥都在这里管理。"
        action={
          <Button type="button" size="sm" variant="ghost" onClick={() => void refresh()}>
            <RefreshCw className="size-4" />
            刷新
          </Button>
        }
      />

      <SettingsSection>
        <SettingsGroup>
          <SettingsItem
            title={user?.displayName || (session?.signedIn ? "已登录" : "未登录")}
            description={session?.signedIn ? "MaaS 账号" : "登录后可以查看余额、流水并管理推理密钥"}
          />
          <SettingsItem title="用户 ID" description={user?.id || (session?.signedIn ? "读取中" : "未登录")} />
          <SettingsItem title="手机号" description={user?.phone || (session?.signedIn ? "读取中" : "未登录")} />
          <SettingsItem
            title="推理 API Key"
            description={session?.apiKeyBound ? "已绑定，调用 MaaS 模型时由宿主使用" : "未绑定，模型调用会失败"}
            action={
              <Badge variant={session?.apiKeyBound ? "secondary" : "destructive"}>
                {session?.apiKeyBound ? "已绑定" : "未绑定"}
              </Badge>
            }
          />
        </SettingsGroup>
      </SettingsSection>

      {error ? (
        <SettingsSection>
          <SettingsGroup>
            <SettingsItem title="操作未完成" description={error} />
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      {session?.signedIn ? (
        <SettingsSection title="登录状态">
          <SettingsGroup>
            <SettingsItem
              title="退出登录"
              description="退出后宿主不再使用这个账号的凭据，已选的默认模型也会清空。"
              action={
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void logout()}>
                  <LogOut className="size-4" />
                  退出
                </Button>
              }
            />
          </SettingsGroup>
        </SettingsSection>
      ) : (
        <SettingsSection title="登录">
          <SettingsGroup>
            <SettingsItem
              title="手机号"
              description="使用 MaaS 的短信验证码登录。"
              action={
                <Input
                  className="w-40"
                  value={phone}
                  placeholder="手机号"
                  onChange={(event) => setPhone(event.target.value)}
                />
              }
            />
            <SettingsItem
              title="验证码"
              description={codeState || "发送验证码后填写"}
              action={
                <div className="flex items-center gap-2">
                  <Input
                    className="w-32"
                    value={code}
                    placeholder="验证码"
                    onChange={(event) => setCode(event.target.value)}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={busy || !phone} onClick={() => void sendCode()}>
                    发送
                  </Button>
                  <Button type="button" size="sm" disabled={busy || !phone || !code} onClick={() => void login()}>
                    登录
                  </Button>
                </div>
              }
            />
          </SettingsGroup>
        </SettingsSection>
      )}

      <SettingsSection title="绑定推理密钥">
        <SettingsGroup>
          <SettingsItem
            title="MaaS API Key"
            description="密钥只保存在宿主里，前端和创作插件都拿不到明文。"
            action={
              <div className="flex items-center gap-2">
                <Input
                  className="w-56"
                  type="password"
                  value={apiKeyInput}
                  placeholder="sk-..."
                  onChange={(event) => setApiKeyInput(event.target.value)}
                />
                <Button type="button" size="sm" disabled={busy || !apiKeyInput} onClick={() => void bindKey()}>
                  <KeyRound className="size-4" />
                  绑定
                </Button>
              </div>
            }
          />
        </SettingsGroup>
      </SettingsSection>

      <Tabs defaultValue="catalog" className="flex flex-col gap-4">
        <TabsList>
          <TabsTrigger value="catalog">模型广场</TabsTrigger>
          <TabsTrigger value="balance">余额与充值</TabsTrigger>
          <TabsTrigger value="ledger">消费流水</TabsTrigger>
          <TabsTrigger value="keys">API 与密钥</TabsTrigger>
        </TabsList>
        <TabsContent value="catalog">
          <CatalogTab />
        </TabsContent>
        <TabsContent value="balance">
          <BalanceTab />
        </TabsContent>
        <TabsContent value="ledger">
          <LedgerTab />
        </TabsContent>
        <TabsContent value="keys">
          <KeysTab />
        </TabsContent>
      </Tabs>
    </>
  );
}