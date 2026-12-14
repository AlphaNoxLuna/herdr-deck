import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLineReader } from '../mods/deck-chat/lib/protocol.js'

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
