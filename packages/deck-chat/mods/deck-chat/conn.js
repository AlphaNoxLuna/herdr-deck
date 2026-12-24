// The chat pane's line to its bridge (lib/protocol.js): reads the bridge's handshake file, connects
// over TCP, shows the token, says hello with the last event it has, and folds every event into the
// chat (lib/items.js). A dropped connection is tried again while the host terminal lives; the bridge
// replays what was missed. A bridge on another machine is reached through an ssh tunnel (tunnel.js),
// made afresh for every connection.
import net from 'net'
import { randomUUID } from 'crypto'
import { Buffer } from 'buffer'
import { readTextFile, terminals, machines } from 'herdr'
import { CONTROL, createLineReader } from './lib/protocol.js'
import { BridgeWriter } from './lib/writer.js'
import { emptyChat, reduce } from './lib/items.js'
import { chatHost } from './lib/modes.js'
import { fromHost } from './lib/host.js'
import { Tunnel } from './tunnel.js'

/** Chats by id, kept across reloads of the mod so a reloaded pane shows its chat at once and asks
 * the bridge only for what came after. */
const KEY = Symbol.for('herdr.deck-chat.chats')
const kept = () => (globalThis[KEY] ??= new Map())

/** How long a new chat's bridge may take to write its handshake file. */
const START_MS = 30_000
const RETRY_MS = [250, 500, 1000, 2000, 4000]

export class Connection {
  /** props: the chat pane's { id, hand, terminal, on }. */
  constructor(p) {
    this.origin = p
    this.id = p.id
    this.hand = p.hand
    const host = this.host()
    this.props = host ? fromHost(p, host) : p
    this.terminal = this.props.terminal
    this.otherPending = 0
    this.pending = 0
    /** The machine the bridge runs on (null: this computer), and the tunnel there. */
    this.machine = this.props.on ?? null
    this.tunnel = this.machine ? new Tunnel(this.id, this.machine) : null
    const k = kept().get(this.id)
    k?.owner?.detach()
    this.clientId = k?.clientId ?? randomUUID()
    this.wantsControl = k?.control ?? !this.props.mirror
    this.chat = k?.chat ?? emptyChat()
    this.bridge = k?.bridge ?? null
    /** starting (no bridge yet) | connecting | live (controller) | watching | legacy | lost (trying again) | ended | replaced | failed */
    this.state = 'starting'
    /** Why the last try to reach a bridge on another machine failed (ssh's words), or null. */
    this.problem = null
    this.sock = null
    /** Forgotten for good: the pane closed, or handed the chat to another agent. */
    this.gone = false
  }

  host() {
    return chatHost(this.id, terminals(), this.hand)
  }

  bind() {
    const host = this.host()
    if (!host) return !this.id.startsWith('c-')
    if (host.address === this.terminal && this.props !== this.origin) return true
    this.props = fromHost(this.origin, host)
    this.terminal = host.address
    this.machine = this.props.on
    this.wantsControl = kept().get(this.id)?.control ?? !this.props.mirror
    this.tunnel = this.machine ? new Tunnel(this.id, this.machine) : null
    return true
  }

  /** Whether the host terminal is still running; while its machine is out of reach, it may be. */
  hostAlive() {
    if (this.machine && machines().find((m) => m.name === this.machine)?.layout !== 'ready') return true
    return this.host()?.state === 'live'
  }

