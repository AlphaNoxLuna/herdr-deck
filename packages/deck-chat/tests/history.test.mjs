import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HISTORY_SH, parseHistory, historyEntries, historyItems, withLive, nextLines, FIRST_LINES } from '../mods/deck-chat/lib/history.js'
import { decodeSessionLog } from '../mods/deck-chat/lib/sessionlog.js'
import { createClaude } from '../mods/deck-chat/lib/claude.js'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'

const lines = (...xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n'
const at = (n) => `2026-12-14T10:${String(n).padStart(2, '0')}:00.000Z`
const cu = (n, content, extra = {}) => ({ type: 'user', timestamp: at(n), message: { role: 'user', content }, ...extra })
const ca = (n, content, extra = {}) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', content }, ...extra })

function home(files) {
  const h = mkdtempSync(join(tmpdir(), 'deck-chat-history-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(h, path, '..'), { recursive: true })
    writeFileSync(join(h, path), text)
  }
  return h
}
/** The history script run for real, as the pane runs it on the agent's machine. */
const read = (h, kind, id, end = '', want = '') =>
  execFileSync('sh', ['-c', HISTORY_SH, 'deck-chat', kind, id, '', String(end), String(want)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })

// One real turn of `claude -p` 2.1.346 (haiku): the session log Claude wrote (bookkeeping lines and
// fields left out, paths shortened) and the stream the chat got live, the same turn both ways.
const LOG = readFileSync(new URL('./fixtures/claude-history.jsonl', import.meta.url), 'utf8')
const LIVE = readFileSync(new URL('./fixtures/claude-history-live.ndjson', import.meta.url), 'utf8').trim().split('\n')

test('a page is the lines before `end`, found by the session id, and numbered as in the whole file', () => {
  const log = lines(cu(0, 'one'), ca(1, [{ type: 'text', text: 'two' }]), cu(2, 'three'), ca(3, [{ type: 'text', text: 'four' }]))
  const h = home({ '.claude/projects/-r/s1.jsonl': log })
  const page = parseHistory(read(h, 'claude', 's1', 3, 2))
  assert.equal(page.file, join(h, '.claude/projects/-r/s1.jsonl'))
  assert.deepEqual([page.total, page.start, page.end], [4, 1, 3])
  assert.deepEqual(historyEntries('claude', page.text, page.start).map((e) => [e.id, e.text]), [['l1.0', 'two'], ['l2', 'three']])
  // No end reads up to the end; more than there is reads from the start.
  const all = parseHistory(read(h, 'claude', 's1', '', 100))
  assert.deepEqual([all.start, all.end], [0, 4])
})

test('pages read one after the other decode as the whole file does', () => {
  const log = LOG
  const h = home({ '.claude/projects/-work/S.jsonl': log })
  const total = log.trim().split('\n').length
  const newer = parseHistory(read(h, 'claude', 'S', total, 5))
  const older = parseHistory(read(h, 'claude', 'S', newer.start, 100))
  assert.equal(older.start, 0)
  const paged = [...historyEntries('claude', older.text, older.start), ...historyEntries('claude', newer.text, newer.start)]
  const whole = parseHistory(read(h, 'claude', 'S', '', 100))
  assert.deepEqual(paged, historyEntries('claude', whole.text, 0))
  // The same entries as the file itself, but for the copies of edited files left out.
  const unstripped = decodeSessionLog('claude', log)
  assert.deepEqual(paged.map((e) => e.id), unstripped.map((e) => e.id))
  assert.equal(paged.length, 13)
})

test('lines that are not the conversation come back empty, keeping their place, and pictures and old file copies are left out', () => {
  const png = 'iVBORw0KGgo'.repeat(2000)
  const log = lines(
    { type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['x'.repeat(5000)] } },
    cu(1, [{ type: 'tool_result', tool_use_id: 'k1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] }],
      { toolUseResult: [{ type: 'image', source: { type: 'base64', data: png } }] }),
    cu(2, [{ type: 'tool_result', tool_use_id: 'e1', content: 'updated' }], { toolUseResult: { filePath: '/r/a', originalFile: 'line "one"\\n\n'.repeat(500), structuredPatch: [] } }),
    { type: 'system', subtype: 'compact_boundary', timestamp: at(3) },
  )
  const h = home({ '.claude/projects/-r/s1.jsonl': log })
  const page = parseHistory(read(h, 'claude', 's1'))
  const rows = page.text.split('\n')
  assert.equal(rows[0], '')
  assert.ok(!page.text.includes(png))
  assert.ok(page.text.length < 1500, `${page.text.length} characters`)
  assert.deepEqual(JSON.parse(rows[2]).toolUseResult, { filePath: '/r/a', originalFile: '', structuredPatch: [] })
  assert.deepEqual(historyEntries('claude', page.text, 0).map((e) => e.kind), ['result', 'result', 'boundary'])
})

test('a page keeps to its bytes: big lines make it fewer lines, the newest ones; one line too big alone comes back empty', () => {
  const said = (n, size) => cu(n, `${n}`.padEnd(size, '.'))
  const h = home({ '.claude/projects/-r/s1.jsonl': lines(said(0, 100), said(1, 100), said(2, 100), said(3, 100), said(4, 1000), said(5, 100)) })
  const run = (bytes) => parseHistory(execFileSync('sh', ['-c', HISTORY_SH, 'deck-chat', 'claude', 's1', '', '', '', String(bytes)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } }))
  // Line 4 alone is more than 500 bytes: it comes back empty, and lines 3 and 5 fit.
  const page = run(500)
  assert.deepEqual([page.start, page.end], [3, 6])
  assert.deepEqual(historyEntries('claude', page.text, page.start).map((e) => e.id), ['l3', 'l5'])
  // Line 4 fits alone in 1200, but not with line 5: the page is line 5, and the next one starts at 4.
  const small = run(1200)
  assert.deepEqual([small.start, historyEntries('claude', small.text, small.start).map((e) => e.id)], [5, ['l5']])
})

test('a line still being written is not read', () => {
  const log = lines(cu(0, 'one'), cu(1, 'two')) + '{"type":"user","mess'
  const h = home({ '.claude/projects/-r/s1.jsonl': log })
  const page = parseHistory(read(h, 'claude', 's1', '', 10))
  assert.deepEqual([page.total, page.start, page.end], [2, 0, 2])
  assert.deepEqual(historyEntries('claude', page.text, 0).map((e) => e.text), ['one', 'two'])
})

test('each family’s log is found by its own rules; no log is N, and an id that is not one reads nothing', () => {
  const h = home({
    '.codex/sessions/2026/12/14/rollout-2026-12-14T10-00-00-th1.jsonl': '{"type":"session_meta"}\n',
    '.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript.jsonl': '{"type":"USER_INPUT"}\n',
  })
  assert.match(parseHistory(read(h, 'codex', 'th1')).file, /rollout-2026-12-14T10-00-00-th1\.jsonl$/)
  assert.match(parseHistory(read(h, 'antigravity', 'c1')).file, /brain\/c1\/\.system_generated\/logs\/transcript\.jsonl$/)
  assert.equal(read(h, 'claude', 'nope').trim(), 'N')
  assert.equal(parseHistory(read(h, 'claude', 'nope')), null)
  assert.equal(read(h, 'claude', '../x'), '')
})

/** What an item shows, without the ids and timings that tell a reading or a stream apart. */
const looks = (items) => items.map(({ id: _i, line: _l, secs: _s, since: _c, live: _v, streaming: _r, ...x }) => x)

test('history shows a turn as the live chat showed it', () => {
  let chat = emptyChat()
  let seq = 0
  const adapter = createClaude({ cwd: '/work', sessionId: 'S' }, {
    emit: (e) => { chat = reduce(chat, { ...e, seq: ++seq, at: seq * 1000 }) },
    write() {}, log() {}, status() {},
  })
  adapter.command({ type: 'send', text: JSON.parse(LOG.split('\n')[0]).message.content })
  for (const l of LIVE) adapter.line(l)
  const history = historyItems('claude', historyEntries('claude', LOG, 0))
  assert.deepEqual(looks(history), looks(chat.items))
  assert.deepEqual(history.map((x) => x.t), ['user', 'tool', 'thinking', 'tool', 'tool', 'tool', 'tool', 'text'])
  // Thinking took as long as from the line before it to its own.
  assert.ok(history[2].secs > 0)
  // A tool call goes by its id, as it does live; the rest by its line, apart from the live chat's.
  assert.ok(history.every((x) => (x.t === 'tool' ? /^toolu_/.test(x.id) : x.id.startsWith('h:')) && typeof x.line === 'number'))
})

// A real session of `claude -p` 2.1.346 (haiku) with two Subtasks, one in the foreground and one in
// the background, which reports in a turn of its own: its log and the stream the chat got live.
const SUB_LOG = readFileSync(new URL('./fixtures/claude-history-subtasks.jsonl', import.meta.url), 'utf8')
const SUB_LIVE = readFileSync(new URL('./fixtures/claude-history-subtasks-live.ndjson', import.meta.url), 'utf8').trim().split('\n')

test('history shows Subtasks as the live chat showed them, their conversation left for opening', () => {
  let chat = emptyChat()
  let seq = 0
  const adapter = createClaude({ cwd: '/work', sessionId: 'S' }, {
    emit: (e) => { chat = reduce(chat, { ...e, seq: ++seq, at: seq * 1000 }) },
    write() {}, log() {}, status() {},
  })
  adapter.command({ type: 'send', text: JSON.parse(SUB_LOG.split('\n')[0]).message.content })
  for (const l of SUB_LIVE) adapter.line(l)
  const history = historyItems('claude', historyEntries('claude', SUB_LOG, 0), { log: '/c/S.jsonl' })
  const card = ({ items: _i, log: _l, ...x }) => x
  assert.deepEqual(looks(history).map(card), looks(chat.items).map(card))
  const subs = history.filter((x) => x.t === 'subtask')
  assert.deepEqual(subs.map((x) => [x.title, x.status, Boolean(x.background), x.agent, x.log, x.items.length]), [
    ['List files', 'ok', false, 'a37687e843ede58cb', '/c/S.jsonl', 0],
    ['List again', 'ok', true, 'a3c425c34c2adf846', '/c/S.jsonl', 0],
  ])
  // Its thinking took as long as the log says.
  assert.ok(history.filter((x) => x.t === 'thinking').every((x) => x.secs >= 1))
})

test('boundaries and handoffs are dividers; the todo list is one card, where it last changed; a call left without a result failed', () => {
  const log = lines(
    cu(0, 'Fix it'),
    ca(1, [{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Find', status: 'in_progress' }] } }]),
    cu(2, [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
    ca(3, [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }]),
    { type: 'system', subtype: 'compact_boundary', timestamp: at(4) },
    cu(5, 'Summary of the work.', { isCompactSummary: true }),
    ca(6, [{ type: 'tool_use', id: 't2', name: 'TodoWrite', input: { todos: [{ content: 'Find', status: 'completed' }] } }]),
    cu(7, '<command-name>/clear</command-name>'),
    cu(8, [{ type: 'text', text: '<herdr-handoff v="2" from="t7" program="Codex" model="gpt-5.5">\n[you] old\n</herdr-handoff>\n\nUser message:\nCarry on' }]),
    ca(9, [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '1. Look' } }]),
  )
  const items = historyItems('claude', historyEntries('claude', log, 40))
  assert.deepEqual(items.map((x) => [x.t, x.line]), [
    ['user', 40], ['tool', 43], ['divider', 44], ['todo', 46], ['divider', 47], ['divider', 48], ['user', 48], ['plan', 49],
  ])
  assert.equal(items[1].status, 'err')
  assert.deepEqual(items.filter((x) => x.t === 'divider').map(({ id: _i, line: _l, ...x }) => x), [
    { t: 'divider', kind: 'compact' }, { t: 'divider', kind: 'clear' }, { t: 'divider', kind: 'handoff', from: 'Codex', model: 'gpt-5.5' },
  ])
  assert.deepEqual(items[3].todos, [{ text: 'Find', state: 'done' }])
  assert.deepEqual(items[7].md, '1. Look')
})

test('a question the person answered is its record; one never answered is withdrawn, so no key answers it', () => {
  const questions = [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: 'first' }, { label: 'B' }], multiSelect: false }]
  const log = lines(
    ca(0, [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions } }]),
    cu(1, [{ type: 'tool_result', tool_use_id: 'q1', content: 'Your questions have been answered' }], { toolUseResult: { questions, answers: { 'Which?': 'B' } } }),
    ca(2, [{ type: 'tool_use', id: 'q2', name: 'AskUserQuestion', input: { questions } }]),
  )
  const items = historyItems('claude', historyEntries('claude', log, 0))
  assert.deepEqual(items.map(({ id: _i, line: _l, ...x }) => x), [
    { t: 'question', questions: [{ text: 'Which?', header: 'Pick', options: [{ label: 'A', about: 'first' }, { label: 'B' }] }], answer: [{ picks: [], other: 'B' }] },
    { t: 'question', questions: [{ text: 'Which?', header: 'Pick', options: [{ label: 'A', about: 'first' }, { label: 'B' }] }], cancelled: true },
  ])
})

