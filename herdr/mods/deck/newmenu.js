// New menu popup: Terminal, installed agents only (1-9 / ↑↓ / Enter), New space, and worktrees.
import { div, svg, image } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared, checking } from 'herdr'
import { palette, MONO, icon, tr } from './ui.js'
import { showMain } from './nav.js'
import { openBrowserTab } from './browser.js'
import { MENU_WIDTH, MENU_PAD, ROW_H, HEADER_H, STATUS_H, MAX_HEIGHT, installedAgents, newMenuLayout, formatShortcut } from './lib/newmenu.js'

// Reuses Herdr's agent cache key so each machine's installed list shows immediately on open.
const KNOWN = 'new-menu.agents'

/** Overlay spec for the "+" button in the tab bar (extra headroom for the popup frame). */
export const newMenuSpec = () => ({ mod: 'deck', kind: 'popup', width: MENU_WIDTH, height: MAX_HEIGHT + 16, props: { part: 'newmenu' } })

function shortcut(name) {
  const k = keys().find((b) => b.section === 'global' && b.action === name)
  return formatShortcut(k?.keys, window()?.platform === 'macos')
}

function agentGlyph(t, a) {
  if (a.icon) {
    return a.tint
      ? svg(a.icon).size(14).flex_none().text_color(t.foreground)
      : image(a.icon).size(14).flex_none()
  }
  return h_flex().size(14).flex_none().items_center().justify_center().rounded(3).bg(t.raised)
    .font_family(MONO).text_size(9.5).font_bold().text_color(t.accent)
    .child((a.name ?? '?')[0].toUpperCase())
}

export class NewMenu {
  constructor(cx) {
    const machine = spaces().find((s) => s.active)?.machine ?? null
    const where = machine ?? ''
    const cached = shared(KNOWN)?.[where]
    this.machine = machine
    this.agents = Array.isArray(cached) ? cached : []
    this.loading = !Array.isArray(cached)
    this.failed = false
    this.closed = false
    this.at = -1
    this.focus = cx.focus_handle()
    this.focus.focus()
    if (checking()) return
    cx.spawn(async (cx) => {
      try {
        const list = await knownAgents({ on: machine })
        if (this.closed) return
        this.agents = list
        this.failed = false
        setShared(KNOWN, { ...(shared(KNOWN) ?? {}), [where]: list })
      } catch {
        if (this.closed) return
        this.failed = true
      } finally {
        if (!this.closed) {
          this.loading = false
          cx.notify()
        }
      }
    })
  }

  close() {
    this.closed = true
  }

  dismiss() {
    this.closed = true
    closeOverlay(props().overlay)
  }

  runAction(action) {
    this.dismiss()
    action()
  }

