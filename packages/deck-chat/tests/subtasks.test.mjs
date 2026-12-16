import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  SUBTASK_TOOLS, subtaskCard, subtaskDone, subtaskReport, subtaskStep, subtaskSteps, findSubtask,
  subtaskItems, subtaskLogArgs, reportOnly, subtaskStats,
} from '../mods/deck-chat/lib/subtasks.js'

// A real subagent's log (`claude -p` 2.1.346, haiku): its prompt, one harness line of each kind it
// writes besides the conversation, `ls`, its thinking and its report. Trimmed, paths made neutral.
const LOG_FILE = new URL('./fixtures/claude-subagent-log.jsonl', import.meta.url)
const LOG = readFileSync(LOG_FILE, 'utf8')

test('Claude names the tool Task in its list and Agent when it calls it: both start a Subtask', () => {
  assert.ok(SUBTASK_TOOLS.has('Agent'))
  assert.ok(SUBTASK_TOOLS.has('Task'))
  assert.ok(!SUBTASK_TOOLS.has('Bash'))
})

test('a Subtask card is titled with what it was asked to do, and says when it runs in the background', () => {
  assert.deepEqual(subtaskCard({}), { title: '' })
  assert.deepEqual(subtaskCard({ description: 'Run ls and report filenames', subagent_type: 'general-purpose', run_in_background: false, prompt: 'Run `ls`.' }), { title: 'Run ls and report filenames' })
  assert.deepEqual(subtaskCard({ description: 'Survey', run_in_background: true }), { title: 'Survey', background: true })
  // No description: the first line of what it was told.
  assert.deepEqual(subtaskCard({ prompt: 'Find every caller\nof clock.now()' }), { title: 'Find every caller' })
})

test('a Subtask that finished reports what its agent wrote, how many tools it used and how long it took', () => {
  const block = { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '  <tools-used-before-summary>Bash</tools-used-before-summary>\n  \n[Subagent hand-back] The text below is the final report. The report follows:\n  a.txt\n  b.txt\nagentId: afbcab4d48e2f5f64 (use SendMessage …)\n<usage>subagent_tokens: 21634\ntool_uses: 1\nduration_ms: 3336</usage>' }] }
  const extra = { status: 'completed', agentId: 'afbcab4d48e2f5f64', content: [{ type: 'text', text: 'a.txt\nb.txt' }], totalToolUseCount: 1, totalDurationMs: 64_400 }
  assert.deepEqual(subtaskDone(block, extra), { status: 'ok', result: 'a.txt\nb.txt', steps: 1, secs: 64, agent: 'afbcab4d48e2f5f64' })
  // A log line without the tool's own result: the report, count and time come out of the frame around it.
  assert.deepEqual(subtaskDone(block, undefined), { status: 'ok', result: 'a.txt\nb.txt', steps: 1, secs: 3, agent: 'afbcab4d48e2f5f64' })
})

