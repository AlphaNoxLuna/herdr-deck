import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCodex } from '../mods/deck-chat/lib/codex.js'
import { ChatPermissions, handoffState } from '../mods/deck-chat/lib/models.js'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'

// Real turns from `codex app-server` 0.177.4 (gpt-5.6-luna, low effort) on a test thread, recorded
// with notes/probe's driver and cut to what the chat sees: every line the server printed in each turn
// (`in`), the client's requests and answers (`out`), hooks, moderation and rate limits left out,
// paths shortened. Two threads: T1 ran with approvals `untrusted` and a read-only sandbox, T3 with
// the config's (`never`, full access) and presets sent per turn.
const ROWS = readFileSync(new URL('./fixtures/codex-turns.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const T1 = '01a2762e-3dd2-74d1-8821-2ac5f8c3fe4e'
const T3 = '01a27632-f3fa-7312-907f-cf16c9e1620b'
const CHILD = '01a2762f-5a7c-7411-96de-51ac7a2efe24'

/** model/list (part of the real one): the default, a cheap one, one that takes no effort, one without pictures. */
const MODELS = {
  data: [
    { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', hidden: false, isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].map((reasoningEffort) => ({ reasoningEffort })), inputModalities: ['text', 'image', 'audio'] },
    { id: 'gpt-5.6-luna', model: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', hidden: false, isDefault: false, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'].map((reasoningEffort) => ({ reasoningEffort })), inputModalities: ['text', 'image'] },
    { id: 'gpt-4o-audio-preview', model: 'gpt-4o-audio-preview', displayName: 'gpt-4o-audio-preview', hidden: false, isDefault: false, defaultReasoningEffort: 'none', supportedReasoningEfforts: [{ reasoningEffort: 'none' }], inputModalities: ['text', 'image'] },
    { id: 'words-only', model: 'words-only', displayName: 'Words only', hidden: false, isDefault: false, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }], inputModalities: ['text'] },
    { id: 'secret', model: 'secret', displayName: 'Secret', hidden: true, supportedReasoningEfforts: [] },
  ],
  nextCursor: null,
}

/** thread/start's reply for T1, as recorded. */
const STARTED = (id = T1) => ({
  thread: { id, path: `/home/.codex/sessions/2026/12/15/rollout-2026-12-15T04-11-12-${id}.jsonl` },
  model: 'gpt-5.6-luna', modelProvider: 'OpenAI', cwd: '/work', approvalPolicy: 'untrusted', approvalsReviewer: 'user',
  sandbox: { type: 'readOnly', networkAccess: false }, reasoningEffort: 'high',
})

/** An adapter whose output is recorded: events for the pane, lines for the server, log lines, states. */
function harness(opts = {}) {
  const r = { events: [], writes: [], logs: [], states: [] }
  r.adapter = createCodex({ cwd: '/work', ...opts }, {
    emit: (e) => r.events.push(e),
    write: (o) => r.writes.push(o),
    log: (s) => r.logs.push(s),
    status: (state, kind) => r.states.push(kind ? `${state}:${kind}` : state),
  })
  return r
}

const tick = () => new Promise((res) => setImmediate(res))
const feed = (r, msg) => r.adapter.line(JSON.stringify(msg))
/** The adapter's newest request for `method`, answered with `result` (or `error`). */
async function reply(r, method, result, error) {
  await tick()
  const w = [...r.writes].reverse().find((x) => x.method === method && x.id !== undefined)
  assert.ok(w, `no ${method} request in ${JSON.stringify(r.writes.map((x) => x.method))}`)
  feed(r, error ? { id: w.id, error } : { id: w.id, result })
  await tick()
  return w
}

/** Started, initialized, models (and `skills`, if given) listed and thread `id` open; what that said is cleared. */
async function boot(r, id = T1, { skills } = {}) {
  r.adapter.start()
  await reply(r, 'initialize', { userAgent: 'deck_chat/0.177.4', codexHome: '/home/.codex', platformFamily: 'unix', platformOs: 'macos' })
  await reply(r, 'model/list', MODELS)
  if (skills) await reply(r, 'skills/list', skills)
  await reply(r, 'thread/start', STARTED(id))
  r.events.length = 0
  r.writes.length = 0
  r.logs.length = 0
  r.states.length = 0
}

/**
 * Feeds the server's lines of a recorded turn. At each request the server made, `answer(msg)` runs
 * before the lines after it, as the person would answer the card while Codex waits.
 */
async function play(r, turn, answer = () => {}) {
  for (const row of ROWS.filter((x) => x.turn === turn && x.dir === 'in')) {
    feed(r, row.msg)
    if (row.msg.method && row.msg.id !== undefined) {
      await answer(row.msg)
      await tick()
    }
  }
  await tick()
}

/** What the turn shows: the events folded as the pane folds them. */
const fold = (events) => events.reduce((c, e, i) => reduce(c, { seq: i + 1, at: i, ...e }), emptyChat())
const send = (r, cmd) => r.adapter.command({ type: 'send', ...cmd })
const turnStart = (r) => r.writes.find((w) => w.method === 'turn/start')

