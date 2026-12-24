// The permission control, as in the prototype: a chip with the level the agent runs at (ask first, edit
// freely, auto, full access) that opens "Permissions", the levels its family has as a row of icons, and
// the picked one's name and what it allows. A pick goes to the bridge at once (`mode`, the family's own
// mode of that level, lib/models.js `permModes`), and the chip follows the mode the bridge then reports.
// While a model of another family is staged, the control shows that family's levels and the one its agent
// will start in (lib/models.js `switchMode`). A pick there waits for the handoff.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Popover } from 'gpui-base'
import { tr, icon } from './ui.js'
import { NAMES, permModes, levelOf, ChatPermissions } from './lib/models.js'

const LEVEL_ICON = { ask: 'lock', edit: 'pencil', auto: 'shield-check', full: 'shield-off' }

/** A level's name and what it allows. */
function levelWords(kind, level) {
  if (kind === 'codex' && level === 'ask') return [tr('Read-only · ask as needed'), tr('Codex can run allowed read-only commands directly and request approval for more access.')]
  if (kind === 'codex' && level === 'auto') return [tr('Workspace write'), tr('Codex can edit workspace files and run commands in the sandbox. It can request more access.')]
  if (kind === 'antigravity' && level === 'ask') return [tr('Ask first'), tr('Antigravity asks according to your permission settings.')]
  if (level === 'ask') return [tr('Ask first'), tr('Claude follows your permission rules. Allowed actions can run without asking.')]
  if (level === 'edit') return [tr('Edit freely'), tr('Allow edits without prompts. Commands follow your permission rules.')]
  if (level === 'auto') return [tr('Auto'), tr('Allow safe commands and edits; ask before risky ones.')]
  return [tr('Full access'), tr('Allow commands and edits without prompts.')]
}

export class PermissionPicker {
  /** send(cmd): a command to the bridge. onClose(): the control closed after a pick. */
  constructor({ send, onClose }) {
    this.send = send
    this.onClose = onClose
    this.open = false
    this.choice = new ChatPermissions()
  }

  /** Preview and send use the same mapping, including a missing mode that needs a choice. */
  forSend(session, to, cx) {
    const permission = this.choice.forSwitch(session, to)
    if (permission.mode) return permission
    this.open = true
    cx.notify()
    return null
  }

  pick(choice, away, cx) {
    if (away || this.send({ type: 'mode', mode: choice.mode })) this.choice.pick(choice, away)
    cx.notify()
  }

  /** What the control shows for `session` with family `to` staged: the family's levels, the mode and its
   * level, and their words; null until the agent's family is known. */
  view(session, to) {
    const away = Boolean(to && to !== session.kind)
    const kind = away ? to : session.kind
    const modes = permModes(kind, session)
    if (!modes.length) return null
    const mode = away ? this.choice.forSwitch(session, to).mode : session.permissionMode
    const level = levelOf(kind, mode, session)
    if (away && !mode) return {
      away, kind, modes, level, name: tr('Choose permissions'),
      about: tr('Ask first is unavailable for {agent}. Choose a level before sending.', { agent: NAMES[kind] }),
    }
    // Plan mode is none of the levels, and a Codex config may be none of its presets: the chip names it.
    const [name, about] = level ? levelWords(kind, level) : mode === 'plan' ? [tr('Plan only'), tr('Reads and plans, changes nothing')] : [mode ?? '–', '']
    return { away, kind, modes, level, name, about }
  }

  chip(t, v) {
    const warn = v.level === 'full' || (v.away && !v.level)
    return h_flex().id('chat-perm').h(22).min_w(0).px(6).gap(5).flex_none().items_center().rounded(6)
      .text_size(11.5).text_color(warn ? t.warn : t.fg2)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(warn ? t.warn : t.foreground))
      .tooltip(v.away ? tr('Switches to {agent} when you send.', { agent: NAMES[v.kind] ?? v.kind }) : tr('Permissions'))
      .when(Boolean(v.level), (el) => el.child(icon(LEVEL_ICON[v.level], 12)))
      .child(div().min_w(0).truncate().child(v.name))
      .child(icon('chevron-down', 10).text_color(t.dim))
  }

  /** "Permissions": the family's levels as a row of icons, then the picked one's name and what it allows. */
  panel(t, v) {
    return v_flex().w(236).p(9).bg(t.popover).border_1().border_color(t.line2).rounded(10).shadow_lg()
      .child(div().mb(7).text_size(11.5).text_color(t.dim).child(tr('Permissions')))
      .child(h_flex().w_full().p(2).gap(2).rounded(7).bg(t.raised)
        .children(v.modes.map((m) => {
          const on = m.level === v.level
          return h_flex().id(`chat-perm-${m.level}`).flex_1().h(24).items_center().justify_center().rounded(5)
            .bg(on ? t.selected : '#00000000').text_color(on ? t.foreground : t.fg2)
            .when(on, (el) => el.border_1().border_color(t.line2))
            .cursor_pointer().hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
            .tooltip(levelWords(v.kind, m.level)[0])
            .on_click((_e, cx) => this.pick(m, v.away, cx))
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
    return [Popover.new('chat-perm-pop').anchor('bottom_left').open(this.open)
      .on_open_change((open, cx) => {
        this.open = open
        if (!open) this.onClose?.()
        cx.notify()
      })
      .trigger(this.chip(t, v))
      .content(this.panel(t, v).mb(6))]
  }
}
