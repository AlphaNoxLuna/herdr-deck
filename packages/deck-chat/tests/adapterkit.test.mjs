import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionTeller, waitList, lastWords, userEcho, STDERR_KEEP } from '../mods/deck-chat/lib/adapterkit.js'

test('the pane hears only the session fields that changed, unknown ones left out', () => {
  const said = []
  const { session, tell } = sessionTeller({ emit: (e) => said.push(e) })
  tell({ model: 'm1', effort: undefined, models: [{ id: 'm1' }] })
  tell({ model: 'm1', models: [{ id: 'm1' }] })
  tell({ model: 'm2', permissionMode: 'default' })
  assert.deepEqual(said, [
    { type: 'session', model: 'm1', models: [{ id: 'm1' }] },
    { type: 'session', model: 'm2', permissionMode: 'default' },
  ])
  assert.equal(session.model, 'm2')
})

test('a request waits for its answer by id: a result or an error, once; the CLI ending fails the rest', async () => {
  const w = waitList()
  const a = w.wait(1)
  const b = w.wait('deck-2')
  const c = w.wait(3)
  assert.equal(w.settle(1, null, { ok: true }), true)
  assert.equal(w.settle(1, null, 'again'), false)
  assert.equal(w.settle(9, null, null), false)
  w.settle('deck-2', new Error('refused'))
  w.failAll(new Error('gone'))
  assert.deepEqual(await a, { ok: true })
  await assert.rejects(b, /refused/)
  await assert.rejects(c, /gone/)
  assert.equal(w.settle(3, null, null), false)
})

test('a CLI’s last words: what it printed on stderr, its end kept', () => {
  let kept = ''
  for (let i = 0; i < 300; i++) kept = lastWords(kept, `line ${i}\n`)
  assert.equal(kept.length, STDERR_KEEP)
  assert.ok(kept.endsWith('line 299\n'))
})

test('the message keeps the picture count but never echoes original bytes, paths or unsafe previews', () => {
  assert.deepEqual(userEcho('you-1', { text: 'Hi' }), { type: 'user', id: 'you-1', text: 'Hi' })
  const images = ['AAAA', '/9j/' + 'A'.repeat(100000), 'data:image/svg+xml,<svg/>'].map((preview) => ({
    mediaType: 'image/png', data: 'private', ref: '/private/picture.png', preview,
  }))
  assert.deepEqual(userEcho('you-2', { text: 'See', images }), {
    type: 'user', id: 'you-2', text: 'See', images: Array(3).fill({ mediaType: 'image/png' }),
  })
})
