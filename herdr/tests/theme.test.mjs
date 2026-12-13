import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LANGS } from '../mods/deck/lib/i18n.js'
import { ACCENTS, ACCENT_KEY, DEFAULT_ACCENT, getAccent, accentTone, accentLabel, isLightTheme, applyAccent, layoutMatchesAccent, withLayoutAccent, parseAppearanceJson, patchAppearanceJson } from '../mods/deck/lib/theme.js'

test('default accent is lime and unknown or empty ids fall back to it', () => {
  assert.equal(DEFAULT_ACCENT, 'lime')
  assert.equal(ACCENT_KEY, 'deck.accent')
  assert.equal(accentTone(getAccent('lime'), false).hex, '#c8f25a')
  assert.equal(getAccent(undefined).id, 'lime')
  assert.equal(getAccent(null).id, 'lime')
  assert.equal(getAccent('no-such-color').id, 'lime')
})

test('offers eight distinct accents with valid six-digit hex values and labels', () => {
  assert.equal(ACCENTS.length, 8)
  const ids = new Set(ACCENTS.map((a) => a.id))
  assert.equal(ids.size, 8)
  for (const a of ACCENTS) {
    const tone = accentTone(a, false)
    assert.match(tone.hex, /^#[0-9a-f]{6}$/i)
    assert.match(tone.working, /^#[0-9a-f]{6}$/i)
    assert.match(tone.focus, /^#[0-9a-f]{6}$/i)
    assert.match(tone.selection, /^#[0-9a-f]{6}$/i)
    assert.deepEqual(Object.keys(a.name), LANGS.map((l) => l.value), a.id)
    for (const { value } of LANGS) assert.ok(a.name[value].trim(), `${a.id} in ${value}`)
    assert.equal(accentLabel(a, 'xx'), accentLabel(a, 'en'))
  }
  assert.deepEqual(ACCENTS.map((a) => accentLabel(a, 'en')), ['Lime', 'Sage', 'Mist', 'Fjord', 'Iris', 'Sand', 'Clay', 'Stone'])
  assert.deepEqual(ACCENTS.map((a) => accentLabel(a, 'zh')), ['青柠', '鼠尾草', '雾青', '雾蓝', '暮紫', '暖沙', '陶粉', '石白'])
  assert.equal(accentLabel(getAccent('lime'), 'ja'), 'ライム')
  assert.equal(accentLabel(getAccent('sage'), 'de'), 'Salbei')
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

test('isLightTheme detects light and dark palettes from background/surface luminance with settings fallback', () => {
  assert.equal(isLightTheme({ background: '#ffffff' }), true)
  assert.equal(isLightTheme({ background: '#0f1113' }), false)
  assert.equal(isLightTheme({ surface: '#f6f7f9' }), true)
  assert.equal(isLightTheme({ surface: '#131518' }), false)
  assert.equal(isLightTheme({}, { dark: false }), true)
  assert.equal(isLightTheme({}, { dark: true }), false)
  assert.equal(isLightTheme(null), false)
})

test('every accent provides calibrated dark and light tones with mode-aware Chinese label for Stone', () => {
  for (const a of ACCENTS) {
    const dark = accentTone(a, false)
    const light = accentTone(a, true)
    for (const tone of [dark, light]) {
      assert.match(tone.hex, /^#[0-9a-f]{6}$/i)
      assert.match(tone.fg, /^#[0-9a-f]{6}$/i)
      assert.match(tone.working, /^#[0-9a-f]{6}$/i)
      assert.match(tone.focus, /^#[0-9a-f]{6}$/i)
      assert.match(tone.selection, /^#[0-9a-f]{6}$/i)
    }
    assert.equal(dark.fg, '#0a0b0d')
    assert.equal(light.fg, '#ffffff')
    assert.notEqual(dark.hex, light.hex)
  }
  const lime = getAccent('lime')
  assert.equal(accentTone(lime, false).hex, '#c8f25a')
  assert.equal(accentTone(lime, true).hex, '#4d7c0f')
  const stone = getAccent('stone')
  assert.equal(accentLabel(stone, 'zh', false), '石白')
  assert.equal(accentLabel(stone, 'zh', true), '石墨')
  assert.equal(accentLabel(stone, 'en', true), 'Stone')
})

test('applyAccent uses light tones on a light base theme and leaves default lime untouched', () => {
  const lightBase = { background: '#ffffff', accent: '#4d7c0f', accent_foreground: '#ffffff', working: '#4d7c0f', cursor: '#4d7c0f', selection: '#dcecc4', blocked: '#d93f21', done: '#1d6fd8' }
  assert.deepEqual(applyAccent(lightBase, 'lime'), lightBase)
  const fjord = applyAccent(lightBase, 'fjord')
  assert.equal(fjord.accent, '#34618f')
  assert.equal(fjord.accent_foreground, '#ffffff')
  assert.equal(fjord.working, '#2e7d47')
  assert.equal(fjord.cursor, '#34618f')
  assert.equal(fjord.selection, '#d4e3f2')
  assert.equal(fjord.blocked, '#d93f21')
  assert.equal(fjord.done, '#1d6fd8')
})

test('withLayoutAccent and layoutMatchesAccent distinguish dark and light appearances for both default and custom accents', () => {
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
  // Dark lime layout does not match light lime focus border.
  assert.equal(layoutMatchesAccent(base, 'lime', false), true)
  assert.equal(layoutMatchesAccent(base, 'lime', true), false)

  const lightLime = withLayoutAccent(base, 'lime', true)
  assert.equal(lightLime.colors, undefined)
  assert.equal(lightLime.children[0].children[0].content.pane.focus.color, '#9ec16a')
  assert.equal(layoutMatchesAccent(lightLime, 'lime', true), true)
  assert.equal(layoutMatchesAccent(lightLime, 'lime', false), false)

  const lightFjord = withLayoutAccent(base, 'fjord', true)
  assert.equal(lightFjord.colors.accent, '#34618f')
  assert.equal(lightFjord.colors.accent_foreground, '#ffffff')
  assert.equal(lightFjord.colors.working, '#2e7d47')
  assert.equal(lightFjord.colors.cursor, '#34618f')
  assert.equal(lightFjord.colors.selection, '#d4e3f2')
  assert.equal(lightFjord.children[0].children[0].content.pane.focus.color, '#8aa9cb')
  assert.equal(layoutMatchesAccent(lightFjord, 'fjord', true), true)
  assert.equal(layoutMatchesAccent(lightFjord, 'fjord', false), false)
})

test('shipped deck.json layout pairs dark deck and light deck-light themes with matching color keys', () => {
  const layout = JSON.parse(readFileSync(new URL('../layouts/deck.json', import.meta.url), 'utf8'))
  assert.deepEqual(layout.theme, { light: 'deck-light', dark: 'deck' })

  const dark = JSON.parse(readFileSync(new URL('../themes/deck.json', import.meta.url), 'utf8'))
  const light = JSON.parse(readFileSync(new URL('../themes/deck-light.json', import.meta.url), 'utf8'))
  assert.equal(isLightTheme(dark), false)
  assert.equal(isLightTheme(light), true)
  assert.equal(light.ansi.length, 16)
  // Light terminal ANSI keeps black dark (readable on light bg) and bright white light (readable on colored bg).
  assert.equal(isLightTheme({ background: light.ansi[0] }), false)
  assert.equal(isLightTheme({ background: light.ansi[7] }), true)
  assert.equal(isLightTheme({ background: light.ansi[15] }), true)
  assert.deepEqual(Object.keys(light.colors).sort(), Object.keys(dark.colors).sort())
})

test('parseAppearanceJson and patchAppearanceJson read and update Herdr settings.json appearance safely', () => {
  assert.equal(parseAppearanceJson(null), 'system')
  assert.equal(parseAppearanceJson('{}'), 'system')
  assert.equal(parseAppearanceJson('{"appearance":"light"}'), 'light')
  assert.equal(parseAppearanceJson('{"appearance":"dark"}'), 'dark')
  assert.equal(parseAppearanceJson('{"appearance":"bogus"}'), 'system')
  assert.equal(parseAppearanceJson('{bad json'), null)

  const toLight = patchAppearanceJson('{"zoom":1}\n', 'light')
  assert.deepEqual(JSON.parse(toLight), { zoom: 1, appearance: 'light' })

  const toDark = patchAppearanceJson(toLight, 'dark')
  assert.deepEqual(JSON.parse(toDark), { zoom: 1, appearance: 'dark' })

  const toSystem = patchAppearanceJson(toDark, 'system')
  assert.deepEqual(JSON.parse(toSystem), { zoom: 1 })

  const created = patchAppearanceJson(null, 'light')
  assert.deepEqual(JSON.parse(created), { appearance: 'light' })

  // Malformed or non-object settings.json is never overwritten.
  assert.equal(patchAppearanceJson('{broken', 'light'), null)
  assert.equal(patchAppearanceJson('[]', 'light'), null)
})
