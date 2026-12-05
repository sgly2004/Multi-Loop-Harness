export type ContextCardKind = "original" | "processed";
export type ContextCardStatus = "active" | "archived" | "trashed";

export type ContextCardSummary = {
  id: string;
  kind: ContextCardKind;
  status: ContextCardStatus;
  title: string | null;
  bodyExcerpt: string;
  cardDate: string;
  capturedAt: string;
  updatedAt: string;
  originKind: string;
  collectorInstanceId: string | null;
  captureOpen: boolean;
  version: number;
  memoryWritten: boolean;
  processedCount: number;
  tags: string[];
};

export type ContextCardCaptureMedia = {
  assetId: string;
  kind: string;
  contentType: string | null;
  contentUrl: string;
};

export type ContextCardDetail = ContextCardSummary & {
  body: string;
  tags: string[];
  captureCompletedNotice: boolean;
  version: number;
  captureMedia?: ContextCardCaptureMedia[];
};