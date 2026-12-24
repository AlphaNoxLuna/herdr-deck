// What every adapter (lib/claude.js, lib/codex.js, lib/agy.js) does the same way, whatever its CLI's
// protocol: telling the pane what changed about the session, waiting for answers to its own
// requests, keeping the CLI's last words for the exit event, and echoing the person's message. Pure.
import { previewBytes } from './previews.js'

/** How much of a CLI's stderr is kept for the exit event: its last words, not its whole life. */
export const STDERR_KEEP = 2000

/** `kept` stderr with `text` added, its end kept. */
export const lastWords = (kept, text) => (kept + text).slice(-STDERR_KEEP)

/**
 * What the pane was last told about the session (`session`), and `tell(fields)`, which tells it the
 * fields that changed (undefined: unknown, left out), so an unchanged report says nothing.
 */
export function sessionTeller(io) {
  const session = {}
  const tell = (fields) => {
    const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== undefined && JSON.stringify(session[k]) !== JSON.stringify(v)))
    if (!Object.keys(changed).length) return
    Object.assign(session, changed)
    io.emit({ type: 'session', ...changed })
  }
  return { session, tell }
}

/** Requests sent to the CLI and waiting for its answer, by id. */
export function waitList() {
  const waiting = new Map()
  return {
    /** The answer to request `id`, once it comes. */
    wait: (id) => new Promise((resolve, reject) => waiting.set(id, { resolve, reject })),
    /** Request `id` was answered: with `error` (an Error) or `result`. False when nothing waits on it. */
    settle(id, error, result) {
      const w = waiting.get(id)
      if (!w) return false
      waiting.delete(id)
      if (error) w.reject(error)
      else w.resolve(result)
      return true
    },
    /** The CLI ended: everything still waiting fails with `error`. */
    failAll(error) {
      for (const w of waiting.values()) w.reject(error)
      waiting.clear()
    },
  }
}

/** The replay log needs only the words and small previews, never the original pictures or paths. */
export function userEcho(id, { text, images = [] }) {
  const picture = ({ mediaType, preview }) => previewBytes(preview) ? { mediaType, preview } : { mediaType }
  return { type: 'user', id, text, ...(images.length ? { images: images.map(picture) } : {}) }
}
