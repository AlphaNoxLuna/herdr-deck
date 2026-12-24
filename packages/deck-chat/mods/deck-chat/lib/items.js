// Folds the bridge's chat events (lib/protocol.js) into what the chat pane draws: the items of the
// prototype's model (herdr-spike src/lib/chatMock.ts), plus the session, the agent's state and the
// turn in progress. Pure: `reduce(chat, event)` returns a new chat and never changes the old one.
//
// Items, each with an `id`:
//   { t: 'user', text, images? }              what the person sent; images: [{ mediaType, ref }]
//   { t: 'text', md, streaming }              an answer block, growing while streaming
//   { t: 'thinking', text, secs, live, since } thinking: live while it streams, then how long it took
//   { t: 'tool', status, body }               a tool call: status as lib/protocol.js, body as lib/tools.js
//   { t: 'todo', todos }                      the agent's todo list: one card, where it last changed
//   { t: 'plan', md }                         a plan the agent asks to carry out
//   { t: 'status', text }                     a line in the agent's own words (a failed turn)
//   { t: 'status', failed: true }             a failed turn the agent gave no words for
//   { t: 'status', interrupted: true }        the person stopped the turn here
//   { t: 'divider', kind, from?, model? }     a line across: 'clear' (a new session follows) or
//                                             'compact' (a Context Boundary), or 'handoff' (from:
//                                             the program it came from: a message that is a Handoff
//                                             Packet shows as this line and the person's own words)
//   { t: 'meta', model, effort }              the model (by name) and effort a turn runs on
//   { t: 'approval' | 'question', … }         a card the agent waits on (lib/asks.js)
//   { t: 'subtask', status, title, items, background?, agent?, result?, steps?, secs?, opaque? }
//                                             work handed to a subagent (lib/subtasks.js): items are
//                                             its own conversation, made of these same items; opaque:
//                                             the agent tells nothing of that conversation
// History (lib/history.js) makes the same items from the session file.
import { foldAsk } from './asks.js'
import { packetItems } from './packet.js'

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
  /** Last turn's result, independent of whether the agent is now idle. */
  outcome: null,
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

/**
 * The items with Subtask `id` replaced by `fn(it)`, wherever it sits: a Subtask's items may hold
 * Subtasks of their own. Unchanged when there is none.
 */
function inSubtask(items, id, fn) {
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i]
    if (x.t !== 'subtask') continue
    const y = x.id === id ? fn(x) : { ...x, items: inSubtask(x.items, id, fn) }
    if (x.id !== id && y.items === x.items) continue
    const next = items.slice()
    next[i] = y
    return next
  }
  return items
}

/** Whole seconds from `since` to `at` (both the bridge's clock), at least one; 0 when either is unknown. */
const secs = (since, at) => (typeof since === 'number' && typeof at === 'number' ? Math.max(1, Math.round((at - since) / 1000)) : 0)

/**
 * A turn ending says nothing about a command's exit. A later tool event may still settle it.
 * A Subtask in the background runs on past its turn, until the agent ends (`all`).
 */
function settle(items, at, all = false) {
  const busy = (x) => x.streaming || x.live || x.status === 'running'
  if (!items.some(busy)) return items
  return items.map((x) => {
    if (x.t === 'subtask') return x.status !== 'running' || (x.background && !all) ? x : { ...x, status: 'err', items: settle(x.items, at, true) }
    if (x.streaming) return { ...x, streaming: false }
    if (x.live) return { ...x, live: false, secs: secs(x.since, at) }
    if (x.status === 'running') return { ...x, status: 'unknown' }
    return x
  })
}


export function reduce(chat, e) {
  if (typeof e.seq === 'number') {
    if (e.seq <= chat.seq) return chat
    chat = { ...chat, seq: e.seq }
  }
  if (e.parent) {
    // A Subtask's own conversation folds into its card, as a chat of its own. Its events come whole,
    // not as they were made, so their times say nothing of how long anything took.
    const { parent, seq: _s, at: _a, ...inner } = e
    return { ...chat, items: inSubtask(chat.items, parent, (x) => ({ ...x, items: reduce({ ...emptyChat(), items: x.items }, inner).items })) }
  }
  switch (e.type) {
    case 'session': {
      const { type: _t, seq: _s, at: _a, ...fields } = e
      return { ...chat, session: { ...chat.session, ...fields } }
    }
    case 'status':
      return { ...chat, status: e.kind ? { state: e.state, kind: e.kind } : { state: e.state } }
    case 'turn_start':
      return { ...chat, turn: { since: e.at ?? null }, outcome: null, turns: (chat.turns ?? 0) + 1 }
    case 'user':
      return { ...chat, items: [...chat.items, ...packetItems({ t: 'user', id: e.id, text: e.text, ...(e.images?.length ? { images: e.images } : {}) })] }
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
    case 'subtask': {
      // Later events say what changed; the card keeps the rest, and its conversation.
      const { type: _t, seq: _s, at: _a, ...fields } = e
      const old = chat.items.find((x) => x.t === 'subtask' && x.id === e.id)
      return { ...chat, items: upsert(chat.items, { t: 'subtask', items: [], ...old, ...fields }) }
    }
    case 'turn_end': {
      const items = settle(chat.items, e.at)
      const outcome = e.interrupted ? 'interrupted' : e.ok ? 'ok' : 'failed'
      if (outcome === 'ok') return { ...chat, turn: null, outcome, items }
      const detail = e.interrupted ? { interrupted: true } : e.error ? { text: e.error } : { failed: true }
      return { ...chat, turn: null, outcome, items: [...items, { t: 'status', id: `end-${e.seq}`, ...detail }] }
    }
    case 'question': {
      // A plan to approve that the chat already shows as a plan card: its card asks without repeating it.
      const items = foldAsk(chat.items, e)
      const shown = e.kind === 'plan' && chat.items.some((x) => x.t === 'plan' && x.id === e.toolUseId)
      return { ...chat, items: shown ? update(items, e.id, (x) => ({ ...x, planShown: true })) : items }
    }
    case 'approval':
    case 'answered': {
      const items = foldAsk(chat.items, e)
      const denied = e.choice === 'deny' && items.find((x) => x.t === 'approval' && x.id === e.id)?.toolUseId
      if (!denied) return { ...chat, items }
      const decline = (x) => x.t === 'tool' && x.status === 'running' ? { ...x, status: 'declined' } : x
      return { ...chat, items: update(items, denied, decline) }
    }
    case 'exit':
      return {
        ...chat, turn: null, status: { state: 'idle' }, outcome: chat.turn ? 'failed' : chat.outcome,
        items: settle(chat.items, e.at, true),
        ended: { code: e.code, signal: e.signal, stderr: e.stderr ?? '', ...(e.missing ? { missing: e.missing } : {}) },
      }
    default:
      return chat
  }
}
