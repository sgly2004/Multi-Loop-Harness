/** Auto titles from Quick Capture / demo seed — not user-facing headings. */
export function isAutoOriginalCardTitle(title: string | null | undefined): boolean {
  const t = (title ?? "").trim();
  if (!t) return true;
  if (/^随手记\s*[·•]/u.test(t)) return true;
  if (/^无标题$/u.test(t)) return true;
  return false;
}

export function originalCardHeadline(
  title: string | null | undefined,
  bodyExcerpt: string,
): string {
  const body = bodyExcerpt.trim();
  if (body) {
    const firstLine = body.split("\n").find((line) => line.trim())?.trim();
    if (firstLine) return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine;
  }
  const t = (title ?? "").trim();
  if (t && !isAutoOriginalCardTitle(t)) return t;
  return "随手记";
}
