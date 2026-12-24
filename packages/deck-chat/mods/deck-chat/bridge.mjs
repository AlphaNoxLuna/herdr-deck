// The chat bridge: runs in an agent's host terminal, starts the agent's CLI as its child and talks
// to it over stdio, and serves the chat pane over TCP on 127.0.0.1 (lib/protocol.js). It reports the
// agent's state to Herdr with OSC 7501 and logs what happens in the terminal. Node 22 or newer, and
// only Node's own modules.
//
//   node bridge.mjs --kind claude --hand <handshake file> [--model <m>] [--session <id> | --resume <id>] [--first <file>] [--mode <m>]
//                   [--cli <JSON { kind: argv }> [--shell <login shell>]]
//
// --cli holds the person's own commands by family (Deck's settings, as `cme`): the CLI starts with its
// family's, and the other families are asked for their models with theirs, in the person's interactive
// login shell, as CLI Mode starts them (lib/host.js cliSpawn).
//
// The handshake file (mode 0600, removed on exit) tells the pane where to connect:
// { bridge, port, token, pid, terminal }. The token never goes in argv or the log. While it runs, the
// bridge also keeps ~/.cache/herdr-deck/chat/sessions/<pid>.txt, which tells Deck's usage collector the
// session its CLI runs (lib/sessionfile.js). --first names a file holding the message the agent starts
// with (a Handoff Packet, lib/handoff.js `firstText`): the bridge reads and removes it, and sends it
// as soon as the agent starts. --mode is the permission mode the agent starts in, in its family's
// words (lib/models.js `switchMode` maps the chat's permission level). It also lists the
// other agent families' models for the model picker (lib/catalogs.js).

const major = Number(process.versions.node.split('.')[0])
if (major < 22) {
  process.stderr.write(`deck-chat bridge needs Node 22 or newer; this is ${process.version}\n`)
  process.exit(1)
}

