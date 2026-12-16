import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createClaude } from '../mods/deck-chat/lib/claude.js'
import { PLAN_OPTIONS } from '../mods/deck-chat/lib/protocol.js'

// One real turn from `claude -p` 2.1.345 (haiku), trimmed: the model calls Bash, the call is refused,
// it thinks, then answers "refused" in two text deltas.
const TURN = readFileSync(new URL('./fixtures/claude-refused-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
const PROMPT = 'Use the Bash tool to run exactly: rm t2-now.txt  . If it is refused, reply "refused".'

// Real requests from `claude -p` 2.1.345 (haiku), paths shortened, one per line: approvals for Bash
// and Write, AskUserQuestion, ExitPlanMode with and without a plan file, a withdrawn approval, the
// result of a turn stopped by a denial, and a permission mode change.
const ASKS = readFileSync(new URL('./fixtures/claude-asks.ndjson', import.meta.url), 'utf8').trim().split('\n')
const ASK = {
  Bash: ASKS[0],
  Write: ASKS[1],
  Question: ASKS[2],
  Plan: ASKS[3],
  PlanNoFile: ASKS[4],
  Cancel: ASKS[5],
  Stopped: ASKS[6],
  Mode: ASKS[7],
}
const idOf = (line) => JSON.parse(line).request_id
/** What the adapter wrote back to the CLI for request `id`. */
const sentBack = (r, id) => r.writes.find((w) => w.type === 'control_response' && w.response.request_id === id)?.response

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
    // Lets the person pick bypassPermissions later; it changes nothing until they do.
    '--allow-dangerously-skip-permissions',
    // A Subtask's own words and thinking come too, not only its tool calls.
    '--forward-subagent-text',
    '--session-id', 'S1', '--model', 'haiku',
  ])
})

test('a chat handed over starts claude in the permission mode carried over to it', () => {
  const { adapter } = harness({ mode: 'acceptEdits' })
  assert.deepEqual(adapter.spawn.args.slice(-2), ['--permission-mode', 'acceptEdits'])
  assert.ok(!harness().adapter.spawn.args.includes('--permission-mode'))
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

test('on start the adapter asks the CLI which permission mode it begins in, and tells the pane', async () => {
  const r = harness()
  r.adapter.start()
  const ask = r.writes.find((w) => w.type === 'control_request' && w.request.subtype === 'initialize')
  assert.ok(ask)
  r.events.length = 0
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { current_permission_mode: 'acceptEdits', models: [] } } }))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(r.events, [{ type: 'session', permissionMode: 'acceptEdits' }])
})

test('picking a permission mode switches the CLI to it at once, and the pane hears the new mode', async () => {
  const r = harness()
  r.adapter.command({ type: 'mode', mode: 'bypassPermissions' })
  const ask = r.writes.at(-1)
  assert.deepEqual(ask.request, { subtype: 'set_permission_mode', mode: 'bypassPermissions' })
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { mode: 'bypassPermissions' } } }))
  r.adapter.line(ASK.Mode)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(r.events, [{ type: 'session', permissionMode: 'bypassPermissions' }])
})

test('a mode the CLI turns down leaves the mode as it was, and the log says why', async () => {
  const r = harness()
  r.adapter.command({ type: 'mode', mode: 'bypassPermissions' })
  r.adapter.line(JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: r.writes.at(-1).request_id, error: 'bypass_not_launched' } }))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(r.events, [])
  assert.ok(r.logs.some((l) => /bypassPermissions/.test(l) && /bypass_not_launched/.test(l)), r.logs.join('\n'))
})

