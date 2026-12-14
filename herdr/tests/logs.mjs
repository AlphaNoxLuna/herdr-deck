// Whole session logs of each agent, with a context boundary partway: what came before it, then all of it.
const lines = (...xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n'
const at = (n) => `2026-12-14T10:${String(n).padStart(2, '0')}:00.000Z`
const PACKET = '<herdr-handoff v="2" from="t7" program="Codex" model="gpt-5.5" folder="/r" archive="/tmp/herdr-handoffs/handoff-a.md">\n[you] old task\n</herdr-handoff>\n\nUser message:\nCarry on'

const cu = (n, content, extra = {}) => ({ type: 'user', timestamp: at(n), message: { role: 'user', content }, ...extra })
const ca = (n, content, extra = {}) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', content }, ...extra })

const claudeBefore = lines(
  cu(0, 'Fix the token expiry bug'),
  ca(1, [{ type: 'thinking', thinking: 'Where is expiry checked?' }, { type: 'text', text: '\n\nLooking at auth first.  \n' }]),
  ca(2, [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/r/src/auth.ts' } }]),
  cu(3, [{ type: 'tool_result', tool_use_id: 'r1', is_error: true, content: 'File does not exist.' }]),
  ca(4, [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/r/src/jwt.ts', old_string: 'a < b', new_string: 'a <= b\n// inclusive' } }]),
  cu(5, [{ type: 'tool_result', tool_use_id: 'e1', content: 'The file has been updated.' }]),
  ca(6, [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }]),
  cu(7, [{ type: 'tool_result', tool_use_id: 'b1', is_error: true, content: 'Exit code 1\nFAIL jwt.test.ts\n<system-reminder>\nnoise\n</system-reminder>' }]),
  ca(8, [{ type: 'tool_use', id: 'k1', name: 'Task', input: { description: 'Find callers', prompt: 'Find callers of verify' } }]),
  ca(9, [{ type: 'text', text: 'a helper talking' }], { isSidechain: true }),
  cu(10, [{ type: 'tool_result', tool_use_id: 'k1', content: [{ type: 'text', text: 'Two callers.' }] }]),
  cu(11, 'Caveat: meta line', { isMeta: true }),
  cu(12, '<command-name>/code-review</command-name>\n<command-args>high</command-args>'),
)

const claudeAfter = lines(
  { type: 'system', subtype: 'compact_boundary', timestamp: at(13), content: 'Conversation compacted' },
  cu(14, 'This session is being continued. Summary: expiry is inclusive now.\n<system-reminder>x</system-reminder>', { isCompactSummary: true }),
  cu(15, [{ type: 'tool_result', tool_use_id: 'b0', is_error: true, content: 'orphan boom' }]),
  cu(16, [{ type: 'text', text: PACKET }, { type: 'text', text: 'Also check refresh tokens' }]),
  ca(17, [{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Fix expiry', status: 'completed' }, { content: 'Refresh tokens', status: 'in_progress' }] } }]),
  ca(18, [{ type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '1. Check refresh\n2. Test' } }]),
  ca(19, [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/r/src/refresh.ts', content: 'export {}\n' } }]),
  cu(20, [{ type: 'tool_result', tool_use_id: 'w1', content: 'File created' }]),
  ca(21, [{ type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'npm run build' } }]),
  ca(22, [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'refresh' } }]),
)


const cx = (n, payload) => ({ timestamp: at(n), type: 'response_item', payload })
const ev = (n, payload) => ({ timestamp: at(n), type: 'event_msg', payload })

const codexBefore = lines(
  { timestamp: at(0), type: 'session_meta', payload: { id: 's1', cwd: '/r' } },
  cx(1, { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }),
  cx(2, { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/r</cwd>\n</environment_context>' }, { type: 'input_text', text: 'Add cursor pagination' }] }),
  cx(3, { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Find the list endpoint.' }], encrypted_content: 'zzz' }),
  cx(4, { type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'rg cursor'] }) }),
  cx(5, { type: 'function_call_output', call_id: 'c1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nsrc/orders.ts' }),
  cx(6, { type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\n*** Update File: src/orders.ts\n@@\n-a\n+b\n+c\n*** End Patch' }),
  cx(7, { type: 'custom_tool_call_output', call_id: 'c2', output: 'apply_patch verification failed: context mismatch' }),
  cx(8, { type: 'function_call', name: 'mcp_search', call_id: 'u1', arguments: '{}' }),
  cx(9, { type: 'function_call_output', call_id: 'u1', output: 'Error: connection refused' }),
  cx(10, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: ' Patched the list endpoint. ' }] }),
  ev(11, { type: 'turn_aborted', reason: 'interrupted' }),
  ev(12, { type: 'token_count', info: {} }),
)

const codexAfter = lines(
  { timestamp: at(13), type: 'compacted', payload: { message: 'Summary: pagination half done.' } },
  ev(14, { type: 'context_compacted' }),
  cx(15, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Continue' }] }),
  cx(16, { type: 'custom_tool_call', name: 'exec', call_id: 'x1', input: 'await tools.exec_command({cmd:`pnpm test`})' }),
  cx(17, { type: 'custom_tool_call_output', call_id: 'x1', output: [{ type: 'input_text', text: 'Script failed\nWall time 0.1 seconds\nOutput:\n' }, { type: 'input_text', text: 'boom' }] }),
  cx(18, { type: 'function_call', name: 'update_plan', call_id: 'up1', arguments: JSON.stringify({ plan: [{ step: 'Cursor', status: 'completed' }, { step: 'Tests', status: 'in_progress' }] }) }),
  cx(19, { type: 'function_call_output', call_id: 'zz', output: 'Error: orphan' }),
  cx(20, { type: 'function_call', name: 'exec_command', call_id: 'c3', arguments: JSON.stringify({ cmd: 'pnpm build' }) }),
  ev(21, { type: 'error', message: 'stream disconnected' }),
)


const ag = (n, d) => ({ created_at: at(n), step_index: n, ...d })

const agyBefore = lines(
  ag(0, { type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', content: '<USER_REQUEST>\nFix agent handoff\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>' }),
  ag(1, { type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', status: 'DONE', content: 'The following is a <SYSTEM_MESSAGE> hook' }),
  ag(2, {
    type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', thinking: 'Read first.', content: 'Checking files first.',
    tool_calls: [
      { name: 'view_file', args: { AbsolutePath: '"/r/a.js"' } },
      { name: 'replace_file_content', args: { TargetFile: '"/r/a.js"', TargetContent: '"old"', ReplacementContent: '"new1\\nnew2"' } },
      { name: 'run_command', args: { CommandLine: '"npm test"' } },
      { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Parse', status: 'done' }]) } },
    ],
  }),
  ag(3, { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'file contents' }),
  ag(4, { type: 'GENERIC', source: 'MODEL', status: 'ERROR', content: 'target content not found' }),
  ag(5, { type: 'GENERIC', source: 'MODEL', status: 'RUNNING', content: 'Created At: 2026-12-14T10:05:00Z\nrunning 3 tests' }),
  ag(6, { type: 'GENERIC', source: 'MODEL', status: 'ERROR', content: 'bad steps' }),
  ag(7, { type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm run lint"' } }] }),
  ag(8, { type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'Lint skipped.' }),
)

const agyAfter = lines(
  ag(9, { type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', content: '<USER_REQUEST>\n/clear\n</USER_REQUEST>' }),
  ag(10, { type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', content: `<USER_REQUEST>\n${PACKET}\n</USER_REQUEST>` }),
  ag(11, {
    type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE',
    tool_calls: [
      { name: 'write_to_file', args: { TargetFile: '"/r/b.js"', CodeContent: '"x\\ny"' } },
      { name: 'run_command', args: { CommandLine: '"ls -la"' } },
    ],
  }),
  ag(12, { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'Created At: 2026-12-14T10:12:00Z\nCommand exited with code 0.\n\nCommand output:\nwritten' }),
)

export const LOGS = {
  claude: { before: claudeBefore, whole: claudeBefore + claudeAfter },
  codex: { before: codexBefore, whole: codexBefore + codexAfter },
  antigravity: { before: agyBefore, whole: agyBefore + agyAfter },
}
