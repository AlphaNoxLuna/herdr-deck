// Deck Chat: an agent's conversation as a chat (messages and an input box) instead of its terminal UI.
// Opened as an overlay (the palette's "Chat: New Claude chat"), it starts a new chat in the shown tab
// and closes itself; with props.resume it takes that session over instead (resume.js). With
// props.form it is the tab that asks which session to continue; with props.start (the palette's
// "Chat: New Codex chat": an overlay can't be told which agent) a tab that starts a chat of that
// family in itself, then closes. Every other copy is a chat pane, split beside its agent's host
// terminal.
import { View, div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { props, closeOverlay, checking, notify, focused, panes, run, shared } from 'herdr'
import { tr, palette, mono, spinner } from './ui.js'
import { FAMILIES } from './lib/models.js'
import { newChat } from './launch.js'
import { continueChat, ResumeForm } from './resume.js'
import { ChatPane } from './pane.js'

export default class DeckChat extends View {
  init(_props, cx) {
    const p = props() ?? {}
    if (p.overlay) {
      if (checking()) return
      // The overlay stays open until the chat pane is split, so the launch isn't cut short.
      cx.spawn(async (cx) => {
        if (p.resume) {
          const r = await continueChat(cx, { kind: p.kind ?? 'claude', session: p.resume, cfg: p.cfg ?? '', recent: p.recent ?? true })
          if (!r.ok && r.error) {
            notify({
              title: tr('Couldn’t continue the session'), body: r.error, level: 'error',
              ...(r.terminal ? { action: { name: 'pane.focus', args: { terminal: r.terminal } } } : {}),
            })
          }
        } else {
          await newChat(cx, { kind: 'claude' })
        }
        closeOverlay(p.overlay)
      })
      return
    }
    if (p.start) return this.launch(cx, p.start)
    if (p.form === 'resume') this.form = new ResumeForm(cx)
    else this.pane = new ChatPane(cx, p)
  }

  /** A tab that starts a chat of `kind` in itself; its own pane then goes, leaving the chat. */
  launch(cx, kind) {
    this.starting = FAMILIES.find((f) => f.kind === kind)?.name ?? kind
    if (checking()) return
    cx.spawn(async (cx) => {
      await cx.sleep(0)
      // The palette's tab.new shows the new tab, so the focused pane is this one: a deck-chat pane that
      // is no chat's. Anything else, and the chat would land in another tab: then it doesn't start.
      const own = focused()?.pane ?? null
      const chats = Object.keys(shared('deck.chat.panes') ?? {})
      if (!own || panes().find((x) => x.pane === own)?.mod !== 'deck-chat' || chats.includes(own)) {
        this.starting = null
        this.failed = true
        return cx.notify()
      }
      // A failed start says why in a notice; the launcher goes either way.
      await newChat(cx, { kind })
      run('pane.close', { pane: own })
    })
  }

  render(cx) {
    if (this.starting || this.failed) {
      const t = palette()
      return div().size_full().bg(t.background).flex().items_center().justify_center()
        .child(this.failed
          ? mono(t, tr('Couldn’t start the chat'), 12, t.warn)
          : h_flex().gap(8).items_center().child(spinner(t)).child(mono(t, tr('Starting {agent}…', { agent: this.starting }), 12, t.muted)))
    }
    if (this.form) return this.form.render(cx)
    return this.pane ? this.pane.render(cx) : div()
  }

  async close(cx) {
    this.form?.release()
    await this.pane?.close(cx)
  }
}
