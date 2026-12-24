import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyQueue, route, enqueue, editing, edit, remove, hold, resume, sent, delivered, observe, due, take, commandFor, targetFor, restoreQueue } from '../mods/deck-chat/lib/queue.js'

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

test('a new submission after stopping cannot release the backlog', () => {
  let q = hold(enqueue(enqueue(emptyQueue(), msg('a')), msg('b')))
  assert.equal(due(q, { ready: true }), null)
  assert.equal(route(q, { ready: true }), 'queue')
  q = enqueue(q, msg('c'))
  assert.equal(due(q, { ready: true }), null)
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

test('a dropped connection ends the wait but never sends the rest on reconnect', () => {
  const q = observe(sent(enqueue(emptyQueue(), msg('a')), 2), { turns: 2, live: false })
  assert.equal(q.dispatchedAtTurn, null)
  assert.equal(due(observe(q, { turns: 2, live: true }), { ready: true }), null)
  assert.equal(take(q, 'a').msg.text, 'a')
})

test('rewriting a queued /clear loses the old command even if it came from a previous version', () => {
  const q = hold(enqueue(emptyQueue(), { ...msg('a', '/clear'), clear: true }))
  const next = take(edit(q, 'a', 'KEEP-319'), 'a').msg
  assert.equal(next.text, 'KEEP-319')
  assert.ok(!next.clear)
})

test('a queued message being edited blocks automatic and manual sends, including later messages', () => {
  const q = editing(enqueue(enqueue(emptyQueue(), msg('a', 'OLD')), msg('b')), 'a', 'NEW')
  assert.equal(due(q, { ready: true }), null)
  assert.equal(take(q, 'a'), null)
  assert.equal(take(q, 'b'), null)
  assert.equal(due(editing(q, null), { ready: true }).msg.text, 'OLD')
  assert.equal(due(edit(q, 'a', 'NEW'), { ready: true }).msg.text, 'NEW')
})

test('a late edit click on a row already sent cannot strand the queue', () => {
  const { queue } = take(enqueue(enqueue(emptyQueue(), msg('a')), msg('b')), 'a')
  assert.equal(due(editing(queue, 'a', 'stale'), { ready: true })?.msg.text, 'b')
})

for (const outcome of ['failed', 'interrupted']) {
  test(`a turn that ended ${outcome} pauses the queue before idle`, () => {
    const q = observe(enqueue(emptyQueue(), msg('a')), { turns: 4, live: true, outcome })
    assert.equal(due(q, { ready: true }), null)
    assert.equal(take(q, 'a').msg.text, 'a')
    const resumed = observe(resume(q), { turns: 4, live: true, outcome })
    assert.equal(due(resumed, { ready: true }).msg.text, 'a')
  })
}

test('a denial keeps the rest paused even when a single item is sent manually', () => {
  const q = hold(enqueue(enqueue(emptyQueue(), msg('a')), msg('b')), 'denied')
  const one = take(q, 'a')
  const sentOne = sent(one.queue, 1, one.msg)
  const idle = observe(delivered(sentOne, true), { turns: 2, live: true, outcome: 'ok' })
  assert.equal(due(idle, { ready: true }), null)
  assert.equal(due(resume(idle), { ready: true }).msg.text, 'b')
})

test('the saved text decides the wire command in both directions and edits get fresh receipt IDs', () => {
  const q = enqueue(emptyQueue(), msg('a', '/clear'))
  const first = take(q, 'a').msg
  assert.equal(commandFor(first, {}).type, 'clear')
  const saved = edit(q, 'a', 'KEEP-319')
  const sent = commandFor(take(saved, 'a').msg, {})
  assert.equal(sent.type, 'send')
  assert.equal(sent.text, 'KEEP-319')
  assert.notEqual(sent.requestId, commandFor(first, {}).requestId)
  const changed = edit(saved, 'a', ' /clear ')
  assert.equal(commandFor(take(changed, 'a').msg, {}).type, 'clear')
})

test('before acknowledgement even a whole turn cannot drain the next draft, and rejection restores both', () => {
  const start = sent(emptyQueue(), 4, msg('a'))
  const q = observe(enqueue(start, msg('b')), { turns: 5, live: true, outcome: 'ok' })
  assert.equal(due(q, { ready: true }), null)
  assert.equal(due(delivered(q, true), { ready: true }).msg.text, 'b')
  const rejected = delivered(q, false)
  assert.deepEqual(texts(rejected), ['a', 'b'])
  assert.equal(due(rejected, { ready: true }), null)
  assert.equal(take(rejected, 'a').msg.id, 'a')
  const retry = sent(take(rejected, 'a').queue, 5, msg('a'))
  const duplicate = delivered(retry, 'duplicate')
  assert.equal(due(duplicate, { ready: true }), null)
  assert.equal(due(resume(duplicate), { ready: true }).msg.text, 'b')
})

test('a reload keeps the unsaved edit and pending delivery without silently resending either', () => {
  const busy = editing(enqueue(sent(emptyQueue(), 2, msg('a')), msg('b')), 'b', 'new')
  const q = restoreQueue(busy)
  assert.deepEqual(texts(q), ['a', 'b'])
  assert.equal(q.editing.text, 'new')
  const saved = edit(q, 'b', q.editing.text)
  assert.equal(due(saved, { ready: true }), null)
  assert.equal(take(saved, 'b').msg.text, 'new')
  assert.equal(due(restoreQueue(enqueue(emptyQueue(), msg('a'))), { ready: true }), null)
})

test('each queued message keeps its selected model, effort and family, including after an edit', () => {
  const session = { kind: 'codex', model: 'QA-A', effort: 'high' }
  const target = targetFor(session, {})
  const q = edit(enqueue(emptyQueue(), { ...msg('a'), target }), 'a', 'changed')
  const out = commandFor(take(q, 'a').msg, { ...session, model: 'QA-B', effort: 'low' })
  assert.equal(out.model, 'QA-A')
  assert.equal(out.effort, 'high')
  const other = targetFor(session, { kind: 'claude', model: 'QA-C', effort: 'low' })
  assert.equal(other.kind, 'claude')
  const confirm = targetFor(session, { model: 'QA-A' })
  assert.equal(commandFor({ ...msg('a'), target: confirm }, session).model, 'QA-A')
})

test('picture commands use inline previews, except for a direct send on a legacy bridge', () => {
  const picture = { mediaType: 'image/png', data: 'payload', preview: 'thumbnail', ref: 'data/deck-chat/images/a/x' }
  const draft = { ...msg('a'), images: [picture] }
  assert.deepEqual(commandFor(draft, {}).images, [{ mediaType: 'image/png', data: 'payload', preview: 'thumbnail' }])
  assert.deepEqual(commandFor(draft, {}, { legacy: true }).images, [{ mediaType: 'image/png', data: 'payload', ref: picture.ref }])
})

test('a handoff waits for the first turn of the new bridge even when the previous chat had many turns', () => {
  const first = msg('handoff')
  const old = sent(enqueue(emptyQueue(), msg('other')), 23, first)
  const moved = sent({ ...old, completed: null }, 0, old.pending)
  const ready = { ready: true }
  const accepted = delivered(moved, true)
  assert.equal(due(accepted, ready), null)
  const next = observe(accepted, { turns: 1, live: true, outcome: 'ok' })
  assert.equal(due(next, ready).msg.text, 'other')
})
