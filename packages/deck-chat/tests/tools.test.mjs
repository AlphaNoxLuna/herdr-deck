import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tail, head, patchDiff, addedDiff, replaceDiff, fileDiff, diffCount, diffRows, hitCount, putTodo } from '../mods/deck-chat/lib/tools.js'
import { claudeCard, claudeDone, claudeTodos, nextTasks } from '../mods/deck-chat/lib/claudetools.js'

// A real session (`claude -p` 2.1.346, haiku, with CLAUDE_CODE_ENABLE_TODO_TOOLS=1): tasks, a Read,
// an `rg` and other Bash runs (one failing), an Edit, a Write, then a WebSearch. Paths made neutral.
const LINES = readFileSync(new URL('./fixtures/claude-tools-turn.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

/** The call with this tool id, and its result: [name, input, result block, tool_use_result]. */
function call(id) {
  const use = LINES.flatMap((m) => (m.type === 'assistant' ? m.message.content : [])).find((c) => c.type === 'tool_use' && c.id === id)
  const msg = LINES.find((m) => m.type === 'user' && Array.isArray(m.message.content) && m.message.content.some((c) => c.tool_use_id === id))
  return [use.name, use.input, msg.message.content.find((c) => c.tool_use_id === id), msg.tool_use_result]
}

test('a command keeps the end of its output, and says how many lines came before', () => {
  const out = Array.from({ length: 250 }, (_, i) => `line ${i + 1}`).join('\n')
  const { text, earlier } = tail(out)
  assert.equal(earlier, 50)
  assert.equal(text.split('\n')[0], 'line 51')
  assert.equal(text.split('\n').at(-1), 'line 250')
  assert.deepEqual(tail('ok'), { text: 'ok', earlier: 0 })
  assert.ok(tail('x'.repeat(50_000)).text.length <= 20_000)
})

test('a list keeps its start, and says how many lines are left out', () => {
  const { text, more } = head(['a', 'b', 'c', 'd'].join('\n'), 3)
  assert.equal(text, 'a\nb\nc')
  assert.equal(more, 1)
})

test('a patch becomes unified hunks, a new file one hunk of added lines, an edit in flight old lines out and new in', () => {
  const [, , , edit] = call('toolu_01HH86W65RxzDr7Kg68FjxSZ')
  assert.equal(patchDiff(edit.structuredPatch), [
    '@@ -3,5 +3,5 @@',
    ' }',
    ' ',
    ' export function expired(exp) {',
    '-  return exp * 1000 < clock.now()',
    '+  return exp * 1000 <= clock.now()',
    ' }',
  ].join('\n'))
  assert.equal(addedDiff('hi\nthere\n'), '@@ -0,0 +1,2 @@\n+hi\n+there')
  assert.equal(replaceDiff('a < b', 'a <= b\nc'), '-a < b\n+a <= b\n+c')
  assert.deepEqual(diffCount(patchDiff(edit.structuredPatch)), { add: 1, del: 1 })
})

test('a diff’s rows carry their old and new line numbers', () => {
  const rows = diffRows('@@ -3,3 +3,3 @@\n }\n-old\n+new\n ctx\n\\ No newline at end of file')
  assert.deepEqual(rows, [
    { t: 'hunk', s: '@@ -3,3 +3,3 @@' },
    { t: 'ctx', o: 3, n: 3, s: '}' },
    { t: 'del', o: 4, s: 'old' },
    { t: 'add', n: 4, s: 'new' },
    { t: 'ctx', o: 5, n: 5, s: 'ctx' },
  ])
  assert.deepEqual(diffRows('-a\n+b'), [{ t: 'del', s: 'a' }, { t: 'add', s: 'b' }])
})

test('hits count the lines that say something', () => {
  assert.equal(hitCount(''), 0)
  assert.equal(hitCount('a\nb\n'), 2)
})

test('Bash is a command card: running with its command, then its output and exit code', () => {
  const [name, input, block, extra] = call('toolu_01Sjq1qqShG6UF2SWyYWeeDB')
  assert.deepEqual(claudeCard(name, {}), { kind: 'command', cmd: '', output: '' })
  assert.deepEqual(claudeCard(name, input), { kind: 'command', cmd: 'ls', output: '' })
  assert.deepEqual(claudeDone(name, input, block, extra), { status: 'ok', body: { kind: 'command', cmd: 'ls', output: 'hello.txt\nnotes.txt\nsrc', exit: 0 } })
})

test('a failing command shows its exit code and what it printed', () => {
  const [name, input, block, extra] = call('toolu_01GsTiMKHFvJX2LVz7N3NhJB')
  assert.deepEqual(claudeDone(name, input, block, extra), {
    status: 'err',
    body: { kind: 'command', cmd: 'cat missing.txt', output: 'cat: missing.txt: No such file or directory', exit: 1 },
  })
})

test('a stopped command fails without an exit code', () => {
  const done = claudeDone('Bash', { command: 'sleep 9' }, { type: 'tool_result', content: '', is_error: false }, { stdout: '', stderr: '', interrupted: true })
  assert.equal(done.status, 'err')
  assert.equal(done.body.exit, undefined)
})

test('a plain rg or grep run is a search card; a pipeline stays a command', () => {
  const [name, input, block, extra] = call('toolu_01QArNpLgEkkiWNiioyNxAus')
  assert.deepEqual(claudeCard(name, input), { kind: 'search', pattern: 'rg -n clock src', hits: '' })
  assert.deepEqual(claudeDone(name, input, block, extra), {
    status: 'ok',
    body: { kind: 'search', pattern: 'rg -n clock src', hits: 'src/clock.js:1:export const clock = {\nsrc/clock.js:6:  return exp * 1000 < clock.now()' },
  })
  // grep finding nothing exits 1: no hits, not a failure.
  assert.deepEqual(claudeDone('Bash', { command: 'grep -rn nope src' }, { type: 'tool_result', content: 'Exit code 1', is_error: true }, 'Error: Exit code 1'),
    { status: 'ok', body: { kind: 'search', pattern: 'grep -rn nope src', hits: '' } })
  assert.equal(claudeCard('Bash', { command: 'rg clock | head' }).kind, 'command')
  assert.equal(claudeCard('Bash', { command: 'git grep -n clock' }).kind, 'search')
})

test('Read is a read card with its path, then how many lines it read', () => {
  const [name, input, block, extra] = call('toolu_01CzGxFWBF3x4JXpfN2wnnNn')
  assert.deepEqual(claudeCard(name, input), { kind: 'read', path: '/work/notes.txt' })
  assert.deepEqual(claudeDone(name, input, block, extra), { status: 'ok', body: { kind: 'read', path: '/work/notes.txt', lines: 6 } })
})

test('a read that failed keeps its reason', () => {
  const done = claudeDone('Read', { file_path: '/work/nope' }, { type: 'tool_result', content: '<tool_use_error>File does not exist.</tool_use_error>', is_error: true }, 'Error: File does not exist.')
  assert.deepEqual(done, { status: 'err', body: { kind: 'read', path: '/work/nope', error: 'File does not exist.' } })
})

test('Edit is an edit card: old and new while it runs, the real hunks when done', () => {
  const [name, input, block, extra] = call('toolu_01HH86W65RxzDr7Kg68FjxSZ')
  assert.deepEqual(claudeCard(name, input), { kind: 'edit', path: '/work/src/clock.js', diff: '-exp * 1000 < clock.now()\n+exp * 1000 <= clock.now()', add: 1, del: 1 })
  const done = claudeDone(name, input, block, extra)
  assert.equal(done.status, 'ok')
  assert.equal(done.body.path, '/work/src/clock.js')
  assert.ok(done.body.diff.startsWith('@@ -3,5 +3,5 @@\n }'))
  assert.deepEqual([done.body.add, done.body.del], [1, 1])
})

test('Write of a new file is an edit card adding every line', () => {
  const [name, input, block, extra] = call('toolu_013AADXuimeq1Z5ddvZwE7KG')
  assert.deepEqual(claudeDone(name, input, block, extra), { status: 'ok', body: { kind: 'edit', path: '/work/hello.txt', diff: '@@ -0,0 +1,1 @@\n+hi', add: 1, del: 0 } })
})

test('an edit that failed keeps the change it meant and why it failed', () => {
  const done = claudeDone('Edit', { file_path: '/w/a.js', old_string: 'x', new_string: 'y' },
    { type: 'tool_result', content: '<tool_use_error>String to replace not found in file.</tool_use_error>', is_error: true }, 'Error: String to replace not found in file.')
  assert.deepEqual(done, { status: 'err', body: { kind: 'edit', path: '/w/a.js', diff: '-x\n+y', add: 1, del: 1, error: 'String to replace not found in file.' } })
})

test('WebSearch is a search card listing the links it found', () => {
  const [name, input, block, extra] = call('toolu_01Sq5Ke3AJS2LwEeaFoWKn7s')
  assert.deepEqual(claudeCard(name, input), { kind: 'search', pattern: 'herdr terminal app', hits: '' })
  const done = claudeDone(name, input, block, extra)
  assert.equal(done.status, 'ok')
  assert.equal(done.body.hits.split('\n')[0], 'sourceforge.net — https://sourceforge.net/software/product/Herdr/')
  assert.equal(hitCount(done.body.hits), 3)
})

// Grep, Glob and TodoWrite are not in this CLI (2.1.346 searches through Bash and keeps tasks in
// TaskCreate/TaskUpdate), but older and other installs have them. Their shapes, as those versions write them:
test('Grep and Glob are search cards', () => {
  assert.deepEqual(claudeCard('Grep', { pattern: 'clock\\.now', path: 'src' }), { kind: 'search', pattern: 'clock\\.now', hits: '' })
  assert.deepEqual(claudeDone('Grep', { pattern: 'clock' }, { type: 'tool_result', content: 'Found 2 files' }, { mode: 'files_with_matches', filenames: ['src/a.ts', 'src/b.ts'], numFiles: 2 }),
    { status: 'ok', body: { kind: 'search', pattern: 'clock', hits: 'src/a.ts\nsrc/b.ts' } })
  assert.deepEqual(claudeDone('Grep', { pattern: 'clock', output_mode: 'content' }, { type: 'tool_result', content: 'a.ts:4:clock' }, { mode: 'content', content: 'a.ts:4:clock', numLines: 1, filenames: [] }).body.hits, 'a.ts:4:clock')
  assert.deepEqual(claudeDone('Glob', { pattern: '**/*.ts' }, { type: 'tool_result', content: 'src/a.ts' }, { filenames: ['src/a.ts'], numFiles: 1, truncated: false, durationMs: 3 }),
    { status: 'ok', body: { kind: 'search', pattern: '**/*.ts', hits: 'src/a.ts' } })
})

test('TodoWrite is the todo list: pending, in progress and completed become todo, doing and done', () => {
  assert.deepEqual(claudeTodos({ todos: [
    { content: 'Read notes', status: 'completed', activeForm: 'Reading notes' },
    { content: 'Fix clock', status: 'in_progress', activeForm: 'Fixing clock' },
    { content: 'Check files', status: 'pending', activeForm: 'Checking files' },
  ] }), [
    { text: 'Read notes', state: 'done' },
    { text: 'Fix clock', state: 'doing' },
    { text: 'Check files', state: 'todo' },
  ])
})

test('TaskCreate and TaskUpdate keep a task list: created as todo, then moved along by their results', () => {
  let tasks = []
  for (const id of ['toolu_017CGbQNbxBPBi31kYGc9nBH', 'toolu_01NsboG9xQ8c2Ke4GEQfaaeN', 'toolu_01RS9eWpdq78p5WTbhsfaWxe', 'toolu_01JbhQGmrvxKKc1S4Sy43sFX']) {
    tasks = nextTasks(tasks, ...call(id)) ?? tasks
  }
  assert.deepEqual(tasks, [
    { id: '1', text: 'Read notes', state: 'doing' },
    { id: '2', text: 'Fix clock', state: 'todo' },
    { id: '3', text: 'Check files', state: 'todo' },
  ])
  assert.deepEqual(nextTasks(tasks, 'TaskUpdate', { taskId: '2', status: 'deleted' }, { type: 'tool_result', content: 'Updated task #2 deleted' }, { success: true, taskId: '2' }).map((x) => x.id), ['1', '3'])
  assert.equal(nextTasks(tasks, 'TaskUpdate', { taskId: '1', status: 'completed' }, { type: 'tool_result', content: 'no', is_error: true }, 'Error: no'), null)
  assert.equal(nextTasks(tasks, 'Read', {}, {}, {}), null)
})

test('the tools other parts of the chat show (todo, plan, questions, tool loading) are no card', () => {
  for (const name of ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode', 'AskUserQuestion', 'ToolSearch']) {
    assert.equal(claudeCard(name, {}), null, name)
    assert.equal(claudeDone(name, {}, { type: 'tool_result', content: '' }, {}), null, name)
  }
})

test('any other tool is a card with its name, the gist of its input, and its result', () => {
  assert.deepEqual(claudeCard('WebFetch', { url: 'https://herdr.dev', prompt: 'What is it?' }), { kind: 'other', name: 'WebFetch', summary: 'https://herdr.dev', output: '' })
  assert.deepEqual(claudeCard('mcp__github__get_issue', { owner: 'a', repo: 'b', number: 3 }), { kind: 'other', name: 'github · get_issue', summary: 'a', output: '' })
  assert.deepEqual(claudeDone('Agent', { description: 'Survey layouts', prompt: 'Look…' }, { type: 'tool_result', content: [{ type: 'text', text: 'Found 3.' }] }, {}),
    { status: 'ok', body: { kind: 'other', name: 'Agent', summary: 'Survey layouts', output: 'Found 3.' } })
})

test('a file before and after a change becomes unified hunks with three lines of context, numbered as the file is', () => {
  const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`)
  const after = before.slice()
  after[4] = 'five'
  after.splice(15, 1)
  assert.equal(fileDiff(`${before.join('\n')}\n`, `${after.join('\n')}\n`), [
    '@@ -2,7 +2,7 @@', ' l2', ' l3', ' l4', '-l5', '+five', ' l6', ' l7', ' l8',
    '@@ -13,7 +13,6 @@', ' l13', ' l14', ' l15', '-l16', ' l17', ' l18', ' l19',
  ].join('\n'))
  // Changes close together share a hunk.
  assert.equal(fileDiff('a\nb\nc\nd\n', 'a\nB\nc\nD\n'), ['@@ -1,4 +1,4 @@', ' a', '-b', '+B', ' c', '-d', '+D'].join('\n'))
})

test('a new file is all added, an emptied one all removed, an unchanged one no diff', () => {
  assert.equal(fileDiff('', 'x\ny\n'), ['@@ -0,0 +1,2 @@', '+x', '+y'].join('\n'))
  assert.equal(fileDiff(null, 'x'), ['@@ -0,0 +1,1 @@', '+x'].join('\n'))
  assert.equal(fileDiff('x\n', ''), ['@@ -1,1 +0,0 @@', '-x'].join('\n'))
  assert.equal(fileDiff('same\n', 'same\n'), '')
  const { add, del } = diffCount(fileDiff('a\nb\n', 'a\nc\nd\n'))
  assert.deepEqual([add, del], [2, 1])
})

test('a huge rewrite is still a diff: the changed middle goes out and comes in whole', () => {
  const a = Array.from({ length: 3000 }, (_, i) => `a${i}`)
  const b = Array.from({ length: 3000 }, (_, i) => `b${i}`)
  const d = fileDiff(['top', ...a, 'end'].join('\n'), ['top', ...b, 'end'].join('\n'))
  assert.deepEqual(diffCount(d), { add: 3000, del: 3000 })
  assert.match(d, /^@@ -1,3002 \+1,3002 @@\n top\n-a0/)
})

test('a todo list goes at the end in place of the one before: a chat shows one, where it last changed', () => {
  const items = [{ t: 'todo', id: 'todo', todos: [] }, { t: 'text', id: 'a' }]
  putTodo(items, { t: 'todo', id: 'todo', todos: [{ text: 'x', state: 'done' }] })
  assert.deepEqual(items, [{ t: 'text', id: 'a' }, { t: 'todo', id: 'todo', todos: [{ text: 'x', state: 'done' }] }])
})
