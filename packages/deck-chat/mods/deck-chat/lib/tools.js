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
