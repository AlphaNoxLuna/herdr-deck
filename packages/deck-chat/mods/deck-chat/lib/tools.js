// The cards a tool call shows as in the chat (the prototype's ToolBody), and the helpers each agent's
// adapter makes them with: output kept to a size the bridge can buffer and replay, diffs as unified
// text, and a diff's rows for drawing. No imports: the bridge makes the cards under Node, the pane
// draws them in Herdr.
//
// Bodies, by kind:
//   command  { cmd, output, exit?, earlier? }          a shell command; earlier: output lines left out above
//   edit     { path, diff, add, del, more?, error? }   a file written or changed; diff: unified hunks
//   read     { path, lines?, error? }                  a file read; lines: how many
//   search   { pattern, hits, more?, error? }          hits: one per line
//   other    { name, summary, output, more?, error? }  any other tool: its name, the gist of its input
// more: lines left out below. error: why the tool failed, when its card has nowhere else to say it.

/** How much of a tool's output a card keeps. */
export const KEEP_LINES = 200
export const KEEP_CHARS = 20_000
/** How much of a diff an edit card keeps. */
export const DIFF_LINES = 400

const lines = (text) => String(text ?? '').replace(/\n+$/, '').split('\n')

/** The end of a command's output: { text, earlier } (earlier: how many lines are left out above). */
export function tail(text, keep = KEEP_LINES, chars = KEEP_CHARS) {
  const all = lines(text)
  const kept = all.slice(-keep).join('\n')
  return { text: kept.length > chars ? kept.slice(-chars) : kept, earlier: Math.max(0, all.length - keep) }
}

/** The start of a list or diff: { text, more } (more: how many lines are left out below). */
export function head(text, keep = KEEP_LINES, chars = KEEP_CHARS) {
  const all = lines(text)
  const kept = all.slice(0, keep).join('\n')
  return { text: kept.length > chars ? kept.slice(0, chars) : kept, more: Math.max(0, all.length - keep) }
}

/** Unified diff text from a patch's hunks ({ oldStart, oldLines, newStart, newLines, lines }). */
export function patchDiff(hunks) {
  return (hunks ?? []).flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...(h.lines ?? [])]).join('\n')
}

/** A new file as one hunk of added lines. */
export function addedDiff(content) {
  const text = String(content ?? '')
  if (!text) return ''
  const added = lines(text)
  return [`@@ -0,0 +1,${added.length} @@`, ...added.map((l) => `+${l}`)].join('\n')
}

/** A change before the tool has said where it landed: the old lines out, the new lines in. */
export function replaceDiff(old, next) {
  const out = old ? lines(old).map((l) => `-${l}`) : []
  const into = next ? lines(next).map((l) => `+${l}`) : []
  return [...out, ...into].join('\n')
}

/** The most line pairs fileDiff compares one by one; past it the changed middle goes out and in whole. */
const DIFF_CELLS = 4_000_000

/**
 * Unified hunks (`context` lines around each change) between a whole file before and after a
 * change, for tools that report the file rather than the patch. The lines both ends share are set
 * aside first, so only the changed middle is compared.
 */
export function fileDiff(before, after, context = 3) {
  const a = before ? lines(before) : []
  const b = after ? lines(after) : []
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const am = a.slice(p, a.length - s)
  const bm = b.slice(p, b.length - s)
  const same = (from, to) => a.slice(from, to).map((l) => [' ', l])
  const ops = [...same(0, p), ...middle(am, bm), ...same(a.length - s, a.length)]
  // Each hunk runs from `context` lines before a change to `context` after the last change near it.
  const changed = ops.flatMap((op, i) => (op[0] === ' ' ? [] : [i]))
  const out = []
  let i = 0
  while (i < changed.length) {
    let j = i
    while (j + 1 < changed.length && changed[j + 1] - changed[j] <= 2 * context) j++
    const from = Math.max(0, changed[i] - context)
    const to = Math.min(ops.length, changed[j] + context + 1)
    const before = ops.slice(0, from)
    const o = before.filter((op) => op[0] !== '+').length
    const n = before.filter((op) => op[0] !== '-').length
    const hunk = ops.slice(from, to)
    const ol = hunk.filter((op) => op[0] !== '+').length
    const nl = hunk.filter((op) => op[0] !== '-').length
    out.push(`@@ -${ol ? o + 1 : o},${ol} +${nl ? n + 1 : n},${nl} @@`, ...hunk.map(([k, l]) => k + l))
    i = j + 1
  }
  return out.join('\n')
}

/** The changed middle of two files as [' ' | '-' | '+', line] steps: a longest common subsequence. */
function middle(a, b) {
  if (!a.length || !b.length || a.length * b.length > DIFF_CELLS) return [...a.map((l) => ['-', l]), ...b.map((l) => ['+', l])]
  const w = b.length + 1
  const t = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push([' ', a[i++]])
      j++
    } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) ops.push(['-', a[i++]])
    else ops.push(['+', b[j++]])
  }
  while (i < a.length) ops.push(['-', a[i++]])
  while (j < b.length) ops.push(['+', b[j++]])
  return ops
}

/** How many lines a diff adds and removes. */
export function diffCount(diff) {
  let add = 0
  let del = 0
  for (const l of String(diff ?? '').split('\n')) {
    if (l.startsWith('+')) add++
    else if (l.startsWith('-')) del++
  }
  return { add, del }
}

/** An edit card's body from its path and full diff, the diff cut to what a card keeps. */
export function editBody(path, diff, error) {
  const { add, del } = diffCount(diff)
  const { text, more } = head(diff, DIFF_LINES)
  return { kind: 'edit', path, diff: text, add, del, ...(more ? { more } : {}), ...(error ? { error } : {}) }
}

/**
 * A diff's rows to draw: hunk headers, and lines with their old (`o`) and new (`n`) line numbers
 * when a hunk header gave them.
 */
export function diffRows(diff) {
  const rows = []
  let o = null
  let n = null
  for (const l of String(diff ?? '').split('\n')) {
    if (l.startsWith('@@')) {
      const m = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      o = m ? Number(m[1]) : null
      n = m ? Number(m[2]) : null
      rows.push({ t: 'hunk', s: l })
    } else if (l.startsWith('+')) {
      rows.push({ t: 'add', ...(n !== null ? { n: n++ } : {}), s: l.slice(1) })
    } else if (l.startsWith('-')) {
      rows.push({ t: 'del', ...(o !== null ? { o: o++ } : {}), s: l.slice(1) })
    } else if (l.startsWith(' ')) {
      rows.push({ t: 'ctx', ...(o !== null ? { o: o++, n: n++ } : {}), s: l.slice(1) })
    }
  }
  return rows
}

/** How many hits a search body lists. */
export const hitCount = (hits) => String(hits ?? '').split('\n').filter((l) => l.trim()).length

/** Puts the agent's todo list `item` at the end of `items` (changed in place), in place of the one
 * there before: a chat shows one todo card, where the list last changed. */
export function putTodo(items, item) {
  const i = items.findIndex((x) => x.t === 'todo')
  if (i >= 0) items.splice(i, 1)
  items.push(item)
}
