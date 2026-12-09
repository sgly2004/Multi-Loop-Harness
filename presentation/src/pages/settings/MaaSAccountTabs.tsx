import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingsGroup, SettingsItem } from "@/components/settings/SettingsScaffold";
import {
  collweApi,
  type MaasApiKey,
  type MaasBillingSummary,
  type MaasCreatedKey,
  type MaasModelEntry,
  type MaasRechargeOrder,
  type MaasTransactions,
} from "@/api/collwe";
import { useCallback, useEffect, useMemo, useState } from "react";

function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    loader()
      .then((value) => {
        if (!alive) return;
        setData(value);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { data, error, loading, reload };
}

function LoadState({ loading, error }: { loading: boolean; error: string | null }) {
  if (error) return <SettingsItem title="读取失败" description={error} />;
  if (loading) return <SettingsItem title="读取中" description="正在从 MaaS 读取真实数据" />;
  return null;
}

const CAPABILITY_LABEL: Record<string, string> = {
  chat: "文本",
  image: "图像",
  video: "视频",
};

/** The model catalog of the signed-in account: what it can use and what it costs. */
/** What the account pays for one model, when the catalog knows the price. */
function priceLine(preview: unknown): string | null {
  if (!preview || typeof preview !== "object") return null;
  const p = preview as {
    error?: string;
    currency?: string;
    dimensions?: { label?: string; rate_rows?: { rate?: number; unit?: string }[] }[];
  };
  if (p.error) return "价格暂不可用";
  const dims = (p.dimensions ?? []).map((dim) => {
    const row = (dim.rate_rows ?? [])[0];
    const rate = row && typeof row.rate === "number" ? String(row.rate) + (row.unit ? " " + row.unit : "") : "";
    return [dim.label, rate].filter(Boolean).join(" ");
  }).filter(Boolean);
  if (!dims.length) return p.currency ?? null;
  return dims.join(" · ");
}

/** The parameters a model declares, in one line. */
function paramsLine(model: MaasModelEntry): string | null {
  const params = model.params ?? [];
  if (!params.length) return null;
  const names = params.slice(0, 4).map((param) => param.display_name || param.param_key);
  const rest = params.length - names.length;
  return names.join("、") + (rest > 0 ? ` 等 ${params.length} 个` : "");
}

export function CatalogTab() {
  const { data, error, loading } = useAsync(() => collweApi.catalog(undefined, true), []);
  const [search, setSearch] = useState("");
  const [capability, setCapability] = useState("all");
  const models = useMemo(() => {
    const rows = data?.models ?? [];
    const needle = search.trim().toLowerCase();
    return rows.filter((model: MaasModelEntry) => {
      if (capability !== "all" && model.capability !== capability) return false;
      if (!needle) return true;
      return (
        model.name.toLowerCase().includes(needle) ||
        model.slug.toLowerCase().includes(needle) ||
        (model.vendor ?? "").toLowerCase().includes(needle)
      );
    });
  }, [data, search, capability]);
  return (
    <SettingsGroup>
      <SettingsItem
        title="搜索模型"
        description="按名称、slug 或厂商过滤账号真正可用的模型。"
        action={
          <Input
            className="w-48"
            value={search}
            placeholder="搜索"
            onChange={(event) => setSearch(event.target.value)}
          />
        }
      />
      <SettingsItem
        title="能力"
        description="按文本、图像、视频过滤这个账号真正可用的模型。"
        action={(
          <select
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
            value={capability}
            onChange={(event) => setCapability(event.target.value)}
          >
            <option value="all">全部</option>
            <option value="chat">文本</option>
            <option value="image">图像</option>
            <option value="video">视频</option>
          </select>
        )}
      />
      <LoadState loading={loading} error={error} />
      {models.map((model: MaasModelEntry) => {
        const price = priceLine(model.pricing_preview);
        const params = paramsLine(model);
        return (
          <SettingsItem
            key={model.id}
            title={model.name}
            description={(
              <span className="flex flex-wrap items-center gap-2">
                <code className="text-[12px] text-muted-foreground">{model.slug}</code>
                <Badge variant="secondary">{CAPABILITY_LABEL[model.capability] ?? model.capability}</Badge>
                {model.vendor ? <span>{model.vendor}</span> : null}
                {/* The account catalogue decides whether a price is published. A model
                    without one says so, instead of leaving the price out. */}
                <span>价格 {price ?? "账户目录未提供"}</span>
                {params ? <span>参数 {params}</span> : null}
                {model.routable === false ? <Badge variant="destructive">未接入调用路由</Badge> : null}
              </span>
            )}
          />
        );
      })}
      {!loading && !error && models.length === 0 ? (
        <SettingsItem title="没有模型" description="这个账号当前没有可用的模型。" />
      ) : null}
    </SettingsGroup>
  );
}

/** The balance and the recharge order. An unpaid order never changes the balance. */
export function BalanceTab() {
  const summary = useAsync<MaasBillingSummary>(() => collweApi.billingSummary(), []);
  const [amount, setAmount] = useState("");
  const [channel, setChannel] = useState<"wechat" | "alipay">("wechat");
  const [order, setOrder] = useState<MaasRechargeOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createOrder = async () => {
    setBusy(true);
    try {
      setOrder(await collweApi.recharge(amount, channel));
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    if (!order) return;
    setBusy(true);
    try {
      const next = await collweApi.syncOrder(order.order_id);
      setOrder({ ...order, status: next.status });
      summary.reload();
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup>
      <LoadState loading={summary.loading} error={summary.error} />
      <SettingsItem title="账户余额" description={summary.data ? summary.data.balance.balance + " 元" : "读取中"} />
      <SettingsItem title="累计充值" description={summary.data ? summary.data.total_recharged + " 元" : "读取中"} />
      <SettingsItem title="累计消费" description={summary.data ? summary.data.total_consumed + " 元" : "读取中"} />
      <SettingsItem title="流水条数" description={summary.data ? String(summary.data.entry_count) : "读取中"} />
      <SettingsItem
        title="创建充值订单"
        description="订单未支付时余额不变；支付成功后由支付渠道确认到账。"
        action={
          <div className="flex items-center gap-2">
            <Input className="w-28" value={amount} placeholder="金额" onChange={(event) => setAmount(event.target.value)} />
            <Button type="button" size="sm" variant="outline" onClick={() => setChannel(channel === "wechat" ? "alipay" : "wechat")}>
              {channel === "wechat" ? "微信" : "支付宝"}
            </Button>
            <Button type="button" size="sm" disabled={busy || !amount} onClick={() => void createOrder()}>
              下单
            </Button>
          </div>
        }
      />
      {error ? <SettingsItem title="下单未完成" description={error} /> : null}
      {order ? (
        <SettingsItem
          title={"充值订单 " + order.order_id}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{order.status}</Badge>
              <span>{order.amount} 元 · {order.channel}</span>
              {order.pay_url ? (
                <a className="underline" href={order.pay_url} target="_blank" rel="noreferrer">
                  打开支付
                </a>
              ) : null}
              {order.code_url ? (
                <a className="underline" href={order.code_url} target="_blank" rel="noreferrer">
                  支付码
                </a>
              ) : null}
            </span>
          }
          action={
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void sync()}>
              同步状态
            </Button>
          }
        />
      ) : null}
    </SettingsGroup>
  );
}

/** The consumption ledger of the account. */
export function LedgerTab() {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("");
  const ledger = useAsync<MaasTransactions>(() => collweApi.transactions({ page, pageSize: 20 }), [page]);
  const total = ledger.data?.total ?? 0;
  const rows = useMemo(() => {
    const entries = ledger.data?.entries ?? [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((entry: Record<string, unknown>) =>
      [entry["entry_type"], entry["ref_id"], entry["credit_source"], entry["amount"], entry["created_at"]]
        .some((value) => String(value ?? "").toLowerCase().includes(needle)),
    );
  }, [ledger.data, filter]);
  return (
    <SettingsGroup>
      <SettingsItem
        title="筛选消费"
        description="按类型、关联单号、来源、金额或时间过滤这一页的流水。"
        action={(
          <Input
            className="w-48"
            value={filter}
            placeholder="筛选"
            onChange={(event) => setFilter(event.target.value)}
          />
        )}
      />
      <LoadState loading={ledger.loading} error={ledger.error} />
      {rows.map((entry: Record<string, unknown>, index: number) => (
        <SettingsItem
          key={String(entry["id"] ?? index)}
          title={String(entry["entry_type"] ?? "流水")}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <span>{String(entry["amount"] ?? "")}</span>
              <span>余额 {String(entry["balance_after"] ?? "")}</span>
              {entry["ref_id"] ? <span>关联 {String(entry["ref_id"])}</span> : null}
              {entry["credit_source"] ? <span>来源 {String(entry["credit_source"])}</span> : null}
              {entry["created_at"] ? <span>{String(entry["created_at"])}</span> : null}
            </span>
          }
        />
      ))}
      {!ledger.loading && !ledger.error && rows.length === 0 ? (
        <SettingsItem title="没有流水" description="这个账号还没有消费记录。" />
      ) : null}
      <SettingsItem
        title="分页"
        description={"第 " + String(page) + " 页，共 " + String(total) + " 条"}
        action={
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              上一页
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={rows.length < 20} onClick={() => setPage((value) => value + 1)}>
              下一页
            </Button>
          </div>
        }
      />
    </SettingsGroup>
  );
}

/** The inference keys of the account. The plaintext is shown once, at creation. */
export function KeysTab() {
  const [name, setName] = useState("");
  const [created, setCreated] = useState<MaasCreatedKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = useAsync<MaasApiKey[]>(() => collweApi.keys(), []);

  const create = async () => {
    setBusy(true);
    try {
      setCreated(await collweApi.createKey(name));
      setName("");
      keys.reload();
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (keyId: string) => {
    setBusy(true);
    try {
      await collweApi.removeKey(keyId);
      keys.reload();
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup>
      <LoadState loading={keys.loading} error={keys.error} />
      <SettingsItem
        title="创建密钥"
        description="新建的密钥明文只在创建时返回一次，之后无法再读。"
        action={
          <div className="flex items-center gap-2">
            <Input className="w-40" value={name} placeholder="名称" onChange={(event) => setName(event.target.value)} />
            <Button type="button" size="sm" disabled={busy || !name} onClick={() => void create()}>
              创建
            </Button>
          </div>
        }
      />
      {created ? (
        <SettingsItem
          title="新密钥（只显示这一次）"
          description={
            <code className="break-all text-[12px]">{created.key}</code>
          }
        />
      ) : null}
      {error ? <SettingsItem title="操作未完成" description={error} /> : null}
      {(keys.data ?? []).map((key: MaasApiKey) => (
        <SettingsItem
          key={key.id}
          title={key.name}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <code className="text-[12px]">{key.key_prefix}...</code>
              <Badge variant={key.is_active ? "secondary" : "destructive"}>{key.is_active ? "启用" : "已停用"}</Badge>
              {key.settled_spend ? <span>已结算 {key.settled_spend}</span> : null}
              {key.last_used_at ? <span>最近使用 {key.last_used_at}</span> : null}
            </span>
          }
          action={
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void remove(key.id)}>
              停用
            </Button>
          }
        />
      ))}
      {!keys.loading && !keys.error && (keys.data ?? []).length === 0 ? (
        <SettingsItem title="没有密钥" description="这个账号还没有创建推理密钥。" />
      ) : null}
    </SettingsGroup>
  );
}