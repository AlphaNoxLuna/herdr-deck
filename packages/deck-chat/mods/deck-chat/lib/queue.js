import { carriedEffort, catalogsOf, effortsOf } from './models.js'

export const emptyQueue = () => ({ items: [], editing: null, held: null, pending: null, dispatchedAtTurn: null, completed: null })

function message({ clear: _clear, ...msg }, text = msg.text) {
  text = text.trim()
  const type = text === '/clear' && !msg.images?.length ? 'clear' : 'send'
  const revision = (msg.revision ?? 0) + Number(text !== msg.text)
  return { ...msg, type, text, revision }
}

/** A queued model is the one shown at submission, even if the picker changes before dispatch. */
export function targetFor(session, staged) {
  const kind = staged.kind ?? session.kind
  const model = staged.model ?? session.model
  const effort = staged.effort ?? (kind === session.kind && model === session.model
    ? session.effort : carriedEffort(session.effort, effortsOf(catalogsOf(session), kind, model)))
  return { kind, model, effort, staged, permissionMode: session.permissionMode }
}

/** Only a direct send to an older bridge needs local picture references. */
export function commandFor(msg, session, { legacy = false } = {}) {
  const requestId = `${msg.id}-${msg.revision ?? 0}`
  if (msg.type === 'clear') return { type: 'clear', requestId }
  const images = msg.images?.map(({ mediaType, data, preview, ref }) => legacy ? { mediaType, data, ref } : { mediaType, data, preview })
  const { model, effort, staged } = msg.target ?? {}
  return {
    type: 'send', requestId, text: msg.text,
    ...(images?.length ? { images } : {}),
    ...(model && (staged?.model || model !== session.model) ? { model } : {}),
    ...(effort && (staged?.effort || model !== session.model || effort !== session.effort) ? { effort } : {}),
  }
}

export const available = (q) => !q.pending && q.dispatchedAtTurn === null && !q.editing
export const route = (q, { ready }) => ready && available(q) && !q.items.length ? 'send' : 'queue'
export const enqueue = (q, msg) => ({ ...q, items: [...q.items, message(msg)] })

/** The current edit stays separate from the saved message, including while the field loses focus. */
export function editing(q, id, text) {
  if (id && !q.items.some((m) => m.id === id)) return q
  return { ...q, editing: id ? { id, text } : null }
}
export const edit = (q, id, text) => ({
  ...q, editing: null, items: q.items.map((m) => m.id === id ? message(m, text) : m),
})

export function remove(q, id) {
  const items = q.items.filter((m) => m.id !== id)
  return { ...q, items, held: items.length ? q.held : null, editing: q.editing?.id === id ? null : q.editing }
}

export const hold = (q, reason = 'stopped') => ({ ...q, held: reason })
export const resume = (q) => ({ ...q, held: null })

/** Sending one item by hand does not release a held backlog. */
export const sent = (q, turns, pending = null) => ({ ...q, pending, dispatchedAtTurn: turns, held: q.items.length ? q.held : null })

/** A rejected or uncertain delivery stays available for explicit recovery, ahead of any later drafts. */
export function delivered(q, accepted) {
  if (!q.pending) return q
  if (accepted === 'duplicate') return { ...q, pending: null, dispatchedAtTurn: null, held: q.items.length ? 'delivery' : null }
  if (accepted) return { ...q, pending: null }
  return { ...q, pending: null, dispatchedAtTurn: null, held: 'delivery', items: [q.pending, ...q.items] }
}

/** A new pane has no proof that a pending message reached the old bridge. Never retry on mount. */
export function restoreQueue(saved) {
  if (!saved) return emptyQueue()
  const q = delivered({ ...emptyQueue(), ...saved, dispatchedAtTurn: null }, false)
  return { ...q, items: q.items.map((m) => message(m)), held: q.items.length ? q.held || 'offline' : null }
}

/** Only a new turn outcome can pause the queue. Replaying idle after a manual resume is harmless. */
export function observe(q, { turns, live, ended, outcome }) {
  if (!live || ended) {
    if (q.dispatchedAtTurn === null && (!q.items.length || q.held)) return q
    return { ...q, dispatchedAtTurn: null, held: q.held || (q.items.length ? 'offline' : null) }
  }
  if (q.dispatchedAtTurn !== null && turns > q.dispatchedAtTurn) q = { ...q, dispatchedAtTurn: null }
  if (!outcome || q.completed === turns) return q
  const held = q.held || (outcome === 'ok' || !q.items.length ? null : outcome)
  return { ...q, completed: turns, held }
}

/** Only an unheld, saved head can go automatically. */
export const due = (q, { ready }) => ready && !q.held && q.items.length ? take(q, q.items[0].id) : null

export function take(q, id) {
  if (!available(q)) return null
  const msg = q.items.find((m) => m.id === id)
  return msg ? { queue: remove(q, id), msg } : null
}
