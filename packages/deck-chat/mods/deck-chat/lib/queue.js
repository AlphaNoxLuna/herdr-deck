// The messages the person sends while the agent is busy: they wait above the input box and go out
// one per turn, oldest first, as turns end. Stopping a turn holds them until the person sends
// something again. Pure: every function returns a new queue.
//
// A queue: { items: [{ id, text, images }], held, waiting }. `waiting` is the chat's turn count
// (lib/items.js `turns`) when the last message went out: until a turn starts after it, the agent
// only looks ready, so nothing else goes.

export const emptyQueue = () => ({ items: [], held: false, waiting: null })

/** Where a message the person sends goes: 'send' now, or 'queue' behind the agent's work and the
 * messages already waiting. ready: the agent can take a message now. */
export function route(q, { ready }) {
  return ready && q.waiting === null && (!q.items.length || q.held) ? 'send' : 'queue'
}

export const enqueue = (q, msg) => ({ ...q, items: [...q.items, msg] })
export const edit = (q, id, text) => ({ ...q, items: q.items.map((m) => (m.id === id ? { ...m, text } : m)) })
export const remove = (q, id) => ({ ...q, items: q.items.filter((m) => m.id !== id) })

/** The person stopped the turn: what waits stays until they send again. */
export const hold = (q) => ({ ...q, held: true })

/** A message went out when the chat had counted `turns` turns. Sending lifts a hold. */
export const sent = (q, turns) => ({ ...q, held: false, waiting: turns })

/** The queue as the chat now stands: the wait ends when a later turn started, or the line dropped. */
export function observe(q, { turns, live }) {
  return q.waiting !== null && (turns > q.waiting || !live) ? { ...q, waiting: null } : q
}

/** The message due now, taken out: { queue, msg }, or null. */
export function due(q, { ready }) {
  if (!ready || q.held || q.waiting !== null || !q.items.length) return null
  return { queue: { ...q, items: q.items.slice(1) }, msg: q.items[0] }
}

/** Takes one message out to send now ("Send now"): { queue, msg }, or null. */
export function take(q, id) {
  const msg = q.items.find((m) => m.id === id)
  return msg ? { queue: remove(q, id), msg } : null
}
