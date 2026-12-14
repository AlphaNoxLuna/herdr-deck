import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeSessionLog, commandResult, cleanToolOutput } from '../mods/deck/lib/sessionlog.js'
import { LOGS } from './logs.mjs'

const lines = (...xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n'
const shape = (e) => (e.kind === 'boundary' ? `boundary:${e.boundary}` : e.kind === 'tool' ? `tool:${e.tool}` : e.kind)

test('a whole log reads as entries, oldest first, keeping what came before each boundary', () => {
  assert.deepEqual(decodeSessionLog('claude', LOGS.claude.whole).map(shape), [
    'user', 'thinking', 'agent', 'tool:other', 'result', 'tool:edit', 'result', 'tool:command', 'result',
    'tool:other', 'agent', 'result', 'user',
    'boundary:compact', 'summary', 'result', 'handoff', 'user', 'user', 'tool:plan', 'tool:plan', 'tool:edit', 'result',
    'tool:command', 'tool:other',
  ])
  // Codex marks the compaction twice (`compacted`, then `context_compacted`): one boundary.
  assert.deepEqual(decodeSessionLog('codex', LOGS.codex.whole).map(shape), [
    'user', 'thinking', 'tool:command', 'result', 'tool:edit', 'result', 'tool:other', 'result', 'agent', 'error',
    'boundary:compact', 'summary', 'user', 'tool:command', 'result', 'tool:plan', 'result', 'tool:command', 'error',
  ])
  assert.deepEqual(decodeSessionLog('antigravity', LOGS.antigravity.whole).map(shape), [
    'user', 'thinking', 'agent', 'tool:other', 'tool:edit', 'tool:command', 'tool:plan', 'result', 'result', 'result', 'result',
    'tool:command', 'agent',
    'boundary:clear', 'handoff', 'user', 'tool:edit', 'tool:command', 'result',
  ])
  for (const [kind, first] of [['claude', 'Fix the token expiry bug'], ['codex', 'Add cursor pagination'], ['antigravity', 'Fix agent handoff']]) {
    const entries = decodeSessionLog(kind, LOGS[kind].whole)
    assert.ok(entries.findIndex((e) => e.kind === 'user' && e.text === first) < entries.findIndex((e) => e.kind === 'boundary'), kind)
  }
})

test('Claude: tool calls keep their id, input and result; a Subtask line is marked; timestamps are kept', () => {
  const entries = decodeSessionLog('claude', LOGS.claude.before)
  assert.deepEqual(entries.slice(5, 7), [
    {
      id: 'l4.0', kind: 'tool', at: '2026-12-14T10:04:00.000Z', call: 'e1', name: 'Edit',
      input: { file_path: '/r/src/jwt.ts', old_string: 'a < b', new_string: 'a <= b\n// inclusive' },
      tool: 'edit', text: '/r/src/jwt.ts (+2 -1)',
    },
    { id: 'l5.e.e1', kind: 'result', at: '2026-12-14T10:05:00.000Z', call: 'e1', text: 'The file has been updated.', isError: false },
  ])
  assert.deepEqual(entries.find((e) => e.call === 'b1' && e.kind === 'result'), {
    id: 'l7.e.b1', kind: 'result', at: '2026-12-14T10:07:00.000Z', call: 'b1',
    text: 'Exit code 1\nFAIL jwt.test.ts\n<system-reminder>\nnoise\n</system-reminder>', isError: true,
  })
  assert.deepEqual(entries[1], { id: 'l1.0', kind: 'thinking', at: '2026-12-14T10:01:00.000Z', text: 'Where is expiry checked?' })
  assert.deepEqual(entries[2], { id: 'l1.1', kind: 'agent', at: '2026-12-14T10:01:00.000Z', text: '\n\nLooking at auth first.  \n' })
  assert.deepEqual(entries[10], { id: 'l9.0', kind: 'agent', at: '2026-12-14T10:09:00.000Z', sidechain: true, text: 'a helper talking' })

  // stream-json lines name the Subtask they run under.
  const stream = lines({ type: 'assistant', parent_tool_use_id: 'k1', message: { content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'verify' } }] } })
  assert.deepEqual(decodeSessionLog('claude', stream), [
    { id: 'l0.0', kind: 'tool', parent: 'k1', call: 'g1', name: 'Grep', input: { pattern: 'verify' }, tool: 'other' },
  ])
})

