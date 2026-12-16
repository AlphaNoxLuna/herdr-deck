import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostArgv, hcRunArgs, bridgeArgs, handPath, newChatPane, cliArgv, ownCommands, cliSpawn, settling, resumeArgv, cliHostArgv } from '../mods/deck-chat/lib/host.js'

// herdr-core starts programs with the non-interactive login environment, where node (nvm) and the
// person's own `claude` wrapper are missing; an interactive login shell has both.
test('the bridge runs under the person’s interactive login shell, which then gives way to node', () => {
  assert.deepEqual(hostArgv('/bin/zsh', '/app/mods/deck-chat/bridge.mjs', ['--kind', 'claude']),
    ['/bin/zsh', '-lic', 'exec node "$0" "$@"', '/app/mods/deck-chat/bridge.mjs', '--kind', 'claude'])
  assert.equal(hostArgv('/usr/bin/bash', '/b.mjs', [])[0], '/usr/bin/bash')
})

test('a shell that doesn’t speak sh falls back to /bin/sh', () => {
  assert.equal(hostArgv('/opt/homebrew/bin/fish', '/b.mjs', [])[0], '/bin/sh')
  assert.equal(hostArgv('', '/b.mjs', [])[0], '/bin/sh')
})

test('the host terminal is kept, started in the background in the given tab and folder', () => {
  assert.deepEqual(hcRunArgs({ space: 'sp1', tab: 'tb2', cwd: '/repo', argv: ['/bin/zsh', '-lic', 'x'] }), [
    'run', '--bg', '--json', '--keep', '--no-parent',
    '--label', 'herdr.space=sp1', '--label', 'herdr.tab=tb2', '--cwd', '/repo', '--', '/bin/zsh', '-lic', 'x',
  ])
})

// A space on another machine names its space and tab `<machine>/<id>`; herdr-core on that machine
// knows them by the id alone.
test('on another machine the host terminal starts there, in that machine’s own space and tab', () => {
  assert.deepEqual(hcRunArgs({ space: 'mac-mini/sp1', tab: 'mac-mini/tb2', cwd: '/Users/a/repo', argv: ['/bin/zsh', '-lic', 'x'], machine: 'mac-mini' }), [
    'run', '--bg', '--json', '--keep', '--no-parent', '--on', 'mac-mini',
    '--label', 'herdr.space=sp1', '--label', 'herdr.tab=tb2', '--cwd', '/Users/a/repo', '--', '/bin/zsh', '-lic', 'x',
  ])
})

test('the bridge is told its family, where to write the handshake and, if picked, the model', () => {
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json' }), ['--kind', 'claude', '--hand', '/h.json'])
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json', model: 'haiku' }), ['--kind', 'claude', '--hand', '/h.json', '--model', 'haiku'])
})

test('a chat that takes a session over tells the bridge to resume it', () => {
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json', resume: 's-1' }), ['--kind', 'claude', '--hand', '/h.json', '--resume', 's-1'])
})

// Deck's "Continue in another agent" in Chat Mode: the Handoff Packet waits in a file on the agent's
// machine, which the bridge sends as the chat's first message.
test('a chat that starts with a message tells the bridge the file it is in', () => {
  assert.deepEqual(bridgeArgs({ kind: 'codex', hand: '/h.json', first: '/tmp/herdr-handoffs/x.first.json' }), ['--kind', 'codex', '--hand', '/h.json', '--first', '/tmp/herdr-handoffs/x.first.json'])
})

test('a chat handed to another family tells the bridge the permission mode its agent starts in', () => {
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json', mode: 'bypassPermissions' }), ['--kind', 'claude', '--hand', '/h.json', '--mode', 'bypassPermissions'])
})

// A chat starts its agent's CLI the way Deck's menu starts it in CLI Mode: with the person's own
// command on that machine, if Deck's settings give one; otherwise the bridge runs the CLI itself.
test('a chat starts its CLIs with the person’s own commands, which the bridge is told with their shell', () => {
  const entries = {
    '': { builtins: { claude: { command: 'cme' } }, custom: [{ id: 'x', command: 'aider' }] },
    company: { builtins: { claude: { command: 'tclaude --dangerously-skip-permissions' }, antigravity: { command: 'agy --sandbox' } } },
  }
  assert.deepEqual(ownCommands(null, entries), { claude: ['cme'] })
  assert.deepEqual(ownCommands('company', entries), { claude: ['tclaude', '--dangerously-skip-permissions'], antigravity: ['agy', '--sandbox'] })
  assert.deepEqual(ownCommands('mac-mini', entries), {})
  // Herdr's own program table isn't the person's command: Codex's TUI flags don't go to its app-server.
  assert.deepEqual(ownCommands('company', null, [{ key: 'codex', run: ['codex', '--no-daemon'], installed: true }]), {})
  assert.deepEqual(ownCommands(null, { '': { builtins: { claude: { command: 'claude' } } } }), {})
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json', cli: { claude: ['tclaude', '--dangerously-skip-permissions'] }, shell: '/bin/bash' }),
    ['--kind', 'claude', '--hand', '/h.json', '--cli', '{"claude":["tclaude","--dangerously-skip-permissions"]}', '--shell', '/bin/bash'])
  assert.deepEqual(bridgeArgs({ kind: 'claude', hand: '/h.json', cli: {}, shell: '/bin/zsh' }), ['--kind', 'claude', '--hand', '/h.json'])
})

