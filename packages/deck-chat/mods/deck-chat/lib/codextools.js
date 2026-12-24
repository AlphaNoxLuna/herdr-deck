// Codex's thread items as chat cards (lib/tools.js) and items: what `codex app-server` reports while a
// turn runs (lib/codex.js), and what its session file, the rollout, keeps of it (lib/history.js). Also
// the shapes the adapter needs to speak Codex's language: its models, its permission presets (an
// approval policy and a sandbox), and its questions. Pure, no I/O.
//
// Items come as the app-server's ThreadItem: { type, id, ... } in camelCase (generated schema,
// `codex app-server generate-json-schema`). A paginated rollout (Codex 0.177 on) writes the same items
// in its `event_msg` `item_completed` records, with PascalCase types and snake_case fields; fromRollout
// turns those into ThreadItems, so history and the live chat draw them the same way.
import { tail, head, editBody, addedDiff, putTodo } from './tools.js'
import { decodeSessionLog, commandResult } from './sessionlog.js'

// ---- commands

const SHELL = /^(?:\S*\/)?(?:ba|z|da|k)?sh\s+-l?c\s+([\s\S]+)$/

/** One shell word as the shell reads it ('…', "…", \x and bare text); null when `s` is more than one word. */
function shellWord(s) {
  let out = ''
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === "'") {
      const j = s.indexOf("'", i + 1)
      if (j < 0) return null
      out += s.slice(i + 1, j)
      i = j + 1
    } else if (c === '"') {
      let j = i + 1
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && /["\\$`]/.test(s[j + 1] ?? '')) j++
        out += s[j++]
      }
      if (j >= s.length) return null
      i = j + 1
    } else if (c === '\\') {
      out += s[i + 1] ?? ''
      i += 2
    } else if (/\s/.test(c)) {
      return null
    } else {
      out += c
      i++
    }
  }
  return out
}

/**
 * The command as the model wrote it, without the login shell Codex runs it under: the app-server
 * says `/bin/zsh -lc 'touch b.txt'`, a rollout ["/bin/zsh", "-lc", "touch b.txt"].
 */
export function shellCommand(command) {
  if (Array.isArray(command)) {
    const shell = command.length >= 3 && /(^|\/)(?:ba|z|da|k)?sh$/.test(command[0]) && /^-l?c$/.test(command[1])
    return (shell ? command.slice(2) : command).join(' ')
  }
  const s = String(command ?? '').trim()
  const m = SHELL.exec(s)
  return (m && shellWord(m[1].trim())) ?? s
}

/** A command's card while it runs: Codex says which ones only read a file or search. */
function commandCard(item) {
  const cmd = shellCommand(item.command)
  const acts = Array.isArray(item.commandActions) ? item.commandActions : []
  const one = acts.length === 1 ? acts[0] : null
  if (one?.type === 'read' && one.path) return { kind: 'read', path: String(one.path) }
  if (one?.type === 'search') return { kind: 'search', pattern: cmd, hits: '' }
  return { kind: 'command', cmd, output: '' }
}

/** A command item as a card: { status, body }. */
function commandDone(item) {
  const card = commandCard(item)
  if (item.status === 'inProgress' || !item.status) return { status: 'running', body: card }
  if (item.status === 'declined') return { status: 'declined', body: card }
  const said = String(item.aggregatedOutput ?? '')
  const exit = typeof item.exitCode === 'number' ? item.exitCode : undefined
  if (card.kind === 'command') return shellResult(card, said, exit, item.status === 'failed')
  if (exit === undefined && item.status !== 'failed') return { status: 'unknown', body: card }
  if (card.kind === 'search') {
    // grep and rg exit 1 when nothing matched: no hits, not a failure.
    if (exit === 0 || (exit === 1 && !said.trim())) {
      const { text: hits, more } = head(exit === 0 ? said : '')
      return { status: 'ok', body: { ...card, hits, ...(more ? { more } : {}) } }
    }
    return { status: 'err', body: { ...card, error: said.trim() } }
  }
  if (exit !== 0) return { status: 'err', body: { ...card, error: said.trim() } }
  const n = said.replace(/\n$/, '').split('\n').length
  return { status: 'ok', body: { ...card, ...(said ? { lines: n } : {}) } }
}

/** A command can have partial output without an exit code, including in older rollouts. */
function shellResult(card, said, exit, failed) {
  const { text: output, earlier } = tail(said)
  return {
    status: failed ? 'err' : exit == null ? 'unknown' : exit === 0 ? 'ok' : 'err',
    body: { ...card, output, ...(exit == null ? {} : { exit }), ...(earlier ? { earlier } : {}) },
  }
}

