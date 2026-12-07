// Deck's look for the Git page: hairlines, mono labels and the theme's accent (or the one picked in
// Deck settings), in Deck's language. The same helpers as the deck mod's ui.js, for this mod's own icons.
import { div, svg } from 'gpui-kit'
import { h_flex, InputState, TextareaState } from 'gpui-base'
import { theme, settings, machines, checking, shared } from 'herdr'
import { translate } from './lib/i18n.js'
import { ACCENT_KEY, applyAccent, isLightTheme } from './lib/theme.js'

export const MONO = 'JetBrains Mono'
export const icon = (name, size = 15) => svg(`mods/deck-git/icons/${name}.svg`).size(size).flex_none()
/** The language picked in Deck settings (shared, so every part re-renders when it changes). */
export const lang = () => (shared('deck.lang') === 'zh' ? 'zh' : 'en')
/** English text in the deck's language; `{name}` takes `vars.name`. */
export const tr = (en, vars) => translate(lang(), en, vars)

/**
 * Text state whose placeholder (English, translated) follows the deck's language. Draw `state()`;
 * call `sync(cx)` in render. A state can't be made in render and has no placeholder setter, so
 * after a language change a task right after the render makes a new one, keeping the value and
 * handlers; the old one is freed with the field, never while a frame may still draw it.
 */
export class Field {
  constructor(placeholder, { area = false, rows } = {}) {
    this.placeholder = placeholder
    this.area = area
    this.rows = rows
    this.handlers = []
    this.old = []
    this.make('')
  }

  make(value) {
    this.lang = lang()
    const opts = { placeholder: this.placeholder ? tr(this.placeholder) : undefined, value }
    this.s = this.area ? TextareaState.new({ ...opts, rows: this.rows }) : InputState.new(opts)
    for (const [ev, fn] of this.handlers) this.s.on(ev, fn)
  }

  on(ev, fn) {
    this.handlers.push([ev, fn])
    this.s.on(ev, fn)
    return this
  }

  state() { return this.s }
  value() { return this.s.value() }
  set_value(v) { this.s.set_value(v) }
  focus() { this.s.focus() }

  sync(cx) {
    if (this.lang === lang() || this.remaking) return
    this.remaking = true
    cx.spawn(async (cx) => {
      this.remaking = false
      this.old.push(this.s)
      this.make(this.s.value())
      cx.notify()
    })
  }

  release() {
    for (const s of [...this.old, this.s]) s.release?.()
    this.old = []
  }
}

/** #rrggbb a → b by w. */
export function mix(a, b, w) {
  if (!/^#[0-9a-f]{6}/i.test(a ?? '') || !/^#[0-9a-f]{6}/i.test(b ?? '')) return a
  return '#' + [1, 3, 5].map((i) => {
    const x = parseInt(a.slice(i, i + 2), 16)
    const y = parseInt(b.slice(i, i + 2), 16)
    return Math.round(x + (y - x) * w).toString(16).padStart(2, '0')
  }).join('')
}

/** Theme colors plus the few the design names that a theme doesn't, with Deck's accent pick applied. */
export function palette() {
  const raw = theme()
  const light = isLightTheme(raw, settings())
  const t = applyAccent(raw, shared(ACCENT_KEY), light)
  const panel2 = light ? t.surface : mix(t.surface, t.raised, 0.4)
  const line2 = t.input ?? t.border
  return {
    ...t,
    light,
    fg2: light ? mix(t.foreground, t.muted, 0.38) : (t.ansi7 ?? t.muted),
    panel2,
    subtle: light ? t.chrome : panel2,
    line2,
    add: t.ansi2,
    del: t.ansi1,
    warn: t.ansi3,
  }
}

// Validated categorical order (dark surface): identity follows the machine, never its rank.
const MACHINE_HUES = ['#e76624', '#00a888', '#d28e05', '#e24d8b']
export const LOCAL_COLOR = '#338ced'
export function machineColor(name) {
  if (!name) return LOCAL_COLOR
  const names = machines().map((m) => m.name).filter(Boolean)
  const i = names.indexOf(name)
  return MACHINE_HUES[(i < 0 ? names.length : i) % MACHINE_HUES.length]
}
export const machineOnline = (name) => (name ? machines().find((m) => m.name === name)?.layout !== 'unavailable' : true)

/** "01 AGENTS": a mono caps label with a dim number. */
export function label(t, text, n, color) {
  return h_flex().flex_none().gap(6).items_center().font_family(MONO).text_size(10.5).font_medium().text_color(color ?? t.muted)
    .when(n !== undefined, (el) => el.child(div().text_color(t.dim).child(n)))
    .child(String(text).toUpperCase())
}

export const mono = (t, text, size = 11, color) => div().font_family(MONO).text_size(size).text_color(color ?? t.dim).child(String(text))

export function iconButton(t, id, name, tip, onClick, { on = false, size = 28, glyph = 15 } = {}) {
  return h_flex().id(id).size(size).flex_none().items_center().justify_center().rounded(6)
    .text_color(on ? t.accent : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(on ? t.accent : t.foreground))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx) })
    .child(icon(name, glyph))
}

export function machineTag(t, name, extra) {
  const label = name ?? tr('local')
  return h_flex().h(16).px(5).gap(5).flex_none().items_center().rounded(4).border_1().border_color(t.line2)
    .font_family(MONO).text_size(10.5).font_medium().text_color(t.fg2)
    .when(!machineOnline(name), (el) => el.opacity(0.55))
    .child(div().size(6).rounded(2).bg(machineColor(name)))
    .child(label)
    .when(Boolean(extra), (el) => el.child(div().ml(2).text_color(t.dim).child(extra)))
}

export function emptyBox(t, big, sub) {
  return div().size_full().flex().items_center().justify_center().p(24)
    .child(div().px(18).py(14).rounded(10).border_1().border_color(t.line2).bg(t.surface).flex().flex_col().gap(8).items_center()
      .child(div().text_size(15).font_medium().text_color(t.foreground).child(big))
      .when(Boolean(sub), (el) => el.child(mono(t, sub, 12, t.muted).text_center())))
}

/** A remembered choice (localStorage, shared by every copy of the mod). */
export function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export const save = (key, value) => { if (!checking()) localStorage.setItem(key, JSON.stringify(value)) }
