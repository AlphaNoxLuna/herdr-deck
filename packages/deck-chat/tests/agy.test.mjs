import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgy, agyModels, lastModel, agySettings, formQuestions, formContent } from '../mods/deck-chat/lib/agy.js'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'
import { ChatPermissions, handoffState } from '../mods/deck-chat/lib/models.js'
import { agyLive, agyCard, agyTodos } from '../mods/deck-chat/lib/agytools.js'

// Real `agy acp` 1.5.30 sessions (mac-mini, notes/samples/agy-*.ndjson, paths shortened to /work),
// one message a line as { t, dir: 'out' | 'in', msg }: initialize, session/new, prompts with an
// image, a command, an edit and a cancel; then a second session with thinking, a read and
// update_steps; then session/load's replay, set_mode and a question asked as an elicitation.
const REC = readFileSync(new URL('./fixtures/agy-acp.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const inbound = REC.filter((r) => r.dir === 'in').map((r) => r.msg)
const INIT = inbound.find((m) => m.result?.agentCapabilities).result
const NEW = inbound.find((m) => m.result?.sessionId && m.result?.models).result
const COMMANDS = inbound.find((m) => m.params?.update?.sessionUpdate === 'available_commands_update').params.update

/** The updates agy sent while answering the recorded prompt that starts with `words`, and its answer. */
function recorded(words) {
  const at = REC.findIndex((r) => r.dir === 'out' && r.msg.method === 'session/prompt' && r.msg.params.prompt[0]?.text?.startsWith(words))
  assert.ok(at >= 0, words)
  const id = REC[at].msg.id
  const out = { updates: [], requests: [], result: null }
  for (const r of REC.slice(at + 1)) {
    if (r.dir !== 'in') continue
    if (r.msg.method === 'session/update') out.updates.push(r.msg)
    else if (r.msg.method) out.requests.push(r.msg)
    else if (r.msg.id === id) {
      out.result = r.msg.result
      break
    }
  }
  return out
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
}

/** A home of its own, with agy's settings.json holding `settings` when given. */
function homeWith(settings) {
  const home = mkdtempSync(join(tmpdir(), 'deck-agy-'))
  if (settings) {
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
    writeFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), JSON.stringify(settings))
  }
  return home
}
/** A home without agy's settings, so the person's own don't reach the tests. */
const BARE = homeWith()

/** An adapter whose output is recorded, with helpers that answer its requests as agy would. */
function harness(opts = {}) {
  const r = { events: [], writes: [], logs: [], states: [] }
  r.adapter = createAgy({ cwd: '/work', home: BARE, ...opts }, {
    emit: (e) => r.events.push(e),
    write: (o) => r.writes.push(o),
    log: (s) => r.logs.push(s),
    status: (state, kind) => r.states.push(kind ? `${state}:${kind}` : state),
  })
  r.feed = (msg) => r.adapter.line(JSON.stringify(msg))
  /** The last request of `method` the adapter sent. */
  r.req = (method) => r.writes.filter((w) => w.method === method && w.id !== undefined).at(-1)
  r.answer = async (method, result) => {
    const q = r.req(method)
    assert.ok(q, `a ${method} request`)
    r.feed({ jsonrpc: '2.0', id: q.id, result })
    await flush()
  }
  r.fail = async (method, error) => {
    r.feed({ jsonrpc: '2.0', id: r.req(method).id, error })
    await flush()
  }
  /** A recorded message as if it were about this adapter's session. */
  r.mine = (msg) => r.feed({ ...msg, params: { ...msg.params, sessionId: r.sid } })
  r.since = (n) => r.events.slice(n)
  return r
}

/** A harness with its session open, as session/new answered on mac-mini. */
async function opened(opts) {
  const r = harness(opts)
  r.adapter.start()
  await r.answer('initialize', INIT)
  await r.answer('session/new', NEW)
  r.sid = NEW.sessionId
  return r
}

/** Sends `text` and replays the recorded turn that answered it. */
async function turn(r, text, cmd = {}) {
  const rec = recorded(text)
  const from = r.events.length
  r.adapter.command({ type: 'send', text, ...cmd })
  await flush()
  for (const u of rec.updates) r.mine(u)
  await r.answer('session/prompt', rec.result)
  return r.since(from)
}

test('a chat runs `agy acp`, says it takes question forms, and opens a new session in its folder', async () => {
  const r = harness()
  assert.deepEqual(r.adapter.spawn, { command: 'agy', args: ['acp'] })
  r.adapter.start()
  assert.deepEqual(r.events[0], { type: 'session', kind: 'antigravity', app: 'antigravity', cwd: '/work', modelPending: true })
  assert.deepEqual(r.states, ['idle'])
  const init = r.req('initialize')
  assert.equal(init.jsonrpc, '2.0')
  assert.deepEqual(init.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } })
  await r.answer('initialize', INIT)
  assert.deepEqual(r.events.at(-1), { type: 'session', images: true })
  assert.deepEqual(r.req('session/new').params, { cwd: '/work', mcpServers: [] })
  await r.answer('session/new', NEW)
  const s = fold(r.events).session
  assert.equal(s.modelPending, false)
  assert.equal(s.sessionId, NEW.sessionId)
  assert.equal(s.model, 'gemini-4-neon')
  assert.equal(s.effort, 'high')
  assert.equal(s.permissionMode, 'default')
  assert.deepEqual(s.modes.map((m) => m.id), ['default', 'accept-edits', 'auto', 'plan'])
  assert.equal(s.modes[1].about, 'Approve file edits in the workspace without asking.')
})

