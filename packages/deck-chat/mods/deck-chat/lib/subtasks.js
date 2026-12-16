// Subtasks: work an agent hands to a subagent inside its own process, with a conversation of its own
// (Claude's Task tool, which the model calls `Agent`). In the chat a Subtask is a card (lib/items.js
// `subtask`) that holds that conversation as items of its own; the person can open it in the pane.
//
// Live, the Claude adapter (lib/claude.js) sends the conversation as it happens. A Subtask from a
// session's history has only its card; its conversation is in the subagent's own log, which
// SUBTASK_LOG_SH prints (on the agent's machine, through `exec(…, { on })`) and subtaskItems reads.
import { claudeCard, claudeDone, claudeTodos, resultText } from './claudetools.js'
import { putTodo } from './tools.js'

/** The tool that starts a Subtask: Claude lists it as Task, and the model calls it Agent. */
export const SUBTASK_TOOLS = new Set(['Agent', 'Task'])

/** What a Subtask's card says while it runs, from its call's input (which may still be empty). */
export function subtaskCard(input = {}) {
  const title = String(input.description ?? '').trim() || String(input.prompt ?? '').trim().split('\n')[0]
  return { title, ...(input.run_in_background ? { background: true } : {}) }
}

/** Whole seconds from a duration in milliseconds, at least one; undefined when there is none. */
export const wholeSecs = (ms) => (Number.isFinite(ms) && ms >= 0 ? Math.max(1, Math.round(ms / 1000)) : undefined)

/**
 * How a Subtask's call ended, from its `tool_result` block and the message's `tool_use_result`:
 * { status: 'ok' | 'err', result, steps?, secs?, agent? } (steps: the tools it used; secs: how long it
 * ran; agent: its agent id), or null when the call only started it in the background, to report later.
 */
export function subtaskDone(block, extra) {
  const ex = extra && typeof extra === 'object' ? extra : {}
  const text = resultText(block)
  if (block?.is_error) return { status: 'err', result: text }
  if (ex.status === 'async_launched' || /^Async agent launched/.test(text)) return null
  const own = Array.isArray(ex.content) ? ex.content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n').trim() : ''
  const agent = ex.agentId ?? text.match(/(?:^|\n)agentId: ([\w-]+)/)?.[1]
  const steps = ex.totalToolUseCount ?? Number(text.match(/<usage>[\s\S]*?\btool_uses: (\d+)/)?.[1] ?? NaN)
  const secs = wholeSecs(ex.totalDurationMs ?? Number(text.match(/<usage>[\s\S]*?\bduration_ms: (\d+)/)?.[1] ?? NaN))
  return {
    status: 'ok',
    result: own || subtaskReport(text),
    ...(Number.isFinite(steps) ? { steps } : {}),
    ...(secs !== undefined ? { secs } : {}),
    ...(agent ? { agent } : {}),
  }
}

/**
 * A subagent's report without the frame Claude's harness puts around it: the tools it used, the note
 * that the report follows, its agent id and usage after it, and the two spaces every line is indented by.
 */
export function subtaskReport(text) {
  let s = String(text ?? '').replace(/<tools-used-before-summary>[\s\S]*?<\/tools-used-before-summary>/g, '')
  const lead = s.indexOf('The report follows:')
  if (lead >= 0) s = s.slice(s.indexOf('\n', lead) + 1 || s.length)
  s = s.replace(/(?:^|\n)agentId: [\s\S]*$/, '').replace(/<usage>[\s\S]*?<\/usage>/g, '')
  const rows = s.split('\n')
  if (lead >= 0 && rows.every((r) => !r.trim() || r.startsWith('  '))) s = rows.map((r) => r.slice(2)).join('\n')
  return s.trim()
}

/**
 * What a running Subtask is doing now, from its newest item: { kind: 'start' } before anything but
 * its prompt, { kind: 'tool', body } (a card of lib/tools.js), { kind: 'subtask', title },
 * { kind: 'thinking' } or { kind: 'text', text } (the first line it wrote).
 */
export function subtaskStep(sub) {
  const last = [...(sub?.items ?? [])].reverse().find((x) => x.t !== 'user')
  if (!last) return { kind: 'start' }
  if (last.t === 'tool') return { kind: 'tool', body: last.body }
  if (last.t === 'subtask') return { kind: 'subtask', title: last.title }
  if (last.t === 'thinking') return { kind: 'thinking' }
  if (last.t === 'text') {
    const line = String(last.md ?? '').split('\n').find((l) => l.trim())?.trim() ?? ''
    return { kind: 'text', text: line.length > 200 ? `${line.slice(0, 199)}…` : line }
  }
  return { kind: 'start' }
}

/** How many steps a Subtask took: what its agent reported once done, else its tool calls so far. */
export const subtaskSteps = (sub) => sub?.steps ?? (sub?.items ?? []).filter((x) => x.t === 'tool' || x.t === 'subtask').length

/**
 * The conversation of a Subtask whose agent tells nothing of it (Antigravity's), or whose log couldn't
 * be read (unreadable), once it reported: the report as its only message. [] when it has a
 * conversation of its own, or a log still to read one from.
 */
export function reportOnly(sub, { unreadable = false } = {}) {
  if (sub?.items?.length || (sub?.agent && !unreadable) || !sub?.result) return []
  return [{ t: 'text', id: `${sub.id}:report`, md: sub.result, streaming: false }]
}

/**
 * What a Subtask's line says once it is done, as far as its agent reports: { steps, secs }, each null
 * when unknown. own: its conversation as shown (lib/items.js items). Steps are the count its agent gave,
 * else its tool calls counted, but not when there is nothing to count yet (a Subtask from history whose
 * log hasn't been read) or nothing ever will be (`opaque`).
 */
