// The bridge's side of the pane connection (lib/protocol.js): a TCP server on 127.0.0.1 that lets in
// only a connection whose first line is the token, numbers every event, keeps them all for replay,
// and streams them to every viewer. Only the controller can issue commands. Runs in the bridge under Node, never in Herdr.
import { createServer } from 'node:net'
import { randomBytes, timingSafeEqual } from 'node:crypto'

/** The token line may take this long and be this long; anything else is not our pane. */
const AUTH_MS = 5000
const AUTH_BYTES = 256
/** How often the pane hears a ping: Herdr's net socket gives up on a read that waits about 30 s. */
const PING_MS = 10_000

const sameToken = (a, b) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * token: what the first line must be. onCommand(cmd): each command after hello. log(text): what
 * happened to connections, for the host terminal. pingMs: how often the pane hears a ping.
 */
export function createBridgeServer({ token, onCommand, log = () => {}, pingMs = PING_MS }) {
  const id = randomBytes(6).toString('hex')
  /** Every event so far; events[i].seq === i + 1. */
  const events = []
  const viewers = new Map()
  const accepted = new Set()
  let controller = null
  let connected = false
  let inTurn = false
  let exited = false
  let heldMessage = false

  const send = (sock, obj) => {
    if (sock.writable) sock.write(JSON.stringify(obj) + '\n')
  }
  const pinging = setInterval(() => {
    for (const sock of viewers.keys()) send(sock, { type: 'ping' })
  }, pingMs)
  pinging.unref()

  function pending() {
    let total = 0
    for (const v of viewers.values()) total += v.count
    for (const [sock, v] of viewers) {
      if (v.shared) send(sock, { type: 'pending', count: total - v.count })
    }
  }

  function take(sock) {
    if (controller === sock) return
    if (controller) {
      if (viewers.get(controller).shared) send(controller, { type: 'control', control: false })
      else {
        send(controller, { type: 'replaced' })
        controller.destroySoon()
        viewers.delete(controller)
      }
    }
    controller = sock
  }

  function hello(sock, cmd) {
    if (viewers.has(sock)) return
    const shared = cmd.shared === true
    if (!shared && viewers.get(controller)?.shared) {
      send(sock, { type: 'replaced' })
      return sock.destroySoon()
    }
    const clientId = shared && typeof cmd.clientId === 'string' && cmd.clientId.length <= 64 ? cmd.clientId : null
    let control = cmd.control === true
    if (clientId) {
      for (const [previous, viewer] of viewers) {
        if (viewer.clientId !== clientId) continue
        control = controller === previous
        if (control) controller = null
        viewers.delete(previous)
        send(previous, { type: 'replaced' })
        previous.destroySoon()
        break
      }
    }
    viewers.set(sock, { shared, count: 0, clientId })
    if (!shared || (!controller && control)) take(sock)
    const reset = cmd.bridge !== id
    const after = !reset && Number.isSafeInteger(cmd.after) && cmd.after >= 0 && cmd.after <= events.length ? cmd.after : 0
    send(sock, { type: 'welcome', bridge: id, reset, last: events.length,
      ...(shared ? { control: controller === sock, receipts: true } : {}) })
    for (let i = after; i < events.length; i++) send(sock, events[i])
    if (shared) pending()
    connected = true
    log(`chat pane connected · replay from #${after + 1}`)
  }

  function command(sock, cmd) {
    const viewer = viewers.get(sock)
    if (!viewer) return
    if (viewer.shared && cmd.type === 'takeover') {
      take(sock)
      send(sock, { type: 'control', control: true })
      return
    }
    if (viewer.shared && cmd.type === 'pending') {
      if (Number.isSafeInteger(cmd.count) && cmd.count >= 0 && viewer.count !== cmd.count) {
        viewer.count = cmd.count
        pending()
      }
      return
    }
    const { requestId, ...action } = cmd
    const receipt = typeof requestId === 'string' && requestId.length > 0
    const duplicate = receipt && accepted.has(requestId)
    let ok = duplicate
    const startsTurn = action.type === 'send' || action.type === 'clear'
    const blocked = exited || (startsTurn && (inTurn || heldMessage))
    if (!ok && !blocked && controller === sock) {
      try {
        onCommand(action)
        ok = true
        if (receipt) accepted.add(requestId)
      } catch (e) {
        log(`chat command failed: ${e.message}`)
      }
    }
    if (receipt) send(sock, { type: 'receipt', id: requestId, ok, ...(duplicate ? { duplicate: true } : {}) })
  }

  const server = createServer((sock) => {
    sock.setNoDelay(true)
    let authed = false
    let buf = ''
    const timer = setTimeout(() => { if (!authed) sock.destroy() }, AUTH_MS)
    sock.setEncoding('utf8')
    sock.on('data', (chunk) => {
      buf += chunk
      if (!authed && buf.length > AUTH_BYTES && !buf.includes('\n')) return sock.destroy()
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        if (!authed) {
          if (!sameToken(line, token)) {
            log('refused a connection: wrong token')
            return sock.destroy()
          }
          authed = true
          clearTimeout(timer)
          continue
        }
        let cmd
        try {
          cmd = JSON.parse(line)
        } catch {
          continue
        }
        if (cmd?.type === 'hello') hello(sock, cmd)
        else if (cmd && typeof cmd.type === 'string') command(sock, cmd)
      }
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      clearTimeout(timer)
      if (controller === sock) controller = null
      const hadQueue = viewers.get(sock)?.count
      if (viewers.delete(sock)) log('chat pane disconnected')
      if (hadQueue) pending()
    })
  })

  return {
    id,
    /** Starts listening on a free port of 127.0.0.1; resolves with the port. */
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve(server.address().port))
    }),
    address: () => server.address(),
    /** Numbers and stamps an event, keeps it, and sends it to the pane if one is connected. */
    emit(event) {
      const e = { seq: events.length + 1, at: Date.now(), ...event }
      if (!e.parent) {
        if (e.type === 'turn_start') inTurn = true
        if (e.type === 'turn_end') inTurn = false
        if (e.type === 'exit') exited = true
        if (e.type === 'session' && 'unsentModelMessage' in e) heldMessage = Boolean(e.unsentModelMessage)
      }
      events.push(e)
      for (const sock of viewers.keys()) send(sock, e)
      return e
    },
    everConnected: () => connected,
    close() {
      clearInterval(pinging)
      for (const sock of viewers.keys()) sock.destroy()
      server.close()
    },
  }
}
