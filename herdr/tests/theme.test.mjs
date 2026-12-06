import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACCENTS, ACCENT_KEY, DEFAULT_ACCENT, getAccent, accentLabel, applyAccent, layoutMatchesAccent, withLayoutAccent } from '../mods/deck/lib/theme.js'

test('default accent is lime and unknown or empty ids fall back to it', () => {
  assert.equal(DEFAULT_ACCENT, 'lime')
  assert.equal(ACCENT_KEY, 'deck.accent')
  assert.equal(getAccent('lime').hex, '#c8f25a')
  assert.equal(getAccent(undefined).id, 'lime')
  assert.equal(getAccent(null).id, 'lime')
  assert.equal(getAccent('no-such-color').id, 'lime')
})

test('offers eight distinct accents with valid six-digit hex values and labels', () => {
  assert.equal(ACCENTS.length, 8)
  const ids = new Set(ACCENTS.map((a) => a.id))
  assert.equal(ids.size, 8)
  for (const a of ACCENTS) {
    assert.match(a.hex, /^#[0-9a-f]{6}$/i)
    assert.match(a.working, /^#[0-9a-f]{6}$/i)
    assert.match(a.focus, /^#[0-9a-f]{6}$/i)
    assert.match(a.selection, /^#[0-9a-f]{6}$/i)
    assert.equal(accentLabel(a, 'en'), a.en)
    assert.equal(accentLabel(a, 'zh'), a.zh)
  }
})

test('default lime leaves the base theme palette untouched', () => {
  const base = { accent: '#c8f25a', accent_foreground: '#0a0b0d', working: '#c8f25a', cursor: '#c8f25a', selection: '#2e3b14', blocked: '#ff6b4a', done: '#5ab0ff' }
  assert.deepEqual(applyAccent(base, 'lime'), base)
  assert.deepEqual(applyAccent(base, null), base)
})

test('a non-default accent overrides accent, accent_foreground, working, cursor and selection without touching other statuses', () => {
  const base = { accent: '#c8f25a', accent_foreground: '#0a0b0d', working: '#c8f25a', cursor: '#c8f25a', selection: '#2e3b14', blocked: '#ff6b4a', done: '#5ab0ff', idle: '#5c626b' }
  const next = applyAccent(base, 'fjord')
  assert.equal(next.accent, '#89a8c9')
  assert.equal(next.accent_foreground, '#0a0b0d')
  assert.equal(next.working, '#86c989')
  assert.equal(next.cursor, '#89a8c9')
  assert.equal(next.selection, '#242d37')
  assert.equal(next.blocked, '#ff6b4a')
  assert.equal(next.done, '#5ab0ff')
  assert.equal(next.idle, '#5c626b')
})

test('withLayoutAccent updates root colors (including cursor and selection) and main pane focus border, and resets cleanly on lime', () => {
  const tree = {
    id: 'root',
    type: 'column',
    children: [
      {
        id: 'deck-stage',
        type: 'stack',
        children: [{ id: 'main', type: 'block', content: { tab: 'active', pane: { focus: { width: 1, color: '#3a4a1c' } } } }],
      },
    ],
  }
  const sand = withLayoutAccent(tree, 'sand')
  assert.equal(sand.colors.accent, '#d4b483')
  assert.equal(sand.colors.working, '#86c989')
  assert.equal(sand.colors.cursor, '#d4b483')
  assert.equal(sand.colors.selection, '#372f23')
  assert.equal(sand.children[0].children[0].content.pane.focus.color, '#443a29')
  // Original input is not mutated.
  assert.equal(tree.colors, undefined)
  assert.equal(tree.children[0].children[0].content.pane.focus.color, '#3a4a1c')

  const reset = withLayoutAccent(sand, 'lime')
  assert.equal(reset.colors, undefined)
  assert.equal(reset.children[0].children[0].content.pane.focus.color, '#3a4a1c')
})

test('layoutMatchesAccent detects synced, legacy (missing cursor/selection), and mismatched layouts', () => {
  const base = {
    id: 'root',
    type: 'column',
    children: [
      {
        id: 'deck-stage',
        type: 'stack',
        children: [{ id: 'main', type: 'block', content: { tab: 'active', pane: { focus: { width: 1, color: '#3a4a1c' } } } }],
      },
    ],
  }
  assert.equal(layoutMatchesAccent(null, 'lime'), false)
  assert.equal(layoutMatchesAccent(base, 'lime'), true)
  assert.equal(layoutMatchesAccent(base, 'fjord'), false)

  const fjord = withLayoutAccent(base, 'fjord')
  assert.equal(layoutMatchesAccent(fjord, 'fjord'), true)
  assert.equal(layoutMatchesAccent(fjord, 'lime'), false)
  assert.equal(layoutMatchesAccent(fjord, 'sand'), false)

  // Legacy saved layout missing cursor/selection must trigger resync.
  const legacy = { ...fjord, colors: { accent: fjord.colors.accent, accent_foreground: fjord.colors.accent_foreground, working: fjord.colors.working } }
  assert.equal(layoutMatchesAccent(legacy, 'fjord'), false)
})
