import { api } from "./client";

/**
 * Typed access to the CollWe host routes.
 *
 * The renderer never holds a MaaS secret: the account token and the inference
 * key live in the host, and these calls only read what the UI needs to show
 * or ask the host to change.
 */

export type MaasUser = {
  id?: string;
  displayName?: string | null;
  phone?: string | null;
};

export type MaasSession = {
  baseUrl?: string;
  apiKeyBound: boolean;
  signedIn: boolean;
  user?: MaasUser | null;
  provider: string;
  providerLabel: string;
};

export type MaasModelParam = {
  param_key: string;
  display_name?: string;
  description?: string | null;
  body_path?: string;
  param_type?: string;
  ui_widget?: string;
  validation_rules?: { options?: string[] } | null;
  default_value?: unknown;
  example_value?: unknown;
  is_required?: boolean;
  display_order?: number;
};

export type MaasModelEntry = {
  id: string;
  name: string;
  slug: string;
  capability: string;
  vendor?: string;
  description?: string | null;
  is_active?: boolean;
  params?: MaasModelParam[];
  pricing_preview?: unknown;
  /** Whether a call can reach this model on the provider route. */
  routable?: boolean;
};

export type MaasProviderEntry = { key?: string; name?: string; model_count?: number };

export type ModelRef = { provider: string; model: string };
export type ModelCategory = "text" | "image" | "video";

export type UnifiedCatalog = {
  categories: Record<ModelCategory, MaasModelEntry[]>;
  defaults: Record<string, ModelRef | undefined>;
  provider: string;
  providerLabel: string;
};

export type MaasBillingSummary = {
  balance: { balance: string; updated_at?: string };
  total_recharged: string;
  total_consumed: string;
  total_deducted?: string;
  entry_count: number;
};

export type MaasTransactions = {
  entries: Record<string, unknown>[];
  total: number;
  page: number;
  page_size: number;
  filtered_consume_summary?: {
    total_consumed?: string;
    by_capability?: Record<string, string>;
    consume_row_count?: number;
  } | null;
};

export type MaasApiKey = {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  rate_limit_rpm?: number | null;
  expires_at?: string | null;
  spend_limit?: string | null;
  settled_spend?: string;
  last_used_at?: string | null;
  created_at: string;
};

export type MaasCreatedKey = { id: string; name: string; key: string; key_prefix: string };

export type MaasRechargeOrder = {
  order_id: string;
  channel: string;
  amount: string;
  status: string;
  expires_at?: string | null;
  code_url?: string | null;
  pay_url?: string | null;
};

export const collweApi = {
  session: () => api.get<MaasSession>("/collwe/maas/session"),
  sendCode: (phone: string) => api.post<{ ok: boolean }>("/collwe/maas/sms/send-code", { phone }),
  smsStatus: (phone: string) =>
    api.get<{ status: string; reason?: string | null }>("/collwe/maas/sms/send-status?phone=" + encodeURIComponent(phone)),
  login: (phone: string, code: string) =>
    api.post<{ signedIn: boolean; user: MaasUser }>("/collwe/maas/login", { phone, code }),
  logout: () => api.post<{ signedIn: boolean }>("/collwe/maas/logout", {}),
  bindApiKey: (key: string) => api.post<{ apiKeyBound: boolean }>("/collwe/maas/api-key", { key }),
  catalog: (capability?: string, detailed = false) => {
    const query = new URLSearchParams();
    if (capability) query.set("capability", capability);
    if (detailed) query.set("detailed", "true");
    const suffix = query.toString() ? "?" + query.toString() : "";
    return api.get<{ providers: MaasProviderEntry[]; models: MaasModelEntry[]; provider: string; providerLabel: string }>(
      "/collwe/maas/catalog" + suffix,
    );
  },
  billingSummary: () => api.get<MaasBillingSummary>("/collwe/maas/billing/summary"),
  transactions: (options: { page?: number; pageSize?: number; datePreset?: string } = {}) => {
    const query = new URLSearchParams();
    query.set("page", String(options.page ?? 1));
    query.set("pageSize", String(options.pageSize ?? 20));
    if (options.datePreset) query.set("datePreset", options.datePreset);
    return api.get<MaasTransactions>("/collwe/maas/billing/transactions?" + query.toString());
  },
  keys: () => api.get<MaasApiKey[]>("/collwe/maas/keys"),
  createKey: (name: string) => api.post<MaasCreatedKey>("/collwe/maas/keys", { name }),
  removeKey: (keyId: string) =>
    api.delete<{ deleted: boolean; keyId: string }>("/collwe/maas/keys?keyId=" + encodeURIComponent(keyId)),
  models: () => api.get<UnifiedCatalog>("/collwe/models"),
  setDefaultModel: (category: ModelCategory, model: string) =>
    api.post<{ defaults: Record<string, ModelRef | undefined> }>("/collwe/models/default", {
      category,
      provider: "collwe",
      model,
    }),
  recharge: (amount: string, channel: "wechat" | "alipay") =>
    api.post<MaasRechargeOrder>("/collwe/maas/recharge", { amount, channel }),
  orderStatus: (orderId: string) =>
    api.get<MaasRechargeOrder>("/collwe/maas/recharge?orderId=" + encodeURIComponent(orderId)),
  syncOrder: (orderId: string) => api.post<MaasRechargeOrder>("/collwe/maas/recharge", { orderId }),
};