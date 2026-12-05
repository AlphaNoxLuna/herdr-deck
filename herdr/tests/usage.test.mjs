import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CLAUDE_AWK, CODEX_AWK, parseClaudeSummary, parseCodexSummary, parseHeartbeat, codexWindows, claudeProjectDir, bucketize,
} from '../mods/deck/lib/usage.js'

const NOW = Date.parse('2026-12-05T12:00:00Z')
const iso = (minAgo) => new Date(NOW - minAgo * 60_000).toISOString()

function awk(script, lines) {
  const dir = mkdtempSync(join(tmpdir(), 'deck-'))
  const file = join(dir, 'log.jsonl')
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return execFileSync('awk', [script, file], { encoding: 'utf8' })
}

const assistant = (id, minAgo, usage, content = []) => ({
  parentUuid: 'p', message: { model: 'claude-opus-5-5', id, type: 'message', role: 'assistant', content, usage },
  type: 'assistant', uuid: 'u-' + id, timestamp: iso(minAgo),
})
const user = (text, minAgo) => ({ parentUuid: 'p', type: 'user', message: { role: 'user', content: text }, uuid: 'uu' + minAgo, timestamp: iso(minAgo) })

test('claude transcripts summarize tokens, context, tools, prompts and files', () => {
  const u1 = { input_tokens: 10, cache_creation_input_tokens: 20000, cache_read_input_tokens: 0, output_tokens: 100 }
  const u2 = { input_tokens: 5, cache_creation_input_tokens: 1000, cache_read_input_tokens: 30000, output_tokens: 300, output_tokens_details: { thinking_tokens: 9 } }
  const out = awk(CLAUDE_AWK, [
    user('Fix the "login" bug', 30),
    assistant('msg_1', 29, u1, [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/r/a.ts' } }]),
    // The same message logged again for a second content block must not count twice.
    assistant('msg_1', 29, u1, [{ type: 'tool_use', id: 'toolu_2', name: 'Edit', input: { file_path: '/r/a.ts', old_string: 'x' } }]),
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content: 'ok' }] }, uuid: 'tr', timestamp: iso(28) },
    user('<command-name>/clear</command-name>', 27),
    assistant('msg_2', 5, u2, [{ type: 'tool_use', id: 'toolu_3', name: 'Bash', input: { command: 'ls' } }]),
  ])
  const s = parseClaudeSummary(out, NOW)
  assert.equal(s.model, 'claude-opus-5-5')
  assert.equal(s.requests, 2)
  assert.deepEqual(s.tokens, { input: 15, output: 400, cacheRead: 30000, cacheWrite: 21000 })
  assert.equal(s.context, 5 + 1000 + 30000)
  assert.equal(s.base, 10 + 20000)
  assert.deepEqual(s.tools, [{ name: 'Bash', count: 1 }, { name: 'Edit', count: 1 }, { name: 'Read', count: 1 }])
  assert.deepEqual(s.files, [{ path: '/r/a.ts', op: 'E' }])
  assert.deepEqual(s.prompts.map((p) => p.text), ['Fix the \\"login\\" bug'.replace(/\\"/g, '"')])
  assert.equal(s.activity.length, 36)
  assert.equal(s.activity.at(-1), 5 + 1000 + 300)
  assert.equal(s.firstAt, Date.parse(iso(30)))
  assert.equal(s.lastAt, Date.parse(iso(5)))
})

test('claude behind a gateway: message ids are UUIDs after the content', () => {
  const u = { input_tokens: 4, cache_creation_input_tokens: 72874, cache_read_input_tokens: 40710, output_tokens: 1195 }
  // The gateway writes a tool call's input before its name and id.
  const line = (block) => ({
    parentUuid: 'p', isSidechain: false,
    message: { content: [block], id: '92017d7b-e635', model: 'claude-opus-5-5', role: 'assistant', usage: u },
    type: 'assistant', uuid: 'u-' + block.id, timestamp: iso(3),
  })
  const s = parseClaudeSummary(awk(CLAUDE_AWK, [
    line({ type: 'tool_use', input: { command: 'ls', id: 'not-this', name: 'nor-this' }, name: 'Bash', id: 'toolu_bdrk_1' }),
    line({ type: 'tool_use', input: { file_path: '/r/x.ts', old_string: 'a' }, name: 'Edit', id: 'toolu_bdrk_2' }),
  ]), NOW)
  assert.equal(s.requests, 1)
  assert.equal(s.model, 'claude-opus-5-5')
  assert.equal(s.context, 4 + 72874 + 40710)
  assert.deepEqual(s.tools, [{ name: 'Bash', count: 1 }, { name: 'Edit', count: 1 }])
  assert.deepEqual(s.files, [{ path: '/r/x.ts', op: 'E' }])
})

test('after a compaction the context baseline is the smallest request, not the first', () => {
  const req = (id, min, ctx) => assistant(id, min, { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: ctx, output_tokens: 1 })
  const s = parseClaudeSummary(awk(CLAUDE_AWK, [req('msg_a', 40, 50000), req('msg_b', 30, 120000), req('msg_c', 20, 30000), req('msg_d', 10, 40000)]), NOW)
  assert.equal(s.base, 30000)
  assert.equal(s.context, 40000)
})

test('codex rollouts give context, totals, limits and tools', () => {
  const tc = (minAgo, total, last, limits) => ({
    timestamp: iso(minAgo), type: 'event_msg',
    payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: last, model_context_window: 258400 }, rate_limits: limits },
  })
  const out = awk(CODEX_AWK, [
    { timestamp: iso(40), type: 'session_meta', payload: { cwd: '/r', id: 's' } },
    { timestamp: iso(39), type: 'turn_context', payload: { cwd: '/r', model: 'gpt-6.2-astra' } },
    { timestamp: iso(38), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{}' } },
    { timestamp: iso(37), type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '' } },
    { timestamp: iso(36), type: 'event_msg', payload: { type: 'user_message', message: 'Add retries' } },
    tc(30, { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 }, { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 }, null),
    tc(2, { input_tokens: 900, cached_input_tokens: 600, output_tokens: 50 }, { input_tokens: 800, cached_input_tokens: 560, output_tokens: 40 },
      { primary: { used_percent: 21, window_minutes: 300, resets_at: 1796000000 }, secondary: { used_percent: 44, window_minutes: 10080, resets_at: 1796500000 } }),
  ])
  const s = parseCodexSummary(out, NOW)
  assert.equal(s.model, 'gpt-6.2-astra')
  assert.equal(s.contextWindow, 258400)
  assert.equal(s.context, 800)
  assert.deepEqual(s.tokens, { input: 300, output: 50, cacheRead: 600, cacheWrite: 0 })
  assert.deepEqual(s.tools, [{ name: 'apply_patch', count: 1 }, { name: 'shell', count: 1 }])
  assert.deepEqual(s.prompts.map((p) => p.text), ['Add retries'])
  assert.deepEqual(codexWindows(s.rateLimits), [
    { label: '5h session', pct: 21, resetsAt: 1796000000_000 },
    { label: 'Weekly', pct: 44, resetsAt: 1796500000_000 },
  ])
  // New work per event: uncached input plus output.
  assert.equal(s.activity.at(-1), 800 - 560 + 40)
  assert.equal(s.firstAt, Date.parse(iso(36)))
  assert.equal(s.requests, 2)
})