test('a chat drives `codex app-server`', () => {
  const { adapter } = harness()
  assert.deepEqual(adapter.spawn, { command: 'codex', args: ['app-server'] })
})

test('on start the pane learns what this agent is and that it is idle; Codex is asked to start, quietly', async () => {
  const r = harness()
  r.adapter.start()
  assert.deepEqual(r.events, [{ type: 'session', kind: 'codex', app: 'codex', cwd: '/work', images: false, commands: [{ name: 'compact', about: '', hint: '' }] }])
  assert.deepEqual(r.states, ['idle'])
  const init = r.writes[0]
  assert.equal(init.method, 'initialize')
  // Codex's JSON-RPC has no "jsonrpc" field.
  assert.ok(!('jsonrpc' in init))
  assert.equal(init.params.capabilities.experimentalApi, true)
  assert.ok(init.params.capabilities.optOutNotificationMethods.includes('hook/started'))
  await reply(r, 'initialize', {})
  assert.deepEqual(r.writes.slice(1).map((w) => w.method), ['initialized', 'model/list', 'skills/list', 'thread/start'])
  assert.deepEqual(r.writes.at(-1).params, { cwd: '/work' })
})

/** skills/list for /work (part of a real one from codex-cli 0.180.0), with one skill turned off. */
const SKILLS = {
  data: [{
    cwd: '/work',
    errors: [],
    skills: [
      { name: 'forge:bro', description: 'Restate the last message in plain human language, with no jargon. Use when…', shortDescription: null, interface: { shortDescription: 'Restate the last message in plain human language' }, enabled: true, scope: 'user', pluginId: 'forge@forge-dev', path: '/home/.codex/plugins/cache/forge-dev/forge/1.1.0/skills/bro/SKILL.md' },
      { name: 'design-md', description: 'Analyze Stitch projects and synthesize a semantic design system', enabled: true, scope: 'user', pluginId: null, path: '/home/.codex/skills/design-md/SKILL.md' },
      { name: 'off', description: 'Turned off', enabled: false, scope: 'user', path: '/home/.codex/skills/off/SKILL.md' },
      // The same name found in another folder too (`.agents/skills` and `.codex/skills`): listed once.
      { name: 'design-md', description: 'Another copy', enabled: true, scope: 'repo', path: '/work/.agents/skills/design-md/SKILL.md' },
    ],
  }],
}

test('the / menu lists the skills Codex finds for the chat’s folder; a message starting with one hands Codex that skill', async () => {
  const r = harness()
  r.adapter.start()
  await reply(r, 'initialize', {})
  const ask = await reply(r, 'skills/list', SKILLS)
  assert.deepEqual(ask.params, { cwds: ['/work'] })
  assert.deepEqual(fold(r.events).session.commands, [
    { name: 'compact', about: '', hint: '' },
    { name: 'forge:bro', about: 'Restate the last message in plain human language', hint: '' },
    { name: 'design-md', about: 'Analyze Stitch projects and synthesize a semantic design system', hint: '' },
  ])
  await reply(r, 'thread/start', STARTED())
  send(r, { text: '/forge:bro what changed?' })
  await tick()
  // Written `$name`, as Codex's own input box writes a skill it hands over.
  assert.deepEqual(turnStart(r).params.input, [
    { type: 'skill', name: 'forge:bro', path: '/home/.codex/plugins/cache/forge-dev/forge/1.1.0/skills/bro/SKILL.md' },
    { type: 'text', text: '$forge:bro what changed?' },
  ])
})

test('a skill Codex finds in two folders is the first one it lists', async () => {
  const r = harness()
  await boot(r, T1, { skills: SKILLS })
  send(r, { text: '/design-md' })
  await tick()
  assert.deepEqual(turnStart(r).params.input[0], { type: 'skill', name: 'design-md', path: '/home/.codex/skills/design-md/SKILL.md' })
})

test('a / word that is no skill Codex listed goes as plain words', async () => {
  const r = harness()
  await boot(r, T1, { skills: SKILLS })
  send(r, { text: '/off please' })
  await tick()
  assert.deepEqual(turnStart(r).params.input, [{ type: 'text', text: '/off please' }])
})

test('a chat handed over opens its thread in the preset carried over to it, which its turns then carry', async () => {
  const r = harness({ mode: 'full-access' })
  r.adapter.start()
  await reply(r, 'initialize', {})
  await reply(r, 'model/list', MODELS)
  const ask = await reply(r, 'thread/start', { ...STARTED(), approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } })
  assert.deepEqual(ask.params, { cwd: '/work', approvalPolicy: 'never', sandbox: 'danger-full-access' })
  assert.equal(fold(r.events).session.permissionMode, 'full-access')
})

