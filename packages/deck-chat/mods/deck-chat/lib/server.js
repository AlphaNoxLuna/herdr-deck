// The bridge's side of the pane connection (lib/protocol.js): a TCP server on 127.0.0.1 that lets in
// only a connection whose first line is the token, numbers every event, keeps them all for replay,
// and sends them to the pane that connected last. Runs in the bridge under Node, never in Herdr.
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
  /** The connection that said hello last, the one events go to. */
  let live = null
  let connected = false

  const send = (sock, obj) => {
    if (!sock.destroyed) sock.write(JSON.stringify(obj) + '\n')
  }
  const pinging = setInterval(() => { if (live) send(live, { type: 'ping' }) }, pingMs)
  pinging.unref()

  function hello(sock, cmd) {
    if (live && live !== sock) {
      send(live, { type: 'replaced' })
      live.end()
    }
    const reset = cmd.bridge !== id
    const after = reset ? 0 : Math.max(0, Math.min(events.length, Number(cmd.after) || 0))
    send(sock, { type: 'welcome', bridge: id, reset, last: events.length })
    for (let i = after; i < events.length; i++) send(sock, events[i])
    live = sock
    connected = true
    log(`chat pane connected · replay from #${after + 1}`)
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
        else if (live === sock) onCommand(cmd)
      }
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      clearTimeout(timer)
      if (live === sock) {
        live = null
        log('chat pane disconnected')
      }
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
      events.push(e)
      if (live) send(live, e)
      return e
    },
    everConnected: () => connected,
    close() {
      clearInterval(pinging)
      live?.destroy()
      server.close()
    },
  }
}
