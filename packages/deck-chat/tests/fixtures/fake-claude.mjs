#!/usr/bin/env node
// Stands in for `claude -p` in stream-json mode: records its arguments, then answers each user
// message the way the real CLI does (init, the echo, a streamed "Hi there", the result).
import { createInterface } from 'node:readline'
import { writeFileSync } from 'node:fs'

writeFileSync(process.env.FAKE_CLAUDE_ARGS, JSON.stringify(process.argv.slice(2)))
const session = process.argv[process.argv.indexOf('--session-id') + 1]
const permissionMode = process.argv.includes('--permission-mode') ? process.argv[process.argv.indexOf('--permission-mode') + 1] : 'default'
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')
process.stderr.write('fake claude ready\n')

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.request?.subtype === 'initialize') {
    return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { current_permission_mode: permissionMode } } })
  }
  if (m.type !== 'user') return
  out({ type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5', permissionMode, cwd: process.cwd() })
  out({ type: 'system', subtype: 'status', status: 'requesting', session_id: session })
  out({ type: 'user', message: m.message, session_id: session, parent_tool_use_id: null, isReplay: true })
  const se = (event) => out({ type: 'stream_event', event, session_id: session, parent_tool_use_id: null, api_message_id: 'msg_1' })
  se({ type: 'message_start', message: { id: 'msg_1' } })
  se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } })
  se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' there' } })
  out({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'text', text: 'Hi there' }] }, parent_tool_use_id: null, session_id: session })
  se({ type: 'content_block_stop', index: 0 })
  se({ type: 'message_stop' })
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Hi there', session_id: session, duration_ms: 12, total_cost_usd: 0.001 })
})