test('Edit freely starts Codex in Auto and the first turn uses the same approval and sandbox', async () => {
  const choice = new ChatPermissions()
  const target = choice.forSwitch({ kind: 'claude', permissionMode: 'acceptEdits' }, 'codex')
  const r = harness({ mode: target.mode })
  r.adapter.start()
  await reply(r, 'initialize', {})
  const ask = await reply(r, 'thread/start', { ...STARTED(), approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' } })
  assert.deepEqual(ask.params, { cwd: '/work', approvalPolicy: 'on-request', sandbox: 'workspace-write' })
  assert.equal(handoffState(fold(r.events), target), 'ready')
  send(r, { text: 'continue' })
  await tick()
  choice.commit(target)
  assert.equal(fold(r.events).session.permissionMode, 'auto')
  assert.equal(turnStart(r).params.approvalPolicy, 'on-request')
  assert.equal(turnStart(r).params.sandboxPolicy.type, 'workspaceWrite')
  assert.equal(choice.forSwitch(fold(r.events).session, 'claude').mode, 'acceptEdits')
})

test('once the thread is open the session has its id, model and effort, the models Codex lists, and the preset in use', async () => {
  const r = harness({ model: 'gpt-5.6-luna' })
  r.adapter.start()
  await reply(r, 'initialize', {})
  await reply(r, 'model/list', MODELS)
  const ask = await reply(r, 'thread/start', STARTED())
  assert.equal(ask.params.model, 'gpt-5.6-luna')
  const s = fold(r.events).session
  assert.equal(s.sessionId, T1)
  assert.equal(s.model, 'gpt-5.6-luna')
  assert.equal(s.effort, 'high')
  // Approvals `untrusted` with a read-only sandbox are none of the presets: the chip says both.
  assert.equal(s.permissionMode, 'untrusted · read-only')
  assert.deepEqual(s.models, [
    { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'] },
    { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    // Its only level is "none": it takes no effort.
    { id: 'gpt-4o-audio-preview', name: 'gpt-4o-audio-preview', efforts: [] },
    { id: 'words-only', name: 'Words only', efforts: ['low'] },
  ])
  assert.equal(s.images, true)
})

test('a message is a turn: shown at once, then turn/start with its words, the model, effort and the preset in use', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'Reply with just the word hi.' })
  assert.deepEqual(r.events, [{ type: 'turn_start' }, { type: 'user', id: 'you-1', text: 'Reply with just the word hi.' }])
  assert.deepEqual(r.states, ['working'])
  await tick()
  assert.deepEqual(r.events.at(-1), { type: 'meta', model: 'gpt-5.6-luna', effort: 'high' })
  assert.deepEqual(turnStart(r).params, {
    threadId: T1, input: [{ type: 'text', text: 'Reply with just the word hi.' }],
    model: 'gpt-5.6-luna', effort: 'high', summary: 'auto',
    // A resumed thread forgets them: every turn carries them.
    approvalPolicy: 'untrusted', sandboxPolicy: { type: 'readOnly', networkAccess: false }, approvalsReviewer: 'user',
  })
})

test('the answer streams in as Codex writes it, and the turn ends with how long it took', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'Reply with just the word hi.', model: 'gpt-5.6-luna', effort: 'low' })
  await tick()
  r.events.length = 0
  await play(r, 'hi')
  const id = 'msg_06cf904565c3747e016b204d63965c87d09412c80fb82945ed'
  const shown = r.events.filter((e) => e.type !== 'session')
  assert.deepEqual(shown.slice(0, 3), [{ type: 'text_start', id }, { type: 'text_delta', id, text: 'hi' }, { type: 'text_end', id }])
  assert.equal(shown[3].type, 'turn_end')
  assert.equal(shown[3].ok, true)
  assert.equal(shown[3].ms, 3490)
  assert.equal(shown[3].usage.last.outputTokens, 5)
  assert.equal(r.states.at(-1), 'idle')
  // What Codex applied for the turn is what the chips show: the staged effort, no longer NEXT.
  assert.equal(fold(r.events).session.effort, 'low')
})

test('a staged model and effort go with the message; an effort the model doesn’t take falls back to its own, and one that takes none gets none', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'a', model: 'gpt-6.3-astra', effort: 'ultra' })
  await tick()
  assert.equal(turnStart(r).params.model, 'gpt-6.3-astra')
  assert.equal(turnStart(r).params.effort, 'ultra')
  r.writes.length = 0
  // In use: high, which this one doesn't list.
  send(r, { text: 'b', model: 'words-only' })
  await tick()
  assert.equal(turnStart(r).params.effort, 'low')
  r.writes.length = 0
  send(r, { text: 'c', model: 'gpt-4o-audio-preview' })
  await tick()
  assert.ok(!('effort' in turnStart(r).params))
  assert.ok(!('summary' in turnStart(r).params))
  assert.deepEqual(r.events.filter((e) => e.type === 'meta').at(-1), { type: 'meta', model: 'gpt-4o-audio-preview', effort: null })
})