export function subtaskStats(sub, own) {
  const steps = sub?.opaque || (sub?.steps === undefined && !own?.length) ? null : subtaskSteps({ ...sub, items: own })
  return { steps, secs: sub?.secs ?? null }
}

/** The Subtask a path of Subtask ids leads to (each one inside the one before), or null. */
export function findSubtask(items, path) {
  let found = null
  for (const id of path ?? []) {
    found = (found ? found.items : items)?.find((x) => x.t === 'subtask' && x.id === id) ?? null
    if (!found) return null
  }
  return found
}

// ---- a subagent's log

/** What the harness wraps around a message; a message that is only that is no message. */
const HARNESS = /<(system-reminder|local-command-caveat|command-message|task-notification)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n') : '')

/**
 * A subagent's log (Claude's `subagents/agent-<id>.jsonl`, or what SUBTASK_LOG_SH prints) as chat
 * items: what it was told, its answers and thinking, its tool calls with their results, and the
 * Subtasks it started itself. ended: the Subtask is over, so a call with no result failed.
 */
export function subtaskItems(text, { ended = false } = {}) {
  const items = []
  /** Calls waiting for their result, by id: { name, input, at (its index in items, or -1: no card) }. */
  const calls = new Map()
  const put = (item) => {
    const at = items.findIndex((x) => x.id === item.id)
    if (at < 0) items.push(item)
    else items[at] = item
  }
  String(text ?? '').split('\n').forEach((row, i) => {
    let d
    try {
      d = JSON.parse(row)
    } catch {
      return
    }
    if ((d.type !== 'user' && d.type !== 'assistant') || d.isMeta) return
    const content = d.message?.content
    const id = d.uuid ?? `l${i}`
    if (d.type === 'assistant') {
      ;(Array.isArray(content) ? content : []).forEach((c, j) => {
        const key = `${id}:${j}`
        if (c?.type === 'text' && c.text?.trim()) items.push({ t: 'text', id: key, md: c.text, streaming: false })
        else if (c?.type === 'thinking' && c.thinking?.trim()) {
          const ms = Number(d.thinkingDurationMs)
          items.push({ t: 'thinking', id: key, text: c.thinking, secs: ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 0, live: false })
        } else if (c?.type === 'tool_use') {
          const input = c.input ?? {}
          calls.set(c.id, { name: c.name, input })
          if (SUBTASK_TOOLS.has(c.name)) put({ t: 'subtask', id: c.id, status: 'running', ...subtaskCard(input), items: [] })
          else if (c.name === 'TodoWrite') putTodo(items, { t: 'todo', id: 'todo', todos: claudeTodos(input) })
          else {
            const body = claudeCard(c.name, input)
            if (body) put({ t: 'tool', id: c.id, status: 'running', body })
          }
        }
      })
      return
    }
    const results = Array.isArray(content) ? content.filter((c) => c?.type === 'tool_result') : []
    for (const block of results) {
      const call = calls.get(block.tool_use_id)
      if (!call) continue
      calls.delete(block.tool_use_id)
      if (SUBTASK_TOOLS.has(call.name)) {
        const old = items.find((x) => x.id === block.tool_use_id)
        const done = subtaskDone(block, d.toolUseResult)
        if (old) put(done ? { ...old, ...done } : { ...old, background: true })
        continue
      }
      const done = claudeDone(call.name, call.input, block, d.toolUseResult)
      if (done) put({ t: 'tool', id: block.tool_use_id, ...done })
    }
    if (results.length) return
    const said = textOf(content).replace(HARNESS, '').trim()
    if (said) items.push({ t: 'user', id, text: said })
  })
  if (!ended) return items
  return items.map((x) => (x.status === 'running' ? { ...x, status: 'err' } : x))
}

/**
 * Prints a subagent's log, only its user and assistant lines and without thinking signatures, so
 * little travels from another machine. Args: the folder of the session's subagent logs (a leading
 * `~/` is the home folder), the agent id, the id of the call that started it ('' for either when not
 * known: the call is looked up in the logs' meta files). Exits 3 when there's no such log.
 */
export const SUBTASK_LOG_SH = String.raw`dir=$1 agent=$2 call=$3
case $dir in "~/"*) dir="$HOME/$(printf %s "$dir" | cut -c3-)" ;; esac
f=
if [ -n "$agent" ] && [ -f "$dir/agent-$agent.jsonl" ]; then
  f="$dir/agent-$agent.jsonl"
elif [ -n "$call" ]; then
  for m in "$dir"/agent-*.meta.json; do
    if [ -f "$m" ] && grep -q "\"toolUseId\":\"$call\"" "$m"; then f="$(dirname "$m")/$(basename "$m" .meta.json).jsonl"; break; fi
  done
fi
[ -n "$f" ] && [ -f "$f" ] || exit 3
grep -E '"type":"(user|assistant)"' "$f" | sed 's/"signature":"[^"]*"/"signature":""/g'
`

const ID = /^[\w-]+$/

/**
 * Arguments for `exec('sh', …)` that print a Subtask's log: { log } is the session's own log (its
 * subagents sit in a folder named after it); else { cwd, session, config? } find it the way Claude
 * names its project folders, under `config` (default ~/.claude). agent, toolUseId: the Subtask's.
 */
export function subtaskLogArgs({ log, cwd, session, config, agent, toolUseId }) {
  const dir = log
    ? `${String(log).replace(/\.jsonl$/, '')}/subagents`
    : `${config || '~/.claude'}/projects/${String(cwd ?? '').replace(/[^A-Za-z0-9]/g, '-')}/${session}/subagents`
  const safe = (v) => (ID.test(String(v ?? '')) ? String(v) : '')
  return ['-c', SUBTASK_LOG_SH, 'deck-chat', dir, safe(agent), safe(toolUseId)]
}
