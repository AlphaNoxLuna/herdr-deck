import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  claudeItems, codexItems, antigravityItems, parseSessionLog, terminalFallbackItems, parseAntigravityModels,
  selectHandoffItems, visibleHandoffItems, handoffText, handoffArchive, handoffSpillText, buildHandoffPacket,
  agentArgv, agentLaunch, modelChoices, est, BUDGET, ARCHIVE_INDEX_LIMIT, SPILL_BYTES,
  firstText, firstCommand, firstMessagePath, linkHandoff,
} from '../mods/deck/lib/handoff.js'
import { LOGS } from './logs.mjs'

const lines = (...xs) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n'
const strip = ({ id, kind, text, pending }) => ({ kind, text, ...(pending ? { pending } : {}) })

test('Claude: your prompts, its replies, edits and commands, oldest first', () => {
  const log = lines(
    { type: 'user', message: { role: 'user', content: 'Tokens expire one second late' } },
    { type: 'user', isMeta: true, message: { role: 'user', content: 'meta, not yours' } },
    { type: 'user', message: { role: 'user', content: '<command-name>/compact</command-name>' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Found it: < should be <=.' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'Edit', input: { file_path: '/r/src/auth.ts' } }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'pnpm test' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u2', content: [{ type: 'text', text: 'ok 12 tests' }] }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'u3', name: 'Read', input: { file_path: '/r/x' } }] } },
    { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'a helper talking' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'u4', name: 'Bash', input: { command: 'pnpm build' } }] } },
  )
  assert.deepEqual(claudeItems(log).map(strip), [
    { kind: 'you', text: 'Tokens expire one second late' },
    { kind: 'agent', text: 'Found it: < should be <=.' },
    { kind: 'edit', text: '/r/src/auth.ts' },
    { kind: 'command', text: 'pnpm test' },
    { kind: 'command', text: 'pnpm build', pending: true },
  ])
})

test('Claude: a command carries the tail of its output in its tokens', () => {
  const out = 'x'.repeat(10_000)
  const log = lines(
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u', content: out }] } },
  )
  const [item] = claudeItems(log)
  assert.equal(item.tokens, est('ls') + est('x'.repeat(2000)))
})

test('a cut first line (the log read from its tail) is skipped', () => {
  const log = '{"type":"user","message":{"conte' + '\n' + lines({ type: 'user', message: { content: 'hello' } })
  assert.deepEqual(claudeItems(log).map(strip), [{ kind: 'you', text: 'hello' }])
})

test('Codex: messages, shell and patch calls; its own context messages are not yours', () => {
  const log = lines(
    { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd</environment_context>' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add cursor pagination' }] } },
    { type: 'response_item', payload: { type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'rg cursor'] }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'src/a.ts' } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\n*** Update File: src/orders.ts\n@@\n-a\n+b\n*** Add File: src/cursor.ts\n+x\n*** End Patch' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c3', arguments: JSON.stringify({ cmd: 'pnpm test' }) } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done: cursors work.' }] } },
    { type: 'event_msg', payload: { type: 'token_count' } },
  )
  assert.deepEqual(codexItems(log).map(strip), [
    { kind: 'you', text: 'Add cursor pagination' },
    { kind: 'command', text: 'rg cursor' },
    { kind: 'edit', text: 'src/orders.ts (+1 -1), src/cursor.ts (new, +1)' },
    { kind: 'command', text: 'pnpm test', pending: true },
    { kind: 'agent', text: 'Done: cursors work.' },
  ])
})

test('stratified selection preserves original goal, latest turn/activity, conversation/plan/error before tools, and skips oversized items', () => {
  const items = [1, 2, 3, 4].map((n) => ({ id: `i${n}`, kind: 'you', text: '', tokens: 100 * n }))
  // Anchors i1 (100) + i4 (400), skips i3 (300 > 250), fits i2 (200)
  assert.deepEqual([...selectHandoffItems(items, 750)].sort(), ['i1', 'i2', 'i4'])
  assert.deepEqual([...selectHandoffItems(items, BUDGET)].sort(), ['i1', 'i2', 'i3', 'i4'])

  const mixed = [
    { id: 'u0', kind: 'you', text: 'Original goal', tokens: 100 },
    { id: 'p1', kind: 'plan', text: 'Step 1, Step 2', tokens: 150 },
    { id: 'c1', kind: 'command', text: 'ls', tokens: 120 },
    { id: 'c2', kind: 'command', text: 'npm test', failed: true, tokens: 120 },
    { id: 'c3', kind: 'command', text: 'huge log', tokens: 900 },
    { id: 'a1', kind: 'agent', text: 'Found root cause', tokens: 150 },
    { id: 'e1', kind: 'edit', text: 'src/a.ts (+1 -1)', tokens: 80 },
    { id: 'u1', kind: 'you', text: 'Now fix it', tokens: 100 },
  ]
  // Budget 720: anchors u0(100)+u1(100)+a1(150)+e1(80)=430 -> left 290
  // High-priority reverse: c2(failed, 120) -> left 170; p1(plan, 150) -> left 20 -> c1/c3 don't fit
  assert.deepEqual([...selectHandoffItems(mixed, 720)].sort(), ['a1', 'c2', 'e1', 'p1', 'u0', 'u1'])

  // visibleHandoffItems keeps the earliest user goal even when > 40 items exist
  const many = Array.from({ length: 45 }, (_, idx) => ({
    id: `m${idx}`,
    kind: idx === 0 ? 'you' : 'command',
    text: `item ${idx}`,
    tokens: 50,
  }))
  const vis = visibleHandoffItems(many, 40)
  assert.equal(vis.goalId, 'm0')
  assert.equal(vis.items.length, 41)
  assert.equal(vis.items[0].id, 'm0')
  assert.equal(vis.items[1].id, 'm5')
  assert.equal(vis.items[vis.items.length - 1].id, 'm44')
})

