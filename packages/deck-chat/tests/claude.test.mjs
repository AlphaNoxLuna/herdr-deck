import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createClaude } from '../mods/deck-chat/lib/claude.js'

// One real turn from `claude -p` 2.1.345 (haiku), trimmed: the model calls Bash, the call is refused,
// it thinks, then answers "refused" in two text deltas.
const TURN = readFileSync(new URL('./fixtures/claude-refused-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
const PROMPT = 'Use the Bash tool to run exactly: rm t2-now.txt  . If it is refused, reply "refused".'

/** An adapter whose output is recorded: events for the pane, lines for the CLI, log lines, states. */
function harness(opts = {}) {
  const r = { events: [], writes: [], logs: [], states: [] }
  r.adapter = createClaude({ cwd: '/work', sessionId: 'S1', ...opts }, {
    emit: (e) => r.events.push(e),
    write: (o) => r.writes.push(o),
    log: (s) => r.logs.push(s),
    status: (state, kind) => r.states.push(kind ? `${state}:${kind}` : state),
  })
  return r
}

test('a new chat starts claude -p in stream-json both ways, with partial messages, echoes, stdio approvals and thinking text, under its own session id', () => {
  const { adapter } = harness({ model: 'haiku' })
  assert.equal(adapter.spawn.command, 'claude')
  assert.deepEqual(adapter.spawn.args, [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio',
    '--thinking-display', 'summarized',
    '--session-id', 'S1', '--model', 'haiku',
  ])
})

test('resuming a session names it instead of a new id', () => {
  const { adapter } = harness({ sessionId: undefined, resume: 'R9' })
  assert.deepEqual(adapter.spawn.args.slice(-2), ['--resume', 'R9'])
  assert.ok(!adapter.spawn.args.includes('--session-id'))
})

test('on start the pane learns what this agent is, and that it is idle', () => {
  const r = harness()
  r.adapter.start()
  assert.deepEqual(r.events, [{ type: 'session', kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1' }])
  assert.deepEqual(r.states, ['idle'])
})

test('sending writes a user message to the CLI and shows it at once; the CLI echo of it is not shown twice', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: PROMPT })
  assert.deepEqual(r.writes, [{ type: 'user', message: { role: 'user', content: PROMPT }, parent_tool_use_id: null, session_id: '' }])
  assert.deepEqual(r.events.map((e) => e.type), ['turn_start', 'user'])
  assert.equal(r.events[1].text, PROMPT)
  assert.deepEqual(r.states, ['working'])
  for (const line of TURN) r.adapter.line(line)
  assert.equal(r.events.filter((e) => e.type === 'user').length, 1)
})

test('a turn streams its answer word by word into one block, then ends idle with its cost', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: PROMPT })
  r.events.length = 0
  r.states.length = 0
  for (const line of TURN) r.adapter.line(line)
  const text = r.events.filter((e) => e.type.startsWith('text_'))
  const id = 'msg_011Ci1z4jyPoeknec48ignTV:1'
  assert.deepEqual(text, [
    { type: 'text_start', id },
    { type: 'text_delta', id, text: 'ref' },
    { type: 'text_delta', id, text: 'used' },
    { type: 'text_end', id },
  ])
  const end = r.events.at(-1)
  assert.equal(end.type, 'turn_end')
  assert.equal(end.ok, true)
  assert.equal(end.costUsd, 0.004772040000000001)
  assert.equal(end.ms, 2286)
  assert.deepEqual(r.states, ['idle'])
})

test('the session line from the CLI fills in model and permission mode once', () => {
  const r = harness({ sessionId: '067f8468-5a68-4b97-83b1-4b956d70a451' })
  r.adapter.start()
  r.events.length = 0
  for (const line of TURN) r.adapter.line(line)
  assert.deepEqual(r.events.filter((e) => e.type === 'session'), [{ type: 'session', model: 'claude-haiku-5-5', permissionMode: 'default' }])
  r.adapter.line(TURN[0])
  assert.equal(r.events.filter((e) => e.type === 'session').length, 1)
})

test('until approval cards exist, a tool that needs approval is refused over stdio and the log says so', () => {
  const r = harness()
  for (const line of TURN) r.adapter.line(line)
  const answer = r.writes.find((w) => w.type === 'control_response')
  assert.deepEqual(answer.response.request_id, '83b098d2-80f8-4772-b733-d66edd2e2b87')
  assert.equal(answer.response.subtype, 'success')
  assert.equal(answer.response.response.behavior, 'deny')
  assert.ok(r.logs.some((l) => /Bash/.test(l) && /refused/i.test(l)), r.logs.join('\n'))
})

