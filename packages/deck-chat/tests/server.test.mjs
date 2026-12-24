import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { once } from 'node:events'
import { createBridgeServer } from '../mods/deck-chat/lib/server.js'

/** A pane-side connection that records every line the bridge sends. */
async function client(port) {
  const sock = connect(port, '127.0.0.1')
  await once(sock, 'connect')
  const c = { sock, lines: [], closed: false, buf: '' }
  sock.setEncoding('utf8')
  sock.on('data', (d) => {
    c.buf += d
    let i
    while ((i = c.buf.indexOf('\n')) >= 0) {
      c.lines.push(JSON.parse(c.buf.slice(0, i)))
      c.buf = c.buf.slice(i + 1)
    }
  })
  sock.on('close', () => { c.closed = true })
  c.send = (x) => sock.write((typeof x === 'string' ? x : JSON.stringify(x)) + '\n')
  c.until = async (fn) => {
    for (let i = 0; i < 200 && !fn(c); i++) await new Promise((r) => setTimeout(r, 5))
    assert.ok(fn(c), `waited: ${JSON.stringify(c.lines)} closed=${c.closed}`)
  }
  return c
}

async function bridge(t, opts = {}) {
  const commands = []
  const server = createBridgeServer({ token: 'tok-123', onCommand: (cmd) => commands.push(cmd), ...opts })
  const port = await server.listen()
  t.after(() => server.close())
  return { server, port, commands }
}

test('the bridge listens on 127.0.0.1 only, on a port of its own', async (t) => {
  const { server, port } = await bridge(t)
  assert.equal(server.address().address, '127.0.0.1')
  assert.ok(port > 0)
})

test('a connection whose first line is not the token is closed without a word', async (t) => {
  const { server, port, commands } = await bridge(t)
  server.emit({ type: 'user', id: 'u1', text: 'secret work' })
  const c = await client(port)
  // A close with unread bytes can produce a TCP reset on macOS.
  c.sock.on('error', (e) => assert.equal(e.code, 'ECONNRESET'))
  c.send('tok-12')
  c.send({ type: 'hello', after: 0, bridge: null })
  c.send({ type: 'send', text: 'x' })
  await c.until((c) => c.closed)
  assert.deepEqual(c.lines, [])
  assert.deepEqual(commands, [])
})

test('with the token, hello gets a welcome, then every event so far in order, then new ones as they come', async (t) => {
  const { server, port } = await bridge(t)
  server.emit({ type: 'status', state: 'idle' })
  server.emit({ type: 'user', id: 'u1', text: 'hi' })
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 0, bridge: null })
  await c.until((c) => c.lines.length === 3)
  assert.deepEqual(c.lines[0], { type: 'welcome', bridge: server.id, reset: true, last: 2 })
  assert.deepEqual(c.lines.slice(1).map((e) => [e.seq, e.type]), [[1, 'status'], [2, 'user']])
  assert.equal(typeof c.lines[1].at, 'number')
  server.emit({ type: 'text_start', id: 'm:0' })
  await c.until((c) => c.lines.length === 4)
  assert.deepEqual([c.lines[3].seq, c.lines[3].type], [3, 'text_start'])
})

test('reconnecting to the same bridge replays only what came after the last event the pane has', async (t) => {
  const { server, port } = await bridge(t)
  for (let i = 1; i <= 4; i++) server.emit({ type: 'text_delta', id: 'm:0', text: String(i) })
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 2, bridge: server.id })
  await c.until((c) => c.lines.length === 3)
  assert.deepEqual(c.lines[0], { type: 'welcome', bridge: server.id, reset: false, last: 4 })
  assert.deepEqual(c.lines.slice(1).map((e) => e.text), ['3', '4'])
})

test('a pane that knew another bridge (one that ended) gets everything from the start', async (t) => {
  const { server, port } = await bridge(t)
  server.emit({ type: 'user', id: 'u1', text: 'a' })
  server.emit({ type: 'user', id: 'u2', text: 'b' })
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 2, bridge: 'an-older-bridge' })
  await c.until((c) => c.lines.length === 3)
  assert.equal(c.lines[0].reset, true)
  assert.deepEqual(c.lines.slice(1).map((e) => e.seq), [1, 2])
})

