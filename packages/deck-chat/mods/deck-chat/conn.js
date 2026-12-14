// The chat pane's line to its bridge (lib/protocol.js): reads the bridge's handshake file, connects
// over TCP, shows the token, says hello with the last event it has, and folds every event into the
// chat (lib/items.js). A dropped connection is tried again while the host terminal lives; the bridge
// replays what was missed. A bridge on another machine is reached through an ssh tunnel (tunnel.js),
// made afresh for every connection.
import net from 'net'
import { Buffer } from 'buffer'
import { readTextFile, terminals, machines } from 'herdr'
import { CONTROL, createLineReader } from './lib/protocol.js'
import { emptyChat, reduce } from './lib/items.js'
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
    this.id = p.id
    this.hand = p.hand
    this.terminal = p.terminal
    /** The machine the bridge runs on (null: this computer), and the tunnel there. */
    this.machine = p.on ?? null
    this.tunnel = this.machine ? new Tunnel(this.id, this.machine) : null
    const k = kept().get(this.id)
    this.chat = k?.chat ?? emptyChat()
    this.bridge = k?.bridge ?? null
    /** starting (no bridge yet) | connecting | live | lost (trying again) | ended | replaced | failed */
    this.state = 'starting'
    /** Why the last try to reach a bridge on another machine failed (ssh's words), or null. */
    this.problem = null
    this.sock = null
    /** Forgotten for good: the pane closed, or handed the chat to another agent. */
    this.gone = false
  }

  /** Whether the host terminal is still running; while its machine is out of reach, it may be. */
  hostAlive() {
    if (this.machine && machines().find((m) => m.name === this.machine)?.layout !== 'ready') return true
    const t = terminals().find((x) => x.address === this.terminal)
    return t ? t.state === 'live' : false
  }

  /** Runs the connection for as long as the pane lives. `changed(cx)` after every batch of events. */
  start(cx, changed) {
    cx.spawn(async (cx) => {
      const began = Date.now()
      let tries = 0
      for (;;) {
        if (this.gone) return
        const hand = await this.handshake()
        if (!hand) {
          if (!this.hostAlive() && Date.now() - began > 2000) return this.stop(cx, changed, this.chat.seq ? 'ended' : 'failed')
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
      return h?.port && h?.token ? h : null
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
      sock = await net.connect('127.0.0.1', port)
      await sock.write(`${hand.token}\n`)
      await sock.write(JSON.stringify({ type: 'hello', after: this.chat.seq, bridge: this.bridge }) + '\n')
    } catch (e) {
      if (this.tunnel) this.problem = String(e?.message ?? e)
      await this.tunnel?.close()
      return 'failed'
    }
    this.sock = sock
    const lines = createLineReader((bytes) => Buffer.from(bytes).toString('utf8'))
    let how = 'failed'
    for (;;) {
      let chunk
      try {
        chunk = await sock.read(65536)
      } catch {
        chunk = null
      }
      if (chunk === null) break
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
        news = true
        if (CONTROL.has(m.type)) {
          if (m.type === 'replaced') how = 'replaced'
          if (m.type === 'welcome') {
            if (m.reset) this.chat = emptyChat()
            this.bridge = m.bridge
            this.state = 'live'
            this.problem = null
            how = 'live'
          }
          continue
        }
        this.chat = reduce(this.chat, m)
      }
      if (!news) continue
      if (how !== 'replaced') kept().set(this.id, { chat: this.chat, bridge: this.bridge })
      changed(cx)
    }
    if (this.sock === sock) this.sock = null
    try {
      sock.close()
    } catch {}
    await this.tunnel?.close()
    return how
  }

  /** Sends a command to the bridge; false when there's no connection to send it on. */
  send(cmd) {
    if (!this.sock || this.state !== 'live') return false
    this.sock.write(JSON.stringify(cmd) + '\n').catch(() => {})
    return true
  }

  /** The pane is gone for good, or the chat went on with another agent: forget its chat, stop its tunnel. */
  forget() {
    this.gone = true
    kept().delete(this.id)
    this.tunnel?.sweep()
    try {
      this.sock?.close()
    } catch {}
    this.sock = null
  }
}
