// The deck's text in the language picked in Deck settings. English is the key; each other
// language's dictionary (lib/<language>.js) maps it. Text with no translation stays English.
import { ZH } from './zh.js'
import { JA } from './ja.js'
import { KO } from './ko.js'
import { FR } from './fr.js'
import { DE } from './de.js'
import { ES } from './es.js'
import { RU } from './ru.js'

/** The languages Deck settings offers, each named in itself, with the locale a browser tab gets. */
export const LANGS = [
  { value: 'en', label: 'English', locale: 'en-US' },
  { value: 'zh', label: '中文', locale: 'zh-CN' },
  { value: 'ja', label: '日本語', locale: 'ja-JP' },
  { value: 'ko', label: '한국어', locale: 'ko-KR' },
  { value: 'fr', label: 'Français', locale: 'fr-FR' },
  { value: 'de', label: 'Deutsch', locale: 'de-DE' },
  { value: 'es', label: 'Español', locale: 'es-ES' },
  { value: 'ru', label: 'Русский', locale: 'ru-RU' },
]

const DICTS = { zh: ZH, ja: JA, ko: KO, fr: FR, de: DE, es: ES, ru: RU }

/** A saved language as one the deck offers; anything else reads as English. */
export const knownLang = (value) => (LANGS.some((l) => l.value === value) ? value : 'en')

/** The full locale (e.g. `ja-JP`) for a language, for the browser tab. */
export const localeOf = (lang) => (LANGS.find((l) => l.value === lang) ?? LANGS[0]).locale

/** `en` in `lang`; `{name}` in it takes `vars.name`. */
export function translate(lang, en, vars) {
  const s = DICTS[lang]?.[en] ?? en
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
}
