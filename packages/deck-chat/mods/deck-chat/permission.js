// The permission mode picker beside the input box, as in the prototype: a chip with the agent's mode
// that opens a list of the modes its family has, or of those the agent itself reports (an ACP
// session's `modes`). A pick goes to the bridge at once (`mode`), and the chip follows the mode the
// bridge then reports.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Popover } from 'gpui-base'
import { tr, MONO, icon } from './ui.js'
import { productOf } from './lib/models.js'

/** Each family's own permission modes, in the order the list shows them, until the agent lists its own.
 * Codex's are presets of an approval policy and a sandbox (lib/codextools.js). */
const MODES = {
  claude: ['default', 'acceptEdits', 'plan', 'bypassPermissions'],
  codex: ['read-only', 'auto', 'full-access'],
  antigravity: ['default', 'accept-edits', 'auto', 'plan'],
}

/** How a mode reads: a short name and what it lets the agent do. `<kind>:<mode>` where a family
 * means something of its own by a name. */
const ABOUT = {
  default: () => [tr('Ask first'), tr('Asks before edits and commands')],
  acceptEdits: () => [tr('Edit freely'), tr('Edits without asking, asks before commands')],
  'accept-edits': () => [tr('Edit freely'), tr('Edits without asking, asks before commands')],
  auto: () => [tr('Auto'), tr('Edits and runs safe commands, asks before irreversible ones')],
  plan: () => [tr('Plan only'), tr('Reads and plans, changes nothing')],
  bypassPermissions: () => [tr('Bypass'), tr('Never asks')],
  'codex:read-only': () => [tr('Read only'), tr('Reads files, asks for everything else')],
  'codex:auto': () => [tr('Auto'), tr('Edits and runs in the workspace, asks outside it')],
  'codex:full-access': () => [tr('Full access'), tr('No sandbox, never asks')],
}

export class PermissionPicker {
  /** send(cmd): a command to the bridge. onClose(): the list closed after a pick. */
  constructor({ send, onClose }) {
    this.send = send
    this.onClose = onClose
    this.open = false
  }

  pick(mode, cx) {
    this.send({ type: 'mode', mode })
    this.open = false
    this.onClose?.()
    cx.notify()
  }

  /** The chip for the input box's bar, as a list (none until the agent's family is known). */
  render(t, session) {
    const own = session.modes ?? []
    const modes = own.length ? own.map((m) => m.id) : MODES[session.kind]
    if (!modes) return []
    // A mode Deck has no words for reads as the agent says it. Antigravity's default mode asks as its
    // settings say: with always-proceed, never.
    const words = (m) => {
      if (session.alwaysProceed && m === 'default') return [tr('Full access'), tr('Never asks')]
      const said = own.find((x) => x.id === m)
      return (ABOUT[`${session.kind}:${m}`] ?? ABOUT[m])?.() ?? [said?.name ?? m, said?.about ?? '']
    }
    const mode = session.permissionMode ?? modes[0]
    const name = words(mode)[0]
    const chip = h_flex().id('chat-perm').h(22).min_w(0).px(6).gap(5).flex_none().items_center().rounded(6)
      .font_family(MONO).text_size(11).text_color(t.fg2)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tr('Permission mode'))
      .child(div().min_w(0).truncate().child(name))
      .child(icon('chevron-down', 10).text_color(t.dim))
    const list = v_flex().min_w(290).p(5).mb(6).bg(t.popover).border_1().border_color(t.line2).rounded(9).shadow_lg()
      .child(h_flex().h(24).px(8).items_center().font_family(MONO).text_size(10).font_semibold().text_color(t.muted)
        .child(tr('{name} · permission mode', { name: productOf(session.kind) }).toUpperCase()))
      .children(modes.map((m) => {
        const [label, about] = words(m)
        return h_flex().id(`chat-perm-${m}`).w_full().px(8).py(6).gap(8).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.pick(m, cx))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(div().text_size(12.5).text_color(m === mode ? t.foreground : t.fg2).child(label))
            .child(div().text_size(11.5).text_color(t.dim).child(about)))
          .child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(m))
          .child(div().size(12).flex_none().when(m === mode, (el) => el.child(icon('check', 12).text_color(t.accent))))
      }))
    return [Popover.new('chat-perm-pop').anchor('bottom_left').open(this.open)
      .on_open_change((open, cx) => {
        this.open = open
        cx.notify()
      })
      .trigger(chip)
      .content(list)]
  }
}
