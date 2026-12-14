// Antigravity's tools as chat cards (lib/tools.js), live and in history. Live, `agy acp` reports a
// call as an ACP tool call: agy's own tool name and arguments (capitalised keys, as `Path` or
// `CommandLine`), its ACP kind and title, and once done its raw output and, for an edit, the whole
// file before and after. Its transcript (history) holds the same name and arguments, each value
// written as JSON, and the result as text. The todo list is a tool here too (update_steps), and so
// is a question (ask_question), which the agent then asks through an elicitation (lib/agy.js).
import { tail, head, addedDiff, replaceDiff, fileDiff, editBody } from './tools.js'
import { commandResult } from './sessionlog.js'

/** Tools that are no card: the todo list shows update_steps, a question card ask_question. */
const ELSEWHERE = new Set(['update_steps', 'ask_question'])
const EDITS = new Set(['edit_file', 'write_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content'])
const WRITES = new Set(['write_file', 'write_to_file'])

/** A transcript's arguments as the live ones: each value is written there as JSON. */
export function agyArgs(args) {
  const out = {}
  for (const [k, v] of Object.entries(args ?? {})) {
    if (typeof v !== 'string') {
      out[k] = v
      continue
    }
    try {
      out[k] = JSON.parse(v)
    } catch {
      out[k] = v
    }
  }
  return out
}

/** The family a call belongs to: agy's tool name first, else its ACP kind. */
function sort(name, kind) {
  if (ELSEWHERE.has(name)) return null
  if (name === 'run_command' || (!name && kind === 'execute')) return 'command'
  if (EDITS.has(name) || (!name && kind === 'edit')) return 'edit'
  if (name === 'read_file' || name === 'view_file' || (!name && kind === 'read')) return 'read'
  return 'other'
}

const text = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const pathOf = (args, locations) => text(args.Path ?? args.TargetFile ?? args.AbsolutePath ?? args.file_path ?? locations?.[0]?.path)

