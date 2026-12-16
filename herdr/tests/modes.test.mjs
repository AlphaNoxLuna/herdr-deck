import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_KINDS, readModes, withMode, isChatHost, chatIdOf,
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

test('a terminal running the chat bridge is a Chat Mode agent, and its argv names its chat', () => {
  assert.equal(isChatHost(BRIDGE), true)
  assert.equal(isChatHost(['/bin/sh', '-lic', 'exec node "$0" "$@"', '/home/a/.cache/herdr-deck/chat/v-1-2/bridge.mjs']), true)
  assert.equal(isChatHost(['/bin/zsh', '-l']), false)
  assert.equal(isChatHost(['node', 'bridges.js']), false)
  assert.equal(isChatHost(null), false)
  assert.equal(chatIdOf(BRIDGE), 'c-mx1abcd')
  assert.equal(chatIdOf(['/bin/zsh', '-l']), null)
})
