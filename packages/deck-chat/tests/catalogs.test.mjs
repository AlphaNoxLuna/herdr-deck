import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, statSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { agyCatalog, probe, createCatalogs, CATALOG_FILE, CLAUDE_PROBE_ARGS } from '../mods/deck-chat/lib/catalogs.js'

const AGY_MODELS = 'Fetching available models...\n' + [
  'gemini-4-neon-high\tGemini 4 Neon (High)',
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
  'gemini-4-neon-low\tGemini 4 Neon (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
].join('\n') + '\n'

test('agy’s model list is one model a family, with the levels it lists for it, as a session lists them', () => {
  assert.deepEqual(agyCatalog(AGY_MODELS), [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'high', 'xhigh'] },
    { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)', efforts: [] },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['medium', 'high'] },
  ])
  assert.deepEqual(agyCatalog('Error: timed out waiting for available models\n'), [])
})

// Stand-ins for the three CLIs, each answering only what a probe asks.
const FAKES = {
  claude: `#!/usr/bin/env node
require('fs').writeFileSync(process.env.FAKE_ARGS, JSON.stringify(process.argv.slice(2)))
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.request?.subtype !== 'list_models') return
  console.log(JSON.stringify({ type: 'system', subtype: 'hook_started' }))
  console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportsEffort: false },
  ] } } }))
})
setInterval(() => {}, 1000)
`,
  codex: `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  const say = (result) => console.log(JSON.stringify({ id: m.id, result }))
  if (m.method === 'initialize') say({ userAgent: 'fake' })
  if (m.method === 'thread/start') require('fs').writeFileSync(process.env.FAKE_ARGS, 'a thread was opened')
  if (m.method === 'model/list' && !m.params.cursor) say({ data: [{ model: 'gpt-6-luna', displayName: 'gpt-6-luna', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }], nextCursor: 'p2' })
  if (m.method === 'model/list' && m.params.cursor === 'p2') say({ data: [{ model: 'gpt-old', hidden: true }, { model: 'gpt-5.6-luna', displayName: 'GPT 5.6', supportedReasoningEfforts: [{ reasoningEffort: 'none' }] }], nextCursor: null })
})
setInterval(() => {}, 1000)
`,
  agy: `#!/usr/bin/env node
if (process.argv[2] !== 'models') process.exit(2)
process.stdout.write(${JSON.stringify(AGY_MODELS)})
`,
}

/** A folder with the given fake CLIs, and a spawn that finds only them (and node). */
function bin(names) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-catalogs-')))
  for (const n of names) {
    writeFileSync(join(dir, n), FAKES[n])
    chmodSync(join(dir, n), 0o755)
  }
  let spawned = 0
  const run = (command, args, opts) => {
    spawned++
    return spawn(command, args, { ...opts, env: { ...process.env, PATH: `${dir}:${dirname(process.execPath)}`, FAKE_ARGS: join(dir, `${command}.args`) } })
  }
  return { dir, run, spawned: () => spawned }
}

test('each family’s CLI is asked for its models without a session being opened', async () => {
  const b = bin(['claude', 'codex', 'agy'])
  assert.deepEqual(await probe('claude', { run: b.run, cwd: b.dir }), [
    { id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ['low', 'high'] },
    { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: [] },
  ])
  assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'claude.args'), 'utf8')), CLAUDE_PROBE_ARGS)
  assert.ok(CLAUDE_PROBE_ARGS.includes('--no-session-persistence'))
  assert.deepEqual(await probe('codex', { run: b.run, cwd: b.dir }), [
    { id: 'gpt-6-luna', name: 'gpt-6-luna', efforts: ['low', 'high'] },
    { id: 'gpt-5.6-luna', name: 'GPT 5.6', efforts: [] },
  ])
  assert.equal(existsSync(join(b.dir, 'codex.args')), false, 'no thread was opened')
  assert.deepEqual((await probe('antigravity', { run: b.run, cwd: b.dir })).map((m) => m.id), ['gemini-4-neon', 'gemini-pro-orchestrator-neon', 'claude-opus-5-5'])
})