// ---- file changes

const lines = (text) => String(text ?? '').replace(/\n$/, '').split('\n')

/** A change's diff: an update comes as unified hunks; a new file as its content; a deleted one as nothing or its old content. */
function changeDiff(c) {
  const type = c?.kind?.type
  if (type === 'add') return addedDiff(c.diff)
  if (type === 'delete') return c.diff ? lines(c.diff).map((l) => `-${l}`).join('\n') : ''
  return String(c?.diff ?? '')
}

/** An item's status as a card's. */
const statusOf = (s) => (s === 'completed' ? 'ok' : s === 'declined' ? 'declined' : s === 'inProgress' || !s ? 'running' : 'err')

/** A file change item's cards, one per file: the first goes by the item's id, the others by `<id>:<n>`. */
function changeCards(item) {
  const status = statusOf(item.status)
  return (item.changes ?? []).map((c, i) => ({
    id: i ? `${item.id}:${i}` : item.id,
    status,
    body: editBody(c.kind?.move_path ?? c.path ?? '', changeDiff(c)),
  }))
}

// ---- other tools

/** What a call is about, in a line: the first string among its arguments. */
function gist(args) {
  const pick = typeof args === 'string' ? args
    : ['query', 'url', 'path', 'file_path', 'command', 'cmd', 'pattern', 'prompt']
      .map((k) => args?.[k]).find((v) => typeof v === 'string' && v.trim())
      ?? Object.values(args ?? {}).find((v) => typeof v === 'string' && v.trim())
      ?? ''
  const line = String(pick).trim().split('\n')[0]
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

const textOf = (content) => (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text' || c?.type === 'inputText').map((c) => c.text ?? '').join('\n')

/** A tool with no card of its own: its name, the gist of its arguments, and what it gave back. */
function otherCard(item, name, output, error) {
  const status = statusOf(item.status)
  const { text, more } = head(output)
  return { status: error ? 'err' : status, body: { kind: 'other', name, summary: gist(item.arguments), output: error || text, ...(more ? { more } : {}) } }
}

/**
 * The cards an item shows as, live or from history: [{ id, status, body }].
 * [] for an item that is no card (messages, thinking, Subtasks, compaction: they are items of their own).
 */
export function codexCards(item) {
  if (!item?.id) return []
  switch (item.type) {
    case 'commandExecution':
      return [{ id: item.id, ...commandDone(item) }]
    case 'fileChange':
      return changeCards(item)
    case 'mcpToolCall':
      return [{ id: item.id, ...otherCard(item, `${item.server} · ${item.tool}`, textOf(item.result?.content), item.error?.message) }]
    case 'dynamicToolCall':
      return [{ id: item.id, ...otherCard(item, String(item.tool ?? ''), textOf(item.contentItems), item.success === false ? 'failed' : '') }]
    case 'webSearch': {
      const a = item.action ?? {}
      const pattern = item.query || a.query || a.url || a.pattern || ''
      const hits = (item.results ?? []).map((r) => [r?.title, r?.url].filter(Boolean).join(' — ')).filter(Boolean).join('\n')
      return [{ id: item.id, status: item.completedAtMs || hits ? 'ok' : 'running', body: { kind: 'search', pattern, hits } }]
    }
    case 'imageView':
      return [{ id: item.id, status: 'ok', body: { kind: 'read', path: String(item.path ?? '') } }]
    default:
      return []
  }
}

// ---- Subtasks

/** What a Subtask's card says, from the call that started it: its prompt's first line. */
export function codexSubtask(item) {
  const title = String(item?.prompt ?? '').trim().split('\n')[0]
  return { title: title.length > 200 ? `${title.slice(0, 199)}…` : title }
}

/**
 * A Subtask of Codex's newer multi-agent tools (v2, the models' default from GPT-6 on): they start a
 * subagent by a task name and say so in `subAgentActivity` items, with no prompt to show (it goes
 * encrypted), so the card is named after the task. "/root/count_ls_entries" → "count ls entries".
 */
export function codexActivity(item) {
  const name = String(item?.agentPath ?? '').split('/').filter(Boolean).pop() ?? ''
  return { title: name.replace(/_/g, ' ') }
}

/** The card's status after a subAgentActivity item: started or sent more, running; interrupted, failed; completed, done. */
export const activityStatus = (kind) => ({ started: 'running', interacted: 'running', interrupted: 'err', completed: 'ok' })[kind] ?? null

/** How Subtasks ended, from a collaboration item's agent states: [{ thread, status: 'ok' | 'err', result }]. */
export function codexAgentsDone(item) {
  const out = []
  for (const [thread, s] of Object.entries(item?.agentsStates ?? {})) {
    if (s?.status === 'completed') out.push({ thread, status: 'ok', result: String(s.message ?? '') })
    else if (s?.status === 'errored' || s?.status === 'notFound') out.push({ thread, status: 'err', result: String(s.message ?? '') })
  }
  return out
}

// ---- the person's words

/** A user message item's words (pictures and mentions left out). */
export function userText(item) {
  return (item?.content ?? []).filter((c) => c?.type === 'text').map((c) => c.text ?? '').join('\n').trim()
}

/** A reasoning item's summary, its parts a paragraph each; its raw text when it has no summary. */
export function reasoningText(item) {
  const parts = (item?.summary?.length ? item.summary : item?.content) ?? []
  return parts.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).filter((p) => p.trim()).join('\n\n')
}

// ---- questions

/** request_user_input's questions as a question card asks them (lib/protocol.js `question`). */
export function codexQuestions(params) {
  return (params?.questions ?? []).map((q) => ({
    text: String(q.question ?? ''),
    ...(q.header ? { header: q.header } : {}),
    options: (q.options ?? []).map((o) => (o.description ? { label: o.label, about: o.description } : { label: o.label })),
  }))
}

/** The person's answers (one { picks, other? } per question) as request_user_input's reply, or null. */
export function codexAnswers(params, answers) {
  const qs = params?.questions ?? []
  if (!Array.isArray(answers) || answers.length !== qs.length) return null
  const said = (q, a) => [...(a.picks ?? []).map((i) => q.options?.[i]?.label).filter(Boolean), ...(a.other?.trim() ? [a.other.trim()] : [])]
  return { answers: Object.fromEntries(qs.map((q, i) => [q.id, { answers: said(q, answers[i]) }])) }
}

// ---- models

/**
 * `model/list` as the pickers' models (lib/models.js), with what the adapter needs besides: whether
 * it takes pictures and the effort it uses unless told. A model whose only level is "none" takes none.
 */
export function codexModels(list) {
  return (list ?? []).filter((m) => m && !m.hidden).map((m) => {
    const levels = (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort).filter(Boolean)
    const efforts = levels.length === 1 && levels[0] === 'none' ? [] : levels
    return {
      id: m.model ?? m.id,
      name: m.displayName || m.model || m.id,
      efforts,
      images: (m.inputModalities ?? ['text', 'image']).includes('image'),
      effort: efforts.includes(m.defaultReasoningEffort) ? m.defaultReasoningEffort : null,
      ...(m.isDefault ? { isDefault: true } : {}),
    }
  })
}

// ---- permission presets

/** The presets the permission picker lists, in order: what Codex asks about, and where its sandbox lets it write. */
export const CODEX_MODES = ['read-only', 'auto', 'full-access']
const PRESETS = {
  'read-only': { approvalPolicy: 'on-request', sandbox: 'readOnly' },
  auto: { approvalPolicy: 'on-request', sandbox: 'workspaceWrite' },
  'full-access': { approvalPolicy: 'never', sandbox: 'dangerFullAccess' },
}
/** A sandbox policy's type as thread/start's `sandbox` names it. */
export const SANDBOX_MODE = { readOnly: 'read-only', workspaceWrite: 'workspace-write', dangerFullAccess: 'danger-full-access' }

/**
 * The preset an approval policy and sandbox policy (as Codex reports them) make, or, when they are
 * none of the presets (the person's config may say anything), the two in a line, e.g.
 * "untrusted · read-only".
 */
export function codexMode(approvalPolicy, sandboxPolicy) {
  const sandbox = sandboxPolicy?.type
  const found = CODEX_MODES.find((m) => PRESETS[m].approvalPolicy === approvalPolicy && PRESETS[m].sandbox === sandbox)
  if (found) return found
  const ask = typeof approvalPolicy === 'string' ? approvalPolicy : approvalPolicy ? 'granular' : '?'
  return `${ask} · ${SANDBOX_MODE[sandbox] ?? sandbox ?? '?'}`
}

/**
 * What turn/start carries for preset `mode`: { approvalPolicy, sandboxPolicy }. `now` is what is in
 * use; a sandbox of the same kind keeps its settings (writable roots, network) from the person's config.
 * null: no such preset.
 */
export function codexPolicy(mode, now) {
  const p = PRESETS[mode]
  if (!p) return null
  return { approvalPolicy: p.approvalPolicy, sandboxPolicy: now?.sandboxPolicy?.type === p.sandbox ? now.sandboxPolicy : { type: p.sandbox } }
}

// ---- the rollout

const camel = (s) => String(s ?? '').replace(/_([a-z])/g, (_, c) => c.toUpperCase())

/** A rollout agent state ("pending_init", { completed: "…" }, { errored: "…" }) as the app-server's { status, message }. */
function agentState(s) {
  if (typeof s === 'string') return { status: camel(s), message: null }
  const [k, v] = Object.entries(s ?? {})[0] ?? []
  return { status: camel(k ?? 'unknown'), message: typeof v === 'string' ? v : null }
}

/**
 * An `item_completed` record's item (PascalCase type, snake_case fields) as the ThreadItem the
 * app-server sends for it; null for kinds the chat doesn't show.
 */
export function fromRollout(r) {
  if (!r || typeof r !== 'object') return null
  const id = r.id
  switch (r.type) {
    case 'UserMessage':
      return {
        type: 'userMessage', id,
        content: (r.content ?? []).map((c) => (c?.type === 'image' ? { type: 'image', url: c.image_url ?? c.url } : c?.type === 'local_image' ? { type: 'localImage', path: c.path } : c)),
      }
    case 'AgentMessage':
      return { type: 'agentMessage', id, text: (r.content ?? []).map((c) => c?.text ?? '').join(''), phase: r.phase ?? null }
    case 'Reasoning':
      return { type: 'reasoning', id, summary: r.summary_text ?? [], content: r.raw_content ?? [] }
    case 'CommandExecution':
      return {
        type: 'commandExecution', id, command: r.command, cwd: r.cwd,
        commandActions: (r.parsed_cmd ?? []).map((a) => ({ ...a, type: camel(a.type), command: a.cmd ?? a.command })),
        status: camel(r.status), aggregatedOutput: r.aggregated_output ?? null, exitCode: r.exit_code ?? null,
      }
    case 'FileChange':
      return {
        type: 'fileChange', id, status: camel(r.status),
        changes: Object.entries(r.changes ?? {}).map(([path, c]) => ({
          path, kind: { type: c?.type, ...(c?.move_path ? { move_path: c.move_path } : {}) }, diff: c?.unified_diff ?? c?.content ?? '',
        })),
      }
    case 'CollabAgentToolCall':
      return {
        type: 'collabAgentToolCall', id, tool: camel(r.tool), status: camel(r.status),
        senderThreadId: r.sender_thread_id, receiverThreadIds: r.receiver_thread_ids ?? [], prompt: r.prompt ?? null,
        agentsStates: Object.fromEntries(Object.entries(r.agents_states ?? {}).map(([k, v]) => [k, agentState(v)])),
      }
    case 'McpToolCall':
      return {
        type: 'mcpToolCall', id, server: r.server ?? r.invocation?.server ?? '', tool: r.tool ?? r.invocation?.tool ?? '',
        arguments: r.arguments ?? r.invocation?.arguments ?? {}, status: camel(r.status ?? 'completed'),
        result: r.result?.Ok ?? r.result ?? null, error: r.result?.Err ? { message: String(r.result.Err) } : (r.error ?? null),
      }
    case 'WebSearch':
    case 'Extension':
      return r.query !== undefined ? { type: 'webSearch', id, query: String(r.query ?? ''), results: r.results ?? null, completedAtMs: 1 } : null
    case 'ImageView':
      return { type: 'imageView', id, path: r.path }
    case 'Plan':
      return { type: 'plan', id, text: String(r.text ?? '') }
    case 'ContextCompaction':
      return { type: 'contextCompaction', id }
    case 'SubAgentActivity':
      return { type: 'subAgentActivity', id, kind: r.kind, agentThreadId: r.agent_thread_id, agentPath: r.agent_path ?? '' }
    default:
      return null
  }
}

/** Whether rollout text is in the paginated form (Codex 0.177 on), whose items are `item_completed` records. */
const PAGED = /"type":"event_msg","payload":\{"type":"item_completed"/

/**
 * A rollout's lines (all of it or a page) as history entries, oldest first, each with `id` l<line>.
 * Paginated: { kind: 'item', item (a ThreadItem), at, ms? } from its item records, and
 * { kind: 'error', text, aborted? } for turns that failed or were stopped. Older rollouts have no item
 * records: lib/sessionlog.js reads them, and their entries come as it gives them.
 */
export function codexEntries(text) {
  const s = String(text ?? '')
  if (!PAGED.test(s)) return decodeSessionLog('codex', s)
  const out = []
  s.split('\n').forEach((row, i) => {
    if (!row.trim()) return
    let d
    try {
      d = JSON.parse(row)
    } catch {
      return
    }
    const p = d.type === 'event_msg' ? d.payload : null
    if (!p) return
    const m = { ...(d.timestamp ? { at: d.timestamp } : {}), ...(p.turn_id ? { turnId: p.turn_id } : {}) }
    if (p.type === 'item_completed') {
      const item = fromRollout(p.item)
      const ms = typeof p.started_at_ms === 'number' && typeof p.completed_at_ms === 'number' ? p.completed_at_ms - p.started_at_ms : undefined
      if (item) out.push({ id: `l${i}`, kind: 'item', ...m, item, ...(ms !== undefined ? { ms } : {}) })
    } else if (p.type === 'turn_aborted') {
      out.push({ id: `l${i}`, kind: 'error', ...m, text: String(p.reason ?? ''), aborted: true })
    } else if (p.type === 'error') {
      out.push({ id: `l${i}`, kind: 'error', ...m, text: String(p.message ?? '') })
    }
  })
  return out
}

/** The file line an entry came from. */
const lineOf = (id) => Number(/^l(\d+)/.exec(id)?.[1] ?? 0)

/** An apply_patch patch as unified diffs, one per file: [{ path, diff }]. */
export function patchFiles(patch) {
  const out = []
  let cur = null
  for (const l of String(patch ?? '').split('\n')) {
    const m = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(l)
    if (m) {
      cur = { path: m[2].trim(), rows: [] }
      out.push(cur)
      continue
    }
    const to = /^\*\*\* Move to: (.+)$/.exec(l)
    if (to && cur) cur.path = to[1].trim()
    else if (cur && !l.startsWith('***')) {
      if (l.startsWith('@@')) cur.rows.push('@@')
      else if (/^[ +-]/.test(l)) cur.rows.push(l)
    }
  }
  return out.map((f) => ({ path: f.path, diff: f.rows.join('\n') }))
}

/** update_plan's steps as the todo card's: pending, in progress and completed as todo, doing and done. */
export function codexTodos(plan) {
  const state = { completed: 'done', inProgress: 'doing', in_progress: 'doing' }
  return (Array.isArray(plan) ? plan : []).map((s) => ({ text: String(s?.step ?? ''), state: state[s?.status] ?? 'todo' }))
}

/** An older rollout's tool call as the card it shows as while it runs (sessionlog's entry: name, input, tool, text). */
function legacyCard(e) {
  if (e.tool === 'command') return { kind: 'command', cmd: e.text ?? '', output: '' }
  return { kind: 'other', name: String(e.name ?? ''), summary: gist(e.input), output: '' }
}

/** Its card once the result came: { status, body }. */
function legacyDone(e, r) {
  const card = legacyCard(e)
  if (card.kind === 'command') {
    const { exitCode, output } = commandResult(r.text)
    return shellResult(card, output, exitCode, r.isError)
  }
  const { text, more } = head(r.text)
  return { status: r.isError ? 'err' : 'ok', body: { ...card, output: text, ...(more ? { more } : {}) } }
}

/**
 * Codex's history entries (codexEntries) as the chat's items (lib/items.js shapes), oldest first, each
 * with `line`. A tool call's item goes by the call's id, as it does live; the others start with `h:`.
 * A Subtask's card names its thread (`agent`) and `family: 'codex'`: its conversation is in that
 * thread's own rollout, read when the person opens it.
 */
export function codexItems(entries) {
  const items = []
  /** Older rollouts' calls waiting for their result: { e, index of their item (or -1) }. */
  const calls = new Map()
  /** Subtasks by the thread their subagent runs in. */
  const subs = new Map()
  /** A command can finish after its own turn_aborted and even after the next turn. */
  const interrupted = new Map()
  const todo = (todos, line) => putTodo(items, { t: 'todo', id: 'h:todo', todos, line })
  for (const e of entries) {
    const id = `h:${e.id}`
    const line = lineOf(e.id)
    if (e.kind === 'item') {
      const x = e.item
      if (x.type === 'userMessage') {
        const text = userText(x)
        if (text) items.push({ t: 'user', id, text, line })
      } else if (x.type === 'agentMessage') {
        if (x.text?.trim()) items.push({ t: 'text', id, md: x.text, streaming: false, line })
      } else if (x.type === 'reasoning') {
        const text = reasoningText(x)
        if (text) items.push({ t: 'thinking', id, text, secs: e.ms > 0 ? Math.max(1, Math.round(e.ms / 1000)) : 0, live: false, line })
      } else if (x.type === 'contextCompaction') {
        items.push({ t: 'divider', id, kind: 'compact', line })
      } else if (x.type === 'plan') {
        if (x.text?.trim()) items.push({ t: 'plan', id: x.id, md: x.text, line })
      } else if (x.type === 'collabAgentToolCall') {
        if (x.tool === 'spawnAgent') {
          const thread = x.receiverThreadIds?.[0]
          const card = { t: 'subtask', id: x.id, status: x.status === 'failed' ? 'err' : 'running', ...codexSubtask(x), items: [], family: 'codex', ...(thread ? { agent: thread } : {}), line }
          items.push(card)
          if (thread) subs.set(thread, card.id)
        }
        for (const d of codexAgentsDone(x)) {
          const i = items.findIndex((y) => y.t === 'subtask' && y.id === subs.get(d.thread))
          if (i >= 0) items[i] = { ...items[i], status: d.status, result: d.result }
        }
      } else if (x.type === 'subAgentActivity') {
        const thread = x.agentThreadId
        const i = items.findIndex((y) => y.t === 'subtask' && y.id === subs.get(thread))
        const status = activityStatus(x.kind)
        if (i >= 0) {
          if (status) items[i] = { ...items[i], status }
        } else if (x.kind === 'started' && thread) {
          items.push({ t: 'subtask', id: x.id, status: 'running', ...codexActivity(x), items: [], family: 'codex', agent: thread, line })
          subs.set(thread, x.id)
        }
      } else {
        const end = interrupted.get(e.turnId)
        for (const c of codexCards(x)) {
          const card = { t: 'tool', ...c, line: end?.line ?? line }
          if (end) items.splice(items.indexOf(end), 0, card)
          else items.push(card)
        }
      }
    } else if (e.kind === 'user') items.push({ t: 'user', id, text: e.text, line })
    else if (e.kind === 'handoff') items.push({ t: 'divider', id, kind: 'handoff', from: e.program ?? e.from, model: e.model, line })
    else if (e.kind === 'agent') items.push({ t: 'text', id, md: e.text, streaming: false, line })
    else if (e.kind === 'thinking') items.push({ t: 'thinking', id, text: e.text, secs: 0, live: false, line })
    else if (e.kind === 'boundary') items.push({ t: 'divider', id, kind: e.boundary, line })
    else if (e.kind === 'error') {
      const end = { t: 'status', id, line, ...(e.aborted ? { interrupted: true } : e.text ? { text: e.text } : { failed: true }) }
      if (e.aborted && e.turnId) interrupted.set(e.turnId, end)
      items.push(end)
    } else if (e.kind === 'tool') {
      // An older rollout: patches and plans are known by their tool's name.
      const input = e.input ?? {}
      const patch = e.name === 'apply_patch' ? (typeof input === 'string' ? input : input.input) : null
      if (patch) {
        const files = patchFiles(patch)
        const first = items.length
        files.forEach((f, i) => items.push({ t: 'tool', id: i ? `${e.call}:${i}` : e.call, status: 'running', body: editBody(f.path, f.diff), line }))
        calls.set(e.call, { e, index: files.length ? first : -1, files: files.length })
      } else if (e.name === 'update_plan') {
        if (Array.isArray(input.plan)) todo(codexTodos(input.plan), line)
      } else {
        calls.set(e.call, { e, index: items.push({ t: 'tool', id: e.call, status: 'running', body: legacyCard(e), line }) - 1 })
      }
    } else if (e.kind === 'result') {
      const call = calls.get(e.call)
      if (!call) continue
      calls.delete(e.call)
      if (call.files !== undefined) {
        for (let i = 0; i < call.files; i++) {
          const x = items[call.index + i]
          items[call.index + i] = { ...x, status: e.isError ? 'err' : 'ok', ...(e.isError && i === 0 ? { body: { ...x.body, error: e.text } } : {}) }
        }
      } else if (call.index >= 0) {
        items[call.index] = { ...items[call.index], ...legacyDone(call.e, e) }
      }
    }
  }
  return items.map((x) => (x.status === 'running' ? { ...x, status: x.t === 'tool' ? 'unknown' : 'err' } : x))
}