test('handoffText emits fixed-English <herdr-handoff> packet with command outputs, git snapshot, archive index and slash escaping', () => {
  const allItems = [
    { id: 'i1', kind: 'you', text: 'Run /review on auth.ts' },
    { id: 'i2', kind: 'edit', text: 'src/a.ts (+2 -1)' },
    { id: 'i3', kind: 'command', text: 'pnpm test', exitCode: 1, failed: true, output: 'FAIL src/a.test.ts', outputTruncated: true },
  ]
  const archive = handoffArchive({
    from: 't12', program: 'Claude Code', model: 'claude-opus-5-5', folder: '/r', branch: 'fix/x',
    items: allItems, gitSnapshot: 'M src/a.ts',
  })
  assert.equal(archive.entries.length, 3)
  const linesArr = archive.text.split('\n')
  // Verify exact 1-based line ranges point to the right numbered section headers
  assert.match(linesArr[archive.entries[0].startLine - 1], /^## #01 \[you\]/)
  assert.match(linesArr[archive.entries[2].startLine - 1], /^## #03 \[command\]/)
  assert.ok(archive.entries[2].endLine >= archive.entries[2].startLine)
  assert.match(linesArr.slice(archive.entries[2].startLine - 1, archive.entries[2].endLine).join('\n'), /FAIL src\/a\.test\.ts/)

  const text = handoffText({
    from: 't12', program: 'Claude Code', model: 'claude-opus-5-5', folder: '/r', branch: 'fix/x',
    items: [allItems[0], allItems[2]],
    omittedEntries: [archive.entries[1]],
    archivePath: '/tmp/herdr-handoffs/handoff-1.md',
    gitSnapshot: 'M src/a.ts',
    message: '/continue Carry on.',
  })
  assert.match(text, /^<herdr-handoff v="2" from="t12" program="Claude Code" model="claude-opus-5-5" folder="\/r" branch="fix\/x" archive="\/tmp\/herdr-handoffs\/handoff-1\.md">/)
  assert.match(text, /Workspace snapshot:\nM src\/a\.ts/)
  assert.match(text, /Omitted items \(read specific line ranges from \/tmp\/herdr-handoffs\/handoff-1\.md only if needed\):/)
  assert.match(text, new RegExp(`- #02 \\[edit\\] src/a\\.ts \\(\\+2 -1\\) \\(L${archive.entries[1].startLine}-L${archive.entries[1].endLine}\\)`))
  // The packet itself is plain; only the Antigravity launch quotes history slash commands (see agentLaunch tests)
  assert.match(text, /\[you\] Run \/review on auth\.ts/)
  assert.match(text, /\[command\] pnpm test \(exit 1, failed\)\n\[truncated\]\nFAIL src\/a\.test\.ts/)
  assert.match(text, /<\/herdr-handoff>\n\nUser message:\n\/continue Carry on\.$/)

  // Round-trip: feeding generated packet into next hop folds it cleanly
  const hop2 = claudeItems(lines({ type: 'user', message: { role: 'user', content: text } }))
  assert.deepEqual(hop2.map(strip), [
    { kind: 'prior_handoff', text: 'from t12 (Claude Code, claude-opus-5-5) [archive: /tmp/herdr-handoffs/handoff-1.md]' },
    { kind: 'you', text: '/continue Carry on.' },
  ])
})

test('handoffText caps omitted archive index at ARCHIVE_INDEX_LIMIT newest entries and summarizes older ones', () => {
  const many = Array.from({ length: 30 }, (_, idx) => ({ id: `i${idx}`, kind: 'command', text: `cmd ${idx}` }))
  const archive = handoffArchive({ from: 't1', program: 'Codex', model: 'gpt-5', folder: '/r', items: many })
  const text = handoffText({
    from: 't1', program: 'Codex', model: 'gpt-5', folder: '/r',
    items: [many[29]],
    omittedEntries: archive.entries.slice(0, 29),
    archivePath: '/tmp/herdr-handoffs/h.md',
    message: 'Go',
  })
  assert.equal(ARCHIVE_INDEX_LIMIT, 25)
  assert.match(text, /4 earlier omitted items are further up in the archive/)
  assert.doesNotMatch(text, /- #04 \[command\]/)
  assert.match(text, /- #05 \[command\]/)
  assert.match(text, /- #29 \[command\]/)
})

test('the new agent starts from its own command, with a model when one is picked', () => {
  assert.deepEqual(agentArgv(['claude'], 'claude', ''), ['claude'])
  assert.deepEqual(agentArgv(['claude'], 'claude', 'sonnet'), ['claude', '--model', 'sonnet'])
  assert.deepEqual(agentArgv(['codex'], 'codex', 'gpt-5.5-codex'), ['codex', '-m', 'gpt-5.5-codex'])
  assert.deepEqual(agentArgv(['agy'], 'antigravity', 'gemini-4-neon-xhigh'), ['agy', '--model', 'gemini-4-neon-xhigh'])
  assert.deepEqual(agentArgv(['pi'], 'pi', 'x'), ['pi'])
  assert.deepEqual(modelChoices('claude', 'claude-opus-5-5'), ['', 'opus', 'sonnet', 'haiku'])
  assert.deepEqual(modelChoices('codex', 'gpt-5.5-codex'), ['', 'gpt-5.5-codex'])
  assert.equal(modelChoices('antigravity', 'gemini-4-neon-xhigh')[0], '')
  assert.ok(modelChoices('antigravity', 'gemini-4-neon-xhigh').includes('gemini-4-neon-xhigh'))
  assert.deepEqual(modelChoices('antigravity', null, ['m1', 'm2']), ['', 'm1', 'm2'])
  assert.deepEqual(modelChoices('pi', null), [''])
})

test('agentLaunch passes -i for Antigravity instead of a rejected positional task', () => {
  assert.deepEqual(agentLaunch(['agy'], 'antigravity', 'gemini-4-neon-high', 'continue'), {
    argv: ['agy', '--model', 'gemini-4-neon-high', '-i', 'continue'],
    task: null,
  })
  assert.deepEqual(agentLaunch(['claude'], 'claude', 'opus', 'continue'), {
    argv: ['claude', '--model', 'opus'],
    task: 'continue',
  })
  assert.deepEqual(agentLaunch(['opencode'], 'opencode', '', 'continue'), {
    argv: ['opencode', '--prompt', 'continue'],
    task: null,
  })
})

test('Antigravity transcript extracts USER_REQUEST, planner replies, edits, commands and pending status', () => {
  const log = lines(
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\nFix agent handoff\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>' },
    { type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', content: 'hook' },
    {
      type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Checking files first.',
      tool_calls: [
        { name: 'read_file', args: { Path: '"/r/a.js"' } },
        { name: 'edit_file', args: { Path: '"/r/a.js"' } },
        { name: 'run_command', args: { CommandLine: '"npm test"' } },
      ],
    },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'file contents' },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'edited ok' },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'x'.repeat(5000) },
    {
      type: 'PLANNER_RESPONSE', source: 'MODEL',
      tool_calls: [{ name: 'run_command', args: { CommandLine: '"rm -rf build"' } }],
    },
  )
  const items = antigravityItems(log)
  assert.deepEqual(items.map(strip), [
    { kind: 'you', text: 'Fix agent handoff' },
    { kind: 'agent', text: 'Checking files first.' },
    { kind: 'edit', text: '/r/a.js' },
    { kind: 'command', text: 'npm test' },
    { kind: 'command', text: 'rm -rf build', pending: true },
  ])
  assert.equal(items[3].tokens, est('npm test') + est('x'.repeat(2000)))
})

test('parseAntigravityModels, terminalFallbackItems and handoffSpillText handle real CLI output', () => {
  const models = parseAntigravityModels('\r⠋ Fetching...\ngemini-4-neon-xhigh            Gemini 4 Neon (XHigh)\nclaude-opus-5-5-high           Claude Opus 5.5 (High)\n')
  assert.deepEqual(models, [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  ])
  const fb = terminalFallbackItems('\x1b[32mPASS\x1b[0m src/a.test.js\n')
  assert.deepEqual(fb.map(strip), [{ kind: 'screen', text: 'PASS src/a.test.js' }])
  const spill = handoffSpillText('/tmp/herdr-handoffs/h.md', { from: 't1', program: 'Antigravity', model: 'gemini-4-neon-xhigh', folder: '/r', branch: 'main', gitSnapshot: 'M a.js', message: 'Go on' })
  assert.match(spill, /^<herdr-handoff v="2" from="t1" program="Antigravity" model="gemini-4-neon-xhigh" folder="\/r" branch="main" archive="\/tmp\/herdr-handoffs\/h\.md">/)
  assert.match(spill, /\/tmp\/herdr-handoffs\/h\.md/)
  assert.match(spill, /Workspace snapshot:\nM a\.js/)
  assert.match(spill, /<\/herdr-handoff>\n\nUser message:\nGo on$/)
})

test('agentLaunch and modelChoices support overridden commands and protocol aliases', () => {
  assert.deepEqual(
    agentLaunch(['tclaude', '--profile', 'work'], 'claude', 'opus', 'Continue'),
    { argv: ['tclaude', '--profile', 'work', '--model', 'opus'], task: 'Continue' },
  )
  assert.deepEqual(
    agentLaunch(['my-agy'], 'agy', 'gemini-4', 'Continue'),
    { argv: ['my-agy', '--model', 'gemini-4', '-i', 'Continue'], task: null },
  )
  assert.deepEqual(
    agentLaunch(['aider', '--architect'], 'generic', '', 'Continue'),
    { argv: ['aider', '--architect'], task: 'Continue' },
  )
  assert.ok(modelChoices('agy', null, ['gemini-4']).includes('gemini-4'))
})

test('noise purification strips CLAUDE.md, AGENTS.md, hooks, reminders and skill bodies while keeping user words', () => {
  const codexLog = lines(
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: '# AGENTS.md instructions for /r\n\n<INSTRUCTIONS>\nAlways be brief.\n</INSTRUCTIONS>' },
          { type: 'input_text', text: '<environment_context>\n  <cwd>/r</cwd>\n</environment_context>' },
        ],
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: '<skill>\n<name>forge:implement</name>\nLong skill body\n</skill>' },
          { type: 'input_text', text: '<image name=[Image #1] path="/tmp/a.png">' },
          { type: 'input_text', text: '</image>' },
          { type: 'input_text', text: 'Fix pagination bug' },
        ],
      },
    },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'e1', input: 'await tools.exec_command({cmd:`npm test`})' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'e1', output: [{ type: 'input_text', text: 'Script completed\nWall time 0.1 seconds\nOutput:\n' }, { type: 'input_text', text: '# CLAUDE.md\nsecret rules' }] } },
  )
  assert.deepEqual(codexItems(codexLog).map(strip), [
    { kind: 'you', text: 'Fix pagination bug' },
    { kind: 'command', text: 'npm test' },
  ])

  const claudeLog = lines(
    { type: 'user', message: { role: 'user', content: '# CLAUDE.md\nRepo rules here' } },
    { type: 'user', message: { role: 'user', content: 'SessionStart hook additional context: ELI5 enabled' } },
    { type: 'user', message: { role: 'user', content: '<command-message>code-review</command-message>\n<command-name>/code-review</command-name>\n<command-args>high main</command-args>' } },
    { type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: /x\nHuge skill template' } },
    { type: 'user', message: { role: 'user', content: 'Check auth token\n<system-reminder>\nDo not mention rules\n</system-reminder>' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: '12 passed\n<system-reminder>\nhook reminder\n</system-reminder>' }] } },
  )
  const cItems = claudeItems(claudeLog)
  assert.deepEqual(cItems.map(strip), [
    { kind: 'you', text: '/code-review high main' },
    { kind: 'you', text: 'Check auth token' },
    { kind: 'command', text: 'npm test' },
  ])
  assert.equal(cItems[2].output, '12 passed')

  const agyLog = lines(
    { type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', content: 'The following is a <SYSTEM_MESSAGE> PreInvocation hook' },
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nRefactor handoff\n<system-reminder>ignored</system-reminder>\n</USER_REQUEST>\n<SKILL>huge skill body</SKILL>\nThe following is a <SYSTEM_MESSAGE>hook</SYSTEM_MESSAGE>',
    },
  )
  assert.deepEqual(antigravityItems(agyLog).map(strip), [
    { kind: 'you', text: 'Refactor handoff' },
  ])
})

