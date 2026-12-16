// The chat pane: split beside its agent's host terminal and zoomed over it. It finds its own pane
// (props don't name it), keeps the line to the bridge (conn.js), draws the messages and the input box,
// and when the person closes it, ends the agent by killing the host terminal. A chat that took a
// session over also shows what the session said before (history.js). When Deck settings move its
// kind to CLI Mode, the chat goes on in the agent's terminal UI once the agent is at rest (convert.js).
//
// A model of another family staged in the picker hands the chat over with the next message, once the
// agent is done with its turn (the queue waits for that, approvals included): the message goes in a
// Handoff Packet (switch.js), a new agent of that family starts in this tab with it as its first
// message (launch.js startHost), the old one ends, and this pane goes on with the new one, the old
// conversation kept above, faded. Props never change, so the chats a pane handed off to are kept in
// shared deck.chat.handed (lib/switch.js followHandoffs).
import { v_flex } from 'gpui-base'
import { checking, panes, spaces, run, shared, setShared, nextCommand, window, terminals, exec, appHome, notify } from 'herdr'
import { palette, tr } from './ui.js'
import { Connection } from './conn.js'
import { History } from './history.js'
import { Messages } from './messages.js'
import { Composer } from './composer.js'
import { ModelPicker } from './models.js'
import { Asks } from './asks.js'
import { Subtasks } from './subtask.js'
import { PermissionPicker } from './permission.js'
import { PENDING, startHost } from './launch.js'
import { toCli } from './convert.js'
import { handoffMessage } from './switch.js'
import { newChatPane, settling } from './lib/host.js'
import { MODES_KEY, PANES_KEY, STAY_KEY, readModes, stayKey, keptChat, withoutChats } from './lib/modes.js'
import { pickerFor, catalogsOf, FAMILIES, NAMES, productOf, handoffState } from './lib/models.js'
import { followHandoffs, handOn, forgetChain, withoutPacketLine } from './lib/switch.js'
import { emptyQueue, route, enqueue, edit, remove, hold, sent, observe, due, take } from './lib/queue.js'

/** Each chat's queued messages, kept across reloads of the mod like its events (conn.js). */
const QUEUES = Symbol.for('herdr.deck-chat.queues')
const queues = () => (globalThis[QUEUES] ??= new Map())
/** The chats chat panes handed to another family (lib/switch.js followHandoffs). */
const HANDED = 'deck.chat.handed'
/** What each chat's agents before a handoff said, by the chat it went on in, kept across reloads. */
const PAST = Symbol.for('herdr.deck-chat.past')
const pasts = () => (globalThis[PAST] ??= new Map())
/** How long the new agent's bridge may take to let the pane in before the handoff gives up. */
const HANDOFF_MS = 60_000