test('Claude: a result keeps what the tool returned besides its text (toolUseResult), when its line holds only that result', () => {
  const patch = { filePath: '/r/a.ts', structuredPatch: [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ['-a', '+b'] }] }
  const log = lines(
    { type: 'user', toolUseResult: patch, message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'updated' }] } },
    { type: 'user', toolUseResult: 'Error: boom', message: { content: [{ type: 'tool_result', tool_use_id: 'e2', is_error: true, content: 'boom' }] } },
    // Two results on one line: which one the extra belongs to can't be told.
    { type: 'user', toolUseResult: { stdout: 'x' }, message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'x' }, { type: 'tool_result', tool_use_id: 'b2', content: 'y' }] } },
  )
  assert.deepEqual(decodeSessionLog('claude', log), [
    { id: 'l0.e.e1', kind: 'result', call: 'e1', text: 'updated', isError: false, extra: patch },
    { id: 'l1.e.e2', kind: 'result', call: 'e2', text: 'boom', isError: true, extra: 'Error: boom' },
    { id: 'l2.e.b1', kind: 'result', call: 'b1', text: 'x', isError: false },
    { id: 'l2.e.b2', kind: 'result', call: 'b2', text: 'y', isError: false },
  ])
})

test('Claude: thinking keeps how long it took, when the line says', () => {
  const log = lines({ type: 'assistant', thinkingDurationMs: 2526, message: { content: [{ type: 'thinking', thinking: 'Hmm.' }, { type: 'text', text: 'Hi' }] } })
  assert.deepEqual(decodeSessionLog('claude', log).slice(0, 1), [{ id: 'l0.0', kind: 'thinking', text: 'Hmm.', ms: 2526 }])
})

test('Claude: a compaction summary whose boundary is out of view marks one of its own; /clear is a clear boundary', () => {
  const log = lines(
    { type: 'user', message: { content: 'Old task' } },
    { type: 'user', isCompactSummary: true, message: { content: 'Summary: old task done.' } },
    { type: 'user', message: { content: '<command-name>/clear</command-name>' } },
    { type: 'user', message: { content: 'New task' } },
  )
  assert.deepEqual(decodeSessionLog('claude', log), [
    { id: 'l0', kind: 'user', text: 'Old task' },
    { id: 'l1.b', kind: 'boundary', boundary: 'compact' },
    { id: 'l1', kind: 'summary', text: 'Summary: old task done.' },
    { id: 'l2', kind: 'boundary', boundary: 'clear' },
    { id: 'l3', kind: 'user', text: 'New task' },
  ])
})

test('Codex: arguments are parsed, reasoning is thinking, a stopped turn is an aborted error', () => {
  const entries = decodeSessionLog('codex', LOGS.codex.before)
  assert.deepEqual(entries.slice(1, 4), [
    { id: 'l3', kind: 'thinking', at: '2026-12-14T10:03:00.000Z', text: 'Find the list endpoint.' },
    {
      id: 'l4', kind: 'tool', at: '2026-12-14T10:04:00.000Z', call: 'c1', name: 'shell',
      input: { command: ['bash', '-lc', 'rg cursor'] }, tool: 'command', text: 'rg cursor',
    },
    { id: 'l5.e', kind: 'result', at: '2026-12-14T10:05:00.000Z', call: 'c1', text: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nsrc/orders.ts', isError: false },
  ])
  assert.deepEqual(entries.find((e) => e.call === 'u1' && e.kind === 'result')?.isError, true)
  assert.deepEqual(entries.at(-1), { id: 'l11', kind: 'error', at: '2026-12-14T10:11:00.000Z', text: 'interrupted', aborted: true })
})

test('Antigravity: results are matched to calls in order; a call left behind by the next reply is abandoned', () => {
  const entries = decodeSessionLog('antigravity', LOGS.antigravity.before)
  const byCall = (call) => entries.find((e) => e.kind === 'result' && e.call === call)
  assert.deepEqual(entries.filter((e) => e.kind === 'tool').map((e) => [e.call, e.name, e.tool, e.abandoned ?? false]), [
    ['l2.0', 'view_file', 'other', false],
    ['l2.1', 'replace_file_content', 'edit', false],
    ['l2.2', 'run_command', 'command', false],
    ['l2.3', 'update_steps', 'plan', false],
    ['l7.0', 'run_command', 'command', true],
  ])
  assert.equal(byCall('l2.0').text, 'file contents')
  assert.equal(byCall('l2.1').isError, true)
  assert.equal(byCall('l2.2').running, true)
  assert.equal(byCall('l7.0'), undefined)
})

test('a command result gives its exit code and its output without the status lines', () => {
  assert.deepEqual(commandResult('Process exited with code 2\nWall time: 1 seconds\nOutput:\nFAIL'), { exitCode: 2, output: 'FAIL' })
  assert.deepEqual(commandResult('{"output":"1 failed","metadata":{"exit_code":1}}'), { exitCode: 1, output: '1 failed' })
  assert.deepEqual(commandResult('Created At: x\nCommand exited with code 0.\n\nCommand output:\nok'), { exitCode: 0, output: 'ok' })
  assert.deepEqual(commandResult('step a\nExit code: 3'), { exitCode: null, output: 'step a\nExit code: 3' })
  assert.equal(cleanToolOutput('12 passed\n<system-reminder>\nhook reminder\n</system-reminder>\n'), '12 passed')
})

test('an agent without a known log format has no entries', () => {
  assert.deepEqual(decodeSessionLog('pi', lines({ type: 'user', message: { content: 'hi' } })), [])
})
