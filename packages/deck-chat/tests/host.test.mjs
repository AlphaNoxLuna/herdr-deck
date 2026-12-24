import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostArgv, hcRunArgs, bridgeArgs, handPath, newChatPane, cliArgv, ownCommands, cliSpawn, settling, resumeArgv } from '../mods/deck-chat/lib/host.js'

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

test('machine aliases in stored props cannot select or kill an unrelated terminal with the same short id', async () => {
  const { chatHost } = await import('../mods/deck-chat/lib/modes.js')
  const { fromHost, paneForHost } = await import('../mods/deck-chat/lib/host.js')
  const hand = '/test/hand/c-first.json'
  const host = { argv: ['node', '/cache/bridge.mjs', '--hand', hand], state: 'live', address: 'studio/t5' }
  const terms = [{ address: 't5', state: 'live', argv: ['zsh'] }, host]
  const p = { id: 'c-first', terminal: 't5', on: null, hand }
  assert.equal(chatHost(p.id, terms.slice(0, 1), hand), null)
  assert.equal(chatHost(p.id, terms, '/other/c-first.json'), null)
  const mirrored = fromHost(p, chatHost(p.id, terms, hand))
  assert.deepEqual(mirrored, { ...p, terminal: 'studio/t5', on: 'studio', mirror: true })
  assert.deepEqual(fromHost(mirrored, { ...host, address: 't5' }), { ...p, mirror: true })
  const all = [{ tab: 'tab', terminal: 't5' }, { tab: 'studio/tab', terminal: 'studio/t5' },
    { tab: 'tab', pane: 'a', mod: 'deck-chat' }, { tab: 'studio/tab', pane: 'studio/b', mod: 'deck-chat' }]
  assert.equal(paneForHost(all, mirrored.terminal, {}, p.id), 'studio/b')
  assert.equal(paneForHost(all, 'missing', {}, p.id), null)
})

test('two clients starting the same unmarked pane contend for the same live terminal name', () => {
  const own = (machine, launchPane) => {
    const args = hcRunArgs({ machine, space: 'sp', tab: 'tab', launchPane, cwd: '/space with spaces', argv: ['cmd'] })
    assert.ok(args.includes('--name'))
    return args[args.indexOf('--name') + 1]
  }
  const pane = 'p10ced50d372a38912e27030a413ed66f'
  assert.match(own(null, pane), /^[a-z0-9_-]{1,32}$/)
  assert.equal(own(null, pane), own('studio', 'studio/' + pane))
  assert.notEqual(own(null, pane), own(null, pane.slice(0, -1) + '3'))
})

test('a simultaneous split in another tab cannot become this chat', () => {
  const added = ['elsewhere','mine'].map((tab) => ({ tab, pane: tab + '-new', mod: 'deck-chat' }))
  assert.equal(newChatPane(added, [], 'mine'), 'mine-new')
  assert.equal(newChatPane(added, [], 'missing'), null)
})

test('a hidden remote layout, a moved terminal or another chat in the split is not evidence of closing the agent', async () => {
  const { orphanedHost } = await import('../mods/deck-chat/lib/host.js')
  const host = { tab: 'studio/a', terminal: 'studio/t7' }
  const mod = { tab: host.tab, mod: 'deck-chat', pane: 'studio/pane' }
  const orphan = (all) => orphanedHost(all, host.tab, host.terminal)
  assert.equal(orphan([]), false)
  assert.equal(orphan([{ ...host, tab: 'studio/b' }]), false)
  assert.equal(orphan([host, mod]), false)
  assert.equal(orphan([host]), true)
  assert.equal(orphan([host, { ...mod, tab: 'studio/b' }]), true)
})

test('a mirror can zoom the real chat before its temporary starter pane disappears', async () => {
  const { paneForHost } = await import('../mods/deck-chat/lib/host.js')
  const tab = 'alias/tab'
  const all = [{ tab, mod: 'deck-chat', pane: 'alias/start' }, { tab, terminal: 'alias/t4' }, { tab, mod: 'deck-chat', pane: 'alias/chat' }]
  assert.equal(paneForHost(all, 'alias/t4', {}, 'c-test', 'other/start'), 'alias/chat')
  assert.equal(paneForHost(all, 'alias/t4', {}, 'c-test'), null)
})
