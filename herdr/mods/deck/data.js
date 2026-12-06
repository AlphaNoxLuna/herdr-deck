// What the panels know about agents beyond Herdr's live model: their session logs (tokens,
// context, tools, prompts) and the accounts and limits on each machine. One store for every
// copy of the mod; each copy's timer takes the stalest due job, so a closed copy strands nothing.
import { exec, hc, agents, terminals, panes, window } from 'herdr'
import { CLAUDE_AWK, CODEX_AWK, parseClaudeSummary, parseCodexSummary, codexWindows } from './lib/usage.js'
import { USAGE_SH, ACCOUNT_SH, parseUsageOutput, parseAccountOutput } from './lib/collect.js'
import { machineOf } from './lib/format.js'
import { tr } from './ui.js'

// Kept on globalThis so it outlives a reload of this module, and set up on first use rather than
// at the top level: a broken save runs its top-level code but keeps the old build (AGENTS.md).
function store() {
  const s = (globalThis[Symbol.for('herdr.deck.data')] ??= {})
  s.usage ??= new Map() // address → { kind, at, cfg, size, file, name, fresh, summary, error, inflight }
  s.machines ??= new Map() // machine key → { at, accounts, error, inflight }
  s.procs ??= new Map() // address → { kind, at, pid, cwd }: the program in the terminal, from hc
  s.rev ??= 0
  return s
}

const JOB_TIMEOUT = 45_000
export const rev = () => store().rev
const bump = () => store().rev++
const key = (machine) => machine ?? ''

/** claude | codex | null, from the agent's report or its program. */
export function kindOf(a) {
  const app = a?.app
  const k = a?.program?.key
  if (app === 'claude-code' || k === 'claude') return 'claude'
  if (app === 'codex' || k === 'codex') return 'codex'
  return null
}

/** Every agent, with the facts the panels need: machine, folder, branch, parent, helpers. */
export function agentList() {
  const all = terminals()
  const byAddress = new Map(all.map((k) => [k.address, k]))
  const paneOf = new Map(panes().map((p) => [p.pane, p]))
  const listed = agents()
  const out = listed.map((a) => {
    const rec = byAddress.get(a.address)
    const pane = paneOf.get(a.pane)
    return {
      ...a,
      machine: machineOf(a.address),
      cwd: rec?.foreground?.cwd ?? pane?.cwd ?? rec?.cwd ?? null,
      branch: pane?.branch ?? null,
      pid: rec?.foreground?.pid ?? null,
      parent: rec?.parent ?? null,
      kind: kindOf(a),
      helper: false,
    }
  })
  const known = new Set(out.map((a) => a.address))
  // Helpers that don't report a status still belong under their parent.
  for (const k of all) {
    if (!k.parent || k.state !== 'live' || known.has(k.address)) continue
    out.push({
      address: k.address, pane: null, space: null, space_name: '', tab: null, tab_name: '',
      status: k.status === 'error' ? 'blocked' : k.status === 'done' ? 'idle' : (k.status ?? 'idle'),
      since: k.status_ms ?? null, app: k.report?.app ?? null, program: k.program, title: k.name || k.template || k.program?.name || k.address,
      pane_name: null, seq: 0, pinned: false, focused: false,
      machine: machineOf(k.address), cwd: k.foreground?.cwd ?? k.cwd ?? null, branch: null, pid: k.foreground?.pid ?? null,
      parent: k.parent, kind: kindOf(k), helper: true,
    })
  }
  for (const a of out) if (a.parent) a.helper = true
  return out
}

/** The agent's usage entry, if it was read for the kind of agent running now: a terminal can switch agents. */
function entryOf(a) {
  const e = store().usage.get(a.address)
  return e && e.kind === a.kind ? e : null
}
export const usageOf = (a) => entryOf(a)?.summary ?? null
export const usageEntry = (a) => entryOf(a)
export const machineInfo = (machine) => store().machines.get(key(machine)) ?? null

/** The Claude login an agent runs under: its config folder's account and heartbeat. */
export function claudeLogin(a) {
  const claude = machineInfo(a.machine)?.accounts?.claude ?? {}
  const cfg = entryOf(a)?.cfg
  return (cfg && claude[cfg]) ?? claude[''] ?? null
}

