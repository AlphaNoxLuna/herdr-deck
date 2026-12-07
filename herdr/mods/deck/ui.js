// Shared look: Gridline's hairlines, mono labels and lime accent, drawn in the theme's colors.
import { div, svg, image } from 'gpui-kit'
import { h_flex, InputState, TextareaState } from 'gpui-base'
import { theme, settings, machines, checking, window, run, shared } from 'herdr'
import { translate } from './lib/i18n.js'
import { ACCENT_KEY, applyAccent, getAccent, isLightTheme } from './lib/theme.js'
import { AGENT_ENTRIES_KEY, contrastFg, resolveRunningProgram } from './lib/entries.js'

export const MONO = 'JetBrains Mono'
export const icon = (name, size = 15) => svg(`mods/deck/icons/${name}.svg`).size(size).flex_none()
/** The language picked in Deck settings (shared, so every part re-renders when it changes). */
export const lang = () => (shared('deck.lang') === 'zh' ? 'zh' : 'en')
/** The accent picked in Deck settings (shared, so every part re-renders when it changes). */
export const accent = () => getAccent(shared(ACCENT_KEY))
/** Per-machine agent entry overrides and custom entries (shared across every part). */
export const agentEntriesConfig = () => {
  const v = shared(AGENT_ENTRIES_KEY)
  return v && typeof v === 'object' ? v : {}
}
/** Live program enriched with any per-machine custom entry or built-in display name / icon override. */
export const programFor = (machine, program, app, argv = null) => resolveRunningProgram(machine, program, app, agentEntriesConfig(), argv)
/** Shortcut for an agent object from agentList(). */
export const programForAgent = (a) => programFor(a?.machine, a?.program, a?.app, a?.argv)
/** English text in the deck's language; `{name}` takes `vars.name`. */
export const tr = (en, vars) => translate(lang(), en, vars)
export const statusLabel = (s) => ({ blocked: tr('Needs you'), working: tr('Working'), done: tr('Done'), idle: tr('Idle') })[s] ?? s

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
export const STATUS_ORDER = ['blocked', 'working', 'done', 'idle']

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
    inset: light ? t.chrome : t.surface,
    well: light ? t.chrome : t.canvas,
    elevated: light ? t.surface : t.raised,
    sidebar: light ? mix(t.canvas, t.chrome, 0.5) : panel2,
    sheet: light ? t.chrome : t.popover,
    line2,
    add: t.ansi2,
    del: t.ansi1,
    warn: t.ansi3,
    markBg: light ? t.surface : mix(t.canvas, t.surface, 0.2),
    markCellBg: light ? mix(t.canvas, t.chrome, 0.5) : mix(t.surface, t.raised, 0.55),
    markCellBorder: light ? line2 : mix(line2, t.muted, 0.35),
    markPrompt: light ? t.surface : t.canvas,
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

export function chip(t, id, text, on, onClick, count) {
  return h_flex().id(id).h(24).px(7).gap(6).flex_none().items_center().rounded(6).border_1()
    .font_family(MONO).text_size(11).font_medium().cursor_pointer()
    .border_color(on ? t.accent : t.line2).bg(on ? t.accent : '#00000000').text_color(on ? t.accent_foreground : t.muted)
    .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_click(onClick)
    .child(text)
    .when(count !== undefined, (el) => el.child(div().opacity(0.7).child(String(count))))
}

/** A segmented control: [{ value, label }]. */
export function seg(t, id, items, value, onPick, { h = 24, size = 10.5, px = 8 } = {}) {
  return h_flex().flex_none().rounded(6).border_1().border_color(t.line2).overflow_hidden()
    .children(items.map((it, i) => h_flex().id(`${id}-${it.value}`).h(h - 2).px(px).items_center()
      .font_family(MONO).text_size(size).font_medium().cursor_pointer()
      .when(i === 0, (el) => el.rounded_l(5))
      .when(i === items.length - 1, (el) => el.rounded_r(5))
      .when(i > 0, (el) => el.border_l(1).border_color(t.line2))
      .bg(it.value === value ? t.accent : '#00000000').text_color(it.value === value ? t.accent_foreground : t.muted)
      .when(it.value !== value, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .when(Boolean(it.tip), (el) => el.tooltip(it.tip))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => onPick(it.value, cx))
      .child(String(it.label).toUpperCase())))
}

/** Status: a filled dot, a pulsing lime one while working, a ring when idle. */
export function dot(t, status, size = 8) {
  const d = div().size(size).flex_none().rounded_full()
  if (status === 'working') return d.bg(t.working).loop('opacity', { from: 0.35, to: 1, period: 1400 })
  if (status === 'blocked') return d.bg(t.blocked)
  if (status === 'done') return d.bg(t.done)
  return d.border(1.5).border_color(t.idle ?? t.dim)
}