test('pictures go as data URLs ahead of the words; the pane is told which, without their bytes; a model without pictures says so', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'What color is this image? One word.', images: [{ mediaType: 'image/png', data: 'iVBORw0K', ref: '/pane/1.png' }] })
  assert.deepEqual(r.events[1], { type: 'user', id: 'you-1', text: 'What color is this image? One word.', images: [{ mediaType: 'image/png' }] })
  await tick()
  assert.deepEqual(turnStart(r).params.input, [
    { type: 'image', url: 'data:image/png;base64,iVBORw0K' },
    { type: 'text', text: 'What color is this image? One word.' },
  ])
  feed(r, { method: 'thread/settings/updated', params: { threadId: T1, threadSettings: { model: 'words-only', effort: 'low', approvalPolicy: 'untrusted', sandboxPolicy: { type: 'readOnly' } } } })
  assert.equal(fold(r.events).session.images, false)
})

test('thinking streams from its summary, a paragraph per part', async () => {
  const r = harness()
  await boot(r, T3)
  send(r, { text: 'Think briefly: is 391 a prime?' })
  await tick()
  r.events.length = 0
  await play(r, 'summary')
  const chat = fold(r.events)
  const thinking = chat.items.find((x) => x.t === 'thinking')
  assert.equal(thinking.text, '**Identifying factors of 391 as 17 and 23**')
  assert.equal(thinking.live, false)
  assert.equal(chat.items.find((x) => x.t === 'text').md, 'No. `391 = 17 × 23`.')
  // Reasoning without a summary (most of Codex's) makes no empty thinking row.
  const r2 = harness()
  await boot(r2)
  await play(r2, 'cmd-accept', (m) => r2.adapter.command({ type: 'answer', id: `ask-${m.id}`, choice: 'once' }))
  assert.ok(!r2.events.some((e) => e.type === 'thinking_start'))
})

test('a command Codex asks about is an approval card; allowing it once tells Codex `accept`, and the command shows how it ran', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'Run the shell command `touch b.txt`' })
  await tick()
  r.events.length = 0
  r.states.length = 0
  let card
  await play(r, 'cmd-accept', (m) => {
    card = r.events.find((e) => e.type === 'approval')
    assert.deepEqual(r.states.at(-1), 'blocked:permission')
    r.writes.length = 0
    r.adapter.command({ type: 'answer', id: card.id, choice: 'once' })
    assert.deepEqual(r.writes, [{ id: m.id, result: { decision: 'accept' } }])
  })
  assert.deepEqual(card, {
    type: 'approval', id: 'ask-0', tool: 'shell', detail: 'touch b.txt', always: 'touch b.txt',
    toolUseId: 'exec-a5d5da2b-483f-497b-8694-28d714f22b75',
  })
  assert.deepEqual(r.events.find((e) => e.type === 'answered'), { type: 'answered', id: 'ask-0', choice: 'once' })
  assert.deepEqual(r.events.filter((e) => e.type === 'tool').at(-1), {
    type: 'tool', id: 'exec-a5d5da2b-483f-497b-8694-28d714f22b75', status: 'ok', body: { kind: 'command', cmd: 'touch b.txt', output: '', exit: 0 },
  })
  assert.deepEqual(r.states, ['blocked:permission', 'working', 'idle'])
})

test('“always” approves for this session only; “deny” interrupts the turn and leaves a declined command', async () => {
  const r = harness()
  await boot(r)
  await play(r, 'session1', (m) => {
    r.writes.length = 0
    r.adapter.command({ type: 'answer', id: `ask-${m.id}`, choice: 'always' })
    assert.deepEqual(r.writes, [{ id: m.id, result: { decision: 'acceptForSession' } }])
  })
  const r3 = harness()
  await boot(r3, T3)
  send(r3, { text: 'Run `rm n.txt` outside the sandbox' })
  await tick()
  r3.events.length = 0
  await play(r3, 'cancel', (m) => {
    assert.match(r3.events.find((e) => e.type === 'approval').about, /rm n\.txt/)
    r3.writes.length = 0
    r3.adapter.command({ type: 'answer', id: `ask-${m.id}`, choice: 'deny' })
    assert.deepEqual(r3.writes, [{ id: m.id, result: { decision: 'cancel' } }])
  })
  const end = r3.events.find((e) => e.type === 'turn_end')
  assert.equal(end.ok, false)
  assert.equal(end.interrupted, true)
  assert.equal(r3.events.filter((e) => e.type === 'tool').at(-1).status, 'declined')
})

test('an edit Codex asks about names its file; its card is the patch’s diff', async () => {
  const r = harness()
  await boot(r)
  await play(r, 'patch', (m) => r.adapter.command({ type: 'answer', id: `ask-${m.id}`, choice: 'once' }))
  const card = r.events.find((e) => e.type === 'approval')
  assert.equal(card.tool, 'apply_patch')
  assert.equal(card.detail, '/work/a.txt')
  assert.deepEqual(r.events.filter((e) => e.type === 'tool').at(-1), {
    type: 'tool', id: 'exec-6af9005f-1a21-4482-b770-8a6f473a8721', status: 'ok',
    body: { kind: 'edit', path: '/work/a.txt', diff: '@@ -1,2 +1,2 @@\n hello\n-world\n+there', add: 1, del: 1 },
  })
})