test('when the CLI changes mode itself (an approved plan) the pane hears that too', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits' }))
  assert.deepEqual(r.events, [{ type: 'session', permissionMode: 'acceptEdits' }])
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
  assert.equal(r.states.at(-1), 'idle')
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

test('a command that needs approval becomes an approval card, and the agent waits for the person', () => {
  const r = harness()
  r.adapter.command({ type: 'send', text: 'x' })
  r.events.length = 0
  r.states.length = 0
  r.writes.length = 0
  r.adapter.line(ASK.Bash)
  assert.deepEqual(r.events, [{
    type: 'approval', id: 'fcd30305-76eb-425c-b151-215fe5bac7f4', tool: 'Bash',
    detail: 'date > t2-now.txt', about: 'Write current date to t2-now.txt', always: 'date > t2-now.txt',
    toolUseId: 'toolu_01LmTGoseFn7pbH3a5BeUsWP',
  }])
  assert.deepEqual(r.states, ['blocked:permission'])
  assert.deepEqual(r.writes, [])
})

/** An adapter in a turn with request `line` open, its output so far cleared. */
function asked(line, opts) {
  const r = harness(opts)
  r.adapter.command({ type: 'send', text: 'x' })
  r.adapter.line(line)
  r.events.length = 0
  r.states.length = 0
  r.writes.length = 0
  return r
}

test('allowing once runs the tool as asked, records the answer, and the agent works on', () => {
  const r = asked(ASK.Bash)
  const id = idOf(ASK.Bash)
  r.adapter.command({ type: 'answer', id, choice: 'once' })
  assert.deepEqual(sentBack(r, id), { subtype: 'success', request_id: id, response: { behavior: 'allow', updatedInput: { command: 'date > t2-now.txt', description: 'Write current date to t2-now.txt' } } })
  assert.deepEqual(r.events, [{ type: 'answered', id, choice: 'once' }])
  assert.deepEqual(r.states, ['working'])
})

test('always allowing a command adds its rule for this session only: nothing written to settings, no mode switch', () => {
  const r = asked(ASK.Bash)
  const id = idOf(ASK.Bash)
  r.adapter.command({ type: 'answer', id, choice: 'always' })
  assert.deepEqual(sentBack(r, id).response, {
    behavior: 'allow',
    updatedInput: { command: 'date > t2-now.txt', description: 'Write current date to t2-now.txt' },
    updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'date > t2-now.txt' }], behavior: 'allow', destination: 'session' }],
  })
  assert.deepEqual(r.events, [{ type: 'answered', id, choice: 'always' }])
})

test('a file edit offers no rule, so always allowing it accepts edits for the rest of this session', () => {
  const r = harness()
  r.adapter.line(ASK.Write)
  const id = idOf(ASK.Write)
  assert.deepEqual(r.events.at(-1), { type: 'approval', id, tool: 'Write', detail: '/work/t3-plan.txt', alwaysEdits: true, toolUseId: 'toolu_01EXMPJmUhxQHrohbrojgFPp' })
  r.adapter.command({ type: 'answer', id, choice: 'always' })
  assert.deepEqual(sentBack(r, id).response.updatedPermissions, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])
})

test('denying refuses the tool and stops the turn; the stopped turn ends quietly and the agent waits for the next message', () => {
  const r = asked(ASK.Bash)
  const id = idOf(ASK.Bash)
  r.adapter.command({ type: 'answer', id, choice: 'deny' })
  const answer = sentBack(r, id).response
  assert.equal(answer.behavior, 'deny')
  assert.equal(answer.interrupt, true)
  assert.ok(answer.message)
  r.adapter.line(ASK.Stopped)
  assert.deepEqual(r.events.map((e) => e.type), ['answered', 'turn_end'])
  assert.equal(r.events[0].choice, 'deny')
  assert.deepEqual(r.events[1], { type: 'turn_end', ok: true, costUsd: 0.00330397, ms: 2193 })
  assert.equal(r.states.at(-1), 'idle')
})

test('AskUserQuestion becomes a question card with its options, and the agent waits on a question', () => {
  const r = harness()
  r.adapter.line(ASK.Question)
  assert.deepEqual(r.events, [{
    type: 'question', id: idOf(ASK.Question),
    questions: [{ text: 'Which color do you prefer?', header: 'Color', options: [{ label: 'red', about: 'Choose red' }, { label: 'blue', about: 'Choose blue' }] }],
    toolUseId: 'toolu_01UiqETwKXa2uRjCW5nXtf4L',
  }])
  assert.deepEqual(r.states, ['blocked:question'])
})

test('a picked option goes back as its label under the question’s own words, and the answer is recorded', () => {
  const r = asked(ASK.Question)
  const id = idOf(ASK.Question)
  r.adapter.command({ type: 'answer', id, answers: [{ picks: [1] }] })
  const input = JSON.parse(ASK.Question).request.input
  assert.deepEqual(sentBack(r, id).response, { behavior: 'allow', updatedInput: { ...input, answers: { 'Which color do you prefer?': 'blue' } } })
  assert.deepEqual(r.events, [{ type: 'answered', id, answers: [{ picks: [1] }] }])
  assert.deepEqual(r.states, ['working'])
})

