import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, copyFileSync, chmodSync, readFileSync, writeFileSync, existsSync, statSync, realpathSync } from 'node:fs'
import { firstText } from '../mods/deck-chat/lib/handoff.js'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'
import { ChatPermissions, handoffState } from '../mods/deck-chat/lib/models.js'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const BRIDGE = fileURLToPath(new URL('../mods/deck-chat/bridge.mjs', import.meta.url))
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url))

const until = async (fn, what) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** Starts the real bridge with a fake `claude` first on PATH (none: `claude` isn't there), in a fresh
 * folder. cli: the person's own command, which the bridge runs in /bin/sh; `wrap` is one there that
 * starts the fake `claude` with an argument of its own. mode: the permission mode it starts in. agy:
 * agy's settings.json on the machine. */
function start(t, { claude = true, first = null, cli = null, mode = null, agy = null, bins = null } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-bridge-')))
  const extra = []
  if (agy) {
    mkdirSync(join(dir, '.gemini', 'antigravity-cli'), { recursive: true })
    writeFileSync(join(dir, '.gemini', 'antigravity-cli', 'settings.json'), JSON.stringify(agy))
  }
  if (first !== null) {
    writeFileSync(join(dir, 'first.json'), first)
    extra.push('--first', join(dir, 'first.json'))
  }
  if (mode) extra.push('--mode', mode)
  if (claude) {
    copyFileSync(FAKE, join(dir, 'claude'))
    chmodSync(join(dir, 'claude'), 0o755)
  }
  for (const [binName, script] of Object.entries(bins ?? {})) {
    writeFileSync(join(dir, binName), script)
    chmodSync(join(dir, binName), 0o755)
  }
  if (cli) {
    writeFileSync(join(dir, 'wrap'), '#!/bin/sh\nexec "$(dirname "$0")/claude" --wrapped "$@"\n')
    chmodSync(join(dir, 'wrap'), 0o755)
    extra.push('--cli', JSON.stringify({ claude: cli }), '--shell', '/bin/sh')
  }
  const hand = join(dir, 'hand', 'c1.json')
  const env = { ...process.env, HOME: dir, PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin`, FAKE_CLAUDE_ARGS: join(dir, 'args.json') }
  const proc = spawn(process.execPath, [BRIDGE, '--kind', 'claude', '--hand', hand, '--model', 'haiku', ...extra], { cwd: dir, env })
  const b = { dir, hand, proc, stdout: '', exited: false }
  proc.stdout.setEncoding('utf8').on('data', (d) => { b.stdout += d })
  proc.stderr.setEncoding('utf8').on('data', (d) => { b.stdout += d })
  proc.on('exit', () => { b.exited = true })
  t.after(() => { if (!b.exited) proc.kill() })
  return b
}

async function pane(port, token) {
  const sock = connect(port, '127.0.0.1')
  await once(sock, 'connect')
  const p = { sock, lines: [], buf: '', closed: false }
  sock.setEncoding('utf8').on('data', (d) => {
    p.buf += d
    let i
    while ((i = p.buf.indexOf('\n')) >= 0) {
      p.lines.push(JSON.parse(p.buf.slice(0, i)))
      p.buf = p.buf.slice(i + 1)
    }
  })
  sock.on('close', () => { p.closed = true })
  p.send = (x) => sock.write((typeof x === 'string' ? x : JSON.stringify(x)) + '\n')
  p.send(token)
  return p
}

test('the bridge writes a private handshake, drives claude, reports its state in OSC 7501 and streams the answer to the pane', async (t) => {
  const b = start(t)
  await until(() => existsSync(b.hand), 'the handshake file')
  assert.equal(statSync(b.hand).mode & 0o777, 0o600)
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  assert.equal(typeof hand.port, 'number')
  assert.match(hand.token, /^[0-9a-f]{32,}$/)
  assert.equal(hand.pid, b.proc.pid)

  await until(() => existsSync(join(b.dir, 'args.json')), 'claude to start')
  const args = JSON.parse(readFileSync(join(b.dir, 'args.json'), 'utf8'))
  assert.deepEqual(args.slice(0, 10), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio'])
  assert.match(args[args.indexOf('--session-id') + 1], /^[0-9a-f-]{36}$/)
  assert.equal(args[args.indexOf('--model') + 1], 'haiku')
  assert.ok(!b.stdout.includes(hand.token), 'the token stays out of the log')

  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  p.send({ type: 'send', text: 'Say hi' })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the end of the turn')
  const events = p.lines.filter((e) => e.seq)
  assert.deepEqual(events.map((e) => e.seq), events.map((_e, i) => i + 1))
  assert.deepEqual(events.filter((e) => e.type === 'session')[0], { seq: 1, at: events[0].at, type: 'session', kind: 'claude', app: 'claude-code', cwd: b.dir, sessionId: args[args.indexOf('--session-id') + 1], images: true })
  assert.deepEqual(events.filter((e) => e.type.startsWith('text_') || e.type === 'user').map((e) => e.text ?? e.type), ['Say hi', 'text_start', 'Hi', ' there', 'text_end'])
  await until(() => p.lines.filter((e) => e.type === 'status').at(-1)?.state === 'idle' && p.lines.some((e) => e.type === 'turn_end'), 'idle')

  const osc = [...b.stdout.matchAll(/\x1b\]7501;([^\x07]*)\x07/g)].map((m) => m[1])
  assert.deepEqual(osc, ['state=idle:app=claude-code', 'state=working:app=claude-code', 'state=idle:app=claude-code'])

  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
  assert.equal(existsSync(b.hand), false)
})

// Deck's "Continue in another agent" in Chat Mode: the chat starts with the Handoff Packet, which
// goes to the agent at once, before any pane has connected, and its file is gone afterwards.
test('a chat that starts with a message sends it as soon as the CLI runs, and the pane sees it', async (t) => {
  const b = start(t, { first: firstText({ text: '<herdr-handoff from="t4">Continue the task, 日本.</herdr-handoff>\n' }) })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  await until(() => !existsSync(join(b.dir, 'first.json')), 'the first message’s file to go')
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the end of the first turn')
  assert.deepEqual(p.lines.filter((e) => e.type === 'user').map((e) => e.text), ['<herdr-handoff from="t4">Continue the task, 日本.</herdr-handoff>\n'])
  assert.match(b.stdout, /the chat starts with a message of its own/)
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

test('a pane that drops and comes back gets only what it missed', async (t) => {
  const b = start(t)
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const first = await pane(hand.port, hand.token)
  first.send({ type: 'hello', after: 0, bridge: null })
  await until(() => first.lines.some((e) => e.type === 'welcome'), 'welcome')
  const { bridge } = first.lines[0]
  await until(() => first.lines.some((e) => e.type === 'session'), 'initial session')
  const had = first.lines.at(-1).seq
  first.send({ type: 'send', text: 'Say hi' })
  await until(() => first.lines.some((e) => e.type === 'turn_end'), 'a known turn')
  const missed = first.lines.filter((e) => e.seq > had)
  first.sock.destroy()
  await until(() => b.stdout.includes('disconnected'), 'the bridge to notice')

  const again = await pane(hand.port, hand.token)
  again.send({ type: 'hello', after: had, bridge })
  await until(() => again.lines.length > missed.length, 'the missing events')
  const { last } = again.lines[0]
  assert.ok(last >= missed.at(-1).seq)
  assert.deepEqual(again.lines[0], { type: 'welcome', bridge, reset: false, last })
  assert.equal(again.lines[1].seq, had + 1)
  assert.deepEqual(again.lines.slice(1, missed.length + 1), missed)
  b.proc.kill('SIGHUP')
  await until(() => b.exited, 'the bridge to exit on hangup')
})

// A machine without the agent's CLI on the login shell's PATH (company has only a `tclaude`
// function): the pane hears which command was missing, so it can say so plainly.
test('a CLI that isn’t on PATH ends the agent with the missing command named', async (t) => {
  const b = start(t, { claude: false })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'exit'), 'the exit event')
  const exit = p.lines.find((e) => e.type === 'exit')
  assert.equal(exit.missing, 'claude')
  assert.equal(exit.code, 127)
  await until(() => b.exited, 'the bridge to end')
})

// Deck's settings give the agent a command of the person's own (`cme`, `tclaude …`): the chat's CLI
// starts with it, in their login shell, as CLI Mode starts it.
test('with the person’s own command, the CLI starts through it, the chat’s arguments after theirs', async (t) => {
  const b = start(t, { cli: ['wrap', '--mine'] })
  await until(() => existsSync(join(b.dir, 'args.json')), 'claude to start')
  const args = JSON.parse(readFileSync(join(b.dir, 'args.json'), 'utf8'))
  assert.deepEqual(args.slice(0, 3), ['--wrapped', '--mine', '-p'])
  assert.match(b.stdout, /spawn wrap --mine -p .* · in \/bin\/sh/)
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  p.send({ type: 'send', text: 'Say hi' })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the end of the turn')
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

test('a command of the person’s own that the shell doesn’t find ends the agent with it named', async (t) => {
  const b = start(t, { cli: ['nowhere-cme'] })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'exit'), 'the exit event')
  const exit = p.lines.find((e) => e.type === 'exit')
  assert.equal(exit.missing, 'nowhere-cme')
  assert.equal(exit.code, 127)
  await until(() => b.exited, 'the bridge to end')
})

// On another machine the pane needs a few seconds (handshake, ssh tunnel) to connect: a CLI that
// ended before then still gets its exit heard.
test('a CLI that ended before any pane connected waits for the pane to hear it', async (t) => {
  const b = start(t, { claude: false })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(b.exited, false)
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'exit'), 'the exit event')
  await until(() => b.exited, 'the bridge to end once the pane heard it')
})

test('while it runs, the bridge keeps a session file that tells Deck which session it runs and what it has cost', async (t) => {
  const b = start(t)
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const file = join(b.dir, '.cache/herdr-deck/chat/sessions', `${b.proc.pid}.txt`)
  await until(() => existsSync(join(b.dir, 'args.json')) && existsSync(file), 'claude and the session file')
  const args = JSON.parse(readFileSync(join(b.dir, 'args.json'), 'utf8'))
  const session = args[args.indexOf('--session-id') + 1]
  assert.equal(readFileSync(file, 'utf8'), `kind=claude\nsession=${session}\ncwd=${b.dir}\n`)

  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  p.send({ type: 'send', text: 'Say hi' })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the end of the turn')
  assert.equal(readFileSync(file, 'utf8'), `kind=claude\nsession=${session}\ncwd=${b.dir}\ncost=0.001\n`)

  b.proc.kill('SIGHUP')
  await until(() => b.exited, 'the bridge to exit')
  assert.equal(existsSync(file), false)
})

test('a first message file that can’t be read starts the agent without one', async (t) => {
  const b = start(t, { first: 'not json' })
  await until(() => existsSync(b.hand) && !existsSync(join(b.dir, 'first.json')), 'the handshake, and the bad file gone')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'status'), 'the agent to be up')
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(p.lines.some((e) => e.type === 'turn_start'), false)
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

test('a cross-family switch checks Claude’s reported level before sending the packet over the bridge', async (t) => {
  const choice = new ChatPermissions()
  const target = choice.forSwitch({ kind: 'codex', permissionMode: 'full-access' }, 'claude')
  const b = start(t, target)
  await until(() => existsSync(join(b.dir, 'args.json')), 'claude to start')
  const args = JSON.parse(readFileSync(join(b.dir, 'args.json'), 'utf8'))
  assert.deepEqual(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2), ['--permission-mode', 'bypassPermissions'])
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  const chat = () => p.lines.filter((e) => e.seq).reduce(reduce, emptyChat())
  await until(() => handoffState(chat(), target) === 'ready', 'Claude to confirm Full access')
  assert.equal(chat().turns, 0)
  p.send({ type: 'send', text: 'Continue here' })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the first turn to finish')
  assert.equal(chat().session.permissionMode, 'bypassPermissions')
  assert.equal(chat().turns, 1)
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

// agy's default mode asks as its settings say: with always-proceed, never. A chat of another family
// may be handed to agy on this machine, so its bridge says so too, for the permission chip.
test('a chat of another family hears that agy on its machine always proceeds', async (t) => {
  const b = start(t, { agy: { toolPermission: 'always-proceed' } })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  await until(() => p.lines.some((e) => e.type === 'session' && e.alwaysProceed), 'alwaysProceed')
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

test('without agy’s always-proceed, a chat hears nothing of it', async (t) => {
  const b = start(t, { agy: { toolPermission: 'request-review' } })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  p.send({ type: 'send', text: 'Say hi' })
  await until(() => p.lines.some((e) => e.type === 'turn_end'), 'the end of the turn')
  assert.ok(!p.lines.some((e) => e.type === 'session' && 'alwaysProceed' in e))
  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})

test('a failing catalog probe surfaces stderr to the pane and refresh_catalogs recovers once fixed', async (t) => {
  const b = start(t, {
    bins: {
      agy: `#!/usr/bin/env node
process.stderr.write('Fetching available models...\\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.\\n')
process.exit(1)
`,
    },
  })
  await until(() => existsSync(b.hand), 'the handshake file')
  const hand = JSON.parse(readFileSync(b.hand, 'utf8'))
  const p = await pane(hand.port, hand.token)
  p.send({ type: 'hello', after: 0, bridge: null })
  const chat = () => p.lines.filter((e) => e.seq).reduce(reduce, emptyChat())
  await until(() => Boolean(chat().session.kind), 'initial session')

  p.send({ type: 'refresh_catalogs', kind: 'antigravity' })
  await until(() => Boolean(chat().session.catalogErrors?.antigravity), 'catalogErrors.antigravity')
  assert.equal(chat().session.catalogErrors.antigravity, 'Please sign in to view available models. Launch the CLI without arguments to sign in.')
  assert.deepEqual(chat().session.catalogs.antigravity, [])

  writeFileSync(join(b.dir, 'agy'), `#!/usr/bin/env node
if (process.argv[2] !== 'models') process.exit(2)
process.stdout.write('Fetching available models...\\ngemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-low\\tGemini 4 Neon (Low)\\n')
`)
  chmodSync(join(b.dir, 'agy'), 0o755)
  p.send({ type: 'refresh_catalogs', kind: 'antigravity' })
  await until(() => (chat().session.catalogs?.antigravity?.length ?? 0) > 0, 'recovered antigravity models')
  assert.deepEqual(chat().session.catalogs.antigravity, [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'high'] },
  ])
  assert.equal(chat().session.catalogErrors?.antigravity, undefined)

  p.send({ type: 'end' })
  await until(() => b.exited, 'the bridge to exit')
})
