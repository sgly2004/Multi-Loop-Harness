import type { ContextCardDetail, ContextCardKind, ContextCardSummary } from "@/features/context/types/context-card";

export type ContextRecord = {
  id: string;
  sourceKind: string;
  sourceRef: string;
  occurredAt: number;
  ingestedAt: number;
  scope: string;
  tags: string[];
  originalText: string;
  media: { path: string; name: string; mime: string }[];
  derivedText: string;
  derivedStatus: "none" | "pending" | "ready" | "failed";
  derivedMeta: Record<string, unknown>;
  deletedAt?: number | null;
};

function excerpt(text: string, max = 280): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

function cardDateFromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function resolveKind(record: ContextRecord): ContextCardKind {
  if (record.derivedStatus === "ready" && record.derivedText.trim()) return "processed";
  return "original";
}

function resolveTitle(record: ContextRecord, kind: ContextCardKind): string | null {
  if (kind !== "processed") return null;
  const metaTitle = record.derivedMeta.title;
  if (typeof metaTitle === "string" && metaTitle.trim()) return metaTitle.trim();
  const ref = record.sourceRef.trim();
  if (ref && !ref.startsWith("capture:")) return ref;
  return null;
}

function bodyText(record: ContextRecord, kind: ContextCardKind): string {
  return kind === "processed" ? record.derivedText : record.originalText;
}

export function recordToContextCardSummary(record: ContextRecord): ContextCardSummary {
  const kind = resolveKind(record);
  const text = bodyText(record, kind);
  return {
    id: record.id,
    kind,
    status: "active",
    title: resolveTitle(record, kind),
    bodyExcerpt: excerpt(text),
    cardDate: cardDateFromMs(record.occurredAt),
    capturedAt: new Date(record.occurredAt).toISOString(),
    updatedAt: new Date(record.ingestedAt).toISOString(),
    originKind: record.sourceKind,
    collectorInstanceId: null,
    captureOpen: false,
    version: 1,
    memoryWritten: false,
    processedCount: kind === "processed" ? 1 : 0,
    tags: record.tags ?? [],
  };
}

export function recordToContextCardDetail(record: ContextRecord): ContextCardDetail {
  const summary = recordToContextCardSummary(record);
  return {
    ...summary,
    body: bodyText(record, summary.kind),
    tags: summary.tags,
    captureCompletedNotice: false,
    version: 1,
    captureMedia: [],
  };
}

export async function fetchContextRecords(): Promise<ContextRecord[]> {
  const response = await fetch("/api/context/records", { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`原始记录读取失败 ${response.status}`);
  }
  const body = await response.json();
  return Array.isArray(body) ? (body as ContextRecord[]) : [];
}