export function pill(t, status, text, h = 20) {
  const c = status === 'working' ? t.working : status === 'blocked' ? t.blocked : status === 'done' ? t.done : null
  return h_flex().h(h).px(8).gap(6).flex_none().items_center().rounded_full().border_1()
    .font_family(MONO).text_size(10.5).font_medium()
    .border_color(c ? c + '5c' : t.line2).bg(c ? c + '1c' : '#00000000').text_color(c ?? t.muted)
    .when(status === 'working', (el) => el.child(dot(t, 'working', 6)))
    .child(String(text).toUpperCase())
}

/** Blocked prompt callout shared by agent rows and board cards. */
export function blockedNote(t, text, { size = 11, px = 6 } = {}) {
  return div().px(px).py(4).rounded(5).border_1().border_color(t.blocked + '40').bg(t.blocked + '14')
    .font_family(MONO).text_size(size).text_color(t.blocked).truncate().child(text)
}

function tileBox(t, size, radius, bg, tip) {
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(radius).bg(bg).overflow_hidden()
    .when(t.light, (el) => el.border_1().border_color(t.foreground + '1f'))
    .when(Boolean(tip), (el) => el.tooltip(tip))
}

/** Renders a custom AgentIconSpec ({ kind: 'preset' | 'text' | 'image', color, ... }) inside a rounded tile. */
export function iconSpecTile(t, spec, size = 18, tip = '') {
  const bg = spec?.color ?? t.raised
  const fg = contrastFg(bg)
  const radius = Math.max(4, Math.round(size * 0.28))
  let glyph
  if (spec?.kind === 'image' && spec.path) {
    glyph = image(spec.path).size(Math.round(size * 0.78))
  } else if (spec?.kind === 'text') {
    const text = String(spec.text ?? '?').trim() || '?'
    const len = [...text].length
    glyph = div().font_family(MONO).text_size(Math.round(size * (len > 1 ? 0.44 : 0.56))).font_bold().text_color(fg).child(text)
  } else {
    const preset = spec?.preset || 'terminal'
    glyph = svg(`mods/deck/icons/agent-${preset}.svg`).size(Math.round(size * 0.66)).flex_none().text_color(fg)
  }
  return tileBox(t, size, radius, bg, tip).child(glyph)
}

/** The program's tile (custom iconSpec when set, else programs.json glyph on top). */
export function tile(t, program, size = 18) {
  if (program?.iconSpec) return iconSpecTile(t, program.iconSpec, size, program.name)
  const bg = program?.tile ?? t.raised
  const glyph = program?.icon
    ? program.tint ? svg(program.icon).size(size * 0.66).text_color(program.color ?? t.foreground) : image(program.icon).size(size * 0.66)
    : div().font_family(MONO).text_size(size * 0.56).font_bold().text_color(program?.color ?? t.accent).child(program?.shell ? '$' : (program?.name ?? '?')[0])
  return tileBox(t, size, size * 0.28, bg, program?.name).child(glyph)
}

/** Machine identity: a colored square and its name. */
export function machineTag(t, name, extra) {
  const label = name ?? tr('local')
  return h_flex().h(16).px(5).gap(5).flex_none().items_center().rounded(4).border_1().border_color(t.line2)
    .font_family(MONO).text_size(10.5).font_medium().text_color(t.fg2)
    .when(!machineOnline(name), (el) => el.opacity(0.55))
    .child(div().size(6).rounded(2).bg(machineColor(name)))
    .child(label)
    .when(Boolean(extra), (el) => el.child(div().ml(2).text_color(t.dim).child(extra)))
}

/** Room to leave at the window's top left for macOS's window buttons (the layout's traffic_lights). */
export function lightsRoom() {
  const w = window()
  return w?.platform === 'macos' && w.titlebar === 'none' && !w.fullscreen ? 78 : 0
}

/** Minimize, maximize and close for the window's top right, where the system draws none (Linux, Windows). */
export function windowButtons(t) {
  const w = window()
  return h_flex().px(6).gap(2).flex_none().items_center()
    .child(iconButton(t, 'win-min', 'min', tr('Minimize'), () => run('window.minimize')))
    .child(iconButton(t, 'win-max', 'max', w?.maximized ? tr('Restore') : tr('Maximize'), () => run('window.maximize')))
    .child(iconButton(t, 'win-close', 'x', tr('Close window'), () => run('window.close')))
}

/** A 40 px section header with a hairline under it. */
export const sectHead = (t) => h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)

export function emptyBox(t, big, sub) {
  return div().size_full().flex().items_center().justify_center().p(24)
    .child(div().px(18).py(14).rounded(10).border_1().border_color(t.line2).bg(t.surface).flex().flex_col().gap(8).items_center()
      .child(div().text_size(15).font_medium().text_color(t.foreground).child(big))
      .when(Boolean(sub), (el) => el.child(mono(t, sub, 12, t.muted).text_center())))
}

export const note = (t, text) => div().font_family(MONO).text_size(11).line_height('16px').text_color(t.dim).child(text)

/** A part's remembered choice (localStorage, shared by every copy of the mod). */
export function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export const save = (key, value) => { if (!checking()) localStorage.setItem(key, JSON.stringify(value)) }
