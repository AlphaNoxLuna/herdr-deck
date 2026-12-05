// Popups: a context menu described by props (items with serializable actions), and the space switcher.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { props, closeOverlay, run, exec, setShared, spaces, machines, notify } from 'herdr'
import { palette, MONO, icon, dot, machineColor } from './ui.js'
import { insertIntoTerminal, requestFile } from './nav.js'
import { spaceMark } from './tabs.js'

/**
 * An item's `do`:
 *   { copy: text }                     to the clipboard
 *   { insert: text }                   at the focused terminal's prompt
 *   { run: name, args }                an app command
 *   { shared: key, value }             hand-off to another part (value gets `at`)
 *   { file: path, on }                 show a file in the Files page
 *   { reveal: path, on }               Finder / the file manager (this machine only)
 *   { open: path }                     the system's default app (this machine only)
 */
async function perform(action, cx) {
  if ('copy' in action) {
    cx.write_to_clipboard(action.copy)
    notify({ title: 'Copied', body: action.copy, level: 'success', timeout: 1800 })
  } else if ('insert' in action) insertIntoTerminal(cx, action.insert)
  else if ('run' in action) run(action.run, action.args ?? {})
  else if ('shared' in action) setShared(action.shared, { ...action.value, at: Date.now() })
  else if ('file' in action) requestFile(action.file, action.on)
  else if ('reveal' in action) await exec('open', ['-R', action.reveal]).catch(() => exec('xdg-open', [action.reveal.replace(/\/[^/]*$/, '') || '/']))
  else if ('open' in action) await exec('open', [action.open]).catch(() => exec('xdg-open', [action.open]))
}

export class Menu {
  constructor(cx, p) {
    this.p = p
    this.at = -1
    this.focus = cx.focus_handle()
    this.focus.focus()
  }

  close() {
    closeOverlay(props().overlay)
  }

  pick(item, cx) {
    // The action first: closing the popup cancels its unfinished tasks after 250 ms.
    cx.spawn(async (cx) => {
      try {
        if (item.do) await perform(item.do, cx)
      } finally {
        this.close()
      }
    })
  }

  items(t) {
    if (this.p.menu === 'spaces') return this.spaces(t)
    const list = this.p.items ?? []
    const actionable = list.filter((i) => i.label && !i.header)
    return list.map((item, n) => {
      if (item.sep) return div().h(1).mx(2).my(4).bg(t.line2)
      if (item.header) return div().px(8).pt(7).pb(5).font_family(MONO).text_size(10).font_medium().text_color(t.dim).truncate().child(item.header.toUpperCase())
      const k = actionable.indexOf(item) === this.at
      return h_flex().id(`mi-${n}`).h(28).px(8).gap(10).items_center().rounded(5).cursor_pointer()
        .bg(k ? t.accent : '#00000000').text_color(k ? t.accent_foreground : t.fg2)
        .hover((s) => s.bg(t.accent).text_color(t.accent_foreground))
        .on_click((_e, cx) => this.pick(item, cx))
        .when(Boolean(item.icon), (el) => el.child(icon(item.icon, 14).opacity(0.85)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(item.label))
        .when(Boolean(item.shortcut), (el) => el.child(div().font_family(MONO).text_size(10.5).opacity(0.6).child(item.shortcut)))
    })
  }

  spaces(t) {
    const all = spaces()
    const hosts = [null, ...machines().map((m) => m.name).filter(Boolean)]
    const out = []
    for (const m of hosts) {
      const list = all.filter((s) => (s.machine ?? null) === m)
      const info = machines().find((x) => x.name === m)
      out.push(h_flex().px(8).pt(7).pb(5).gap(6).items_center().font_family(MONO).text_size(10).font_medium().text_color(t.dim)
        .child(div().size(6).rounded(2).bg(machineColor(m)))
        .child((m ?? 'This computer').toUpperCase())
        .child(div().flex_1())
        .child(m ? (info?.layout === 'unavailable' ? 'offline' : 'ssh') : 'local'))
      for (const s of list) out.push(h_flex().id(`sp-${s.id}`).h(28).px(8).gap(10).items_center().rounded(5).cursor_pointer()
        .bg(s.active ? t.selected : '#00000000').text_color(t.fg2).hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => { this.close(); run('space.select', { id: s.id }) })
        .child(spaceMark(s, 16))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(s.name))
        .when(Boolean(s.branch), (el) => el.child(div().max_w(90).truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(s.branch)))
        .when(Boolean(s.status) && s.status !== 'idle', (el) => el.child(dot(t, s.status, 7))))
      if (!list.length) out.push(div().px(8).pb(6).font_family(MONO).text_size(11).text_color(t.dim).child('No spaces'))
    }
    out.push(div().h(1).mx(2).my(4).bg(t.line2))
    out.push(h_flex().id('sp-new').h(28).px(8).gap(10).items_center().rounded(5).cursor_pointer().text_color(t.fg2)
      .hover((st) => st.bg(t.accent).text_color(t.accent_foreground))
      .on_click(() => { this.close(); run('space.new') })
      .child(icon('plus', 14)).child(div().text_size(12.5).child('New space')))
    return out
  }

  render() {
    const t = palette()
    const actionable = (this.p.items ?? []).filter((i) => i.label && !i.header)
    return v_flex().id('deck-menu').size_full().p(5).bg(t.popover).text_color(t.fg2).overflow_y_scrollbar()
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === 'escape') return this.close()
        if (!actionable.length) return
        if (e.key === 'down') this.at = (this.at + 1) % actionable.length
        else if (e.key === 'up') this.at = (this.at - 1 + actionable.length) % actionable.length
        else if (e.key === 'enter' && this.at >= 0) return this.pick(actionable[this.at], cx)
        else return
        cx.notify()
      })
      .children(this.items(t))
  }
}
