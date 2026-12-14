// Handing a chat to an agent of another family (a cross-family Model Switch), apart from the pane's own
// I/O (switch.js does that): what is read on the agent's machine for the Handoff Packet, the packet
// itself, made as Deck's "Continue in another agent" makes it (lib/handoff.js is Deck's, copied), the
// message the new agent starts with, and how a chat pane follows the chats it handed off to. Pure.
import { parseSessionLog, visibleHandoffItems, selectHandoffItems, buildHandoffPacket, handoffArchivePath, quoteHandoffHistory, est, BUDGET } from './handoff.js'
import { SESSION_FILE_SH } from './history.js'

/** How much of the session log is read from its end, and from its start when the end has no Context
 * Boundary, as Deck's continue.js reads it. */
export const LOG_TAIL = 3_000_000
export const LOG_HEAD = 131_072
/** The items the packet picks from: the newest ones, as continue.js lists them (the goal stays pinned). */
const SHOWN = 40

/** Deck's Workspace Snapshot (herdr/mods/deck/lib/collect.js), copied: herdr/tests/copies.test.mjs
 * checks that the two stay the same. args: the folder. */
export const GIT_SNAPSHOT_SH = String.raw`cd "$1" 2>/dev/null || exit 0
export GIT_OPTIONAL_LOCKS=0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
{
  st=$(git -c core.quotepath=false status --short 2>/dev/null | head -n 40)
  df=$(git -c core.quotepath=false diff HEAD --stat 2>/dev/null || git -c core.quotepath=false diff --stat 2>/dev/null)
  df=$(printf '%s\n' "$df" | head -n 30)
  lg=$(git log --oneline -n 3 2>/dev/null)
  if [ -n "$st" ]; then
    printf 'Status:\n%s\n' "$st"
  else
    printf 'Status: clean\n'
  fi
  [ -n "$df" ] && printf '\nDiff stat:\n%s\n' "$df"
  [ -n "$lg" ] && printf '\nRecent commits:\n%s\n' "$lg"
} | head -c 4096
exit 0`

/** args: the folder. Prints the branch checked out there (an empty line when none), then the Workspace Snapshot. */
export const SNAPSHOT_SH = String.raw`printf '%s\n' "$(cd "$1" 2>/dev/null && git symbolic-ref --short -q HEAD 2>/dev/null)"
` + GIT_SNAPSHOT_SH

/**
 * args: kind (claude | codex | antigravity), session id, Claude's config folder ("" = ~/.claude), bytes.
 * Prints `F\t<size in bytes>\t<file>`, then the last `bytes` bytes of the session's file; `N` when the
 * session has no file.
 */
export const LOG_SH = String.raw`kind=$1 id=$2 cfg=$3 bytes=$4
[ -n "$cfg" ] || cfg=$HOME/.claude
case $id in ''|*[!A-Za-z0-9_-]*) echo N; exit 0 ;; esac
` + SESSION_FILE_SH + String.raw`
[ -n "$f" ] || { echo N; exit 0; }
printf 'F\t%s\t%s\n' "$(wc -c < "$f" | tr -d ' ')" "$f"
tail -c "$bytes" "$f"`

/** LOG_SH's output → { size, file, text }, or null when the session has no file. */
export function parseLogRead(out) {
  const s = String(out ?? '')
  const nl = s.indexOf('\n')
  const head = nl < 0 ? s : s.slice(0, nl)
  if (!head.startsWith('F\t')) return null
  const [, size, ...file] = head.split('\t')
  return { size: Number(size), file: file.join('\t'), text: nl < 0 ? '' : s.slice(nl + 1) }
}

/** SNAPSHOT_SH's output → { branch, snapshot } ('' for what isn't there). */
export function parseSnapshot(out) {
  const s = String(out ?? '')
  const nl = s.indexOf('\n')
  return { branch: (nl < 0 ? s : s.slice(0, nl)).trim(), snapshot: nl < 0 ? '' : s.slice(nl + 1).trim() }
}

/** Whether the log's start must be read too, as continue.js does: the log is longer than its end that
 * was read, and that end has no Context Boundary, so the person's goal may be before it. */
export const needsHead = (kind, tail, size) => size > LOG_TAIL && !parseSessionLog(kind, tail).hasBoundary