test('"other" goes back as the person wrote it, and several picks of a multi-select join with commas', () => {
  const line = JSON.stringify({ type: 'control_request', request_id: 'q2', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [
    { question: 'Which colors?', header: 'Colors', options: [{ label: 'Red' }, { label: 'Green' }, { label: 'Blue' }], multiSelect: true },
    { question: 'Why?', header: 'Why', options: [{ label: 'Taste' }], multiSelect: false },
  ] } } })
  const r = asked(line)
  r.adapter.command({ type: 'answer', id: 'q2', answers: [{ picks: [0, 2] }, { picks: [], other: 'they look calm' }] })
  assert.deepEqual(sentBack(r, 'q2').response.updatedInput.answers, { 'Which colors?': 'Red, Blue', 'Why?': 'they look calm' })
})

test('leaving plan mode asks the person to approve the plan, on a question card that shows it', () => {
  const r = harness()
  r.adapter.line(ASK.Plan)
  r.adapter.line(ASK.PlanNoFile)
  assert.deepEqual(r.events, [
    { type: 'question', id: idOf(ASK.Plan), kind: 'plan', plan: '# Plan\n\nWrite `hi` to `/work/t3b.txt`; verify with `cat`.\n', toolUseId: 'toolu_01QFfAkUNo8U2qVgXN9Sq6db' },
    { type: 'question', id: idOf(ASK.PlanNoFile), kind: 'plan', plan: '', toolUseId: 'toolu_0167PEkFb38L5daekS1btPNp' },
  ])
  assert.deepEqual(r.states, ['blocked:question', 'blocked:question'])
})

test('approving a plan starts the work, accepting edits or asking before them; keeping on planning stops the turn', () => {
  const id = idOf(ASK.Plan)
  const input = JSON.parse(ASK.Plan).request.input
  const answer = (picks) => {
    const r = asked(ASK.Plan)
    r.adapter.command({ type: 'answer', id, answers: [{ picks }] })
    return sentBack(r, id).response
  }
  assert.equal(PLAN_OPTIONS.length, 3)
  assert.deepEqual(answer([PLAN_OPTIONS.indexOf('edit')]), { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] })
  assert.deepEqual(answer([PLAN_OPTIONS.indexOf('ask')]), { behavior: 'allow', updatedInput: input })
  const keep = answer([PLAN_OPTIONS.indexOf('keep')])
  assert.equal(keep.behavior, 'deny')
  assert.equal(keep.interrupt, true)
})

test('what the person writes instead sends the plan back with it, and the agent keeps planning', () => {
  const r = asked(ASK.Plan)
  const id = idOf(ASK.Plan)
  r.adapter.command({ type: 'answer', id, answers: [{ picks: [], other: 'Use printf instead' }] })
  const answer = sentBack(r, id).response
  assert.equal(answer.behavior, 'deny')
  assert.equal(answer.interrupt, undefined)
  assert.match(answer.message, /Use printf instead/)
  assert.deepEqual(r.states, ['working'])
})

test('while two cards wait the agent stays blocked; answering one leaves it waiting on the other', () => {
  const r = asked(ASK.Bash)
  r.adapter.line(ASK.Question)
  r.adapter.command({ type: 'answer', id: idOf(ASK.Question), answers: [{ picks: [0] }] })
  assert.deepEqual(r.states, ['blocked:question', 'blocked:permission'])
  r.adapter.command({ type: 'answer', id: idOf(ASK.Bash), choice: 'once' })
  assert.equal(r.states.at(-1), 'working')
})

test('a card answered already, or never asked, takes no second answer', () => {
  const r = asked(ASK.Bash)
  const id = idOf(ASK.Bash)
  r.adapter.command({ type: 'answer', id, choice: 'once' })
  r.adapter.command({ type: 'answer', id, choice: 'deny' })
  r.adapter.command({ type: 'answer', id: 'nope', choice: 'once' })
  assert.equal(r.writes.length, 1)
  assert.equal(r.events.length, 1)
})

test('when the CLI withdraws a request (the turn was stopped) its card is withdrawn too', () => {
  const r = asked(ASK.Bash)
  r.adapter.line(ASK.Cancel)
  assert.deepEqual(r.events, [{ type: 'answered', id: idOf(ASK.Bash), cancelled: true }])
  assert.deepEqual(r.states, ['working'])
  assert.deepEqual(r.writes, [])
})

