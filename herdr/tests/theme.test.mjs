import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACCENTS, DEFAULT_ACCENT, getAccent, applyAccent } from '../mods/deck/lib/theme.js'

test('default accent is lime and unknown or empty ids fall back to it', () => {
  assert.equal(DEFAULT_ACCENT, 'lime')
  assert.equal(getAccent('lime').hex, '#c8f25a')
  assert.equal(getAccent(undefined).id, 'lime')
  assert.equal(getAccent(null).id, 'lime')
  assert.equal(getAccent('no-such-color').id, 'lime')
})

test('offers eight distinct accents with valid six-digit hex values', () => {
  assert.equal(ACCENTS.length, 8)
  const ids = new Set(ACCENTS.map((a) => a.id))
  assert.equal(ids.size, 8)
  for (const a of ACCENTS) {
    assert.match(a.hex, /^#[0-9a-f]{6}$/i)
    assert.match(a.working, /^#[0-9a-f]{6}$/i)
    assert.ok(a.en.length > 0 && a.zh.length > 0)
  }
})

test('default lime leaves the base theme palette untouched', () => {
  const base = { accent: '#c8f25a', accent_foreground: '#0a0b0d', working: '#c8f25a', blocked: '#ff6b4a', done: '#5ab0ff' }
  assert.deepEqual(applyAccent(base, 'lime'), base)
  assert.deepEqual(applyAccent(base, null), base)
})

test('a non-default accent overrides accent, accent_foreground and working without touching other statuses', () => {
  const base = { accent: '#c8f25a', accent_foreground: '#0a0b0d', working: '#c8f25a', blocked: '#ff6b4a', done: '#5ab0ff', idle: '#5c626b' }
  const next = applyAccent(base, 'fjord')
  assert.equal(next.accent, '#89a8c9')
  assert.equal(next.accent_foreground, '#0a0b0d')
  assert.equal(next.working, '#86c989')
  assert.equal(next.blocked, '#ff6b4a')
  assert.equal(next.done, '#5ab0ff')
  assert.equal(next.idle, '#5c626b')
})
