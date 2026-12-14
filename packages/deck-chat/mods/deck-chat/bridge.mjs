// The chat bridge: runs in an agent's host terminal, starts the agent's CLI as its child and talks
// to it over stdio, and serves the chat pane over TCP on 127.0.0.1 (lib/protocol.js). It reports the
// agent's state to Herdr with OSC 7501 and logs what happens in the terminal. Node 22 or newer, and
// only Node's own modules.
//
//   node bridge.mjs --kind claude --hand <handshake file> [--model <m>] [--session <id> | --resume <id>]
//                   [--first <file>]
//
// The handshake file (mode 0600, removed on exit) tells the pane where to connect:
// { bridge, port, token, pid, terminal }. The token never goes in argv or the log. While it runs, the
// bridge also keeps ~/.cache/herdr-deck/chat/sessions/<pid>.txt, which tells Deck's usage collector the
// session its CLI runs (lib/sessionfile.js). --first names a file holding the message the agent starts
// with (a Handoff Packet, lib/protocol.js `firstText`): the bridge reads and removes it, and sends it
// as soon as the agent starts. It also lists the other agent families' models for the model picker
// (lib/catalogs.js).

const major = Number(process.versions.node.split('.')[0])
if (major < 22) {
  process.stderr.write(`deck-chat bridge needs Node 22 or newer; this is ${process.version}\n`)
  process.exit(1)
}

const { spawn } = await import('node:child_process')
const { createInterface } = await import('node:readline')
const { randomBytes, randomUUID } = await import('node:crypto')
const { mkdirSync, writeFileSync, renameSync, rmSync, readFileSync } = await import('node:fs')
const { dirname, join } = await import('node:path')
const { homedir } = await import('node:os')
const { parseArgs } = await import('node:util')
const { ADAPTERS } = await import('./lib/adapters.js')
const { createBridgeServer } = await import('./lib/server.js')
const { osc7501, logLine } = await import('./lib/terminal.js')
const { createSessionFile, SESSION_DIR } = await import('./lib/sessionfile.js')
const { firstCommand } = await import('./lib/protocol.js')
const { createCatalogs } = await import('./lib/catalogs.js')

/** A bridge no pane ever reached (its launch was cut short) ends after this long. */
const ORPHAN_MS = 120_000
/** After the CLI exits, the pane gets this long to hear about it before the bridge ends; a bridge
 * no pane has reached yet waits for one first (up to ORPHAN_MS). */
const LINGER_MS = 1000

const { values: opt } = parseArgs({
  options: {
    kind: { type: 'string', default: 'claude' },
    hand: { type: 'string' },
    model: { type: 'string' },
    session: { type: 'string' },
    resume: { type: 'string' },
    first: { type: 'string' },
  },
})
const family = ADAPTERS[opt.kind]
if (!family || !opt.hand) {
  process.stderr.write(`usage: node bridge.mjs --kind ${Object.keys(ADAPTERS).join('|')} --hand <file> [--model m] [--session id | --resume id] [--first file]\n`)
  process.exit(2)
}

const log = (text) => process.stdout.write(logLine(text))
const token = randomBytes(24).toString('hex')
let closing = false
/** Tells Deck's usage collector which session this bridge's CLI runs (lib/sessionfile.js). */
const sessionFile = createSessionFile({ dir: join(homedir(), SESSION_DIR), pid: process.pid, log })

/** The message the agent starts with: read once, and the file removed, whether it could be read or not. */
let first = null
if (opt.first) {
  try {
    first = firstCommand(readFileSync(opt.first, 'utf8'))
    if (!first) log(`${opt.first} holds no message: starting without one`)
  } catch (e) {
    log(`couldn't read the first message: ${e.message}`)
  }
  rmSync(opt.first, { force: true })
}

const server = createBridgeServer({
  token,
  log,
  onCommand(cmd) {
    if (cmd.type === 'end') return shutdown('the chat pane ended this agent')
    if (cmd.type === 'send') log(`message sent (${cmd.text.length} characters${cmd.images?.length ? `, ${cmd.images.length} picture${cmd.images.length > 1 ? 's' : ''}` : ''})`)
    if (cmd.type === 'interrupt') log('stop pressed in the chat: interrupting the turn')
    if (cmd.type === 'clear') log('/clear: a new session in the same chat')
    adapter.command(cmd)
  },
})

