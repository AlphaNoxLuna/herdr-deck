// Starting a chat agent: its host terminal (running the bridge) goes into the shown tab, the chat pane
// is split beside it, and the chat pane, once it finds itself, zooms over the terminal (pane.js).
// In a space on another machine the bridge runs there, from a copy kept per version (lib/remote.js);
// where no Node 22 can run it, the agent starts in its terminal UI (CLI Mode) instead.
import { appHome, exec, hc, focused, spaces, panes, run, shared, setShared, notify, readTextFile } from 'herdr'
import { tr } from './ui.js'
import { hostArgv, hcRunArgs, bridgeArgs, handPath, cliArgv, ownCommands, resumeArgv, newChatPane } from './lib/host.js'
import { CACHE, probeScript, parseProbe, nodeReady, packScript, parsePack, uploadSteps, bridgeAt, handAt } from './lib/remote.js'
import { STAY_KEY, PANES_KEY, stayKey } from './lib/modes.js'
import { firstCommand, HANDOFFS, linkHandoff } from './lib/handoff.js'
import { NAMES } from './lib/models.js'

/** The chat pane a launch is placing: { id, before (pane ids), at }. The new pane claims it; the
 * launch clears it once the pane stays. */
export const PENDING = 'deck.chat.pending'

const fail = (body) => {
  notify({ title: tr('Couldn’t start the chat'), body, level: 'error' })
  return false
}
const said = (r) => r?.stderr?.trim() || r?.stdout?.trim() || ''

/**
 * Where the bridge runs on `machine` (null: this computer). Resolves with { found } (lib/remote.js
 * parseProbe) and, when found's node can run it, `bridge`: the installed mod's here, else the copy of
 * this version on the machine, sent first if it isn't there yet. Throws with what went wrong.
 */
export async function placeBridge(machine, id) {
  const mod = `${appHome()}/mods/deck-chat`
  let packed = null
  if (machine) {
    const r = await exec('sh', ['-c', packScript(), 'deck-chat', mod], { timeout: 20_000 })
    packed = parsePack(r.stdout)
    if (!packed) throw new Error(said(r))
  }
  const r = await exec('sh', ['-c', probeScript(), 'deck-chat', CACHE, packed?.version ?? ''], { on: machine, timeout: 30_000 })
  const found = parseProbe(r.stdout)
  if (!found.home) throw new Error(said(r))
  if (!nodeReady(found)) return { found }
  if (!machine) return { found, bridge: `${mod}/bridge.mjs` }
  if (!found.have) {
    for (const [script, args] of uploadSteps(packed.version, packed.payload, id)) {
      const u = await exec('sh', ['-c', script, 'deck-chat', ...args], { on: machine, timeout: 30_000 })
      if (u.code !== 0) throw new Error(said(u))
    }
  }
  return { found, bridge: bridgeAt(found.home, packed.version) }
}

/** The words that say Chat Mode can't run on `machine` for want of Node 22 (probe: lib/remote.js parseProbe). */
export function noNode(found, machine) {
  const on = machine ?? tr('this computer')
  return found.version
    ? tr('Chat needs Node 22 or newer on {machine}; its login shell finds {version}.', { machine: on, version: found.version })
    : tr('Chat needs Node 22 or newer on {machine}; its login shell finds none.', { machine: on })
}

/** Agents of `kind` on `machine` stay in CLI Mode (no Node 22 there) until Deck settings pick again. */
export function stayOnCli(kind, machine) {
  setShared(STAY_KEY, { ...(shared(STAY_KEY) ?? {}), [stayKey(kind, { machine })]: { at: Date.now(), why: 'node' } })
}

/**
 * Starts a chat agent's host terminal, which runs the bridge, in tab `tab` of `space`, and waits for it
 * to join the tab. It splits no chat pane: newChat splits one, and a switch to another family keeps its
 * own (pane.js). first: a file on the agent's machine holding the message the agent starts with
 * (lib/handoff.js `firstText`), which the bridge sends as soon as the agent starts; mode: the
 * permission mode the agent starts in. Resolves
 * { props, host }: the chat pane's props and the terminal's pane; or { cli, cwd } where no Node can
 * run the bridge (cli: what lib/remote.js parseProbe found). Throws with what went wrong.
 */
export async function startHost(cx, { space, tab, kind, model, resume = undefined, until = undefined, cwd: folder, first = undefined, mode = undefined }) {
  const machine = space.machine ?? null
  const id = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  let where
  try {
    where = await placeBridge(machine, id)
  } catch (e) {
    throw new Error(String(e?.message ?? e) || tr('{machine} didn’t answer.', { machine: machine ?? tr('this computer') }))
  }
  const cwd = folder || space.folder || where.found.home
  if (!where.bridge) return { cli: where.found, cwd }

  const hand = machine ? handAt(where.found.home, id) : handPath(appHome(), id)
  // The CLIs start with the person's own commands, as Deck's menu starts them in CLI Mode.
  const cli = ownCommands(machine, shared('deck.agentEntries'), shared('new-menu.agents')?.[machine ?? ''])
  const argv = hostArgv(where.found.shell, where.bridge, bridgeArgs({ kind, hand, model, resume, first, mode, cli, shell: where.found.shell }))
  const r = await hc(hcRunArgs({ space: space.id, tab, cwd, argv, machine }))
  let terminal = null
  try {
    terminal = JSON.parse(r.stdout).address
  } catch {}
  if (r.code !== 0 || !terminal) {
    // No bridge will read the first message: it doesn't stay behind.
    if (first) exec('rm', ['-f', first], { on: machine }).catch(() => {})
    throw new Error(said(r) || tr('The agent’s terminal didn’t show up in the tab.'))
  }

  // The terminal joins the tab as a pane a moment after hc returns.
  let host = null
  for (let i = 0; i < 150 && !host; i++) {
    host = panes().find((p) => p.terminal === terminal)?.pane ?? null
    if (!host) await cx.sleep(20)
  }
  if (!host) throw new Error(tr('The agent’s terminal didn’t show up in the tab.'))
  return { props: { id, kind, hand, terminal, cwd, on: machine, ...(resume ? { resume, until } : {}) }, host }
}

