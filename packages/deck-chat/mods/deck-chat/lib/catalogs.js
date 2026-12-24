// The other agent families' models, for the model picker's cross-family switch (lib/models.js): each
// bridge asks the other families' CLIs on its own machine, without opening a session, and keeps what
// they said in ~/.cache/herdr-deck/chat/models.json, so the bridges after it know at once. The pane
// hears them in the session's `catalogs` (lib/protocol.js). A family Deck's settings give a command of
// the person's own (`tclaude`) is asked through it, as its agents start. Runs in the bridge under Node.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import { claudeModels } from './claude.js'
import { codexModels } from './codextools.js'
import { cliSpawn } from './host.js'

/** Where the lists are kept, from the machine's home. */
export const CATALOG_FILE = '.cache/herdr-deck/chat/models.json'
/** How long a family's list stands before it is asked again; a CLI found missing, much less. */
export const FRESH_MS = 12 * 3_600_000
export const MISSING_MS = 10 * 60_000
/** The bridge asks only once its own agent had a moment to start; a family that failed is asked once more. */
const DELAY_MS = 2000
const RETRY_MS = 15_000
/** How long a CLI may take to list its models (`agy models` takes about 12 s). */
const PROBE_MS = 40_000
/** Keep only the tail of a failing CLI's stderr so a chatty failure stays bounded. */
const STDERR_LIMIT = 4096
const PROGRESS_BANNER = 'Fetching available models...'

const KINDS = ['claude', 'codex', 'antigravity']

/** Last meaningful line from stderr or stdout, skipping progress banners and a leading "Error:". */
function errorLine(...sources) {
  for (const text of sources) {
    const lines = String(text ?? '').split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => l && l !== PROGRESS_BANNER)
      .map((l) => l.replace(/^Error:\s*/, '').trim())
      .filter(Boolean)
    if (lines.length) return lines.at(-1)
  }
  return ''
}

/**
 * `claude -p` only to answer list_models: nothing of the session is saved, and the person's hooks and MCP
 * servers don't start for it.
 */
export const CLAUDE_PROBE_ARGS = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}',
]

/** Thinking levels in the order the effort picker lists them (lib/agy.js lists a session's the same way). */
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * What `agy models` prints ("<id>\t<name>" a line) as the picker's models: one a family, with the levels
 * it lists a `<family>-<level>` id for, as lib/agy.js reads a session's configOptions. An id that ends
 * in no level is a family of its own.
 */
export function agyCatalog(stdout) {
  const families = new Map()
  for (const line of String(stdout ?? '').split('\n')) {
    const m = /^([a-z][a-z0-9._-]*)\t(.+)$/.exec(line.trim())
    if (!m) continue
    const [, id, name] = m
    const level = LEVELS.find((l) => id.endsWith(`-${l}`))
    const family = level ? id.slice(0, -level.length - 1) : id
    const f = families.get(family) ?? { id: family, name: level ? name.replace(/\s*\([^)]*\)\s*$/, '') : name, levels: new Set() }
    if (level) f.levels.add(level)
    else f.name = name
    families.set(family, f)
  }
  return [...families.values()].map((f) => ({ id: f.id, name: f.name, efforts: LEVELS.filter((l) => f.levels.has(l)) }))
}

/** Stops a CLI being asked: with the shell it runs in, when it runs in one (a group of its own). */
function stop(child) {
  try {
    if (child.group) process.kill(-child.pid, 'SIGTERM')
    else child.kill('SIGTERM')
  } catch {}
}

/**
 * Asks family `kind`'s CLI for its models: resolves with them ({ id, name, efforts } as lib/models.js
 * has them), with null when the CLI isn't on the machine, or rejects. own: the person's command for
 * the family, run in their login shell `shell` (lib/host.js cliSpawn). run: spawn, for tests.
 */