test('a Subtask is its card, its conversation left in its own log to read when opened; one in the background ends with its notice', () => {
  const log = lines(
    ca(0, [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { description: 'Survey layouts', prompt: 'List them', subagent_type: 'general-purpose' } }]),
    cu(1, [{ type: 'tool_result', tool_use_id: 'a1', content: [{ type: 'text', text: 'Two layouts.' }] }],
      { toolUseResult: { status: 'completed', agentId: 'ag1', content: [{ type: 'text', text: 'Two layouts.' }], totalToolUseCount: 3, totalDurationMs: 64_000 } }),
    ca(2, [{ type: 'tool_use', id: 'a2', name: 'Agent', input: { description: 'Later', prompt: 'x', run_in_background: true } }]),
    cu(3, [{ type: 'tool_result', tool_use_id: 'a2', content: 'Async agent launched successfully.\nagentId: ag2' }], { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'ag2' } }),
    // As Claude Code 2.1.346 writes it: the report is the result; the summary only says it finished.
    cu(4, '<task-notification>\n<task-id>ag2</task-id>\n<tool-use-id>a2</tool-use-id>\n<status>completed</status>\n<summary>Agent "Later" finished</summary>\n<result>Found two files.</result>\n<usage><subagent_tokens>9</subagent_tokens><tool_uses>2</tool_uses><duration_ms>5200</duration_ms></usage>\n</task-notification>'),
    ca(5, [{ type: 'tool_use', id: 'a3', name: 'Task', input: { description: 'Never back', prompt: 'y', run_in_background: true } }]),
    cu(6, [{ type: 'tool_result', tool_use_id: 'a3', content: 'Async agent launched successfully.' }], { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'ag3' } }),
  )
  const items = historyItems('claude', historyEntries('claude', log, 0), { log: '/c/projects/-r/S.jsonl' })
  assert.deepEqual(items.map(({ line: _l, ...x }) => x), [
    { t: 'subtask', id: 'a1', status: 'ok', title: 'Survey layouts', items: [], log: '/c/projects/-r/S.jsonl', result: 'Two layouts.', steps: 3, secs: 64, agent: 'ag1' },
    { t: 'subtask', id: 'a2', status: 'ok', title: 'Later', background: true, items: [], log: '/c/projects/-r/S.jsonl', agent: 'ag2', result: 'Found two files.', steps: 2, secs: 5 },
    // Its notice never came: the agent ended before it did.
    { t: 'subtask', id: 'a3', status: 'err', title: 'Never back', background: true, items: [], log: '/c/projects/-r/S.jsonl', agent: 'ag3' },
  ])
})

