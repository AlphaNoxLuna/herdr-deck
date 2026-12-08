import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ordered, dragOver, reconcileNewTabs } from '../mods/deck/lib/order.js'

const space = (id, tabIds, machine = null) => ({
  id,
  machine,
  tabs: tabIds.map((tid, i) => ({ id: tid, index: i + 1 })),
})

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

test('reconcileNewTabs establishes a baseline on the first snapshot without moving tabs', () => {
  const { moves, state } = reconcileNewTabs(null, [space('s1', ['t1', 't2', 't3'])], [{ name: null, layout: 'ready' }])
  assert.deepEqual(moves, [])
  assert.deepEqual([...state.spaces.get('s1')], ['t1', 't2', 't3'])
})

test('reconcileNewTabs moves a new tab inserted before existing tabs to the end', () => {
  const ready = [{ name: null, layout: 'ready' }]
  const s0 = reconcileNewTabs(null, [space('s1', ['t1', 't2', 't3'])], ready).state
  const r1 = reconcileNewTabs(s0, [space('s1', ['t1', 't4', 't2', 't3'])], ready)
  assert.deepEqual(r1.moves, [{ spaceId: 's1', id: 't4', index: 4 }])

  // Follow-up renders (before or after the move lands) do not move the same tab again.
  const r2 = reconcileNewTabs(r1.state, [space('s1', ['t1', 't4', 't2', 't3'])], ready)
  assert.deepEqual(r2.moves, [])
  const r3 = reconcileNewTabs(r2.state, [space('s1', ['t1', 't2', 't3', 't4'])], ready)
  assert.deepEqual(r3.moves, [])
})

test('reconcileNewTabs leaves tabs already at the end, closed tabs, and manual reorders untouched', () => {
  const ready = [{ name: null, layout: 'ready' }]
  const s0 = reconcileNewTabs(null, [space('s1', ['t1', 't2', 't3'])], ready).state

  const appended = reconcileNewTabs(s0, [space('s1', ['t1', 't2', 't3', 't4', 't5'])], ready)
  assert.deepEqual(appended.moves, [])

  const reordered = reconcileNewTabs(appended.state, [space('s1', ['t5', 't1', 't2', 't3', 't4'])], ready)
  assert.deepEqual(reordered.moves, [])

  const closed = reconcileNewTabs(reordered.state, [space('s1', ['t5', 't2', 't4'])], ready)
  assert.deepEqual(closed.moves, [])
})

test('reconcileNewTabs appends multiple new tabs in their relative order when any land before old tabs', () => {
  const ready = [{ name: null, layout: 'ready' }]
  const s0 = reconcileNewTabs(null, [space('s1', ['t1', 't2', 't3'])], ready).state

  const bothMiddle = reconcileNewTabs(s0, [space('s1', ['t1', 't4', 't5', 't2', 't3'])], ready)
  assert.deepEqual(bothMiddle.moves, [
    { spaceId: 's1', id: 't4', index: 5 },
    { spaceId: 's1', id: 't5', index: 5 },
  ])

  const split = reconcileNewTabs(s0, [space('s1', ['t1', 't4', 't2', 't3', 't5'])], ready)
  assert.deepEqual(split.moves, [
    { spaceId: 's1', id: 't4', index: 5 },
    { spaceId: 's1', id: 't5', index: 5 },
  ])
})

test('reconcileNewTabs tracks non-active spaces and ignores new spaces or reconnecting machines', () => {
  const s0 = reconcileNewTabs(
    null,
    [space('s1', ['t1', 't2'])],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'loading' }],
  ).state

  // Remote machine finishes loading with an existing multi-tab space: baseline only.
  const s1 = reconcileNewTabs(
    s0,
    [space('s1', ['t1', 't2']), space('box/s2', ['box/t1', 'box/t2', 'box/t3'], 'box')],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'ready' }],
  )
  assert.deepEqual(s1.moves, [])

  // Once ready, a new tab inserted mid-list in that remote space is moved to the end.
  const s2 = reconcileNewTabs(
    s1.state,
    [space('s1', ['t1', 't2']), space('box/s2', ['box/t1', 'box/t4', 'box/t2', 'box/t3'], 'box')],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'ready' }],
  )
  assert.deepEqual(s2.moves, [{ spaceId: 'box/s2', id: 'box/t4', index: 4 }])

  // Machine goes offline and comes back with another tab created elsewhere: no move on reconnect.
  const s3 = reconcileNewTabs(
    s2.state,
    [space('s1', ['t1', 't2'])],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'unavailable' }],
  )
  assert.deepEqual(s3.moves, [])

  const s4 = reconcileNewTabs(
    s3.state,
    [space('s1', ['t1', 't2']), space('box/s2', ['box/t1', 'box/t5', 'box/t2', 'box/t3', 'box/t4'], 'box')],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'ready' }],
  )
  assert.deepEqual(s4.moves, [])

  // Brand-new space on a ready machine does not trigger moves.
  const s5 = reconcileNewTabs(
    s4.state,
    [space('s1', ['t1', 't2']), space('s3', ['t9', 't10']), space('box/s2', ['box/t1', 'box/t5', 'box/t2', 'box/t3', 'box/t4'], 'box')],
    [{ name: null, layout: 'ready' }, { name: 'box', layout: 'ready' }],
  )
  assert.deepEqual(s5.moves, [])
})