test('one patch that adds a file and deletes another is a card per file', async () => {
  const r = harness()
  await boot(r, T3)
  await play(r, 'add-delete')
  const cards = new Map(r.events.filter((e) => e.type === 'tool' && e.body.kind === 'edit').map((e) => [e.id, e]))
  assert.deepEqual([...cards.values()].map((e) => [e.id, e.status, e.body.path, e.body.diff]), [
    ['exec-893cd9c8-6206-49eb-9e88-b245893f4b24', 'ok', '/work/b.txt', ''],
    ['exec-893cd9c8-6206-49eb-9e88-b245893f4b24:1', 'ok', '/work/n.txt', '@@ -0,0 +1,2 @@\n+one\n+two'],
  ])
})

test('commands Codex knows only read or search are read and search cards; a long output keeps its end', async () => {
  const r = harness()
  await boot(r, T3)
  await play(r, 'cmds')
  const done = r.events.filter((e) => e.type === 'tool' && e.status !== 'running').map((e) => e.body)
  assert.deepEqual(done[0], { kind: 'read', path: '/work/a.txt', lines: 2 })
  assert.deepEqual(done[1], { kind: 'search', pattern: 'grep -n hello a.txt', hits: '1:hello' })
  assert.equal(done[2].kind, 'command')
  assert.equal(done[2].cmd, 'seq 1 400')
  assert.equal(done[2].exit, 0)
  assert.equal(done[2].earlier, 200)
  assert.equal(done[2].output.split('\n')[0], '201')
})

test('a question Codex asks is a question card; the picks go back as its options’ labels, words of their own after them', async () => {
  const r = harness()
  await boot(r)
  let card
  await play(r, 'ask', (m) => {
    card = r.events.find((e) => e.type === 'question')
    assert.equal(r.states.at(-1), 'blocked:question')
    r.writes.length = 0
    r.adapter.command({ type: 'answer', id: card.id, answers: [{ picks: [0], other: ' crimson ' }] })
    assert.deepEqual(r.writes, [{ id: m.id, result: { answers: { colour: { answers: ['Red', 'crimson'] } } } }])
  })
  assert.deepEqual(card, {
    type: 'question', id: 'ask-5', toolUseId: 'exec-896e3bd2-577b-4b1e-a5a3-5ef630a10c00',
    questions: [{ text: 'Which colour do you like?', header: 'Colour', options: [{ label: 'Red', about: 'Choose red.' }, { label: 'Blue', about: 'Choose blue.' }] }],
  })
  // A wrong number of answers says nothing to Codex.
  const r2 = harness()
  await boot(r2)
  await play(r2, 'ask', () => {
    r2.writes.length = 0
    r2.adapter.command({ type: 'answer', id: 'ask-5', answers: [] })
    assert.deepEqual(r2.writes, [])
  })
})

test('a card Codex no longer waits on (answered elsewhere, or its turn stopped) is withdrawn', async () => {
  const r = harness()
  await boot(r)
  await play(r, 'cmd-decline')
  assert.deepEqual(r.events.filter((e) => e.type === 'answered'), [{ type: 'answered', id: 'ask-1', cancelled: true }])
})

test('a Subtask is a card holding its subagent’s own thread: what it was told and said, then its report', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'Spawn exactly one sub-agent' })
  await tick()
  r.events.length = 0
  await play(r, 'subagent')
  const sub = 'exec-2bf0a4d1-f1ff-4294-8c6c-970d67b2f8b3'
  const chat = fold([{ type: 'turn_start' }, ...r.events])
  const card = chat.items.find((x) => x.t === 'subtask')
  assert.deepEqual({ ...card, items: card.items.map((x) => [x.t, x.text ?? x.md]) }, {
    t: 'subtask', id: sub, status: 'ok', title: 'Reply with just the word pong.', background: true, agent: CHILD, result: 'pong',
    items: [['user', 'Reply with just the word pong.'], ['text', 'pong']],
  })
  // Nothing of the subagent's lands in the main conversation.
  assert.deepEqual(chat.items.filter((x) => x.t !== 'subtask').map((x) => [x.t, x.md]), [['text', 'pong']])
  assert.ok(r.events.filter((e) => e.type === 'text_start' && e.id.startsWith('msg_031')).every((e) => e.parent === sub))
})

test('a Subtask’s thread that speaks before its card names it is heard once it does', async () => {
  const r = harness()
  await boot(r)
  const rows = ROWS.filter((x) => x.turn === 'subagent' && x.dir === 'in').map((x) => x.msg)
  const spawn = rows.findIndex((m) => m.method === 'item/completed' && m.params.item.tool === 'spawnAgent')
  const child = rows.filter((m) => m.params?.threadId === CHILD)
  for (const m of child) feed(r, m)
  assert.ok(!r.events.some((e) => e.parent))
  feed(r, rows[spawn])
  assert.deepEqual(r.events.filter((e) => e.type === 'text_delta' && e.parent).map((e) => e.text), ['pong'])
})

