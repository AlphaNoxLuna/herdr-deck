import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ordered, dragOver } from '../mods/deck/lib/order.js'

test('saved order first, then the ones it does not know, in their own order', () => {
  assert.deepEqual(ordered(['a', 'b', 'c'], ['c', 'a']), ['c', 'a', 'b'])
  assert.deepEqual(ordered(['a', 'b', 'c', 'd'], ['d', 'gone', 'b']), ['d', 'b', 'a', 'c'])
  assert.deepEqual(ordered(['a', 'b'], undefined), ['a', 'b'])
})

test('a dragged one moves past another once the pointer crosses its middle, heading the way it is dragged', () => {
  const ids = ['a', 'b', 'c']
  assert.deepEqual(dragOver(ids, 'a', 'b', true), ['b', 'a', 'c'])
  assert.equal(dragOver(ids, 'a', 'b', false), null)
  assert.deepEqual(dragOver(ids, 'c', 'a', false), ['c', 'a', 'b'])
  assert.equal(dragOver(ids, 'c', 'b', true), null)
  assert.equal(dragOver(ids, 'b', 'b', true), null)
  assert.deepEqual(dragOver(ids, 'a', 'c', true), ['b', 'c', 'a'])
})
