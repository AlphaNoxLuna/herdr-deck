// Folds the bridge's chat events (lib/protocol.js) into what the chat pane draws: the items of the
// prototype's model (herdr-spike src/lib/chatMock.ts), plus the session, the agent's state and the
// turn in progress. Pure: `reduce(chat, event)` returns a new chat and never changes the old one.
//
// Items, each with an `id`:
//   { t: 'user', text, images? }              what the person sent; images: [{ mediaType, ref }]
//   { t: 'text', md, streaming }              an answer block, growing while streaming
//   { t: 'thinking', text, secs, live, since } thinking: live while it streams, then how long it took
//   { t: 'tool', status, body }               a tool call: 'running' | 'ok' | 'err'; body as lib/tools.js
//   { t: 'todo', todos }                      the agent's todo list: one card, where it last changed
//   { t: 'plan', md }                         a plan the agent asks to carry out
//   { t: 'status', text }                     a line in the agent's own words (a failed turn)
//   { t: 'status', interrupted: true }        the person stopped the turn here
//   { t: 'divider', kind, from?, model? }     a line across: 'clear' (a new session follows) or
//                                             'compact' (a Context Boundary), or 'handoff' (from:
//                                             the program it came from; history only for now)
//   { t: 'meta', model, effort }              the model (by name) and effort a turn runs on
//   { t: 'approval' | 'question', … }         a card the agent waits on (lib/asks.js)
// History (lib/history.js) makes the same items from the session file. The rest of the model
// (subtask) comes with the part of the chat that makes it.
import { foldAsk } from './asks.js'

/** A chat before any event. */
export const emptyChat = () => ({
  /** The highest event seq folded in. */
  seq: 0,
  /** What the agent is: kind, app, cwd, sessionId, model, effort, models, permissionMode. */
  session: {},
  /** As OSC 7501 reports it: { state: 'idle' | 'working' | 'blocked', kind? }. */
  status: { state: 'idle' },
  items: [],
  /** The turn in progress ({ since: ms }), or null. */
  turn: null,
  /** How many turns have started. */
  turns: 0,
  /** How the CLI ended ({ code, signal, stderr, missing? }), or null while it runs. */
  ended: null,
})

/** The items with the one whose id is `id` replaced by `fn(item)`; the newest match wins. */
function update(items, id, fn) {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].id !== id) continue
    const next = items.slice()
    next[i] = fn(items[i])
    return next
  }
  return items
}

/** The items with `item` in place of the one with its id, or added at the end. */
function upsert(items, item) {
  const next = update(items, item.id, () => item)
  return next === items ? [...items, item] : next
}

/** Whole seconds from `since` to `at` (both the bridge's clock), at least one; 0 when either is unknown. */
const secs = (since, at) => (typeof since === 'number' && typeof at === 'number' ? Math.max(1, Math.round((at - since) / 1000)) : 0)

/** Its turn is over, however it ended: text stops streaming, thinking stops, a tool still running failed. */
function settle(items, at) {
  const busy = (x) => x.streaming || x.live || x.status === 'running'
  if (!items.some(busy)) return items
  return items.map((x) => {
    if (x.streaming) return { ...x, streaming: false }
    if (x.live) return { ...x, live: false, secs: secs(x.since, at) }
    if (x.status === 'running') return { ...x, status: 'err' }
    return x
  })
}


export function reduce(chat, e) {
  if (typeof e.seq === 'number') {
    if (e.seq <= chat.seq) return chat
    chat = { ...chat, seq: e.seq }
  }
  switch (e.type) {
    case 'session': {
      const { type: _t, seq: _s, at: _a, ...fields } = e
      return { ...chat, session: { ...chat.session, ...fields } }
    }
    case 'status':
      return { ...chat, status: e.kind ? { state: e.state, kind: e.kind } : { state: e.state } }
    case 'turn_start':
      return { ...chat, turn: { since: e.at ?? null }, turns: (chat.turns ?? 0) + 1 }
    case 'user':
      return { ...chat, items: [...chat.items, { t: 'user', id: e.id, text: e.text, ...(e.images?.length ? { images: e.images } : {}) }] }
    case 'meta': {
      const name = chat.session.models?.find((m) => m.id === e.model)?.name ?? e.model
      return { ...chat, items: [...chat.items, { t: 'meta', id: `meta-${e.seq}`, model: name, effort: e.effort ?? null }] }
    }
    case 'text_start':
      return { ...chat, items: [...chat.items, { t: 'text', id: e.id, md: '', streaming: true }] }
    case 'text_delta':
      return { ...chat, items: update(chat.items, e.id, (x) => ({ ...x, md: x.md + e.text })) }
    case 'text_end':
      return { ...chat, items: update(chat.items, e.id, (x) => ({ ...x, streaming: false })) }
    case 'thinking_start':
      return { ...chat, items: [...chat.items, { t: 'thinking', id: e.id, text: '', secs: 0, live: true, since: e.at ?? null }] }
    case 'thinking_delta':
      return { ...chat, items: update(chat.items, e.id, (x) => ({ ...x, text: x.text + e.text })) }
    case 'thinking_end':
      return { ...chat, items: update(chat.items, e.id, (x) => ({ ...x, live: false, secs: secs(x.since, e.at) })) }
    case 'tool':
      return { ...chat, items: upsert(chat.items, { t: 'tool', id: e.id, status: e.status, body: e.body }) }
    case 'todo':
      return { ...chat, items: [...chat.items.filter((x) => x.t !== 'todo'), { t: 'todo', id: 'todo', todos: e.todos }] }
    case 'plan':
      return { ...chat, items: upsert(chat.items, { t: 'plan', id: e.id, md: e.md }) }
    case 'boundary':
      return { ...chat, items: [...chat.items, { t: 'divider', id: `boundary-${e.seq}`, kind: e.kind }] }
    case 'turn_end': {
      const items = settle(chat.items, e.at)
      if (e.interrupted) return { ...chat, turn: null, items: [...items, { t: 'status', id: `end-${e.seq}`, interrupted: true }] }
      return { ...chat, turn: null, items: e.ok || !e.error ? items : [...items, { t: 'status', id: `end-${e.seq}`, text: e.error }] }
    }
    case 'question': {
      // A plan to approve that the chat already shows as a plan card: its card asks without repeating it.
      const items = foldAsk(chat.items, e)
      const shown = e.kind === 'plan' && chat.items.some((x) => x.t === 'plan' && x.id === e.toolUseId)
      return { ...chat, items: shown ? update(items, e.id, (x) => ({ ...x, planShown: true })) : items }
    }
    case 'approval':
    case 'answered':
      return { ...chat, items: foldAsk(chat.items, e) }
    case 'exit':
      return { ...chat, turn: null, items: settle(chat.items, e.at), ended: { code: e.code, signal: e.signal, stderr: e.stderr ?? '', ...(e.missing ? { missing: e.missing } : {}) } }
    default:
      return chat
  }
}
