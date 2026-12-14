// The chat pane: split beside its agent's host terminal and zoomed over it. It finds its own pane
// (props don't name it), keeps the line to the bridge (conn.js), draws the messages and the input box,
// and when the person closes it, ends the agent by killing the host terminal. A chat that took a
// session over also shows what the session said before (history.js). When Deck settings move its
// kind to CLI Mode, the chat goes on in the agent's terminal UI once the agent is at rest (convert.js).
import { v_flex } from 'gpui-base'
import { checking, panes, run, shared, setShared, nextCommand, window, terminals, exec, appHome } from 'herdr'
import { palette, tr } from './ui.js'
import { Connection } from './conn.js'
import { History } from './history.js'
import { Messages } from './messages.js'
import { Composer } from './composer.js'
import { ModelPicker } from './models.js'
import { Asks } from './asks.js'
import { Subtasks } from './subtask.js'
import { PermissionPicker } from './permission.js'
import { PENDING, PANES } from './launch.js'
import { toCli } from './convert.js'
import { newChatPane, settling } from './lib/host.js'
import { MODES_KEY, readModes } from './lib/modes.js'
import { pickerFor } from './lib/models.js'
import { emptyQueue, route, enqueue, edit, remove, hold, sent, observe, due, take } from './lib/queue.js'

/** Each chat's queued messages, kept across reloads of the mod like its events (conn.js). */
const QUEUES = Symbol.for('herdr.deck-chat.queues')
const queues = () => (globalThis[QUEUES] ??= new Map())
/** The agents' names, for the words that name them. */
const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
/** Their programs' names, where those differ. */
const PRODUCTS = { claude: 'Claude Code' }

