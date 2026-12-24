// Deck Chat: an agent's conversation as a chat (messages and an input box) instead of its terminal UI:
// the Chat Mode of Deck, which starts it. Opened as a tab of its own with props.start (Deck's New menu,
// and "Continue in another agent" with the file holding its Handoff Packet as props.first and the
// agent it continues as props.link), it starts a new chat of props.kind in that tab. An overlay
// can resume an existing session (resume.js). Every other copy is a chat pane split beside its
// agent's host terminal.
import { View, div } from 'gpui-kit'
import { STARTER_KEY } from './lib/modes.js'
import { shared, props, closeOverlay, checking, notify, focused, panes, run } from 'herdr'
import { tr } from './ui.js'
import { newChat } from './launch.js'
import { continueChat } from './resume.js'
import { ChatPane } from './pane.js'

/** Starts the chat props ask for: session `resume` taken over (of `kind`, else of whichever family
 * has it), else a new chat of `kind` (in folder `cwd`, on `model`, sending file `first` first, going
 * on with the work of agent `link`). */
async function begin(cx, p, launch) {
  if (!p.resume) return newChat(cx, { launch, kind: p.kind ?? 'claude', cwd: p.cwd, model: p.model, first: p.first, link: p.link })
  const r = await continueChat(cx, { launch, kind: p.kind ?? null, session: p.resume, cfg: p.cfg ?? '', recent: p.recent ?? true })
  if (!r.ok && r.error) {
    notify({
      title: tr('Couldn’t continue the session'), body: r.error, level: 'error',
      ...(r.terminal ? { action: { name: 'pane.focus', args: { terminal: r.terminal } } } : {}),
    })
  }
  return r.ok
}

export default class DeckChat extends View {
  init(_props, cx) {
    const p = props() ?? {}
    if (p.overlay) {
      if (checking()) return
      // The overlay stays open until the chat pane is split, so the launch isn't cut short.
      cx.spawn(async (cx) => {
        // Ignore conversion requests from older copies of Deck during a reload.
        if (!p.convert) await begin(cx, p)
        closeOverlay(p.overlay)
      })
      return
    }
    if (p.start) {
      if (p.starter && p.starter !== shared(STARTER_KEY)) return
      if (checking()) return
      cx.spawn(async (cx) => {
        await cx.sleep(0)
        // This pane is the new tab's only one; the chat goes into that tab, and this pane goes.
        const focus = focused()
        const own = panes().find((x) => x.mod === 'deck-chat' && x.tab === focus?.tab)?.pane
        if (!own) return
        const result = await begin(cx, p, { focus, pane: own, claim: !p.starter })
        if (result !== 'claimed') run('pane.close', { pane: own })
      })
      return
    }
    this.pane = new ChatPane(cx, p)
  }

  render(cx) {
    return this.pane ? this.pane.render(cx) : div()
  }

  async close(cx) {
    await this.pane?.close(cx)
  }
}
