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

test('a new chat starts claude -p in stream-json both ways, with partial messages, echoes and stdio approvals, under its own session id', () => {
  const { adapter } = harness({ model: 'haiku' })
  assert.equal(adapter.spawn.command, 'claude')
  assert.deepEqual(adapter.spawn.args, [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio',
    '--session-id', 'S1', '--model', 'haiku',
  ])
})

test('resuming a session names it instead of a new id', () => {
  const { adapter } = harness({ sessionId: undefined, resume: 'R9' })
  assert.deepEqual(adapter.spawn.args.slice(-2), ['--resume', 'R9'])
  assert.ok(!adapter.spawn.args.includes('--session-id'))
})

test('on start the pane learns what this agent is, that it takes pictures, and that it is idle', () => {
  const r = harness()
  r.adapter.start()
  assert.deepEqual(r.events, [{ type: 'session', kind: 'claude', app: 'claude-code', cwd: '/work', sessionId: 'S1', images: true }])
  assert.deepEqual(r.states, ['idle'])
})

test('on start the CLI is asked for its commands; the / menu gets them, less those only its terminal UI runs', async () => {
  const r = harness()
  r.adapter.start()
  const ask = r.writes.find((w) => w.request?.subtype === 'initialize')
  assert.ok(ask, JSON.stringify(r.writes))
  r.events.length = 0
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { commands: [
    { name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '<optional custom summarization instructions>' },
    { name: 'doctor', description: 'Diagnose and verify your Claude Code installation and settings', argumentHint: '' },
    { name: '__remote-workflow', description: 'internal', argumentHint: '' },
    { name: 'forge:tdd', description: '(forge) Red to green', argumentHint: '', aliases: ['tdd'] },
  ], account: { email: 'someone@example.com' } } } }))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(r.events, [{ type: 'session', commands: [
    { name: 'compact', about: 'Clear conversation history but keep a summary in context', hint: '<optional custom summarization instructions>' },
    { name: 'forge:tdd', about: '(forge) Red to green', hint: '' },
  ] }])
  assert.ok(!r.logs.join('\n').includes('someone@example.com'))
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

// A real turn stopped by the person (2.1.345, haiku): the model runs Bash with `sleep 20`, the
// interrupt lands mid-tool, the CLI refuses the tool, says "[Request interrupted…]" and ends the turn.
const INTERRUPTED = readFileSync(new URL('./fixtures/claude-interrupted-tool.ndjson', import.meta.url), 'utf8').trim().split('\n')

test('stopping a turn asks the CLI to interrupt it, and the turn ends as interrupted rather than failed', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: 'Use the Bash tool to run exactly: sleep 20 && touch t4-a.txt   . Then reply "done".' })
  for (const line of INTERRUPTED.slice(0, -3)) r.adapter.line(line)
  r.events.length = 0
  r.states.length = 0
  r.adapter.command({ type: 'interrupt' })
  const ask = r.writes.at(-1)
  assert.deepEqual([ask.type, ask.request], ['control_request', { subtype: 'interrupt' }])
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { still_queued: [] } } }))
  for (const line of INTERRUPTED.slice(-3)) r.adapter.line(line)
  assert.deepEqual(r.events.filter((e) => e.type === 'turn_end').map(({ ok, interrupted, error }) => ({ ok, interrupted, error })), [{ ok: false, interrupted: true, error: undefined }])
  assert.equal(r.events.filter((e) => e.type === 'user').length, 0)
  assert.deepEqual(r.states, ['idle'])
})

test('a stop while nothing runs does not make the next failed turn look stopped', () => {
  const r = harness()
  r.adapter.command({ type: 'interrupt' })
  r.adapter.command({ type: 'send', text: 'x' })
  r.adapter.line(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'Reached max turns' }))
  const end = r.events.at(-1)
  assert.deepEqual([end.interrupted, end.error], [undefined, 'Reached max turns'])
})

// What a real `/clear` prints (2.1.345): the reset, the SessionStart:clear hook, the new session's
// init and an empty result. The CLI does not echo `/clear` back.
const CLEARED = readFileSync(new URL('./fixtures/claude-clear.ndjson', import.meta.url), 'utf8').trim().split('\n')

test('clearing sends /clear as a turn of its own: no message is shown, a boundary is, and the new session id follows', () => {
  const r = harness({ sessionId: 'd8f957ae-2b3a-426c-8701-4fe65a6a59d6' })
  r.adapter.start()
  r.events.length = 0
  r.states.length = 0
  r.adapter.command({ type: 'clear' })
  assert.deepEqual(r.writes.at(-1), { type: 'user', message: { role: 'user', content: '/clear' }, parent_tool_use_id: null, session_id: '' })
  for (const line of CLEARED) r.adapter.line(line)
  assert.deepEqual(r.events.map((e) => e.type), ['turn_start', 'boundary', 'session', 'turn_end'])
  assert.deepEqual(r.events[1], { type: 'boundary', kind: 'clear' })
  assert.equal(r.events[2].sessionId, '7845e915-b4b0-41ac-81f8-1a8a08f1ef5e')
  assert.equal(r.events[3].ok, true)
  assert.deepEqual(r.states, ['working', 'idle'])
  // The next message's echo is still recognised as the one just sent.
  r.adapter.command({ type: 'send', text: 'fresh' })
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: 'fresh' }, isReplay: true }))
  assert.equal(r.events.filter((e) => e.type === 'user').length, 1)
})

test('pictures go to the CLI as image blocks before the text; the pane hears which, without their bytes', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: 'What color?', images: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=', ref: 'data/deck-chat/images/c1/1.png' }] })
  assert.deepEqual(r.writes.at(-1).message, { role: 'user', content: [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    { type: 'text', text: 'What color?' },
  ] })
  const shown = r.events.find((e) => e.type === 'user')
  assert.deepEqual([shown.text, shown.images], ['What color?', [{ mediaType: 'image/png', ref: 'data/deck-chat/images/c1/1.png' }]])
})

test('a picture alone is a message too', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: '', images: [{ mediaType: 'image/jpeg', data: '/9j/', ref: 'x.jpg' }] })
  assert.deepEqual(r.writes.at(-1).message.content, [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/' } }])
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
