// How a chat agent's host terminal is started: the `hc run` that puts it in a tab, the shell that
// finds node and the person's own CLI, and the bridge's arguments.

/** Shells whose `-lic '…' "$0" "$@"` means what it does in sh. */
const SH_LIKE = new Set(['zsh', 'bash', 'ksh', 'sh', 'dash'])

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

/** `hc run` arguments that start the host terminal in a tab, kept, without waiting for it. */
export function hcRunArgs({ space, tab, cwd, argv }) {
  return [
    'run', '--bg', '--json', '--keep', '--no-parent',
    '--label', `herdr.space=${space}`, '--label', `herdr.tab=${tab}`, '--cwd', cwd, '--', ...argv,
  ]
}

/** resume: the id of a session the chat takes over, which the CLI then goes on writing. */
export function bridgeArgs({ kind, hand, model, resume }) {
  return ['--kind', kind, '--hand', hand, ...(model ? ['--model', model] : []), ...(resume ? ['--resume', resume] : [])]
}

/** Where a chat's bridge writes its port and token (lib/protocol.js), private to this person. */
export const handPath = (appHome, id) => `${appHome}/data/deck-chat/${id}.json`

/** The deck-chat pane among `panes` that isn't in `before` (pane ids), or null. */
export function newChatPane(panes, before) {
  const had = new Set(before)
  return panes.find((p) => p.mod === 'deck-chat' && !had.has(p.pane))?.pane ?? null
}
