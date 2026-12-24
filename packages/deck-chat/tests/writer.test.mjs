import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BridgeWriter } from '../mods/deck-chat/lib/writer.js'

/** The host limits a single write, and encodes its string as UTF-8 independently. */
function socket() {
  const parts = []
  let writing = false
  return {
    write(text) {
      if (writing || Buffer.byteLength(text) >= 1024 * 1024) throw new Error('write refused')
      writing = true
      parts.push(Buffer.from(text))
      return Promise.resolve().then(() => { writing = false })
    },
    lines: () => Buffer.concat(parts).toString().split('\n').slice(0, -1).map(JSON.parse),
    close() { this.closed = true },
  }
}

test('the bridge gets whole, ordered messages across the write limit, including Chinese and emoji', async () => {
  const sock = socket()
  const w = new BridgeWriter(sock)
  const picture = (n) => ({ mediaType: 'image/png', data: Buffer.alloc(n, 1).toString('base64') })
  const cmds = [
    { type: 'send', text: '1', images: [picture(786000)] },
    { type: 'send', text: '1', images: [picture(786500)] },
    { type: 'interrupt' },
    { type: 'send', text: '一行\n📦'.repeat(250000), images: [picture(400000), picture(400000)] },
    { type: 'send', text: '图', images: [picture(1491744)] },
  ]
  assert.ok((await Promise.all(cmds.map((cmd) => w.write(cmd)))).every(Boolean))
  assert.deepEqual(sock.lines(), cmds)
})

test('a failed write closes that stream, so another command cannot complete the broken frame', async () => {
  for (const fail of [() => { throw Error('sync') }, () => Promise.reject(Error('async'))]) {
    const sock = socket()
    let writes = 0
    sock.write = () => ++writes === 2 ? fail() : Promise.resolve()
    const w = new BridgeWriter(sock)
    const result = await Promise.all([w.write({ text: 'x'.repeat(1048576) }), w.write({ type: 'interrupt' })])
    assert.deepEqual(result, [false, false])
    assert.equal(writes, 2)
    assert.equal(sock.closed, true)
  }
})

test('a delivery waits for its own receipt, fails on rejection, disconnect or timeout, and supports older bridges', async () => {
  const sock = socket()
  const w = new BridgeWriter(sock)
  let expire
  const cx = { timer: { after(_ms, cb) { expire = cb; return { cancel() {} } } } }
  const cmd = { type: 'send', text: 'hi' }
  assert.equal(await w.deliver(cmd, cx), true)
  assert.deepEqual(sock.lines()[0], cmd)
  w.receipts = true
  for (const ok of [false, true]) {
    const delivered = w.deliver(cmd, cx)
    await new Promise(setImmediate)
    const id = sock.lines().at(-1).requestId
    assert.equal(typeof id, 'string')
    w.received({ id: 'not-this-one', ok: !ok })
    w.received({ id, ok })
    assert.equal(await delivered, ok)
  }
  const retry = w.deliver({ ...cmd, requestId: 'same-as-before' }, cx)
  await new Promise(setImmediate)
  assert.equal(sock.lines().at(-1).requestId, 'same-as-before')
  w.received({ id: 'same-as-before', ok: true, duplicate: true })
  assert.equal(await retry, 'duplicate')
  const missed = w.deliver(cmd, cx)
  await new Promise(setImmediate)
  expire()
  assert.equal(await missed, false)
  const other = new BridgeWriter(socket())
  other.receipts = true
  const interrupted = other.deliver(cmd, cx)
  other.close()
  assert.equal(await interrupted, false)
})
