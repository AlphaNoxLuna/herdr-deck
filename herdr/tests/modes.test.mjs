import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_KINDS, readModes, withMode, stayKey, withoutStays, isChatHost, chatIdOf, modeSwitch, sessionIdOf, keptChat, withoutChats,
} from '../mods/deck/lib/modes.js'

const BRIDGE = ['/bin/zsh', '-lic', 'exec node "$0" "$@"', '/Users/a/.config/herdr-app/mods/deck-chat/bridge.mjs',
  '--kind', 'claude', '--hand', '/Users/a/.config/herdr-app/data/deck-chat/c-mx1abcd.json']
const cli = (over = {}) => ({ kind: 'claude', argv: ['/bin/zsh', '-l'], pane: 'p1', status: 'idle', machine: null, helper: false, ...over })

test('every kind runs in CLI Mode until Deck settings say otherwise', () => {
  assert.deepEqual(CHAT_KINDS, ['claude', 'codex', 'antigravity'])
  assert.deepEqual(readModes(undefined), { claude: 'cli', codex: 'cli', antigravity: 'cli' })
  assert.deepEqual(readModes({ codex: 'chat', antigravity: 'nonsense', other: 'chat' }), { claude: 'cli', codex: 'chat', antigravity: 'cli' })
  assert.deepEqual(readModes('chat'), { claude: 'cli', codex: 'cli', antigravity: 'cli' })
})

test('picking a mode for one kind leaves the others as they were', () => {
  assert.deepEqual(withMode({ claude: 'chat' }, 'codex', 'chat'), { claude: 'chat', codex: 'chat', antigravity: 'cli' })
  assert.deepEqual(withMode({ claude: 'chat' }, 'claude', 'cli'), { claude: 'cli', codex: 'cli', antigravity: 'cli' })
})

test('a terminal running the chat bridge is a Chat Mode agent, and its argv names its chat', () => {
  assert.equal(isChatHost(BRIDGE), true)
  assert.equal(isChatHost(['/bin/sh', '-lic', 'exec node "$0" "$@"', '/home/a/.cache/herdr-deck/chat/v-1-2/bridge.mjs']), true)
  assert.equal(isChatHost(['/bin/zsh', '-l']), false)
  assert.equal(isChatHost(['node', 'bridges.js']), false)
  assert.equal(isChatHost(null), false)
  assert.equal(chatIdOf(BRIDGE), 'c-mx1abcd')
  assert.equal(chatIdOf(['/bin/zsh', '-l']), null)
})

test('an agent at rest whose kind is set to the other mode switches now', () => {
  assert.deepEqual(modeSwitch(cli(), { claude: 'chat' }), { from: 'cli', to: 'chat', busy: false })
  assert.deepEqual(modeSwitch(cli({ argv: BRIDGE, status: 'done' }), {}), { from: 'chat', to: 'cli', busy: false })
})

// Working, or waiting on an approval or an answer: the switch waits for the turn to end ("switch pending").
test('a working agent, or one waiting on the person, switches after its turn', () => {
  assert.equal(modeSwitch(cli({ status: 'working' }), { claude: 'chat' }).busy, true)
  assert.equal(modeSwitch(cli({ argv: BRIDGE, status: 'blocked' }), { claude: 'cli' }).busy, true)
})

test('an agent already in its kind’s mode stays', () => {
  assert.equal(modeSwitch(cli(), {}), null)
  assert.equal(modeSwitch(cli({ argv: BRIDGE }), { claude: 'chat' }), null)
})

test('custom entries, helpers, agents without a pane and other programs stay in CLI Mode', () => {
  const modes = { claude: 'chat', codex: 'chat', antigravity: 'chat' }
  assert.equal(modeSwitch(cli(), modes, { custom: true }), null)
  assert.equal(modeSwitch(cli({ helper: true }), modes), null)
  assert.equal(modeSwitch(cli({ pane: null }), modes), null)
  assert.equal(modeSwitch(cli({ kind: null }), modes), null)
  assert.equal(modeSwitch(cli({ kind: 'opencode' }), modes), null)
})

