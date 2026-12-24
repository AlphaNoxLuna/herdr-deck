// Deck reads the mode only when launching a built-in agent. A running agent keeps its original UI,
// including a CLI started from a shell. The deck-chat mod carries a copy for the pane mapping.

/** Deck settings' pick per kind: { claude, codex, antigravity }, each 'cli' or 'chat'. */
export const MODES_KEY = 'deck.chat.modes'
/** Which chat each Deck Chat pane shows, { [pane id]: chat id }, which the deck-chat mod keeps: a mod
 * pane's props aren't in panes(). */
export const PANES_KEY = 'deck.chat.panes'
/** Last turn outcome by chat id. The terminal's “done” means it became idle. */
export const OUTCOMES_KEY = 'deck.chat.outcomes'

export function chatStatus(status, outcome) {
  if (status === 'working' || status === 'blocked') return status
  return outcome === 'interrupted' || outcome === 'failed' ? outcome : status
}

/** The kinds that have a Chat Mode, in the order settings list them. */
export const CHAT_KINDS = ['claude', 'codex', 'antigravity']

/** The shared setting as one mode per kind; anything unset or unknown is CLI. */
export function readModes(v) {
  const o = v && typeof v === 'object' ? v : {}
  return Object.fromEntries(CHAT_KINDS.map((k) => [k, o[k] === 'chat' ? 'chat' : 'cli']))
}

export const withMode = (v, kind, mode) => ({ ...readModes(v), [kind]: mode === 'chat' ? 'chat' : 'cli' })

/** Whether a terminal's argv runs the chat bridge (deck-chat's bridge.mjs, or a copy of it on another machine). */
export const isChatHost = (argv) => Array.isArray(argv) && argv.some((a) => /(^|\/)bridge[^/]*\.mjs$/.test(String(a)))

/** The chat a bridge's terminal serves: its handshake file is named after it. */
export function chatIdOf(argv) {
  if (!isChatHost(argv)) return null
  const i = argv.indexOf('--hand')
  const m = i >= 0 ? /([^/]+)\.json$/.exec(String(argv[i + 1] ?? '')) : null
  return m ? m[1] : null
}

export const STARTER_KEY = 'deck.chat.starter'

/** Pane props are copied between machines verbatim. Only the local terminal list qualifies addresses. */
export function chatHost(id, terms, hand) {
  const matches = terms.filter((t) => t.state !== 'exited' && chatIdOf(t.argv) === id &&
    (!hand || t.argv[t.argv.indexOf('--hand') + 1] === hand))
  return matches.length === 1 ? matches[0] : null
}

export function chatFolder(pane, all, terms, map) {
  if (pane?.mod !== 'deck-chat') return
  const here = all.filter((p) => p.tab === pane.tab)
  const id = map?.[pane.pane]
  const hosts = terms.filter((t) => here.some((p) => p.terminal === t.address))
  const bridges = hosts.filter((t) => chatIdOf(t.argv))
  const host = id ? chatHost(id, bridges) : bridges.length === 1 && bridges[0].state !== 'exited' ? bridges[0] : null
  if (host) return host.foreground?.cwd || here.find((p) => p.terminal === host.address)?.cwd || host.cwd
}
