// The title bar: brand, the shown space and layout, machines, search, who needs you, column toggles.
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { spaces, agents, machines, keys, run, window, nextCommand, checking } from 'herdr'
import { palette, MONO, icon, iconButton, machineTag } from './ui.js'
import { shown, showPanel, toggle } from './nav.js'

function shortcut(binding, mac) {
  if (!binding) return null
  const first = binding.split(/\s+/)[0]
  const parts = first.split('-')
  const key = parts.pop()
  const mods = { cmd: '⌘', super: '⌘', secondary: mac ? '⌘' : 'Ctrl+', ctrl: mac ? '⌃' : 'Ctrl+', alt: mac ? '⌥' : 'Alt+', shift: mac ? '⇧' : 'Shift+' }
  return parts.map((m) => mods[m.toLowerCase()] ?? m).join('') + key.toUpperCase()
}

export class Bar {
  constructor(cx) {
    if (checking()) return
    // Palette entries and key bindings ("deck:files") arrive here: the bar is always shown.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand()
        if (c === 'files' || c === 'git' || c === 'agent') showPanel(c)
        else if (c === 'left') toggle('deck-left')
        else if (c === 'right') toggle('deck-right')
        cx.notify()
      }
    })
  }

  cell(t, id) {
    return h_flex().id(id).h_full().px(14).gap(8).flex_none().items_center().border_r(1).border_color(t.border)
      .font_family(MONO).text_size(11).font_medium().text_color(t.muted)
  }

  brand(t) {
    const cellFill = (i) => div().size(5).rounded(1).bg(i === 3 ? t.accent : t.canvas)
    const mark = div().size(18).p(3).rounded(4).bg(t.foreground).flex().flex_col().gap(2)
      .child(h_flex().gap(2).child(cellFill(0)).child(cellFill(1)))
      .child(h_flex().gap(2).child(cellFill(2)).child(cellFill(3)))
    return h_flex().h_full().px(14).gap(8).flex_none().items_center().border_r(1).border_color(t.border)
      .text_size(13).font_semibold().text_color(t.foreground).child(mark).child('herdr')
  }

  render() {
    const t = palette()
    const w = window()
    const mac = w?.platform === 'macos'
    const space = spaces().find((s) => s.active)
    const list = agents()
    const blocked = list.filter((a) => a.status === 'blocked')
    const hint = shortcut(keys().find((k) => k.action === 'app.palette')?.keys, mac)
    const lights = mac && w?.titlebar === 'none' && !w?.fullscreen
    const ms = machines().filter((m) => m.name)
    const stop = (_e, cx) => cx.stop_propagation()
    return h_flex().id('deck-bar').size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .when(lights, (el) => el.pl(78))
      .child(this.brand(t))
      .child(this.cell(t, 'bar-space').child(div().text_color(t.dim).child('SPACE'))
        .child(div().max_w(220).truncate().text_color(t.foreground).child(space?.name ?? '—')))
      .child(this.cell(t, 'bar-layout').child(div().text_color(t.dim).child('LAYOUT')).child(div().text_color(t.foreground).child('DECK')))
      .child(this.cell(t, 'bar-machines').gap(6).min_w(0)
        .child(div().text_color(t.dim).child('MACHINES'))
        .child(machineTag(t, null))
        .children(ms.map((m) => machineTag(t, m.name, m.layout === 'loading' ? '…' : null).id(`bar-m-${m.name}`)
          .tooltip(`${m.name} · ${m.layout === 'unavailable' ? 'offline' : m.layout}`))))
      .child(div().flex_1())
      .child(this.cell(t, 'bar-search').border_l(1).gap(10).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down('left', stop).on_click(() => run('app.palette'))
        .child(icon('search', 13)).child('SEARCH')
        .when(Boolean(hint), (el) => el.child(div().px(5).py(3).rounded(4).border_1().border_color(t.line2).bg(t.panel2).text_size(10.5).child(hint))))
      .when(blocked.length > 0, (el) => el.child(this.cell(t, 'bar-blocked').text_color(t.blocked).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_mouse_down('left', stop).on_click(() => blocked[0].pane && run('pane.focus', { pane: blocked[0].pane }))
        .child(div().size(6).rounded_full().bg(t.blocked)).child(`${blocked.length} WAITING`)))
      .child(h_flex().px(8).gap(2).flex_none().items_center()
        .child(iconButton(t, 'bar-left', 'panel-left', 'Toggle agents', () => toggle('deck-left'), { on: shown('deck-left') }))
        .child(iconButton(t, 'bar-right', 'panel-right', 'Toggle panel', () => toggle('deck-right'), { on: shown('deck-right') }))
        .when(Boolean(w?.buttons), (el) => el
          .child(iconButton(t, 'bar-min', 'min', 'Minimize', () => run('window.minimize')))
          .child(iconButton(t, 'bar-max', 'max', w.maximized ? 'Restore' : 'Maximize', () => run('window.maximize')))
          .child(iconButton(t, 'bar-close', 'x', 'Close window', () => run('window.close')))))
  }
}
