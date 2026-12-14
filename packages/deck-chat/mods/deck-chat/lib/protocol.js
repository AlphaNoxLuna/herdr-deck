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
//   answer { id, choice }     the person's answer to approval card `id`: 'once' | 'always' | 'deny'.
//   answer { id, answers }    …or to question card `id`: one { picks, other? } per question, picks
//                             being option indexes and other what the person wrote instead. A plan
//                             card has one question whose options are PLAN_OPTIONS.
//   mode   { mode }           switch the agent's permission mode now (Claude: default, acceptEdits,
//                             plan, bypassPermissions; Antigravity: the ids of the session's `modes`).
//   end    {}                 end the agent: the bridge stops the CLI and exits.
//
// Bridge → pane control lines (not numbered, not buffered):
//   welcome  { bridge, reset, last }  bridge: this bridge's id; reset: the replay starts from the
//                                     first event, so drop what came before; last: the newest seq now.
//   replaced {}                       another copy of the pane connected; this connection closes and
//                                     must not reconnect.
//   ping     {}                       every 10 s: Herdr's net socket gives up on a read that waits
//                                     about 30 s, so an idle line would drop.
//
// Bridge → pane events, numbered by `seq` (1, 2, 3… per bridge run), stamped with `at` (the bridge's
// clock, ms) and buffered for replay (lib/server.js). The adapters (lib/adapters.js, one per agent
// family) make them; lib/items.js folds them into the items the pane draws.
//   session     { kind, app, cwd, sessionId?, model?, effort?, models?, permissionMode? }  fields merge
//               into earlier ones. model: the id in use; effort: its level (null: the model takes none);
//               models: what the CLI offers, as lib/models.js describes them. commands: the agent's
//               own / commands, [{ name, about, hint }]; images: it takes pictures. modes: the
//               permission modes the agent itself lists, [{ id, name, about }] (Antigravity's session).
//               catalogs: the other families' models on the bridge's machine, { [kind]: models | null }
//               (null: that CLI isn't there), for a switch to another family (lib/catalogs.js).
//   status      { state: 'idle' | 'working' | 'blocked', kind? }        what OSC 7501 reports too
//   turn_start  {}
//   user        { id, text, images? }            the person's message as the agent got it; images:
//                                                [{ mediaType, ref }], the pictures without their bytes
//   boundary    { kind: 'clear' | 'compact' }    the context was cleared (a new session follows) or compacted
//   meta        { model, effort }                the model and effort a turn runs on, once switched to
//   text_start  { id }                           an answer block begins…
//   text_delta  { id, text }                     …grows…
//   text_end    { id }                           …and is complete
//   thinking_start { id }                        thinking begins, grows and ends the same way
//   thinking_delta { id, text }
//   thinking_end   { id }
//   tool        { id, status, body }             a tool call: status 'running' | 'ok' | 'err', body a card
//                                                of lib/tools.js; a later one with the same id replaces it
//   todo        { todos }                        the agent's todo list now: [{ text, state: 'todo' | 'doing' | 'done' }]
//   plan        { id, md }                       a plan the agent asks to carry out
//   turn_end    { ok, interrupted?, error?, usage?, costUsd?, ms? }   error: the agent's own words;
//                                                interrupted: the person stopped it
//   approval    { id, tool, detail, about?, always? | alwaysEdits?, toolUseId? }
//                                                the agent asks to use a tool and waits. detail: the
//                                                command, file or address; about: what it's for;
//                                                always: what "always allow" lets through for the rest
//                                                of the session, or alwaysEdits: it accepts every edit
//   question    { id, questions: [{ text, header?, options: [{ label, about? }], multi? }], toolUseId? }
//                                                the agent asks the person and waits; multi: several
//                                                options may be picked. Every question also takes words
//                                                of the person's own ("other").
//   question    { id, kind: 'plan', plan, toolUseId? }   the agent asks to leave plan mode and start
//                                                on its plan (Markdown, '' when it wrote none)
//   answered    { id, choice? | answers? | cancelled? }   card `id` was answered (as in `answer`), or
//                                                the agent withdrew it (cancelled: true)
//   subtask     { id, status?, title?, background?, agent?, result?, steps? }   a Subtask: the agent
//                                                handed work to a subagent (Claude's Task tool). id: that
//                                                call's; status 'running' | 'ok' | 'err'; title: what it
//                                                was asked to do; background: it runs on past its turn;
//                                                agent: its agent id; result: its report, once done;
//                                                steps: the tools it used. Fields merge into the card's
//                                                earlier ones.
//   A Subtask's own conversation comes as the events above (user, text_*, thinking_*, tool, todo,
//   subtask) with `parent`: the id of the Subtask they belong to. They fold into its card, never into
//   the main conversation, and come whole rather than streamed.
//   exit        { code, signal, stderr, missing? }  the CLI ended (stderr: its last words; missing: its
//                                                command, when that wasn't found on PATH); the bridge ends after it