/**
 * Starts a chat of `kind` ('claude', 'codex', 'antigravity') in the shown tab, or in tab `tab` of
 * space `space`. Resolves true once the chat pane is split.
 * resume: a session to take over (resume.js checked nobody else has it), until: how many lines its
 * file had, so history shows only those; cwd: the folder to work in, else the shown one; first: a
 * file on the agent's machine holding the message the chat sends first (as startHost takes it);
 * quiet: the chat doesn't take the keyboard (an agent switched to Chat Mode in a tab the person isn't
 * looking at); replace: a pane of that tab to close once the host terminal is in it (what is left of
 * the agent's terminal UI); link: the agent whose work this chat goes on with ("Continue in another
 * agent": { from, fromName, toName }), linked both ways in Deck's handoffs to the host terminal.
 */
export async function newChat(cx, { kind, model, resume, until, cwd: folder, space: at, tab: into, first, quiet, replace, link } = {}) {
  // A host call made before the palette's click returns never settles: wait a tick first.
  await cx.sleep(0)
  const f = focused()
  const space = at ? spaces().find((s) => s.id === at) : spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active)
  const tab = into ?? f?.tab ?? space?.tabs.find((t) => t.active)?.id
  if (!space || !tab) return fail(tr('No tab is shown.'))

  const machine = space.machine ?? null
  let started
  try {
    started = await startHost(cx, { space, tab, kind, model, resume, until, cwd: folder || (at ? '' : f?.cwd) || '', first })
  } catch (e) {
    return fail(String(e?.message ?? e))
  }
  if (started.cli) {
    // No Node to run the bridge: the agent stays in CLI Mode, in a tab of its own as Deck's menu starts
    // it, with a session taken over going on there too and the first message as its task; Deck doesn't
    // try that machine again until its settings pick Chat Mode anew.
    const held = first ? await readTextFile(first, { on: machine }).catch(() => null) : null
    const task = held ? firstCommand(held)?.text ?? null : null
    if (first) exec('rm', ['-f', first], { on: machine }).catch(() => {})
    run('tab.new', { space: space.id, argv: [...cliArgv(kind, machine, shared('deck.agentEntries'), shared('new-menu.agents')?.[machine ?? '']), ...resumeArgv(kind, resume)], folder: started.cwd, ...(task ? { task } : {}) })
    stayOnCli(kind, machine)
    notify({ title: tr('{agent} runs in its terminal (CLI Mode)', { agent: NAMES[kind] ?? kind }), body: noNode(started.cli, machine), level: 'warning' })
    return true
  }

  const { props, host } = started
  const id = props.id
  if (link?.from) setShared(HANDOFFS, linkHandoff(shared(HANDOFFS), { ...link, to: props.terminal }))
  if (replace && panes().some((p) => p.pane === replace)) run('pane.close', { pane: replace })

  // Herdr can drop a split made while the host terminal's adoption is still being written to its
  // machine (on mac-mini, most splits within a second of it): the chat pane is split again until one
  // stays. Meanwhile deck.chat.pending names this chat, and a dropped pane leaves the agent be.
  let before = []
  for (let tries = 1; ; tries++) {
    before = panes().map((p) => p.pane)
    setShared(PENDING, { id, before, at: Date.now() })
    // Zoomed onto the terminal first, so the split happens behind the zoom and the chat takes it over
    // without a frame of the two side by side.
    if (!panes().find((p) => p.pane === host)?.zoomed) run('pane.zoom', { pane: host })
    run('pane.split', { direction: 'right', pane: host, mod: 'deck-chat', props: { ...props, ...(quiet ? { quiet } : {}) } })
    if ((await stays(cx, before)) || tries === 3) break
  }
  // A pane in a tab nobody looks at doesn't start until it is shown: the launch names the pane for
  // its chat, so it finds itself whenever it starts, and gives it its name and the zoom now.
  const pane = newChatPane(panes(), before)
  if (pane) {
    setShared(PANES_KEY, { ...(shared(PANES_KEY) ?? {}), [pane]: id })
    run('pane.rename', { pane, name: tr('{agent} chat', { agent: NAMES[kind] ?? kind }) })
    if (!panes().find((p) => p.pane === pane)?.zoomed) run('pane.zoom', { pane })
  }
  setShared(PENDING, null)
  return true
}

/** Whether the chat pane split after `before` (pane ids) shows up and is still there after a moment.
 * A dropped split may go before it ever shows. */
async function stays(cx, before) {
  let seen = false
  for (let i = 0; i < 25; i++) {
    await cx.sleep(100)
    const here = Boolean(newChatPane(panes(), before))
    if (seen && !here) return false
    seen ||= here
  }
  return seen
}
