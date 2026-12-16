// A session's history for the chat pane: the part of the CLI's own session file written before the
// chat took the session over, read a page at a time from the end, and shown as the same items the
// live chat shows (lib/items.js). The page is cut on the agent's machine (HISTORY_SH), so only the
// lines asked for travel; lib/sessionlog.js decodes them. Pure, like lib/items.js.
//
// Families: the file is found by each one's own rules (Deck's lib/collect.js), and what its entries
// look like as items is per family (FAMILIES). Claude, Codex (lib/codextools.js) and Antigravity
// (lib/agytools.js) are done.
import { decodeSessionLog } from './sessionlog.js'
import { claudeCard, claudeDone, claudeTodos, claudeQuestions, nextTasks } from './claudetools.js'
import { codexEntries, codexItems } from './codextools.js'
import { SUBTASK_TOOLS, subtaskCard, subtaskDone, wholeSecs } from './subtasks.js'
import { agyHistoryItems, agyEntries } from './agytools.js'
import { packetItems } from './packet.js'
import { putTodo } from './tools.js'

/** How many items a page shows at least, when the file has that many. */
export const PAGE_ITEMS = 100
/** Lines asked for first: a log has many lines that are no item (bookkeeping, hooks). */
export const FIRST_LINES = 1000
const MAX_LINES = 16000

/** The lines to ask for when the last read gave too few items. */
export const nextLines = (lines) => Math.min(lines * 2, MAX_LINES)

/**
 * Finds a session's file by its id, as Deck's collectors do: sets `f`, or leaves it empty. Expects
 * kind, id and cfg (Claude's config folder) set, and the id checked to be one word.
 */
export const SESSION_FILE_SH = String.raw`f=
case $kind in
  claude) f=$(ls "$cfg"/projects/*/"$id".jsonl 2>/dev/null | head -n 1) ;;
  codex) f=$(ls "$HOME"/.codex/sessions/*/*/*/rollout-*-"$id".jsonl 2>/dev/null | head -n 1) ;;
  antigravity) f="$HOME/.gemini/antigravity-cli/brain/$id/.system_generated/logs/transcript.jsonl" ;;
esac
[ -n "$f" ] && [ ! -f "$f" ] && f=`

/** What a page may weigh, in bytes: exec hands back at most 8 MiB. */
export const PAGE_BYTES = 2_000_000

/**
 * args: kind (claude | codex | antigravity), session id, Claude config folder ("" = ~/.claude), end
 * (the line to read up to, not included; "" = the end of the file), lines (how many before it),
 * bytes (at most this much, PAGE_BYTES by default: fewer lines when they are big).
 * Prints `F\t<lines in the file>\t<first line read>\t<end>\t<file>`, then those lines; `N` when the
 * session has no file. Lines are counted from 0 and only whole ones count: a line still being
 * written is not read. Lines that hold nothing the chat shows come back empty, so the rest keep
 * their place, and pictures (base64) and Claude's copies of edited files are left out. A line that
 * alone outweighs the page comes back empty too.
 */