test('thinking takes as long as the log says it did', () => {
  const log = lines(cu(0, 'Go'), { ...ca(9, [{ type: 'thinking', thinking: 'Hmm.' }]), thinkingDurationMs: 2526 })
  assert.equal(historyItems('claude', historyEntries('claude', log, 0))[1].secs, 3)
})

test('a Subtask’s own lines stay out of the main conversation', () => {
  const log = lines(cu(0, 'Go'), ca(1, [{ type: 'text', text: 'helper says' }], { isSidechain: true }), ca(2, [{ type: 'text', text: 'main says' }]))
  assert.deepEqual(historyItems('claude', historyEntries('claude', log, 0)).map((x) => x.md ?? x.text), ['Go', 'main says'])
})

test('with the live chat below, history keeps its todo card only while the live chat has none', () => {
  const past = [{ t: 'user', id: 'h:l0', text: 'a' }, { t: 'todo', id: 'h:todo', todos: [] }]
  assert.deepEqual(withLive(past, [{ t: 'user', id: 'you-1', text: 'b' }]), past)
  assert.deepEqual(withLive(past, [{ t: 'todo', id: 'todo', todos: [] }]).map((x) => x.id), ['h:l0'])
})

test('each further read of a page asks for more lines, up to a limit', () => {
  assert.equal(nextLines(FIRST_LINES), FIRST_LINES * 2)
  assert.ok(nextLines(1e9) < 1e9)
})

