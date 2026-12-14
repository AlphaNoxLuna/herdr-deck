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

test('stopping when nothing runs asks nothing of the CLI', () => {
  const r = harness()
  r.adapter.command({ type: 'interrupt' })
  assert.deepEqual(r.writes, [])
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