test('the model picker lists agy’s model families, each with the thinking levels it has models for', () => {
  const models = agyModels(NEW.configOptions, NEW.models.availableModels)
  assert.deepEqual(models.map((m) => [m.id, m.efforts.join(' ')]), [
    ['gemini-4-neon', 'low medium high xhigh'],
    ['gemini-4-carbon', 'low medium high'],
    ['gemini-4-hydrogen', 'low medium high xhigh'],
    ['gemini-pro-orchestrator-neon', ''],
    ['gemini-pro-orchestrator', ''],
    ['gemini-pro-orchestrator-argon', ''],
    ['claude-opus-5-5', 'low medium high'],
    ['claude-sonnet-5-5', 'low medium high'],
  ])
  assert.equal(models[0].name, 'Gemini 4 Neon')
  // A model without levels has no thought_level option while it is in use: the levels still show.
  const orchestrated = NEW.configOptions.filter((o) => o.id !== 'thought_level').map((o) => (o.id === 'model' ? { ...o, currentValue: 'gemini-pro-orchestrator' } : o))
  assert.deepEqual(agyModels(orchestrated, NEW.models.availableModels)[1].efforts, ['low', 'medium', 'high'])
})

test('a message is a prompt of its words and pictures; a command streams as its card, the answer as text', async () => {
  const r = await opened()
  const from = r.events.length
  r.adapter.command({ type: 'send', text: 'What color is this image? One word.', images: [{ mediaType: 'image/png', data: 'AAAA', ref: '/img/1.png' }] })
  await flush()
  assert.deepEqual(r.since(from).slice(0, 2), [
    { type: 'turn_start' },
    { type: 'user', id: 'you-1', text: 'What color is this image? One word.', images: [{ mediaType: 'image/png' }] },
  ])
  assert.deepEqual(r.events.at(-1), { type: 'meta', model: 'gemini-4-neon', effort: 'high' })
  assert.deepEqual(r.req('session/prompt').params, {
    sessionId: NEW.sessionId,
    prompt: [{ type: 'text', text: 'What color is this image? One word.' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }],
  })
  assert.equal(r.states.at(-1), 'working')
  await r.answer('session/prompt', { stopReason: 'end_turn' })

  const events = await turn(r, 'Run the shell command `ls`')
  const tools = events.filter((e) => e.type === 'tool')
  assert.deepEqual(tools.map((e) => e.status), ['running', 'ok'])
  assert.deepEqual(tools[1].body, { kind: 'command', cmd: 'ls', output: 'a.txt', exit: 0 })
  const text = events.filter((e) => e.type.startsWith('text_'))
  assert.deepEqual(text.map((e) => e.type), ['text_start', 'text_delta', 'text_end'])
  assert.equal(text[1].text, 'It printed 1 entry (`a.txt`).')
  const end = events.at(-1)
  assert.equal(end.type, 'turn_end')
  assert.equal(end.ok, true)
  assert.equal(end.usage.outputTokens, 50)
  assert.equal(r.states.at(-1), 'idle')
})

test('an edit shows the change it means, then the diff of the whole file before and after', async () => {
  const r = await opened()
  const tools = (await turn(r, 'Edit a.txt: change the line')).filter((e) => e.type === 'tool')
  assert.equal(tools[0].status, 'running')
  assert.equal(tools[0].body.diff, '-world\n+there')
  assert.deepEqual(tools.at(-1), { type: 'tool', id: tools[0].id, status: 'ok', body: { kind: 'edit', path: '/work/a.txt', diff: '@@ -1,2 +1,2 @@\n hello\n-world\n+there', add: 1, del: 1 } })
})

test('thinking streams on its own, a read says how many lines, update_steps is the todo list once per change', async () => {
  const r = await opened()
  const events = await turn(r, 'Make a short 2-item task list')
  assert.deepEqual(events.filter((e) => e.type.startsWith('thinking_')).map((e) => e.type), ['thinking_start', 'thinking_delta', 'thinking_end'])
  assert.deepEqual(events.filter((e) => e.type === 'todo').map((e) => e.todos.map((x) => x.state).join(' ')), ['doing todo', 'done done'])
  assert.deepEqual(events.filter((e) => e.type === 'todo')[0].todos[0], { text: 'Look at a.txt', state: 'doing' })
  const read = events.filter((e) => e.type === 'tool').at(-1)
  assert.deepEqual(read.body, { kind: 'read', path: '/work/a.txt', lines: 2 })
  // Thinking ends before the tool call that follows it.
  const types = events.map((e) => e.type)
  assert.ok(types.indexOf('thinking_end') < types.indexOf('tool'))
})

