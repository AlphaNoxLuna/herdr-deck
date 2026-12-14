// Deck Chat: an agent's conversation as a chat (messages and an input box) instead of its terminal UI.
// Opened as an overlay (the palette's "Chat: New Claude chat"), it starts a new chat in the shown tab
// and closes itself; with props.resume it takes that session over instead (resume.js). With
// props.form it is the tab that asks which session to continue. Every other copy is a chat pane,
// split beside its agent's host terminal.
import { View, div } from 'gpui-kit'
import { props, closeOverlay, checking, notify } from 'herdr'
import { tr } from './ui.js'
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
    if (p.form === 'resume') this.form = new ResumeForm(cx)
    else this.pane = new ChatPane(cx, p)
  }

  render(cx) {
    if (this.form) return this.form.render(cx)
    return this.pane ? this.pane.render(cx) : div()
  }

  async close(cx) {
    this.form?.release()
    await this.pane?.close(cx)
  }
}