test('stop before Codex says the turn started waits for it: then turn/interrupt, and the turn ends as stopped', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: 'Write the numbers from 1 to 200' })
  await tick()
  r.adapter.command({ type: 'interrupt' })
  assert.ok(!r.writes.some((w) => w.method === 'turn/interrupt'))
  r.events.length = 0
  await play(r, 'interrupt')
  const stop = r.writes.find((w) => w.method === 'turn/interrupt')
  assert.deepEqual(stop.params, { threadId: T1, turnId: '01a2762f-8c88-7b42-9504-d07e1c9131dc' })
  const end = r.events.find((e) => e.type === 'turn_end')
  assert.equal(end.ok, false)
  assert.equal(end.interrupted, true)
  assert.equal(fold([{ type: 'turn_start' }, ...r.events]).items.at(-1).interrupted, true)
  // Nothing running: stop does nothing.
  r.writes.length = 0
  r.adapter.command({ type: 'interrupt' })
  assert.deepEqual(r.writes, [])
})

test('interrupt only targets terminals of commands still open in that turn and a late exit remains authoritative', async () => {
  const r = harness()
  await boot(r)
  const turn = { id: 't' }
  const event = (method, item) => feed(r, { method, params: { threadId: T1, turnId: 't', turn, item } })
  const command = { type: 'commandExecution', id: 'cmd', command: 'sleep 90', status: 'inProgress', processId: '71' }
  event('turn/started')
  event('item/started', command)
  event('item/started', { ...command, id: 'done', processId: '72' })
  event('item/started', { ...command, id: 'stale', processId: '73' })
  r.adapter.command({ type: 'interrupt' })
  turn.status = 'interrupted'
  event('turn/completed')
  const stopped = fold(r.events)
  assert.equal(stopped.outcome, 'interrupted')
  assert.equal(stopped.items[0].status, 'unknown')
  event('item/completed', { ...command, id: 'done', status: 'completed', exitCode: 0 })
  const list = await reply(r, 'thread/backgroundTerminals/list', {
    data: [{ itemId: 'done', processId: '72' }, { itemId: 'other', processId: '70' }, { itemId: 'stale', processId: '74' }],
    nextCursor: 'more',
  })
  assert.equal(list.params.threadId, T1)
  await reply(r, 'thread/backgroundTerminals/list', { data: [{ itemId: 'cmd', processId: '71' }] })
  assert.deepEqual(r.writes.filter((w) => w.method.endsWith('/terminate')).map((w) => w.params), [{ threadId: T1, processId: '71' }])
  await reply(r, 'thread/backgroundTerminals/terminate', { terminated: true })
  assert.equal(fold(r.events).items[0].status, 'stopped')
  event('item/completed', { ...command, status: 'completed', exitCode: 0 })
  const chat = fold(r.events)
  assert.equal(chat.outcome, 'interrupted')
  assert.equal(chat.items.at(-1).interrupted, true)
  assert.deepEqual(chat.items.map((x) => x.status), ['ok', 'ok', 'unknown', undefined])
  assert.equal(chat.items[0].body.exit, 0)
})

test('without terminal support a stopped command is unconfirmed until Codex reports its exit', async () => {
  const r = harness()
  await boot(r)
  feed(r, { method: 'turn/started', params: { threadId: T1, turn: { id: 't' } } })
  const item = { type: 'commandExecution', id: 'cmd', command: 'sleep 90', status: 'inProgress' }
  feed(r, { method: 'item/started', params: { threadId: T1, turnId: 't', item } })
  r.adapter.command({ type: 'interrupt' })
  feed(r, { method: 'turn/completed', params: { threadId: T1, turn: { id: 't', status: 'interrupted' } } })
  await reply(r, 'thread/backgroundTerminals/list', null, { message: 'Method not found' })
  assert.equal(fold(r.events).items[0].status, 'unknown')
  assert.ok(!r.writes.some((w) => w.method.endsWith('/terminate') || w.method.endsWith('/clean')))
  feed(r, { method: 'item/completed', params: { threadId: T1, item: { ...item, status: 'failed', exitCode: 9 } } })
  assert.equal(fold(r.events).items[0].status, 'err')
  assert.equal(fold(r.events).items[0].body.exit, 9)
})

