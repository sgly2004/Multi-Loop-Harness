import type { TranslationKey } from "@/i18n/locales/en";

const issueStatusKeys: Record<string, TranslationKey> = {
  todo: "dashboard.charts.issueStatus.todo",
  in_progress: "dashboard.charts.issueStatus.in_progress",
  in_review: "dashboard.charts.issueStatus.in_review",
  done: "dashboard.charts.issueStatus.done",
  blocked: "dashboard.charts.issueStatus.blocked",
  cancelled: "dashboard.charts.issueStatus.cancelled",
  backlog: "dashboard.charts.issueStatus.backlog",
};

export type IssueStatusTranslate = (key: TranslationKey) => string;

export function formatIssueStatusLabel(status: string, t: IssueStatusTranslate): string {
  const key = issueStatusKeys[status];
  if (key) return t(key);
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