test('a control request the bridge does not know is answered with an error, so the CLI never waits on it', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'control_request', request_id: 'q1', request: { subtype: 'hook_callback' } }))
  assert.deepEqual(r.writes, [{ type: 'control_response', response: { subtype: 'error', request_id: 'q1', error: 'Unsupported control request subtype: hook_callback' } }])
})

test('control requests to the CLI resolve with its answer, or reject with its error', async () => {
  const r = harness()
  const ok = r.adapter.control({ subtype: 'interrupt' })
  const bad = r.adapter.control({ subtype: 'set_permission_mode', mode: 'bypassPermissions' })
  const [a, b] = r.writes
  assert.deepEqual(a.request, { subtype: 'interrupt' })
  assert.equal(a.type, 'control_request')
  assert.notEqual(a.request_id, b.request_id)
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: b.request_id, error: 'bypass_not_launched' } }))
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: a.request_id, response: { still_queued: [] } } }))
  assert.deepEqual(await ok, { still_queued: [] })
  await assert.rejects(bad, /bypass_not_launched/)
})

test('an interrupt asks the CLI to stop the turn', () => {
  const r = harness()
  r.adapter.command({ type: 'interrupt' })
  assert.equal(r.writes.length, 1)
  assert.equal(r.writes[0].type, 'control_request')
  assert.deepEqual(r.writes[0].request, { subtype: 'interrupt' })
})

test('echoes of local commands and messages the CLI made up itself are not the person speaking', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Set model to `sonnet`</local-command-stdout>' }, isReplay: true, local_command_run: { command: 'model', args: 'sonnet' } }))
  assert.deepEqual(r.events, [])
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: 'typed elsewhere' }, isReplay: true }))
  assert.deepEqual(r.events.map((e) => [e.type, e.text]), [['user', 'typed elsewhere']])
})

test('a failed turn ends with the CLI’s own words', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: 'x' })
  r.adapter.line(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'Reached max turns', duration_ms: 5 }))
  const end = r.events.at(-1)
  assert.equal(end.ok, false)
  assert.equal(end.error, 'Reached max turns')
  assert.deepEqual(r.states.at(-1), 'idle')
})

test('when the CLI exits the pane hears how, with the end of what it printed to stderr', () => {
  const r = harness()
  r.adapter.stderr('Error: Session ID S1 is already in use.')
  r.adapter.exit(1, null)
  assert.deepEqual(r.events.at(-1), { type: 'exit', code: 1, signal: null, stderr: 'Error: Session ID S1 is already in use.' })
  assert.equal(r.states.at(-1), 'idle')
})

test('lines that are not JSON go to the log, not the pane', () => {
  const r = harness()
  r.adapter.line('Warning: something')
  assert.deepEqual(r.events, [])
  assert.deepEqual(r.logs, ['claude: Warning: something'])
})