test('the bridge runs the person’s command in their interactive login shell, the CLI’s arguments after it', () => {
  const spawn = { command: 'claude', args: ['-p', '--verbose'] }
  assert.deepEqual(cliSpawn(spawn, ['cme'], '/bin/zsh'), { command: '/bin/zsh', args: ['-lic', '"$0" "$@"', 'cme', '-p', '--verbose'] })
  assert.deepEqual(cliSpawn({ command: 'agy', args: ['acp'] }, ['agy', '--sandbox'], '/opt/homebrew/bin/fish'), { command: '/bin/sh', args: ['-lic', '"$0" "$@"', 'agy', '--sandbox', 'acp'] })
  assert.deepEqual(cliSpawn(spawn, null, '/bin/zsh'), spawn)
  assert.deepEqual(cliSpawn(spawn, [], '/bin/zsh'), spawn)
})

test('each chat’s handshake lives in the app’s data folder under its id', () => {
  assert.equal(handPath('/Users/a/.config/herdr-app', 'c-1'), '/Users/a/.config/herdr-app/data/deck-chat/c-1.json')
})

test('the chat pane a split made is the deck-chat pane that wasn’t there before', () => {
  const before = ['p1', 'adopt:p:t4']
  const now = [{ pane: 'p1' }, { pane: 'adopt:p:t4' }, { pane: 'p9', mod: 'deck-chat' }, { pane: 'p8', mod: 'other' }]
  assert.equal(newChatPane(now, before), 'p9')
  assert.equal(newChatPane(now.slice(0, 2), before), null)
})

// Without Node the agent stays in CLI Mode, started the way Deck's own menu starts it on that
// machine: the command Deck's settings give it there (deck.agentEntries), else the CLI's name.
test('in CLI Mode an agent starts with the command Deck’s settings give it on that machine', () => {
  const entries = { '': { builtins: { claude: { command: 'cme' } } }, company: { builtins: { claude: { command: 'tclaude --dangerously-skip-permissions' } } } }
  assert.deepEqual(cliArgv('claude', 'company', entries), ['tclaude', '--dangerously-skip-permissions'])
  assert.deepEqual(cliArgv('claude', null, entries), ['cme'])
  assert.deepEqual(cliArgv('claude', 'mac-mini', entries), ['claude'])
  assert.deepEqual(cliArgv('codex', 'company', null), ['codex'])
  assert.deepEqual(cliArgv('antigravity', null, undefined), ['agy'])
  // Herdr's program table starts Codex without its shared daemon.
  const known = [{ key: 'codex', run: ['codex', '--no-daemon'], installed: true }]
  assert.deepEqual(cliArgv('codex', 'company', null, known), ['codex', '--no-daemon'])
  assert.deepEqual(cliArgv('claude', null, entries, known), ['cme'])
})

test('in CLI Mode each family goes on with a session its own way', () => {
  assert.deepEqual(resumeArgv('claude', 's-1'), ['--resume', 's-1'])
  assert.deepEqual(resumeArgv('codex', 't-1'), ['resume', 't-1'])
  assert.deepEqual(resumeArgv('antigravity', 'c-1'), ['--resume', 'c-1'])
  assert.deepEqual(resumeArgv('claude', null), [])
  assert.deepEqual(resumeArgv('other', 'x'), [])
})

// A chat switched back to CLI Mode runs its agent the way Deck's menu does: in the person's
// interactive shell (wrappers from their rc file work), which stays when the agent exits.
test('an agent switched to CLI Mode runs in the person’s interactive login shell, which stays after it', () => {
  assert.deepEqual(cliHostArgv('/bin/zsh', ['cme', '--resume', 's-1']), ['/bin/zsh', '-lic', '"$0" "$@"; exec "/bin/zsh" -l', 'cme', '--resume', 's-1'])
  assert.deepEqual(cliHostArgv('/opt/homebrew/bin/fish', ['codex']), ['/bin/sh', '-lic', '"$0" "$@"; exec "/bin/sh" -l', 'codex'])
  assert.deepEqual(cliHostArgv('/weird path/zsh', ['agy']), ['/bin/sh', '-lic', '"$0" "$@"; exec "/bin/sh" -l', 'agy'])
})

// On another machine Herdr can drop a pane split while the host terminal's adoption is still being
// written there; the launch then splits again, and the dropped pane must not end the agent.
test('a chat pane that goes away while its launch is still placing it isn’t the person closing it', () => {
  const pending = { id: 'c-1', before: [], at: 1000 }
  assert.equal(settling(pending, 'c-1', 3000), true)
  assert.equal(settling(pending, 'c-2', 3000), false)
  assert.equal(settling(null, 'c-1', 3000), false)
  // A launch cut short doesn't spare its agent for good.
  assert.equal(settling(pending, 'c-1', 60_000), false)
})