/**
 * @typedef {{ picks: number[], other?: string }} Answer
 *
 * @typedef {{ type: 'hello', after: number, bridge: string | null }
 *   | { type: 'send', text: string, images?: { mediaType: string, data: string, ref?: string }[], model?: string, effort?: string }
 *   | { type: 'interrupt' }
 *   | { type: 'clear' }
 *   | { type: 'answer', id: string, choice?: 'once' | 'always' | 'deny', answers?: Answer[] }
 *   | { type: 'mode', mode: string }
 *   | { type: 'end' }} Command
 *
 * @typedef {{ type: 'welcome', bridge: string, reset: boolean, last: number }
 *   | { type: 'replaced' }
 *   | { type: 'ping' }} Control
 *
 * @typedef {{ seq: number, at: number } & (
 *   { type: 'session', kind: string, app: string, cwd: string, sessionId?: string, model?: string, effort?: string | null, models?: object[], permissionMode?: string, commands?: { name: string, about: string, hint: string }[], images?: boolean, modes?: { id: string, name: string, about: string }[], catalogs?: Record<string, object[] | null> }
 *   | { type: 'status', state: 'idle' | 'working' | 'blocked', kind?: string }
 *   | { type: 'turn_start' }
 *   | { type: 'user', id: string, text: string, images?: { mediaType: string, ref?: string }[] }
 *   | { type: 'boundary', kind: 'clear' | 'compact' }
 *   | { type: 'meta', model: string, effort: string | null }
 *   | { type: 'text_start', id: string }
 *   | { type: 'text_delta', id: string, text: string }
 *   | { type: 'text_end', id: string }
 *   | { type: 'thinking_start' | 'thinking_end', id: string }
 *   | { type: 'thinking_delta', id: string, text: string }
 *   | { type: 'tool', id: string, status: 'running' | 'ok' | 'err', body: object }
 *   | { type: 'todo', todos: { text: string, state: 'todo' | 'doing' | 'done' }[] }
 *   | { type: 'plan', id: string, md: string }
 *   | { type: 'turn_end', ok: boolean, interrupted?: boolean, error?: string, usage?: object, costUsd?: number, ms?: number }
 *   | { type: 'exit', code: number | null, signal: string | null, stderr: string, missing?: string }
 *   | { type: 'approval', id: string, tool: string, detail: string, about?: string, always?: string, alwaysEdits?: boolean, toolUseId?: string }
 *   | { type: 'question', id: string, questions: { text: string, header?: string, options: { label: string, about?: string }[], multi?: boolean }[], toolUseId?: string }
 *   | { type: 'question', id: string, kind: 'plan', plan: string, toolUseId?: string }
 *   | { type: 'answered', id: string, choice?: 'once' | 'always' | 'deny', answers?: Answer[], cancelled?: boolean }
 *   | { type: 'subtask', id: string, status?: 'running' | 'ok' | 'err', title?: string, background?: boolean, agent?: string, result?: string, steps?: number }
 * ) & { parent?: string }} ChatEvent
 */

/**
 * The first message file: a chat can start with a message already on its way (a Handoff Packet), which
 * the bridge, started with `--first <file>`, reads and removes, then sends as soon as the agent starts,
 * as the pane's `send` would. The file is one JSON object, { text, model?, effort?, images? } as in
 * `send`, written as ASCII (other characters escaped) so it can be written in pieces cut anywhere.
 */
export function firstText(first) {
  return JSON.stringify(first).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/** A first message file's text as the `send` command it stands for, or null when it holds no message. */
export function firstCommand(text) {
  let m
  try {
    m = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof m?.text !== 'string' || !m.text) return null
  return {
    type: 'send', text: m.text,
    ...(typeof m.model === 'string' && m.model ? { model: m.model } : {}),
    ...(typeof m.effort === 'string' && m.effort ? { effort: m.effort } : {}),
    ...(Array.isArray(m.images) && m.images.length ? { images: m.images } : {}),
  }
}

/** A plan card's options, in order: start accepting edits, start asking before edits, keep planning. */
export const PLAN_OPTIONS = ['edit', 'ask', 'keep']

/** Control lines, which carry no seq and are never buffered. */
export const CONTROL = new Set(['welcome', 'replaced', 'ping'])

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