export const HISTORY_SH = String.raw`kind=$1 id=$2 cfg=$3 end=$4 want=$5 bytes=$6
[ -n "$cfg" ] || cfg=$HOME/.claude
case $id in ''|*[!A-Za-z0-9_-]*) exit 0 ;; esac
` + SESSION_FILE_SH + String.raw`
[ -n "$f" ] || { echo N; exit 0; }
total=$(wc -l < "$f" | tr -d ' ')
case $end in ''|*[!0-9]*) end=$total ;; esac
[ "$end" -gt "$total" ] && end=$total
case $want in ''|*[!0-9]*) want=1000 ;; esac
case $bytes in ''|*[!0-9]*) bytes=` + PAGE_BYTES + String.raw` ;; esac
start=$((end - want))
[ "$start" -lt 0 ] && start=0
[ "$end" -gt "$start" ] || { printf 'F\t%s\t%s\t%s\t%s\n' "$total" "$end" "$end" "$f"; exit 0; }
# A last line without its newline is still being written: tail counts it, wc doesn't.
part=0
[ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ] && part=1
# The page keeps the lines nearest the end that fit in its bytes, so its first line is known last.
tail -n $((total - start + part)) "$f" | head -n $((end - start)) | F=$f LC_ALL=C awk -v kind="$kind" -v total="$total" -v start="$start" -v end="$end" -v bytes="$bytes" '
{
  if (kind == "claude") {
    if (!index($0, "\"type\":\"user\"") && !index($0, "\"type\":\"assistant\"") && !index($0, "compact_boundary")) { row[NR] = ""; next }
    if (index($0, "\"data\":\"")) gsub(/"data":"[^"\\]*"/, "\"data\":\"\"")
    if (index($0, "\"signature\":\"")) gsub(/"signature":"[^"\\]*"/, "\"signature\":\"\"")
    if (index($0, "\"originalFile\":\"")) gsub(/"originalFile":"([^"\\]|\\.)*"/, "\"originalFile\":\"\"")
  } else if (kind == "codex") {
    # The type of the rollout record, which leads its line: {"timestamp":…,["ordinal":…,]"type":…
    t = ""
    if (match($0, /^\{"timestamp":"[^"]*",("ordinal":[0-9]+,)?"type":"[a-z_]+"/)) {
      t = substr($0, RSTART, RLENGTH)
      sub(/.*"type":"/, "", t)
      sub(/"$/, "", t)
    }
    if (t == "event_msg") {
      # Codex 0.177 on writes each item as an item_completed record; then the response items and
      # compactions below say the same again, and are left out at the end.
      if (index($0, "\"payload\":{\"type\":\"item_completed\"")) paged = 1
      else if (!index($0, "\"payload\":{\"type\":\"turn_aborted\"") && !index($0, "\"payload\":{\"type\":\"error\"") && !index($0, "\"payload\":{\"type\":\"context_compacted\"")) { row[NR] = ""; next }
    } else if (t == "response_item") {
      if (index($0, "\"role\":\"developer\"") || index($0, "\"payload\":{\"type\":\"additional_tools\"")) { row[NR] = ""; next }
      again[NR] = 1
    } else if (t == "compacted") {
      # Only its summary: the history it replaces may be the whole conversation.
      ts = ""
      if (match($0, /"timestamp":"[^"]*"/)) ts = substr($0, RSTART, RLENGTH)
      said = "\"message\":\"\""
      if (match($0, /"payload":\{"message":"([^"\\]|\\.)*"/)) { said = substr($0, RSTART, RLENGTH); sub(/^"payload":\{/, "", said) }
      $0 = "{" ts ",\"type\":\"compacted\",\"payload\":{" said "}}"
      again[NR] = 1
    } else { row[NR] = ""; next }
    if (index($0, "\"encrypted_content\":\"")) gsub(/"encrypted_content":"[^"]*"/, "\"encrypted_content\":\"\"")
    if (index($0, ";base64,")) {
      gsub(/"image_url":"data:[^"]*"/, "\"image_url\":\"\"")
      gsub(/"url":"data:[^"]*"/, "\"url\":\"\"")
    }
  } else if (kind == "antigravity") {
    # A message a subagent sent the conversation is a system message too: those travel, unlike the system ones.
    sub_msg = index($0, "\"type\":\"SYSTEM_MESSAGE\"") && index($0, "[Message]") && !index($0, " sender=system ")
    if (!index($0, "\"type\":\"USER_INPUT\"") && !index($0, "\"type\":\"PLANNER_RESPONSE\"") && !index($0, "\"type\":\"GENERIC\"") && !sub_msg) { row[NR] = ""; next }
    result[NR] = index($0, "\"type\":\"GENERIC\"") > 0
  }
  row[NR] = length($0) < bytes ? $0 : ""
}
END {
  if (paged) for (k in again) row[k] = ""
  size = 0
  for (k = NR; k >= 1 && size + length(row[k]) + 1 <= bytes; k--) size += length(row[k]) + 1
  # Antigravity pairs results with the calls before them in order: results at the top of a page go
  # to the page before it, with their calls, unless the page holds nothing else.
  if (kind == "antigravity" && start + k > 0) {
    for (j = k + 1; j <= NR && (result[j] || row[j] == ""); j++) ;
    if (j <= NR) k = j - 1
  }
  printf "F\t%d\t%d\t%d\t%s\n", total, start + k, end, ENVIRON["F"]
  for (i = k + 1; i <= NR; i++) print row[i]
}'`

/** HISTORY_SH's output → { file, total, start, end, text } (text: the lines, numbered from `start`), or null: no file. */
export function parseHistory(out) {
  const s = String(out ?? '')
  const nl = s.indexOf('\n')
  const head = nl < 0 ? s : s.slice(0, nl)
  if (!head.startsWith('F\t')) return null
  const [, total, start, end, ...file] = head.split('\t')
  return { file: file.join('\t'), total: Number(total), start: Number(start), end: Number(end), text: nl < 0 ? '' : s.slice(nl + 1) }
}