/** The CLI's command, when it wasn't found on PATH: the exit event names it. */
let missing = null
/** The other families' models, for a switch to one of them (the pane's model picker); set up once the agent started. */
let catalogs = null

const io = {
  emit(event) {
    const e = server.emit(event.type === 'exit' && missing ? { ...event, missing } : event)
    sessionFile.note(e)
    if (e.type === 'session' && e.models) catalogs?.own(e.models)
    if (e.type === 'turn_end') log(`turn ended · ${e.ok ? 'ok' : e.interrupted ? 'interrupted' : `failed: ${e.error}`}${e.ms !== undefined ? ` · ${(e.ms / 1000).toFixed(1)} s` : ''}${e.costUsd !== undefined ? ` · $${e.costUsd.toFixed(4)}` : ''}`)
  },
  write: (obj) => { if (cli.stdin.writable) cli.stdin.write(JSON.stringify(obj) + '\n') },
  log,
  status(state, kind) {
    process.stdout.write(osc7501({ state, app: family.app, kind }))
    server.emit(kind ? { type: 'status', state, kind } : { type: 'status', state })
  },
}

const adapter = family.create({
  cwd: process.cwd(),
  model: opt.model,
  resume: opt.resume,
  sessionId: opt.resume ? undefined : (opt.session ?? randomUUID()),
}, io)

const port = await server.listen()
mkdirSync(dirname(opt.hand), { recursive: true, mode: 0o700 })
writeFileSync(`${opt.hand}.tmp`, JSON.stringify({ bridge: server.id, port, token, pid: process.pid, terminal: process.env.HC_TERMINAL_ID ?? null }), { mode: 0o600 })
renameSync(`${opt.hand}.tmp`, opt.hand)
log(`deck-chat bridge · node ${process.version} · pid ${process.pid}`)
log(`listening on 127.0.0.1:${port} · token required`)

const { command, args } = adapter.spawn
log(`spawn ${command} ${args.join(' ')}`)
const cli = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] })
cli.stdin.on('error', () => {})
createInterface({ input: cli.stdout }).on('line', (line) => adapter.line(line))
cli.stderr.setEncoding('utf8').on('data', (text) => {
  adapter.stderr(text)
  for (const l of text.split('\n')) if (l.trim()) log(`\x1b[2m${command}: ${l}\x1b[0m`)
})
let ended = false
const cliEnded = (code, signal) => {
  if (ended) return
  ended = true
  log(`${command} exited (${signal ?? `code ${code}`})`)
  adapter.exit(code, signal)
  const linger = () => {
    if (server.everConnected()) setTimeout(() => shutdown(`${command} ended`), LINGER_MS)
    else setTimeout(linger, 100)
  }
  linger()
}
cli.on('error', (err) => {
  if (err.code === 'ENOENT') {
    missing = command
    log(`${command} was not found on PATH: ${process.env.PATH}`)
  }
  adapter.stderr(`${err.message}\n`)
  cliEnded(127, null)
})
cli.on('exit', cliEnded)
adapter.start()
if (first) {
  log(`first message (${first.text.length} characters${first.images?.length ? `, ${first.images.length} picture${first.images.length > 1 ? 's' : ''}` : ''})`)
  adapter.command(first)
}

catalogs = createCatalogs({
  home: homedir(),
  own: opt.kind,
  emit: (found) => io.emit({ type: 'session', catalogs: found }),
  log,
})

setTimeout(() => { if (!server.everConnected()) shutdown('no chat pane connected') }, ORPHAN_MS).unref()

function shutdown(why) {
  if (closing) return
  closing = true
  log(`ending: ${why}`)
  rmSync(opt.hand, { force: true })
  sessionFile.remove()
  catalogs?.stop()
  if (!ended) cli.kill('SIGTERM')
  server.close()
  setTimeout(() => process.exit(0), 200)
}

for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(sig))

// `hc interrupt` (and Deck's "Stop after the handoff") press Esc in the host terminal: like in the CLI's
// own UI, that stops the turn. Keys come one by one, so Ctrl-C has to be read too: it still ends the bridge.
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', (keys) => {
    if (keys.length === 1 && keys[0] === 0x1b) {
      log('Esc pressed in this terminal: interrupting the turn')
      adapter.command({ type: 'interrupt' })
    } else if (keys.includes(0x03)) shutdown('Ctrl-C')
  })
}