/** What a call is about, in a line: the summary agy writes for it, else the first of the usual fields. */
function gist(args, title) {
  const pick = ['toolSummary', 'Prompt', 'query', 'Query', 'Message', 'Url', 'Action', 'Name', 'Description', 'TaskId']
    .map((k) => args?.[k])
    .find((v) => typeof v === 'string' && v.trim())
    ?? Object.values(args ?? {}).find((v) => typeof v === 'string' && v.trim())
    ?? title
    ?? ''
  const line = String(pick).trim().split('\n')[0]
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

/** The change an edit call means, before agy says how the file came out. */
function plannedDiff(name, args) {
  if (WRITES.has(name)) return addedDiff(text(args.Content ?? args.CodeContent))
  const chunks = args.Edits ?? args.ReplacementChunks
  if (Array.isArray(chunks)) return chunks.map((e) => replaceDiff(text(e?.Target ?? e?.TargetContent), text(e?.Replacement ?? e?.ReplacementContent))).join('\n')
  return replaceDiff(text(args.Target ?? args.TargetContent), text(args.Replacement ?? args.ReplacementContent))
}

/**
 * The card a call shows as while it runs, or null for none. args: its arguments (live, or decoded
 * with agyArgs); acp: { kind, title, locations } as `agy acp` reports the call.
 */
export function agyCard(name, args = {}, acp = {}) {
  const family = sort(name, acp.kind)
  if (family === 'command') return { kind: 'command', cmd: text(args.CommandLine ?? args.command ?? acp.title), output: '' }
  if (family === 'edit') return editBody(pathOf(args, acp.locations), plannedDiff(name, args))
  if (family === 'read') return { kind: 'read', path: pathOf(args, acp.locations) }
  if (family === 'other') return { kind: 'other', name: name || text(acp.title) || text(acp.kind), summary: gist(args, acp.title), output: '' }
  return null
}

/** A result without the times agy puts before it (`Created At:`, `Completed At:`, `Duration:`). */
const unstamped = (s) => text(s).replace(/^(?:(?:Created At|Completed At|Duration):[^\n]*\n?)+/, '')

/** How many lines a read showed, from its "Showing lines a-b of n". */
function readLines(s) {
  const m = /Showing lines (\d+)-(\d+) of \d+/.exec(text(s))
  return m ? Number(m[2]) - Number(m[1]) + 1 : null
}

/**
 * The card once the call ended, from what it printed (`said`) and how it ended: { status, body }.
 * diff: the edit's own diff, when agy reported the file before and after.
 */
function done(name, args, acp, said, { failed = false, exit = null, diff = null } = {}) {
  const card = agyCard(name, args, acp)
  if (!card) return null
  if (card.kind === 'command') {
    const r = commandResult(unstamped(said))
    const code = typeof exit === 'number' ? exit : r.exitCode
    const { text: output, earlier } = tail(r.output.replace(/\r/g, ''))
    return {
      status: !failed && (code === 0 || code === null) ? 'ok' : 'err',
      body: { ...card, output, ...(code !== null ? { exit: code } : {}), ...(earlier ? { earlier } : {}) },
    }
  }
  const words = unstamped(said).trim()
  if (failed) {
    const { kind, ...rest } = card
    return { status: 'err', body: { kind, ...rest, ...(kind === 'other' ? { output: words } : { error: words }) } }
  }
  if (card.kind === 'edit') return { status: 'ok', body: diff === null ? card : editBody(card.path, diff) }
  if (card.kind === 'read') {
    const n = readLines(words)
    return { status: 'ok', body: { ...card, ...(n !== null ? { lines: n } : {}) } }
  }
  const { text: output, more } = head(words)
  return { status: 'ok', body: { ...card, output, ...(more ? { more } : {}) } }
}

/** The words of an ACP tool call's content: its text blocks. */
const contentText = (content) => (Array.isArray(content) ? content : [])
  .map((c) => (c?.type === 'content' && c.content?.type === 'text' ? c.content.text : ''))
  .filter(Boolean)
  .join('\n')

/**
 * A live tool call as `agy acp` reports it so far (its tool_call and tool_call_update fields merged):
 * { status: 'running' | 'ok' | 'err', body }, or null for no card.
 */
export function agyLive(call) {
  const name = call.name ?? ''
  const args = call.args ?? call.rawInput ?? {}
  const acp = { kind: call.kind, title: call.title, locations: call.locations }
  if (call.status !== 'completed' && call.status !== 'failed') {
    const body = agyCard(name, args, acp)
    return body ? { status: 'running', body } : null
  }
  const raw = call.rawOutput
  const said = typeof raw === 'string' ? raw : typeof raw?.output === 'string' ? raw.output : contentText(call.content)
  const change = (Array.isArray(call.content) ? call.content : []).find((c) => c?.type === 'diff')
  return done(name, args, acp, said || contentText(call.content), {
    failed: call.status === 'failed',
    exit: typeof raw?.exit_code === 'number' ? raw.exit_code : null,
    diff: change ? fileDiff(change.oldText, change.newText) : null,
  })
}

/** A transcript call's card once its result came (lib/sessionlog.js `result`): { status, body } or null. */
export function agyResult(name, args, said, isError) {
  return done(name, args, {}, said, { failed: Boolean(isError) })
}

/** update_steps' list: pending, in progress and done as todo, doing and done. */
export function agyTodos(args) {
  const steps = typeof args?.steps === 'string' ? agyArgs({ steps: args.steps }).steps : args?.steps
  const state = { done: 'done', completed: 'done', in_progress: 'doing' }
  return (Array.isArray(steps) ? steps : []).map((s) => ({ text: text(s?.title), state: state[s?.status] ?? 'todo' }))
}

/** ask_question's questions as a question card asks them (lib/protocol.js `question`). */
export function agyQuestions(args) {
  const qs = typeof args?.questions === 'string' ? agyArgs({ questions: args.questions }).questions : args?.questions
  return (Array.isArray(qs) ? qs : []).map((q) => ({
    text: text(q?.question),
    options: (Array.isArray(q?.options) ? q.options : []).map((o) => ({ label: text(o) })),
    ...(q?.is_multi_select ? { multi: true } : {}),
  }))
}

/** The file line an entry came from (lib/sessionlog.js ids start `l<line>`). */
const lineOf = (id) => Number(/^l(\d+)/.exec(id)?.[1] ?? 0)

/** Whole seconds between two log timestamps, at least one; 0 when either is unknown. */
function secs(from, to) {
  const a = Date.parse(from ?? '')
  const b = Date.parse(to ?? '')
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(1, Math.round((b - a) / 1000)) : 0
}

/**
 * A transcript's entries (lib/sessionlog.js) as the chat's items, the way lib/agy.js and
 * lib/items.js make them live. Every id starts with `h:`, so none meets a live one.
 */
export function agyHistoryItems(entries) {
  const items = []
  /** Calls by id: { name, input, index of their item (or -1) }. */
  const calls = new Map()
  let before = null
  for (const e of entries) {
    const id = `h:${e.id}`
    const line = lineOf(e.id)
    if (e.kind === 'user') items.push({ t: 'user', id, text: e.text, line })
    else if (e.kind === 'handoff') items.push({ t: 'divider', id, kind: 'handoff', from: e.program ?? e.from, model: e.model, line })
    else if (e.kind === 'agent') items.push({ t: 'text', id, md: e.text, streaming: false, line })
    else if (e.kind === 'thinking') items.push({ t: 'thinking', id, text: e.text, secs: secs(before, e.at), live: false, line })
    else if (e.kind === 'boundary') items.push({ t: 'divider', id, kind: e.boundary, line })
    else if (e.kind === 'error' && !e.aborted && e.text) items.push({ t: 'status', id, text: e.text, line })
    else if (e.kind === 'tool') {
      const input = agyArgs(e.input)
      let index = -1
      if (e.name === 'update_steps') {
        const i = items.findIndex((x) => x.t === 'todo')
        if (i >= 0) items.splice(i, 1)
        items.push({ t: 'todo', id: 'h:todo', todos: agyTodos(input), line })
      } else if (e.name === 'ask_question') {
        index = items.push({ t: 'question', id: `h:${e.call}`, questions: agyQuestions(input), cancelled: true, line }) - 1
      } else {
        const body = agyCard(e.name, input)
        if (body) index = items.push({ t: 'tool', id: `h:${e.call}`, status: 'running', body, line }) - 1
      }
      calls.set(e.call, { name: e.name, input, index })
    } else if (e.kind === 'result' && !e.running) {
      const call = calls.get(e.call)
      if (!call) continue
      calls.delete(e.call)
      const x = items[call.index]
      if (x?.t === 'tool') {
        const r = agyResult(call.name, call.input, e.text, e.isError)
        if (r) items[call.index] = { ...x, ...r }
      } else if (x?.t === 'question' && !e.isError) {
        // "A1: <the answer>" per question, the picks and the person's own words as one text.
        const said = unstamped(e.text)
        const { cancelled: _c, ...card } = x
        items[call.index] = { ...card, answer: card.questions.map((_q, i) => ({ picks: [], other: new RegExp(`^A${i + 1}: (.*)$`, 'm').exec(said)?.[1] ?? '' })) }
      }
    }
    if (e.at) before = e.at
  }
  // A call whose result never came was cut short.
  return items.map((x) => (x.t === 'tool' && x.status === 'running' ? { ...x, status: 'err' } : x))
}
