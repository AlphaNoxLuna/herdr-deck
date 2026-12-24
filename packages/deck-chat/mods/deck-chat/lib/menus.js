// The input box's two menus, worked out from the text alone: `/` at the start lists commands (Deck's
// own and the agent's), an `@` word at the cursor lists files on the agent's machine. What a menu
// lists for what's typed, and what picking a file does to the text. Cursor positions are UTF-16
// offsets, as the text field reports them and as JS strings count.

/** The commands Deck answers itself instead of passing them on: /model and /effort open their
 * pickers, /clear starts a new session in the same pane. The agent's own commands of these names
 * are left out of the menu. */
export const DECK_COMMANDS = ['model', 'effort', 'clear']

/** How many rows a menu shows at most. */
const ROWS = 40

/** Resolve the focused menu before submitting the draft. A pending file search still owns Enter. */
export function menuAction(key, menu, rows, at, loading = false) {
  if (!rows.length && !loading) return null
  if (key === 'escape') return { close: true }
  if (!rows.length) return { wait: true }
  if (key === 'down' || key === 'up') return { at: (at + (key === 'down' ? 1 : -1) + rows.length) % rows.length }
  if (key !== 'tab' && key !== 'enter') return null
  const pick = rows[Math.min(at, rows.length - 1)]
  if (key === 'enter' && pick.from === 'agent' && menu.query === pick.name.toLowerCase()) return null
  return { pick }
}

/**
 * The menu the text calls up with the cursor at `cursor`, or null:
 *   { kind: 'slash', query }               the whole text is `/word`
 *   { kind: 'mention', query, start, end } an `@word` at the cursor; start..end is the word to replace
 * Queries are lowercase.
 */
export function menuFor(text, cursor) {
  const slash = /^\/(\S*)$/.exec(text)
  if (slash) return { kind: 'slash', query: slash[1].toLowerCase() }
  const before = text.slice(0, cursor)
  const at = /(?:^|\s)@(\S*)$/.exec(before)
  if (!at) return null
  const start = before.length - at[1].length - 1
  const rest = /^\S*/.exec(text.slice(cursor))[0]
  return { kind: 'mention', query: at[1].toLowerCase(), start, end: cursor + rest.length }
}

/**
 * The command rows for a query: Deck's commands first, then the agent's. A name that starts with
 * it (or whose part after a `plugin:` prefix does) comes before one that only holds it somewhere,
 * in its name or description. agent: [{ name, about, hint }] as the session reports them.
 * Rows: { name, about?, hint?, from: 'deck' | 'agent' }.
 */
export function slashRows(agent, query) {
  const starts = (name) => name.toLowerCase().startsWith(query) || name.toLowerCase().split(':').pop().startsWith(query)
  const deck = DECK_COMMANDS.filter(starts).map((name) => ({ name, from: 'deck' }))
  const own = (agent ?? []).filter((c) => !DECK_COMMANDS.includes(c.name))
  const first = own.filter((c) => starts(c.name))
  const then = query ? own.filter((c) => !first.includes(c) && `${c.name}\n${c.about ?? ''}`.toLowerCase().includes(query)) : []
  return [...deck, ...[...first, ...then].map((c) => ({ ...c, from: 'agent' }))].slice(0, ROWS)
}

/** The files for a query, as Claude Code matches them: the file's name starting with it, then the
 * path holding it, then the path holding its letters in order. */
export function fileRows(files, query, limit = ROWS) {
  const q = query.toLowerCase()
  if (!q) return files.slice(0, limit)
  const name = (f) => f.slice(f.lastIndexOf('/') + 1)
  const inOrder = (f) => {
    let i = 0
    for (const ch of f) if (ch === q[i]) i++
    return i === q.length
  }
  const low = files.map((f) => [f, f.toLowerCase()])
  const a = low.filter(([, f]) => name(f).startsWith(q))
  const b = low.filter(([, f]) => !name(f).startsWith(q) && f.includes(q))
  const c = q.length > 1 ? low.filter(([, f]) => !f.includes(q) && inOrder(f)) : []
  return [...a, ...b, ...c].slice(0, limit).map(([f]) => f)
}

/** The text with the menu's `@word` replaced by the picked file, followed by a space, and the
 * cursor after that space. A path with spaces in it is quoted. */
export function insertMention(text, menu, path) {
  const word = `@${/\s/.test(path) ? `"${path}"` : path}`
  const after = text.slice(menu.end)
  const gap = /^\s/.test(after) ? '' : ' '
  const next = text.slice(0, menu.start) + word + gap + after
  return { text: next, cursor: menu.start + word.length + 1 }
}