export function probe(kind, { run = spawn, cwd, timeout = PROBE_MS, own = null, shell } = {}) {
  const how = PROBES[kind]
  const name = own?.[0] ?? how.command
  const { command, args } = cliSpawn(how, own, shell)
  return new Promise((resolve, reject) => {
    const child = run(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: Boolean(own?.length) })
    child.group = Boolean(own?.length)
    let errOut = ''
    child.stderr?.setEncoding('utf8').on('data', (d) => {
      errOut += d
      if (errOut.length > STDERR_LIMIT) errOut = errOut.slice(-STDERR_LIMIT)
    })
    let done = false
    const end = (fn, value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.stdin.end()
      if (child.exitCode === null && child.signalCode === null && child.pid) stop(child)
      fn(value)
    }
    const timer = setTimeout(() => end(reject, new Error(`${name} didn’t list its models in ${Math.round(timeout / 1000)} s`)), timeout)
    child.stdin.on('error', () => {})
    child.on('error', (err) => end(err.code === 'ENOENT' ? resolve : reject, err.code === 'ENOENT' ? null : err))
    // The shell says 127 when it finds no such command: the family isn't there, as with ENOENT.
    if (child.group) child.on('close', (code) => { if (code === 127) end(resolve, null) })
    how.talk(child, (models) => end(resolve, models), (err) => end(reject, err), () => errOut, name)
  })
}

/** Writes one JSON line to a CLI. */
const say = (child, obj) => child.stdin.write(JSON.stringify(obj) + '\n')
/** Calls `fn` with every JSON line the CLI prints. */
const lines = (child, fn) => createInterface({ input: child.stdout }).on('line', (line) => {
  let m
  try {
    m = JSON.parse(line)
  } catch {
    return
  }
  fn(m)
})

const PROBES = {
  claude: {
    command: 'claude',
    args: CLAUDE_PROBE_ARGS,
    talk(child, ok, fail, stderr, name) {
      say(child, { type: 'control_request', request_id: 'models', request: { subtype: 'list_models' } })
      lines(child, (m) => {
        if (m.type !== 'control_response' || m.response?.request_id !== 'models') return
        if (m.response.subtype === 'error') fail(new Error(m.response.error ?? 'list_models failed'))
        else ok(claudeModels(m.response.response?.models))
      })
      child.on('close', (code) => fail(new Error(errorLine(stderr()) || `${name} exited (${code})`)))
    },
  },
  // app-server lists its models without a thread.
  codex: {
    command: 'codex',
    args: ['app-server'],
    talk(child, ok, fail, stderr, name) {
      const all = []
      let id = 0
      const list = (cursor) => say(child, { id: ++id, method: 'model/list', params: { limit: 100, ...(cursor ? { cursor } : {}) } })
      say(child, { id: ++id, method: 'initialize', params: { clientInfo: { name: 'deck_chat', title: 'Deck Chat', version: '1' }, capabilities: { experimentalApi: true } } })
      lines(child, (m) => {
        if (m.id !== id) return
        if (m.error) return fail(new Error(m.error.message ?? 'error'))
        if (id === 1) {
          say(child, { method: 'initialized' })
          return list(null)
        }
        all.push(...(m.result?.data ?? []))
        if (m.result?.nextCursor && all.length < 1000) list(m.result.nextCursor)
        else ok(codexModels(all).map(({ id, name, efforts }) => ({ id, name, efforts })))
      })
      child.on('close', (code) => fail(new Error(errorLine(stderr()) || `${name} exited (${code})`)))
    },
  },
  // `agy acp` knows its models only in a session, which it would keep; `agy models` lists them and ends.
  antigravity: {
    command: 'agy',
    args: ['models'],
    talk(child, ok, fail, stderr) {
      let out = ''
      child.stdout.setEncoding('utf8').on('data', (d) => { out += d })
      child.on('close', (code) => {
        const models = agyCatalog(out)
        if (models.length) ok(models)
        else fail(new Error(errorLine(stderr(), out) || `agy models listed none (${code})`))
      })
    },
  },
}

/** Whether a kept list still stands at `now`. Empty arrays are never treated as fresh. */
const fresh = (entry, now) => {
  if (!entry || typeof entry.at !== 'number') return false
  if (entry.models === null) return now - entry.at < MISSING_MS
  return Array.isArray(entry.models) && entry.models.length > 0 && now - entry.at < FRESH_MS
}

