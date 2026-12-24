import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HISTORY_SH, parseHistory, historyEntries, historyItems, subtaskHistory } from '../mods/deck-chat/lib/history.js'
import { TAKEOVER_SH, parseTakeover, occupied } from '../mods/deck-chat/lib/takeover.js'
import { shellCommand, codexMode, codexPolicy, patchFiles, codexModels, fromRollout } from '../mods/deck-chat/lib/codextools.js'
import { createCodex } from '../mods/deck-chat/lib/codex.js'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'

// The rollout Codex 0.177.4 wrote for the turns in codex-turns.ndjson (thread T1; big text cut, paths
// shortened), and the one its Subtask's subagent wrote in a thread of its own.
const ROLLOUT = readFileSync(new URL('./fixtures/codex-rollout.jsonl', import.meta.url), 'utf8')
const CHILD_ROLLOUT = readFileSync(new URL('./fixtures/codex-rollout-child.jsonl', import.meta.url), 'utf8')
const ROWS = readFileSync(new URL('./fixtures/codex-turns.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const T1 = '01a2762e-3dd2-74d1-8821-2ac5f8c3fe4e'
const CHILD = '01a2762f-5a7c-7411-96de-51ac7a2efe24'
const DAY = '.codex/sessions/2026/12/15'
const file = (id) => `${DAY}/rollout-2026-12-15T04-11-12-${id}.jsonl`

function home(files) {
  const h = mkdtempSync(join(tmpdir(), 'deck-chat-codex-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(h, path, '..'), { recursive: true })
    writeFileSync(join(h, path), text)
  }
  return h
}
const run = (h, script, ...args) => execFileSync('sh', ['-c', script, 'deck-chat', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
const read = (h, id, end = '', want = '') => run(h, HISTORY_SH, 'codex', id, '', String(end), String(want))

const lines = (...xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n'

test('a rollout page keeps the items Codex recorded and the turns that failed; the rest comes back empty, keeping its place', () => {
  const h = home({ [file(T1)]: ROLLOUT })
  const page = parseHistory(read(h, T1, '', 1000))
  const rows = page.text.split('\n').slice(0, -1)
  assert.equal(rows.length, ROLLOUT.trim().split('\n').length)
  const kept = rows.filter(Boolean).map((r) => JSON.parse(r))
  // Item records and the turn that was stopped; the response items say the same again, and go.
  assert.ok(kept.every((d) => d.type === 'event_msg' && ['item_completed', 'turn_aborted'].includes(d.payload.type)), JSON.stringify(kept.map((d) => d.payload?.type)))
  assert.equal(kept.filter((d) => d.payload.type === 'item_completed').length, ROLLOUT.match(/"type":"item_completed"/g).length)
  // The picture sent is left out, its place kept.
  assert.ok(!page.text.includes(';base64,'))
  assert.ok(page.text.includes('"image_url":""'))
})

test('Codex’s history shows what the chat showed: messages, commands, edits, a Subtask with its report, the compaction', () => {
  const items = historyItems('codex', historyEntries('codex', ROLLOUT, 0))
  const looks = items.map((x) => [x.t, x.status ?? '', x.text ?? x.md ?? x.body?.cmd ?? x.body?.path ?? x.title ?? x.kind])
  assert.deepEqual(looks.slice(0, 11), [
    ['user', '', 'Reply with just the word hi.'], ['text', '', 'hi'],
    ['user', '', 'Run the shell command `touch b.txt` (exactly that), then reply ok.'], ['tool', 'ok', 'touch b.txt'], ['text', '', 'ok'],
    ['user', '', 'Run the shell command `rm a.txt` (exactly that). If it is denied, just reply denied, do not retry.'], ['tool', 'declined', 'rm a.txt'], ['text', '', 'denied'],
    ['user', '', 'Use apply_patch to change the line \'world\' to \'there\' in a.txt. Do nothing else, then reply ok.'], ['tool', 'ok', '/work/a.txt'], ['text', '', 'ok'],
  ])
  const sub = items.find((x) => x.t === 'subtask')
  assert.deepEqual(sub, {
    t: 'subtask', id: 'exec-2bf0a4d1-f1ff-4294-8c6c-970d67b2f8b3', status: 'ok', title: 'Reply with just the word pong.',
    items: [], family: 'codex', agent: CHILD, result: 'pong', line: 171,
  })
  assert.deepEqual(looks.at(-1), ['divider', '', 'compact'])
  assert.equal(items.filter((x) => x.interrupted).length, 1)
  // Tool cards go by the call's id, as live; the rest by line, apart from the live chat's.
  assert.ok(items.every((x) => ((x.t === 'tool' || x.t === 'subtask') ? x.id.startsWith('exec-') : x.id.startsWith('h:l')) && typeof x.line === 'number'))
})

test('a late exit stays in its interrupted turn and a declined command never acquires an exit code', () => {
  const row = (turn_id, payload) => ({ timestamp: '2026-12-23T13:03:31Z', type: 'event_msg', payload: { ...payload, turn_id } })
  const abort = { type: 'turn_aborted', reason: 'interrupted' }
  const item = (id, status, exit_code) => ({ type: 'item_completed', item: { id, type: 'CommandExecution', status, exit_code, command: ['sleep', '90'] } })
  const log = lines(row('t1', abort), row('t2', item('cmd2', 'declined', null)), row('t2', abort), row('t1', item('cmd1', 'completed', 0)))
  const page = parseHistory(read(home({ [file('s')]: log }), 's'))
  const items = historyItems('codex', historyEntries('codex', page.text, 0))
  assert.deepEqual(items.map((x) => x.interrupted ? 'interrupted' : [x.id, x.status, x.body.exit]), [
    ['cmd1', 'ok', 0], 'interrupted', ['cmd2', 'declined', undefined], 'interrupted',
  ])
  assert.equal(historyItems('codex', historyEntries('codex', lines(row('legacy', abort)), 0))[0].interrupted, true)
})

test('partial output from an unfinished command is preserved without inventing a zero exit', () => {
  const old = lines(
    { type: 'response_item', payload: { type: 'function_call', call_id: 'c', name: 'shell', arguments: '{"cmd":"wait"}' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c', output: 'Process running with session ID 9\nOutput:\npending' } },
  )
  const paged = lines({ type: 'event_msg', payload: {
    type: 'item_completed', item: { type: 'CommandExecution', id: 'c', status: 'completed', command: 'wait', aggregated_output: 'pending', exit_code: null },
  } })
  for (const text of [old, paged]) {
    const [tool] = historyItems('codex', historyEntries('codex', text, 0))
    assert.deepEqual([tool.status, tool.body.exit, tool.body.output], ['unknown', undefined, 'pending'])
  }
})

test('history shows a turn as the live chat showed it', async () => {
  let chat = emptyChat()
  let seq = 0
  const writes = []
  const adapter = createCodex({ cwd: '/work' }, {
    emit: (e) => { chat = reduce(chat, { ...e, seq: ++seq, at: seq * 1000 }) },
    write: (o) => writes.push(o), log() {}, status() {},
  })
  const tick = () => new Promise((r) => setImmediate(r))
  adapter.start()
  await tick()
  adapter.line(JSON.stringify({ id: writes.find((w) => w.method === 'initialize').id, result: {} }))
  await tick()
  adapter.line(JSON.stringify({ id: writes.find((w) => w.method === 'thread/start').id, result: { thread: { id: T1 }, model: 'gpt-5.6-luna', approvalPolicy: 'untrusted', sandbox: { type: 'readOnly' } } }))
  await tick()
  const turns = ['hi', 'cmd-accept', 'cmd-decline', 'patch', 'plan', 'session1', 'session2', 'image', 'model-switch', 'subagent']
  for (const turn of turns) {
    const rows = ROWS.filter((x) => x.turn === turn)
    // The words only: history shows no pictures.
    adapter.command({ type: 'send', text: rows.find((x) => x.dir === 'out' && x.msg.method === 'turn/start').msg.params.input[0].text })
    await tick()
    for (const x of rows.filter((x) => x.dir === 'in')) {
      adapter.line(JSON.stringify(x.msg))
      if (x.msg.method && x.msg.id !== undefined) adapter.command({ type: 'answer', id: `ask-${x.msg.id}`, choice: turn === 'cmd-decline' ? 'deny' : 'once' })
    }
    await tick()
  }
  // History has no cards for what the person was asked, nor the model lines; a Subtask's
  // conversation stays in its own rollout until opened.
  const same = (items) => items
    .filter((x) => !['approval', 'question', 'meta'].includes(x.t))
    .map(({ id: _i, line: _l, secs: _s, since: _c, live: _v, streaming: _r, items: _x, family: _f, background: _b, ...x }) => x)
  const history = historyItems('codex', historyEntries('codex', ROLLOUT, 0)).filter((x) => x.line < 190)
  assert.deepEqual(same(history), same(chat.items))
})

test('a Subtask from history opens on its subagent’s own rollout', () => {
  const h = home({ [file(CHILD)]: CHILD_ROLLOUT })
  const items = subtaskHistory('codex', read(h, CHILD, '', 4000))
  assert.deepEqual(items.map((x) => [x.t, x.text ?? x.md]), [['user', 'Reply with just the word pong.'], ['text', 'pong']])
  assert.equal(subtaskHistory('codex', read(h, 'gone')), null)
})

test('an older rollout (no item records) is read by the shared decoder: commands with their exit, patches as diffs, the plan as the todo list', () => {
  const at = (n) => `2026-12-14T10:${String(n).padStart(2, '0')}:00.000Z`
  const cx = (n, payload) => ({ timestamp: at(n), type: 'response_item', payload })
  const log = lines(
    { timestamp: at(0), type: 'session_meta', payload: { id: 's1', cwd: '/r', base_instructions: { text: 'x'.repeat(5000) } } },
    cx(1, { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }),
    cx(2, { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/r</cwd>\n</environment_context>' }, { type: 'input_text', text: 'Add cursor pagination' }] }),
    cx(3, { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Find the list endpoint.' }], encrypted_content: 'zzz' }),
    cx(4, { type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'rg cursor'] }) }),
    cx(5, { type: 'function_call_output', call_id: 'c1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nsrc/orders.ts' }),
    cx(6, { type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\n*** Update File: src/orders.ts\n@@\n-a\n+b\n+c\n*** Add File: src/new.ts\n+x\n*** End Patch' }),
    cx(7, { type: 'custom_tool_call_output', call_id: 'c2', output: 'Success. Updated the following files:\nM src/orders.ts\nA src/new.ts' }),
    cx(8, { type: 'function_call', name: 'update_plan', call_id: 'up1', arguments: JSON.stringify({ plan: [{ step: 'Cursor', status: 'completed' }, { step: 'Tests', status: 'in_progress' }] }) }),
    cx(9, { type: 'function_call_output', call_id: 'up1', output: 'Plan updated' }),
    cx(10, { type: 'function_call', name: 'shell', call_id: 'c3', arguments: JSON.stringify({ command: ['bash', '-lc', 'pnpm test'] }) }),
    cx(11, { type: 'function_call_output', call_id: 'c3', output: 'Exit code: 1\nWall time: 0.1 seconds\nOutput:\nboom' }),
    cx(12, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Tests fail.' }] }),
    { timestamp: at(13), type: 'compacted', payload: { message: 'Summary: pagination half done.', replacement_history: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'y'.repeat(5000) }] }] } },
    { timestamp: at(14), type: 'event_msg', payload: { type: 'error', message: 'stream disconnected' } },
  )
  const h = home({ [file('s1')]: log })
  const out = read(h, 's1')
  // Only the compaction's summary travels, not the history it replaced; nor the instructions.
  assert.ok(!out.includes('yyyy') && !out.includes('xxxx'))
  const page = parseHistory(out)
  const items = historyItems('codex', historyEntries('codex', page.text, page.start))
  assert.deepEqual(items.map((x) => [x.t, x.status ?? '', x.text ?? x.md ?? x.kind ?? '']), [
    ['user', '', 'Add cursor pagination'], ['thinking', '', 'Find the list endpoint.'], ['tool', 'ok', ''], ['tool', 'ok', ''], ['tool', 'ok', ''],
    ['todo', '', ''], ['tool', 'err', ''], ['text', '', 'Tests fail.'], ['divider', '', 'compact'], ['status', '', 'stream disconnected'],
  ])
  assert.deepEqual(items[2].body, { kind: 'command', cmd: 'rg cursor', output: 'src/orders.ts', exit: 0 })
  assert.deepEqual([items[3].id, items[3].body.path, items[3].body.diff], ['c2', 'src/orders.ts', '@@\n-a\n+b\n+c'])
  assert.deepEqual([items[4].id, items[4].body.path, items[4].body.add], ['c2:1', 'src/new.ts', 1])
  assert.deepEqual(items[5].todos, [{ text: 'Cursor', state: 'done' }, { text: 'Tests', state: 'doing' }])
  assert.deepEqual([items[6].body.cmd, items[6].body.exit, items[6].body.output], ['pnpm test', 1, 'boom'])
})

test('taking a Codex session over: its folder is its last turn’s; whoever holds its writer lock, or names it, has it', async (t) => {
  const h = home({
    [file(T1)]: ROLLOUT,
    [`.codex/thread-writer-locks/${T1}.lock`]: '',
  })
  const look = () => parseTakeover(run(h, TAKEOVER_SH, 'codex', T1, ''))
  const free = look()
  assert.equal(free.cwd, '/work')
  assert.equal(free.lines, ROLLOUT.trim().split('\n').length)
  // A lock file nobody holds says nothing: Codex leaves them behind.
  assert.equal(occupied(free, { recent: 0 }), null)
  // An app-server holding the lock open.
  const fd = openSync(join(h, `.codex/thread-writer-locks/${T1}.lock`), 'r')
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: ['ignore', 'ignore', 'ignore', fd] })
  t.after(() => holder.kill())
  let held
  for (let i = 0; i < 50 && !held?.holders.some((x) => x.pid === holder.pid); i++) {
    await new Promise((r) => setTimeout(r, 20))
    held = look()
  }
  assert.deepEqual(held.holders.find((x) => x.pid === holder.pid)?.how, ['lock'])
  assert.equal(occupied(held, { recent: 0 }).by, 'process')
})

test('the command as the model wrote it, without the login shell Codex runs it under', () => {
  assert.equal(shellCommand("/bin/zsh -lc 'touch b.txt'"), 'touch b.txt')
  assert.equal(shellCommand(`/bin/bash -lc 'echo '\\''hi'\\'' && ls'`), "echo 'hi' && ls")
  assert.equal(shellCommand('bash -c "printf \\"%s\\" x"'), 'printf "%s" x')
  assert.equal(shellCommand(['/bin/zsh', '-lc', 'git status']), 'git status')
  assert.equal(shellCommand(['ls', '-la']), 'ls -la')
  // More than one word after -c is not the shell's script: left as it is.
  assert.equal(shellCommand('/bin/sh -c ls -la'), '/bin/sh -c ls -la')
  assert.equal(shellCommand('rg -n x'), 'rg -n x')
})

test('Codex’s permission presets, and settings that are none of them', () => {
  assert.equal(codexMode('on-request', { type: 'readOnly' }), 'read-only')
  assert.equal(codexMode('on-request', { type: 'workspaceWrite', networkAccess: true }), 'auto')
  assert.equal(codexMode('never', { type: 'dangerFullAccess' }), 'full-access')
  assert.equal(codexMode('untrusted', { type: 'readOnly' }), 'untrusted · read-only')
  assert.equal(codexMode({ granular: {} }, { type: 'workspaceWrite' }), 'granular · workspace-write')
  // A sandbox of the same kind keeps the config's settings for it.
  const now = { approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/x'], networkAccess: true } }
  assert.deepEqual(codexPolicy('auto', now), { approvalPolicy: 'on-request', sandboxPolicy: now.sandboxPolicy })
  assert.deepEqual(codexPolicy('read-only', now), { approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly' } })
  assert.equal(codexPolicy('nope', now), null)
})

test('patches and rollout items read as the app-server’s', () => {
  assert.deepEqual(patchFiles('*** Begin Patch\n*** Update File: a.txt\n*** Move to: b.txt\n@@ def f\n x\n-y\n+z\n*** Delete File: c.txt\n*** End Patch'), [
    { path: 'b.txt', diff: '@@\n x\n-y\n+z' }, { path: 'c.txt', diff: '' },
  ])
  assert.deepEqual(fromRollout({ type: 'CollabAgentToolCall', id: 'c', tool: 'spawn_agent', status: 'completed', receiver_thread_ids: ['t'], prompt: 'p', agents_states: { t: { errored: 'boom' } } }).agentsStates, { t: { status: 'errored', message: 'boom' } })
  assert.equal(fromRollout({ type: 'Unknown' }), null)
  assert.deepEqual(codexModels([{ model: 'm', displayName: 'M', supportedReasoningEfforts: [{ reasoningEffort: 'low' }], defaultReasoningEffort: 'high', inputModalities: ['text'] }]), [
    { id: 'm', name: 'M', efforts: ['low'], images: false, effort: null },
  ])
})

test('history: a Subtask of Codex’s newer multi-agent tools is named after its task and opens on its own rollout', () => {
  const ev = (n, item) => JSON.stringify({ timestamp: `2026-12-14T20:45:${n}.000Z`, ordinal: n, type: 'event_msg', payload: { type: 'item_completed', thread_id: 'P', turn_id: 't', item } })
  const parent = [
    ev(10, { type: 'SubAgentActivity', model: 'gpt-5.6-luna', reasoning_effort: 'low', id: 'call_LgNT', kind: 'started', agent_thread_id: 'C1', agent_path: '/root/count_ls_entries' }),
    ev(11, { type: 'CollabAgentToolCall', id: 'call_fxn', tool: 'wait', status: 'completed', sender_thread_id: 'P', receiver_thread_ids: [], receiver_agents: [], agents_states: {} }),
    ev(12, { type: 'SubAgentActivity', model: null, reasoning_effort: null, id: 'subagent-completed-1', kind: 'completed', agent_thread_id: 'C1', agent_path: '/root/count_ls_entries' }),
    ev(13, { type: 'AgentMessage', id: 'msg_p', content: [{ type: 'Text', text: '8 entries.' }], phase: 'final_answer' }),
  ].join('\n') + '\n'
  const items = historyItems('codex', historyEntries('codex', parent, 0))
  assert.deepEqual(items.map((x) => [x.t, x.status ?? '', x.title ?? x.md, x.agent ?? '']), [['subtask', 'ok', 'count ls entries', 'C1'], ['text', '', '8 entries.', '']])
  // Its own rollout: what it thought, ran and said (the task it was given went encrypted).
  const child = [
    ev(52, { type: 'Reasoning', id: 'rs_1', summary_text: ['**Checking availability of exec functions**'], raw_content: [] }),
    ev(56, { type: 'CommandExecution', id: 'exec-693a', command: ['/bin/zsh', '-lc', 'ls'], cwd: 'file:///work', parsed_cmd: [{ type: 'list_files', cmd: 'ls', path: null }], status: 'completed', aggregated_output: 'a.txt\napp.txt\n', exit_code: 0 }),
    ev(63, { type: 'AgentMessage', id: 'msg_c', content: [{ type: 'Text', text: '8 entries.' }], phase: 'final_answer' }),
  ].join('\n') + '\n'
  const h = home({ [file('C1')]: child })
  assert.deepEqual(subtaskHistory('codex', read(h, 'C1')).map((x) => [x.t, x.text ?? x.md ?? x.body?.cmd]), [
    ['thinking', '**Checking availability of exec functions**'], ['tool', 'ls'], ['text', '8 entries.'],
  ])
})