  /** Runs the connection for as long as the pane lives. `changed(cx)` after every batch of events. */
  start(cx, changed) {
    cx.spawn(async (cx) => {
      const began = Date.now()
      let tries = 0
      for (;;) {
        if (this.gone) return
        const hand = this.bind() ? await this.handshake() : null
        if (this.gone) return
        if (hand && this.props.mirror && !hand.shared && !this.legacyTakeover) {
          return this.stop(cx, changed, 'legacy')
        }
        if (!hand) {
          if (!this.hostAlive() && this.chat.seq && Date.now() - began > 2000) return this.stop(cx, changed, 'ended')
          if (!this.chat.seq && Date.now() - began > START_MS) return this.stop(cx, changed, 'failed')
          await cx.sleep(250)
          continue
        }
        this.state = this.chat.seq ? 'lost' : 'connecting'
        const how = await this.session(cx, hand, changed)
        if (this.gone) return
        if (how === 'replaced') return this.stop(cx, changed, 'replaced')
        if (how === 'live') tries = 0
        if (!this.hostAlive()) return this.stop(cx, changed, 'ended')
        this.state = 'lost'
        changed(cx)
        await cx.sleep(RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)])
      }
    })
  }

  stop(cx, changed, state) {
    this.state = state
    this.sock = null
    changed(cx)
  }

  async handshake() {
    try {
      const h = JSON.parse((await readTextFile(this.hand, { on: this.machine })) ?? 'null')
      if (!h?.port || !h?.token) return null
      if (h.terminal && h.terminal.split('/').pop() !== this.terminal.split('/').pop()) return null
      return h
    } catch {
      return null
    }
  }

  /** One connection, until it drops. Resolves 'live' if it got as far as the welcome, 'replaced' if
   * another copy of the pane took over, else 'failed'. */
  async session(cx, hand, changed) {
    let sock
    try {
      const port = this.tunnel ? await this.tunnel.open(hand.port) : hand.port
      if (this.gone) {
        await this.tunnel?.close()
        return 'failed'
      }
      sock = await net.connect('127.0.0.1', port)
      await sock.write(`${hand.token}\n`)
      await sock.write(JSON.stringify({ type: 'hello', shared: true, clientId: this.clientId, control: this.wantsControl, after: this.chat.seq, bridge: this.bridge }) + '\n')
    } catch (e) {
      try { sock?.close() } catch {}
      if (this.tunnel) this.problem = String(e?.message ?? e)
      await this.tunnel?.close()
      return 'failed'
    }
    if (this.gone) {
      sock.close()
      await this.tunnel?.close()
      return 'failed'
    }
    this.sock = sock
    this.writer = new BridgeWriter(sock)
    const lines = createLineReader((bytes) => Buffer.from(bytes).toString('utf8'))
    let how = 'failed'
    let last = Infinity
    let control = false
    for (;;) {
      let chunk
      try {
        chunk = await sock.read(65536)
      } catch {
        chunk = null
      }
      if (chunk === null || this.gone) break
      // A chunk of pings only (they keep an idle line from timing out) changes nothing to draw.
      let news = false
      for (const line of lines(chunk)) {
        let m
        try {
          m = JSON.parse(line)
        } catch {
          continue
        }
        if (m.type === 'ping') continue
        if (m.type === 'receipt') {
          this.writer.received(m)
          continue
        }
        news = true
        if (CONTROL.has(m.type)) {
          if (m.type === 'replaced') {
            how = 'replaced'
            this.state = 'replaced'
          }
          if (m.type === 'control') {
            control = Boolean(m.control)
            if (!control && this.state === 'live') {
              this.wantsControl = false
              this.state = 'watching'
              changed(cx)
            }
          }
          if (m.type === 'pending') this.otherPending = m.count
          if (m.type === 'welcome') {
            this.writer.receipts = m.receipts === true
            if (m.reset) this.chat = emptyChat()
            this.bridge = m.bridge
            control = m.control !== false
            last = m.last
            this.shared = m.receipts === true
            if (this.shared && this.pending) this.write({ type: 'pending', count: this.pending })
            this.problem = null
            how = 'live'
          }
          continue
        }
        this.chat = reduce(this.chat, m)
      }
      if (!news) continue
      if (how === 'live' && this.chat.seq >= last) {
        this.wantsControl = control
        this.state = control ? 'live' : 'watching'
        kept().set(this.id, { chat: this.chat, bridge: this.bridge, clientId: this.clientId, control, owner: this })
      }
      changed(cx)
    }
    if (!this.gone && how === 'live') {
      this.state = 'lost'
      changed(cx)
    }
    if (this.sock === sock) this.sock = null
    this.writer.close()
    await this.tunnel?.close()
    return how
  }

  notePending(count) {
    if (this.pending === count) return
    this.pending = count
    if (this.shared && this.sock) this.write({ type: 'pending', count })
  }

  /** Connection controls can be sent by a viewer too. */
  write(cmd) {
    return this.writer?.write(cmd) ?? Promise.resolve(false)
  }

  /** Sends an action that doesn't carry a draft, such as an approval or an interrupt. */
  send(cmd) {
    if (!this.writer?.sock || this.state !== 'live') return false
    this.write(cmd)
    return true
  }

  /** The caller holds the message until the bridge accepts it. */
  deliver(cmd, cx) {
    if (!this.writer?.sock || this.state !== 'live') return Promise.resolve(false)
    return this.writer.deliver(cmd, cx)
  }

  detach() {
    this.gone = true
    this.writer?.close()
    this.sock = null
    return this.tunnel?.close()
  }

  /** The pane is gone for good, or the chat went on with another agent: forget its chat, stop its tunnel. */
  forget() {
    this.detach()
    if (kept().get(this.id)?.owner === this) kept().delete(this.id)
    this.tunnel?.sweep()
  }
}