// A machine where Chat Mode can't run (no Node 22), or a session that couldn't be taken over, keeps
// its agents in CLI Mode until the setting for that kind changes.
test('an agent kept in CLI Mode on its machine, or by its session, doesn’t wait for a switch', () => {
  const modes = { claude: 'chat' }
  const stay = { [stayKey('claude', { machine: 'mac-mini' })]: { at: 1 }, [stayKey('claude', { session: 's1' })]: { at: 1 } }
  assert.equal(modeSwitch(cli({ machine: 'mac-mini' }), modes, { stay }), null)
  assert.equal(modeSwitch(cli({ machine: null }), modes, { stay, session: 's1' }), null)
  assert.deepEqual(modeSwitch(cli({ machine: null }), modes, { stay, session: 's2' }), { from: 'cli', to: 'chat', busy: false })
  assert.deepEqual(modeSwitch(cli({ machine: 'company' }), modes, { stay }), { from: 'cli', to: 'chat', busy: false })
})

test('a new pick for a kind forgets the agents of that kind kept in CLI Mode, and only those', () => {
  const stay = { [stayKey('claude', { machine: null })]: {}, [stayKey('claude', { session: 's1' })]: {}, [stayKey('codex', { machine: 'company' })]: {} }
  assert.deepEqual(Object.keys(stay), ['claude@', 'claude:s1', 'codex@company'])
  assert.deepEqual(withoutStays(stay, 'claude'), { 'codex@company': {} })
  assert.deepEqual(withoutStays(undefined, 'codex'), {})
})

// A chat handed to another family goes on in the same pane, whatever that family's setting: a switch
// back to its terminal UI would close the pane and the conversation before the handoff with it.
test('a chat handed over from another family stays a chat while its kind is set to CLI, until that setting changes', () => {
  const codexChat = (id) => cli({ kind: 'codex', argv: [...BRIDGE.slice(0, 4), '--kind', 'codex', '--hand', `/h/${id}.json`] })
  const stay = { [stayKey('codex', { chat: 'c-1' })]: { at: 1, why: 'handoff' } }
  assert.deepEqual(Object.keys(stay), ['codex#c-1'])
  assert.equal(keptChat(stay, 'codex', 'c-1'), true)
  assert.equal(keptChat(stay, 'codex', 'c-2'), false)
  assert.equal(keptChat(stay, 'claude', 'c-1'), false)
  assert.equal(keptChat(undefined, 'codex', 'c-1'), false)
  assert.equal(modeSwitch(codexChat('c-1'), { codex: 'cli' }, { stay }), null)
  assert.deepEqual(modeSwitch(codexChat('c-2'), { codex: 'cli' }, { stay }), { from: 'chat', to: 'cli', busy: false })
  assert.deepEqual(withoutStays({ ...stay, 'claude#c-9': {} }, 'codex'), { 'claude#c-9': {} })
})

test('a chat pane that closed takes its chats’ stays with it, and only those', () => {
  const stay = { 'codex#c-1': {}, 'claude#c-2': {}, 'claude@': {}, 'codex:s1': {} }
  assert.deepEqual(withoutChats(stay, ['c-1', 'c-2', 'c-3']), { 'claude@': {}, 'codex:s1': {} })
  assert.deepEqual(withoutChats(undefined, ['c-1']), {})
})

test('the session an agent runs, from its log’s path', () => {
  assert.equal(sessionIdOf('claude', '/Users/a/.claude/projects/-Users-a-repo/0f6e2c1a-1111-4222-8333-944445555666.jsonl'), '0f6e2c1a-1111-4222-8333-944445555666')
  assert.equal(sessionIdOf('codex', '/Users/a/.codex/sessions/2026/12/14/rollout-2026-12-14T10-21-33-01a26f1d-9e09-7e23-90f5-ce88c08c4c74.jsonl'), '01a26f1d-9e09-7e23-90f5-ce88c08c4c74')
  assert.equal(sessionIdOf('antigravity', '/Users/a/.gemini/antigravity-cli/brain/7b1f0c2e-aaaa-bbbb-cccc-0123456789ab/.system_generated/logs/transcript.jsonl'), '7b1f0c2e-aaaa-bbbb-cccc-0123456789ab')
  assert.equal(sessionIdOf('codex', '/Users/a/.codex/sessions/x.jsonl'), null)
  assert.equal(sessionIdOf('claude', null), null)
})
