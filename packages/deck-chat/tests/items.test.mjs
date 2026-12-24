import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'

const fold = (events, chat = emptyChat()) => events.reduce(reduce, chat)
const n = (events, from = 1) => events.map((e, i) => ({ seq: from + i, at: 1000 + i, ...e }))

const TURN = n([
  { type: 'session', kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1' },
  { type: 'status', state: 'idle' },
  { type: 'turn_start' },
  { type: 'user', id: 'you-1', text: 'Say hi' },
  { type: 'status', state: 'working' },
  { type: 'session', model: 'claude-haiku-5-5', permissionMode: 'default' },
  { type: 'text_start', id: 'm1:0' },
  { type: 'text_delta', id: 'm1:0', text: 'Hi' },
  { type: 'text_delta', id: 'm1:0', text: ' there' },
])

test('a message and the answer streaming back become a user item and a growing text item', () => {
  const chat = fold(TURN)
  assert.deepEqual(chat.items, [
    { t: 'user', id: 'you-1', text: 'Say hi' },
    { t: 'text', id: 'm1:0', md: 'Hi there', streaming: true },
  ])
  assert.equal(chat.status.state, 'working')
  assert.equal(chat.turn.since, 1002)
  assert.deepEqual(chat.session, { kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1', model: 'claude-haiku-5-5', permissionMode: 'default' })
  assert.equal(chat.seq, 9)
})

test('the block and the turn end: the text stops streaming and the chat is idle', () => {
  const chat = fold(n([{ type: 'text_end', id: 'm1:0' }, { type: 'turn_end', ok: true, costUsd: 0.01 }, { type: 'status', state: 'idle' }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'text', id: 'm1:0', md: 'Hi there', streaming: false })
  assert.equal(chat.turn, null)
  assert.equal(chat.status.state, 'idle')
})

test('events already folded in are skipped, so a replay that overlaps changes nothing', () => {
  const once = fold(TURN)
  assert.deepEqual(fold(TURN, once), once)
})

test('a failed turn leaves the agent’s words as a status line', () => {
  const chat = fold(n([{ type: 'turn_end', ok: false, error: 'Reached max turns' }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'status', id: 'end-10', text: 'Reached max turns' })
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
})

test('a failed turn the agent gives no words for still leaves a line, which the pane words itself', () => {
  const chat = fold(n([{ type: 'turn_end', ok: false }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'status', id: 'end-10', failed: true })
})

test('the CLI exiting marks the chat ended, with how and why', () => {
  const chat = fold(n([{ type: 'exit', code: 1, signal: null, stderr: 'boom' }], 10), fold(TURN))
  assert.deepEqual(chat.ended, { code: 1, signal: null, stderr: 'boom' })
  assert.equal(chat.turn, null)
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
})

test('a CLI that was never found ends the chat with the command it looked for', () => {
  const chat = fold(n([{ type: 'exit', code: 127, signal: null, stderr: 'spawn claude ENOENT', missing: 'claude' }], 10), fold(TURN))
  assert.deepEqual(chat.ended, { code: 127, signal: null, stderr: 'spawn claude ENOENT', missing: 'claude' })
})

test('folding never changes the chat it was given', () => {
  const before = fold(TURN)
  const copy = structuredClone(before)
  fold(n([{ type: 'text_delta', id: 'm1:0', text: '!' }, { type: 'user', id: 'you-2', text: 'more' }], 10), before)
  assert.deepEqual(before, copy)
})

test('a stopped turn leaves an interrupted mark, and a tool still running has no result yet', () => {
  const running = { ...fold(TURN), items: [...fold(TURN).items, { t: 'tool', id: 'toolu_1', status: 'running', name: 'Bash' }] }
  const chat = fold(n([{ type: 'turn_end', ok: false, interrupted: true }, { type: 'status', state: 'idle' }], 10), running)
  assert.deepEqual(chat.items.slice(-2), [
    { t: 'tool', id: 'toolu_1', status: 'unknown', name: 'Bash' },
    { t: 'status', id: 'end-10', interrupted: true },
  ])
  assert.equal(chat.items.find((x) => x.t === 'text').streaming, false)
  assert.equal(chat.turn, null)
})

test('an idle notification cannot turn a failed or interrupted turn into a success', () => {
  assert.equal(emptyChat().outcome, null)
  for (const [event, outcome] of [[{ ok: true }, 'ok'], [{ ok: false }, 'failed'], [{ ok: true, interrupted: true }, 'interrupted']]) {
    const chat = fold(n([{ type: 'turn_end', ...event }, { type: 'status', state: 'idle' }], 10), fold(TURN))
    assert.equal(chat.outcome, outcome)
    assert.equal(reduce(chat, { type: 'turn_start' }).outcome, null)
  }
})

test('a denial settles just the matching unfinished tool if the agent omits the result', () => {
  const chat = fold(n([
    { type: 'tool', id: 'a', status: 'running', body: { kind: 'command', cmd: 'a' } },
    { type: 'tool', id: 'b', status: 'running', body: { kind: 'command', cmd: 'b' } },
    { type: 'approval', id: 'req', toolUseId: 'b', tool: 'shell', detail: 'b' },
    { type: 'answered', id: 'req', choice: 'deny' },
    { type: 'turn_end', ok: false, interrupted: true },
  ]))
  assert.deepEqual(chat.items.slice(0, 2).map((x) => x.status), ['unknown', 'declined'])
  assert.equal(chat.items[2].answer, 'deny')
})

test('the chat counts the turns that started, so the pane can tell its message was taken', () => {
  assert.equal(emptyChat().turns, 0)
  const once = fold(TURN)
  assert.equal(once.turns, 1)
  assert.equal(fold(TURN, once).turns, 1)
  assert.equal(fold(n([{ type: 'turn_end', ok: true }, { type: 'turn_start' }], 10), once).turns, 2)
})

test('a cleared context becomes a divider in the conversation, which carries on below it', () => {
  const chat = fold(n([{ type: 'turn_start' }, { type: 'boundary', kind: 'clear' }, { type: 'session', sessionId: 'S2' }, { type: 'turn_end', ok: true }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'divider', id: 'boundary-11', kind: 'clear' })
  assert.equal(chat.session.sessionId, 'S2')
})

test('a message with pictures keeps which pictures, for the thumbnails', () => {
  const chat = fold(n([{ type: 'user', id: 'you-1', text: 'this?', images: [{ mediaType: 'image/png', ref: 'data/deck-chat/images/c1/1.png' }] }]))
  assert.deepEqual(chat.items, [{ t: 'user', id: 'you-1', text: 'this?', images: [{ mediaType: 'image/png', ref: 'data/deck-chat/images/c1/1.png' }] }])
})

test('thinking shows live while it streams, then how long it took', () => {
  const live = fold(n([
    { type: 'thinking_start', id: 'm2:0' },
    { type: 'thinking_delta', id: 'm2:0', text: 'Read first, ' },
    { type: 'thinking_delta', id: 'm2:0', text: 'then edit.' },
  ], 10), fold(TURN))
  const x = live.items.at(-1)
  assert.equal(x.t, 'thinking')
  assert.equal(x.text, 'Read first, then edit.')
  assert.equal(x.live, true)
  const done = reduce(live, { seq: 13, at: 1000 + 12 + 4600, type: 'thinking_end', id: 'm2:0' })
  assert.equal(done.items.at(-1).live, false)
  assert.equal(done.items.at(-1).secs, 5)
})

test('a tool card stays where it began while its status and body change', () => {
  const chat = fold(n([
    { type: 'tool', id: 't1', status: 'running', body: { kind: 'read', path: '' } },
    { type: 'text_start', id: 'm3:1' },
    { type: 'tool', id: 't1', status: 'ok', body: { kind: 'read', path: '/w/a.js', lines: 3 } },
  ], 10), fold(TURN))
  const i = chat.items.findIndex((x) => x.id === 't1')
  assert.equal(i, 2)
  assert.deepEqual(chat.items[i], { t: 'tool', id: 't1', status: 'ok', body: { kind: 'read', path: '/w/a.js', lines: 3 } })
})

test('the todo list is one card, moved to where it last changed', () => {
  const chat = fold(n([
    { type: 'todo', todos: [{ text: 'A', state: 'doing' }] },
    { type: 'tool', id: 't1', status: 'ok', body: { kind: 'read', path: '/a' } },
    { type: 'todo', todos: [{ text: 'A', state: 'done' }] },
  ], 10), fold(TURN))
  const todos = chat.items.filter((x) => x.t === 'todo')
  assert.equal(todos.length, 1)
  assert.deepEqual(chat.items.at(-1), { t: 'todo', id: 'todo', todos: [{ text: 'A', state: 'done' }] })
})

test('a plan is a plan card', () => {
  const chat = fold(n([{ type: 'plan', id: 'p1', md: '# Plan' }], 10), fold(TURN))
  assert.deepEqual(chat.items.at(-1), { t: 'plan', id: 'p1', md: '# Plan' })
})

test('a failed turn settles thinking without inventing a tool result', () => {
  const chat = fold(n([
    { type: 'thinking_start', id: 'm2:0' },
    { type: 'tool', id: 't1', status: 'running', body: { kind: 'command', cmd: 'sleep 9', output: '' } },
    { type: 'turn_end', ok: false, error: 'aborted' },
  ], 10), fold(TURN))
  assert.equal(chat.items.find((x) => x.t === 'thinking').live, false)
  assert.equal(chat.items.find((x) => x.t === 'tool').status, 'unknown')
})

test('a real turn with tools folds into the items the pane draws, in order', async () => {
  const { readFileSync } = await import('node:fs')
  const { createClaude } = await import('../mods/deck-chat/lib/claude.js')
  const lines = readFileSync(new URL('./fixtures/claude-tools-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
  const events = []
  const adapter = createClaude({ cwd: '/work', sessionId: 'S1' }, { emit: (e) => events.push(e), write: () => {}, log: () => {}, status: () => {} })
  for (const l of lines) adapter.line(l)
  const chat = fold(n(events))
  const shape = chat.items.map((x) => (x.t === 'tool' ? `${x.body.kind}:${x.status}` : x.t))
  assert.deepEqual(shape, [
    'user', 'thinking', 'thinking',
    'read:ok', 'search:ok', 'edit:ok', 'edit:ok', 'command:ok', 'command:err', 'thinking',
    'todo', 'text',
    'user', 'thinking', 'search:ok', 'thinking', 'text',
  ])
  assert.ok(chat.items.every((x) => !x.live && !x.streaming && x.status !== 'running'))
  assert.deepEqual(chat.items.find((x) => x.t === 'todo').todos.map((x) => x.state), ['done', 'done', 'done'])
  assert.ok(chat.items.filter((x) => x.t === 'text')[0].md.includes('```js\n  return exp * 1000 <= clock.now()\n```'))
})

test('a turn opens with a line naming the model and effort that answer it, by the name the CLI lists', () => {
  const chat = fold(n([
    { type: 'session', kind: 'claude', models: [{ id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: ['low', 'high'] }] },
    { type: 'turn_start' },
    { type: 'user', id: 'you-1', text: 'hi' },
    { type: 'meta', model: 'claude-haiku-5-5', effort: 'low' },
    { type: 'turn_end', ok: true },
    { type: 'turn_start' },
    { type: 'user', id: 'you-2', text: 'again' },
    { type: 'meta', model: 'claude-haiku-4-5-20251001', effort: null },
  ]))
  assert.deepEqual(chat.items.filter((x) => x.t === 'meta'), [
    { t: 'meta', id: 'meta-4', model: 'Haiku 5.5', effort: 'low' },
    { t: 'meta', id: 'meta-8', model: 'claude-haiku-4-5-20251001', effort: null },
  ])
  assert.deepEqual(chat.items.map((x) => x.t), ['user', 'meta', 'user', 'meta'])
})

test('a plan already shown as a plan card is not repeated on the card that asks to approve it', () => {
  const chat = fold(n([
    { type: 'plan', id: 'toolu_p', md: '# Plan' },
    { type: 'question', id: 'q1', kind: 'plan', plan: '# Plan', toolUseId: 'toolu_p' },
    { type: 'question', id: 'q2', kind: 'plan', plan: '# Other', toolUseId: 'toolu_x' },
  ], 10), fold(TURN))
  assert.equal(chat.items.find((x) => x.id === 'q1').planShown, true)
  assert.equal(chat.items.find((x) => x.id === 'q2').planShown, undefined)
  assert.deepEqual(chat.items.filter((x) => x.t === 'plan').map((x) => x.md), ['# Plan'])
})

// ---- Subtasks

const SUB = n([
  { type: 'turn_start' },
  { type: 'user', id: 'you-1', text: 'Survey the layouts' },
  { type: 'subtask', id: 'g1', status: 'running', title: '' },
  { type: 'subtask', id: 'g1', status: 'running', title: 'Survey layouts' },
  { type: 'subtask', id: 'g1', agent: 'a1' },
  { type: 'user', id: 'u1', parent: 'g1', text: 'List the layouts.' },
  { type: 'tool', id: 'b1', parent: 'g1', status: 'running', body: { kind: 'command', cmd: 'ls', output: '' } },
  { type: 'tool', id: 'b1', parent: 'g1', status: 'ok', body: { kind: 'command', cmd: 'ls', output: 'deck.json', exit: 0 } },
  { type: 'thinking_start', id: 'k1', parent: 'g1' },
  { type: 'thinking_delta', id: 'k1', parent: 'g1', text: 'One layout.' },
  { type: 'thinking_end', id: 'k1', parent: 'g1' },
  { type: 'text_start', id: 'x1', parent: 'g1' },
  { type: 'text_delta', id: 'x1', parent: 'g1', text: 'Only deck.json.' },
  { type: 'text_end', id: 'x1', parent: 'g1' },
])

test('a Subtask is a card holding its own conversation, which stays out of the main one', () => {
  const chat = fold(SUB)
  assert.deepEqual(chat.items, [
    { t: 'user', id: 'you-1', text: 'Survey the layouts' },
    {
      t: 'subtask', id: 'g1', status: 'running', title: 'Survey layouts', agent: 'a1', items: [
        { t: 'user', id: 'u1', text: 'List the layouts.' },
        { t: 'tool', id: 'b1', status: 'ok', body: { kind: 'command', cmd: 'ls', output: 'deck.json', exit: 0 } },
        // A subagent's thinking comes whole: how long it took is not known.
        { t: 'thinking', id: 'k1', text: 'One layout.', secs: 0, live: false, since: null },
        { t: 'text', id: 'x1', md: 'Only deck.json.', streaming: false },
      ],
    },
  ])
})

test('a Subtask that finishes keeps its conversation and takes its report', () => {
  const chat = fold(n([{ type: 'subtask', id: 'g1', status: 'ok', result: 'Only deck.json.', steps: 1 }], 20), fold(SUB))
  const card = chat.items[1]
  assert.equal(card.status, 'ok')
  assert.equal(card.result, 'Only deck.json.')
  assert.equal(card.steps, 1)
  assert.equal(card.title, 'Survey layouts')
  assert.equal(card.items.length, 4)
})

test('a Subtask inside a Subtask folds into its parent’s conversation', () => {
  const chat = fold(n([
    { type: 'subtask', id: 'g2', parent: 'g1', status: 'running', title: 'Look deeper' },
    { type: 'tool', id: 'r2', parent: 'g2', status: 'ok', body: { kind: 'read', path: 'a.json', lines: 3 } },
  ], 20), fold(SUB))
  const inner = chat.items[1].items.at(-1)
  assert.deepEqual(inner, { t: 'subtask', id: 'g2', status: 'running', title: 'Look deeper', items: [{ t: 'tool', id: 'r2', status: 'ok', body: { kind: 'read', path: 'a.json', lines: 3 } }] })
  assert.equal(chat.items.length, 2)
})

test('events of a Subtask the chat doesn’t have are dropped', () => {
  const chat = fold(n([{ type: 'tool', id: 'b9', parent: 'nope', status: 'ok', body: { kind: 'read', path: 'x' } }], 20), fold(SUB))
  assert.deepEqual(chat.items, fold(SUB).items)
})

test('a turn that ends stops a Subtask still running in it, but not one in the background; the agent’s end stops both', () => {
  const running = fold(n([
    { type: 'subtask', id: 'g2', status: 'running', title: 'Later', background: true },
    { type: 'tool', id: 'b2', parent: 'g2', status: 'running', body: { kind: 'command', cmd: 'sleep 9', output: '' } },
    { type: 'tool', id: 'b3', parent: 'g1', status: 'running', body: { kind: 'command', cmd: 'sleep 9', output: '' } },
  ], 20), fold(SUB))
  const turned = fold(n([{ type: 'turn_end', ok: false, error: 'aborted' }], 30), running)
  const [fg, bg] = turned.items.filter((x) => x.t === 'subtask')
  assert.equal(fg.status, 'err')
  assert.equal(fg.items.find((x) => x.id === 'b3').status, 'unknown')
  assert.equal(bg.status, 'running')
  assert.equal(bg.items[0].status, 'running')
  const gone = fold(n([{ type: 'exit', code: 0, signal: null, stderr: '' }], 40), turned)
  const [, bgEnded] = gone.items.filter((x) => x.t === 'subtask')
  assert.equal(bgEnded.status, 'err')
  assert.equal(bgEnded.items[0].status, 'unknown')
})

test('a real session with Subtasks folds into cards that hold what their subagents did', async () => {
  const { readFileSync } = await import('node:fs')
  const { createClaude } = await import('../mods/deck-chat/lib/claude.js')
  const lines = readFileSync(new URL('./fixtures/claude-subtask-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
  const events = []
  const adapter = createClaude({ cwd: '/work', sessionId: 'S1' }, { emit: (e) => events.push(e), write: () => {}, log: () => {}, status: () => {} })
  for (const l of lines) adapter.line(l)
  const chat = fold(n(events))
  assert.deepEqual(chat.items.map((x) => x.t), ['user', 'subtask', 'thinking', 'text', 'user', 'subtask', 'text', 'text'])
  const [fg, bg] = chat.items.filter((x) => x.t === 'subtask')
  for (const sub of [fg, bg]) {
    assert.equal(sub.status, 'ok')
    assert.deepEqual(sub.items.map((x) => (x.t === 'tool' ? `${x.body.kind}:${x.status}` : x.t)), ['user', 'command:ok', 'thinking', 'text'])
  }
  assert.equal(fg.title, 'Run ls and report filenames')
  assert.equal(fg.steps, 1)
  assert.equal(bg.background, true)
  assert.ok(bg.result.startsWith('The directory listing contains two files'))
})

test('a context boundary is a divider, in history and live alike', () => {
  const chat = fold(n([{ type: 'user', id: 'you-1', text: 'a' }, { type: 'boundary', kind: 'compact' }]))
  assert.deepEqual(chat.items.at(-1), { t: 'divider', id: 'boundary-2', kind: 'compact' })
})

// A chat that began with a Handoff Packet (another agent's work handed to this one) shows the
// person's own words, under a line saying where the work came from, as its history does.
test('a message that is a Handoff Packet is a handoff line and the person’s own words', () => {
  const packet = '<herdr-handoff v="2" from="w1:t2" program="Claude Code" model="claude-haiku-5-5" folder="/w">\nHandoff from w1:t2.\n[you] old\n</herdr-handoff>\n\nUser message:\nCarry on'
  const chat = fold(n([{ type: 'user', id: 'you-1', text: packet }]))
  assert.deepEqual(chat.items, [
    { t: 'divider', id: 'you-1.h', kind: 'handoff', from: 'Claude Code', model: 'claude-haiku-5-5' },
    { t: 'user', id: 'you-1', text: 'Carry on' },
  ])
})