export class ChatPane {
  /** p: { id, kind, hand, terminal, cwd, on?, resume?, until?, quiet? }, as the launch split it (on: the
   * agent's machine; resume: the session it took over; until: how many lines its file had then; quiet:
   * it doesn't take the keyboard when it first shows). */
  constructor(cx, p) {
    // A chat handed to another family goes on in the chat it was handed to.
    const chain = followHandoffs(shared(HANDED), p)
    this.p = chain.p
    /** Every chat this pane has shown, to forget when it closes. */
    this.ids = new Set([p.id, ...chain.past.map((x) => x.id), this.p.id])
    this.conn = new Connection(this.p)
    this.history = this.p.resume ? new History(this.p) : null
    this.past = this.pastOf(chain.past)
    /** The family the chat is being handed to now ({ kind, agent, model }), or null. */
    this.handing = null
    this.asks = new Asks({ send: (cmd) => this.conn.send(cmd), answered: () => this.composer.focus() })
    this.subtasks = new Subtasks({ onBack: () => this.composer.focus() })
    this.messages = new Messages({ asks: this.asks, subtasks: this.subtasks })
    this.models = new ModelPicker({ onClose: () => {
      if (!this.models.handoff(this.conn.chat.session)) this.permission.choice.cancel()
      this.composer.focus()
    } })
    this.queue = queues().get(this.p.id) ?? emptyQueue()
    this.queued = 0
    this.composer = new Composer({
      chat: p.id,
      kind: this.p.kind,
      onSend: (msg, cx) => this.submit(msg, cx),
      onCommand: (text, cx) => this.command(text, cx),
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
    const top = this.history ?? this.past[0]?.history
    if (top && !top.pages().length) cx.timer.after(0, (cx) => top.load(cx))
    this.conn.start(cx, this.listen(this.conn))
    // The clock of a running turn, catching up after the window was hidden, and following Deck
    // settings. `visible` is the whole window's, not this tab's: a chat in a tab nobody looks at
    // switches too, and like Deck's switches the other way (its modes.js), none starts while the
    // window is hidden.
    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false) return
      this.followMode(cx)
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

  /** What a connection's events do: only the chat's own connection's reach the pane. */
  listen(conn) {
    return (cx) => {
      if (conn !== this.conn) return
      this.permission.choice.observe(conn.chat.session)
      this.drain(cx)
      // A window nobody can see is drawn once it shows again (the clock below), not on every event.
      if (window()?.visible === false) this.dirty = true
      else cx.notify()
    }
  }

  /**
   * The conversations before each handoff (`chain`: lib/switch.js followHandoffs' past): as the pane
   * showed them, if it did since the mod loaded; else, after Herdr restarted, the last one alone, read
   * again from its session's file.
   */
  pastOf(chain) {
    if (!chain.length) return []
    const last = chain.at(-1)
    const kept = pasts().get(this.p.id) ?? [{
      ...last, items: [],
      hist: last.session ? { id: last.id, kind: last.kind, resume: last.session, cfg: last.cfg, on: last.on ?? null } : null,
    }]
    return kept.map((x) => ({ ...x, history: x.hist ? new History(x.hist) : null }))
  }

  /** Its own pane: remembered from before, or the new one the launch that started this chat made. */
  findPane(cx) {
    const live = new Set(panes().map((x) => x.pane))
    const map = Object.fromEntries(Object.entries(shared(PANES_KEY) ?? {}).filter(([pane]) => live.has(pane)))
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
      setShared(PANES_KEY, { ...map, [pane]: this.p.id })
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
   * Until then Deck shows the switch as pending. A chat handed over from another family stays a chat
   * (handOver) until that setting is picked again.
   */
  followMode(cx) {
    const s = this.conn.chat.session
    const kind = s.kind ?? this.p.kind
    if (this.switching || !this.pane || readModes(shared(MODES_KEY))[kind] !== 'cli') return
    if (keptChat(shared(STAY_KEY), kind, this.p.id)) return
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
    return !this.handing && this.conn.state === 'live' && !chat.ended && !chat.turn && chat.status.state === 'idle'
  }

  setQueue(q) {
    this.queue = q
    queues().set(this.p.id, q)
  }

  /** What the person sends from the input box: out now if the agent can take it, else into the queue. */
  submit(msg, cx) {
    if (this.conn.state !== 'live' || this.conn.chat.ended) return false
    if (route(this.queue, { ready: this.ready() }) === 'send') return this.dispatch(msg, cx)
    this.setQueue(enqueue(this.queue, { id: `q${++this.queued}-${Date.now().toString(36)}`, ...msg }))
    return true
  }

  /** Sends one message, or /clear, to the bridge now; the queue then waits for its turn to start. */
  dispatch(msg, cx) {
    const ok = msg.clear ? this.conn.send({ type: 'clear' }) : this.send(msg, cx)
    if (ok) this.setQueue(sent(this.queue, this.conn.chat.turns))
    return ok
  }

  /** A message to the agent, with its pictures and the model and effort staged for it; with a model of
   * another family staged, the message hands the chat to that family instead. */
  send(msg, cx) {
    const { text, images = [] } = msg
    const pictures = images.map(({ mediaType, data, ref }) => ({ mediaType, data, ref }))
    const to = this.models.handoff(this.conn.chat.session)
    if (to) {
      const permission = this.permission.forSend(this.conn.chat.session, to.kind, cx)
      if (!permission) return false
      return this.handoff(msg, { text, images: pictures }, { ...to, permission }, cx)
    }
    return this.conn.send({ type: 'send', text, ...(pictures.length ? { images: pictures } : {}), ...this.models.staged(this.conn.chat.session) })
  }

  /** After the bridge's events: the next queued message goes out once its turn may. */
  drain(cx) {
    const q = observe(this.queue, { turns: this.conn.chat.turns ?? 0, live: this.conn.state === 'live' })
    if (q !== this.queue) this.setQueue(q)
    const next = due(this.queue, { ready: this.ready() })
    if (!next) return
    const before = this.queue
    this.setQueue(next.queue)
    if (!this.dispatch(next.msg, cx)) this.setQueue(before)
  }

  /** "Send now" on a queued message, when the agent is free. */
  sendNow(id, cx) {
    const got = this.ready() && this.queue.waiting === null ? take(this.queue, id) : null
    if (!got) return
    const before = this.queue
    this.setQueue(got.queue)
    if (!this.dispatch(got.msg, cx)) this.setQueue(before)
    cx.notify()
  }

  /**
   * Hands the chat to family `to.kind` (`to`: { kind, model, effort?, permission }) with message `msg`
   * (as the input box sent it; `out`: as it goes to the agent).
   * The agent is done with its turn: the queue only sends when it is. If the handoff fails, the old
   * agent stays and the message waits at the head of the queue.
   */
  handoff(msg, out, to, cx) {
    if (this.handing) return false
    const agent = NAMES[to.kind] ?? to.kind
    const model = catalogsOf(this.conn.chat.session)[to.kind]?.find((m) => m.id === to.model)?.name ?? to.model
    this.handing = { kind: to.kind, agent, model }
    cx.spawn(async (cx) => {
      try {
        await this.handOver(cx, out, to)
      } catch (e) {
        notify({ title: tr('Couldn’t hand the chat to {agent}', { agent }), body: String(e?.message ?? e), level: 'error' })
        const { clear: _c, ...back } = msg
        this.setQueue({ ...this.queue, items: [{ id: `q${++this.queued}-${Date.now().toString(36)}`, ...back }, ...this.queue.items], held: true, waiting: null })
      }
      this.handing = null
      this.composer.focus()
      cx.notify()
    })
    cx.notify()
    return true
  }

  /** The handoff itself: the packet, the new agent in this tab, then the pane goes on with it. */
  async handOver(cx, msg, to) {
    const old = this.conn
    const s = old.chat.session
    const kind = s.kind ?? this.p.kind
    const tab = panes().find((x) => x.pane === this.pane)?.tab
    const space = tab ? spaces().find((sp) => (sp.tabs ?? []).some((x) => x.id === tab)) : null
    if (!space) throw new Error(tr('No tab is shown.'))
    const cwd = s.cwd ?? this.p.cwd
    const first = await handoffMessage({
      kind, session: s.sessionId ?? null, cfg: this.p.cfg ?? '', on: this.p.on ?? null, cwd,
      terminal: this.p.terminal, program: productOf(kind), model: s.model ?? '',
    }, msg, to)
    const started = await startHost(cx, { space, tab, kind: to.kind, model: to.model, cwd, mode: to.permission.mode })
    if (started.cli) {
      throw new Error(tr('Chat needs Node 22 or newer on {machine}; its login shell finds none.', { machine: this.p.on ?? tr('this computer') }))
    }
    // The chat goes on in this pane whatever the new family's setting: switched to its terminal UI,
    // the pane would close and the conversation above with it. Picking that setting anew lets it go.
    setShared(STAY_KEY, { ...(shared(STAY_KEY) ?? {}), [stayKey(to.kind, { chat: started.props.id })]: { at: Date.now(), why: 'handoff' } })
    const conn = new Connection(started.props)
    conn.start(cx, this.listen(conn))
    // The destination knows its machine's current settings. Never give it the packet on a mismatch.
    for (let waited = 0; waited < HANDOFF_MS; waited += 100) {
      if (conn.state === 'failed' || conn.state === 'ended') break
      if (conn.state === 'live' && handoffState(conn.chat, to.permission) !== 'waiting') break
      await cx.sleep(100)
    }
    const state = handoffState(conn.chat, to.permission)
    if (state !== 'ready' || !conn.send({ type: 'send', ...first })) {
      run('terminal.kill', { terminal: started.props.terminal })
      conn.forget()
      setShared(STAY_KEY, withoutChats(shared(STAY_KEY), [started.props.id]))
      if (state === 'mismatch') {
        if (to.kind === 'antigravity') old.chat.session = { ...old.chat.session, alwaysProceed: Boolean(conn.chat.session.alwaysProceed) }
        throw new Error(tr('Permissions changed. Check the permission level before sending again.'))
      }
      const error = conn.chat.items.find((item) => item.t === 'status')?.text
      if (error) throw new Error(error)
      throw new Error(tr('The chat bridge didn’t start.'))
    }
    this.swap(old, conn, started.props, { agent: this.handing.agent, model: this.handing.model })
    this.permission.choice.commit(to.permission)
    // A tab named after the agent, as the palette's chats are, takes the new one's name.
    const named = space.tabs.find((x) => x.id === tab)?.name
    if (named && named === NAMES[kind]) run('tab.rename', { id: tab, name: NAMES[to.kind] ?? to.kind })
    // The new terminal joined the tab, and the old one left it: the chat goes back over the new one.
    await cx.sleep(300)
    if (this.pane && !panes().find((x) => x.pane === this.pane)?.zoomed) run('pane.zoom', { pane: this.pane })
    if (this.pane) run('pane.focus', { pane: this.pane })
  }

  /** The pane goes on with `conn`'s chat (`next`: its props): the old one's conversation stays above,
   * and its agent ends. to: { agent, model }, what the line between them names. */
  swap(old, conn, next, to) {
    const s = old.chat.session
    const from = { kind: s.kind ?? this.p.kind, session: s.sessionId ?? null, ...(this.p.cfg ? { cfg: this.p.cfg } : {}), ...(this.p.on ? { on: this.p.on } : {}) }
    // Its items keep their own ids, made apart from the new chat's (two agents may both number theirs
    // from 1); one that was itself handed over has the line above it, not its packet's.
    const items = (this.past.length ? withoutPacketLine(old.chat.items) : old.chat.items).map((x) => ({ ...x, id: `${old.id}:${x.id}` }))
    this.past = [...this.past, { id: old.id, ...from, to, items, hist: this.history?.p ?? null, history: this.history }]
    pasts().delete(old.id)
    pasts().set(next.id, this.past.map(({ history: _h, ...x }) => x))
    setShared(HANDED, handOn(shared(HANDED), old.id, { to: next, from, label: to }, Date.now()))
    if (this.pane) setShared(PANES_KEY, { ...(shared(PANES_KEY) ?? {}), [this.pane]: next.id })
    queues().delete(old.id)
    this.ids.add(next.id)
    const host = this.p.terminal
    this.p = next
    this.conn = conn
    this.history = null
    // The new agent's first turn starts after the queue's last wait began: the queue waits for it.
    this.setQueue({ ...this.queue, waiting: 0 })
    this.models.next = {}
    this.composer.retarget(next.kind)
    if (this.pane) run('pane.rename', { pane: this.pane, name: tr('{agent} chat', { agent: NAMES[next.kind] ?? next.kind }) })
    run('terminal.kill', { terminal: host })
    old.forget()
  }

  /** Stops the turn in progress; what waits in the queue stays until the person sends again. */
  stop(cx) {
    this.setQueue(hold(this.queue))
    this.conn.send({ type: 'interrupt' })
    cx.notify()
  }

  /** `/model` and `/effort` open their picker, `/clear` starts a new session here; none goes to the agent as text. */
  command(text, cx) {
    const which = pickerFor(text)
    if (which) this.models.show(cx)
    else if (text.trim() === '/clear') this.submit({ text: '/clear', images: [], clear: true }, cx)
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
    this.models.sync(cx)
    const tools = [...this.models.render(t, chat.session, this.programs(program), this.p.on ?? null), ...this.permission.render(t, chat.session, this.models.handoff(chat.session)?.kind ?? null)]
    this.asks.sync(chat.items)
    const ctx = {
      cwd: this.p.cwd, on: this.p.on ?? null, session: chat.session, now: Date.now(), history: this.history, agent: agent.name,
      product: productOf(s.kind ?? this.p.kind), past: this.past, handing: this.handing,
    }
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

  /** How Herdr shows each family's program, for the model picker's tiles: the agent's own as its terminal
   * shows it, the others as Deck's New menu found them on that machine. */
  programs(own) {
    const known = shared('new-menu.agents')?.[this.p.on ?? ''] ?? []
    const out = {}
    for (const f of FAMILIES) {
      const a = Array.isArray(known) ? known.find((x) => x?.key === f.kind) : null
      if (a) out[f.kind] = a
    }
    if (own) out[this.conn.chat.session.kind ?? this.p.kind] = own
    return out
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
    const map = { ...(shared(PANES_KEY) ?? {}) }
    if (this.pane) delete map[this.pane]
    setShared(PANES_KEY, map)
    if (this.past.length) {
      setShared(HANDED, forgetChain(shared(HANDED), [...this.ids]))
      setShared(STAY_KEY, withoutChats(shared(STAY_KEY), [...this.ids]))
    }
    // Herdr dropped the split before it settled (launch.js): the launch splits again, and that pane
    // carries on with the agent.
    if (settling(shared(PENDING), this.p.id, Date.now())) return this.conn.tunnel?.close()
    // A chat switched to CLI Mode (convert.js), or whose agent ended, has no host terminal left to end.
    if (this.conn.hostAlive()) run('terminal.kill', { terminal: this.p.terminal })
    this.conn.forget()
    this.history?.forget()
    for (const x of this.past) x.history?.forget()
    pasts().delete(this.p.id)
    queues().delete(this.p.id)
    // The pictures this chat sent or meant to send, kept for its thumbnails, before and after handoffs.
    exec('rm', ['-rf', ...[...this.ids].map((id) => `${appHome()}/data/deck-chat/images/${id}`)]).catch(() => {})
  }
}
