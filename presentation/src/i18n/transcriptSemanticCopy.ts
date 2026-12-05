import type { InstanceLocale } from "@collwe/shared";
import { translateMessage } from "@/context/I18nContext";
import type { TranslationKey } from "@/i18n/locales/en";

/** Transcript semantic summaries — all operator-visible strings use locale keys. */
export function transcriptSemantic(
  locale: InstanceLocale,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  return translateMessage(locale, key, params);
}
