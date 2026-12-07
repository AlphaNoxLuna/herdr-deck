// What the panels know about agents beyond Herdr's live model: their session logs (tokens,
// context, tools, prompts) and the accounts and limits on each machine. One store for every
// copy of the mod; each copy's timer takes the stalest due job, so a closed copy strands nothing.
import { exec, hc, agents, terminals, panes, window } from 'herdr'
import {
  CLAUDE_AWK, CODEX_AWK, ANTIGRAVITY_AWK,
  parseClaudeSummary, parseCodexSummary, parseAntigravitySummary,
  codexWindows, parseAntigravityUsage, mergeAntigravityWindows,
} from './lib/usage.js'
import {
  USAGE_SH, ACCOUNT_SH, CLAUDE_STATUSLINE_SH, READ_CLAUDE_SETTINGS_SH, INSTALL_CLAUDE_STATUSLINE_SH,
  parseUsageOutput, parseAccountOutput, parseClaudeSettingsOutput, patchClaudeSettings,
} from './lib/collect.js'
import { machineOf } from './lib/format.js'
import { resolveEntryProtocol } from './lib/entries.js'
import { agentEntriesConfig, tr } from './ui.js'

// Kept on globalThis so it outlives a reload of this module, and set up on first use rather than
// at the top level: a broken save runs its top-level code but keeps the old build (AGENTS.md).
function store() {
  const s = (globalThis[Symbol.for('herdr.deck.data')] ??= {})
  s.usage ??= new Map() // address → { kind, at, cfg, heartbeat, size, file, name, fresh, summary, error, inflight }
  s.machines ??= new Map() // machine key → { at, accounts, error, inflight }
  s.agQuota ??= new Map() // machine key → { at, windows, error, inflight }
  s.claudeSetup ??= new Map() // `${machineKey}:${cfg}` → { inflight, error }
  s.procs ??= new Map() // address → { kind, at, pid, cwd }: the program in the terminal, from hc
  s.rev ??= 0
  return s
}