test('heartbeat gives claude limits and the reporting session', () => {
  const hb = parseHeartbeat(JSON.stringify({
    at: NOW - 60_000,
    stdin: {
      session_id: 's1', model: { id: 'claude-opus-5-5' }, cost: { total_cost_usd: 1.25 },
      context_window: { context_window_size: 1_000_000 },
      rate_limits: { five_hour: { used_percentage: 62, resets_at: 1796000000 }, seven_day: { used_percentage: 21, resets_at: 1796702400 } },
    },
  }))
  assert.equal(hb.sessionId, 's1')
  assert.equal(hb.contextWindow, 1_000_000)
  assert.equal(hb.cost, 1.25)
  assert.deepEqual(hb.windows, [
    { label: '5h session', pct: 62, resetsAt: 1796000000_000 },
    { label: 'Weekly', pct: 21, resetsAt: 1796702400_000 },
  ])
  assert.equal(parseHeartbeat('not json'), null)
})

test('claude project folders encode the working directory', () => {
  assert.equal(claudeProjectDir('/Users/me/Project/AI/herdr-layout'), '-Users-me-Project-AI-herdr-layout')
  assert.equal(claudeProjectDir('/Users/me/a_b.c'), '-Users-me-a-b-c')
})

test('bucketize sums values into ten-minute buckets ending now', () => {
  const b = bucketize([[NOW - 1, 5], [NOW - 11 * 60_000, 7], [NOW - 7 * 3600_000, 99]], NOW)
  assert.equal(b.length, 36)
  assert.equal(b[35], 5)
  assert.equal(b[34], 7)
  assert.equal(b.reduce((a, x) => a + x, 0), 12)
})
