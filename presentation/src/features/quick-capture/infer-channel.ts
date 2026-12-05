export type QuickCaptureUiChannel =
  | "note"
  | "link"
  | "image"
  | "file"
  | "voice"
  | "selection"
  | "clipboard";

const HTTP_URL_RE = /^https?:\/\/\S+/i;
const ANY_URL_RE = /^[a-z][a-z0-9+.-]*:\/\/\S+/i;

export function looksLikeUrl(raw: string): boolean {
  return ANY_URL_RE.test(raw.trim());
}

export function isAllowedWebUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function inferQuickCaptureChannel(
  raw: string,
  opts: {
    hasAsset?: boolean;
    forcedChannel?: QuickCaptureUiChannel | null;
    assetKind?: "image" | "file";
  },
): QuickCaptureUiChannel {
  if (opts.hasAsset) return opts.assetKind === "file" ? "file" : "image";
  if (opts.forcedChannel === "link") return "link";
  if (opts.forcedChannel && opts.forcedChannel !== "note") return opts.forcedChannel;
  const trimmed = raw.trim();
  if (looksLikeUrl(trimmed) && !trimmed.includes("\n")) return "link";
  return "note";
}

export function splitNoteLines(text: string): { title: string; body: string } {
  const lines = text.split(/\r?\n/);
  const title = lines[0]?.trim() ?? "";
  const body = lines.slice(1).join("\n").trim();
  return { title, body };
}

export function buildQuickCaptureContent(
  channel: QuickCaptureUiChannel,
  raw: string,
  assetId?: string | null,
  assetIds?: string[],
): Record<string, unknown> {
  const text = raw.trim();
  if (channel === "link") {
    const url = HTTP_URL_RE.test(text) ? text : String(text.split(/\s+/)[0] ?? "");
    return { url, note: text === url ? "" : text.replace(url, "").trim() };
  }
  if (channel === "selection" || channel === "clipboard") {
    const split = splitNoteLines(text);
    const ids = assetIds?.length ? assetIds : assetId ? [assetId] : [];
    if (ids.length > 0) {
      return {
        text,
        source: channel,
        assetId: ids[0],
        assetIds: ids,
        title: split.title || undefined,
        body: split.body,
      };
    }
    return { text, source: channel, title: split.title || undefined, body: split.body };
  }
  const ids = assetIds?.length ? assetIds : assetId ? [assetId] : [];
  if (ids.length > 0) {
    const split = splitNoteLines(text);
    return { text, assetId: ids[0], assetIds: ids, title: split.title || undefined, body: split.body };
  }
  const split = splitNoteLines(text);
  return { text, title: split.title || undefined, body: split.body };
}