test('stop cancels the turn: the prompt ends cancelled, and the turn as interrupted', async () => {
  const r = await opened()
  const rec = recorded('Write the numbers from 1 to 300')
  r.adapter.command({ type: 'send', text: 'Write the numbers from 1 to 300, one per line, nothing else.' })
  await flush()
  r.mine(rec.updates.find((u) => u.params.update.sessionUpdate === 'agent_message_chunk'))
  r.adapter.command({ type: 'interrupt' })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: NEW.sessionId } })
  await r.answer('session/prompt', rec.result)
  assert.deepEqual(r.events.slice(-2).map((e) => e.type), ['text_end', 'turn_end'])
  assert.equal(r.events.at(-1).ok, false)
  assert.equal(r.events.at(-1).interrupted, true)
  // Nothing running: stop does nothing.
  const n = r.writes.length
  r.adapter.command({ type: 'interrupt' })
  assert.equal(r.writes.length, n)
})

test('a question comes as a form: its card asks it, and the answer goes back as the form’s values', async () => {
  const r = await opened()
  const rec = recorded('Before doing anything, ask me')
  r.adapter.command({ type: 'send', text: 'Ask me.' })
  await flush()
  for (const u of rec.updates.slice(0, 4)) r.mine(u)
  const ask = rec.requests.find((m) => m.method === 'elicitation/create')
  r.mine(ask)
  const card = r.events.at(-1)
  assert.deepEqual(card, {
    type: 'question', id: `acp-${ask.id}`, toolUseId: ask.params.toolCallId,
    questions: [{ text: 'Should a.txt say "there" or "friend"?', options: [{ label: '(Recommended) there' }, { label: 'friend' }] }],
  })
  assert.equal(r.states.at(-1), 'blocked:question')
  // The ask_question call itself is no card: the question card is.
  assert.ok(!r.events.some((e) => e.type === 'tool'))
  r.adapter.command({ type: 'answer', id: card.id, answers: [{ picks: [1], other: 'teal' }] })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: ask.id, result: { action: 'accept', content: { q1: '2', q1_other: 'teal' } } })
  assert.deepEqual(r.events.at(-1), { type: 'answered', id: card.id, answers: [{ picks: [1], other: 'teal' }] })
  assert.equal(r.states.at(-1), 'working')
})

test('a form’s questions and answers: choices, several picks, words alone', () => {
  const qs = formQuestions({
    type: 'object',
    properties: {
      q1: { type: 'string', title: 'Which?', oneOf: [{ const: '1', title: 'One' }, { const: '2', title: 'Two' }] },
      q1_other: { type: 'string', title: 'Other' },
      q2: { type: 'array', title: 'Which ones?', items: { anyOf: [{ const: 'a', title: 'A' }, { const: 'b', title: 'B' }] } },
      name: { type: 'string', title: 'Your name' },
    },
  })
  assert.deepEqual(qs.map((q) => [q.key, q.text, q.options.length, q.multi, q.other ?? null]), [
    ['q1', 'Which?', 2, false, 'q1_other'],
    ['q2', 'Which ones?', 2, true, null],
    ['name', 'Your name', 0, false, null],
  ])
  assert.deepEqual(formContent(qs, [{ picks: [0] }, { picks: [0, 1] }, { picks: [], other: 'Ada' }]), { q1: '1', q2: ['a', 'b'], name: 'Ada' })
  assert.deepEqual(formContent(qs, [{ picks: [], other: 'Three' }, { picks: [1] }, { picks: [] }]), { q1_other: 'Three', q2: ['b'] })
})

test('an approval card allows once or always, or denies and stops the turn', async () => {
  const r = await opened()
  r.adapter.command({ type: 'send', text: 'Count the lines.' })
  await flush()
  const call = recorded('Run the shell command `wc -l a.txt`').updates.find((u) => u.params.update.sessionUpdate === 'tool_call')
  r.mine(call)
  const options = [
    { optionId: 'o1', name: 'Allow', kind: 'allow_once' },
    { optionId: 'o2', name: 'Always allow', kind: 'allow_always' },
    { optionId: 'o3', name: 'Deny', kind: 'reject_once' },
  ]
  const ask = (id) => r.mine({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { toolCall: { toolCallId: call.params.update.toolCallId }, options } })
  ask(7)
  assert.deepEqual(r.events.at(-1), { type: 'approval', id: 'acp-7', tool: 'run_command', detail: 'wc -l a.txt', about: 'Count lines in a.txt', toolUseId: call.params.update.toolCallId })
  assert.equal(r.states.at(-1), 'blocked:permission')
  r.adapter.command({ type: 'answer', id: 'acp-7', choice: 'always' })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: 7, result: { outcome: { outcome: 'selected', optionId: 'o2' } } })
  assert.deepEqual(r.events.at(-1), { type: 'answered', id: 'acp-7', choice: 'always' })
  ask(8)
  r.adapter.command({ type: 'answer', id: 'acp-8', choice: 'deny' })
  assert.deepEqual(r.writes.slice(-2), [
    { jsonrpc: '2.0', id: 8, result: { outcome: { outcome: 'selected', optionId: 'o3' } } },
    { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: NEW.sessionId } },
  ])
  // A card still waiting when the turn ends is withdrawn, and agy hears it was cancelled.
  ask(9)
  await r.answer('session/prompt', { stopReason: 'cancelled' })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: 9, result: { outcome: { outcome: 'cancelled' } } })
  assert.deepEqual(r.events.slice(-2).map((e) => [e.type, e.cancelled ?? e.ok]), [['answered', true], ['turn_end', false]])
  assert.equal(r.events.at(-1).interrupted, true)
})

