import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLineReader, firstText, firstCommand } from '../mods/deck-chat/lib/protocol.js'

const utf8 = new TextEncoder()
const decode = (bytes) => new TextDecoder().decode(bytes)

test('lines come out whole however the bytes are cut, a character split across reads included', () => {
  const read = createLineReader(decode)
  const bytes = utf8.encode('{"a":"日本"}\n{"b":1}\n{"c"')
  const cut = 9 // inside the three bytes of 日
  assert.deepEqual(read(bytes.subarray(0, cut)), [])
  assert.deepEqual(read(bytes.subarray(cut)), ['{"a":"日本"}', '{"b":1}'])
  assert.deepEqual(read(utf8.encode(':2}\n')), ['{"c":2}'])
})

test('blank lines are skipped', () => {
  const read = createLineReader(decode)
  assert.deepEqual(read(utf8.encode('\n\nx\n\n')), ['x'])
})

// A chat that starts with a message (a Handoff Packet) gets it from a file the bridge reads at start.
// The file is written on the agent's machine in pieces, so its text is plain ASCII: a piece may end anywhere.
test('the first message is written as ASCII JSON and read back as the send it stands for', () => {
  const first = { text: 'Handoff 日本 😀\nUser message:\nGo', effort: 'high', images: [{ mediaType: 'image/png', data: 'AAAA', ref: '/x/a.png' }] }
  const text = firstText(first)
  assert.match(text, /^[\x20-\x7e]*$/)
  assert.deepEqual(firstCommand(text), { type: 'send', ...first })
  assert.deepEqual(firstCommand(firstText({ text: 'Hi' })), { type: 'send', text: 'Hi' })
})

test('a first message without words, or that isn’t JSON, sends nothing', () => {
  assert.equal(firstCommand(''), null)
  assert.equal(firstCommand('{"text":""}'), null)
  assert.equal(firstCommand('{"text":3}'), null)
  assert.equal(firstCommand('not json'), null)
  assert.deepEqual(firstCommand('{"text":"Hi","effort":4,"model":"m","images":"no","extra":1}'), { type: 'send', text: 'Hi', model: 'm' })
})