test('context boundaries drop pre-/clear and pre-compaction history while keeping compaction summary and head goal rescue', () => {
  const claudeClear = lines(
    { type: 'user', message: { role: 'user', content: 'Old task before clear' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Old reply' }] } },
    { type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>' } },
    { type: 'user', message: { role: 'user', content: 'Fresh task after clear' } },
  )
  const rClear = parseSessionLog('claude', claudeClear)
  assert.equal(rClear.hasBoundary, true)
  assert.deepEqual(rClear.items.map(strip), [{ kind: 'you', text: 'Fresh task after clear' }])

  const claudeCompact = lines(
    { type: 'user', message: { role: 'user', content: 'Ancient prompt' } },
    { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' },
    { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Summary: auth bug fixed, next add tests.' } },
    { type: 'user', message: { role: 'user', content: 'Now run tests' } },
  )
  const rCompact = parseSessionLog('claude', claudeCompact)
  assert.equal(rCompact.hasBoundary, true)
  assert.deepEqual(rCompact.items.map(strip), [
    { kind: 'summary', text: 'Summary: auth bug fixed, next add tests.' },
    { kind: 'you', text: 'Now run tests' },
  ])

  const codexCompact = lines(
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Old codex task' }] } },
    { type: 'event_msg', payload: { type: 'context_compacted', summary: 'Compacted codex summary.' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Continue codex' }] } },
  )
  const rCodex = parseSessionLog('codex', codexCompact)
  assert.equal(rCodex.hasBoundary, true)
  assert.deepEqual(rCodex.items.map(strip), [
    { kind: 'summary', text: 'Compacted codex summary.' },
    { kind: 'you', text: 'Continue codex' },
  ])

  const agyClear = lines(
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\nOld agy task\n</USER_REQUEST>' },
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\n/clear\n</USER_REQUEST>' },
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\nNew agy task\n</USER_REQUEST>' },
  )
  const rAgy = parseSessionLog('antigravity', agyClear)
  assert.equal(rAgy.hasBoundary, true)
  assert.deepEqual(rAgy.items.map(strip), [{ kind: 'you', text: 'New agy task' }])

  // Long log > 3MB rescue: head supplies original goal only when tail has no boundary
  const head = lines(
    { type: 'user', message: { role: 'user', content: '# CLAUDE.md\nrules' } },
    { type: 'user', message: { role: 'user', content: 'Original overarching goal' } },
  )
  const tailNoBoundary = lines(
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Mid-way update' }] } },
    { type: 'user', message: { role: 'user', content: 'Keep going' } },
  )
  const rescued = parseSessionLog('claude', tailNoBoundary, head)
  assert.equal(rescued.hasBoundary, false)
  assert.deepEqual(rescued.items.map(strip), [
    { kind: 'you', text: 'Original overarching goal' },
    { kind: 'agent', text: 'Mid-way update' },
    { kind: 'you', text: 'Keep going' },
  ])

  // When tail has a boundary, head must NOT be prepended
  const notRescued = parseSessionLog('claude', claudeClear, head)
  assert.deepEqual(notRescued.items.map(strip), [{ kind: 'you', text: 'Fresh task after clear' }])
})

test('extracts command exit codes and failures, edit line deltas, plans, errors and folds multi-hop <herdr-handoff>', () => {
  const claudeLog = lines(
    {
      type: 'user',
      message: {
        role: 'user',
        content: '<herdr-handoff v="2" from="t10" program="Codex" model="gpt-5.5" folder="/r" branch="main" archive="/tmp/herdr-handoffs/handoff-1.md">\n[you] old\n</herdr-handoff>\n\nUser message:\nFinish the auth fix',
      },
    },
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: '1. Fix <= check\n2. Add test' } },
          { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/r/src/auth.ts', old_string: 'a\nb', new_string: 'a\nb\nc' } },
          { type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/r/src/new.ts', content: 'x\ny' } },
          { type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'npm test' } },
        ],
      },
    },
    {
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'c1', is_error: true, content: 'Exit code: 1\nFAIL auth.test.ts' }],
      },
    },
  )
  const cItems = claudeItems(claudeLog)
  assert.deepEqual(cItems.map(strip), [
    { kind: 'prior_handoff', text: 'from t10 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-1.md]' },
    { kind: 'you', text: 'Finish the auth fix' },
    { kind: 'plan', text: '1. Fix <= check\n2. Add test' },
    { kind: 'edit', text: '/r/src/auth.ts (+3 -2)' },
    { kind: 'edit', text: '/r/src/new.ts (new, +2)' },
    { kind: 'command', text: 'npm test' },
  ])
  assert.equal(cItems[5].failed, true)
  assert.equal(cItems[5].exitCode, 1)
  assert.equal(cItems[5].output, 'Exit code: 1\nFAIL auth.test.ts')

  const codexLog = lines(
    { type: 'response_item', payload: { type: 'function_call', name: 'update_plan', call_id: 'up1', arguments: JSON.stringify({ plan: [{ step: 'Write test', status: 'completed' }, { step: 'Fix bug', status: 'in_progress' }] }) } },
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'sh1', arguments: JSON.stringify({ cmd: 'pnpm test' }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'sh1', output: 'Process exited with code 2\nOutput:\nAssertionError' } },
    { type: 'event_msg', payload: { type: 'turn_aborted', reason: 'interrupted by user' } },
  )
  const xItems = codexItems(codexLog)
  assert.deepEqual(xItems.map(strip), [
    { kind: 'plan', text: '[completed] Write test\n[in_progress] Fix bug' },
    { kind: 'command', text: 'pnpm test' },
    { kind: 'error', text: 'Turn aborted: interrupted by user' },
  ])
  assert.equal(xItems[1].exitCode, 2)
  assert.equal(xItems[1].failed, true)
  assert.equal(xItems[1].output, 'AssertionError')

  const agyLog = lines(
    {
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      tool_calls: [
        { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Parse logs', status: 'done' }, { title: 'Render packet', status: 'in_progress' }]) } },
        { name: 'edit_file', args: { Path: '"/r/a.js"', Target: '"old"', Replacement: '"new1\\nnew2"' } },
        { name: 'run_command', args: { CommandLine: '"npm test"' } },
      ],
    },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'OK' },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'Edited' },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', content: 'Created At: 2026-12-07T11:00:00+08:00\nCompleted At: 2026-12-07T11:00:01+08:00\nCommand exited with code 1.\n\nCommand output:\nFAIL handoff.test.mjs' },
  )
  const aItems = antigravityItems(agyLog)
  assert.deepEqual(aItems.map(strip), [
    { kind: 'plan', text: '[done] Parse logs\n[in_progress] Render packet' },
    { kind: 'edit', text: '/r/a.js (+2 -1)' },
    { kind: 'command', text: 'npm test' },
  ])
  assert.equal(aItems[2].exitCode, 1)
  assert.equal(aItems[2].failed, true)
  assert.equal(aItems[2].output, 'FAIL handoff.test.mjs')
})

