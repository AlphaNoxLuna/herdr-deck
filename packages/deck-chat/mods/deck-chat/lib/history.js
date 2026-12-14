// A session's history for the chat pane: the part of the CLI's own session file written before the
// chat took the session over, read a page at a time from the end, and shown as the same items the
// live chat shows (lib/items.js). The page is cut on the agent's machine (HISTORY_SH), so only the
// lines asked for travel; lib/sessionlog.js decodes them. Pure, like lib/items.js.
//
// Families: the file is found by each one's own rules (Deck's lib/collect.js), and what its entries
// look like as items is per family (FAMILIES). Claude is done; Codex and Antigravity find their
// files and come next.
import { decodeSessionLog } from './sessionlog.js'
import { claudeCard, claudeDone, claudeTodos, claudeQuestions, nextTasks } from './claudetools.js'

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
  }
  row[NR] = length($0) < bytes ? $0 : ""
}
END {
  size = 0
  for (k = NR; k >= 1 && size + length(row[k]) + 1 <= bytes; k--) size += length(row[k]) + 1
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

/** The entries of lines read from `start` on (lib/sessionlog.js), with ids that hold across pages. */
export function historyEntries(kind, text, start) {
  return decodeSessionLog(kind, text).map((e) => ({ ...e, id: shift(e.id, start), ...(e.call !== undefined ? { call: shift(e.call, start) } : {}) }))
}

/** The file line an entry came from. */
const lineOf = (id) => Number(/^l(\d+)/.exec(id)?.[1] ?? 0)

/** Whole seconds between two log timestamps, at least one; 0 when either is unknown. */
function secs(from, to) {
  const a = Date.parse(from ?? '')
  const b = Date.parse(to ?? '')
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(1, Math.round((b - a) / 1000)) : 0
}

/** Claude's entries as items, the way lib/claude.js and lib/items.js make them from the stream. */
function claudeItems(entries) {
  const items = []
  /** Tool calls by id: { name, input, index of their item (or -1) }. */
  const calls = new Map()
  let tasks = []
  let before = null
  const todo = (todos, line) => {
    const i = items.findIndex((x) => x.t === 'todo')
    if (i >= 0) items.splice(i, 1)
    items.push({ t: 'todo', id: 'h:todo', todos, line })
  }
  for (const e of entries) {
    if (e.sidechain) continue
    const id = `h:${e.id}`
    const line = lineOf(e.id)
    if (e.kind === 'user') items.push({ t: 'user', id, text: e.text, line })
    else if (e.kind === 'handoff') items.push({ t: 'divider', id, kind: 'handoff', from: e.program ?? e.from, model: e.model, line })
    else if (e.kind === 'agent') items.push({ t: 'text', id, md: e.text, streaming: false, line })
    else if (e.kind === 'thinking') items.push({ t: 'thinking', id, text: e.text, secs: secs(before, e.at), live: false, line })
    else if (e.kind === 'boundary') items.push({ t: 'divider', id, kind: e.boundary, line })
    else if (e.kind === 'error' && !e.aborted && e.text) items.push({ t: 'status', id, text: e.text, line })
    else if (e.kind === 'tool') {
      const input = e.input ?? {}
      let index = -1
      if (e.name === 'TodoWrite') {
        if (input.todos) todo(claudeTodos(input), line)
      } else if (e.name === 'ExitPlanMode') {
        if (typeof input.plan === 'string' && input.plan.trim()) items.push({ t: 'plan', id: `h:${e.call}`, md: input.plan, line })
      } else if (e.name === 'AskUserQuestion') {
        index = items.push({ t: 'question', id: `h:${e.call}`, questions: claudeQuestions(input), cancelled: true, line }) - 1
      } else {
        const body = claudeCard(e.name, input)
        if (body) index = items.push({ t: 'tool', id: `h:${e.call}`, status: 'running', body, line }) - 1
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
      if (x?.t === 'tool') {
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
  // A call whose result never came was cut short, as a turn that ended under it.
  return items.map((x) => (x.t === 'tool' && x.status === 'running' ? { ...x, status: 'err' } : x))
}

/** Per family: its entries as the chat's items. */
const FAMILIES = {
  claude: { items: claudeItems },
}

/**
 * The items history shows (lib/items.js shapes, plus `divider { kind: 'clear' | 'compact' | 'handoff',
 * from?, model? }`), oldest first. Ids start with `h:`, so they never meet the live chat's, and each
 * item has `line`, the file line it starts at.
 */
export function historyItems(kind, entries) {
  return FAMILIES[kind]?.items(entries) ?? []
}

/** History above the live chat: the chat has one todo list, the live one once it has its own. */
export function withLive(past, live) {
  return live.some((x) => x.t === 'todo') ? past.filter((x) => x.t !== 'todo') : past
}