// A real `agy acp` 1.5.30 transcript (mac-mini, paths shortened): agy writes it in ACP mode as in its
// terminal UI. A command, a read and an edit, a todo list kept with update_steps, a question.
const AGY = readFileSync(new URL('./fixtures/agy-transcript.jsonl', import.meta.url), 'utf8')

test('an Antigravity transcript shows as the live chat shows it: cards with their results, the todo list, the answered question', () => {
  const h = home({ '.gemini/antigravity-cli/brain/C1/.system_generated/logs/transcript.jsonl': AGY })
  const page = parseHistory(read(h, 'antigravity', 'C1'))
  const items = historyItems('antigravity', historyEntries('antigravity', page.text, page.start))
  assert.deepEqual(items.map((x) => x.t), ['user', 'tool', 'text', 'user', 'tool', 'text', 'user', 'tool', 'tool', 'text', 'user', 'thinking', 'tool', 'todo', 'text', 'user', 'thinking', 'question', 'text'])
  assert.equal(items[0].text, 'Run the shell command `ls` (exactly that) in the workspace, then say how many entries it printed.')
  assert.deepEqual(items[1], { t: 'tool', id: 'h:l1.0', status: 'ok', body: { kind: 'command', cmd: 'ls', output: 'a.txt', exit: 0 }, line: 1 })
  assert.deepEqual(items[7].body, { kind: 'read', path: '/work/a.txt', lines: 2 })
  assert.deepEqual(items[8].body, { kind: 'edit', path: '/work/a.txt', diff: '-hello\n-world\n+hello\n+there', add: 2, del: 2 })
  assert.equal(items[8].status, 'ok')
  // One todo list, where it last changed.
  assert.deepEqual(items[13], { t: 'todo', id: 'h:todo', todos: [{ text: 'Look at a.txt', state: 'done' }, { text: 'Say done', state: 'done' }], line: 18 })
  assert.deepEqual(items[17].answer, [{ picks: [], other: '(Recommended) there, red' }])
  assert.deepEqual(items[17].questions, [{ text: 'Should a.txt say "there" or "friend"?', options: [{ label: '(Recommended) there' }, { label: 'friend' }] }])
  // Only the conversation travels: the system's own messages come back empty.
  assert.equal(page.text.split('\n')[22], '')
})