  row(t, { id, glyph, label, hint = '', enabled = true, active = false, action }) {
    return h_flex().id(`nm-${id}`).h(ROW_H).px(9).gap(10).items_center().rounded(6).flex_none()
      .text_color(enabled ? (active ? t.foreground : t.fg2) : t.dim)
      .when(!enabled, (el) => el.opacity(0.55))
      .when(enabled, (el) => el.cursor_pointer()
        .bg(active ? t.selected : '#00000000')
        .hover((s) => s.bg(active ? t.selected : t.hover).text_color(t.foreground))
        .on_click(() => this.runAction(action)))
      .child(glyph)
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(label))
      .when(Boolean(hint), (el) => el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(hint)))
  }

  render() {
    const t = palette()
    const space = spaces().find((s) => s.active)
    const folder = panes().find((p) => p.focused)?.cwd || space?.folder
    const hasSpace = Boolean(space)
    const startTerminal = () => { showMain(); run('tab.new', { space: space?.id }) }
    const startBrowser = () => openBrowserTab({ space: space?.id, machine: space?.machine ?? null })
    const startAgent = (agent) => { showMain(); run('tab.new', { space: space?.id, argv: agent.run }) }
    const openWorktree = (action, width, height) => () => openOverlay({
      mod: 'worktree', kind: 'dialog', width, height,
      props: { space: space?.id, folder, action },
    })

    const installed = installedAgents(this.agents)
    const layout = newMenuLayout({ installedCount: installed.length, loading: this.loading, failed: this.failed })

    const terminalItem = { id: 'terminal', glyph: icon('terminal', 14).text_color(t.muted), label: tr('Terminal'), hint: shortcut('tab.new'), enabled: true, action: startTerminal }
    const browserItem = { id: 'browser', glyph: icon('globe', 14).text_color(t.muted), label: tr('Browser'), hint: space?.machine ?? '', enabled: true, action: startBrowser }
    const agentItems = installed.map((a, i) => ({
      id: `agent-${a.key}`,
      glyph: agentGlyph(t, a),
      label: a.name,
      hint: i < 9 ? String(i + 1) : '',
      enabled: true,
      action: () => startAgent(a),
    }))
    const bottomItems = [
      { id: 'space', glyph: icon('plus', 14).text_color(t.muted), label: tr('New space'), hint: shortcut('space.new'), enabled: true, action: () => run('space.new') },
      { id: 'worktree-new', glyph: icon('branch', 14).text_color(t.muted), label: tr('New worktree…'), enabled: hasSpace, action: openWorktree('new', 460, 280) },
      { id: 'worktree-open', glyph: icon('branch', 14).text_color(t.muted), label: tr('Open worktree…'), enabled: hasSpace, action: openWorktree('open', 560, 480) },
    ]

    const actionable = [terminalItem, browserItem, ...agentItems, ...bottomItems].filter((it) => it.enabled)
    if (this.at >= actionable.length) this.at = actionable.length - 1
    const activeId = this.at >= 0 ? actionable[this.at]?.id : null

    const statusText = layout.status === 'checking'
      ? tr('Checking installed agents…')
      : layout.status === 'failed'
        ? tr('Could not check installed agents')
        : null

    return v_flex().id('deck-new-menu').min_h(0).w_full().h(layout.height).p(MENU_PAD).bg(t.popover).text_color(t.fg2)
      .track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === 'escape') return this.dismiss()
        if (!e.modifiers?.control && !e.modifiers?.platform && !e.modifiers?.alt && /^[1-9]$/.test(e.key)) {
          const agent = installed[Number(e.key) - 1]
          if (agent) this.runAction(() => startAgent(agent))
          return
        }
        if (!actionable.length) return
        if (e.key === 'down') this.at = (this.at + 1) % actionable.length
        else if (e.key === 'up') this.at = (this.at <= 0 ? actionable.length : this.at) - 1
        else if (e.key === 'enter' && this.at >= 0) return this.runAction(actionable[this.at].action)
        else return
        cx.notify()
      })
      .child(this.row(t, { ...terminalItem, active: terminalItem.id === activeId }))
      .child(this.row(t, { ...browserItem, active: browserItem.id === activeId }))
      .when(layout.showAgents, (el) => el
        .child(h_flex().h(HEADER_H).px(9).pt(6).pb(2).items_center().flex_none()
          .font_family(MONO).text_size(10).font_medium().text_color(t.dim).truncate()
          .child(tr('Start an agent').toUpperCase()))
        .child(v_flex().id('newmenu-agents').flex_1().min_h(0).overflow_y_scrollbar()
          .children(agentItems.map((it) => this.row(t, { ...it, active: it.id === activeId })))
          .when(Boolean(statusText), (list) => list.child(h_flex().h(STATUS_H).px(9).items_center().flex_none()
            .text_size(11.5).text_color(t.dim).truncate().child(statusText)))))
      .child(div().h(1).mx(4).my(4).flex_none().bg(t.line2))
      .children(bottomItems.map((it) => this.row(t, { ...it, active: it.id === activeId })))
  }
}
