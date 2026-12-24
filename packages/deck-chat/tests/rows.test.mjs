import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProcess, isEdit, chatRows, processParts, liveStep, failedCount, editTotals, listPosition } from '../mods/deck-chat/lib/rows.js'

const user = (id) => ({ t: 'user', id, text: 'go' })
const text = (id) => ({ t: 'text', id, md: 'ok', streaming: false })
const think = (id, secs = 2, live = false) => ({ t: 'thinking', id, text: 'hm', secs, live })
const tool = (id, body, status = 'ok') => ({ t: 'tool', id, status, body })
const cmd = (id, status = 'ok', exit = 0) => tool(id, { kind: 'command', cmd: `run ${id}`, output: '', exit }, status)
const read = (id, status = 'ok') => tool(id, { kind: 'read', path: `${id}.ts` }, status)
const search = (id) => tool(id, { kind: 'search', pattern: 'x', hits: '' })
const skill = (id, name) => tool(id, { kind: 'other', name: 'Skill', summary: name, output: '' })
const other = (id) => tool(id, { kind: 'other', name: 'WebFetch', summary: 'https://x', output: '' })
const edit = (id, path, add, del, status = 'ok') => tool(id, { kind: 'edit', path, diff: '', add, del }, status)
const subtask = (id) => ({ t: 'subtask', id, status: 'ok', title: 's', items: [] })

test('thinking and every tool call but a file edit belong to a Process Group; edits group on their own', () => {
  for (const x of [think('k'), cmd('c'), read('r'), search('s'), skill('k2', 'forge:press'), other('o')]) assert.ok(isProcess(x), x.id)
  for (const x of [edit('e', 'a.ts', 1, 0), user('u'), text('x'), subtask('s1'), { t: 'todo', id: 'todo', todos: [] }]) assert.ok(!isProcess(x), x.id)
  assert.ok(isEdit(edit('e', 'a.ts', 1, 0)))
  assert.ok(!isEdit(cmd('c')))
})

test('a run of thinking and tool calls is one row, and so is a run of edits; anything else ends the run', () => {
  const items = [user('u'), think('k1'), cmd('c1'), read('r1'), text('x1'), edit('e1', 'a.ts', 1, 1), edit('e2', 'b.ts', 2, 0), cmd('c2'), think('k2'), subtask('s1'), cmd('c3')]
  assert.deepEqual(chatRows(items).map((r) => [r.t, (r.items ?? [r.item]).map((x) => x.id)]), [
    ['item', ['u']],
    ['process', ['k1', 'c1', 'r1']],
    ['item', ['x1']],
    ['edits', ['e1', 'e2']],
    ['process', ['c2', 'k2']],
    ['item', ['s1']],
    // A run of one is that item's own row.
    ['item', ['c3']],
  ])
})

test('a lone edit, or a lone tool call, is its own row', () => {
  assert.deepEqual(chatRows([edit('e1', 'a.ts', 1, 0), text('x'), think('k')]).map((r) => r.t), ['item', 'item', 'item'])
  assert.deepEqual(chatRows([]), [])
})

test('a Process Group sums up what it did, in the order each kind first came', () => {
  assert.deepEqual(processParts([skill('s', 'forge:diagnose'), think('k1', 9), read('r'), cmd('c1'), search('q'), cmd('c2'), think('k2', 3), cmd('c3')]), [
    { k: 'skill', name: 'forge:diagnose' },
    { k: 'thought', secs: 12 },
    { k: 'reads', n: 1 },
    { k: 'commands', n: 3 },
    { k: 'searches', n: 1 },
  ])
  // Several skills are counted; tools that aren't skills are counted as tools.
  assert.deepEqual(processParts([skill('a', 'x'), skill('b', 'y'), other('o'), other('p')]), [{ k: 'skills', n: 2 }, { k: 'tools', n: 2 }])
  // Thinking whose time nobody reported (a subagent's) says only that it thought.
  assert.deepEqual(processParts([think('k', 0), cmd('c')]), [{ k: 'thought', secs: 0 }, { k: 'commands', n: 1 }])
})

test('a declined, stopped or unconfirmed command stays visible without counting as run or failed', () => {
  const calls = [cmd('a', 'declined'), cmd('b', 'unknown'), cmd('c', 'stopped')]
  assert.deepEqual(chatRows([think('k'), ...calls]).map((r) => r.item.id), ['k', 'a', 'b', 'c'])
  assert.equal(failedCount(calls), 0)
  assert.equal(liveStep(calls), null)
  assert.equal(isEdit(edit('f', 'a.ts', 1, 0, 'declined')), false)
})

test('a Process Group at work shows its newest step that is still going', () => {
  assert.equal(liveStep([cmd('c1'), read('r1')]), null)
  assert.equal(liveStep([cmd('c1'), read('r1', 'running')]).id, 'r1')
  assert.equal(liveStep([think('k', 0, true)]).id, 'k')
  assert.equal(liveStep([cmd('c1', 'running'), think('k', 0, true)]).id, 'k')
})

test('failed steps are counted, so a group can say so without opening', () => {
  assert.equal(failedCount([cmd('c1'), cmd('c2', 'err', 2), read('r', 'err'), think('k')]), 2)
  assert.equal(failedCount([cmd('c1')]), 0)
})

test('reading older messages holds the scroll position and shows updates until the reader returns', () => {
  const tail = text('last')
  const first = listPosition(null, { shown: 'old', tail, end: true, view: 500 })
  assert.equal(first.follow, true)
  const expanded = listPosition(first, { shown: 'old', tail, end: false, view: 500 })
  assert.deepEqual([expanded.end, expanded.follow, expanded.unread], [false, false, false])
  const reading = listPosition(expanded, { shown: 'page', tail, end: false, view: 500, anchored: true })
  assert.deepEqual([reading.follow, reading.unread], [false, false])
  const answer = { ...tail, md: 'more' }
  const news = listPosition(reading, { shown: 'update', tail: answer, end: false, view: 500 })
  assert.deepEqual([news.follow, news.unread], [false, true])
  const recap = listPosition(news, { shown: 'update', tail: answer, end: false, view: 450 })
  assert.deepEqual([recap.follow, recap.unread], [false, true])
  const latest = listPosition(recap, { shown: 'update', tail: answer, end: true, view: 450 })
  assert.equal(latest.unread, false)
  const next = listPosition(latest, { shown: 'new', tail: text('reply'), end: true, view: 450 })
  assert.deepEqual([next.follow, next.unread], [true, false])
  assert.equal(listPosition(next, { shown: 'new', tail: next.tail, end: false, view: 420 }).follow, true)
})

test('a run of edits counts each file once and sums the lines', () => {
  assert.deepEqual(editTotals([edit('e1', 'a.ts', 1, 1), edit('e2', 'b.ts', 48, 0), edit('e3', 'a.ts', 2, 0)]), { files: 2, add: 51, del: 1, running: false, failed: 0 })
  assert.deepEqual(editTotals([edit('e1', 'a.ts', 1, 0, 'running'), edit('e2', 'b.ts', undefined, undefined, 'err')]), { files: 2, add: 1, del: 0, running: true, failed: 1 })
})