/** Tokens in context and the window: the log's last request, the model's window. */
export function contextOf(a) {
  const entry = entryOf(a)
  const s = entry?.summary
  const hb = a.kind === 'claude' ? claudeLogin(a)?.heartbeat : null
  if (!s) return entry?.fresh ? { used: 0, window: hb?.contextWindow || guessWindow(null), base: 0 } : null
  const window = s.contextWindow || (hb?.contextWindow && hb.model === s.model ? hb.contextWindow : null) || guessWindow(s.model)
  return { used: s.context, window, base: s.base ?? 0 }
}

function guessWindow(model) {
  if (!model) return 200_000
  if (/\[1m\]|opus-[45]|sonnet-[45]/.test(model)) return 1_000_000
  return 200_000
}

function due(entry, ttl, now) {
  if (entry?.inflight && now - entry.inflight < JOB_TIMEOUT) return false
  return !entry || now - entry.at >= ttl
}

/**
 * Starts at most one stale job (usage for one agent, or accounts for one machine) on this copy.
 * `focus`: the agent the person looks at, refreshed more often.
 */
export function pump(cx, focus) {
  if (window()?.visible === false) return
  const now = Date.now()
  const list = agentList().filter((a) => a.kind && a.cwd)
  let best = null
  for (const a of list) {
    const entry = entryOf(a)
    const ttl = a.address === focus ? 8_000 : a.status === 'working' ? 20_000 : 90_000
    if (!due(entry, ttl, now)) continue
    const age = entry ? now - entry.at - ttl : Infinity
    if (!best || age > best.age) best = { age, job: () => loadUsage(cx, a) }
  }
  const hosts = new Set(list.map((a) => key(a.machine)))
  for (const h of hosts) {
    const entry = store().machines.get(h)
    if (!due(entry, 60_000, now)) continue
    const age = entry ? now - entry.at - 60_000 : Infinity
    if (!best || age > best.age) best = { age, job: () => loadMachine(cx, h || null) }
  }
  best?.job()
}

function loadUsage(cx, a) {
  const prev = entryOf(a) ?? undefined
  const entry = { ...prev, kind: a.kind, inflight: Date.now() }
  store().usage.set(a.address, entry)
  const awk = a.kind === 'claude' ? CLAUDE_AWK : CODEX_AWK
  cx.spawn(async (cx) => {
    try {
      const proc = await program(a)
      const cwd = proc?.cwd || a.cwd
      const pid = proc?.pid ?? a.pid
      const r = await exec('sh', ['-c', USAGE_SH, 'deck', a.kind, cwd, pid ? String(pid) : '', prev?.size ? String(prev.size) : '', awk], { on: a.machine, timeout: 30_000 })
      const out = parseUsageOutput(r.stdout)
      const next = { kind: a.kind, at: Date.now(), inflight: 0, cfg: out.cfg ?? prev?.cfg ?? null, file: out.file, size: out.size, name: out.name, fresh: out.fresh, error: r.code === 0 ? null : r.stderr.trim() || `exit ${r.code}` }
      if (!out.file) next.summary = null
      else if (out.same && prev?.file === out.file) next.summary = prev.summary
      else next.summary = a.kind === 'claude' ? parseClaudeSummary(out.body) : parseCodexSummary(out.body)
      if (out.same && prev?.file !== out.file) next.size = 0 // a different file of the same size: read it next time
      store().usage.set(a.address, next)
    } catch (e) {
      store().usage.set(a.address, { ...prev, kind: a.kind, at: Date.now(), inflight: 0, error: String(e) })
    }
    bump()
    cx.notify()
  })
}

/** The terminal's foreground program (pid, folder): what `hc get` reports, kept a few minutes. */
async function program(a) {
  const known = store().procs.get(a.address)
  if (known && known.kind === a.kind && Date.now() - known.at < 300_000) return known
  try {
    const r = await hc(['get', a.address, '--json'])
    const fg = JSON.parse(r.stdout).foreground ?? null
    const next = { kind: a.kind, at: Date.now(), pid: fg?.pid ?? null, cwd: fg?.cwd ?? null }
    store().procs.set(a.address, next)
    return next
  } catch {
    return null
  }
}

