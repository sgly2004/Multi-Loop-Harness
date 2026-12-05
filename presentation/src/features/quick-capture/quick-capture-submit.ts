import {
  inferQuickCaptureChannel,
  isAllowedWebUrl,
  looksLikeUrl,
  type QuickCaptureUiChannel,
} from "./infer-channel";

export type QuickCaptureSubmitDraft = {
  text: string;
  forcedChannel: QuickCaptureUiChannel | null;
  assetCount: number;
  assetKinds: Array<"image" | "file">;
};

export function isQuickCaptureLinkInvalid(
  text: string,
  forcedChannel: QuickCaptureUiChannel | null,
  opts?: { assetCount?: number },
): boolean {
  if ((opts?.assetCount ?? 0) > 0) return false;
  const candidate = text.trim();
  if (!candidate) return false;
  if (forcedChannel === "link") {
    return !isAllowedWebUrl(candidate);
  }
  if (forcedChannel && forcedChannel !== "note") {
    return false;
  }
  if (looksLikeUrl(candidate) && !candidate.includes("\n")) {
    return !isAllowedWebUrl(candidate);
  }
  return false;
}

export function canSubmitQuickCapture(draft: QuickCaptureSubmitDraft): boolean {
  if (isQuickCaptureLinkInvalid(draft.text, draft.forcedChannel, { assetCount: draft.assetCount })) return false;

  if (draft.assetCount > 0) return true;

  const channel = inferQuickCaptureChannel(draft.text, {
    hasAsset: draft.assetCount > 0,
    forcedChannel: draft.forcedChannel,
    assetKind: draft.assetKinds.includes("file") ? "file" : "image",
  });

  if (channel === "link") {
    const trimmed = draft.text.trim();
    return Boolean(trimmed) && isAllowedWebUrl(trimmed);
  }
  if (channel === "image" || channel === "file" || channel === "voice") {
    return draft.assetCount > 0;
  }
  return Boolean(draft.text.trim());
}

export function resolveQuickCaptureSubmitChannel(draft: QuickCaptureSubmitDraft): QuickCaptureUiChannel {
  const channel = inferQuickCaptureChannel(draft.text, {
    hasAsset: draft.assetCount > 0,
    forcedChannel: draft.forcedChannel,
    assetKind: draft.assetKinds.includes("file") ? "file" : "image",
  });
  if (draft.assetCount > 0 && channel === "image" && draft.assetKinds.includes("file")) {
    return "file";
  }
  return channel;
}
