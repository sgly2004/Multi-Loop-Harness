import { useI18n } from "@/context/I18nContext";
import type { TranslationKey } from "@/i18n/locales/en";

export type UiTranslate = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

/** Optional override for Storybook, tests, or embedded surfaces without I18nProvider. */
export type UiTranslateProps = {
  t?: UiTranslate;
};

export function useUiTranslate(t?: UiTranslate): UiTranslate {
  const { t: contextT } = useI18n();
  return t ?? contextT;
}