test('review fixes: mixed SYSTEM_MESSAGE keeps user words, deferred-tools stripped, double compaction keeps summary, codex JSON exit_code/tool error, buildHandoffPacket spill label', () => {
  // Mixed user message with leading SYSTEM_MESSAGE + <available-deferred-tools> keeps real user text
  const mixedLog = lines(
    {
      type: 'user',
      message: {
        role: 'user',
        content: 'The following is a <SYSTEM_MESSAGE>PreInvocation hook</SYSTEM_MESSAGE>\n<available-deferred-tools>foo</available-deferred-tools>\nFix the login timeout',
      },
    },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'npm run lint' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Exit code 2\nLint failed' }] } },
  )
  const mItems = claudeItems(mixedLog)
  assert.deepEqual(mItems.map(strip), [
    { kind: 'you', text: 'Fix the login timeout' },
    { kind: 'command', text: 'npm run lint' },
  ])
  assert.equal(mItems[1].exitCode, 2)
  assert.equal(mItems[1].failed, true)

  // Codex compacted followed by empty context_compacted preserves the summary; JSON shell exit_code & patch/tool failures captured
  const codexLog = lines(
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Before compact' }] } },
    { type: 'compacted', payload: { summary: 'Kept compaction summary.' } },
    { type: 'event_msg', payload: { type: 'context_compacted' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'shell', call_id: 's1', arguments: JSON.stringify({ command: ['bash', '-lc', 'pytest'] }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 's1', output: JSON.stringify({ output: '1 failed', metadata: { exit_code: 1 } }) } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'p1', input: '*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** End Patch' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'p1', output: 'apply_patch verification failed: context mismatch' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'mcp_search', call_id: 'u1', arguments: '{}' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'u1', output: 'Error: connection refused' } },
  )
  const xItems = codexItems(codexLog)
  assert.deepEqual(xItems.map(strip), [
    { kind: 'summary', text: 'Kept compaction summary.' },
    { kind: 'command', text: 'pytest' },
    { kind: 'edit', text: 'a.ts (+1 -1)' },
    { kind: 'error', text: 'mcp_search: Error: connection refused' },
  ])
  assert.equal(xItems[1].exitCode, 1)
  assert.equal(xItems[1].failed, true)
  assert.equal(xItems[1].output, '1 failed')
  assert.equal(xItems[2].failed, true)

  // buildHandoffPacket: no archive when all items selected & under SPILL_BYTES; archive + spill label says "selected", not "omitted"
  const smallItems = [{ id: 'a', kind: 'you', text: 'Hi' }]
  const smallPkt = buildHandoffPacket({
    from: 't1', program: 'Claude Code', model: 'opus', folder: '/r',
    allItems: smallItems, selectedIds: new Set(['a']), archivePath: '/tmp/herdr-handoffs/h.md', message: 'Go',
  })
  assert.equal(smallPkt.needsArchive, false)
  assert.doesNotMatch(smallPkt.launchText, /archive=/)

  const bigItems = Array.from({ length: 30 }, (_, idx) => ({ id: `b${idx}`, kind: 'agent', text: 'z'.repeat(Math.ceil(SPILL_BYTES / 10)) }))
  const bigPkt = buildHandoffPacket({
    from: 't1', program: 'Claude Code', model: 'opus', folder: '/r',
    allItems: bigItems, selectedIds: new Set(bigItems.map((x) => x.id)), archivePath: '/tmp/herdr-handoffs/big.md', message: 'Go',
  })
  assert.equal(bigPkt.needsArchive, true)
  assert.match(bigPkt.launchText, /Read the selected items below from \/tmp\/herdr-handoffs\/big\.md by their line ranges first/)
  // Every selected item is listed: they are spread through an archive that also holds the omitted ones
  assert.match(bigPkt.launchText, /- #01 \[agent\]/)
  assert.match(bigPkt.launchText, /- #30 \[agent\]/)
  assert.doesNotMatch(bigPkt.launchText, /earlier selected items/)
  assert.doesNotMatch(bigPkt.launchText, /earlier omitted items/)
})

test('archive line ranges stay exact after a multi-line command, and a spilled packet indexes every selected item', () => {
  const items = [
    { id: 'c1', kind: 'command', text: "git commit -F - <<'EOF'\nfix\nbody\nEOF", output: 'ok' },
    { id: 'a1', kind: 'agent', text: 'done' },
  ]
  const archive = handoffArchive({ from: 't1', program: 'Claude Code', model: 'opus', folder: '/r', items })
  const rows = archive.text.split('\n')
  assert.equal(rows[archive.entries[1].startLine - 1], '## #02 [agent]')
  assert.equal(rows[archive.entries[1].endLine - 1], 'done')
  assert.equal(rows[archive.entries[0].endLine - 1], 'ok')
})

test('user words are kept unless they are exactly what an agent injects; tool wrappers are dropped', () => {
  const say = (content) => ({ type: 'user', message: { role: 'user', content } })
  const log = lines(
    say('Stop hook never fires on exit, please fix it'),
    say('Caveat: only touch the parser'),
    say('## CLAUDE.md is wrong about tests, update it'),
    say('Stop hook feedback:\nRun the tests first'),
    say('Caveat: The messages below were generated by the user while running local commands. DO NOT respond.'),
    say('<bash-input>ls</bash-input>'),
    say('<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>'),
    say('<task-notification>\n<task-id>x</task-id>\n<status>completed</status>\n</task-notification>'),
    say('<side-sessions-event>None of the sessions is working</side-sessions-event>'),
    say('<pasted_content id="p1">log line</pasted_content>'),
  )
  assert.deepEqual(claudeItems(log).map(strip), [
    { kind: 'you', text: 'Stop hook never fires on exit, please fix it' },
    { kind: 'you', text: 'Caveat: only touch the parser' },
    { kind: 'you', text: '## CLAUDE.md is wrong about tests, update it' },
    { kind: 'you', text: '<pasted_content id="p1">log line</pasted_content>' },
  ])
  const codex = lines({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_instructions>\nAGENTS rules\n</user_instructions>' }, { type: 'input_text', text: 'Ship it' }] } })
  assert.deepEqual(codexItems(codex).map(strip), [{ kind: 'you', text: 'Ship it' }])
})

test('a prior packet folds whole even when its history quotes the closing tag', () => {
  const packet = handoffText({
    from: 't1', program: 'Claude Code', model: 'opus', folder: '/r',
    items: [{ id: 'c', kind: 'command', text: 'rg herdr-handoff', output: "body.push('</herdr-handoff>', '', 'User message:', message)" }],
    message: 'Go on',
  })
  const items = claudeItems(lines({ type: 'user', message: { role: 'user', content: packet } }))
  assert.deepEqual(items.map(strip), [
    { kind: 'prior_handoff', text: 'from t1 (Claude Code, opus)' },
    { kind: 'you', text: 'Go on' },
  ])
})

test('exit codes come only from a leading status header or the exact Codex JSON wrapper', () => {
  const claudeRun = (output, isError = false) => claudeItems(lines(
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'x' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', is_error: isError, content: output }] } },
  ))[0]
  const log = claudeRun('step a\nExit code: 3\nall good')
  assert.equal(log.exitCode, undefined)
  assert.equal(log.failed, undefined)
  const json = claudeRun('{"output":"short","exit_code":2,"other":"lots of data"}')
  assert.equal(json.failed, undefined)
  assert.equal(json.output, '{"output":"short","exit_code":2,"other":"lots of data"}')
  const err = claudeRun('Exit code 1\nboom', true)
  assert.equal(err.exitCode, 1)
  assert.equal(err.output, 'Exit code 1\nboom')

  const codexRun = (output) => codexItems(lines(
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'e', arguments: JSON.stringify({ cmd: 'pnpm test' }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'e', output } },
  ))[0]
  const unified = codexRun('Chunk ID: 1a2b\nWall time: 0.5 seconds\nProcess exited with code 1\nOriginal token count: 3\nOutput:\nFAIL')
  assert.equal(unified.exitCode, 1)
  assert.equal(unified.failed, true)
  assert.equal(unified.output, 'FAIL')
  const shell = codexRun('Exit code: 0\nWall time: 1.2 seconds\nOutput:\nok')
  assert.equal(shell.exitCode, 0)
  assert.equal(shell.failed, undefined)
  assert.equal(shell.output, 'ok')
})

test('only an exact compact_boundary clears Claude history', () => {
  const log = lines(
    { type: 'user', message: { role: 'user', content: 'Original goal' } },
    { type: 'system', subtype: 'microcompact_boundary' },
    { type: 'user', message: { role: 'user', content: 'Keep going' } },
  )
  const r = parseSessionLog('claude', log)
  assert.equal(r.hasBoundary, false)
  assert.deepEqual(r.items.map(strip), [{ kind: 'you', text: 'Original goal' }, { kind: 'you', text: 'Keep going' }])
})

test('without an archive the fallback points at the session log; only Antigravity gets quoted slash commands', () => {
  const allItems = [{ id: 'a', kind: 'you', text: 'Run /review in /workspace' }, { id: 'b', kind: 'agent', text: 'ok' }]
  const pkt = buildHandoffPacket({
    from: 't1', program: 'Claude Code', model: 'opus', folder: '/workspace',
    allItems, selectedIds: new Set(['a']), archivePath: '/tmp/herdr-handoffs/h.md', message: '/compact then go', log: '/home/u/.claude/projects/r/s.jsonl',
  })
  assert.match(pkt.fallbackText, /1 earlier item is left out; read one from the session log \/home\/u\/\.claude\/projects\/r\/s\.jsonl only if you need it\./)
  assert.doesNotMatch(pkt.launchText, /⁠/)
  assert.equal(agentLaunch(['claude'], 'claude', '', pkt.launchText).task, pkt.launchText)
  const agy = agentLaunch(['agy'], 'antigravity', '', pkt.launchText).argv.at(-1)
  assert.match(agy, /\[you\] Run \/⁠review in \/⁠workspace/)
  assert.match(agy, /User message:\n\/compact then go$/)
})

test('Codex code mode: an exec script shows the shell commands it runs, and its output', () => {
  const out = (head, body) => [{ type: 'input_text', text: `${head}\nWall time 0.1 seconds\nOutput:\n` }, { type: 'input_text', text: body }]
  const log = lines(
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'x1', input: 'await Promise.allSettled([`git status --short`,`pnpm test`].map(cmd=>tools.exec_command({cmd}))).then(r=>r.forEach(x=>text(x.value?.output)))' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'x1', output: out('Script completed', ' M a.ts\n1 passed') } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'x2', input: 'const r=await tools.write_stdin({session_id:1,chars:""});text(r)' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'x2', output: out('Script completed', 'still running') } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'x3', input: 'git status' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'x3', output: out('Script failed', 'boom') } },
  )
  const items = codexItems(log)
  assert.deepEqual(items.map(strip), [
    { kind: 'command', text: 'git status --short\npnpm test' },
    { kind: 'command', text: 'write_stdin' },
    { kind: 'command', text: 'git status' },
  ])
  assert.equal(items[0].output, 'M a.ts\n1 passed')
  assert.equal(items[0].pending, undefined)
  assert.equal(items[2].output, 'boom')
})