test('a Subtask started in the background has not finished when its call returns', () => {
  const block = { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: a42167103ec2f768b (internal ID)' }] }
  assert.equal(subtaskDone(block, { isAsync: true, status: 'async_launched', agentId: 'a42167103ec2f768b' }), null)
  assert.equal(subtaskDone(block, undefined), null)
})

test('a Subtask whose call failed is an error, with why', () => {
  assert.deepEqual(subtaskDone({ type: 'tool_result', content: '<tool_use_error>Agent type nope not found</tool_use_error>', is_error: true }, 'Error: …'), { status: 'err', result: 'Agent type nope not found' })
})

test('a report keeps its own indentation and loses only the frame', () => {
  assert.equal(subtaskReport('The report follows:\n  - one\n      code\n  two\nagentId: x'), '- one\n    code\ntwo')
  assert.equal(subtaskReport('Just words.'), 'Just words.')
  assert.equal(subtaskReport(''), '')
})

test('a running Subtask shows its newest step', () => {
  const sub = (items) => ({ t: 'subtask', id: 's', status: 'running', title: 'x', items })
  const user = { t: 'user', id: 'u', text: 'Run ls' }
  assert.deepEqual(subtaskStep(sub([])), { kind: 'start' })
  assert.deepEqual(subtaskStep(sub([user])), { kind: 'start' })
  const cmd = { kind: 'command', cmd: 'ls', output: '' }
  assert.deepEqual(subtaskStep(sub([user, { t: 'tool', id: 't', status: 'running', body: cmd }])), { kind: 'tool', body: cmd })
  assert.deepEqual(subtaskStep(sub([user, { t: 'thinking', id: 'k', text: 'hm', secs: 0, live: false }])), { kind: 'thinking' })
  assert.deepEqual(subtaskStep(sub([user, { t: 'text', id: 'x', md: '\nLooking at the layouts.\nMore.', streaming: false }])), { kind: 'text', text: 'Looking at the layouts.' })
  assert.deepEqual(subtaskStep(sub([user, { t: 'subtask', id: 's2', status: 'running', title: 'Inner', items: [] }])), { kind: 'subtask', title: 'Inner' })
})

test('a Subtask counts its steps as it goes, and takes the count its agent reports once done', () => {
  const tool = (id) => ({ t: 'tool', id, status: 'ok', body: { kind: 'read', path: 'a' } })
  assert.equal(subtaskSteps({ items: [{ t: 'user', id: 'u', text: 'x' }, tool('a'), tool('b'), { t: 'text', id: 'x', md: 'done' }] }), 2)
  assert.equal(subtaskSteps({ items: [tool('a')], steps: 4 }), 4)
})

test('a Subtask whose agent tells nothing of its conversation has its report as the only message', () => {
  const opaque = { t: 'subtask', id: 'g', status: 'ok', title: 'Scan', items: [], opaque: true, result: 'Button and Tabs.' }
  assert.deepEqual(reportOnly(opaque), [{ t: 'text', id: 'g:report', md: 'Button and Tabs.', streaming: false }])
  // Not before it reports, nor when its conversation came or its log can be read.
  assert.deepEqual(reportOnly({ ...opaque, result: undefined, status: 'running' }), [])
  assert.deepEqual(reportOnly({ ...opaque, items: [{ t: 'text', id: 'x', md: 'hi' }] }), [])
  assert.deepEqual(reportOnly({ ...opaque, opaque: false, agent: 'ag1' }), [])
  // A Subtask whose log couldn't be read still has its report.
  assert.deepEqual(reportOnly({ ...opaque, opaque: false, agent: 'ag1' }, { unreadable: true }), [{ t: 'text', id: 'g:report', md: 'Button and Tabs.', streaming: false }])
})

test('a Subtask line says as much as its agent reports: steps and time, steps counted, or nothing', () => {
  const tool = (id) => ({ t: 'tool', id, status: 'ok', body: { kind: 'read', path: 'a' } })
  // Claude's: the count and time it reported.
  assert.deepEqual(subtaskStats({ steps: 4, secs: 64, items: [] }, []), { steps: 4, secs: 64 })
  // Codex's: its tool calls counted, no time.
  assert.deepEqual(subtaskStats({ items: [tool('a'), tool('b')] }, [tool('a'), tool('b')]), { steps: 2, secs: null })
  // From history, its log not read yet: no count to give.
  assert.deepEqual(subtaskStats({ items: [] }, []), { steps: null, secs: null })
  // Antigravity's: nothing.
  assert.deepEqual(subtaskStats({ opaque: true, items: [] }, [{ t: 'text', id: 'r', md: 'done' }]), { steps: null, secs: null })
})

test('a path of Subtask ids finds the Subtask inside Subtasks', () => {
  const inner = { t: 'subtask', id: 's2', status: 'ok', title: 'Inner', items: [] }
  const outer = { t: 'subtask', id: 's1', status: 'ok', title: 'Outer', items: [{ t: 'user', id: 'u', text: 'go' }, inner] }
  const items = [{ t: 'user', id: 'you-1', text: 'hi' }, outer]
  assert.equal(findSubtask(items, ['s1']), outer)
  assert.equal(findSubtask(items, ['s1', 's2']), inner)
  assert.equal(findSubtask(items, ['s2']), null)
  assert.equal(findSubtask(items, ['you-1']), null)
  assert.equal(findSubtask(items, []), null)
})

test('a subagent’s log reads as its conversation: its prompt, its tool calls with their results, thinking and report', () => {
  const items = subtaskItems(LOG)
  assert.deepEqual(items.map((x) => (x.t === 'tool' ? `${x.body.kind}:${x.status}` : x.t)), ['user', 'command:ok', 'thinking', 'text'])
  assert.equal(items[0].text, 'Run the Bash command `ls` once in the current working directory (/work). Report the file names it lists. Do not run any other commands.')
  assert.deepEqual(items[1].body, { kind: 'command', cmd: 'ls', output: 'a.txt\nb.txt', exit: 0 })
  assert.equal(items[1].id, 'toolu_01T87WUE3ZyAuwWmLSs3x4fj')
  assert.ok(items[2].text.startsWith('The tool result lists two files'))
  assert.equal(items[2].live, false)
  assert.equal(items[3].md, 'The `ls` command in `/work` listed two files: `a.txt` and `b.txt`.')
  assert.equal(items[3].streaming, false)
  assert.equal(new Set(items.map((x) => x.id)).size, items.length)
})

test('a log line’s thinking takes the time it took, when the log says', () => {
  const line = (thinkingDurationMs) => JSON.stringify({ type: 'assistant', uuid: `a${thinkingDurationMs}`, thinkingDurationMs, message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm.', signature: '' }] } })
  const [a, b, c] = subtaskItems([line(4200), line(300), line(undefined)].join('\n'))
  assert.equal(a.secs, 4)
  assert.equal(b.secs, 1)
  assert.equal(c.secs, 0)
})

test('a log skips what the harness wrote for the agent, and keeps the messages it was sent later', () => {
  const lines = [
    { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Find the callers.' } },
    { type: 'user', uuid: 'u2', isMeta: true, message: { role: 'user', content: '<system-reminder>Report through SubagentHandback.</system-reminder>' } },
    { type: 'user', uuid: 'u3', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nnoise\n</system-reminder>' }] } },
    { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: '' }, { type: 'text', text: ' ' }] } },
    { type: 'user', uuid: 'u4', message: { role: 'user', content: [{ type: 'text', text: 'Also check session.ts.' }] } },
    'not json',
  ]
  const items = subtaskItems(lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'))
  assert.deepEqual(items, [
    { t: 'user', id: 'u1', text: 'Find the callers.' },
    { t: 'user', id: 'u4', text: 'Also check session.ts.' },
  ])
})

test('a Subtask in a subagent’s log is a card of its own; tools with no card stay out', () => {
  const lines = [
    { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [
      { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/work/a.txt' } },
      { type: 'tool_use', id: 'g1', name: 'Agent', input: { description: 'Look deeper', prompt: 'Look.' } },
      { type: 'tool_use', id: 'ts1', name: 'ToolSearch', input: { query: 'x' } },
    ] } },
    { type: 'user', uuid: 'u1', message: { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'r1', content: '1\talpha' },
      { type: 'tool_result', tool_use_id: 'g1', content: [{ type: 'text', text: 'The report follows:\n  Deep.\nagentId: ab12 (…)' }] },
      { type: 'tool_result', tool_use_id: 'ts1', content: 'loaded' },
    ] }, toolUseResult: { file: { numLines: 1 } } },
  ]
  const items = subtaskItems(lines.map((l) => JSON.stringify(l)).join('\n'))
  assert.deepEqual(items, [
    { t: 'tool', id: 'r1', status: 'ok', body: { kind: 'read', path: '/work/a.txt', lines: 1 } },
    { t: 'subtask', id: 'g1', status: 'ok', title: 'Look deeper', items: [], result: 'Deep.', agent: 'ab12' },
  ])
})

test('a log of a Subtask that ended leaves nothing running', () => {
  const text = JSON.stringify({ type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'sleep 9' } }] } })
  assert.equal(subtaskItems(text)[0].status, 'running')
  assert.equal(subtaskItems(text, { ended: true })[0].status, 'err')
})

