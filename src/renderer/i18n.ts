import { createContext, useContext } from 'react'
import de from '../shared/i18n/de.json'
import en from '../shared/i18n/en.json'

export type Lang = 'de' | 'en'
export type Key = keyof typeof de

const dicts: Record<Lang, Record<string, string>> = { de, en }

export const detectLanguage = (locale: string): Lang => (/^de/i.test(locale) ? 'de' : 'en')

export const translate = (lang: Lang, key: Key): string => dicts[lang][key] ?? dicts.de[key] ?? key

export const LangContext = createContext<Lang>('de')

/** t(key) bound to the current UI language. */
export function useT(): (key: Key) => string {
  const lang = useContext(LangContext)
  return (key) => translate(lang, key)
}
