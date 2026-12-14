import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'

const fold = (events, chat = emptyChat()) => events.reduce(reduce, chat)
const n = (events, from = 1) => events.map((e, i) => ({ seq: from + i, at: 1000 + i, ...e }))

const TURN = n([
  { type: 'session', kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1' },
  { type: 'status', state: 'idle' },
  { type: 'turn_start' },
  { type: 'user', id: 'you-1', text: 'Say hi' },
  { type: 'status', state: 'working' },
  { type: 'session', model: 'claude-haiku-5-5', permissionMode: 'default' },
  { type: 'text_start', id: 'm1:0' },
  { type: 'text_delta', id: 'm1:0', text: 'Hi' },
  { type: 'text_delta', id: 'm1:0', text: ' there' },
])

test('a message and the answer streaming back become a user item and a growing text item', () => {
  const chat = fold(TURN)
  assert.deepEqual(chat.items, [
    { t: 'user', id: 'you-1', text: 'Say hi' },
    { t: 'text', id: 'm1:0', md: 'Hi there', streaming: true },
  ])
  assert.equal(chat.status.state, 'working')
  assert.equal(chat.turn.since, 1002)
  assert.deepEqual(chat.session, { kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1', model: 'claude-haiku-5-5', permissionMode: 'default' })
  assert.equal(chat.seq, 9)
})

test('the block and the turn end: the text stops streaming and the chat is idle', () => {
  const chat = fold(n([{ type: 'text_end', id: 'm1:0' }, { type: 'turn_end', ok: true, costUsd: 0.01 }, { type: 'status', state: 'idle' }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'text', id: 'm1:0', md: 'Hi there', streaming: false })
  assert.equal(chat.turn, null)
  assert.equal(chat.status.state, 'idle')
})

test('events already folded in are skipped, so a replay that overlaps changes nothing', () => {
  const once = fold(TURN)
  assert.deepEqual(fold(TURN, once), once)
})

test('a failed turn leaves the agent’s words as a status line', () => {
  const chat = fold(n([{ type: 'turn_end', ok: false, error: 'Reached max turns' }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'status', id: 'end-10', text: 'Reached max turns' })
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
})

test('the CLI exiting marks the chat ended, with how and why', () => {
  const chat = fold(n([{ type: 'exit', code: 1, signal: null, stderr: 'boom' }], 10), fold(TURN))
  assert.deepEqual(chat.ended, { code: 1, signal: null, stderr: 'boom' })
  assert.equal(chat.turn, null)
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
})

test('folding never changes the chat it was given', () => {
  const before = fold(TURN)
  const copy = structuredClone(before)
  fold(n([{ type: 'text_delta', id: 'm1:0', text: '!' }, { type: 'user', id: 'you-2', text: 'more' }], 10), before)
  assert.deepEqual(before, copy)
})

test('a stopped turn leaves an interrupted mark, and a tool still running then counts as failed', () => {
  const running = { ...fold(TURN), items: [...fold(TURN).items, { t: 'tool', id: 'toolu_1', status: 'running', name: 'Bash' }] }
  const chat = fold(n([{ type: 'turn_end', ok: false, interrupted: true }, { type: 'status', state: 'idle' }], 10), running)
  assert.deepEqual(chat.items.slice(-2), [
    { t: 'tool', id: 'toolu_1', status: 'err', name: 'Bash' },
    { t: 'status', id: 'end-10', interrupted: true },
  ])
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
  assert.equal(chat.turn, null)
})

test('the chat counts the turns that started, so the pane can tell its message was taken', () => {
  assert.equal(emptyChat().turns, 0)
  const once = fold(TURN)
  assert.equal(once.turns, 1)
  assert.equal(fold(TURN, once).turns, 1)
  assert.equal(fold(n([{ type: 'turn_end', ok: true }, { type: 'turn_start' }], 10), once).turns, 2)
})

test('a cleared context becomes a divider in the conversation, which carries on below it', () => {
  const chat = fold(n([{ type: 'turn_start' }, { type: 'boundary', kind: 'clear' }, { type: 'session', sessionId: 'S2' }, { type: 'turn_end', ok: true }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'divider', id: 'boundary-11', kind: 'clear' })
  assert.equal(chat.session.sessionId, 'S2')
})

test('a message with pictures keeps which pictures, for the thumbnails', () => {
  const chat = fold(n([{ type: 'user', id: 'you-1', text: 'this?', images: [{ mediaType: 'image/png', ref: 'data/deck-chat/images/c1/1.png' }] }]))
  assert.deepEqual(chat.items, [{ t: 'user', id: 'you-1', text: 'this?', images: [{ mediaType: 'image/png', ref: 'data/deck-chat/images/c1/1.png' }] }])
})

test('a turn opens with a line naming the model and effort that answer it, by the name the CLI lists', () => {
  const chat = fold(n([
    { type: 'session', kind: 'claude', models: [{ id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: ['low', 'high'] }] },
    { type: 'turn_start' },
    { type: 'user', id: 'you-1', text: 'hi' },
    { type: 'meta', model: 'claude-haiku-5-5', effort: 'low' },
    { type: 'turn_end', ok: true },
    { type: 'turn_start' },
    { type: 'user', id: 'you-2', text: 'again' },
    { type: 'meta', model: 'claude-haiku-4-5-20251001', effort: null },
  ]))
  assert.deepEqual(chat.items.filter((x) => x.t === 'meta'), [
    { t: 'meta', id: 'meta-4', model: 'Haiku 5.5', effort: 'low' },
    { t: 'meta', id: 'meta-8', model: 'claude-haiku-4-5-20251001', effort: null },
  ])
  assert.deepEqual(chat.items.map((x) => x.t), ['user', 'meta', 'user', 'meta'])
})