test('a picked model and effort are switched to before the message, and the turn says what it ran on', async () => {
  const r = await opened()
  r.adapter.command({ type: 'send', text: 'hi', model: 'gemini-4-carbon', effort: 'low' })
  await flush()
  assert.deepEqual(r.req('session/set_config_option').params, { sessionId: NEW.sessionId, configId: 'model', value: 'gemini-4-carbon' })
  const cfg = (model, level) => NEW.configOptions.map((o) => (o.id === 'model' ? { ...o, currentValue: model } : o.id === 'thought_level' ? { ...o, currentValue: level } : o))
  await r.answer('session/set_config_option', { configOptions: cfg('gemini-4-carbon', 'high') })
  assert.deepEqual(r.req('session/set_config_option').params, { sessionId: NEW.sessionId, configId: 'thought_level', value: 'low' })
  assert.equal(r.req('session/prompt'), undefined)
  await r.answer('session/set_config_option', { configOptions: cfg('gemini-4-carbon', 'low') })
  assert.deepEqual(r.events.slice(-2), [{ type: 'session', model: 'gemini-4-carbon', effort: 'low' }, { type: 'meta', model: 'gemini-4-carbon', effort: 'low' }])
  assert.ok(r.req('session/prompt'))
})

test('agy’s settings: the model it names, by id or shown name, and whether it never asks', () => {
  assert.deepEqual(agySettings(homeWith({ model: ' Gemini 4 Neon (XHigh) ', toolPermission: 'always-proceed', colorScheme: 'dark' })),
    { model: 'Gemini 4 Neon (XHigh)', toolPermission: 'always-proceed' })
  assert.deepEqual(agySettings(homeWith({ model: '' })), { model: undefined, toolPermission: undefined })
  assert.deepEqual(agySettings(BARE), {})
  const broken = homeWith()
  mkdirSync(join(broken, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(broken, '.gemini', 'antigravity-cli', 'settings.json'), '{ not json')
  assert.deepEqual(agySettings(broken), {})
})

test('a new session starts on the model and effort agy’s settings name, as its terminal UI would', async () => {
  const cfg = (model, level) => NEW.configOptions.map((o) => (o.id === 'model' ? { ...o, currentValue: model } : o.id === 'thought_level' ? { ...o, currentValue: level } : o))
  // By the name agy shows: the family, then its level.
  const r = await opened({ home: homeWith({ model: 'Gemini 4 Hydrogen (XHigh)' }) })
  assert.deepEqual(r.req('session/set_config_option').params, { sessionId: NEW.sessionId, configId: 'model', value: 'gemini-4-hydrogen' })
  await r.answer('session/set_config_option', { configOptions: cfg('gemini-4-hydrogen', 'high') })
  assert.deepEqual(r.req('session/set_config_option').params, { sessionId: NEW.sessionId, configId: 'thought_level', value: 'xhigh' })
  await r.answer('session/set_config_option', { configOptions: cfg('gemini-4-hydrogen', 'xhigh') })
  const chosen = fold(r.events).session
  assert.deepEqual([chosen.model, chosen.effort, chosen.modelPending], ['gemini-4-hydrogen', 'xhigh', false])

  // By id; a level the session is on already isn't set again.
  const i = await opened({ home: homeWith({ model: 'gemini-4-neon-xhigh' }) })
  assert.deepEqual(i.req('session/set_config_option').params, { sessionId: NEW.sessionId, configId: 'thought_level', value: 'xhigh' })

  // A model picked for the chat (a handoff) goes before the settings', and a resumed conversation stays on its own.
  const p = await opened({ home: homeWith({ model: 'Gemini 4 Hydrogen (XHigh)' }), model: 'gemini-4-carbon-low' })
  assert.equal(p.req('session/set_config_option').params.value, 'gemini-4-carbon')
  const home = homeWith({ model: 'Gemini 4 Hydrogen (XHigh)' })
  const q = harness({ resume: 'C9', home })
  q.adapter.start()
  await q.answer('initialize', INIT)
  const { sessionId: _s, ...rest } = NEW
  await q.answer('session/resume', rest)
  assert.equal(q.req('session/set_config_option'), undefined)

  // A model agy doesn't list leaves the session on agy's default.
  const u = await opened({ home: homeWith({ model: 'Gemini 9' }) })
  assert.equal(u.req('session/set_config_option'), undefined)
  assert.ok(u.logs.some((l) => l.includes('Gemini 9')))
})

test('an old display name resolves to its exact listed ID before the first prompt', async () => {
  const r = harness({ home: homeWith({ model: 'Gemini 4 Neon (XHigh)' }) })
  r.adapter.start()
  r.adapter.command({ type: 'send', text: 'first' })
  await r.answer('initialize', INIT)
  const availableModels = NEW.models.availableModels.map((m) => ({ ...m, name: m.name.replace('Gemini 4 Neon', 'Gemini Neon') }))
  await r.answer('session/new', { ...NEW, models: { ...NEW.models, availableModels } })
  assert.equal(r.req('session/prompt'), undefined)
  assert.equal(r.req('session/set_config_option').params.value, 'xhigh')
  assert.equal(fold(r.events).session.modelPending, true)
  const configOptions = NEW.configOptions.map((o) => o.id === 'thought_level' ? { ...o, currentValue: 'xhigh' } : o)
  await r.answer('session/set_config_option', { configOptions })
  const { session } = fold(r.events)
  assert.deepEqual([session.modelPending, session.model, session.effort], [false, 'gemini-4-neon', 'xhigh'])
  assert.ok(!session.unresolvedModel)
  assert.equal(r.req('session/prompt').params.prompt[0].text, 'first')
})

test('ambiguous or missing names never pick a different tier, and a retained first message needs explicit confirmation', async () => {
  for (const name of ['Gemini 9 Neon (XHigh)', 'Shared alias']) {
    const r = harness({ home: homeWith({ model: name }) })
    r.adapter.start()
    const image = { mediaType: 'image/png', data: 'AAAA', ref: '/img/1.png' }
    r.adapter.command({ type: 'send', text: 'handoff', images: [image] })
    await r.answer('initialize', INIT)
    const availableModels = NEW.models.availableModels.map((m) => ({ ...m, name: 'Shared alias' }))
    await r.answer('session/new', { ...NEW, models: { ...NEW.models, availableModels } })
    const { session, outcome } = fold(r.events)
    assert.equal(r.req('session/prompt'), undefined)
    assert.equal(r.req('session/set_config_option'), undefined)
    assert.deepEqual([session.modelPending, session.unresolvedModel, session.effort], [false, name, 'high'])
    assert.equal(outcome, 'failed')
    assert.ok(session.unsentModelMessage)
    r.adapter.command({ type: 'resolve_model', id: session.unsentModelMessage, model: session.model, effort: 'high' })
    await flush()
    assert.deepEqual(r.req('session/prompt').params.prompt, [{ type: 'text', text: 'handoff' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }])
    assert.equal(fold(r.events).session.unresolvedModel, null)
    assert.equal(fold(r.events).session.unsentModelMessage, null)
    assert.equal(r.events.filter((e) => e.type === 'user').length, 1)
  }
})

test('an alias with extra qualifiers cannot match an id by dropping words', async () => {
  const name = 'Gemini 4 Neon (XHigh) 实验版'
  const r = await opened({ home: homeWith({ model: name }) })
  assert.equal(r.req('session/set_config_option'), undefined)
  assert.equal(fold(r.events).session.unresolvedModel, name)
})

test('a refused or ignored effort change holds the message until a fresh pick or discard', async () => {
  for (const refused of [true, false]) {
    const r = await opened()
    r.adapter.command({ type: 'send', text: 'do not send', effort: 'xhigh' })
    await flush()
    if (refused) await r.fail('session/set_config_option', { message: 'not available' })
    else await r.answer('session/set_config_option', { configOptions: NEW.configOptions })
    const { session } = fold(r.events)
    assert.equal(r.req('session/prompt'), undefined)
    assert.equal(session.effort, 'high')
    assert.match(session.unresolvedModel, /xhigh/)
    r.adapter.command({ type: 'resolve_model', id: 'stale', model: session.model })
    r.adapter.command({ type: 'resolve_model', id: session.unsentModelMessage, discard: true })
    assert.equal(fold(r.events).session.unsentModelMessage, null)
    r.adapter.command({ type: 'send', text: 'use high', model: session.model, effort: 'high' })
    await flush()
    assert.equal(r.req('session/prompt').params.prompt[0].text, 'use high')
    assert.equal(fold(r.events).session.unresolvedModel, null)
  }
})

test('a handoff waits for the requested model, and fails if the provider refuses it', async () => {
  const r = await opened({ model: 'gemini-4-neon-xhigh' })
  const target = { mode: 'default', level: 'ask' }
  assert.equal(handoffState(fold(r.events), target), 'waiting')
  await r.fail('session/set_config_option', { message: 'not available' })
  const chat = fold(r.events)
  assert.equal(chat.session.unresolvedModel, 'gemini-4-neon-xhigh')
  assert.equal(handoffState(chat, target), 'failed')
  assert.equal(r.req('session/prompt'), undefined)
})

test('with always-proceed in agy’s settings, the session says agy never asks', async () => {
  const r = await opened({ home: homeWith({ toolPermission: 'always-proceed' }) })
  assert.equal(r.events.find((e) => e.sessionId).alwaysProceed, true)
  const s = await opened({ home: homeWith({ toolPermission: 'strict' }) })
  assert.equal(s.events.find((e) => e.sessionId).alwaysProceed, undefined)
})

test('a conversation goes on with session/resume, back on the model its transcript last names; load’s replay goes unshown', async () => {
  const home = mkdtempSync(join(tmpdir(), 'deck-agy-'))
  const logs = join(home, '.gemini', 'antigravity-cli', 'brain', 'C1', '.system_generated', 'logs')
  mkdirSync(logs, { recursive: true })
  writeFileSync(join(logs, 'transcript.jsonl'), [
    { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', content: 'old' },
    { type: 'USER_INPUT', content: '<USER_REQUEST>\nhi\n</USER_REQUEST>' },
    { type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen-low', content: 'hi' },
    { type: 'SYSTEM_MESSAGE', content: 'x' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n')
  const r = harness({ resume: 'C1', home })
  r.adapter.start()
  await r.answer('initialize', INIT)
  assert.deepEqual(r.req('session/resume').params, { cwd: '/work', mcpServers: [], sessionId: 'C1' })
  const { sessionId: _s, ...rest } = NEW
  await r.answer('session/resume', rest)
  assert.equal(r.events.find((e) => e.sessionId)?.sessionId, 'C1')
  assert.equal(r.req('session/set_config_option').params.value, 'gemini-4-hydrogen')

  // Without session/resume, session/load: its replay of the conversation comes before its answer.
  const caps = { ...INIT, agentCapabilities: { ...INIT.agentCapabilities, sessionCapabilities: {} } }
  const l = harness({ resume: 'C1', home })
  l.adapter.start()
  await l.answer('initialize', caps)
  assert.ok(l.req('session/load'))
  for (const u of recorded('Run the shell command `ls`').updates) l.feed({ ...u, params: { ...u.params, sessionId: 'C1' } })
  l.feed({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'C1', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old' } } } })
  assert.ok(!l.events.some((e) => e.type === 'tool' || e.type.startsWith('text_')))
})

test('the model a transcript last ran on is its last reply’s', () => {
  const t = readFileSync(new URL('./fixtures/agy-transcript.jsonl', import.meta.url), 'utf8')
  assert.equal(lastModel(t), 'gemini-4-neon-high')
  assert.equal(lastModel(t.split('\n').slice(0, 12).join('\n')), 'gemini-4-hydrogen-high')
  assert.equal(lastModel('{"type":"USER_INPUT"}\nnot json'), null)
})

test('a chat handed over switches its new session to the mode carried over to it before the first message goes', async () => {
  const r = harness({ mode: 'accept-edits' })
  r.adapter.start()
  await r.answer('initialize', INIT)
  r.adapter.command({ type: 'send', text: 'go on' })
  await r.answer('session/new', NEW)
  assert.deepEqual(r.req('session/set_mode').params, { sessionId: NEW.sessionId, modeId: 'accept-edits' })
  assert.equal(r.req('session/prompt'), undefined, 'the message waits for the mode')
  await r.answer('session/set_mode', {})
  assert.equal(r.req('session/prompt').params.sessionId, NEW.sessionId)
  assert.equal(r.events.filter((e) => e.type === 'session' && e.permissionMode).at(-1).permissionMode, 'accept-edits')
})

test('the same default id cannot turn Ask first into Full access when settings change mid-chat', async () => {
  const permissions = new ChatPermissions()
  const from = { kind: 'codex', permissionMode: 'read-only' }
  const expected = permissions.forSwitch(from, 'antigravity')
  const r = await opened({ home: homeWith({ toolPermission: 'always-proceed' }), mode: expected.mode })
  const target = fold(r.events)
  assert.equal(target.session.permissionMode, 'default')
  assert.equal(handoffState(target, expected), 'mismatch')
  assert.equal(permissions.forSwitch(from, 'claude').mode, 'default')
})

test('a refused handoff mode never sends the first message with agy’s full access default', async () => {
  const r = harness({ home: homeWith({ toolPermission: 'always-proceed' }), mode: 'auto' })
  r.adapter.start()
  await r.answer('initialize', INIT)
  const permissions = new ChatPermissions()
  const from = { kind: 'claude', permissionMode: 'auto', alwaysProceed: true }
  const expected = permissions.forSwitch(from, 'antigravity')
  await r.answer('session/new', NEW)
  assert.equal(handoffState(fold(r.events), expected), 'waiting')
  await r.fail('session/set_mode', { code: -32602, message: 'Auto unavailable' })
  assert.equal(handoffState(fold(r.events), expected), 'failed')
  assert.equal(permissions.forSwitch(from, 'codex').mode, 'auto')
  assert.equal(r.req('session/prompt'), undefined)
  assert.equal(r.events.at(-1).error, 'Auto unavailable')
})

test('/clear opens a new session in the chat, on the same model and mode, and the old one falls silent', async () => {
  const r = await opened()
  r.feed({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: NEW.sessionId, update: { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } } })
  r.adapter.command({ type: 'clear' })
  await flush()
  assert.deepEqual(r.req('session/new').params, { cwd: '/work', mcpServers: [] })
  await r.answer('session/new', { ...NEW, sessionId: 'S2' })
  const from = r.events.findIndex((e) => e.type === 'boundary')
  assert.deepEqual(r.events[from], { type: 'boundary', kind: 'clear' })
  assert.equal(r.events[from + 1].sessionId, 'S2')
  assert.deepEqual(r.req('session/set_mode').params, { sessionId: 'S2', modeId: 'plan' })
  await r.answer('session/set_mode', {})
  assert.equal(r.events.at(-1).type, 'turn_end')
  r.feed({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: NEW.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late' } } } })
  assert.equal(r.events.at(-1).type, 'turn_end')
})

test('a message sent immediately after a permission pick waits for acceptance and stops on refusal', async () => {
  const r = await opened({ home: homeWith({ toolPermission: 'always-proceed' }) })
  r.adapter.command({ type: 'mode', mode: 'auto' })
  r.adapter.command({ type: 'send', text: 'wait' })
  await flush()
  assert.equal(r.req('session/prompt'), undefined)
  await r.fail('session/set_mode', { code: -32602, message: 'Auto unavailable' })
  assert.equal(r.req('session/prompt'), undefined)
  assert.equal(r.events.at(-1).error, 'Auto unavailable')
  r.adapter.command({ type: 'mode', mode: 'accept-edits' })
  r.adapter.command({ type: 'send', text: 'try again' })
  await flush()
  await r.answer('session/set_mode', {})
  assert.equal(r.req('session/prompt').params.prompt[0].text, 'try again')
})

test('the permission mode is the session’s own, switched with set_mode; the / menu is agy’s commands but logout', async () => {
  const r = await opened()
  r.adapter.command({ type: 'mode', mode: 'accept-edits' })
  await flush()
  assert.deepEqual(r.req('session/set_mode').params, { sessionId: NEW.sessionId, modeId: 'accept-edits' })
  await r.answer('session/set_mode', {})
  assert.deepEqual(r.events.at(-1), { type: 'session', permissionMode: 'accept-edits' })
  r.mine({ jsonrpc: '2.0', method: 'session/update', params: { update: { ...COMMANDS, availableCommands: [...COMMANDS.availableCommands, { name: 'logout', description: 'Sign out' }] } } })
  const menu = r.events.at(-1).commands
  assert.equal(menu[0].name, 'goal')
  assert.equal(menu[0].hint, '')
  assert.ok(menu[0].about.startsWith('Run until'))
  assert.ok(!menu.some((c) => c.name === 'logout'))
  // The same list again (logout or not) says nothing.
  const n = r.events.length
  r.mine({ jsonrpc: '2.0', method: 'session/update', params: { update: COMMANDS } })
  assert.equal(r.events.length, n)
})

test('a session that won’t open says why, and so does every message after it', async () => {
  const r = harness()
  r.adapter.start()
  await r.answer('initialize', INIT)
  await r.fail('session/new', { code: -32000, message: 'Authentication required' })
  assert.deepEqual(r.events.at(-1), { type: 'turn_end', ok: false, error: 'Authentication required' })
  r.adapter.command({ type: 'send', text: 'hi' })
  await flush()
  assert.equal(r.events.at(-1).error, 'Authentication required')
  assert.equal(r.req('session/prompt'), undefined)
})

test('when agy exits, what waited is withdrawn and the exit says its last words', async () => {
  const r = await opened()
  r.adapter.command({ type: 'send', text: 'hi' })
  await flush()
  r.mine({ jsonrpc: '2.0', id: 3, method: 'session/request_permission', params: { toolCall: { toolCallId: 'c1', title: 'ls' }, options: [] } })
  r.adapter.stderr('boom\n')
  r.adapter.exit(1, null)
  await flush()
  assert.deepEqual(r.events.slice(-2), [{ type: 'answered', id: 'acp-3', cancelled: true }, { type: 'exit', code: 1, signal: null, stderr: 'boom' }])
  // agy's own requests a chat can't do are refused.
  r.feed({ jsonrpc: '2.0', id: 4, method: 'fs/read_text_file', params: {} })
  assert.equal(r.writes.at(-1).error.code, -32601)
})

test('tool cards: a failed command keeps its exit code, other tools their name and gist', () => {
  const failed = agyLive({ name: 'run_command', args: { CommandLine: 'false' }, kind: 'execute', status: 'completed', rawOutput: { output: 'Command exited with code 1.\n\nCommand output:\n', exit_code: 1 } })
  assert.deepEqual(failed, { status: 'err', body: { kind: 'command', cmd: 'false', output: '', exit: 1 } })
  assert.deepEqual(agyCard('search_web', { query: 'herdr', toolSummary: '' }, { title: 'Search' }), { kind: 'other', name: 'search_web', summary: 'herdr', output: '' })
  assert.deepEqual(agyCard('write_file', { Path: '/w/n.txt', Content: 'a\nb' }).diff, '@@ -0,0 +1,2 @@\n+a\n+b')
  assert.equal(agyCard('update_steps', {}), null)
  assert.equal(agyCard('ask_question', {}), null)
  assert.deepEqual(agyTodos({ steps: '[{"title":"A","status":"pending"}]' }), [{ text: 'A', state: 'todo' }])
})

// mac-mini with agy's toolPermission set to strict: it asks before a command and before an edit,
// offering only Allow and Deny. The edit was denied.
const PERM = readFileSync(new URL('./fixtures/agy-permission.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const ASKED = PERM.filter((r) => r.msg.method === 'session/request_permission').map((r) => r.msg)

test('where agy offers no “always”, the chat keeps it: the same call again, or any edit, is allowed without a card', async () => {
  const r = await opened()
  r.adapter.command({ type: 'send', text: 'Run ls.' })
  await flush()
  const [cmd, edit] = ASKED
  r.mine(cmd)
  // agy numbers its own requests as strings.
  assert.equal(cmd.id, '1')
  assert.deepEqual(r.events.at(-1), { type: 'approval', id: 'acp-1', tool: 'run_command', detail: 'ls', about: 'List workspace entries', always: 'ls', toolUseId: cmd.params.toolCall.toolCallId })
  r.adapter.command({ type: 'answer', id: 'acp-1', choice: 'always' })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: '1', result: { outcome: { outcome: 'selected', optionId: 'allow' } } })
  // The same command again: allowed, no card.
  const n = r.events.length
  r.mine({ ...cmd, id: 5 })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: 5, result: { outcome: { outcome: 'selected', optionId: 'allow' } } })
  assert.equal(r.events.length, n)
  r.mine(edit)
  const card = r.events.at(-1)
  assert.equal(card.alwaysEdits, true)
  assert.equal(card.detail, '/work/a.txt')
  r.adapter.command({ type: 'answer', id: card.id, choice: 'always' })
  r.mine({ ...edit, id: 6 })
  assert.deepEqual(r.writes.at(-1), { jsonrpc: '2.0', id: 6, result: { outcome: { outcome: 'selected', optionId: 'allow' } } })
  // Another command still asks.
  r.mine({ ...cmd, id: 7, params: { ...cmd.params, toolCall: { ...cmd.params.toolCall, args: { CommandLine: 'rm a.txt' } } } })
  assert.equal(r.events.at(-1).type, 'approval')
  assert.equal(r.events.at(-1).detail, 'rm a.txt')
})

test('a denied edit fails its card with agy’s reason', () => {
  const failed = PERM.map((x) => x.msg.params?.update).filter((u) => u?.status === 'failed')[0]
  const card = agyLive(failed)
  assert.equal(card.status, 'err')
  assert.match(card.body.error, /^permission check failed for write_file/)
  assert.equal(card.body.path, '/work/a.txt')
})

// agy (local, 1.5.30) starting a subagent with invoke_subagent and waiting for it. ACP says only that
// the call started it: nothing of the subagent's conversation, nor its report, which the conversation's
// transcript holds (fixtures/agy-subagent-transcript.jsonl, the same conversation).
const SUB = readFileSync(new URL('./fixtures/agy-subagent.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const SUB_LOG = readFileSync(new URL('./fixtures/agy-subagent-transcript.jsonl', import.meta.url), 'utf8')
const CALL = 'call_12447378410261920391'

/** Plays the recorded subagent turn in a chat whose home holds `transcript` (null: none yet). */
async function subagentTurn(transcript) {
  const home = mkdtempSync(join(tmpdir(), 'deck-agy-'))
  if (transcript !== null) {
    const logs = join(home, '.gemini', 'antigravity-cli', 'brain', NEW.sessionId, '.system_generated', 'logs')
    mkdirSync(logs, { recursive: true })
    writeFileSync(join(logs, 'transcript.jsonl'), transcript)
  }
  const r = await opened({ home })
  r.adapter.command({ type: 'send', text: 'Use your invoke_subagent tool.' })
  await flush()
  for (const row of SUB) if (row.dir === 'in' && row.msg.method) r.mine(row.msg)
  await r.answer('session/prompt', SUB.find((row) => row.msg.result?.stopReason).msg.result)
  return r
}
const fold = (events) => events.reduce((c, e, i) => reduce(c, { seq: i + 1, at: i, ...e }), emptyChat())

test('a subagent agy starts is a Subtask card of its task with nothing to open; at the turn’s end its report fills it in', async () => {
  const r = await subagentTurn(SUB_LOG)
  const cards = r.events.filter((e) => e.type === 'subtask')
  assert.deepEqual(cards, [
    { type: 'subtask', id: CALL, status: 'running', title: 'Read the file /work/a.txt and report its contents in one line.', background: true, opaque: true },
    { type: 'subtask', id: CALL, status: 'ok', result: '`/work/a.txt` contains: `hello`' },
  ])
  // Not a tool card too; the report comes before the turn ends.
  assert.ok(!r.events.some((e) => e.type === 'tool'))
  assert.ok(r.events.indexOf(cards[1]) < r.events.findIndex((e) => e.type === 'turn_end'))
  const card = fold(r.events).items.find((x) => x.t === 'subtask')
  assert.deepEqual([card.status, card.result, card.items, card.agent], ['ok', '`/work/a.txt` contains: `hello`', [], undefined])
})

test('a subagent whose report isn’t in the transcript yet runs on past the turn', async () => {
  const r = await subagentTurn(SUB_LOG.trim().split('\n').slice(0, 4).join('\n') + '\n')
  assert.equal(r.events.filter((e) => e.type === 'subtask').length, 1)
  assert.equal(fold(r.events).items.find((x) => x.t === 'subtask').status, 'running')
  const none = await subagentTurn(null)
  assert.equal(fold(none.events).items.find((x) => x.t === 'subtask').status, 'running')
})