export class ChatPane {
  /** p: { id, kind, hand, terminal, cwd, on?, resume?, until?, quiet? }, as the launch split it (on: the
   * agent's machine; resume: the session it took over; until: how many lines its file had then; quiet:
   * it doesn't take the keyboard when it first shows). */
  constructor(cx, p) {
    this.p = p
    this.conn = new Connection(p)
    this.history = p.resume ? new History(p) : null
    this.asks = new Asks({ send: (cmd) => this.conn.send(cmd), answered: () => this.composer.focus() })
    this.subtasks = new Subtasks({ onBack: () => this.composer.focus() })
    this.messages = new Messages({ asks: this.asks, subtasks: this.subtasks })
    this.models = new ModelPicker({ onClose: () => this.composer.focus() })
    this.queue = queues().get(p.id) ?? emptyQueue()
    this.queued = 0
    this.composer = new Composer({
      chat: p.id,
      kind: p.kind,
      onSend: (msg) => this.submit(msg),
      onCommand: (text) => this.command(text),
      onStop: (cx) => this.stop(cx),
      queue: {
        send: (id, cx) => this.sendNow(id, cx),
        edit: (id, text, cx) => { this.setQueue(edit(this.queue, id, text)); cx.notify() },
        remove: (id, cx) => { this.setQueue(remove(this.queue, id)); cx.notify() },
      },
    })
    this.permission = new PermissionPicker({ send: (cmd) => this.conn.send(cmd), onClose: () => this.composer.focus() })
    this.pane = null
    this.dirty = false
    /** It is going on in the agent's terminal UI (convert.js). */
    this.switching = false
    if (checking()) return
    this.findPane(cx)
    if (this.history && !this.history.pages().length) cx.timer.after(0, (cx) => this.history.load(cx))
    this.conn.start(cx, (cx) => {
      this.drain()
      // A window nobody can see is drawn once it shows again (the clock below), not on every event.
      if (window()?.visible === false) this.dirty = true
      else cx.notify()
    })
    // The clock of a running turn, and catching up after the window was hidden.
    cx.timer.every(1000, (cx) => {
      this.followMode(cx)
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
      setShared(PANES, { ...map, [pane]: this.p.id })
      run('pane.rename', { pane, name: tr('{agent} chat', { agent: NAMES[this.p.kind] ?? 'Claude' }) })
      if (!panes().find((x) => x.pane === pane)?.zoomed) run('pane.zoom', { pane })
      if (!this.p.quiet) {
        run('pane.focus', { pane })
        this.composer.focus()
      }
      cx.notify()
    }
    look(cx)
  }

  /**
   * Deck settings put this chat's kind in CLI Mode: once the agent is at rest (no turn, nobody waits
   * on the person, nothing queued to go out), it goes on in its terminal UI with the same session.
   * Until then Deck shows the switch as pending.
   */
  followMode(cx) {
    const s = this.conn.chat.session
    const kind = s.kind ?? this.p.kind
    if (this.switching || !this.pane || readModes(shared(MODES_KEY))[kind] !== 'cli') return
    if (!this.ready() || route(this.queue, { ready: true }) !== 'send') return
    this.switching = true
    const focus = Boolean(panes().find((x) => x.pane === this.pane)?.focused)
    cx.spawn(async (cx) => {
      await toCli(cx, {
        kind, session: s.sessionId ?? null, cwd: s.cwd ?? this.p.cwd, machine: this.p.on ?? null,
        terminal: this.p.terminal, pane: this.pane, focus, end: () => this.conn.send({ type: 'end' }),
      })
    })
  }

  /** The agent can take a message now. */
  ready() {
    const chat = this.conn.chat
    return this.conn.state === 'live' && !chat.ended && !chat.turn && chat.status.state === 'idle'
  }

  setQueue(q) {
    this.queue = q
    queues().set(this.p.id, q)
  }

  /** What the person sends from the input box: out now if the agent can take it, else into the queue. */
  submit(msg) {
    if (this.conn.state !== 'live' || this.conn.chat.ended) return false
    if (route(this.queue, { ready: this.ready() }) === 'send') return this.dispatch(msg)
    this.setQueue(enqueue(this.queue, { id: `q${++this.queued}-${Date.now().toString(36)}`, ...msg }))
    return true
  }

  /** Sends one message, or /clear, to the bridge now; the queue then waits for its turn to start. */
  dispatch(msg) {
    const ok = msg.clear ? this.conn.send({ type: 'clear' }) : this.send(msg)
    if (ok) this.setQueue(sent(this.queue, this.conn.chat.turns))
    return ok
  }

  /** A message to the agent, with its pictures and the model and effort staged for it. */
  send({ text, images = [] }) {
    const pictures = images.map(({ mediaType, data, ref }) => ({ mediaType, data, ref }))
    return this.conn.send({ type: 'send', text, ...(pictures.length ? { images: pictures } : {}), ...this.models.staged(this.conn.chat.session) })
  }

  /** After the bridge's events: the next queued message goes out once its turn may. */
  drain() {
    const q = observe(this.queue, { turns: this.conn.chat.turns ?? 0, live: this.conn.state === 'live' })
    if (q !== this.queue) this.setQueue(q)
    const next = due(this.queue, { ready: this.ready() })
    if (!next) return
    const before = this.queue
    this.setQueue(next.queue)
    if (!this.dispatch(next.msg)) this.setQueue(before)
  }

  /** "Send now" on a queued message, when the agent is free. */
  sendNow(id, cx) {
    const got = this.ready() && this.queue.waiting === null ? take(this.queue, id) : null
    if (!got) return
    const before = this.queue
    this.setQueue(got.queue)
    if (!this.dispatch(got.msg)) this.setQueue(before)
    cx.notify()
  }

  /** Stops the turn in progress; what waits in the queue stays until the person sends again. */
  stop(cx) {
    this.setQueue(hold(this.queue))
    this.conn.send({ type: 'interrupt' })
    cx.notify()
  }

  /** `/model` and `/effort` open their picker, `/clear` starts a new session here; none goes to the agent as text. */
  command(text) {
    const which = pickerFor(text)
    if (which) this.models.show(which)
    else if (text.trim() === '/clear') this.submit({ text: '/clear', images: [], clear: true })
    else return false
    return true
  }

  render(cx) {
    const t = palette()
    const chat = this.conn.chat
    const ready = this.ready()
    const working = this.conn.state === 'live' && !chat.ended && Boolean(chat.turn || chat.status.state !== 'idle')
    const program = terminals().find((x) => x.address === this.p.terminal)?.program ?? null
    const s = chat.session
    const agent = { name: NAMES[s.kind ?? this.p.kind] ?? 'Claude', images: s.images === true, commands: s.commands ?? [], cwd: s.cwd ?? this.p.cwd, machine: this.p.on ?? null }
    const tools = [...this.models.render(t, chat.session, program), ...this.permission.render(t, chat.session)]
    this.asks.sync(chat.items)
    const ctx = { cwd: this.p.cwd, on: this.p.on ?? null, session: chat.session, now: Date.now(), history: this.history, agent: agent.name, product: PRODUCTS[s.kind ?? this.p.kind] ?? agent.name }
    // An open Subtask takes the place of the main conversation and the input box.
    const subtask = this.subtasks.view(t, this.conn, ctx, cx)
    return v_flex().id('chat-root').size_full().bg(t.background)
      .on_drop((e, cx) => this.composer.dropped(e.paths, cx))
      .on_key_down((e, cx) => this.key(e, working, cx))
      .children(subtask ?? [
        this.messages.render(t, this.conn, ctx, cx),
        this.composer.render(t, { ready, working, agent, queue: this.queue, tools }, cx),
      ])
  }

  /**
   * Esc stops the turn (the input box's menu, when open, takes Esc first); in a Subtask's conversation
   * it goes back instead. Number keys answer the card the agent waits on, but only while the input box
   * is empty and shown.
   */
  key(e, working, cx) {
    if (e.key === 'escape' && this.subtasks.path.length) {
      cx.stop_propagation()
      return this.subtasks.back(cx)
    }
    if (e.key === 'escape' && working) {
      cx.stop_propagation()
      return this.stop(cx)
    }
    if (!/^[1-9]$/.test(e.keystroke) || this.asks.typing || this.subtasks.path.length || this.composer.field.value() !== '') return
    if (this.asks.key(this.conn.chat.items, Number(e.keystroke), cx)) cx.stop_propagation()
  }

  async close(cx) {
    // close() runs both when this pane closes and when the app quits. Only a closed pane is gone
    // from panes() a moment later; then the agent ends with it. A tunnel to another machine goes
    // either way: the pane makes a new one when it comes back.
    const chatPanes = () => panes().filter((x) => x.mod === 'deck-chat').length
    const before = chatPanes()
    await cx.sleep(0)
    const gone = this.pane ? !panes().some((x) => x.pane === this.pane) : chatPanes() < before
    if (!gone) return this.conn.tunnel?.close()
    this.messages.release()
    this.subtasks.release()
    const map = { ...(shared(PANES) ?? {}) }
    if (this.pane) delete map[this.pane]
    setShared(PANES, map)
    // Herdr dropped the split before it settled (launch.js): the launch splits again, and that pane
    // carries on with the agent.
    if (settling(shared(PENDING), this.p.id, Date.now())) return this.conn.tunnel?.close()
    // A chat switched to CLI Mode (convert.js), or whose agent ended, has no host terminal left to end.
    if (this.conn.hostAlive()) run('terminal.kill', { terminal: this.p.terminal })
    this.conn.forget()
    this.history?.forget()
    queues().delete(this.p.id)
    // The pictures this chat sent or meant to send, kept for its thumbnails.
    exec('rm', ['-rf', `${appHome()}/data/deck-chat/images/${this.p.id}`]).catch(() => {})
  }
}