test('an earlier turn cannot stop the current one, and a late stop reply cannot overwrite an exit', async () => {
  const r = harness()
  await boot(r)
  const event = (method, params) => feed(r, { method, params: { threadId: T1, ...params } })
  const item = { type: 'commandExecution', id: 'run', command: 'sleep 90', status: 'inProgress', processId: '22' }
  event('turn/started', { turn: { id: 'current' } })
  event('item/started', { turnId: 'current', item })
  r.adapter.command({ type: 'interrupt' })
  event('turn/completed', { turn: { id: 'old', status: 'interrupted' } })
  assert.equal(r.writes.length, 1)
  assert.ok(fold(r.events).turn)
  event('turn/completed', { turn: { id: 'current', status: 'interrupted' } })
  await reply(r, 'thread/backgroundTerminals/list', { data: [{ itemId: 'run', processId: '22' }] })
  event('item/completed', { turnId: 'current', item: { ...item, status: 'completed', exitCode: 0 } })
  await reply(r, 'thread/backgroundTerminals/terminate', { terminated: true })
  assert.equal(fold(r.events).items[0].status, 'ok')
})

test('a turn that fails ends with Codex’s own words; its retries go to the log', async () => {
  const r = harness()
  await boot(r, T3)
  send(r, { text: 'Reply ok.', model: 'no-such-model-x' })
  await tick()
  await play(r, 'bad-model')
  const end = r.events.find((e) => e.type === 'turn_end')
  assert.equal(end.ok, false)
  assert.match(end.error, /Model "no-such-model-x" is not supported/)
  assert.ok(r.logs.some((l) => /Reconnecting\.\.\. 1\/5 \(retrying\)/.test(l)))
})

test('a turn that fails without Codex’s words ends failed with none of Deck’s in their place', async () => {
  const r = harness()
  await boot(r, T3)
  send(r, { text: 'Reply ok.' })
  await tick()
  feed(r, { method: 'turn/started', params: { threadId: T3, turn: { id: 'tf', status: 'inProgress' } } })
  feed(r, { method: 'turn/completed', params: { threadId: T3, turn: { id: 'tf', status: 'failed' } } })
  await tick()
  assert.deepEqual(r.events.find((e) => e.type === 'turn_end'), { type: 'turn_end', ok: false })
})

test('/compact is Codex’s own: the thread compacts as a turn of its own, under a Compacted line', async () => {
  const r = harness()
  await boot(r)
  send(r, { text: '/compact' })
  await tick()
  assert.ok(!r.writes.some((w) => w.method === 'turn/start'))
  assert.deepEqual(r.writes.find((w) => w.method === 'thread/compact/start').params, { threadId: T1 })
  await play(r, 'compact')
  assert.deepEqual(r.events.filter((e) => e.type === 'boundary' || e.type === 'turn_end').map((e) => e.type === 'boundary' ? e.kind : e.ok), ['compact', true])
})

test('a turn Codex starts by itself is followed as one', async () => {
  const r = harness()
  await boot(r)
  await play(r, 'compact')
  assert.deepEqual(r.events.map((e) => e.type).filter((t) => t.startsWith('turn')), ['turn_start', 'turn_end'])
  assert.deepEqual(r.states, ['working', 'idle'])
})