function loadMachine(cx, machine) {
  const h = key(machine)
  const prev = store().machines.get(h)
  store().machines.set(h, { ...prev, inflight: Date.now() })
  // Every Claude config folder in use there (CLAUDE_CONFIG_DIR), and the default one.
  const cfgs = new Set([''])
  for (const a of agentList()) if (a.kind === 'claude' && key(a.machine) === h && entryOf(a)?.cfg) cfgs.add(entryOf(a).cfg)
  cx.spawn(async (cx) => {
    try {
      const r = await exec('sh', ['-c', ACCOUNT_SH, 'deck', ...cfgs], { on: machine, timeout: 20_000 })
      store().machines.set(h, { at: Date.now(), inflight: 0, accounts: parseAccountOutput(r.stdout), error: null })
    } catch (e) {
      store().machines.set(h, { ...prev, at: Date.now(), inflight: 0, error: String(e) })
    }
    bump()
    cx.notify()
  })
}

const sum = (xs) => xs.reduce((n, x) => n + x, 0)

/**
 * Logins across machines, each counted once: Claude by account id, Codex by account id or,
 * with an API key, per machine. Windows come from the freshest report; the split by machine
 * is an estimate from each machine's agents' recent tokens.
 */
export function accounts() {
  const list = agentList().filter((a) => a.kind)
  const byId = new Map()
  for (const a of list) {
    const info = machineInfo(a.machine)?.accounts
    let id
    let acc
    if (a.kind === 'claude') {
      const login = claudeLogin(a)
      const c = login?.account
      const cfg = entryOf(a)?.cfg ?? ''
      id = c?.accountUuid ? `claude:${c.accountUuid}` : `claude:${login?.apiKey ? 'key' : '?'}@${key(a.machine)}:${cfg}`
      acc = {
        id, program: a.program, provider: 'Anthropic', product: 'Claude Code',
        kind: c?.accountUuid ? 'subscription' : login?.apiKey ? 'api' : 'unknown',
        plan: c?.planDisplayName ?? (login?.apiKey ? tr('API key') : null),
        identity: c?.emailAddress ?? c?.organizationName ?? (login?.apiKey ? `${a.machine ?? tr('this computer')} · ${cfg.replace(/^.*\//, '') || '.claude'}` : null),
      }
    } else {
      const x = info?.codex
      // No auth.json once the machine is read: a key from the environment.
      const api = Boolean(info) && (!x || x.authMode === 'apikey' || x.authMode === 'api_key')
      id = !info ? `codex:?@${key(a.machine)}` : api ? `codex:key@${key(a.machine)}` : `codex:${x.accountId ?? `@${key(a.machine)}`}`
      acc = {
        id, program: a.program, provider: 'OpenAI', product: 'Codex',
        kind: !info ? 'unknown' : api ? 'api' : 'subscription',
        plan: !info ? null : api ? tr('API key') : 'ChatGPT',
        identity: api ? (a.machine ?? tr('this computer')) : null,
      }
    }
    if (!byId.has(id)) byId.set(id, { ...acc, agents: [], machines: [], windows: [], windowsAt: 0 })
    const entry = byId.get(id)
    entry.agents.push(a)
    if (!entry.machines.includes(a.machine)) entry.machines.push(a.machine)
    if (a.kind === 'claude') {
      const hb = claudeLogin(a)?.heartbeat
      if (hb && hb.at >= entry.windowsAt && hb.windows.length) { entry.windows = hb.windows; entry.windowsAt = hb.at }
    } else {
      const s = usageOf(a)
      if (s?.rateLimits && s.lastAt >= entry.windowsAt) { entry.windows = codexWindows(s.rateLimits); entry.windowsAt = s.lastAt }
    }
  }
  for (const acc of byId.values()) {
    const recent = new Map()
    for (const a of acc.agents) {
      const s = usageOf(a)
      recent.set(key(a.machine), (recent.get(key(a.machine)) ?? 0) + (s ? sum(s.activity.slice(-30)) : 0))
    }
    const total = sum([...recent.values()])
    acc.split = acc.machines.map((m) => ({ machine: m, share: total ? (recent.get(key(m)) ?? 0) / total : 1 / acc.machines.length }))
    acc.tokens = acc.agents.reduce((t, a) => {
      const s = usageOf(a)
      if (s) for (const k of Object.keys(t)) t[k] += s.tokens[k] ?? 0
      return t
    }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
    acc.recent = total
  }
  return [...byId.values()]
}