// A real `agy acp` 1.5.30 conversation whose agent started a subagent (invoke_subagent) and waited for
// it (local, paths shortened, the hooks' messages replaced): the call's result names the subagent's
// conversation, and the subagent's report comes later as a system message from it.
const AGY_SUB = readFileSync(new URL('./fixtures/agy-subagent-transcript.jsonl', import.meta.url), 'utf8')

test('an Antigravity subagent is a Subtask card of its task, filled in by the report it sent; it has no conversation to open', () => {
  const h = home({ '.gemini/antigravity-cli/brain/S1/.system_generated/logs/transcript.jsonl': AGY_SUB })
  const page = parseHistory(read(h, 'antigravity', 'S1'))
  const items = historyItems('antigravity', historyEntries('antigravity', page.text, page.start))
  assert.deepEqual(items.map((x) => x.t), ['user', 'thinking', 'subtask', 'thinking', 'text', 'text'])
  assert.deepEqual(items[2], {
    t: 'subtask', id: 'h:l1.0', status: 'ok', title: 'Read the file /work/a.txt and report its contents in one line.',
    background: true, opaque: true, items: [], result: '`/work/a.txt` contains: `hello`', line: 1,
  })
  // The hooks' system messages don't travel; the subagent's does.
  assert.equal(page.text.split('\n')[4], '')
  assert.match(page.text.split('\n')[5], /\[Message\]/)
})

test('an Antigravity subagent that hasn’t reported is still running; one whose call failed failed', () => {
  const rows = AGY_SUB.trim().split('\n')
  const unreported = historyItems('antigravity', historyEntries('antigravity', rows.slice(0, 4).join('\n'), 0))
  assert.equal(unreported.find((x) => x.t === 'subtask').status, 'running')
  const generic = JSON.parse(rows[2])
  const failed = [rows[0], rows[1], JSON.stringify({ ...generic, status: 'ERROR', content: 'Created At: x\nsubagents are off' })].join('\n')
  const card = historyItems('antigravity', historyEntries('antigravity', failed, 0)).find((x) => x.t === 'subtask')
  assert.deepEqual([card.status, card.result], ['err', 'subagents are off'])
})

test('an Antigravity page never starts with results whose calls are on the page before it', () => {
  const h = home({ '.gemini/antigravity-cli/brain/C1/.system_generated/logs/transcript.jsonl': AGY })
  const total = AGY.trim().split('\n').length
  // Lines 15–17: a reply with two calls, then their two results. A page cut at 16 starts after them.
  const newer = parseHistory(read(h, 'antigravity', 'C1', total, total - 16))
  assert.equal(newer.start, 18)
  const older = parseHistory(read(h, 'antigravity', 'C1', newer.start, 100))
  assert.equal(older.start, 0)
  const paged = [...historyEntries('antigravity', older.text, older.start), ...historyEntries('antigravity', newer.text, newer.start)]
  const whole = historyEntries('antigravity', parseHistory(read(h, 'antigravity', 'C1')).text, 0)
  assert.deepEqual(historyItems('antigravity', paged), historyItems('antigravity', whole))
  // A page that is all results keeps them, so reading goes on.
  const tiny = parseHistory(read(h, 'antigravity', 'C1', 18, 2))
  assert.deepEqual([tiny.start, tiny.end], [16, 18])
})