// A real session with tools (`claude -p` 2.1.346, haiku, --thinking-display summarized, with
// CLAUDE_CODE_ENABLE_TODO_TOOLS=1): it thinks, loads the task tools, makes three tasks, reads, runs
// `rg`, edits, writes, runs `ls` and a failing `cat`, then answers with a code block; a second turn
// runs a web search. Trimmed to the fields the adapter reads, paths made neutral.
const TOOLS = readFileSync(new URL('./fixtures/claude-tools-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
const toolEvents = (r, id) => r.events.filter((e) => e.type === 'tool' && e.id === id).map(({ status, body }) => ({ status, body }))

test('thinking streams as its own block: start, its words, end', () => {
  const r = harness()
  for (const line of TOOLS) r.adapter.line(line)
  const id = 'msg_011Ci25UFztyyQY8TF6isAu1:0'
  const mine = r.events.filter((e) => e.type.startsWith('thinking_') && e.id === id)
  assert.equal(mine[0].type, 'thinking_start')
  assert.equal(mine.at(-1).type, 'thinking_end')
  const text = mine.filter((e) => e.type === 'thinking_delta').map((e) => e.text).join('')
  assert.ok(text.startsWith('The user wants me to think briefly about the steps first'), text)
  assert.equal(r.events.filter((e) => e.type === 'thinking_start').length, 5)
})

test('a tool call is a card from its first streamed byte: running, then with its input, then done', () => {
  const r = harness()
  for (const line of TOOLS) r.adapter.line(line)
  assert.deepEqual(toolEvents(r, 'toolu_01CzGxFWBF3x4JXpfN2wnnNn'), [
    { status: 'running', body: { kind: 'read', path: '' } },
    { status: 'running', body: { kind: 'read', path: '/work/notes.txt' } },
    { status: 'ok', body: { kind: 'read', path: '/work/notes.txt', lines: 6 } },
  ])
  assert.deepEqual(toolEvents(r, 'toolu_01GsTiMKHFvJX2LVz7N3NhJB').at(-1), {
    status: 'err', body: { kind: 'command', cmd: 'cat missing.txt', output: 'cat: missing.txt: No such file or directory', exit: 1 },
  })
  assert.equal(toolEvents(r, 'toolu_01QArNpLgEkkiWNiioyNxAus').at(-1).body.kind, 'search')
  assert.equal(toolEvents(r, 'toolu_01HH86W65RxzDr7Kg68FjxSZ').at(-1).body.kind, 'edit')
  assert.equal(toolEvents(r, 'toolu_01Sq5Ke3AJS2LwEeaFoWKn7s').at(-1).body.kind, 'search')
})

test('tool loading and the task tools make no cards; the tasks are the todo list, sent whole on each change', () => {
  const r = harness()
  for (const line of TOOLS) r.adapter.line(line)
  const ids = new Set(r.events.filter((e) => e.type === 'tool').map((e) => e.id))
  // Read, rg, Edit, Write, ls, cat, WebSearch.
  assert.equal(ids.size, 7)
  const todos = r.events.filter((e) => e.type === 'todo').map((e) => e.todos.map((x) => x.state).join(' '))
  assert.deepEqual(todos, [
    'todo',
    'todo todo',
    'todo todo todo',
    'doing todo todo',
    'done todo todo',
    'done done todo',
    'done done done',
  ])
  assert.deepEqual(r.events.filter((e) => e.type === 'todo').at(-1).todos.map((x) => x.text), ['Read notes', 'Fix clock', 'Check files'])
})

test('TodoWrite sends its list as the todo list', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tw1', name: 'TodoWrite', input: { todos: [{ content: 'A', status: 'in_progress', activeForm: 'Doing A' }] } }] }, parent_tool_use_id: null }))
  assert.deepEqual(r.events, [{ type: 'todo', todos: [{ text: 'A', state: 'doing' }] }])
})

test('a plan to approve is a plan card', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '# Plan\n\nWrite hi.', planFilePath: '/p.md' } }] }, parent_tool_use_id: null }))
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'p2', name: 'ExitPlanMode', input: { allowedPrompts: [] } }] }, parent_tool_use_id: null }))
  assert.deepEqual(r.events, [{ type: 'plan', id: 'p1', md: '# Plan\n\nWrite hi.' }])
})

test('what a subagent does stays out of the main conversation', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'ls' } }] }, parent_tool_use_id: 'toolu_agent' }))
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 's1', content: 'a' }] }, parent_tool_use_id: 'toolu_agent', tool_use_result: { stdout: 'a', stderr: '' } }))
  assert.deepEqual(r.events, [])
})

/** Lets the adapter's promises run, then answers its newest control request of `subtype` the way the CLI does. */
const settle = () => new Promise((r) => setImmediate(r))
async function reply(r, subtype, response) {
  await settle()
  const ask = r.writes.findLast((w) => w.type === 'control_request' && w.request.subtype === subtype)
  assert.ok(ask, `no ${subtype} request was sent`)
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, ...(response ? { response } : {}) } }))
  await settle()
}

// What `list_models` answered on 2.1.346, trimmed to the kinds of entry it has.
const ALL = ['low', 'medium', 'high', 'xhigh', 'max']
const LISTED = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday, complex tasks', supportsEffort: true, supportedEffortLevels: ALL },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: 'For complex work and everyday tasks', supportsEffort: true, supportedEffortLevels: ALL },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: 'Fastest for quick answers', supportsEffort: true, supportedEffortLevels: ALL },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', description: 'Fastest for quick answers', overflow: true, supportsThinkingOff: true },
  { value: 'claude-sonnet-4-6', resolvedModel: 'claude-sonnet-4-6', displayName: 'Sonnet 4.6', description: 'Efficient for routine tasks', overflow: true, supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
]