/** Ids lib/sessionlog.js gives as a line's place in the text read, moved to its place in the file. */
const shift = (id, start) => (typeof id === 'string' ? id.replace(/^l(\d+)/, (_, n) => `l${Number(n) + start}`) : id)

/** The file line an entry came from. */
const lineOf = (id) => Number(/^l(\d+)/.exec(id)?.[1] ?? 0)

/**
 * The entries of lines read from `start` on (lib/sessionlog.js), with ids that hold across pages.
 * Claude's also have `notice { call, status, text, steps?, secs? }`: the harness saying a Subtask that ran in the
 * background ended (a `<task-notification>` the reader of the log never sees as a message); and
 * Antigravity's `notice { from, text }`, a subagent's message (lib/agytools.js agyEntries).
 */
export function historyEntries(kind, text, start) {
  const decoded = kind === 'codex' ? codexEntries(text) : kind === 'antigravity' ? agyEntries(text) : decodeSessionLog(kind, text)
  const entries = decoded.map((e) => ({ ...e, id: shift(e.id, start), ...(e.call !== undefined ? { call: shift(e.call, start) } : {}) }))
  if (kind !== 'claude' || !String(text).includes('<task-notification>')) return entries
  // Each notice after the entries of its own line, in the order of the file.
  return [...entries, ...claudeNotices(text, start)].sort((a, b) => lineOf(a.id) - lineOf(b.id))
}

function claudeNotices(text, start) {
  const out = []
  String(text).split('\n').forEach((row, i) => {
    if (!row.includes('<task-notification>')) return
    let d
    try {
      d = JSON.parse(row)
    } catch {
      return
    }
    if (d.type !== 'user' || d.isSidechain) return
    const c = d.message?.content
    const said = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text ?? '').join('\n') : ''
    for (const m of said.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      const tag = (k) => m[1].match(new RegExp(`<${k}>([\\s\\S]*?)</${k}>`))?.[1]?.trim()
      const call = tag('tool-use-id')
      // The report is its result; the summary only says that it finished.
      const steps = Number(tag('tool_uses') ?? NaN)
      const secs = wholeSecs(Number(tag('duration_ms') ?? NaN))
      if (call) {
        out.push({
          id: `l${i + start}.n`, kind: 'notice', ...(d.timestamp ? { at: d.timestamp } : {}), call,
          status: tag('status') ?? '', text: tag('result') ?? tag('summary') ?? '', ...(Number.isFinite(steps) ? { steps } : {}),
          ...(secs !== undefined ? { secs } : {}),
        })
      }
    }
  })
  return out
}

/** Whole seconds between two log timestamps, at least one; 0 when either is unknown. */
function secs(from, to) {
  const a = Date.parse(from ?? '')
  const b = Date.parse(to ?? '')
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(1, Math.round((b - a) / 1000)) : 0
}

/**
 * Claude's entries as items, the way lib/claude.js and lib/items.js make them from the stream. A
 * Subtask's card comes without its conversation: that is in its own log, next to `log` (the session's
 * file), which subtask.js reads when the person opens it.
 */