test('/clear is a new thread in the same chat: its id is the session’s, the model, effort and preset stay', async () => {
  const r = harness()
  await boot(r)
  r.adapter.command({ type: 'mode', mode: 'auto' })
  r.adapter.command({ type: 'clear' })
  assert.deepEqual(r.events.at(-1), { type: 'turn_start' })
  const ask = await reply(r, 'thread/start', { ...STARTED('T2'), approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' }, model: 'gpt-6.3-astra', reasoningEffort: 'medium' })
  assert.deepEqual(ask.params, { cwd: '/work', model: 'gpt-5.6-luna', approvalPolicy: 'on-request', sandbox: 'workspace-write' })
  const s = fold(r.events).session
  assert.equal(s.sessionId, 'T2')
  // The new thread's own model and effort (the config's) don't replace the chat's.
  assert.ok(!r.events.some((e) => e.type === 'session' && ('model' in e || 'effort' in e)))
  assert.equal(s.permissionMode, 'auto')
  assert.deepEqual(r.events.slice(-3).map((e) => e.type), ['boundary', 'session', 'turn_end'])
  assert.deepEqual(r.writes.find((w) => w.method === 'thread/unsubscribe').params, { threadId: T1 })
})

test('a preset picked now goes with the next turn', async () => {
  const r = harness()
  await boot(r)
  r.adapter.command({ type: 'mode', mode: 'full-access' })
  assert.equal(fold(r.events).session.permissionMode, 'full-access')
  send(r, { text: 'go' })
  await tick()
  assert.equal(turnStart(r).params.approvalPolicy, 'never')
  assert.deepEqual(turnStart(r).params.sandboxPolicy, { type: 'dangerFullAccess' })
  r.writes.length = 0
  r.adapter.command({ type: 'mode', mode: 'bogus' })
  assert.equal(fold(r.events).session.permissionMode, 'full-access')
})

test('taking a session over resumes its thread without its turns, in the chat’s folder; one another Codex has open fails every message with why', async () => {
  const r = harness({ resume: T1 })
  r.adapter.start()
  assert.equal(r.events[0].sessionId, T1)
  await reply(r, 'initialize', {})
  const ask = await reply(r, 'thread/resume', null, { code: -32600, message: `thread ${T1} already has an active writer` })
  assert.deepEqual(ask.params, { threadId: T1, excludeTurns: true, cwd: '/work' })
  assert.ok(!r.writes.some((w) => w.method === 'thread/start'))
  assert.deepEqual(r.events.at(-1), { type: 'turn_end', ok: false, error: `thread ${T1} already has an active writer` })
  r.writes.length = 0
  send(r, { text: 'hello' })
  await tick()
  assert.ok(!r.writes.some((w) => w.method === 'turn/start'))
  assert.match(r.events.at(-1).error, /active writer/)
  assert.deepEqual(r.states.at(-1), 'idle')
})

test('requests the chat has no card for are answered by the bridge', async () => {
  const r = harness()
  await boot(r)
  feed(r, { id: 40, method: 'item/permissions/requestApproval', params: { threadId: T1 } })
  feed(r, { id: 41, method: 'mcpServer/elicitation/request', params: { threadId: T1, serverName: 'figma' } })
  feed(r, { id: 42, method: 'item/tool/call', params: { threadId: T1 } })
  assert.deepEqual(r.writes, [
    { id: 40, result: { permissions: {}, scope: 'turn', strictAutoReview: true } },
    { id: 41, result: { action: 'decline', content: null } },
    { id: 42, error: { code: -32601, message: 'Unsupported request: item/tool/call' } },
  ])
  assert.ok(r.events.every((e) => e.type !== 'approval'))
})

test('when the server ends, its cards are withdrawn and the pane hears how it ended', async () => {
  const r = harness()
  await boot(r)
  feed(r, ROWS.find((x) => x.turn === 'cmd-accept' && x.msg.method === 'item/commandExecution/requestApproval').msg)
  r.adapter.stderr('ERROR codex: boom\n')
  r.adapter.exit(1, null)
  assert.deepEqual(r.events.slice(-2), [{ type: 'answered', id: 'ask-0', cancelled: true }, { type: 'exit', code: 1, signal: null, stderr: 'ERROR codex: boom' }])
  assert.equal(r.states.at(-1), 'idle')
})

test('the todo list follows the turn’s plan', async () => {
  const r = harness()
  await boot(r)
  feed(r, { method: 'turn/plan/updated', params: { threadId: T1, turnId: 'x', plan: [{ step: 'Cursor', status: 'completed' }, { step: 'Tests', status: 'inProgress' }, { step: 'Docs', status: 'pending' }] } })
  assert.deepEqual(r.events.at(-1), { type: 'todo', todos: [{ text: 'Cursor', state: 'done' }, { text: 'Tests', state: 'doing' }, { text: 'Docs', state: 'todo' }] })
})

test('Codex’s newer multi-agent tools start a Subtask by a task name (subAgentActivity); its thread’s steps go to its card', async () => {
  // As Codex 0.177.4 sent them for a turn on gpt-6.3-astra (multi-agent v2): the prompt goes
  // encrypted, so the card is named after the task.
  const r = harness()
  await boot(r)
  const child = '01a2764d-afe2-7cd3-9194-e32c4142e14e'
  const turnId = '01a2764d-98d8-7ea1-8b1c-419bcaecfcba'
  const started = { type: 'subAgentActivity', id: 'call_LgNTh11YkZsruWKCOCEYQgIg', kind: 'started', agentThreadId: child, agentPath: '/root/count_ls_entries', model: 'gpt-5.6-luna', reasoningEffort: 'low' }
  feed(r, { method: 'item/completed', params: { threadId: T1, turnId, item: started } })
  feed(r, { method: 'turn/started', params: { threadId: child, turn: { id: 'ct1', status: 'inProgress' } } })
  feed(r, { method: 'item/completed', params: { threadId: child, turnId: 'ct1', item: { type: 'commandExecution', id: 'exec-693a', command: "/bin/zsh -lc 'ls'", commandActions: [{ type: 'listFiles', command: 'ls', path: null }], status: 'completed', aggregatedOutput: 'a.txt\napp.txt\n', exitCode: 0 } } })
  feed(r, { method: 'item/completed', params: { threadId: child, turnId: 'ct1', item: { type: 'agentMessage', id: 'msg_c', text: '8 entries.' } } })
  feed(r, { method: 'turn/completed', params: { threadId: child, turn: { id: 'ct1', status: 'completed' } } })
  feed(r, { method: 'item/completed', params: { threadId: T1, turnId, item: { type: 'subAgentActivity', id: 'subagent-completed-1', kind: 'completed', agentThreadId: child, agentPath: '/root/count_ls_entries' } } })
  const card = fold(r.events).items.find((x) => x.t === 'subtask')
  assert.deepEqual({ ...card, items: card.items.map((x) => [x.t, x.md ?? x.body?.cmd]) }, {
    t: 'subtask', id: 'call_LgNTh11YkZsruWKCOCEYQgIg', status: 'ok', title: 'count ls entries', background: true, agent: child, result: '8 entries.',
    items: [['tool', 'ls'], ['text', '8 entries.']],
  })
})
