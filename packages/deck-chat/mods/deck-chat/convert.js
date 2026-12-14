// Switching a running agent between its terminal UI (CLI Mode) and a chat (Chat Mode) when Deck
// settings pick the other mode for its kind (Deck's modes.js decides when): the agent's process ends,
// and the other mode resumes the same session in the same tab. Deck opens this mod as an overlay with
// props.convert for an agent in its terminal UI (toChat); a chat pane switches itself back (toCli).
import { exec, hc, panes, spaces, terminals, run, shared, setShared, notify } from 'herdr'
import { tr } from './ui.js'
import { placeBridge, noNode, stayOnCli, newChat } from './launch.js'
import { continueChat, refusal } from './resume.js'
import { TAKEOVER_SH, parseTakeover } from './lib/takeover.js'
import { KILL_SH, othersHolding } from './lib/convert.js'
import { hcRunArgs, cliArgv, resumeArgv, cliHostArgv } from './lib/host.js'
import { probeScript, parseProbe } from './lib/remote.js'
import { STAY_KEY, CONVERTING_KEY, stayKey } from './lib/modes.js'
import { NAMES } from './lib/models.js'

const said = (r) => r?.stderr?.trim() || r?.stdout?.trim() || ''

/** Session `session`'s file and who has it open, on `machine` (lib/takeover.js). */
async function lookup(kind, session, cfg, machine) {
  const r = await exec('sh', ['-c', TAKEOVER_SH, 'deck-chat', kind, session, cfg ?? ''], { on: machine, timeout: 30_000 })
  if (r.code !== 0) throw new Error(said(r) || `exit ${r.code}`)
  return parseTakeover(r.stdout)
}

/** Keeps agent `kind` (by its session, else its machine) in CLI Mode until Deck settings pick again. */
function keepOnCli(kind, { session = null, machine = null }, why) {
  setShared(STAY_KEY, { ...(shared(STAY_KEY) ?? {}), [stayKey(kind, { session, machine })]: { at: Date.now(), why } })
}

/** The pane that wasn't among `before` (pane ids) once it shows, or null. */
async function newPane(cx, before) {
  const had = new Set(before)
  for (let i = 0; i < 150; i++) {
    const p = panes().find((x) => !had.has(x.pane))
    if (p) return p.pane
    await cx.sleep(20)
  }
  return null
}

/**
 * Starts agent `kind` in its terminal UI in tab `tab` of space `space` on `machine`, in folder
 * `cwd`, going on with `session` (null: a new one), the way Deck's menu starts it: the command Deck's
 * settings give it there, in the person's login shell. Resolves its pane once it shows, or null.
 */
export async function startCli(cx, { kind, session, machine, space, tab, cwd }) {
  const found = parseProbe((await exec('sh', ['-c', probeScript(), 'deck-chat', '', ''], { on: machine, timeout: 30_000 })).stdout)
  const known = shared('new-menu.agents')?.[machine ?? '']
  const argv = cliHostArgv(found.shell, [...cliArgv(kind, machine, shared('deck.agentEntries'), known), ...resumeArgv(kind, session)])
  const r = await hc(hcRunArgs({ space, tab, cwd: cwd || found.home, argv, machine }))
  let terminal = null
  try {
    terminal = JSON.parse(r.stdout).address
  } catch {}
  if (r.code !== 0 || !terminal) throw new Error(said(r) || tr('The agent’s terminal didn’t show up in the tab.'))
  for (let i = 0; i < 150; i++) {
    const pane = panes().find((p) => p.terminal === terminal)?.pane
    if (pane) return pane
    await cx.sleep(20)
  }
  return null
}

/**
 * An agent in its terminal UI goes on in a chat. c: { terminal, pane, kind, session (null: it has
 * none yet), cfg, cwd, space, tab, machine, focus (its pane has the keyboard) }, from Deck.
 * Where Chat Mode can't run (no Node 22) or something else has the session open, nothing is ended
 * and the agent stays in CLI Mode. If the chat doesn't start after the agent ended, the agent starts
 * again in its terminal UI, with its session, where it was.
 */
