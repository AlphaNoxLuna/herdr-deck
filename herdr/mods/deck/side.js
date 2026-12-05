// The left column's spaces and footer: every space by machine, new ones, and the app's settings.
// A space's menu (rename, worktrees, color, close) and the machines menu are Herdr's own popups.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { spaces, machines, run, openOverlay, updates } from 'herdr'
import { palette, MONO, icon, iconButton, label, dot, machineColor, machineOnline } from './ui.js'
import { spaceMark } from './tabs.js'

const PLAIN_BRANCHES = new Set(['main', 'master'])

const spaceMenu = (id) => openOverlay({ mod: 'sheet-side', kind: 'popup', width: 216, height: 260, props: { menu: 'space', space: id } })
const machineMenu = () => openOverlay({ mod: 'sheet-side', kind: 'popup', width: 220, height: 320, props: { menu: 'machines' } })

export class Spaces {
  render() {
    const t = palette()
    const all = spaces()
    const remotes = machines().map((m) => m.name).filter(Boolean)
    for (const s of all) if (s.machine && !remotes.includes(s.machine)) remotes.push(s.machine)
    const grouped = remotes.length > 0
    const body = []
    for (const m of grouped ? [null, ...remotes] : [null]) {
      const list = all.filter((s) => (s.machine ?? null) === m)
      if (grouped) body.push(this.machineHead(t, m))
      for (const s of list) body.push(this.row(t, s))
      if (grouped && !list.length) {
        body.push(h_flex().id(`sp-empty-${m ?? 'local'}`).h(26).pl(36).pr(12).items_center().font_family(MONO).text_size(11.5).text_color(t.dim)
          .cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click(() => run('space.new', { machine: m ?? '' }))
          .child('+ New space here'))
      }
    }
    return v_flex().id('deck-spaces').size_full().min_h(0).bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(label(t, 'Spaces', '01'))
        .child(label(t, String(all.length), undefined, t.dim))
        .child(div().flex_1())
        .child(iconButton(t, 'sp-new', 'plus', 'New space', () => run('space.new'), { size: 24, glyph: 14 })))
      .child(v_flex().id('spaces-scroll').flex_1().min_h(0).py(6).overflow_y_scrollbar().children(body))
  }

  machineHead(t, m) {
    const online = machineOnline(m)
    return h_flex().id(`sp-m-${m ?? 'local'}`).h(28).pl(14).pr(8).gap(8).items_center()
      .font_family(MONO).text_size(10.5).font_medium().text_color(t.muted)
      .on_mouse_down('right', () => machineMenu())
      .child(div().size(6).rounded(2).bg(machineColor(m)))
      .child(div().flex_1().min_w(0).truncate().child((m ?? 'This computer').toUpperCase()))
      .child(div().text_color(online ? t.dim : t.warn).child(m ? (online ? 'ssh' : 'offline') : 'local'))
      .child(online
        ? iconButton(t, `sp-new-${m ?? 'local'}`, 'plus', `New space on ${m ?? 'this computer'}`, () => run('space.new', { machine: m ?? '' }), { size: 22, glyph: 12 })
        : iconButton(t, `sp-fix-${m}`, 'settings', `Reconnect ${m}`, () => run('app.settings', { section: 'machines' }), { size: 22, glyph: 12 }))
  }

  row(t, s) {
    const branch = s.branch && !PLAIN_BRANCHES.has(s.branch) ? s.branch : null
    return h_flex().id(`sp-${s.id}`).h(30).mx(6).pl(8).pr(8).gap(10).items_center().rounded(6).cursor_pointer()
      .bg(s.active ? t.selected : '#00000000').hover((st) => st.bg(s.active ? t.selected : t.hover))
      .when(s.active, (el) => el.border_l(2).border_color(t.accent))
      .tooltip(s.folder || s.name)
      .on_click((e) => run(e.click_count === 2 ? 'space.rename' : 'space.select', { id: s.id }))
      .on_mouse_down('right', () => spaceMenu(s.id))
      .child(spaceMark(s, 16))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(s.active ? t.foreground : t.fg2).child(s.name))
      .when(Boolean(branch), (el) => el.child(div().max_w(96).truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(branch)))
      .when(Boolean(s.status) && s.status !== 'idle', (el) => el.child(dot(t, s.status, 7)))
  }
}

/** Bottom of the left column: which machine new spaces go to (and machines), and Settings. */
export class Foot {
  render() {
    const t = palette()
    const machine = spaces().find((s) => s.active)?.machine ?? null
    const ready = Boolean(updates().app.ready)
    return h_flex().id('deck-foot').size_full().pl(8).pr(8).gap(6).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .child(h_flex().id('foot-machine').h(28).min_w(0).px(8).gap(8).items_center().rounded(6).cursor_pointer()
        .font_family(MONO).text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip('Machines')
        .on_click(() => machineMenu())
        .child(div().size(6).rounded(2).bg(machineColor(machine)))
        .child(div().min_w(0).truncate().child(machine ?? 'This computer'))
        .child(icon('chevron-down', 12)))
      .child(div().flex_1())
      .child(div().relative()
        .child(iconButton(t, 'foot-settings', 'settings', ready ? 'Settings · an update is ready' : 'Settings', () => run('app.settings'), { size: 28, glyph: 15 }))
        .when(ready, (el) => el.child(div().absolute().top(4).right(4).size(5).rounded_full().bg(t.accent))))
  }
}
