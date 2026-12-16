// Deck reads the mode only when launching a built-in agent. A running agent keeps its original UI,
// including a CLI started from a shell. The deck-chat mod carries a copy for the pane mapping.

/** Deck settings' pick per kind: { claude, codex, antigravity }, each 'cli' or 'chat'. */
export const MODES_KEY = 'deck.chat.modes'
/** Which chat each Deck Chat pane shows, { [pane id]: chat id }, which the deck-chat mod keeps: a mod
 * pane's props aren't in panes(). */
export const PANES_KEY = 'deck.chat.panes'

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
