// Interaction Mode: whether an agent kind runs in its own terminal UI (CLI Mode) or as a Deck Chat
// pane (Chat Mode). Deck settings pick it per kind; a running agent follows the setting, at once
// when at rest, after its current turn when it is working or waiting on the person. No imports, so
// the deck-chat mod carries a copy.

/** Deck settings' pick per kind: { claude, codex, antigravity }, each 'cli' or 'chat'. */
export const MODES_KEY = 'deck.chat.modes'
/** Agents kept in CLI Mode, and chats kept in Chat Mode, until their kind's setting changes:
 * { [stayKey]: { at, why } }. */
export const STAY_KEY = 'deck.chat.stay'
/** The CLI agent a switch to Chat Mode is under way for: { terminal, at }, else null. */
export const CONVERTING_KEY = 'deck.chat.converting'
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

/**
 * What keeps an agent of `kind` in CLI Mode: its machine (no Node 22 there) or its session (it
 * couldn't be taken over); or keeps a chat of `kind` in Chat Mode: the chat (deck-chat's chat id),
 * handed to `kind` from another family.
 */
export const stayKey = (kind, { machine = null, session = null, chat = null } = {}) => (chat ? `${kind}#${chat}` : session ? `${kind}:${session}` : `${kind}@${machine ?? ''}`)

/** The stays without those of `kind`: a new pick for that kind tries again. */
export function withoutStays(stay, kind) {
  const o = stay && typeof stay === 'object' ? stay : {}
  return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith(`${kind}@`) && !k.startsWith(`${kind}:`) && !k.startsWith(`${kind}#`)))
}

/** Whether chat `chat` of `kind` stays a chat while its kind is set to CLI (`stay`: shared STAY_KEY). */
export const keptChat = (stay, kind, chat) => Boolean(chat && stay && typeof stay === 'object' && stay[stayKey(kind, { chat })])

/** The stays without those of chats `ids`: their pane closed. */
export function withoutChats(stay, ids) {
  const gone = new Set(ids)
  const o = stay && typeof stay === 'object' ? stay : {}
  return Object.fromEntries(Object.entries(o).filter(([k]) => !gone.has(/#(.+)$/.exec(k)?.[1])))
}

/** Whether a terminal's argv runs the chat bridge (deck-chat's bridge.mjs, or a copy of it on another machine). */
export const isChatHost = (argv) => Array.isArray(argv) && argv.some((a) => /(^|\/)bridge[^/]*\.mjs$/.test(String(a)))

/** The chat a bridge's terminal serves: its handshake file is named after it. */
export function chatIdOf(argv) {
  if (!isChatHost(argv)) return null
  const i = argv.indexOf('--hand')
  const m = i >= 0 ? /([^/]+)\.json$/.exec(String(argv[i + 1] ?? '')) : null
  return m ? m[1] : null
}

/**
 * The switch agent `a` (agentList: kind, argv, pane, status, machine, helper) waits for under
 * `modes`: { from, to, busy } (busy: working or waiting on the person, so it switches after its
 * turn), or null when it stays as it is. Custom entries, helpers and agents without a pane stay in
 * CLI Mode; `stay` (shared STAY_KEY) keeps an agent in CLI Mode by its machine or its `session`,
 * and a chat handed over from another family in Chat Mode.
 */
export function modeSwitch(a, modes, { custom = false, stay = {}, session = null } = {}) {
  if (!a || a.helper || !a.pane || !CHAT_KINDS.includes(a.kind)) return null
  const from = isChatHost(a.argv) ? 'chat' : 'cli'
  const to = from === 'cli' && custom ? 'cli' : readModes(modes)[a.kind]
  if (from === to) return null
  const kept = stay && typeof stay === 'object' ? stay : {}
  if (to === 'chat' && (kept[stayKey(a.kind, { machine: a.machine })] || (session && kept[stayKey(a.kind, { session })]))) return null
  if (to === 'cli' && keptChat(kept, a.kind, chatIdOf(a.argv))) return null
  return { from, to, busy: a.status === 'working' || a.status === 'blocked' }
}

/** The session an agent runs, from its log's path: Claude's file name, Codex's thread in its rollout's name, Antigravity's conversation folder. */
export function sessionIdOf(kind, file) {
  const f = String(file ?? '')
  const m = kind === 'claude' ? /([^/]+)\.jsonl$/.exec(f)
    : kind === 'codex' ? /rollout-.+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(f)
      : kind === 'antigravity' ? /\/brain\/([^/]+)\//.exec(f) : null
  return m ? m[1] : null
}