test('commands after hello reach the bridge', async (t) => {
  const { port, commands } = await bridge(t)
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 0, bridge: null })
  c.send({ type: 'send', text: 'do it' })
  await c.until(() => commands.length === 1)
  assert.deepEqual(commands, [{ type: 'send', text: 'do it' }])
})

test('a new copy of the pane takes over: the old connection is told it was replaced and closed', async (t) => {
  const { server, port } = await bridge(t)
  const old = await client(port)
  old.send('tok-123')
  old.send({ type: 'hello', after: 0, bridge: null })
  await old.until((c) => c.lines.length === 1)
  const now = await client(port)
  now.send('tok-123')
  now.send({ type: 'hello', after: 0, bridge: null })
  await old.until((c) => c.closed)
  assert.deepEqual(old.lines.at(-1), { type: 'replaced' })
  server.emit({ type: 'status', state: 'working' })
  await now.until((c) => c.lines.some((e) => e.type === 'status'))
  assert.ok(!old.lines.some((e) => e.type === 'status'))
})

test('the bridge can tell whether a pane ever connected', async (t) => {
  const { server, port } = await bridge(t)
  assert.equal(server.everConnected(), false)
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 0, bridge: null })
  await c.until((c) => c.lines.length === 1)
  assert.equal(server.everConnected(), true)
})

// Herdr's net socket gives up on a read that waits about 30 s, so an idle chat would drop and
// reconnect every half minute (on another machine, through a new ssh tunnel each time).
test('the pane that said hello hears a ping while nothing else happens, and pings are not events', async (t) => {
  const { server, port } = await bridge(t, { pingMs: 30 })
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', after: 0, bridge: null })
  await c.until((c) => c.lines.filter((l) => l.type === 'ping').length >= 2)
  assert.deepEqual(c.lines.find((l) => l.type === 'ping'), { type: 'ping' })
  assert.equal(server.emit({ type: 'status', state: 'idle' }).seq, 1)
})

async function viewer(port, control = true, clientId) {
  const c = await client(port)
  c.send('tok-123')
  c.send({ type: 'hello', shared: true, control, clientId, after: 0, bridge: null })
  await c.until((v) => v.lines.some((e) => e.type === 'welcome'))
  return c
}

test('mirroring a chat leaves its writer in control, streams to both, and requires explicit takeover', async (t) => {
  const { server, port, commands } = await bridge(t)
  const a = await viewer(port)
  const b = await viewer(port)
  assert.equal(a.lines[0].control, true)
  assert.equal(b.lines[0].control, false)
  a.send({ type: 'send', requestId: '1', text: 'first' })
  await a.until((c) => c.lines.some((e) => e.type === 'receipt' && e.id === '1' && e.ok))
  b.send({ type: 'interrupt' })
  b.send({ type: 'send', requestId: '2', text: 'not authorized' })
  await b.until((c) => c.lines.some((e) => e.type === 'receipt' && e.id === '2' && !e.ok))
  b.send({ type: 'takeover' })
  await a.until((c) => c.lines.some((e) => e.type === 'control' && !e.control))
  await b.until((c) => c.lines.some((e) => e.type === 'control' && e.control))
  a.send({ type: 'clear', requestId: '3' })
  await a.until((c) => c.lines.some((e) => e.type === 'receipt' && !e.ok))
  b.send({ type: 'answer', id: 'q', choice: 'deny', requestId: '4' })
  await b.until((c) => c.lines.some((e) => e.type === 'receipt' && e.id === '4' && e.ok))
  server.emit({ type: 'user', id: 'msg', text: 'shared' })
  for (const c of [a, b]) await c.until((v) => v.lines.some((e) => e.type === 'user' && e.seq === 1))
  assert.deepEqual(commands, [{ type: 'send', text: 'first' }, { type: 'answer', id: 'q', choice: 'deny' }])
})

