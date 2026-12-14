import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyQueue, route, enqueue, edit, remove, hold, sent, observe, due, take } from '../mods/deck-chat/lib/queue.js'

const msg = (id, text = id) => ({ id, text, images: [] })
const texts = (q) => q.items.map((m) => m.text)

test('a message sent while the agent works waits; when the turn ends the oldest goes, one per turn', () => {
  let q = emptyQueue()
  assert.equal(route(q, { ready: false }), 'queue')
  q = enqueue(q, msg('a'))
  q = enqueue(q, msg('b'))
  assert.equal(due(q, { ready: false }), null)
  const first = due(q, { ready: true })
  assert.equal(first.msg.text, 'a')
  q = sent(first.queue, 3)
  assert.deepEqual(texts(q), ['b'])
  // Its turn hasn't started yet, so the agent still looks ready: nothing else goes.
  assert.equal(due(q, { ready: true }), null)
  q = observe(q, { turns: 4, live: true })
  assert.equal(due(q, { ready: false }), null)
  assert.equal(due(q, { ready: true }).msg.text, 'b')
})

test('a message typed while others wait goes behind them, even if the agent just became ready', () => {
  const q = enqueue(emptyQueue(), msg('a'))
  assert.equal(route(q, { ready: true }), 'queue')
  assert.equal(route(emptyQueue(), { ready: true }), 'send')
  assert.equal(route(sent(emptyQueue(), 1), { ready: true }), 'queue')
})

test('after a stop the queue is held until the person sends something, then the rest follow', () => {
  let q = hold(enqueue(enqueue(emptyQueue(), msg('a')), msg('b')))
  assert.equal(due(q, { ready: true }), null)
  assert.equal(route(q, { ready: true }), 'send')
  q = observe(sent(q, 7), { turns: 8, live: true })
  assert.equal(q.held, false)
  assert.equal(due(q, { ready: true }).msg.text, 'a')
})

test('send now takes the chosen message out of the queue', () => {
  const q = hold(enqueue(enqueue(emptyQueue(), msg('a')), msg('b')))
  const got = take(q, 'b')
  assert.equal(got.msg.text, 'b')
  assert.deepEqual(texts(got.queue), ['a'])
  assert.equal(take(q, 'nope'), null)
})

test('queued messages can be edited and removed', () => {
  let q = enqueue(enqueue(emptyQueue(), msg('a')), msg('b'))
  q = edit(q, 'a', 'a, said better')
  q = remove(q, 'b')
  assert.deepEqual(texts(q), ['a, said better'])
})

test('a dropped connection ends the wait for a turn that may never come', () => {
  const q = observe(sent(enqueue(emptyQueue(), msg('a')), 2), { turns: 2, live: false })
  assert.equal(due(q, { ready: true }).msg.text, 'a')
})
