import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentTitle, boardColumns, boardLayoutMode } from '../mods/deck/lib/board.js'

test('agentTitle prefers live cleaned title, else pane name, tab name, program or address', () => {
  assert.equal(agentTitle({ title: '✻ Fix token expiry', address: 't1', program: { name: 'Claude Code' } }), 'Fix token expiry')
  assert.equal(agentTitle({ title: '~/Project/api', pane_name: 'auth', tab_name: '1', address: 't2', program: { name: 'Codex' } }), 'auth')
  assert.equal(agentTitle({ title: 't3', pane_name: null, tab_name: 'orders', address: 't3', program: { name: 'Codex' } }), 'orders')
  assert.equal(agentTitle({ title: 'Claude Code', pane_name: null, tab_name: '2', address: 't4', program: { name: 'Claude Code' } }), 'Claude Code')
  assert.equal(agentTitle({ title: '', pane_name: null, tab_name: '1', address: 't5' }), 't5')
})

test('boardColumns keeps only top-level agents, attaches helpers, and returns left-to-right order', () => {
  const all = [
    { address: 't1', status: 'idle', helper: false },
    { address: 't2', status: 'blocked', helper: false },
    { address: 't3', status: 'working', helper: false },
    { address: 't3h1', status: 'working', helper: true, parent: 't3' },
    { address: 't3h2', status: 'done', helper: true, parent: 't3' },
    { address: 't4', status: 'done', helper: false },
  ]
  const { top, columns, helpersOf, order } = boardColumns(all, ['blocked', 'working', 'done', 'idle'])
  assert.equal(top.length, 4)
  assert.deepEqual(columns.map((c) => [c.status, c.cards.map((a) => a.address)]), [
    ['blocked', ['t2']],
    ['working', ['t3']],
    ['done', ['t4']],
    ['idle', ['t1']],
  ])
  assert.deepEqual(helpersOf('t3').map((h) => h.address), ['t3h1', 't3h2'])
  assert.deepEqual(helpersOf('t1'), [])
  assert.deepEqual(order, ['t2', 't3', 't4', 't1'])
})

test('boardLayoutMode switches between 4-column wide, 2x2 medium, and 1-column narrow', () => {
  assert.equal(boardLayoutMode(0), 'wide')
  assert.equal(boardLayoutMode(920), 'wide')
  assert.equal(boardLayoutMode(1150), 'wide')
  assert.equal(boardLayoutMode(919), 'medium')
  assert.equal(boardLayoutMode(520), 'medium')
  assert.equal(boardLayoutMode(519), 'narrow')
  assert.equal(boardLayoutMode(380), 'narrow')
})
