export function parseQuickCaptureTags(tagField: string, body: string): string[] {
  const fromField = tagField
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/^#+/, "").trim())
    .filter(Boolean);
  const fromBody = [...body.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map((match) => match[1]!);
  return [...new Set([...fromField, ...fromBody])];
}

export function formatTagField(tags: string[]): string {
  return tags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" ");
}
