import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutGraph, WIP } from '../mods/deck-git/lib/graph.js'

const c = (hash, ...parents) => ({ hash, parents, subject: hash, author: 'a', time: 0, refs: [] })

test('a straight history stays in lane 0', () => {
  const { rows } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')], 'c', false)
  assert.deepEqual(rows.map((r) => r.col), [0, 0, 0])
  assert.deepEqual(rows[0].parentCols, [0])
  assert.deepEqual(rows[2].parentCols, [])
})

test('a merge opens a second lane and it converges on the shared parent', () => {
  // m merges x into b; x and b both come from a.
  const { rows, lanes } = layoutGraph([c('m', 'b', 'x'), c('x', 'a'), c('b', 'a'), c('a')], 'm', false)
  const byHash = Object.fromEntries(rows.map((r) => [r.c.hash, r]))
  assert.equal(byHash.m.col, 0)
  assert.deepEqual(byHash.m.parentCols, [0, 1])
  assert.equal(byHash.x.col, 1)
  assert.equal(byHash.b.col, 0)
  assert.equal(byHash.a.col, 0)
  // Entering a, both lanes expect it: lane 1 converges into lane 0.
  assert.deepEqual(byHash.a.before.filter(Boolean), ['a', 'a'])
  assert.equal(lanes, 2)
})

test('a branch tip that nothing expects takes a fresh lane', () => {
  const { rows } = layoutGraph([c('f', 'a'), c('m', 'a'), c('a')], 'm', false)
  assert.equal(rows[0].col, 0)
  assert.equal(rows[1].col, 1)
})

test('uncommitted changes reserve a dashed lane above HEAD', () => {
  const { rows } = layoutGraph([c('h', 'a'), c('a')], 'h', true)
  assert.equal(rows[0].beforeColors[0], WIP)
  assert.notEqual(rows[0].color, WIP)
})

test('first parent only: a merge keeps one lane and draws no edge to the merged side', () => {
  // m merges x into b, but only b's line is listed (git log --first-parent).
  const { rows, lanes } = layoutGraph([c('m', 'b', 'x'), c('b', 'a'), c('a')], 'm', false, { firstParent: true })
  assert.deepEqual(rows.map((r) => r.col), [0, 0, 0])
  assert.deepEqual(rows[0].parentCols, [0])
  assert.equal(lanes, 1)
})
