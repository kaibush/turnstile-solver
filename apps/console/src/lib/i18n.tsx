import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react"

export type Lang = "zh" | "en"

const LANG_STORAGE_KEY = "trawl_console_lang"

interface I18nContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (zh: string, en: string) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

function getInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY)
    if (saved === "zh" || saved === "en") return saved
  } catch {
    // ignore
  }
  return "zh"
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(getInitialLang)

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next)
      document.documentElement.lang = next === "zh" ? "zh-CN" : "en"
    } catch {
      // ignore
    }
  }, [])

  const t = useCallback((zh: string, en: string) => (lang === "zh" ? zh : en), [lang])

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider")
  }
  return ctx
}
