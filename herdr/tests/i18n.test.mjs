import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { translate, LANGS, knownLang, localeOf } from '../mods/deck/lib/i18n.js'
import { ZH } from '../mods/deck/lib/zh.js'

test('English is the key; Chinese comes from the dictionary', () => {
  assert.equal(translate('en', 'Files'), 'Files')
  assert.equal(translate('zh', 'Files'), ZH.Files)
  assert.notEqual(ZH.Files, 'Files')
})

test('text without a translation stays English', () => {
  assert.equal(translate('zh', 'no such text, ever'), 'no such text, ever')
  assert.equal(translate('xx', 'Files'), 'Files')
})

test('{name} takes vars.name in either language; an unknown name stays as written', () => {
  assert.equal(translate('en', 'Copied {text}', { text: 'a.ts' }), 'Copied a.ts')
  assert.equal(translate('zh', 'Copied {text}', { text: 'a.ts' }), ZH['Copied {text}'].replace('{text}', 'a.ts'))
  assert.equal(translate('en', '{a} and {b}', { a: 1 }), '1 and {b}')
})

test('the languages offered are English, Chinese, Japanese, Korean, French, German, Spanish and Russian, each named in itself', () => {
  assert.deepEqual(LANGS.map((l) => l.value), ['en', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'ru'])
  assert.deepEqual(LANGS.map((l) => l.label), ['English', '中文', '日本語', '한국어', 'Français', 'Deutsch', 'Español', 'Русский'])
})

test('every offered language other than English translates the deck', () => {
  for (const { value } of LANGS.filter((l) => l.value !== 'en')) assert.notEqual(translate(value, 'Deck settings'), 'Deck settings', value)
})

test('a saved language the deck does not offer reads as English', () => {
  for (const { value } of LANGS) assert.equal(knownLang(value), value)
  assert.equal(knownLang('xx'), 'en')
  assert.equal(knownLang(undefined), 'en')
  assert.equal(knownLang(null), 'en')
  assert.equal(knownLang('toString'), 'en')
})

test('the browser gets a full locale for the picked language', () => {
  assert.equal(localeOf('en'), 'en-US')
  assert.equal(localeOf('zh'), 'zh-CN')
  assert.equal(localeOf('ja'), 'ja-JP')
  assert.equal(localeOf('ko'), 'ko-KR')
  assert.equal(localeOf('fr'), 'fr-FR')
  assert.equal(localeOf('de'), 'de-DE')
  assert.equal(localeOf('es'), 'es-ES')
  assert.equal(localeOf('ru'), 'ru-RU')
  assert.equal(localeOf('xx'), 'en-US')
})

// The deck mod and the parts that are mods of their own (packages/<name>/mods/<mod>), each with its own dictionary.
const packages = new URL('../../packages/', import.meta.url).pathname
const MODS = [
  new URL('../mods/deck/', import.meta.url).pathname,
  ...readdirSync(packages).flatMap((p) => readdirSync(join(packages, p, 'mods')).map((m) => join(packages, p, 'mods', m))),
]

// Every literal a mod passes to tr() (or to a Field as its placeholder) has an entry in each of its
// lib/<language>.js dictionaries, with the same {names}.
for (const dir of MODS) {
  const mod = dir.split('/').filter(Boolean).pop()
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => join(dir, f))
  const keys = new Set()
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\b(?:tr|Field)\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"))
    for (const m of src.matchAll(/\b(?:tr|Field)\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(m[1].replace(/\\"/g, '"'))
  }
  for (const { value } of LANGS.filter((l) => l.value !== 'en')) {
    test(`every tr() text in ${mod} has a ${value} translation`, async () => {
      const dict = (await import(join(dir, `lib/${value}.js`)))[value.toUpperCase()]
      assert.ok(dict, `lib/${value}.js exports ${value.toUpperCase()}`)
      assert.ok(keys.size > 10, `found ${keys.size} texts`)
      const missing = [...keys].filter((k) => !(k in dict))
      assert.deepEqual(missing, [])
      const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
      const mismatched = [...keys].filter((k) => JSON.stringify(names(k)) !== JSON.stringify(names(dict[k])))
      assert.deepEqual(mismatched, [])
    })
  }
}
