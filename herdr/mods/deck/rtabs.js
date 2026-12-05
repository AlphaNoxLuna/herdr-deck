// The panel's page tabs: 01 Files, 02 Git, 03 Agent.
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { agents, shared, window } from 'herdr'
import { palette, MONO, iconButton, windowButtons } from './ui.js'
import { PANELS, activePanel, showPanel, toggle } from './nav.js'

export class PanelTabs {
  render() {
    const t = palette()
    const on = activePanel()
    const blocked = agents().filter((a) => a.status === 'blocked').length
    const changes = shared('deck.git.count') ?? 0
    return h_flex().id('deck-rtabs').size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .children(PANELS.map((p, i) => h_flex().id(`rtab-${p.id}`).relative().h_full().px(14).gap(8).flex_none().items_center()
        .border_r(1).border_color(t.border).font_family(MONO).text_size(11).font_medium()
        .text_color(on === p.id ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click(() => showPanel(p.id))
        .child(div().text_color(t.dim).child(String(i + 1).padStart(2, '0')))
        .child(p.label.toUpperCase())
        .when(p.id === 'git' && changes > 0, (el) => el.child(div().px(4).py(2).rounded(4).bg(t.accent).text_color(t.accent_foreground).text_size(10).child(String(changes))))
        .when(p.id === 'agent' && blocked > 0, (el) => el.child(div().size(6).rounded_full().bg(t.blocked)))
        .when(on === p.id, (el) => el.child(div().absolute().bottom(0).left(0).right(0).h(2).bg(t.accent)))))
      .child(div().flex_1())
      .child(h_flex().pr(6).child(iconButton(t, 'rtabs-hide', 'panel-right', 'Hide panel', () => toggle('deck-right'), { on: true })))
      .when(Boolean(window()?.buttons), (el) => el.child(windowButtons(t)))
  }
}