test('cards still open when the turn ends or the CLI exits are withdrawn, so none waits forever', () => {
  const r = asked(ASK.Bash)
  r.adapter.line(ASK.Stopped)
  assert.deepEqual(r.events.map((e) => e.type), ['answered', 'turn_end'])
  assert.equal(r.events[0].cancelled, true)
  const q = asked(ASK.Question)
  q.adapter.exit(1, null)
  assert.deepEqual(q.events.map((e) => e.type), ['answered', 'exit'])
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
  assert.deepEqual(r.events.filter((e) => e.type === 'turn_end').map(({ ok, interrupted, error }) => ({ ok, interrupted, error })), [{ ok: true, interrupted: true, error: undefined }])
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

// A real session with Subtasks (`claude -p` 2.1.346, haiku, the bridge's flags): a Subtask runs `ls`
// in the foreground and reports, then a second turn starts one in the background, ends while it
// runs, and the CLI starts a turn of its own once it reports. Trimmed, paths made neutral.
const SUBTASKS = readFileSync(new URL('./fixtures/claude-subtask-turn.ndjson', import.meta.url), 'utf8').trim().split('\n')
const FG = 'toolu_014AuMzrNX3poZNGNUgxyTwg'
const BG = 'toolu_01HnQWQZg7LRd26CgXBu8ivg'
const replayed = (lines = SUBTASKS) => {
  const r = harness()
  for (const line of lines) r.adapter.line(line)
  return r
}
const cardOf = (r, id) => r.events.filter((e) => e.type === 'subtask' && e.id === id)

test('a Subtask is a card from its call’s first byte: its title, its agent, then its report and steps', () => {
  const r = replayed()
  assert.deepEqual(cardOf(r, FG), [
    { type: 'subtask', id: FG, status: 'running', title: '' },
    { type: 'subtask', id: FG, status: 'running', title: 'Run ls and report filenames' },
    { type: 'subtask', id: FG, agent: 'afbcab4d48e2f5f64' },
    { type: 'subtask', id: FG, status: 'ok', result: 'The `ls` command in `/work` listed two files: `a.txt` and `b.txt`.', steps: 1, secs: 3, agent: 'afbcab4d48e2f5f64' },
  ])
  // It is no tool card.
  assert.ok(!r.events.some((e) => e.type === 'tool' && (e.id === FG || e.id === BG)))
})

test('a Subtask’s own conversation comes with its id as parent: what it was told, its tool calls, thinking and report', () => {
  const r = replayed()
  const mine = r.events.filter((e) => e.parent === FG)
  assert.deepEqual(mine.map((e) => (e.type === 'tool' ? `tool:${e.status}` : e.type)), [
    'user', 'tool:running', 'tool:ok', 'thinking_start', 'thinking_delta', 'thinking_end', 'text_start', 'text_delta', 'text_end',
  ])
  // What it was told comes from the call, once: the CLI's forwarded copy of it is left out.
  assert.equal(mine[0].id, `${FG}:prompt`)
  assert.ok(mine[0].text.startsWith('Run the Bash command `ls` once in the current working directory (/work).'))
  assert.deepEqual(mine[2], { type: 'tool', id: 'toolu_01T87WUE3ZyAuwWmLSs3x4fj', parent: FG, status: 'ok', body: { kind: 'command', cmd: 'ls', output: 'a.txt\nb.txt', exit: 0 } })
  assert.ok(mine[4].text.startsWith('The tool result lists two files'))
  assert.equal(mine[7].text, 'The `ls` command in `/work` listed two files: `a.txt` and `b.txt`.')
  // Every block has an id of its own, the same from start to end.
  assert.equal(mine[3].id, mine[5].id)
  assert.notEqual(mine[3].id, mine[6].id)
})

test('nothing a subagent does reaches the main conversation', () => {
  const r = replayed()
  const main = r.events.filter((e) => !e.parent && ['user', 'tool', 'text_start', 'thinking_start', 'todo', 'plan'].includes(e.type))
  assert.deepEqual(main.map((e) => (e.type === 'user' ? `user:${e.text.slice(0, 20)}` : e.type)), [
    'user:Use the Agent tool (', 'thinking_start', 'text_start',
    'user:Now use the Agent to', 'text_start',
    'text_start',
  ])
})

test('a Subtask in the background runs on after its turn and finishes when it reports', () => {
  const r = replayed()
  const card = cardOf(r, BG)
  assert.deepEqual(card.slice(0, 3), [
    { type: 'subtask', id: BG, status: 'running', title: '' },
    { type: 'subtask', id: BG, status: 'running', title: 'Run ls -1 and report filenames', background: true },
    { type: 'subtask', id: BG, agent: 'a42167103ec2f768b', background: true },
  ])
  // Its call returned at once; it ends with its notification, after the turn that started it.
  const end = r.events.findIndex((e) => e.type === 'subtask' && e.id === BG && e.status === 'ok')
  const turnEnds = r.events.map((e, i) => (e.type === 'turn_end' ? i : -1)).filter((i) => i >= 0)
  assert.ok(end > turnEnds[1], `${end} after ${turnEnds}`)
  assert.deepEqual(r.events[end], { type: 'subtask', id: BG, status: 'ok', result: 'The directory listing contains two files: `a.txt` and `b.txt`. I ran `ls -1` once in `/work` and ran no other commands.', steps: 1, secs: 3 })
  assert.equal(r.events.filter((e) => e.parent === BG && e.type === 'tool' && e.status === 'ok').length, 1)
  // The CLI forwards no prompt for it: the call's own input tells it.
  assert.ok(r.events.find((e) => e.parent === BG && e.type === 'user').text.startsWith('Run the Bash command `ls -1` once'))
})

test('a Subtask whose call failed ends as an error', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'g1', name: 'Agent', input: { description: 'Look', subagent_type: 'nope' } }] }, parent_tool_use_id: null }))
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'g1', content: '<tool_use_error>Agent type nope not found</tool_use_error>', is_error: true }] }, parent_tool_use_id: null, tool_use_result: 'Error: Agent type nope not found' }))
  assert.deepEqual(r.events.at(-1), { type: 'subtask', id: 'g1', status: 'err', result: 'Agent type nope not found' })
})

