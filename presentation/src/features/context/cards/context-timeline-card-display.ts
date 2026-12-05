export type TimelineEvidenceItem = {
  at: string;
  kind: "episode" | "screenshot";
  label: string;
  assetId?: string;
};

export type ParsedTimelineProcessedCard = {
  isTimeline: boolean;
  summary: string;
  evidence: TimelineEvidenceItem[];
};

function parseEvidenceSection(block: string): TimelineEvidenceItem[] {
  const items: TimelineEvidenceItem[] = [];
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("|");
    if (parts.length < 3) continue;
    const at = parts[0]!.trim();
    const kind = parts[1]!.trim();
    if (kind === "screenshot") {
      items.push({
        at,
        kind: "screenshot",
        assetId: parts[2]!.trim(),
        label: parts.slice(3).join("|").trim() || "截图",
      });
      continue;
    }
    if (kind === "episode") {
      items.push({ at, kind: "episode", label: parts.slice(2).join("|").trim() });
    }
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

function legacyEpisodesFromBody(normalized: string): TimelineEvidenceItem[] {
  const episodeIdx = normalized.indexOf("## Episode");
  if (episodeIdx < 0) return [];
  const block = normalized.slice(episodeIdx + "## Episode".length);
  const end = block.search(/\n## /);
  const lines = (end >= 0 ? block.slice(0, end) : block)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "));
  return lines.map((line, index) => ({
    at: String(index).padStart(8, "0"),
    kind: "episode" as const,
    label: line.slice(2),
  }));
}

export function parseTimelineProcessedBody(
  title: string | null | undefined,
  body: string,
): ParsedTimelineProcessedCard {
  const isTimeline = Boolean(title?.includes("本机时间线"));
  if (!isTimeline) {
    return { isTimeline: false, summary: body.trim(), evidence: [] };
  }
  const normalized = body.replace(/\r\n/g, "\n");
  const summaryIdx = normalized.indexOf("## 归纳");
  let summary = "";
  if (summaryIdx >= 0) {
    const after = normalized.slice(summaryIdx + "## 归纳".length).trim();
    const nextHeading = after.indexOf("\n## ");
    summary = (nextHeading >= 0 ? after.slice(0, nextHeading) : after).trim();
  } else {
    summary = normalized.trim();
  }
  const evidenceIdx = normalized.indexOf("## 证据");
  let evidence: TimelineEvidenceItem[] = [];
  if (evidenceIdx >= 0) {
    const block = normalized.slice(evidenceIdx + "## 证据".length);
    const end = block.search(/\n## /);
    evidence = parseEvidenceSection(end >= 0 ? block.slice(0, end) : block);
  } else {
    evidence = legacyEpisodesFromBody(normalized);
  }
  return { isTimeline, summary, evidence };
}

export function formatEvidenceClock(iso: string): string {
  if (/^\d+$/.test(iso)) return "";
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}
