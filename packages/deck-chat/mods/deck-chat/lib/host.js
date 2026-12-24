// How a chat agent's host terminal is started: the `hc run` that puts it in a tab, the shell that
// finds node and the person's own CLI, and the bridge's arguments; and how the agent starts in CLI
// Mode instead, where the bridge can't run.
import { resolveMachineEntries } from './entries.js'

/** Shells whose `-lic '…' "$0" "$@"` means what it does in sh. */
export const SH_LIKE = new Set(['zsh', 'bash', 'ksh', 'sh', 'dash'])

/**
 * argv for the host terminal. herdr-core starts programs with the non-interactive login environment,
 * where node (nvm) and wrappers the person put on PATH in their rc file are missing, so the bridge
 * runs under their interactive login shell, which `exec`s node: when the bridge ends, so does the
 * terminal.
 */
export function hostArgv(shell, bridge, args) {
  const sh = SH_LIKE.has(String(shell ?? '').split('/').pop()) ? shell : '/bin/sh'
  return [sh, '-lic', 'exec node "$0" "$@"', bridge, ...args]
}

/**
 * `hc run` arguments that start the host terminal in a tab, kept, without waiting for it. On another
 * `machine` it starts there; that machine's space and tab ids come as `<machine>/<id>`, and its
 * herdr-core knows them by the id alone.
 */
export function hcRunArgs({ space, tab, cwd, argv, machine = null, launchPane }) {
  const own = (id) => (machine && id.startsWith(`${machine}/`) ? id.slice(machine.length + 1) : id)
  return [
    'run', '--bg', '--json', '--keep', '--no-parent', ...(machine ? ['--on', machine] : []),
    ...(launchPane ? ['--name', `deck-${own(launchPane).slice(-27)}`] : []),
    '--label', `herdr.space=${own(space)}`, '--label', `herdr.tab=${own(tab)}`, '--cwd', cwd, '--', ...argv,
  ]
}

/** resume: the id of a session the chat takes over, which the CLI then goes on writing. first: a
 * file on the bridge's machine holding the message the chat sends first (lib/handoff.js `firstText`:
 * a Handoff Packet). mode: the permission mode the agent starts in (a chat handed over). cli: the person's own commands by family (ownCommands), which the bridge starts
 * its CLI and asks the others for their models with, in `shell`, their login shell. */
export function bridgeArgs({ kind, hand, model, resume, first, mode, cli, shell }) {
  return [
    '--kind', kind, '--hand', hand, ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : []), ...(first ? ['--first', first] : []),
    ...(mode ? ['--mode', mode] : []),
    ...(cli && Object.keys(cli).length ? ['--cli', JSON.stringify(cli), ...(shell ? ['--shell', shell] : [])] : []),
  ]
}

/**
 * How the bridge starts a CLI: `spawn` ({ command, args }, the adapter's or a probe's) as it is; or,
 * with the person's own command `run` (ownCommands), that command with the adapter's arguments after it, in
 * their interactive login shell `shell`, as CLI Mode runs it, so a wrapper their rc file defines (a
 * function like `cme`) is found.
 */
export function cliSpawn(spawn, run, shell) {
  if (!run?.length) return { command: spawn.command, args: spawn.args }
  const sh = SH_LIKE.has(String(shell ?? '').split('/').pop()) ? shell : '/bin/sh'
  return { command: sh, args: ['-lic', '"$0" "$@"', ...run, ...spawn.args] }
}

/** Where a chat's bridge writes its port and token (lib/protocol.js), private to this person. */
export const handPath = (appHome, id) => `${appHome}/data/deck-chat/${id}.json`

/** How long a launch may go on placing its chat pane (shared `deck.chat.pending`). */
export const SETTLE_MS = 10_000

/**
 * Whether chat `id`'s launch is still placing its pane (`pending`: shared `deck.chat.pending`), so
 * the pane going away is Herdr dropping the split, not the person closing the chat. Only for a
 * while: a launch cut short doesn't spare its agent for good.
 */
export const settling = (pending, id, now) => Boolean(pending && pending.id === id && now - pending.at < SETTLE_MS)

/** The deck-chat pane among `panes` that isn't in `before` (pane ids), or null. */
export function newChatPane(panes, before, tab) {
  const had = new Set(before)
  return panes.find((p) => p.mod === 'deck-chat' && (!tab || p.tab === tab) && !had.has(p.pane))?.pane ?? null
}

/** The arguments that make agent `kind`'s terminal UI go on with session `id`. */
export function resumeArgv(kind, id) {
  if (!id) return []
  return kind === 'codex' ? ['resume', id] : kind === 'claude' || kind === 'antigravity' ? ['--resume', id] : []
}

/**
 * The argv that starts agent `kind` ('claude', 'codex', 'antigravity') in its terminal UI on
 * `machine` (null: this computer), as Deck's New menu does: the command `entries`
 * (shared `deck.agentEntries`) gives it there, else the one Herdr's program table runs (`known`:
 * that machine's knownAgents, as Deck keeps them in shared `new-menu.agents`), else the CLI's own name.
 */
/**
 * The person's own commands on `machine` (null: this computer) for the agent families, where Deck's
 * settings give one (`deck.agentEntries`, as `cme` or `tclaude --dangerously-skip-permissions`):
 * { [kind]: argv }, which a chat starts that family's CLI with too, and asks it for its models with.
 * A family that keeps its CLI's own command isn't there: the bridge runs the CLI itself.
 */
export function ownCommands(machine, entries, known = []) {
  const all = resolveMachineEntries(machine, Array.isArray(known) ? known : [], entries ?? {})
  return Object.fromEntries(all.filter((e) => e.source === 'builtin' && e.commandOverridden).map((e) => [e.key, e.run]))
}

export function cliArgv(kind, machine, entries, known = []) {
  return resolveMachineEntries(machine, Array.isArray(known) ? known : [], entries ?? {}).find((e) => e.key === kind)?.run ?? [kind]
}

/** Either direction can be remote: an agent started from a different computer can be local here. */
export function fromHost(p, host) {
  const terminal = host.address
  const cut = terminal.indexOf('/')
  const on = cut < 0 ? null : terminal.slice(0, cut)
  const mirror = p.terminal !== terminal || (p.on ?? null) !== on
  return { ...p, terminal, on, mirror }
}

export function orphanedHost(all, tab, terminal) {
  if (!tab || !terminal) return false
  const here = all.filter((p) => p.tab === tab)
  return here.some((p) => p.terminal === terminal) && !here.some((p) => p.mod === 'deck-chat')
}

export const isStarter = (pane, starter) => Boolean(starter && pane.mod === 'deck-chat' &&
  pane.pane.split('/').pop() === starter.split('/').pop())

export function paneForHost(all, terminal, map, id, starter) {
  const host = all.find((x) => x.terminal === terminal)
  if (!host) return null
  const chats = all.filter((x) => x.tab === host.tab && x.mod === 'deck-chat' && !isStarter(x, starter))
  const known = chats.find((x) => map[x.pane] === id)
  if (known) return known.pane
  const free = chats.filter((x) => !map[x.pane])
  return free.length === 1 ? free[0].pane : null
}
