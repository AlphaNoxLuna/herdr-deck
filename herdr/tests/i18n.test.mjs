import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { translate, LANGS } from '../mods/deck/lib/i18n.js'
import { ZH } from '../mods/deck/lib/zh.js'

test('English is the key; Chinese comes from the dictionary', () => {
  assert.equal(translate('en', 'Files'), 'Files')
  assert.equal(translate('zh', 'Files'), ZH.Files)
  assert.notEqual(ZH.Files, 'Files')
})

test('text without a translation stays English', () => {
  assert.equal(translate('zh', 'no such text, ever'), 'no such text, ever')
  assert.equal(translate('fr', 'Files'), 'Files')
})

test('{name} takes vars.name in either language; an unknown name stays as written', () => {
  assert.equal(translate('en', 'Copied {text}', { text: 'a.ts' }), 'Copied a.ts')
  assert.equal(translate('zh', 'Copied {text}', { text: 'a.ts' }), ZH['Copied {text}'].replace('{text}', 'a.ts'))
  assert.equal(translate('en', '{a} and {b}', { a: 1 }), '1 and {b}')
})

test('the languages offered are English and Chinese', () => {
  assert.deepEqual(LANGS.map((l) => l.value), ['en', 'zh'])
})

// Every literal the mod passes to tr() (or to a Field as its placeholder) has a Chinese entry, with the same {names}.
test('every tr() text in the mod has a Chinese translation', () => {
  const dir = new URL('../mods/deck/', import.meta.url).pathname
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => join(dir, f))
  const keys = new Set()
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\b(?:tr|Field)\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"))
    for (const m of src.matchAll(/\b(?:tr|Field)\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(m[1].replace(/\\"/g, '"'))
  }
  assert.ok(keys.size > 100, `found ${keys.size} texts`)
  const missing = [...keys].filter((k) => !(k in ZH))
  assert.deepEqual(missing, [])
  const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  const mismatched = [...keys].filter((k) => JSON.stringify(names(k)) !== JSON.stringify(names(ZH[k])))
  assert.deepEqual(mismatched, [])
})
