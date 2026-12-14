// The chat pane: split beside its agent's host terminal and zoomed over it. It finds its own pane
// (props don't name it), keeps the line to the bridge (conn.js), draws the messages and the input box,
// and when the person closes it, ends the agent by killing the host terminal. A chat that took a
// session over also shows what the session said before (history.js).
import { v_flex } from 'gpui-base'
import { checking, panes, run, shared, setShared, nextCommand, window, terminals } from 'herdr'
import { palette, tr } from './ui.js'
import { Connection } from './conn.js'
import { History } from './history.js'
import { Messages } from './messages.js'
import { Composer } from './composer.js'
import { ModelPicker } from './models.js'
import { Asks } from './asks.js'
import { PermissionPicker } from './permission.js'
import { PENDING } from './launch.js'
import { newChatPane } from './lib/host.js'
import { pickerFor } from './lib/models.js'

/** Which chat each chat pane shows: { [pane id]: chat id }. A mod pane's props aren't in panes(). */
const PANES = 'deck.chat.panes'

export class ChatPane {
  /** p: { id, kind, hand, terminal, cwd, resume?, until? }, as the launch split it (resume: the session
   * it took over; until: how many lines its file had then). */
  constructor(cx, p) {
    this.p = p
    this.conn = new Connection(p)
    this.history = p.resume ? new History(p) : null
    this.asks = new Asks({ send: (cmd) => this.conn.send(cmd), answered: () => this.composer.focus() })
    this.messages = new Messages({ asks: this.asks })
    this.models = new ModelPicker({ onClose: () => this.composer.focus() })
    this.composer = new Composer({ onSend: (text) => this.send(text), onCommand: (text) => this.command(text) })
    this.permission = new PermissionPicker({ send: (cmd) => this.conn.send(cmd), onClose: () => this.composer.focus() })
    this.pane = null
    this.dirty = false
    if (checking()) return
    this.findPane(cx)
    if (this.history && !this.history.pages().length) cx.timer.after(0, (cx) => this.history.load(cx))
    this.conn.start(cx, (cx) => {
      // A window nobody can see is drawn once it shows again (the clock below), not on every event.
      if (window()?.visible === false) this.dirty = true
      else cx.notify()
    })
    // The clock of a running turn, and catching up after the window was hidden.
    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false) return
      if (this.dirty || this.conn.chat.turn) {
        this.dirty = false
        cx.notify()
      }
    })
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === 'focus') this.composer.focus()
        cx.notify()
      }
    })
  }

  /** Its own pane: remembered from before, or the new one the launch that started this chat made. */
  findPane(cx) {
    const live = new Set(panes().map((x) => x.pane))
    const map = Object.fromEntries(Object.entries(shared(PANES) ?? {}).filter(([pane]) => live.has(pane)))
    this.pane = Object.keys(map).find((pane) => map[pane] === this.p.id) ?? null
    const want = shared(PENDING)
    if (this.pane || want?.id !== this.p.id) return
    let tries = 0
    const look = (cx) => {
      const pane = newChatPane(panes(), want.before)
      if (!pane) {
        if (++tries < 120) cx.timer.after(16, look)
        return
      }
      this.pane = pane
      setShared(PENDING, null)
      setShared(PANES, { ...map, [pane]: this.p.id })
      run('pane.rename', { pane, name: tr('Claude chat') })
      if (!panes().find((x) => x.pane === pane)?.zoomed) run('pane.zoom', { pane })
      run('pane.focus', { pane })
      this.composer.focus()
      cx.notify()
    }
    look(cx)
  }

  /** A message to the agent, with the model and effort staged for it. */
  send(text) {
    return this.conn.send({ type: 'send', text, ...this.models.staged(this.conn.chat.session) })
  }

  /** `/model` and `/effort` open their picker here instead of going to the agent. */
  command(text) {
    const which = pickerFor(text)
    if (which) this.models.show(which)
    return Boolean(which)
  }

  render(cx) {
    const t = palette()
    const chat = this.conn.chat
    const ready = this.conn.state === 'live' && !chat.ended && !chat.turn && chat.status.state === 'idle'
    const program = terminals().find((x) => x.address === this.p.terminal)?.program ?? null
    this.asks.sync(chat.items)
    return v_flex().id('chat-root').size_full().bg(t.background)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(this.messages.render(t, this.conn, { cwd: this.p.cwd, on: this.p.on ?? null, now: Date.now(), history: this.history }, cx))
      .child(this.composer.render(t, { ready, tools: [...this.models.render(t, chat.session, program), ...this.permission.render(t, chat.session)] }, cx))
  }

  /** Number keys answer the card the agent waits on, but only while the input box is empty. */
  key(e, cx) {
    if (!/^[1-9]$/.test(e.keystroke) || this.asks.typing || this.composer.field.value() !== '') return
    if (this.asks.key(this.conn.chat.items, Number(e.keystroke), cx)) cx.stop_propagation()
  }

  async close(cx) {
    // close() runs both when this pane closes and when the app quits. Only a closed pane is gone
    // from panes() a moment later; then the agent ends with it.
    const chatPanes = () => panes().filter((x) => x.mod === 'deck-chat').length
    const before = chatPanes()
    await cx.sleep(0)
    const gone = this.pane ? !panes().some((x) => x.pane === this.pane) : chatPanes() < before
    if (!gone) return
    run('terminal.kill', { terminal: this.p.terminal })
    this.conn.forget()
    this.history?.forget()
    this.messages.release()
    const map = { ...(shared(PANES) ?? {}) }
    if (this.pane) delete map[this.pane]
    setShared(PANES, map)
  }
}
