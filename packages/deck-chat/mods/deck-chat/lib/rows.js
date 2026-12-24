// The rows a chat list draws, as in the prototype: a run of the agent's thinking and tool calls folds
// into one Process Group line that sums up what it did, a run of file edits into one line with the
// files and lines it changed, and everything else is a row of its own. Pure: the pane draws the rows.

const groupable = (x) => x?.t === 'tool' && !['declined', 'unknown', 'stopped'].includes(x.status)

/** Whether an item belongs to a Process Group: thinking, or a tool call that isn't a file edit. */
export const isProcess = (x) => x?.t === 'thinking' || (groupable(x) && x.body?.kind !== 'edit')

/** Whether an item is a file edit, which groups with the edits next to it. */
export const isEdit = (x) => groupable(x) && x.body?.kind === 'edit'

/**
 * The items as rows: { t: 'process', items } for a run of two or more thinking and tool calls,
 * { t: 'edits', items } for a run of two or more edits, { t: 'item', item } for the rest (a run of
 * one included).
 */
export function chatRows(items) {
  const rows = []
  const close = (run) => {
    if (!run) return
    rows.push(run.items.length > 1 ? run : { t: 'item', item: run.items[0] })
  }
  let run = null
  for (const x of items ?? []) {
    const kind = isProcess(x) ? 'process' : isEdit(x) ? 'edits' : null
    if (kind && run?.t === kind) {
      run.items.push(x)
      continue
    }
    close(run)
    run = null
    if (kind) run = { t: kind, items: [x] }
    else rows.push({ t: 'item', item: x })
  }
  close(run)
  return rows
}

/** Follow output only at the bottom. A new page or a fold changes layout, not the last message. */
export function listPosition(previous, { shown, tail, view, end, anchored }) {
  const shrunk = previous?.end && view < previous.view - 1
  const pinned = Boolean(end || shrunk)
  return {
    shown, tail, view, end: pinned,
    follow: !anchored && pinned && (shrunk || shown !== previous?.shown),
    unread: !pinned && Boolean(previous?.unread || (previous?.tail && tail && tail !== previous.tail)),
  }
}

const isSkill = (x) => x.t === 'tool' && x.body?.kind === 'other' && x.body.name === 'Skill'

/**
 * What a Process Group did, one part per kind in the order each first came: { k: 'skill', name } or
 * { k: 'skills', n }, { k: 'thought', secs } (secs summed; 0 when nobody reported them),
 * { k: 'commands' | 'reads' | 'searches' | 'tools', n }.
 */
export function processParts(items) {
  const parts = new Map()
  const skills = []
  for (const x of items ?? []) {
    const k = x.t === 'thinking' ? 'thought'
      : isSkill(x) ? 'skills'
        : { command: 'commands', read: 'reads', search: 'searches' }[x.body?.kind] ?? 'tools'
    const p = parts.get(k) ?? (k === 'thought' ? { k, secs: 0 } : { k, n: 0 })
    if (k === 'thought') p.secs += x.secs || 0
    else p.n++
    if (k === 'skills') skills.push(x.body.summary)
    parts.set(k, p)
  }
  return [...parts.values()].map((p) => (p.k === 'skills' && p.n === 1 ? { k: 'skill', name: skills[0] } : p))
}

/** The newest step of a group still going: a tool running or thinking still streaming; null when none is. */
export function liveStep(items) {
  for (let i = (items?.length ?? 0) - 1; i >= 0; i--) {
    const x = items[i]
    if (x.status === 'running' || x.live) return x
  }
  return null
}

/** How many of a group's tool calls failed. */
export const failedCount = (items) => (items ?? []).filter((x) => x.t === 'tool' && x.status === 'err').length

/** A run of edits in a line: files counted once however often they changed, lines summed. */
export function editTotals(items) {
  const xs = items ?? []
  return {
    files: new Set(xs.map((x) => x.body?.path)).size,
    add: xs.reduce((n, x) => n + (x.body?.add ?? 0), 0),
    del: xs.reduce((n, x) => n + (x.body?.del ?? 0), 0),
    running: xs.some((x) => x.status === 'running'),
    failed: failedCount(xs),
  }
}
