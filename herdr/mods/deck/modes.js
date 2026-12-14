// Following Deck settings' Interaction Mode (lib/modes.js): which agents wait for a switch ("switch
// pending" in the agent list and pane headers), and moving an agent at rest from its terminal UI to a
// chat. The deck-chat mod does the moving (its convert.js, opened as an overlay); a chat moves itself
// back to its terminal UI. One switch at a time, started from the agents column's timer.
import { exec, hc, terminals, shared, setShared, openOverlay, checking, window } from 'herdr'
import { agentEntriesConfig } from './ui.js'
import { agentList, usageEntry } from './data.js'
import { USAGE_SH, parseUsageOutput } from './lib/collect.js'
import { isCustomEntry } from './lib/entries.js'
import { MODES_KEY, STAY_KEY, CONVERTING_KEY, readModes, modeSwitch, sessionIdOf } from './lib/modes.js'

/** How long one switch may take before another may start. */
const SWITCH_MS = 90_000
/** An agent whose switch didn't happen is tried again after this long. */
const RETRY_MS = 300_000

// Kept on globalThis so every copy of the mod sees the same switch under way.
function store() {
  const s = (globalThis[Symbol.for('herdr.deck.modes')] ??= {})
  s.tried ??= new Map() // address → when its switch last started
  s.busy ??= 0
  s.modes ??= '' // the setting the tries were for
  return s
}

/** Whether the agent was started from a custom entry (by its terminal's command, or its program's). */
function custom(a, fgArgv = null) {
  const cfg = agentEntriesConfig()
  const fg = fgArgv ?? terminals().find((x) => x.address === a.address)?.foreground?.argv ?? null
  return isCustomEntry(a.machine, a.argv, cfg) || isCustomEntry(a.machine, fg, cfg)
}

/** The switch agent `a` (agentList) waits for under Deck settings: { from, to, busy }, or null. */
export function switchOf(a) {
  return modeSwitch(a, shared(MODES_KEY), { custom: custom(a), stay: shared(STAY_KEY), session: sessionIdOf(a.kind, usageEntry(a)?.file) })
}

/** The session agent `a` runs right now, read afresh on its machine: { session, cfg, cwd, custom }. */
async function sessionNow(a) {
  const fg = JSON.parse((await hc(['get', a.address, '--json'])).stdout).foreground ?? {}
  const cwd = fg.cwd || a.cwd
  // The collector without its summary: only which file the agent writes.
  const r = await exec('sh', ['-c', USAGE_SH, 'deck', a.kind, cwd ?? '', fg.pid ? String(fg.pid) : '', '', 'BEGIN { exit }'], { on: a.machine, timeout: 30_000 })
  const out = parseUsageOutput(r.stdout)
  if (r.code !== 0 && !out.file && !out.fresh) throw new Error(r.stderr.trim() || `exit ${r.code}`)
  return { session: sessionIdOf(a.kind, out.file), cfg: out.cfg ?? '', cwd, custom: custom(a, fg.argv ?? null) }
}

/**
 * Starts the switch of one agent at rest whose kind Deck settings put in Chat Mode: the deck-chat
 * mod, in an invisible window (it neither takes the keyboard nor closes on a click), ends its
 * terminal UI and takes its session over in a chat in the same tab. Agents that are working or
 * waiting on the person wait for their turn to end; a chat at rest goes back to CLI Mode by itself.
 */
export function followModes(cx) {
  if (checking() || window()?.visible === false) return
  const s = store()
  const now = Date.now()
  // A new pick in Deck settings tries every agent again.
  const modes = JSON.stringify(readModes(shared(MODES_KEY)))
  if (modes !== s.modes) {
    s.modes = modes
    s.tried.clear()
  }
  const going = shared(CONVERTING_KEY)
  if ((s.busy && now - s.busy < SWITCH_MS) || (going && now - going.at < SWITCH_MS)) return
  const due = (a) => {
    const sw = switchOf(a)
    return sw?.to === 'chat' && !sw.busy && !(now - (s.tried.get(a.address) ?? 0) < RETRY_MS)
  }
  const a = agentList().find(due)
  if (!a) return
  s.busy = now
  s.tried.set(a.address, now)
  cx.spawn(async () => {
    try {
      const got = await sessionNow(a)
      // Still at rest, and still for Chat Mode, now that its session is known.
      const still = agentList().find((x) => x.address === a.address)
      const sw = still && modeSwitch(still, shared(MODES_KEY), { custom: got.custom, stay: shared(STAY_KEY), session: got.session })
      if (sw?.to !== 'chat' || sw.busy) return
      setShared(CONVERTING_KEY, { terminal: a.address, at: Date.now() })
      openOverlay({
        mod: 'deck-chat', kind: 'window', frame: 'none', width: 2, height: 2, at: { x: 0, y: 0 },
        props: {
          convert: {
            terminal: a.address, pane: a.pane, kind: a.kind, session: got.session, cfg: got.cfg, cwd: got.cwd,
            space: a.space, tab: a.tab, machine: a.machine, focus: Boolean(still.focused),
          },
        },
      })
    } catch {
      // Tried again after RETRY_MS.
    } finally {
      s.busy = 0
    }
  })
}
