import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_KINDS, readModes, withMode, isChatHost, chatIdOf, chatStatus,
} from '../mods/deck/lib/modes.js'

const BRIDGE = ['/bin/zsh', '-lic', 'exec node "$0" "$@"', '/Users/a/.config/herdr-app/mods/deck-chat/bridge.mjs',
  '--kind', 'claude', '--hand', '/Users/a/.config/herdr-app/data/deck-chat/c-mx1abcd.json']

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

test('the chat header distinguishes an idle agent from a successful turn', () => {
  assert.equal(chatStatus('done', 'interrupted'), 'interrupted')
  assert.equal(chatStatus('idle', 'failed'), 'failed')
  assert.equal(chatStatus('done', 'ok'), 'done')
  assert.equal(chatStatus('idle', 'ok'), 'idle')
  assert.equal(chatStatus('working', 'interrupted'), 'working')
  assert.equal(chatStatus('blocked', 'failed'), 'blocked')
  assert.equal(chatStatus('done', null), 'done')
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

test('a chat in a mirrored tab opens new terminals at the live bridge folder before local pane mapping arrives', async () => {
  const { chatFolder } = await import('../mods/deck/lib/modes.js')
  const p = { pane: 'B/chat', tab: 'B/top', mod: 'deck-chat', focused: true }
  const all = [p, { tab: 'B/top', terminal: 'B/t1', cwd: '/work/fallback' }]
  const terms = [{ address: 't1', argv: ['zsh'], cwd: '/home' }, { address: 'B/t1', argv: BRIDGE, cwd: '/work', foreground: { cwd: '/work/child' } }]
  assert.equal(chatFolder(p, all, terms, {}), '/work/child')
  delete terms[1].foreground
  assert.equal(chatFolder(p, all, terms, { 'B/chat': 'c-mx1abcd' }), '/work/fallback')
  assert.equal(chatFolder(all[1], all, terms), undefined)
  assert.equal(chatFolder({ ...p, tab: 'B/other' }, all, terms), undefined)
})

test('a stale pane mapping cannot take a terminal directory from a different tab or device', async () => {
  const { chatFolder } = await import('../mods/deck/lib/modes.js')
  const p = { pane: 'chat', tab: 'one', mod: 'deck-chat' }
  const host = { address: 'studio/t7', argv: BRIDGE, cwd: '/another' }
  const all = [p, { tab: 'other', terminal: host.address }]
  assert.equal(chatFolder(p, all, [host], { chat: 'c-mx1abcd' }), undefined)
})
