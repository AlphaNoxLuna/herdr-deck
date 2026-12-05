// Pure helpers for orders people pick by dragging: no Herdr or GPUI imports, so tests run them under Node.

/** `keys` in the saved order; ones the order doesn't know yet follow, in their own order. */
export function ordered(keys, order = []) {
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length + keys.indexOf(k))
  return [...keys].sort((a, b) => rank(a) - rank(b))
}

/**
 * Dragging `id` over `over`, the pointer `below` its middle: the new order once the dragged one
 * moves past it (heading the way it's dragged), else null.
 */
export function dragOver(ids, id, over, below) {
  if (id === over || below !== ids.indexOf(id) < ids.indexOf(over)) return null
  const next = ids.filter((x) => x !== id)
  next.splice(next.indexOf(over) + (below ? 1 : 0), 0, id)
  return next
}
