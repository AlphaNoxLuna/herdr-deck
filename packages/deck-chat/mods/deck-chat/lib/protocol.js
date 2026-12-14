// What the bridge and the chat pane say to each other, written down in one place. Both ends import
// this file (the bridge under Node, the pane in Herdr), so it has no imports.
//
// Transport: NDJSON over TCP on 127.0.0.1, one JSON object per line, UTF-8.
//
// Connecting (pane → bridge):
//   1. The first line is the token alone, as the bridge wrote it to its handshake file. A wrong or
//      missing token closes the connection.
//   2. `hello`. The bridge answers `welcome`, then replays every buffered event after `after`, then
//      sends new events as they happen.
//
// Pane → bridge commands, { type, ... }:
//   hello  { after, bridge }  after: the highest seq the pane has (0: none); bridge: the bridge id
//                             those events came from (null: none). Another id replays from the start.
//   send   { text, images?, model?, effort? }  a message from the person to the agent; model and
//                             effort: what they staged in the pickers, which the bridge switches to before
//                             the message. images: [{ mediaType, data (base64), ref }], pictures sent
//                             ahead of the text; ref is the pane's own copy, handed back in `user`.
//   interrupt {}              stop the turn in progress (the stop button, Esc). Esc pressed in the host
//                             terminal (what `hc interrupt` does) does the same.
//   clear  {}                 /clear: a new session in the same chat, as a turn of its own.
//   end    {}                 end the agent: the bridge stops the CLI and exits.
//
// Bridge → pane control lines (not numbered, not buffered):
//   welcome  { bridge, reset, last }  bridge: this bridge's id; reset: the replay starts from the
//                                     first event, so drop what came before; last: the newest seq now.
//   replaced {}                       another copy of the pane connected; this connection closes and
//                                     must not reconnect.
//
// Bridge → pane events, numbered by `seq` (1, 2, 3… per bridge run), stamped with `at` (the bridge's
// clock, ms) and buffered for replay (lib/server.js). The adapters (lib/adapters.js, one per agent
// family) make them; lib/items.js folds them into the items the pane draws.
//   session     { kind, app, cwd, sessionId?, model?, effort?, models?, permissionMode? }  fields merge
//               into earlier ones. model: the id in use; effort: its level (null: the model takes none);
//               models: what the CLI offers, as lib/models.js describes them. commands: the agent's
//               own / commands, [{ name, about, hint }]; images: it takes pictures.
//   status      { state: 'idle' | 'working' | 'blocked', kind? }        what OSC 7501 reports too
//   turn_start  {}
//   user        { id, text, images? }            the person's message as the agent got it; images:
//                                                [{ mediaType, ref }], the pictures without their bytes
//   boundary    { kind: 'clear' }                the context was cleared; a new session follows
//   meta        { model, effort }                the model and effort a turn runs on, once switched to
//   text_start  { id }                           an answer block begins…
//   text_delta  { id, text }                     …grows…
//   text_end    { id }                           …and is complete
//   turn_end    { ok, interrupted?, error?, usage?, costUsd?, ms? }   error: the agent's own words;
//                                                interrupted: the person stopped it
//   exit        { code, signal, stderr }         the CLI ended (stderr: its last words); the bridge ends after it

/**
 * @typedef {{ type: 'hello', after: number, bridge: string | null }
 *   | { type: 'send', text: string, images?: { mediaType: string, data: string, ref?: string }[], model?: string, effort?: string }
 *   | { type: 'interrupt' }
 *   | { type: 'clear' }
 *   | { type: 'end' }} Command
 *
 * @typedef {{ type: 'welcome', bridge: string, reset: boolean, last: number }
 *   | { type: 'replaced' }} Control
 *
 * @typedef {{ seq: number, at: number } & (
 *   { type: 'session', kind: string, app: string, cwd: string, sessionId?: string, model?: string, effort?: string | null, models?: object[], permissionMode?: string, commands?: { name: string, about: string, hint: string }[], images?: boolean }
 *   | { type: 'status', state: 'idle' | 'working' | 'blocked', kind?: string }
 *   | { type: 'turn_start' }
 *   | { type: 'user', id: string, text: string, images?: { mediaType: string, ref?: string }[] }
 *   | { type: 'boundary', kind: 'clear' }
 *   | { type: 'meta', model: string, effort: string | null }
 *   | { type: 'text_start', id: string }
 *   | { type: 'text_delta', id: string, text: string }
 *   | { type: 'text_end', id: string }
 *   | { type: 'turn_end', ok: boolean, interrupted?: boolean, error?: string, usage?: object, costUsd?: number, ms?: number }
 *   | { type: 'exit', code: number | null, signal: string | null, stderr: string })} ChatEvent
 */

/** Control lines, which carry no seq and are never buffered. */
export const CONTROL = new Set(['welcome', 'replaced'])

/**
 * Splits a byte stream into lines, cutting at newline bytes before decoding so a character split
 * across two reads stays whole. `decode(Uint8Array) → string`. Returns `push(chunk) → string[]`.
 */
export function createLineReader(decode) {
  let pending = new Uint8Array(0)
  return (chunk) => {
    const all = new Uint8Array(pending.length + chunk.length)
    all.set(pending, 0)
    all.set(chunk, pending.length)
    const lines = []
    let start = 0
    for (let i = 0; i < all.length; i++) {
      if (all[i] !== 10) continue
      if (i > start) lines.push(decode(all.subarray(start, i)))
      start = i + 1
    }
    pending = all.slice(start)
    return lines
  }
}
