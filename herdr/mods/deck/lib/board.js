// Agent board layout helpers and shared agent title cleanup.

const clean = (s) => (s ?? '').replace(/^(?:\[ [!.] \] |[✋⏳✳✶✻✢·⠀-⣿]️?\s*)+/u, '').trim()

/** What an agent row or board card titles itself: live title, else pane name, tab name, program or address. */
export function agentTitle(a) {
  const live = clean(a.title)
  if (live && live !== a.address && live !== a.program?.name && !/^[~/]/.test(live) && !/^t\d+$/.test(live)) return live
  if (a.pane_name) return a.pane_name
  if (a.tab_name && !/^\d+$/.test(a.tab_name)) return a.tab_name
  return a.program?.name ?? a.address
}

/** Splits agents into top-level board columns by status order and collects helpers per parent. */
export function boardColumns(all, statusOrder) {
  const top = all.filter((a) => !a.helper)
  const kids = new Map()
  for (const a of all) if (a.parent) kids.set(a.parent, [...(kids.get(a.parent) ?? []), a])
  const columns = statusOrder.map((status) => ({ status, cards: top.filter((a) => a.status === status) }))
  const order = columns.flatMap((c) => c.cards.map((a) => a.address))
  return { top, columns, helpersOf: (addr) => kids.get(addr) ?? [], order }
}

/** Responsive grid mode by logical container width: 4-col wide, 2x2 medium, 1-col narrow. */
export function boardLayoutMode(width) {
  if (!width || width >= 920) return 'wide'
  if (width >= 520) return 'medium'
  return 'narrow'
}
