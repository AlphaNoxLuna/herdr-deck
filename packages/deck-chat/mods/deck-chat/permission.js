// The permission control, as in the prototype: a chip with the level the agent runs at (ask first, edit
// freely, auto, full access) that opens "Permissions", the levels its family has as a row of icons, and
// the picked one's name and what it allows. A pick goes to the bridge at once (`mode`, the family's own
// mode of that level, lib/models.js `permModes`), and the chip follows the mode the bridge then reports.
// While a model of another family is staged, the control shows that family's levels and the one its agent
// will start in (lib/models.js `switchMode`); a pick there waits for the handoff. The model panel's footer
// holds the same chip and panel (`chip`, `panel`), drawn inside the model panel.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Popover } from 'gpui-base'
import { tr, icon } from './ui.js'
import { NAMES, permModes, levelOf, switchMode } from './lib/models.js'

const LEVEL_ICON = { ask: 'lock', edit: 'pencil', auto: 'shield-check', full: 'shield-off' }

/** A level's name and what it allows. */
function levelWords(level) {
  if (level === 'ask') return [tr('Ask first'), tr('Ask before edits and commands.')]
  if (level === 'edit') return [tr('Edit freely'), tr('Allow edits without prompts; ask before commands.')]
  if (level === 'auto') return [tr('Auto'), tr('Allow safe commands and edits; ask before risky ones.')]
  return [tr('Full access'), tr('Allow commands and edits without prompts.')]
}

export class PermissionPicker {
  /** send(cmd): a command to the bridge. onClose(): the control closed after a pick. */
  constructor({ send, onClose }) {
    this.send = send
    this.onClose = onClose
    /** The open control: the id of the chip that opened it, or null. */
    this.open = null
    /** A mode picked for the family a staged model switch hands the chat to: { kind, mode }, or null. */
    this.next = null
  }

  /** The mode the agent of family `to` starts in when the chat is handed to it. */
  startMode(session, to) {
    return switchMode(session.kind, session.permissionMode, to, this.next, { alwaysProceed: Boolean(session.alwaysProceed) })
  }

  /** to: the family a staged switch hands the chat to, whose agent the pick is kept for; null: this agent's. */
  pick(mode, to, cx) {
    if (to) this.next = { kind: to, mode }
    else this.send({ type: 'mode', mode })
    cx.notify()
  }

  /** What the control shows for `session` with family `to` staged: the family's levels, the mode and its
   * level, and their words; null until the agent's family is known. */
  view(session, to) {
    const away = Boolean(to && to !== session.kind)
    const kind = away ? to : session.kind
    const opts = { alwaysProceed: Boolean(session.alwaysProceed) }
    const modes = permModes(kind, opts)
    if (!modes.length) return null
    const mode = away ? this.startMode(session, to) : session.permissionMode
    const level = levelOf(kind, mode, opts)
    // Plan mode is none of the levels, and a Codex config may be none of its presets: the chip names it.
    const [name, about] = level ? levelWords(level) : mode === 'plan' ? [tr('Plan only'), tr('Reads and plans, changes nothing')] : [mode ?? '–', '']
    return { away, kind, modes, level, name, about, to: away ? to : null }
  }

  /** The chip: the level's icon and name (full access in `warn`), a chevron (up when it opens upward). */
  chip(t, v, { id, up = false }) {
    return h_flex().id(id).h(22).min_w(0).px(6).gap(5).flex_none().items_center().rounded(6)
      .text_size(11.5).text_color(v.level === 'full' ? t.warn : t.fg2)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(v.level === 'full' ? t.warn : t.foreground))
      .tooltip(v.away ? tr('Switches to {agent} when you send.', { agent: NAMES[v.kind] ?? v.kind }) : tr('Permissions'))
      .when(Boolean(v.level), (el) => el.child(icon(LEVEL_ICON[v.level], 12)))
      .child(div().min_w(0).truncate().child(v.name))
      .child(icon(up ? 'chevron-up' : 'chevron-down', up ? 9 : 10).text_color(t.dim))
  }

  /** "Permissions": the family's levels as a row of icons, then the picked one's name and what it allows. */
  panel(t, v, { id }) {
    return v_flex().w(236).p(9).bg(t.popover).border_1().border_color(t.line2).rounded(10).shadow_lg()
      .child(div().mb(7).text_size(11.5).text_color(t.dim).child(tr('Permissions')))
      .child(h_flex().w_full().p(2).gap(2).rounded(7).bg(t.raised)
        .children(v.modes.map((m) => {
          const on = m.level === v.level
          return h_flex().id(`${id}-${m.level}`).flex_1().h(24).items_center().justify_center().rounded(5)
            .bg(on ? t.selected : '#00000000').text_color(on ? t.foreground : t.fg2)
            .when(on, (el) => el.border_1().border_color(t.line2))
            .cursor_pointer().hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
            .tooltip(levelWords(m.level)[0])
            .on_click((_e, cx) => this.pick(m.mode, v.to, cx))
            .child(icon(LEVEL_ICON[m.level], 14))
        })))
      .child(div().mt(8).text_size(13).text_color(t.foreground).child(v.name))
      .when(Boolean(v.about), (el) => el.child(div().mt(3).text_size(11.5).text_color(t.dim).child(v.about)))
  }

  /** The composer's chip and its control (none until the agent's family is known). to: the family a
   * staged model switch hands the chat to (ModelPicker.handoff), or null. */
  render(t, session, to = null) {
    const v = this.view(session, to)
    if (!v) return []
    const id = 'chat-perm'
    return [Popover.new('chat-perm-pop').anchor('bottom_left').open(this.open === id)
      .on_open_change((open, cx) => {
        if (open) this.open = id
        else if (this.open === id) {
          this.open = null
          this.onClose?.()
        }
        cx.notify()
      })
      .trigger(this.chip(t, v, { id }))
      .content(this.panel(t, v, { id }).mb(6))]
  }
}
