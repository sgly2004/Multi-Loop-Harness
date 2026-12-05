import { healthApi } from "@/api/health";
import { type TranslationKey } from "@/i18n/locales/en";
import { translateMessage as translateMessageImpl } from "@/i18n/translate-message";
import { queryKeys } from "@/lib/queryKeys";
import type { InstanceLocale } from "@collwe/shared";
import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
type TranslationParams = Record<string, string | number>;

type I18nContextValue = {
  locale: InstanceLocale;
  t: (key: TranslationKey, params?: TranslationParams) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function translateMessage(locale: InstanceLocale, key: TranslationKey, params?: TranslationParams) {
  return translateMessageImpl(locale, key, params);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
    retry: false,
  });

  const locale: InstanceLocale = healthQuery.data?.uiLocale ?? "zh-CN";

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
  }, [locale]);

  const t = useCallback((key: TranslationKey, params?: TranslationParams) => translateMessage(locale, key, params), [locale]);

  const value = useMemo(() => ({ locale, t }), [locale, t]);

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    if (import.meta.env?.MODE === "test" || (import.meta.env as { VITEST?: boolean }).VITEST) {
      return fallbackI18n;
    }
    throw new Error("useI18n must be used within I18nProvider");
  }
  return context;
}

const fallbackI18n: I18nContextValue = {
  locale: "en",
  t: (key, params) => translateMessage("en", key, params),
};

/** Use in providers that must render in tests without I18nProvider. */
export function useOptionalI18n(): I18nContextValue {
  return useContext(I18nContext) ?? fallbackI18n;
}
