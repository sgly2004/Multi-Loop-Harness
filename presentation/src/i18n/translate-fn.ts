import type { TranslationKey } from "@/i18n/locales/en";

export type TranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;