test('on start the pane learns the models the CLI offers and the model and effort in use, for the pickers', async () => {
  const r = harness()
  r.adapter.start()
  await reply(r, 'list_models', { models: LISTED })
  await reply(r, 'get_settings', { effective: {}, applied: { model: 'claude-haiku-5-5', effort: 'medium' } })
  const session = Object.assign({}, ...r.events.filter((e) => e.type === 'session'))
  assert.deepEqual(session.models, [
    { id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ALL },
    { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: ALL },
    { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5', efforts: [], more: true },
    { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: ['low', 'medium', 'high', 'max'], more: true },
  ])
  assert.equal(session.model, 'claude-haiku-5-5')
  assert.equal(session.effort, 'medium')
})

/** An adapter started and told its models and settings, with what that wrote and said cleared. */
async function started() {
  const r = harness()
  r.adapter.start()
  await reply(r, 'list_models', { models: LISTED })
  await reply(r, 'get_settings', { applied: { model: 'claude-haiku-5-5', effort: 'medium' } })
  r.writes.length = 0
  r.events.length = 0
  r.states.length = 0
  return r
}
const sentTo = (r) => r.writes.map((w) => (w.type === 'user' ? `message ${w.message.content}` : w.request.subtype))

test('a message with a staged model and effort switches the CLI to them first, then goes, under a line saying what answers it', async () => {
  const r = await started()
  r.adapter.command({ type: 'send', text: 'hi', model: 'claude-sonnet-4-6', effort: 'high' })
  assert.deepEqual(r.events.map((e) => e.type), ['turn_start', 'user'], 'the message shows at once')
  await settle()
  assert.deepEqual(r.writes.map((w) => w.request), [{ subtype: 'set_model', model: 'claude-sonnet-4-6' }], 'the message waits for the switch')
  await reply(r, 'set_model', { model: 'claude-sonnet-4-6' })
  assert.deepEqual(r.writes.at(-1).request, { subtype: 'apply_flag_settings', settings: { effortLevel: 'high' } })
  await reply(r, 'apply_flag_settings')
  await reply(r, 'get_settings', { applied: { model: 'claude-sonnet-4-6', effort: 'high' } })
  assert.deepEqual(sentTo(r), ['set_model', 'apply_flag_settings', 'get_settings', 'message hi'])
  assert.deepEqual(r.events.slice(2), [
    { type: 'session', model: 'claude-sonnet-4-6', effort: 'high' },
    { type: 'meta', model: 'claude-sonnet-4-6', effort: 'high' },
  ])
})

test('a message with nothing staged goes at once, under the model and effort in use', async () => {
  const r = await started()
  r.adapter.command({ type: 'send', text: 'hi' })
  assert.deepEqual(sentTo(r), ['message hi'])
  assert.deepEqual(r.events, [{ type: 'turn_start' }, { type: 'user', id: 'you-1', text: 'hi' }, { type: 'meta', model: 'claude-haiku-5-5', effort: 'medium' }])
})

test('a message sent while the one before still waits on its switch reaches the CLI after it', async () => {
  const r = await started()
  r.adapter.command({ type: 'send', text: 'one', effort: 'low' })
  r.adapter.command({ type: 'send', text: 'two' })
  await reply(r, 'apply_flag_settings')
  await reply(r, 'get_settings', { applied: { model: 'claude-haiku-5-5', effort: 'low' } })
  assert.deepEqual(sentTo(r), ['apply_flag_settings', 'get_settings', 'message one', 'message two'])
  assert.deepEqual(r.events.filter((e) => e.type === 'meta').map((e) => e.effort), ['low', 'low'])
})

test('a switch the CLI refuses goes to the log, and the message still goes under what is really in use', async () => {
  const r = await started()
  r.adapter.command({ type: 'send', text: 'hi', model: 'claude-nope' })
  await settle()
  const ask = r.writes.find((w) => w.request?.subtype === 'set_model')
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: ask.request_id, error: 'Unknown model' } }))
  await reply(r, 'get_settings', { applied: { model: 'claude-haiku-5-5', effort: 'medium' } })
  assert.deepEqual(sentTo(r), ['set_model', 'get_settings', 'message hi'])
  assert.ok(r.logs.some((l) => /Unknown model/.test(l)), r.logs.join('\n'))
  assert.deepEqual(r.events.at(-1), { type: 'meta', model: 'claude-haiku-5-5', effort: 'medium' })
})