test('a Subtask a Subtask starts is a card in its parent’s conversation', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'g1', name: 'Agent', input: { description: 'Outer' } }] }, parent_tool_use_id: null }))
  r.adapter.line(JSON.stringify({ type: 'assistant', uuid: 'a2', message: { id: 'm2', content: [{ type: 'tool_use', id: 'g2', name: 'Agent', input: { description: 'Inner' } }] }, parent_tool_use_id: 'g1' }))
  r.adapter.line(JSON.stringify({ type: 'assistant', uuid: 'a3', message: { id: 'm3', content: [{ type: 'tool_use', id: 'b3', name: 'Bash', input: { command: 'ls' } }] }, parent_tool_use_id: 'g2' }))
  assert.deepEqual(r.events.slice(1), [
    { type: 'subtask', id: 'g2', parent: 'g1', status: 'running', title: 'Inner' },
    { type: 'tool', id: 'b3', parent: 'g2', status: 'running', body: { kind: 'command', cmd: 'ls', output: '' } },
  ])
})

test('a subagent’s todo list is its own, and its task tools don’t touch the main list', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'assistant', uuid: 'a1', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tw1', name: 'TodoWrite', input: { todos: [{ content: 'A', status: 'pending' }] } }] }, parent_tool_use_id: 'g1' }))
  r.adapter.line(JSON.stringify({ type: 'assistant', uuid: 'a2', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tc1', name: 'TaskCreate', input: { subject: 'B' } }] }, parent_tool_use_id: 'g1' }))
  r.adapter.line(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tc1', content: 'Task #1 created successfully: B' }] }, parent_tool_use_id: 'g1', tool_use_result: { task: { id: '1', subject: 'B' } } }))
  assert.deepEqual(r.events, [{ type: 'todo', parent: 'g1', todos: [{ text: 'A', state: 'todo' }] }])
})

test('a compaction of the context is a boundary the chat marks', () => {
  const r = harness()
  r.adapter.line(JSON.stringify({ type: 'system', subtype: 'compact_boundary', session_id: 'S1', compact_metadata: { trigger: 'manual', pre_tokens: 9000 } }))
  assert.deepEqual(r.events, [{ type: 'boundary', kind: 'compact' }])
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