// ---- the script that prints a subagent's log, run for real

/** A Claude config folder with one session that ran one Subtask; `run(args)` runs the script there. */
function claudeHome(t) {
  const home = mkdtempSync(join(tmpdir(), 'deck-chat-subtask-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.claude/projects/-work-my-app/S1/subagents')
  mkdirSync(dir, { recursive: true })
  copyFileSync(LOG_FILE, join(dir, 'agent-afbcab4d48e2f5f64.jsonl'))
  writeFileSync(join(dir, 'agent-afbcab4d48e2f5f64.meta.json'), '{"agentType":"general-purpose","description":"Run ls and report filenames","toolUseId":"toolu_014AuMzrNX3poZNGNUgxyTwg","spawnDepth":1}')
  writeFileSync(join(dir, 'agent-other.meta.json'), '{"toolUseId":"toolu_other"}')
  const run = (args) => spawnSync('sh', args, { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' })
  return { home, dir, run }
}

test('the script finds a Subtask’s log by its agent, from the chat’s folder and session', (t) => {
  const { run } = claudeHome(t)
  const args = subtaskLogArgs({ cwd: '/work/my.app', session: 'S1', agent: 'afbcab4d48e2f5f64', toolUseId: 'toolu_014AuMzrNX3poZNGNUgxyTwg' })
  assert.equal(args[0], '-c')
  const r = run(args)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(subtaskItems(r.stdout), subtaskItems(LOG))
  // Only the conversation travels, without the thinking's signatures.
  const kinds = r.stdout.trim().split('\n').map((l) => JSON.parse(l).type)
  assert.deepEqual([...new Set(kinds)], ['user', 'assistant'])
  assert.ok(!r.stdout.includes('"signature":"SIG"'))
})

test('the script finds a Subtask’s log by the call that started it, and from the session’s own log', (t) => {
  const { home, run } = claudeHome(t)
  const byCall = run(subtaskLogArgs({ cwd: '/work/my.app', session: 'S1', toolUseId: 'toolu_014AuMzrNX3poZNGNUgxyTwg' }))
  assert.equal(byCall.status, 0, byCall.stderr)
  assert.equal(subtaskItems(byCall.stdout).length, 4)
  const byLog = run(subtaskLogArgs({ log: join(home, '.claude/projects/-work-my-app/S1.jsonl'), agent: 'afbcab4d48e2f5f64' }))
  assert.equal(byLog.status, 0, byLog.stderr)
  assert.equal(subtaskItems(byLog.stdout).length, 4)
})

test('the script says when a Subtask’s log isn’t there', (t) => {
  const { run } = claudeHome(t)
  assert.equal(run(subtaskLogArgs({ cwd: '/work/my.app', session: 'S1', agent: 'nope', toolUseId: 'toolu_nope' })).status, 3)
  assert.equal(run(subtaskLogArgs({ cwd: '/elsewhere', session: 'S1', agent: 'afbcab4d48e2f5f64' })).status, 3)
  // A meta file names its log, which is gone.
  assert.equal(run(subtaskLogArgs({ cwd: '/work/my.app', session: 'S1', toolUseId: 'toolu_other' })).status, 3)
})

test('ids that aren’t ids don’t reach the script', () => {
  const args = subtaskLogArgs({ cwd: '/w', session: 'S1', agent: 'a"; rm -rf ~', toolUseId: 'x y' })
  assert.deepEqual(args.slice(-2), ['', ''])
  // Sanity: the script itself is plain sh.
  execFileSync('sh', ['-n', '-c', args[1]])
})
