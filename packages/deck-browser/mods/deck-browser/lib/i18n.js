// The deck's text in the language picked in Deck settings. English is the key; each other
// language's dictionary (lib/<language>.js) maps it. Text with no translation stays English.
import { ZH } from './zh.js'
import { JA } from './ja.js'
import { KO } from './ko.js'
import { FR } from './fr.js'
import { DE } from './de.js'
import { ES } from './es.js'
import { RU } from './ru.js'

/** The languages Deck settings offers, each named in itself, with the locale a browser tab gets and its dictionary. */
export const LANGS = [
  { value: 'en', label: 'English', locale: 'en-US', dict: null },
  { value: 'zh', label: '中文', locale: 'zh-CN', dict: ZH },
  { value: 'ja', label: '日本語', locale: 'ja-JP', dict: JA },
  { value: 'ko', label: '한국어', locale: 'ko-KR', dict: KO },
  { value: 'fr', label: 'Français', locale: 'fr-FR', dict: FR },
  { value: 'de', label: 'Deutsch', locale: 'de-DE', dict: DE },
  { value: 'es', label: 'Español', locale: 'es-ES', dict: ES },
  { value: 'ru', label: 'Русский', locale: 'ru-RU', dict: RU },
]

const DICTS = Object.fromEntries(LANGS.map((l) => [l.value, l.dict]))

/** A saved language as one the deck offers; anything else reads as English. */
export const knownLang = (value) => (LANGS.some((l) => l.value === value) ? value : 'en')

/** The full locale (e.g. `ja-JP`) for a language, for the browser tab. */
export const localeOf = (lang) => LANGS.find((l) => l.value === knownLang(lang)).locale

/** `en` in `lang`; `{name}` in it takes `vars.name`. */
export function translate(lang, en, vars) {
  const s = DICTS[lang]?.[en] ?? en
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
}
