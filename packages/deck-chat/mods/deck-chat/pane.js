// The chat pane: split beside its agent's host terminal and zoomed over it. It finds its own pane
// (props don't name it), keeps the line to the bridge (conn.js), draws the messages and the input box,
// and when the person closes it, ends the agent by killing the host terminal. A chat that took a
// session over also shows what the session said before (history.js).
//
// A model of another family staged in the picker hands the chat over with the next message, once the
// agent is done with its turn (the queue waits for that, approvals included): the message goes in a
// Handoff Packet (switch.js), a new agent of that family starts in this tab with it as its first
// message (launch.js startHost), the old one ends, and this pane goes on with the new one, the old
// conversation kept above, faded. Props never change, so the chats a pane handed off to are kept in
// shared deck.chat.handed (lib/switch.js followHandoffs).
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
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
import { handoffMessage } from './switch.js'
import { newChatPane, paneForHost, orphanedHost, isStarter, settling } from './lib/host.js'
import { OUTCOMES_KEY, PANES_KEY } from './lib/modes.js'
import { catalogsOf, FAMILIES, NAMES, productOf, handoffState } from './lib/models.js'
import { followHandoffs, handOn, forgetChain, withoutPacketLine } from './lib/switch.js'
import { restoreQueue, available, route, enqueue, editing, edit, remove, hold, resume, sent, delivered, observe, due, take, commandFor, targetFor } from './lib/queue.js'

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
    this.p = this.conn.props
    this.history = this.p.resume ? new History(this.p) : null
    this.past = this.pastOf(chain.past)
    /** The family the chat is being handed to now ({ kind, agent, model }), or null. */
    this.handing = null
    const send = (cmd) => {
      if (!this.writable() || !this.conn.send(cmd)) return false
      if (cmd.choice === 'deny') this.setQueue(hold(this.queue, 'denied'))
      return true
    }
    this.asks = new Asks({ send, answered: () => this.composer.focus() })
    this.subtasks = new Subtasks({ onBack: () => this.composer.focus() })
    this.messages = new Messages({ asks: this.asks, subtasks: this.subtasks })
    this.models = new ModelPicker({ onClose: () => {
      if (!this.models.handoff(this.conn.chat.session)) this.permission.choice.cancel()
      this.composer.focus()
    } })
    this.queue = restoreQueue(queues().get(this.p.id))
    this.conn.notePending(this.queue.items.length)
    this.composer = new Composer({
      chat: p.id,
      kind: this.p.kind,
      draft: this.queue.draft,
      onDraft: (draft) => this.setQueue({ ...this.queue, draft }),
      editDraft: this.queue.editing,
      onSend: (msg, cx) => this.submit(msg, cx),
      onPickModel: (cx) => this.models.show(cx),
      onStop: (cx) => this.stop(cx),
      queue: {
        send: (id, cx) => this.drain(cx, id),
        resume: (cx) => {
          if (!this.ready() || !available(this.queue)) return
          this.setQueue(resume(this.queue))
          this.drain(cx, this.queue.items[0]?.id)
        },
        editing: (id, text) => {
          this.setQueue(editing(this.queue, id, text))
          return this.queue.editing?.id === id
        },
        finish: (id, text, cx) => {
          this.setQueue(text === null ? editing(this.queue, null) : edit(this.queue, id, text))
          this.drain(cx)
        },
        remove: (id, cx) => { this.setQueue(remove(this.queue, id)); this.drain(cx); cx.notify() },
      },
    })
    this.permission = new PermissionPicker({ send, onClose: () => this.composer.focus() })
    this.pane = null
    this.dirty = false
    if (checking()) return
    this.composer.bindKeys(cx)
    this.findPane(cx)
    const top = this.history ?? this.past[0]?.history
    if (top && !top.pages().length) cx.timer.after(0, (cx) => top.load(cx))
    this.conn.start(cx, this.listen(this.conn))
    // Update the turn clock and catch up after the window was hidden.
    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false) return
      if (!this.pane && this.conn.state === 'watching') this.findPane(cx)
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
      if (this.p !== conn.props) {
        this.p = conn.props
        if (this.p.resume) this.history = new History(this.p)
      }
      if (!this.pane) this.findPane(cx)
      const outcome = conn.chat.outcome ?? null
      if (this.outcome !== outcome) {
        this.outcome = outcome
        this.reportOutcome(outcome)
      }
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
    const known = Object.keys(map).find((pane) => map[pane] === this.p.id)
    if (known) {
      this.pane = known
      this.tab = panes().find((p) => p.pane === known)?.tab
      return
    }
    const want = shared(PENDING)
    if (want?.id !== this.p.id) {
      const host = this.conn.host()
      if (!host) return
      const pane = paneForHost(panes(), host.address, map, this.p.id, this.p.starterPane)
      if (!pane) return
      this.pane = pane
      setShared(PANES_KEY, { ...map, [pane]: this.p.id })
      const all = panes()
      const own = all.find((p) => p.pane === pane)
      this.tab = own?.tab
      if (own && !own.zoomed && all.filter((p) => p.tab === own.tab && !isStarter(p, this.p.starterPane)).length === 2) {
        run('pane.zoom', { pane })
        if (all.some((p) => p.tab === own.tab && p.focused)) run('pane.focus', { pane })
      }
      return
    }
    let tries = 0
    const look = (cx) => {
      const pane = newChatPane(panes(), want.before, want.tab)
      if (!pane) {
        if (++tries < 120) cx.timer.after(16, look)
        return
      }
      this.pane = pane
      this.tab = want.tab ?? panes().find((p) => p.pane === pane)?.tab
      setShared(PANES_KEY, { ...shared(PANES_KEY), [pane]: this.p.id })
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

  reportOutcome(outcome) {
    const outcomes = { ...(shared(OUTCOMES_KEY) ?? {}) }
    if (outcome === 'interrupted' || outcome === 'failed') outcomes[this.p.id] = outcome
    else if (this.p.id in outcomes) delete outcomes[this.p.id]
    else return
    setShared(OUTCOMES_KEY, outcomes)
  }

  writable() {
    return !this.closed && !this.handing && this.conn.state === 'live' && !this.conn.chat.ended
  }

  blocked() {
    const { chat, state } = this.conn
    if (chat.ended || state === 'ended') return tr('Not sent · agent exited')
    if (this.handing) return tr('Handing off to {agent}…', { agent: this.handing.agent })
    if (state === 'watching' || state === 'replaced') return tr('Not sent · read-only')
    if (state === 'starting' || state === 'connecting') return tr('Connecting…')
    if (!this.writable()) return tr('Not sent · disconnected')
    if (chat.session.modelPending) return tr('Looking for its models…')
    if (this.models.needsPick(chat.session)) return tr('Choose a model before sending.')
    return null
  }

  ready() {
    const chat = this.conn.chat
    return !this.blocked() && !chat.turn && chat.status.state === 'idle'
  }

  setQueue(q) {
    if (this.closed) return
    this.queue = q
    queues().set(this.p.id, q)
    this.conn.notePending(q.items.length)
  }

  submit(msg, cx) {
    if (this.blocked()) return false
    const s = this.conn.chat.session
    const target = targetFor(s, this.models.handoff(s) ?? this.models.staged(s))
    const id = `q${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    const q = route(this.queue, { ready: this.ready() }) === 'send' ? resume(this.queue) : this.queue
    this.setQueue(enqueue(q, { ...msg, id, target, kind: s.kind ?? this.p.kind }))
    this.drain(cx)
    return true
  }

  drain(cx, id) {
    const { chat, state } = this.conn
    const q = observe(this.queue, { turns: chat.turns, outcome: chat.outcome, ended: chat.ended, live: state === 'live' })
    if (q !== this.queue) this.setQueue(q)
    if (!this.ready()) return
    const next = id ? take(q, id) : due(q, { ready: true })
    if (!next) return
    const { msg } = next
    const s = chat.session
    const target = msg.type === 'clear' ? { kind: msg.kind } : msg.target
    const away = target?.kind && target.kind !== (s.kind ?? this.p.kind)
    const picked = this.models.handoff(s)
    if (away && (!target.model || picked?.kind !== target.kind || picked.model !== target.model)) {
      this.setQueue(hold(q, 'target'))
      return cx.notify()
    }
    if (!id && target?.permissionMode && target.permissionMode !== s.permissionMode) {
      this.setQueue(hold(q, 'permission'))
      return cx.notify()
    }
    const permission = away && this.permission.forSend(s, target.kind, cx)
    if (away && !permission) {
      this.setQueue(hold(q, 'permission'))
      return cx.notify()
    }
    const conn = this.conn
    const command = commandFor(msg, s, { legacy: !away && conn.writer?.receipts === false })
    this.setQueue(sent(next.queue, chat.turns, msg))
    cx.spawn(async (cx) => {
      const accepted = this.writable() && this.conn === conn && (away
        ? await this.handoff(cx, command, { ...target, permission })
        : await conn.deliver(command, cx))
      if (this.closed || this.queue.pending !== msg) return
      this.setQueue(delivered(this.queue, accepted))
      this.drain(cx)
      cx.notify()
    })
    cx.notify()
  }

  async handoff(cx, command, to) {
    const agent = NAMES[to.kind] ?? to.kind
    const model = catalogsOf(this.conn.chat.session)[to.kind]?.find((m) => m.id === to.model)?.name ?? to.model
    this.handing = { kind: to.kind, agent, model }
    cx.notify()
    try {
      await this.handOver(cx, command, to)
      return true
    } catch (e) {
      notify({ title: tr('Couldn’t hand the chat to {agent}', { agent }), body: String(e?.message ?? e), level: 'error' })
      return false
    } finally {
      this.handing = null
      this.composer.focus()
    }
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
    const connected = () => !this.closed && old === this.conn && old.state === 'live' && !old.chat.ended
    if (!connected()) throw new Error(tr('Not sent · disconnected'))
    const started = await startHost(cx, { space, tab, kind: to.kind, model: to.model, cwd, mode: to.permission.mode })
    if (started.cli) {
      throw new Error(tr('Chat needs Node 22 or newer on {machine}; its login shell finds none.', { machine: this.p.on ?? tr('this computer') }))
    }
    const conn = new Connection(started.props)
    conn.start(cx, this.listen(conn))
    // The destination knows its machine's current settings. Never give it the packet on a mismatch.
    for (let waited = 0; waited < HANDOFF_MS; waited += 100) {
      if (!connected() || conn.state === 'failed' || conn.state === 'ended') break
      if (conn.state === 'live' && handoffState(conn.chat, to.permission) !== 'waiting') break
      await cx.sleep(100)
    }
    const state = handoffState(conn.chat, to.permission)
    if (!connected() || state !== 'ready' || !await conn.deliver({ type: 'send', ...first, requestId: msg.requestId }, cx)) {
      run('terminal.kill', { terminal: started.props.terminal })
      conn.forget()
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
    const host = old.host()?.address
    this.reportOutcome(null)
    this.p = next
    this.conn = conn
    this.history = null
    // The new agent's first turn starts after the queue's last wait began: the queue waits for it.
    this.setQueue(sent({ ...this.queue, completed: null }, 0, this.queue.pending))
    this.models.next = {}
    this.composer.retarget(next.kind)
    if (this.pane) run('pane.rename', { pane: this.pane, name: tr('{agent} chat', { agent: NAMES[next.kind] ?? next.kind }) })
    if (host) run('terminal.kill', { terminal: host })
    old.forget()
  }

  stop(cx) {
    if (!this.writable()) return
    this.setQueue(hold(this.queue))
    this.conn.send({ type: 'interrupt' })
    cx.notify()
  }

  render(cx) {
    const t = palette()
    const chat = this.conn.chat
    const blocked = this.blocked()
    const ready = this.ready() && available(this.queue)
    const working = this.writable() && Boolean(chat.turn || chat.status.state !== 'idle')
    const program = terminals().find((x) => x.address === this.p.terminal)?.program ?? null
    const s = chat.session
    const agent = { name: NAMES[s.kind ?? this.p.kind] ?? 'Claude', images: s.images === true, commands: s.commands ?? [], cwd: s.cwd ?? this.p.cwd, machine: this.p.on ?? null }
    this.models.sync(cx)
    const retryCatalog = this.writable() ? (kind) => this.conn.send({ type: 'refresh_catalogs', kind }) : null
    const tools = [...this.models.render(t, chat.session, this.programs(program), this.p.on ?? null, retryCatalog), ...this.permission.render(t, chat.session, this.models.handoff(chat.session)?.kind ?? null)]
    this.asks.sync(chat.items, this.writable())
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
        ...this.ownership(t),
        ...(this.writable() ? this.models.warning(t, s, (cmd) => this.conn.send(cmd)) : []),
        this.composer.render(t, { ready, working, blocked, agent, queue: this.queue, tools }, cx),
      ])
  }

  ownership(t) {
    const conn = this.conn
    if (conn.chat.ended) return []
    const legacy = conn.state === 'legacy'
    const watching = conn.state === 'watching'
    const count = conn.otherPending
    if (!watching && !legacy && !count && conn.state !== 'failed') return []
    const line = h_flex().w_full().max_w(780).mx_auto().gap(8).px(12).py(6).items_center()
      .text_size(12).text_color(t.muted).bg(t.panel2).rounded(8)
    if (watching || legacy) line.child(div().flex_1().child(legacy
      ? tr('Older bridge. Taking control disconnects the other window.')
      : tr('Viewing only. Drafts and queued messages stay on their device.')))
    if (count) line.child(div().text_color(t.warn).child(tr('{n} queued elsewhere', { n: count })))
    if (watching || legacy || conn.state === 'failed') {
      line.child(div().id('chat-control').px(10).py(4).rounded(6).bg(t.accent).text_color(t.accent_foreground)
        .cursor_pointer().child(watching || legacy ? tr('Take control') : tr('Reconnect'))
        .on_click((_e, cx) => {
          if (conn !== this.conn) return
          if (conn.state === 'watching') conn.write({ type: 'takeover' })
          else if (conn.state === 'legacy' || conn.state === 'failed') {
            conn.legacyTakeover = conn.state === 'legacy'
            conn.state = 'starting'
            conn.start(cx, this.listen(conn))
            cx.notify()
          }
        }))
    }
    return [line]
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

  key(e, working, cx) {
    if (e.key === 'escape' && this.subtasks.path.length) {
      cx.stop_propagation()
      return this.subtasks.back(cx)
    }
    if (e.key === 'escape' && working) {
      cx.stop_propagation()
      return this.stop(cx)
    }
  }

  async close(cx) {
    this.closed = true
    // close() runs both when this pane closes and when the app quits. Only a closed pane is gone
    // from panes() a moment later; then the agent ends with it. A tunnel to another machine goes
    // either way: the pane makes a new one when it comes back.
    await cx.sleep(0)
    const all = panes()
    if (!this.pane || all.some((x) => x.pane === this.pane)) return this.conn.detach()
    if (this.p.on && !all.some((x) => x.tab === this.tab) && !this.conn.host()) return this.conn.detach()
    this.messages.release()
    this.subtasks.release()
    const map = { ...(shared(PANES_KEY) ?? {}) }
    if (this.pane) delete map[this.pane]
    setShared(PANES_KEY, map)
    if (this.past.length) setShared(HANDED, forgetChain(shared(HANDED), [...this.ids]))
    // Herdr dropped the split before it settled (launch.js): the launch splits again, and that pane
    // carries on with the agent.
    if (settling(shared(PENDING), this.p.id, Date.now())) return this.conn.detach()
    const host = this.conn.host()
    if (host?.state === 'live' && host.address === this.p.terminal && orphanedHost(all, this.tab, host.address)) {
      run('terminal.kill', { terminal: host.address })
    }
    this.reportOutcome(null)
    this.conn.forget()
    this.history?.forget()
    for (const x of this.past) x.history?.forget()
    pasts().delete(this.p.id)
    queues().delete(this.p.id)
    // The pictures this chat sent or meant to send, kept for its thumbnails, before and after handoffs.
    const folders = [...this.ids].filter((id) => /^[a-zA-Z0-9_-]+$/.test(id)).map((id) => `${appHome()}/data/deck-chat/images/${id}`)
    if (folders.length) exec('rm', ['-rf', ...folders]).catch(() => {})
  }
}
