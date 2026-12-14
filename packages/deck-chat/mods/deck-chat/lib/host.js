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
export function hcRunArgs({ space, tab, cwd, argv, machine = null }) {
  const own = (id) => (machine && id.startsWith(`${machine}/`) ? id.slice(machine.length + 1) : id)
  return [
    'run', '--bg', '--json', '--keep', '--no-parent', ...(machine ? ['--on', machine] : []),
    '--label', `herdr.space=${own(space)}`, '--label', `herdr.tab=${own(tab)}`, '--cwd', cwd, '--', ...argv,
  ]
}

/** resume: the id of a session the chat takes over, which the CLI then goes on writing; first: the
 * file of the message the agent starts with (lib/protocol.js `firstText`). */
export function bridgeArgs({ kind, hand, model, resume, first }) {
  return ['--kind', kind, '--hand', hand, ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : []), ...(first ? ['--first', first] : [])]
}

/** Where a chat's bridge writes its port and token (lib/protocol.js), private to this person. */
export const handPath = (appHome, id) => `${appHome}/data/deck-chat/${id}.json`

/** Where the message a chat starts with waits for its bridge: beside its handshake. */
export const firstPath = (hand) => hand.replace(/\.json$/, '') + '.first.json'

/** How long a launch may go on placing its chat pane (shared `deck.chat.pending`). */
export const SETTLE_MS = 10_000

/**
 * Whether chat `id`'s launch is still placing its pane (`pending`: shared `deck.chat.pending`), so
 * the pane going away is Herdr dropping the split, not the person closing the chat. Only for a
 * while: a launch cut short doesn't spare its agent for good.
 */
export const settling = (pending, id, now) => Boolean(pending && pending.id === id && now - pending.at < SETTLE_MS)

/** The deck-chat pane among `panes` that isn't in `before` (pane ids), or null. */
export function newChatPane(panes, before) {
  const had = new Set(before)
  return panes.find((p) => p.mod === 'deck-chat' && !had.has(p.pane))?.pane ?? null
}

/**
 * The argv that starts agent `kind` ('claude', 'codex', 'antigravity') in its terminal UI on
 * `machine` (null: this computer), as Deck's New menu does: the command `entries`
 * (shared `deck.agentEntries`) gives it there, else the CLI's own name.
 */
export function cliArgv(kind, machine, entries) {
  return resolveMachineEntries(machine, [], entries ?? {}).find((e) => e.key === kind)?.run ?? [kind]
}