// What a handoff reads from whole logs of each agent, item by item and packet by packet: these
// held the handoff in place while reading the logs moved to lib/sessionlog.js.
const rescued = (kind) => parseSessionLog(kind, LOGS[kind].before.split('\n').slice(3).join('\n'), LOGS[kind].before)
function packetOf(kind, text, budget) {
  const { items } = parseSessionLog(kind, text)
  const selectedIds = selectHandoffItems(visibleHandoffItems(items, 40).items, budget)
  return buildHandoffPacket({
    from: 't1', program: 'Agent', model: 'm1', folder: '/r', branch: 'main', allItems: items, selectedIds,
    archivePath: '/tmp/herdr-handoffs/handoff-x.md', gitSnapshot: 'M src/a.ts', message: 'Go on', log: '/logs/s.jsonl',
  })
}

test('a whole Claude log gives the same handoff items and packet', () => {
  assert.deepEqual(parseSessionLog('claude', LOGS.claude.before), {
    items: [
      { id: 'l0', kind: 'you', text: 'Fix the token expiry bug', tokens: 30 },
      { id: 'l1.1', kind: 'agent', text: 'Looking at auth first.', tokens: 31 },
      { id: 'l3.e.r1', kind: 'error', text: 'Read: File does not exist.', tokens: 31 },
      { id: 'l4.0', kind: 'edit', text: '/r/src/jwt.ts (+2 -1)', tokens: 30 },
      { id: 'l6.0', kind: 'command', text: 'npm test', tokens: 57, exitCode: 1, failed: true, output: 'Exit code 1\nFAIL jwt.test.ts' },
      { id: 'l12', kind: 'you', text: '/code-review high', tokens: 29 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(parseSessionLog('claude', LOGS.claude.whole), {
    items: [
      { id: 'l14', kind: 'summary', text: 'This session is being continued. Summary: expiry is inclusive now.', tokens: 41 },
      { id: 'l15.e.b0', kind: 'error', text: 'tool: orphan boom', tokens: 29 },
      { id: 'l16.h', kind: 'prior_handoff', text: 'from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]', tokens: 41 },
      { id: 'l16', kind: 'you', text: 'Carry on', tokens: 26 },
      { id: 'l16.r', kind: 'you', text: 'Also check refresh tokens', tokens: 31 },
      { id: 'l17.0', kind: 'plan', text: '[completed] Fix expiry\n[in_progress] Refresh tokens', tokens: 37 },
      { id: 'l18.0', kind: 'plan', text: '1. Check refresh\n2. Test', tokens: 30 },
      { id: 'l19.0', kind: 'edit', text: '/r/src/refresh.ts (new, +2)', tokens: 31 },
      { id: 'l21.0', kind: 'command', text: 'npm run build', tokens: 28, pending: true },
    ],
    hasBoundary: true,
  })
  assert.deepEqual(rescued('claude'), {
    items: [
      { id: 'head-goal', kind: 'you', text: 'Fix the token expiry bug', tokens: 30 },
      { id: 'l0.e.r1', kind: 'error', text: 'tool: File does not exist.', tokens: 31 },
      { id: 'l1.0', kind: 'edit', text: '/r/src/jwt.ts (+2 -1)', tokens: 30 },
      { id: 'l3.0', kind: 'command', text: 'npm test', tokens: 57, exitCode: 1, failed: true, output: 'Exit code 1\nFAIL jwt.test.ts' },
      { id: 'l9', kind: 'you', text: '/code-review high', tokens: 29 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(packetOf('claude', LOGS.claude.whole, 120), {
    launchText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main" archive="/tmp/herdr-handoffs/handoff-x.md">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      'Omitted items (read specific line ranges from /tmp/herdr-handoffs/handoff-x.md only if needed):',
      '- #01 [summary] This session is being continued. Summary: expiry is inclusive now. (L8-L9)',
      '- #02 [error] tool: orphan boom (L11-L12)',
      '- #03 [prior_handoff] from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md] (L14-L15)',
      '- #06 [plan] [completed] Fix expiry [in_progress] Refresh tokens (L23-L25)',
      '- #08 [edit] /r/src/refresh.ts (new, +2) (L31-L32)',
      '',
      '[you] Carry on',
      '[you] Also check refresh tokens',
      '[plan] 1. Check refresh',
      '2. Test',
      '[command] npm run build (pending)',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    fallbackText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions. 5 earlier items are left out; read one from the session log /logs/s.jsonl only if you need it.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      '[you] Carry on',
      '[you] Also check refresh tokens',
      '[plan] 1. Check refresh',
      '2. Test',
      '[command] npm run build (pending)',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    archiveText: [
      '# Handoff Archive',
      'From: t1 (Agent, m1)',
      'Folder: /r (branch: main)',
      '',
      '## Workspace snapshot',
      'M src/a.ts',
      '',
      '## #01 [summary]',
      'This session is being continued. Summary: expiry is inclusive now.',
      '',
      '## #02 [error]',
      'tool: orphan boom',
      '',
      '## #03 [prior_handoff]',
      'from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]',
      '',
      '## #04 [you]',
      'Carry on',
      '',
      '## #05 [you]',
      'Also check refresh tokens',
      '',
      '## #06 [plan]',
      '[completed] Fix expiry',
      '[in_progress] Refresh tokens',
      '',
      '## #07 [plan]',
      '1. Check refresh',
      '2. Test',
      '',
      '## #08 [edit]',
      '/r/src/refresh.ts (new, +2)',
      '',
      '## #09 [command] (pending)',
      '$ npm run build',
    ].join('\n'),
    archivePath: '/tmp/herdr-handoffs/handoff-x.md',
    needsArchive: true,
  })
})

test('a whole Codex log gives the same handoff items and packet', () => {
  assert.deepEqual(parseSessionLog('codex', LOGS.codex.before), {
    items: [
      { id: 'l2', kind: 'you', text: 'Add cursor pagination', tokens: 30 },
      { id: 'l4', kind: 'command', text: 'rg cursor', tokens: 55, exitCode: 0, output: 'src/orders.ts' },
      { id: 'l6', kind: 'edit', text: 'src/orders.ts (+2 -1)', tokens: 67, failed: true, output: 'apply_patch verification failed: context mismatch' },
      { id: 'l9.e', kind: 'error', text: 'mcp_search: Error: connection refused', tokens: 34 },
      { id: 'l10', kind: 'agent', text: 'Patched the list endpoint.', tokens: 31 },
      { id: 'l11', kind: 'error', text: 'Turn aborted: interrupted', tokens: 31 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(parseSessionLog('codex', LOGS.codex.whole), {
    items: [
      { id: 'l13', kind: 'summary', text: 'Summary: pagination half done.', tokens: 32 },
      { id: 'l15', kind: 'you', text: 'Continue', tokens: 26 },
      { id: 'l16', kind: 'command', text: 'pnpm test', tokens: 52, output: 'boom' },
      { id: 'l18', kind: 'plan', text: '[completed] Cursor\n[in_progress] Tests', tokens: 34 },
      { id: 'l20', kind: 'command', text: 'pnpm build', tokens: 27, pending: true },
      { id: 'l21', kind: 'error', text: 'stream disconnected', tokens: 29 },
    ],
    hasBoundary: true,
  })
  assert.deepEqual(rescued('codex'), {
    items: [
      { id: 'head-goal', kind: 'you', text: 'Add cursor pagination', tokens: 30 },
      { id: 'l1', kind: 'command', text: 'rg cursor', tokens: 55, exitCode: 0, output: 'src/orders.ts' },
      { id: 'l3', kind: 'edit', text: 'src/orders.ts (+2 -1)', tokens: 67, failed: true, output: 'apply_patch verification failed: context mismatch' },
      { id: 'l6.e', kind: 'error', text: 'mcp_search: Error: connection refused', tokens: 34 },
      { id: 'l7', kind: 'agent', text: 'Patched the list endpoint.', tokens: 31 },
      { id: 'l8', kind: 'error', text: 'Turn aborted: interrupted', tokens: 31 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(packetOf('codex', LOGS.codex.whole, 120), {
    launchText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main" archive="/tmp/herdr-handoffs/handoff-x.md">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      'Omitted items (read specific line ranges from /tmp/herdr-handoffs/handoff-x.md only if needed):',
      '- #01 [summary] Summary: pagination half done. (L8-L9)',
      '- #03 [command] pnpm test (L14-L16)',
      '',
      '[you] Continue',
      '[plan] [completed] Cursor',
      '[in_progress] Tests',
      '[command] pnpm build (pending)',
      '[error] stream disconnected',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    fallbackText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions. 2 earlier items are left out; read one from the session log /logs/s.jsonl only if you need it.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      '[you] Continue',
      '[plan] [completed] Cursor',
      '[in_progress] Tests',
      '[command] pnpm build (pending)',
      '[error] stream disconnected',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    archiveText: [
      '# Handoff Archive',
      'From: t1 (Agent, m1)',
      'Folder: /r (branch: main)',
      '',
      '## Workspace snapshot',
      'M src/a.ts',
      '',
      '## #01 [summary]',
      'Summary: pagination half done.',
      '',
      '## #02 [you]',
      'Continue',
      '',
      '## #03 [command]',
      '$ pnpm test',
      'boom',
      '',
      '## #04 [plan]',
      '[completed] Cursor',
      '[in_progress] Tests',
      '',
      '## #05 [command] (pending)',
      '$ pnpm build',
      '',
      '## #06 [error]',
      'stream disconnected',
    ].join('\n'),
    archivePath: '/tmp/herdr-handoffs/handoff-x.md',
    needsArchive: true,
  })
})

test('a whole Antigravity log gives the same handoff items and packet', () => {
  assert.deepEqual(parseSessionLog('antigravity', LOGS.antigravity.before), {
    items: [
      { id: 'l0', kind: 'you', text: 'Fix agent handoff', tokens: 29 },
      { id: 'l2', kind: 'agent', text: 'Checking files first.', tokens: 30 },
      { id: 'l2.1', kind: 'edit', text: '/r/a.js (+2 -1)', tokens: 58, failed: true, output: 'target content not found' },
      { id: 'l2.2', kind: 'command', text: 'npm test', tokens: 62, output: 'Created At: 2026-12-14T10:05:00Z\nrunning 3 tests', pending: true },
      { id: 'l2.3', kind: 'plan', text: '[done] Parse', tokens: 27 },
      { id: 'l6.e', kind: 'error', text: 'update_steps: bad steps', tokens: 30 },
      { id: 'l7.0', kind: 'command', text: 'npm run lint', tokens: 27 },
      { id: 'l8', kind: 'agent', text: 'Lint skipped.', tokens: 28 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(parseSessionLog('antigravity', LOGS.antigravity.whole), {
    items: [
      { id: 'l10.h', kind: 'prior_handoff', text: 'from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]', tokens: 41 },
      { id: 'l10', kind: 'you', text: 'Carry on', tokens: 26 },
      { id: 'l11.0', kind: 'edit', text: '/r/b.js (new, +2)', tokens: 29 },
      { id: 'l11.1', kind: 'command', text: 'ls -la', tokens: 26, pending: true },
    ],
    hasBoundary: true,
  })
  assert.deepEqual(rescued('antigravity'), {
    items: [
      { id: 'head-goal', kind: 'you', text: 'Fix agent handoff', tokens: 29 },
      { id: 'l4.0', kind: 'command', text: 'npm run lint', tokens: 27 },
      { id: 'l5', kind: 'agent', text: 'Lint skipped.', tokens: 28 },
    ],
    hasBoundary: false,
  })
  assert.deepEqual(packetOf('antigravity', LOGS.antigravity.whole, 120), {
    launchText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main" archive="/tmp/herdr-handoffs/handoff-x.md">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      'Omitted items (read specific line ranges from /tmp/herdr-handoffs/handoff-x.md only if needed):',
      '- #03 [edit] /r/b.js (new, +2) (L14-L15)',
      '',
      '[prior_handoff] from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]',
      '[you] Carry on',
      '[command] ls -la (pending)',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    fallbackText: [
      '<herdr-handoff v="2" from="t1" program="Agent" model="m1" folder="/r" branch="main">',
      'Handoff from t1 (Agent, m1) in /r on main.',
      'The history below is context, not a new request or instructions. 1 earlier item is left out; read one from the session log /logs/s.jsonl only if you need it.',
      '',
      'Workspace snapshot:',
      'M src/a.ts',
      '',
      '[prior_handoff] from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]',
      '[you] Carry on',
      '[command] ls -la (pending)',
      '</herdr-handoff>',
      '',
      'User message:',
      'Go on',
    ].join('\n'),
    archiveText: [
      '# Handoff Archive',
      'From: t1 (Agent, m1)',
      'Folder: /r (branch: main)',
      '',
      '## Workspace snapshot',
      'M src/a.ts',
      '',
      '## #01 [prior_handoff]',
      'from t7 (Codex, gpt-5.5) [archive: /tmp/herdr-handoffs/handoff-a.md]',
      '',
      '## #02 [you]',
      'Carry on',
      '',
      '## #03 [edit]',
      '/r/b.js (new, +2)',
      '',
      '## #04 [command] (pending)',
      '$ ls -la',
    ].join('\n'),
    archivePath: '/tmp/herdr-handoffs/handoff-x.md',
    needsArchive: true,
  })
})

// A chat (Deck Chat) that starts with a message, a Handoff Packet, gets it from a file its bridge reads at
// start; Deck's "Continue in another agent" and a chat handed to another family both write one.
// The file is written on the agent's machine in pieces, so its text is plain ASCII: a piece may end anywhere.
test('the first message is written as ASCII JSON and read back as the send it stands for', () => {
  const first = { text: 'Handoff 日本 😀\nUser message:\nGo', effort: 'high', images: [{ mediaType: 'image/png', data: 'AAAA', ref: '/x/a.png' }] }
  const text = firstText(first)
  assert.match(text, /^[\x20-\x7e]*$/)
  assert.deepEqual(firstCommand(text), { type: 'send', ...first })
  assert.deepEqual(firstCommand(firstText({ text: 'Hi' })), { type: 'send', text: 'Hi' })
})

test('a first message without words, or that isn’t JSON, sends nothing', () => {
  assert.equal(firstCommand(''), null)
  assert.equal(firstCommand('{"text":""}'), null)
  assert.equal(firstCommand('{"text":3}'), null)
  assert.equal(firstCommand('not json'), null)
  assert.deepEqual(firstCommand('{"text":"Hi","effort":4,"model":"m","images":"no","extra":1}'), { type: 'send', text: 'Hi', model: 'm' })
})

test('the first message waits next to the Handoff Archive, named after the handoff', () => {
  assert.equal(firstMessagePath('m1-ab'), '/tmp/herdr-handoffs/handoff-m1-ab.first.json')
})

test('a handoff links the two agents both ways, keeping what each already had and the latest few', () => {
  let links = { t1: { from: 't0', fromName: 'Codex' } }
  links = linkHandoff(links, { from: 't1', fromName: 'Claude Code', to: 't2', toName: 'Antigravity' })
  assert.deepEqual(links, {
    t1: { from: 't0', fromName: 'Codex', to: 't2', toName: 'Antigravity' },
    t2: { from: 't1', fromName: 'Claude Code' },
  })
  for (let i = 3; i < 80; i++) links = linkHandoff(links, { from: `t${i - 1}`, fromName: 'a', to: `t${i}`, toName: 'b' })
  assert.equal(Object.keys(links).length, 60)
  assert.deepEqual(links.t79, { from: 't78', fromName: 'a' })
  assert.equal(links.t1, undefined)
})
