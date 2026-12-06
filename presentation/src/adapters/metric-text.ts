export function formatMetric(item: unknown): string {
  if (item == null || item === "") return "（空指标）";
  if (typeof item === "string") {
    if (item === "[object Object]") return "这条指标写入合同时被转成了 [object Object]，原始字段没有留在合同里。";
    return item;
  }
  if (typeof item === "number" || typeof item === "boolean") return String(item);
  if (Array.isArray(item)) return item.map(formatMetric).join("；");
  if (typeof item === "object") {
    const fields = Object.entries(item as Record<string, unknown>).filter(([, value]) => value != null && typeof value !== "object");
    if (fields.length > 0) return fields.map(([key, value]) => `${key}: ${String(value)}`).join(" · ");
    return `未识别的指标结构：${JSON.stringify(item)}`;
  }
  return String(item);
}

export function formatMetrics(metrics: unknown): string {
  if (!Array.isArray(metrics)) {
    if (metrics == null) return "";
    return `指标不是数组：${formatMetric(metrics)}`;
  }
  return metrics.map(formatMetric).join("\n");
}
