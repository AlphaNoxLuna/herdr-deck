// Folds the bridge's chat events (lib/protocol.js) into what the chat pane draws: the items of the
// prototype's model (herdr-spike src/lib/chatMock.ts), plus the session, the agent's state and the
// turn in progress. Pure: `reduce(chat, event)` returns a new chat and never changes the old one.
//
// Items, each with an `id`:
//   { t: 'user', text, images? }              what the person sent; images: [{ mediaType, ref }]
//   { t: 'text', md, streaming }              an answer block, growing while streaming
//   { t: 'status', text }                     a line in the agent's own words (a failed turn)
//   { t: 'status', interrupted: true }        the person stopped the turn here
//   { t: 'divider', kind: 'clear' }           the context was cleared here; a new session follows
//   { t: 'meta', model, effort }              the model (by name) and effort a turn runs on
// The rest of the model (thinking, tool, subtask, todo, plan, approval, question)
// comes with the parts of the chat that make them.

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
  /** How the CLI ended ({ code, signal, stderr }), or null while it runs. */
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

/** Every text block stops streaming: its turn is over, however it ended. */
const settle = (items) => (items.some((x) => x.streaming) ? items.map((x) => (x.streaming ? { ...x, streaming: false } : x)) : items)

/** A stopped turn's tools that never reported back count as failed. */
const stopTools = (items) => items.map((x) => (x.t === 'tool' && x.status === 'running' ? { ...x, status: 'err' } : x))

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
    case 'boundary':
      return { ...chat, items: [...chat.items, { t: 'divider', id: `boundary-${e.seq}`, kind: e.kind }] }
    case 'turn_end': {
      const items = settle(chat.items)
      if (e.interrupted) return { ...chat, turn: null, items: [...stopTools(items), { t: 'status', id: `end-${e.seq}`, interrupted: true }] }
      return { ...chat, turn: null, items: e.ok || !e.error ? items : [...items, { t: 'status', id: `end-${e.seq}`, text: e.error }] }
    }
    case 'exit':
      return { ...chat, turn: null, items: settle(chat.items), ended: { code: e.code, signal: e.signal, stderr: e.stderr ?? '' } }
    default:
      return chat
  }
}