const JOB_TIMEOUT = 45_000
const AGY_QUOTA_TTL = 300_000
export const rev = () => store().rev
const bump = () => store().rev++
const key = (machine) => machine ?? ''
const normModel = (m) => String(m ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/** claude | codex | antigravity | null, from the agent's report, program, or configured custom protocol. */
export function kindOf(a, machine = null, argv = null) {
  const app = a?.app
  const k = a?.program?.key
  if (app === 'claude-code' || k === 'claude') return 'claude'
  if (app === 'codex' || k === 'codex') return 'codex'
  if (app === 'antigravity' || k === 'antigravity' || k === 'agy') return 'antigravity'
  return resolveEntryProtocol(machine, argv, agentEntriesConfig())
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
    const machine = machineOf(a.address)
    const argv = Array.isArray(rec?.argv) ? rec.argv : null
    return {
      ...a,
      machine,
      argv,
      cwd: rec?.foreground?.cwd ?? pane?.cwd ?? rec?.cwd ?? null,
      branch: pane?.branch ?? null,
      pid: rec?.foreground?.pid ?? null,
      parent: rec?.parent ?? null,
      kind: kindOf(a, machine, argv),
      helper: false,
    }
  })
  const known = new Set(out.map((a) => a.address))
  // Helpers that don't report a status still belong under their parent.
  for (const k of all) {
    if (!k.parent || k.state !== 'live' || known.has(k.address)) continue
    const machine = machineOf(k.address)
    const argv = Array.isArray(k.argv) ? k.argv : null
    out.push({
      address: k.address, pane: null, space: null, space_name: '', tab: null, tab_name: '',
      status: k.status === 'error' ? 'blocked' : k.status === 'done' ? 'idle' : (k.status ?? 'idle'),
      since: k.status_ms ?? null, app: k.report?.app ?? null, program: k.program, title: k.name || k.template || k.program?.name || k.address,
      pane_name: null, seq: 0, pinned: false, focused: false,
      machine, argv, cwd: k.foreground?.cwd ?? k.cwd ?? null, branch: null, pid: k.foreground?.pid ?? null,
      parent: k.parent, kind: kindOf(k, machine, argv), helper: true,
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

/** The Claude config folder path for an agent ("" for default ~/.claude). */
export const claudeConfigOf = (a) => entryOf(a)?.cfg ?? ''

/** Live install state for Deck's Claude statusLine collector on a machine + config folder. */
export const claudeSetupState = (machine, cfg = '') => store().claudeSetup.get(`${key(machine)}:${cfg ?? ''}`) ?? null

/** Installs Deck's own statusLine collector for Claude Code on a machine, keeping any prior command. */
export function enableClaudeStatusLine(cx, machine, cfg = '') {
  const setupKey = `${key(machine)}:${cfg ?? ''}`
  const prev = store().claudeSetup.get(setupKey)
  if (prev?.inflight && Date.now() - prev.inflight < JOB_TIMEOUT) return
  store().claudeSetup.set(setupKey, { inflight: Date.now(), error: null })
  bump()
  cx.notify()
  cx.spawn(async (cx) => {
    let error = null
    try {
      const rd = await exec('sh', ['-c', READ_CLAUDE_SETTINGS_SH, 'deck', cfg ?? ''], { on: machine, timeout: 15_000 })
      if (rd.code !== 0) {
        error = rd.stderr.trim() || `exit ${rd.code}`
      } else {
        const { dir, raw } = parseClaudeSettingsOutput(rd.stdout)
        if (!dir) {
          error = tr('Could not locate Claude settings folder.')
        } else {
          const patched = patchClaudeSettings(raw, `${dir}/deck-statusline.sh`)
          if (patched.error) {
            error = tr('settings.json has invalid JSON; fix it first.')
          } else {
            const prevMode = patched.alreadyInstalled ? 'keep' : patched.prevCommand ? 'set' : 'clear'
            const wr = await exec(
              'sh',
              ['-c', INSTALL_CLAUDE_STATUSLINE_SH, 'deck', dir, CLAUDE_STATUSLINE_SH, patched.settingsJson, prevMode, patched.prevCommand ?? ''],
              { on: machine, timeout: 15_000 },
            )
            if (wr.code !== 0) error = wr.stderr.trim() || `exit ${wr.code}`
          }
        }
      }
    } catch (e) {
      error = String(e)
    }
    store().claudeSetup.set(setupKey, { inflight: 0, error })
    if (!error) loadMachine(cx, machine ?? null)
    bump()
    cx.notify()
  })
}

/** The Antigravity login info on the agent's machine. */
export function antigravityLogin(a) {
  return machineInfo(a.machine)?.accounts?.antigravity ?? null
}

function agyConversationId(file) {
  const m = String(file ?? '').match(/\/brain\/([^/]+)\//)
  return m ? m[1] : null
}

/** The freshest statusLine heartbeat for this specific Antigravity conversation, if any. */
export function antigravityHeartbeat(a) {
  const entry = entryOf(a)
  if (entry?.heartbeat) return entry.heartbeat
  const gb = antigravityLogin(a)?.heartbeat ?? null
  if (!gb) return null
  const cid = agyConversationId(entry?.file)
  if (cid && gb.sessionId && gb.sessionId === cid) return gb
  if (entry?.fresh && !gb.sessionId) return gb
  return null
}

/** Tokens in context and the window: the log's last request, the model's window. */
export function contextOf(a) {
  const entry = entryOf(a)
  const s = entry?.summary
  if (a.kind === 'antigravity') {
    const hb = antigravityHeartbeat(a)
    const gb = antigravityLogin(a)?.heartbeat ?? null
    const gbWindow = gb?.contextWindow && (!s?.model || !gb.model || normModel(gb.model) === normModel(s.model)) ? gb.contextWindow : null
    if (!s) {
      if (hb?.usedTokens > 0 && hb.contextWindow) return { used: hb.usedTokens, window: hb.contextWindow, base: 0 }
      if (entry?.fresh) return { used: 0, window: hb?.contextWindow || gbWindow || guessWindow(hb?.model || gb?.model, 'antigravity'), base: 0 }
      return null
    }
    const window = s.contextWindow || hb?.contextWindow || gbWindow || guessWindow(s.model || hb?.model, 'antigravity')
    return { used: s.context || hb?.usedTokens || 0, window, base: s.base ?? 0 }
  }
  const login = a.kind === 'claude' ? claudeLogin(a) : null
  const hb = login?.heartbeat ?? null
  if (!s) {
    const window = hb?.contextWindow || guessWindow(hb?.model, a.kind)
    return entry?.fresh ? { used: 0, window, base: 0, compactAt: null } : null
  }
  const sid = entry?.file ? entry.file.replace(/^.*\//, '').replace(/\.jsonl$/, '') : null
  const hbWindow = hb?.contextWindow && ((sid && hb.sessionId === sid) || hb.model === s.model) ? hb.contextWindow : null
  const catalogWindow = login?.modelWindows?.[s.model] ?? null
  const window = s.contextWindow || hbWindow || catalogWindow || guessWindow(s.model, a.kind)
  const rawCompact = login?.autoCompact?.models?.[s.model] ?? login?.autoCompact?.default ?? null
  const compactAt = rawCompact && rawCompact > 0 ? Math.min(window, rawCompact) : null
  return { used: s.context, window, base: s.base ?? 0, compactAt }
}

function guessWindow(model, kind = null) {
  if (!model) return kind === 'antigravity' ? 1_048_576 : 200_000
  if (/gemini-[34]|gemini-pro-orchestrator/i.test(model)) return 1_048_576
  if (/\[1m\]|opus-[45]|sonnet-[45]|fable-5|haiku-5|claude-(?:opus|sonnet|fable|haiku)-5/i.test(model)) return 1_000_000
  return kind === 'antigravity' ? 1_048_576 : 200_000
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
  const agHosts = new Set(list.filter((a) => a.kind === 'antigravity').map((a) => key(a.machine)))
  for (const h of agHosts) {
    const mach = store().machines.get(h)
    // Wait until machine info has been read once so a fresh statusLine heartbeat avoids the slow CLI call.
    if (!mach || mach.inflight) continue
    const hb = mach.accounts?.antigravity?.heartbeat
    const hasFullHb = Boolean(hb && hb.windows.length >= 4 && now - hb.at < AGY_QUOTA_TTL)
    if (hasFullHb) continue
    const q = store().agQuota.get(h)
    if (!due(q, AGY_QUOTA_TTL, now)) continue
    const age = q ? now - q.at - AGY_QUOTA_TTL : Infinity
    if (!best || age > best.age) best = { age, job: () => loadAntigravityQuota(cx, h || null) }
  }
  best?.job()
}

function loadUsage(cx, a) {
  const prev = entryOf(a) ?? undefined
  const entry = { ...prev, kind: a.kind, inflight: Date.now() }
  store().usage.set(a.address, entry)
  const awk = a.kind === 'claude' ? CLAUDE_AWK : a.kind === 'codex' ? CODEX_AWK : ANTIGRAVITY_AWK
  cx.spawn(async (cx) => {
    try {
      const proc = await program(a)
      const cwd = proc?.cwd || a.cwd
      const pid = proc?.pid ?? a.pid
      const r = await exec('sh', ['-c', USAGE_SH, 'deck', a.kind, cwd, pid ? String(pid) : '', prev?.size ? String(prev.size) : '', awk], { on: a.machine, timeout: 30_000 })
      const out = parseUsageOutput(r.stdout)
      const hb = out.heartbeat ?? prev?.heartbeat ?? null
      const next = {
        kind: a.kind, at: Date.now(), inflight: 0,
        cfg: out.cfg ?? prev?.cfg ?? null,
        heartbeat: hb,
        file: out.file, size: out.size, name: out.name || hb?.title || null, fresh: out.fresh,
        error: r.code === 0 ? null : r.stderr.trim() || `exit ${r.code}`,
      }
      if (!out.file) next.summary = null
      else if (out.same && prev?.file === out.file) next.summary = prev.summary
      else next.summary = a.kind === 'claude' ? parseClaudeSummary(out.body) : a.kind === 'codex' ? parseCodexSummary(out.body) : parseAntigravitySummary(out.body)
      if (out.same && prev?.file !== out.file) next.size = 0 // a different file of the same size: read it next time
      store().usage.set(a.address, next)
    } catch (e) {
      store().usage.set(a.address, { ...prev, kind: a.kind, at: Date.now(), inflight: 0, error: String(e) })
    }
    bump()
    cx.notify()
  })
}

function loadAntigravityQuota(cx, machine) {
  const h = key(machine)
  const prev = store().agQuota.get(h)
  store().agQuota.set(h, { ...prev, inflight: Date.now() })
  cx.spawn(async (cx) => {
    try {
      const r = await exec('agy', ['usage', '--json'], { on: machine, timeout: 35_000 })
      const parsed = r.code === 0 ? parseAntigravityUsage(r.stdout) : null
      store().agQuota.set(h, {
        at: Date.now(),
        inflight: 0,
        windows: parsed?.windows ?? prev?.windows ?? [],
        error: parsed ? null : r.stderr.trim() || `exit ${r.code}`,
      })
    } catch (e) {
      store().agQuota.set(h, { ...prev, at: Date.now(), inflight: 0, windows: prev?.windows ?? [], error: String(e) })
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
    } else if (a.kind === 'antigravity') {
      const ag = info?.antigravity
      const hb = antigravityHeartbeat(a) ?? ag?.heartbeat ?? null
      const email = hb?.email || ag?.email || null
      const api = ag?.modelProvider === 'gemini'
      const plan = hb?.planTier || (api ? tr('API key') : ag?.gcpProject ? 'GCP' : ag?.authMethod === 'consumer' ? 'Google' : null)
      id = !info ? `antigravity:?@${key(a.machine)}` : api ? `antigravity:key@${key(a.machine)}` : email ? `antigravity:${email}` : `antigravity:@${key(a.machine)}`
      acc = {
        id, program: a.program, provider: 'Google', product: 'Antigravity',
        kind: !info ? 'unknown' : api ? 'api' : 'subscription',
        plan,
        identity: email ?? ag?.gcpProject ?? (api ? (a.machine ?? tr('this computer')) : null),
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
    if (!byId.has(id)) byId.set(id, { ...acc, agents: [], machines: [], windows: [], windowsAt: 0, agSources: [] })
    const entry = byId.get(id)
    entry.agents.push(a)
    if (!entry.machines.includes(a.machine)) entry.machines.push(a.machine)
    if (a.kind === 'claude') {
      const hb = claudeLogin(a)?.heartbeat
      if (hb && hb.at >= entry.windowsAt && hb.windows.length) { entry.windows = hb.windows; entry.windowsAt = hb.at }
    } else if (a.kind === 'antigravity') {
      const shb = entryOf(a)?.heartbeat
      const mhb = info?.antigravity?.heartbeat
      const q = store().agQuota.get(key(a.machine))
      if (shb?.windows?.length) entry.agSources.push({ at: shb.at, windows: shb.windows })
      if (mhb?.windows?.length) entry.agSources.push({ at: mhb.at, windows: mhb.windows })
      if (q?.windows?.length) entry.agSources.push({ at: q.at, windows: q.windows })
    } else {
      const s = usageOf(a)
      if (s?.rateLimits && s.lastAt >= entry.windowsAt) { entry.windows = codexWindows(s.rateLimits); entry.windowsAt = s.lastAt }
    }
  }
  for (const acc of byId.values()) {
    if (acc.agSources.length) acc.windows = mergeAntigravityWindows(acc.agSources)
    delete acc.agSources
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
