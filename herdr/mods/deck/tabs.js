// The center strip: the space switcher, the space's tabs, a new tab.
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { spaces, panes, shared, run, openOverlay } from 'herdr'
import { palette, MONO, icon, dot, machineTag } from './ui.js'

// Strong colors per sheet-side swatch, readable under a white letter.
const STRONG = { ansi6: '#1b8a7e', ansi3: '#c8653a', ansi4: '#3f74d9', ansi5: '#7461e0', ansi2: '#2f8f55', ansi1: '#c24f84' }
const ORDER = Object.values(STRONG)

export function spaceColor(space) {
  const pick = shared('space.colors')?.[space.id]
  if (typeof pick === 'string' && /^#[0-9a-f]{6}$/i.test(pick)) return pick
  if (STRONG[pick]) return STRONG[pick]
  let h = 0
  for (const ch of space.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ORDER[h % ORDER.length]
}

export function spaceMark(space, size = 16) {
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(4).bg(spaceColor(space))
    .font_family(MONO).text_size(size * 0.62).font_bold().text_color('#ffffff')
    .child(([...(space.name ?? '?')][0] ?? '?').toUpperCase())
}

const clean = (s) => (s ?? '').replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, '').trim()

function tabTitle(tab, lead) {
  if (tab.named) return tab.name
  const program = lead?.program
  const live = clean(lead?.title)
  if (program?.agent && live && live !== lead?.terminal && live !== program.name && !/^[~/]/.test(live)) return live
  return program?.name ?? tab.name
}

export class Tabs {
  render() {
    const t = palette()
    const space = spaces().find((s) => s.active)
    const tabs = space?.tabs ?? []
    const all = panes()
    const stop = (_e, cx) => cx.stop_propagation()
    const switcher = h_flex().id('space-switch').h_full().px(14).gap(8).flex_none().items_center().border_r(1).border_color(t.border)
      .text_size(12).font_medium().text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip('Switch space')
      .on_mouse_down('left', stop)
      .on_click(() => openOverlay({ mod: 'deck', kind: 'popup', width: 300, height: 360, props: { menu: 'spaces' } }))
      .when(Boolean(space), (el) => el.child(spaceMark(space)).child(div().max_w(180).truncate().child(space.name))
        .when(Boolean(space.machine), (el) => el.child(machineTag(t, space.machine))))
      .when(!space, (el) => el.child(div().text_color(t.dim).child('No space')))
      .child(div().text_color(t.dim).child('▾'))
    const item = (tab, i) => {
      const lead = all.find((p) => p.tab === tab.id && p.program?.agent) ?? all.find((p) => p.tab === tab.id)
      const on = tab.active
      return h_flex().id(`tab-${tab.id}`).relative().h_full().px(14).gap(8).flex_none().items_center().border_r(1).border_color(t.border)
        .font_family(MONO).text_size(11.5).font_medium().text_color(on ? t.foreground : t.muted)
        .bg(on ? t.canvas : t.chrome).cursor_pointer()
        .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down('left', (e, cx) => {
          cx.stop_propagation()
          if (e.click_count === 2) run('tab.rename', { id: tab.id })
        })
        .on_click(() => run('tab.select', { id: tab.id }))
        .on_mouse_down('middle', (_e, cx) => { cx.stop_propagation(); run('tab.close', { id: tab.id }) })
        .on_mouse_down('right', (_e, cx) => {
          cx.stop_propagation()
          openOverlay({ mod: 'menu', kind: 'popup', width: 200, props: { tab: 'tab', target: { id: tab.id, space: space.id } } })
        })
        .when(on, (el) => el.child(div().absolute().top(0).left(0).right(0).h(2).bg(t.accent)))
        .child(div().text_color(t.dim).child(String(i + 1).padStart(2, '0')))
        .child(tab.status ? dot(t, tab.status, 6) : div().text_color(t.dim).child('$'))
        .child(div().max_w(200).truncate().child(tabTitle(tab, lead)))
        .when(tab.zoomed, (el) => el.child(div().text_color(t.accent).child('◱')))
        .when(tab.panes > 1, (el) => el.child(div().text_color(t.dim).text_size(10.5).child(`${tab.panes}`)))
        .child(div().id(`tab-x-${tab.id}`).text_color(t.dim).opacity(on ? 1 : 0.6).hover((s) => s.text_color(t.foreground))
          .tooltip('Close tab').on_mouse_down('left', stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run('tab.close', { id: tab.id }) })
          .child(icon('x', 11)))
    }
    return h_flex().id('deck-tabs').size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border).overflow_hidden()
      .child(switcher)
      .child(h_flex().id('deck-tab-scroll').h_full().min_w(0).overflow_x_scroll().children(tabs.map(item)))
      .child(h_flex().id('tab-new').h_full().px(12).flex_none().items_center().border_r(1).border_color(t.border)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip('New tab')
        .on_mouse_down('left', stop)
        .on_click(() => openOverlay({ mod: 'new-menu', kind: 'popup', width: 250, height: 512 }))
        .child(icon('plus', 13)))
      .child(div().flex_1().h_full())
  }
}