test('a passive mirror cannot become writer first or take over implicitly when a writer drops', async (t) => {
  const { port, commands } = await bridge(t)
  const b = await viewer(port, false)
  assert.equal(b.lines[0].control, false)
  const a = await viewer(port)
  assert.equal(a.lines[0].control, true)
  a.send({ type: 'pending', count: 2 })
  await b.until((v) => v.lines.some((e) => e.type === 'pending' && e.count === 2))
  a.sock.destroy()
  await b.until((v) => v.lines.at(-1)?.type === 'pending' && v.lines.at(-1).count === 0)
  b.send({ type: 'send', text: 'stale', requestId: 'old' })
  await b.until((v) => v.lines.at(-1)?.type === 'receipt')
  assert.equal(b.lines.at(-1).ok, false)
  assert.deepEqual(commands, [])
})

test('a stale hello cannot evict a shared controller and a retry cannot repeat a command', async (t) => {
  const { port, commands } = await bridge(t)
  const a = await viewer(port)
  const legacy = await client(port)
  legacy.send('tok-123')
  legacy.send({ type: 'hello', after: 0, bridge: null })
  await legacy.until((c) => c.closed)
  for (const id of ['x','x']) a.send({ type: 'clear', requestId: id })
  await a.until((v) => v.lines.filter((m) => m.type === 'receipt' && m.ok).length === 2)
  assert.equal(a.lines.at(-1).duplicate, true)
  assert.deepEqual(commands, [{ type: 'clear' }])
})

test('a takeover racing with a turn, a held model message or an exit never acknowledges an ignored send', async (t) => {
  const { server, port, commands } = await bridge(t)
  const a = await viewer(port)
  const b = await viewer(port, false)
  const results = async (c, cmd, n) => {
    c.send(cmd)
    const receipts = () => c.lines.filter((x) => x.type === 'receipt')
    await c.until(() => receipts().length === n)
    return receipts().at(-1).ok
  }
  assert.equal(await results(a, { type: 'send', requestId: 'one', text: 'original' }, 1), true)
  server.emit({ type: 'turn_start' })
  server.emit({ type: 'turn_end', parent: 'child', ok: true })
  b.send({ type: 'takeover' })
  const stale = { type: 'send', requestId: 'two', text: 'keep this' }
  assert.equal(await results(b, stale, 1), false)
  assert.equal(await results(b, { type: 'clear', requestId: 'three' }, 2), false)
  server.emit({ type: 'session', unsentModelMessage: 'unsent' })
  server.emit({ type: 'turn_end', ok: false })
  assert.equal(await results(b, stale, 3), false)
  server.emit({ type: 'session', unsentModelMessage: null })
  assert.equal(await results(b, stale, 4), true)
  server.emit({ type: 'exit', code: 1 })
  assert.equal(await results(b, { type: 'clear', requestId: 'four' }, 5), false)
  assert.deepEqual(commands.map((c) => c.text), ['original', 'keep this'])
})

test('a hot reload retires the same client socket without taking another device’s control or counting stale drafts', async (t) => {
  const { port, commands } = await bridge(t)
  const original = await viewer(port, true, 'desktop')
  const remote = await viewer(port, false, 'laptop')
  original.send({ type: 'pending', count: 3 })
  await remote.until((v) => v.lines.at(-1)?.count === 3)
  const next = await viewer(port, true, 'desktop')
  assert.equal(next.lines[0].control, true)
  await original.until((v) => v.closed && v.lines.at(-1)?.type === 'replaced')
  await remote.until((v) => v.lines.at(-1)?.count === 0)
  next.send({ type: 'pending', count: 3 })
  await remote.until((v) => v.lines.at(-1)?.count === 3)
  remote.send({ type: 'takeover' })
  await next.until((v) => v.lines.at(-1)?.control === false)
  const again = await viewer(port, true, 'desktop')
  assert.equal(again.lines[0].control, false)
  again.send({ type: 'clear', requestId: 'blocked' })
  await again.until((v) => v.lines.at(-1)?.ok === false)
  assert.deepEqual(commands, [])
  assert.equal(remote.closed, false)
})
