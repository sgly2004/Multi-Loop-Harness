import type { TranslationKey } from "@/i18n/locales/en";
import { priorityColor, priorityColorDefault } from "./status-colors";
import type { TranslateFn } from "./i18n-types";

export type PriorityValue = "critical" | "high" | "medium" | "low";

export type PriorityVisualConfig = {
  value: PriorityValue;
  labelKey: TranslationKey;
  level: number;
  color: string;
  menuLabelClassName: string;
};

const PRIORITY_LABEL_KEYS: Record<PriorityValue, TranslationKey> = {
  critical: "lib.priorities.label_urgent",
  high: "lib.priorities.label_high",
  medium: "lib.priorities.label_medium",
  low: "lib.priorities.label_low",
};

export const priorityConfig: Record<PriorityValue, PriorityVisualConfig> = {
  critical: {
    value: "critical",
    labelKey: PRIORITY_LABEL_KEYS.critical,
    level: 4,
    color: priorityColor.critical ?? priorityColorDefault,
    menuLabelClassName: "font-medium text-orange-700 dark:text-orange-300",
  },
  high: {
    value: "high",
    labelKey: PRIORITY_LABEL_KEYS.high,
    level: 3,
    color: priorityColor.high ?? priorityColorDefault,
    menuLabelClassName: "font-medium text-orange-600 dark:text-orange-300",
  },
  medium: {
    value: "medium",
    labelKey: PRIORITY_LABEL_KEYS.medium,
    level: 2,
    color: priorityColor.medium ?? priorityColorDefault,
    menuLabelClassName: "font-medium text-foreground",
  },
  low: {
    value: "low",
    labelKey: PRIORITY_LABEL_KEYS.low,
    level: 1,
    color: priorityColor.low ?? priorityColorDefault,
    menuLabelClassName: "font-medium text-muted-foreground",
  },
};

export const priorityValues: PriorityValue[] = ["critical", "high", "medium", "low"];

function titleCasePriority(priority: string): string {
  return priority.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getPriorityConfig(priority: string) {
  return priorityConfig[priority as PriorityValue] ?? priorityConfig.medium;
}

export function formatPriorityLabel(priority: string, t: TranslateFn): string {
  const config = priorityConfig[priority as PriorityValue];
  return config ? t(config.labelKey) : titleCasePriority(priority);
}

export function getPriorityOptions(t: TranslateFn) {
  return priorityValues.map((priority) => {
    const config = priorityConfig[priority];
    return {
      value: config.value,
      label: t(config.labelKey),
      level: config.level,
      color: config.color,
      menuLabelClassName: config.menuLabelClassName,
    };
  });
}