const { spawn } = await import('node:child_process')
const { createInterface } = await import('node:readline')
const { randomBytes, randomUUID } = await import('node:crypto')
const { mkdirSync, writeFileSync, readFileSync, renameSync, rmSync } = await import('node:fs')
const { dirname, join } = await import('node:path')
const { homedir } = await import('node:os')
const { parseArgs } = await import('node:util')
const { ADAPTERS } = await import('./lib/adapters.js')
const { createBridgeServer } = await import('./lib/server.js')
const { osc7501, logLine } = await import('./lib/terminal.js')
const { createSessionFile, SESSION_DIR } = await import('./lib/sessionfile.js')
const { firstCommand } = await import('./lib/handoff.js')
const { createCatalogs } = await import('./lib/catalogs.js')
const { cliSpawn } = await import('./lib/host.js')
const { agySettings } = await import('./lib/agy.js')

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
    mode: { type: 'string' },
    cli: { type: 'string' },
    shell: { type: 'string' },
  },
})
const family = ADAPTERS[opt.kind]
if (!family || !opt.hand) {
  process.stderr.write(`usage: node bridge.mjs --kind ${Object.keys(ADAPTERS).join('|')} --hand <file> [--model m] [--session id | --resume id] [--first file] [--mode m] [--cli json [--shell sh]]\n`)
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

function onCommand(cmd) {
  if (cmd.type === 'end') return shutdown('the chat pane ended this agent')
  if (cmd.type === 'refresh_catalogs') return catalogs?.refresh(cmd.kind)
  if (cmd.type === 'send') log(`message sent (${cmd.text.length} characters${cmd.images?.length ? `, ${cmd.images.length} picture${cmd.images.length > 1 ? 's' : ''}` : ''})`)
  if (cmd.type === 'interrupt') log('stop pressed in the chat: interrupting the turn')
  if (cmd.type === 'clear') log('/clear: a new session in the same chat')
  adapter.command(cmd)
}

const server = createBridgeServer({ token, log, onCommand })

/** The CLI's command, when it wasn't found on PATH: the exit event names it. */
let missing = null
/** The other families' models, for a switch to one of them (the pane's model picker); set up once the agent started. */
let catalogs = null

const io = {
  emit(event) {
    const e = server.emit(event.type === 'exit' && missing ? { ...event, missing } : event)
    sessionFile.note(e)
    if (e.type === 'session' && e.models) catalogs?.own(e.models)
    if (e.type === 'turn_end') {
      const outcome = e.interrupted ? 'interrupted' : e.ok ? 'ok' : e.error ? `failed: ${e.error}` : 'failed'
      log(`turn ended · ${outcome}${e.ms !== undefined ? ` · ${(e.ms / 1000).toFixed(1)} s` : ''}${e.costUsd !== undefined ? ` · $${e.costUsd.toFixed(4)}` : ''}`)
    }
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
  mode: opt.mode,
  resume: opt.resume,
  sessionId: opt.resume ? undefined : (opt.session ?? randomUUID()),
}, io)

const port = await server.listen()
mkdirSync(dirname(opt.hand), { recursive: true, mode: 0o700 })
writeFileSync(`${opt.hand}.tmp`, JSON.stringify({ bridge: server.id, shared: true, port, token, pid: process.pid, terminal: process.env.HC_TERMINAL_ID ?? null }), { mode: 0o600 })
renameSync(`${opt.hand}.tmp`, opt.hand)
log(`deck-chat bridge · node ${process.version} · pid ${process.pid}`)
log(`listening on 127.0.0.1:${port} · token required`)

/** The person's own commands by family, where Deck's settings give one; the agent's family's starts it. */
let commands = {}
if (opt.cli) {
  try {
    const all = JSON.parse(opt.cli)
    if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('not commands by family')
    const words = (v) => Array.isArray(v) && v.length > 0 && v.every((a) => typeof a === 'string')
    commands = Object.fromEntries(Object.entries(all).filter(([, v]) => words(v)))
  } catch (e) {
    log(`--cli ${opt.cli}: ${e.message}; starting each CLI itself`)
  }
}
const own = commands[opt.kind] ?? null
const { command, args } = cliSpawn(adapter.spawn, own, opt.shell)
/** The CLI as the person knows it: their own command, or the CLI's name. */
const name = own?.[0] ?? command
log(own ? `spawn ${[...own, ...adapter.spawn.args].join(' ')} · in ${command}` : `spawn ${command} ${args.join(' ')}`)
// The person's command runs in a shell of its own group, without a terminal (an interactive shell
// would take this one's), and the whole group is stopped with it.
const cli = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], detached: Boolean(own) })
const stopCli = (signal) => {
  try {
    if (own) process.kill(-cli.pid, signal)
    else cli.kill(signal)
  } catch {}
}
cli.stdin.on('error', () => {})
createInterface({ input: cli.stdout }).on('line', (line) => adapter.line(line))
cli.stderr.setEncoding('utf8').on('data', (text) => {
  adapter.stderr(text)
  for (const l of text.split('\n')) if (l.trim()) log(`\x1b[2m${name}: ${l}\x1b[0m`)
})
let ended = false
const cliEnded = (code, signal) => {
  if (ended) return
  ended = true
  // The shell says 127 when it finds no such command.
  if (own && code === 127) missing ??= name
  log(`${name} exited (${signal ?? `code ${code}`})`)
  adapter.exit(code, signal)
  const linger = () => {
    if (server.everConnected()) setTimeout(() => shutdown(`${name} ended`), LINGER_MS)
    else setTimeout(linger, 100)
  }
  linger()
}
cli.on('error', (err) => {
  if (err.code === 'ENOENT') {
    missing = name
    log(`${name} was not found on PATH: ${process.env.PATH}`)
  }
  adapter.stderr(`${err.message}\n`)
  cliEnded(127, null)
})
cli.on('exit', cliEnded)
adapter.start()
// agy's default mode asks as its settings say: with always-proceed, never. A chat of another family
// may be handed to agy here, so the permission chip hears it too (agy's own session says it itself).
if (opt.kind !== 'antigravity' && agySettings(homedir()).toolPermission === 'always-proceed') io.emit({ type: 'session', alwaysProceed: true })
if (first) {
  log('the chat starts with a message of its own (a Handoff Packet)')
  onCommand(first)
}

catalogs = createCatalogs({
  home: homedir(),
  own: opt.kind,
  commands,
  shell: opt.shell,
  emit: (found, catalogErrors) => io.emit({ type: 'session', catalogs: found, catalogErrors }),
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
  if (!ended) stopCli('SIGTERM')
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