test('a family whose CLI isn’t on the machine has no models (null); one that never answers is an error', async () => {
  const b = bin([])
  assert.equal(await probe('codex', { run: b.run, cwd: b.dir }), null)
  const slow = bin(['claude'])
  writeFileSync(join(slow.dir, 'claude'), '#!/usr/bin/env node\nsetInterval(() => {}, 1000)\n')
  await assert.rejects(probe('claude', { run: slow.run, cwd: slow.dir, timeout: 300 }), /didn’t list its models/)
})

// Deck's settings give a family a command of the person's own (company's `tclaude`): it is asked
// through that, in their login shell, and stopped with the shell once it answered.
test('a family with a command of the person’s own is asked through it; one the shell doesn’t find isn’t there', async () => {
  const b = bin(['claude'])
  writeFileSync(join(b.dir, 'tclaude'), '#!/bin/sh\nexec "$(dirname "$0")/claude" --mine "$@"\n')
  chmodSync(join(b.dir, 'tclaude'), 0o755)
  let child = null
  const run = (command, args, opts) => {
    child = spawn(command, args, { ...opts, env: { ...process.env, HOME: b.dir, PATH: `${b.dir}:${dirname(process.execPath)}:/usr/bin:/bin`, FAKE_ARGS: join(b.dir, 'claude.args') } })
    return child
  }
  const models = await probe('claude', { run, cwd: b.dir, own: ['tclaude'], shell: '/bin/sh' })
  assert.deepEqual(models.map((m) => m.id), ['claude-opus-5-5', 'claude-haiku-5-5'])
  assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'claude.args'), 'utf8')), ['--mine', ...CLAUDE_PROBE_ARGS])
  assert.equal(child.spawnargs[0], '/bin/sh')
  // The fake never ends by itself: stopping the shell's group ended it too.
  for (let i = 0; i < 200 && child.exitCode === null && child.signalCode === null; i++) await new Promise((r) => setTimeout(r, 10))
  assert.ok(child.exitCode !== null || child.signalCode !== null)
  assert.equal(await probe('claude', { run, cwd: b.dir, own: ['nowhere-claude'], shell: '/bin/sh' }), null)
})

test('a bridge lists the other families once, keeps them for the bridges after it, and leaves its own to its session', async () => {
  const b = bin(['claude', 'codex', 'agy'])
  const home = b.dir
  const seen = []
  const one = createCatalogs({ home, own: 'claude', emit: (c) => seen.push(c), run: b.run, delay: 0 })
  for (let i = 0; i < 300 && !(seen.at(-1)?.codex && seen.at(-1)?.antigravity); i++) await new Promise((r) => setTimeout(r, 10))
  one.stop()
  assert.deepEqual(Object.keys(seen.at(-1)).sort(), ['antigravity', 'codex'])
  assert.equal(b.spawned(), 2, 'its own family isn’t probed')
  const file = join(home, CATALOG_FILE)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  one.own([{ id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: [] }])

  const later = []
  const two = createCatalogs({ home, own: 'codex', emit: (c) => later.push(c), run: b.run, delay: 0 })
  await new Promise((r) => setTimeout(r, 50))
  two.stop()
  assert.equal(b.spawned(), 2, 'what the first found is used, not asked again')
  assert.deepEqual(later, [{ claude: [{ id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: [] }], antigravity: seen.at(-1).antigravity }])
})

test('a family found missing is asked again sooner than one that listed its models', async () => {
  const b = bin([])
  const seen = []
  const now = { t: 1_000_000 }
  const one = createCatalogs({ home: b.dir, own: 'claude', emit: (c) => seen.push(c), run: b.run, delay: 0, now: () => now.t })
  for (let i = 0; i < 300 && !('codex' in (seen.at(-1) ?? {}) && 'antigravity' in (seen.at(-1) ?? {})); i++) await new Promise((r) => setTimeout(r, 10))
  one.stop()
  assert.deepEqual(seen.at(-1), { codex: null, antigravity: null })
  now.t += 11 * 60_000
  const two = createCatalogs({ home: b.dir, own: 'claude', emit: () => {}, run: b.run, delay: 0, now: () => now.t })
  await new Promise((r) => setTimeout(r, 100))
  two.stop()
  assert.equal(b.spawned(), 4)
})