export async function toChat(cx, c) {
  const agent = NAMES[c.kind] ?? c.kind
  const failed = (body, terminal = null) => notify({
    title: tr('Couldn’t switch {agent} to chat', { agent }), body, level: 'error',
    ...(terminal ? { action: { name: 'pane.focus', args: { terminal } } } : {}),
  })
  let ended = false
  let keeper = null
  let session = null
  try {
    const where = await placeBridge(c.machine, `c-${Date.now().toString(36)}`)
    if (!where.bridge) {
      stayOnCli(c.kind, c.machine)
      return notify({ title: tr('{agent} stays in its terminal (CLI Mode)', { agent }), body: noNode(where.found, c.machine), level: 'warning' })
    }
    const g = JSON.parse((await hc(['get', c.terminal, '--json'])).stdout)
    const pid = g.foreground?.pid ?? null
    if (!pid) throw new Error(tr('The agent’s process wasn’t found.'))
    // A session without a file yet (nothing said so far) starts afresh in the chat.
    const t = c.session ? await lookup(c.kind, c.session, c.cfg, c.machine) : null
    session = t?.file ? c.session : null
    const others = othersHolding(t?.holders, pid)
    if (session && others.length) {
      keepOnCli(c.kind, { session }, 'held')
      const why = await refusal({ by: 'process', holders: others }, c.machine)
      return failed(why.error, why.terminal)
    }
    // A program that is its terminal's own process (no shell around it) takes its pane along when it
    // ends, and the tab with it if that was its only pane: a shell beside it keeps the tab meanwhile.
    if (pid === g.pid) {
      const before = panes().map((p) => p.pane)
      run('pane.split', { direction: 'right', pane: c.pane })
      keeper = await newPane(cx, before)
    }
    const k = await exec('sh', ['-c', KILL_SH, 'deck-chat', String(pid)], { on: c.machine, timeout: 20_000 })
    if (k.code !== 0) throw new Error(said(k) || `exit ${k.code}`)
    ended = true
    // What the agent ran may let the session go a moment after it (Codex's shared app-server).
    for (let i = 0; session && i < 40 && (await lookup(c.kind, session, c.cfg, c.machine)).holders.length; i++) await cx.sleep(250)
    // The shell the agent ran in goes once the chat's terminal is in the tab, before the chat is split and zoomed.
    const at = { space: c.space, tab: c.tab, quiet: !c.focus, cwd: c.cwd, replace: keeper ?? c.pane }
    const r = session
      ? await continueChat(cx, { kind: c.kind, session, cfg: c.cfg ?? '', recent: false, ...at })
      : { ok: await newChat(cx, { kind: c.kind, ...at }) }
    if (!r.ok) throw new Error(r.error || tr('The chat didn’t start.'))
  } catch (e) {
    if (ended) {
      // The agent goes on in its terminal UI, where it was, and Deck doesn't try again until its settings pick anew.
      keepOnCli(c.kind, session ? { session } : { machine: c.machine }, 'failed')
      const pane = await startCli(cx, { kind: c.kind, session, machine: c.machine, space: c.space, tab: c.tab, cwd: c.cwd }).catch(() => null)
      if (pane && c.focus) run('pane.focus', { pane })
    }
    failed(String(e?.message ?? e))
  } finally {
    // What is left of the agent's terminal UI, if the launch didn't take its place: the shell it ran in.
    if (ended && panes().some((p) => p.pane === c.pane)) run('pane.close', { pane: c.pane })
    if (keeper && panes().some((p) => p.pane === keeper)) run('pane.close', { pane: keeper })
    if (shared(CONVERTING_KEY)?.terminal === c.terminal) setShared(CONVERTING_KEY, null)
  }
}

/**
 * A chat goes on in its agent's terminal UI. c: { kind, session, cwd, machine, terminal (the host),
 * pane (the chat's), focus (it has the keyboard), end() (tells the bridge to end) }. The bridge and
 * its CLI end first, while the chat pane keeps the tab; once the session is free the agent starts in
 * its terminal UI in that tab, resuming the session, and the chat pane closes. Resolves whether it did.
 */
export async function toCli(cx, c) {
  const at = panes().find((p) => p.pane === c.pane)
  const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === at?.tab))
  if (!at || !space) return false
  try {
    c.end()
    const live = () => terminals().find((x) => x.address === c.terminal)?.state === 'live'
    let file = null
    for (let i = 0; i < 40; i++) {
      if (i === 6 && live()) run('terminal.kill', { terminal: c.terminal })
      const t = c.session ? await lookup(c.kind, c.session, '', c.machine) : null
      file = t?.file ?? null
      if (!live() && !t?.holders.length) break
      await cx.sleep(250)
    }
    const pane = await startCli(cx, { kind: c.kind, session: file ? c.session : null, machine: c.machine, space: space.id, tab: at.tab, cwd: c.cwd })
    if (pane && c.focus) run('pane.focus', { pane })
    run('pane.close', { pane: c.pane })
    return true
  } catch (e) {
    notify({ title: tr('Couldn’t switch {agent} to its terminal', { agent: NAMES[c.kind] ?? c.kind }), body: String(e?.message ?? e), level: 'error' })
    return false
  }
}
