import { test } from 'node:test'
import assert from 'node:assert/strict'
import { menuAction, menuFor, slashRows, fileRows, insertMention, DECK_COMMANDS } from '../mods/deck-chat/lib/menus.js'

test('a / at the start of an otherwise empty box opens the commands, until a space is typed', () => {
  assert.deepEqual(menuFor('/', 1), { kind: 'slash', query: '' })
  assert.deepEqual(menuFor('/Com', 4), { kind: 'slash', query: 'com' })
  assert.equal(menuFor('/compact now', 12), null)
  assert.equal(menuFor('see /compact', 12), null)
})

test('an @ word at the cursor opens the files; an @ inside a word does not', () => {
  assert.deepEqual(menuFor('look at @src/ma', 15), { kind: 'mention', query: 'src/ma', start: 8, end: 15 })
  assert.deepEqual(menuFor('@ma and more', 3), { kind: 'mention', query: 'ma', start: 0, end: 3 })
  assert.deepEqual(menuFor('see @src/main.js now', 8), { kind: 'mention', query: 'src', start: 4, end: 16 })
  assert.equal(menuFor('mail@example', 12), null)
  assert.equal(menuFor('@done ', 6), null)
})

const AGENT = [
  { name: 'compact', about: 'Clear conversation history but keep a summary in context', hint: '<instructions>' },
  { name: 'clear', about: 'Clear conversation history', hint: '' },
  { name: 'model', about: 'Set the AI model', hint: '' },
  { name: 'forge:tdd', about: '(forge) Red to green', hint: '' },
  { name: 'review', about: 'Review a pull request', hint: '' },
]

test('the command list puts Deck’s own commands first, and the agent’s versions of them are left out', () => {
  const rows = slashRows(AGENT, '')
  assert.deepEqual(rows.map((r) => [r.name, r.from]), [
    ['model', 'deck'], ['effort', 'deck'], ['clear', 'deck'],
    ['compact', 'agent'], ['forge:tdd', 'agent'], ['review', 'agent'],
  ])
  assert.deepEqual(DECK_COMMANDS, ['model', 'effort', 'clear'])
})

test('typing narrows the commands: names that start with it first, then names or descriptions that hold it', () => {
  assert.deepEqual(slashRows(AGENT, 'c').map((r) => r.name), ['clear', 'compact'])
  assert.deepEqual(slashRows(AGENT, 'tdd').map((r) => r.name), ['forge:tdd'])
  assert.deepEqual(slashRows(AGENT, 'pull').map((r) => r.name), ['review'])
  assert.deepEqual(slashRows(AGENT, 'zzz'), [])
})

const FILES = ['README.md', 'src/main.js', 'src/lib/domain.js', 'docs/maintenance.md', 'test/menus.test.mjs']

test('files match by name first, then anywhere in the path, then by letters in order', () => {
  assert.deepEqual(fileRows(FILES, 'ma'), ['src/main.js', 'docs/maintenance.md', 'src/lib/domain.js'])
  assert.deepEqual(fileRows(FILES, 'SRC/'), ['src/main.js', 'src/lib/domain.js'])
  assert.deepEqual(fileRows(FILES, 'mnt'), ['docs/maintenance.md', 'test/menus.test.mjs'])
  assert.deepEqual(fileRows(FILES, '', 2), ['README.md', 'src/main.js'])
})

test('picking a file puts it in place of the @ word, with a space after, and the cursor there', () => {
  const text = 'see @src/ma please'
  assert.deepEqual(insertMention(text, menuFor(text, 11), 'src/main.js'), { text: 'see @src/main.js please', cursor: 17 })
  assert.deepEqual(insertMention('@x', menuFor('@x', 2), 'my notes.md'), { text: '@"my notes.md" ', cursor: 15 })
})

test('a highlighted filename consumes Enter or Tab before submission, including after Chinese text', () => {
  const text = '请核对 @mar'
  const menu = menuFor(text, text.length)
  const rows = [{ kind: 'file', path: 'marker.txt' }]
  for (const key of ['enter', 'tab']) {
    const choice = menuAction(key, menu, rows, 0)
    assert.equal(insertMention(text, menu, choice.pick.path).text, '请核对 @marker.txt ')
  }
  assert.deepEqual(menuAction('enter', menu, [], 0, true), { wait: true })
  assert.equal(menuAction('enter', menu, [], 0, false), null)
  assert.equal(menuAction('shift-enter', menu, rows, 0), null)
})

test('slash navigation takes priority over sending a partial command; Escape closes first', () => {
  const menu = menuFor('/c', 2)
  const rows = slashRows(AGENT, 'c').map((r) => ({ ...r, kind: 'slash' }))
  const { at } = menuAction('down', menu, rows, 0)
  assert.equal(menuAction('enter', menu, rows, at).pick.name, 'compact')
  assert.equal(menuAction('up', menu, rows, at).at, 0)
  assert.deepEqual(menuAction('escape', menu, rows, at), { close: true })
  assert.equal(menuAction('enter', menuFor('/compact', 8), rows, at), null)
})
