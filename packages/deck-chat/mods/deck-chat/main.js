// Deck Chat: an agent's conversation as a chat (messages and an input box) instead of its terminal UI.
// Opened as an overlay (the palette's "Chat: New Claude chat"), it starts a new chat in the shown tab
// and closes itself; every other copy is a chat pane, split beside its agent's host terminal.
import { View, div } from 'gpui-kit'
import { props, closeOverlay, checking } from 'herdr'
import { newChat } from './launch.js'
import { ChatPane } from './pane.js'

export default class DeckChat extends View {
  init(_props, cx) {
    const p = props() ?? {}
    if (p.overlay) {
      if (checking()) return
      // The overlay stays open until the chat pane is split, so the launch isn't cut short.
      cx.spawn(async (cx) => {
        await newChat(cx, { kind: 'claude' })
        closeOverlay(p.overlay)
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