function claudeItems(entries, { log } = {}) {
  const items = []
  /** Tool calls by id: { name, input, index of their item (or -1) }. */
  const calls = new Map()
  let tasks = []
  let before = null
  const todo = (todos, line) => putTodo(items, { t: 'todo', id: 'h:todo', todos, line })
  for (const e of entries) {
    if (e.sidechain) continue
    const id = `h:${e.id}`
    const line = lineOf(e.id)
    if (e.kind === 'user') items.push({ t: 'user', id, text: e.text, line })
    else if (e.kind === 'handoff') items.push({ t: 'divider', id, kind: 'handoff', from: e.program ?? e.from, model: e.model, line })
    else if (e.kind === 'agent') items.push({ t: 'text', id, md: e.text, streaming: false, line })
    else if (e.kind === 'thinking') {
      const took = typeof e.ms === 'number' ? Math.max(1, Math.round(e.ms / 1000)) : secs(before, e.at)
      items.push({ t: 'thinking', id, text: e.text, secs: took, live: false, line })
    } else if (e.kind === 'notice') {
      // A Subtask that ran in the background ended.
      // One the person sent on again may report more than once: the last report stands.
      const i = items.findIndex((x) => x.t === 'subtask' && x.id === e.call && x.background)
      if (i >= 0) {
        items[i] = {
          ...items[i], status: e.status === 'completed' ? 'ok' : 'err', result: e.text,
          ...(e.steps !== undefined ? { steps: e.steps } : {}), ...(e.secs !== undefined ? { secs: e.secs } : {}),
        }
      }
    }
    else if (e.kind === 'boundary') items.push({ t: 'divider', id, kind: e.boundary, line })
    else if (e.kind === 'error' && !e.aborted && e.text) items.push({ t: 'status', id, text: e.text, line })
    else if (e.kind === 'tool') {
      const input = e.input ?? {}
      let index = -1
      if (e.name === 'TodoWrite') {
        if (input.todos) todo(claudeTodos(input), line)
      } else if (e.name === 'ExitPlanMode') {
        if (typeof input.plan === 'string' && input.plan.trim()) items.push({ t: 'plan', id: e.call, md: input.plan, line })
      } else if (e.name === 'AskUserQuestion') {
        index = items.push({ t: 'question', id: e.call, questions: claudeQuestions(input), cancelled: true, line }) - 1
      } else if (SUBTASK_TOOLS.has(e.name)) {
        index = items.push({ t: 'subtask', id: e.call, status: 'running', ...subtaskCard(input), items: [], ...(log ? { log } : {}), line }) - 1
      } else {
        const body = claudeCard(e.name, input)
        if (body) index = items.push({ t: 'tool', id: e.call, status: 'running', body, line }) - 1
      }
      calls.set(e.call, { name: e.name, input, index })
    } else if (e.kind === 'result') {
      const call = calls.get(e.call)
      if (!call) continue
      calls.delete(e.call)
      const block = { content: e.text, is_error: e.isError }
      const next = nextTasks(tasks, call.name, call.input, block, e.extra)
      if (next) {
        tasks = next
        todo(tasks.map(({ text, state }) => ({ text, state })), line)
      }
      const x = items[call.index]
      if (x?.t === 'subtask') {
        // null: it went on in the background, to end with a notice.
        const done = subtaskDone(block, e.extra)
        const agent = e.extra?.agentId
        items[call.index] = done ? { ...x, ...done } : { ...x, background: true, ...(agent ? { agent } : {}) }
      } else if (x?.t === 'tool') {
        const done = claudeDone(call.name, call.input, block, e.extra)
        if (done) items[call.index] = { ...x, ...done }
      } else if (x?.t === 'question' && !e.isError) {
        const answers = e.extra?.answers ?? {}
        const { cancelled: _c, ...card } = x
        items[call.index] = { ...card, answer: (call.input.questions ?? []).map((q) => ({ picks: [], other: String(answers[q.question] ?? '') })) }
      }
    }
    if (e.at) before = e.at
  }
  // A call whose result never came was cut short, as a turn that ended under it; a Subtask in the
  // background that never reported ended with its agent.
  return items.map((x) => ((x.t === 'tool' || x.t === 'subtask') && x.status === 'running' ? { ...x, status: 'err' } : x))
}

/**
 * A Subtask's conversation from its own session file, for an agent whose subagents keep one (Codex:
 * a thread of its own, with its own rollout): HISTORY_SH's output for that session → its items, or
 * null when it has no file.
 */
export function subtaskHistory(kind, out) {
  const page = parseHistory(out)
  return page ? historyItems(kind, historyEntries(kind, page.text, page.start)) : null
}

/** Per family: its entries as the chat's items. */
const FAMILIES = {
  claude: { items: claudeItems },
  codex: { items: codexItems },
  antigravity: { items: agyHistoryItems },
}

/**
 * The items history shows (lib/items.js shapes), oldest first. A tool call's item goes by the call's
 * id, as it does live; the others start with `h:`, so they never meet the live chat's. Each item has
 * `line`, the file line it starts at. opts: { log }, the session's file.
 */
export function historyItems(kind, entries, opts = {}) {
  // A message that is a Handoff Packet the family's log doesn't take apart (Codex's paged rollout) is too.
  return (FAMILIES[kind]?.items(entries, opts) ?? []).flatMap(packetItems)
}

/** History above the live chat: the chat has one todo list, the live one once it has its own. */
export function withLive(past, live) {
  return live.some((x) => x.t === 'todo') ? past.filter((x) => x.t !== 'todo') : past
}