function readCache(file) {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'))
    return c && typeof c === 'object' ? c : {}
  } catch {
    return {}
  }
}

/**
 * The other families' models for a bridge whose agent is of family `own`, on the machine whose home is
 * `home`. emit(catalogs, errors): every time it knows more, { [kind]: models | null } and why failed
 * probes failed ({ [kind]: message }). Their kept lists come at once; the rest are asked for after
 * `delay`. own(models): the agent's own models, kept for the others. refresh(kind?): adopt a fresh list
 * from the cache or probe again immediately. stop(): the bridge is ending. commands: the person's own
 * command per family ({ [kind]: argv }), run in their login shell `shell`.
 */
export function createCatalogs({ home, own, emit, log = () => {}, run = spawn, now = Date.now, delay = DELAY_MS, retry = RETRY_MS, commands = {}, shell }) {
  const file = join(home, CATALOG_FILE)
  const known = {}
  const errors = {}
  const probing = new Set()
  const timers = new Set()
  /** The CLIs being asked now, stopped with the bridge. */
  const children = new Set()
  let stopped = false
  const track = (command, args, opts) => {
    const child = run(command, args, opts)
    children.add(child)
    child.on('exit', () => children.delete(child))
    child.on('error', () => children.delete(child))
    return child
  }

  const later = (ms, fn) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (!stopped) fn()
    }, ms)
    t.unref?.()
    timers.add(t)
  }

  /** Keeps family `kind`'s list in the file; another bridge may have written since, so it is read again. */
  function keep(kind, models) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify({ ...readCache(file), [kind]: { at: now(), models } }), { mode: 0o600 })
      renameSync(tmp, file)
    } catch (e) {
      log(`can't keep the model lists in ${file}: ${e.message}`)
    }
  }

  function look(kind, tries) {
    probing.add(kind)
    probe(kind, { run: track, cwd: home, own: commands[kind] ?? null, shell }).then((models) => {
      probing.delete(kind)
      if (stopped) return
      log(models ? `${kind} lists ${models.length} models` : `${kind} isn't installed here`)
      delete errors[kind]
      known[kind] = models
      if (models === null || models.length) keep(kind, models)
      emit({ ...known }, { ...errors })
    }, (err) => {
      if (stopped) {
        probing.delete(kind)
        return
      }
      log(`couldn't list ${kind}'s models: ${err.message}`)
      if (tries < 1) return later(retry, () => look(kind, tries + 1))
      probing.delete(kind)
      known[kind] = []
      errors[kind] = err.message
      emit({ ...known }, { ...errors })
    })
  }

  const cache = readCache(file)
  for (const kind of KINDS) if (kind !== own && fresh(cache[kind], now())) known[kind] = cache[kind].models
  if (Object.keys(known).length) emit({ ...known }, { ...errors })
  const ask = KINDS.filter((kind) => kind !== own && !(kind in known))
  if (ask.length) later(delay, () => ask.forEach((kind) => { if (!(kind in known) && !probing.has(kind)) look(kind, 0) }))

  return {
    own(models) {
      if (Array.isArray(models) && models.length) keep(own, models)
    },
    refresh(kind) {
      if (stopped) return
      const list = kind === undefined
        ? KINDS.filter((k) => k !== own && !probing.has(k) && (!Array.isArray(known[k]) || !known[k].length))
        : KINDS.includes(kind) && kind !== own && !probing.has(kind) ? [kind] : []
      if (!list.length) return
      const latest = readCache(file)
      const toProbe = []
      for (const k of list) {
        if (fresh(latest[k], now()) && Array.isArray(latest[k].models) && latest[k].models.length) {
          known[k] = latest[k].models
          delete errors[k]
        } else {
          delete known[k]
          delete errors[k]
          toProbe.push(k)
        }
      }
      emit({ ...known }, { ...errors })
      for (const k of toProbe) look(k, 1)
    },
    stop() {
      stopped = true
      probing.clear()
      for (const t of timers) clearTimeout(t)
      timers.clear()
      for (const child of children) stop(child)
    },
  }
}