/**
 * The Handoff Packet of a chat's session: its log (`tail`, and `head` when read) as Handoff Items, the
 * goal and the newest ones picked within what the snapshot leaves of the budget, the Workspace Snapshot
 * and the person's message, all as continue.js does. from: the old agent's terminal; program, model,
 * folder, branch: what it was and where; file: its log; id: names the Handoff Archive.
 * → lib/handoff.js buildHandoffPacket's { launchText, fallbackText, archiveText, archivePath, needsArchive }.
 */
export function chatPacket({ kind, tail = '', head = '', file = '', from, program, model, folder, branch = '', gitSnapshot = '', message, id }) {
  const items = parseSessionLog(kind, tail, head).items
  const vis = visibleHandoffItems(items, SHOWN)
  const selectedIds = selectHandoffItems(vis.items, Math.max(2000, BUDGET - (gitSnapshot ? est(gitSnapshot) : 0)))
  return buildHandoffPacket({ from, program, model, folder, branch, allItems: items, selectedIds, archivePath: handoffArchivePath(id), gitSnapshot, message, log: file })
}

/**
 * What the new agent starts with (lib/protocol.js `firstText`): the packet, with the effort picked for it
 * and the person's pictures. Antigravity runs a /command found anywhere in a prompt, so the history's
 * are quoted, as continue.js does for it.
 */
export function firstMessage(kind, text, { effort, images } = {}) {
  return {
    text: kind === 'antigravity' ? quoteHandoffHistory(text) : text,
    ...(effort ? { effort } : {}),
    ...(images?.length ? { images } : {}),
  }
}

/**
 * Writing `text` to `file` on the agent's machine, `size` characters at a time (one exec's argument
 * can't take much): [script, args] steps, in order, for exec('sh', ['-c', script, 'deck-chat', ...args]).
 * The file is private to the person and starts over; no piece ends inside a character.
 */
export function writeSteps(file, text, size = 16_000) {
  const s = String(text ?? '')
  const pieces = []
  for (let i = 0; i < s.length || !pieces.length;) {
    let end = Math.min(i + size, s.length)
    if (end < s.length && end - i > 1 && /[\uD800-\uDBFF]/.test(s[end - 1])) end--
    pieces.push(s.slice(i, end))
    i = end
    if (i >= s.length) break
  }
  const first = 'umask 077 && mkdir -p "$(dirname "$1")" && printf %s "$2" > "$1"'
  const more = 'printf %s "$2" >> "$1"'
  return pieces.map((piece, i) => [i ? more : first, [file, piece]])
}

/** A chat's items without the line its Handoff Packet made: in a pane that handed the chat over, the
 * line above it already says where it came from. */
export function withoutPacketLine(items) {
  const line = items.find((x) => x.t === 'divider' && x.kind === 'handoff')
  return line ? items.filter((x) => x !== line) : items
}

/**
 * A chat pane's props → the chat it shows now (`p`, the props of the chat it handed off to last) and
 * the ones before it (`past`, oldest first, each { id, ...from, to }). handed: shared `deck.chat.handed`,
 * { [chat id]: { to (the next chat's props), from: { kind, session, cfg?, on? }, label: { agent, model }, at } }.
 */
export function followHandoffs(handed, p) {
  const past = []
  const seen = new Set()
  let cur = p
  while (cur && handed?.[cur.id]?.to && !seen.has(cur.id)) {
    seen.add(cur.id)
    const h = handed[cur.id]
    past.push({ id: cur.id, ...(h.from ?? {}), to: h.label ?? {} })
    cur = h.to
  }
  return { p: cur, past }
}

/** How long a handoff is remembered without its pane closing (the app quit before it could say). */
const KEEP_MS = 30 * 86_400_000

/** `handed` with chat `id`'s handoff kept (`record` as followHandoffs reads it), and handoffs that old dropped. */
export function handOn(handed, id, record, now) {
  const kept = Object.entries(handed ?? {}).filter(([, h]) => now - (h?.at ?? 0) < KEEP_MS)
  return { ...Object.fromEntries(kept), [id]: { ...record, at: now } }
}

/** `handed` without the handoffs of chats `ids` (a pane that closed). */
export function forgetChain(handed, ids) {
  const gone = new Set(ids)
  return Object.fromEntries(Object.entries(handed ?? {}).filter(([id]) => !gone.has(id)))
}
