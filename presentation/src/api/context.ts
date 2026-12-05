export type ContextRecord = {
  id: string;
  sourceKind: string;
  sourceRef: string;
  occurredAt: number;
  originalText: string;
  tags: string[];
};

export type TimelineConfig = {
  enabled: boolean;
  paused: boolean;
  exclude: string[];
  retainMs: number;
  windowTitle: boolean;
};

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

function errorText(payload: unknown, status: number): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    if (typeof error === "string") return error;
  }
  return `Request failed (${status})`;
}

export const contextApi = {
  async listRecords(query?: { sourceKind?: string }): Promise<ContextRecord[]> {
    const url = new URL("/api/context/records", window.location.origin);
    if (query?.sourceKind) url.searchParams.set("sourceKind", query.sourceKind);
    const res = await fetch(url, { credentials: "same-origin" });
    const payload = await readJson(res);
    if (!res.ok) throw new Error(errorText(payload, res.status));
    return Array.isArray(payload) ? (payload as ContextRecord[]) : [];
  },

  async appendCapture(input: { text: string; tags?: string[]; sourceRef?: string }): Promise<unknown> {
    const res = await fetch("/api/context/records", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceKind: "capture",
        sourceRef: input.sourceRef ?? "capture:ui",
        text: input.text,
        tags: input.tags ?? [],
        idempotencyKey: crypto.randomUUID(),
        scope: "global",
      }),
    });
    const payload = await readJson(res);
    if (!res.ok) throw new Error(errorText(payload, res.status));
    return payload;
  },

  async getTimeline(): Promise<{ config: TimelineConfig; status?: unknown }> {
    const res = await fetch("/api/context/timeline", { credentials: "same-origin" });
    const payload = await readJson(res);
    if (!res.ok) throw new Error(errorText(payload, res.status));
    const record = payload as { config?: TimelineConfig };
    return {
      config: record.config ?? {
        enabled: false,
        paused: false,
        exclude: [],
        retainMs: 0,
        windowTitle: false,
      },
      status: (payload as { status?: unknown }).status,
    };
  },

  async patchTimeline(patch: Partial<TimelineConfig>): Promise<{ config: TimelineConfig }> {
    const res = await fetch("/api/context/timeline", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const payload = await readJson(res);
    if (!res.ok) throw new Error(errorText(payload, res.status));
    const record = payload as { config?: TimelineConfig };
    return {
      config: record.config ?? {
        enabled: false,
        paused: false,
        exclude: [],
        retainMs: 0,
        windowTitle: false,
      },
    };
  },
};

export type SecretaryConfig = {
  enabled?: boolean;
  model?: string;
  preference?: string;
  quiet?: string;
};

export async function fetchSecretary(): Promise<{
  config?: SecretaryConfig;
  grouped?: unknown[];
  inbox?: unknown[];
  intents?: unknown[];
}> {
  const res = await fetch("/api/secretary", { credentials: "same-origin" });
  const payload = await readJson(res);
  if (!res.ok) throw new Error(errorText(payload, res.status));
  return (payload ?? {}) as {
    config?: SecretaryConfig;
    grouped?: unknown[];
    inbox?: unknown[];
    intents?: unknown[];
  };
}

export async function patchSecretary(patch: Partial<SecretaryConfig>): Promise<SecretaryConfig> {
  const res = await fetch("/api/secretary", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const payload = await readJson(res);
  if (!res.ok) throw new Error(errorText(payload, res.status));
  const record = payload as { config?: SecretaryConfig };
  return record.config ?? {};
}

export type ScheduleRow = {
  id: string;
  startAt?: string;
  endAt?: string;
  title?: string;
  allDay?: boolean;
};

export async function fetchSchedules(): Promise<ScheduleRow[]> {
  const res = await fetch("/api/schedules", { credentials: "same-origin" });
  const payload = await readJson(res);
  if (!res.ok) throw new Error(errorText(payload, res.status));
  if (Array.isArray(payload)) {
    return payload.map(normalizeScheduleRow).filter((row): row is ScheduleRow => Boolean(row));
  }
  if (payload && typeof payload === "object") {
    const record = payload as { events?: unknown[]; schedules?: unknown[]; items?: unknown[] };
    const list = record.events ?? record.schedules ?? record.items ?? [];
    if (Array.isArray(list)) {
      return list.map(normalizeScheduleRow).filter((row): row is ScheduleRow => Boolean(row));
    }
  }
  return [];
}

export function invalidateContextRecordsCache(): void {
  /* ContextPage polls /api/context/records directly; no client cache yet. */
}

function normalizeScheduleRow(value: unknown): ScheduleRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id : typeof row.scheduleId === "string" ? row.scheduleId : "";
  if (!id) return null;
  return {
    id,
    startAt: typeof row.startAt === "string" ? row.startAt : typeof row.at === "string" ? row.at : undefined,
    endAt: typeof row.endAt === "string" ? row.endAt : undefined,
    title: typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : undefined,
    allDay: typeof row.allDay === "boolean" ? row.allDay : undefined,
  };
}