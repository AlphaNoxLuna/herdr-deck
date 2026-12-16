// The look of the chat pane: Deck's shared palette, words and elements come from kit.js (the same file
// in every Deck mod); this adds the mod's own icons.
import { div, svg } from 'gpui-kit'

export * from './kit.js'

export const icon = (name, size = 15) => svg(`mods/deck-chat/icons/${name}.svg`).size(size).flex_none()

/** A small ring that turns: work in progress. */
export const spinner = (t, size = 12) => icon('spinner', size).text_color(t.accent).spin(800)

// Deck's emblem as the left column's head draws it (mods/deck/side.js): the deck's four panels as a 2×2
// grid whose cells breathe in the accent out of phase, with a > prompt in the first. Drawn at 28px
// there; cells: left, top, size, at that scale, and the period each pulses over.
const MARK = 28
const MARK_CELLS = [[4, 4, 1300], [14, 4, 1700], [4, 14, 2100], [14, 14, 2600]]

/** The emblem at `size` px: the chat's "Working" line shows it at 16. */
export function herdrMark(t, size = MARK) {
  const k = (size - 2) / (MARK - 2)
  const cell = ([left, top, period]) => div().absolute().top(top * k).left(left * k).size(8 * k).rounded(2 * k)
    .border_1().border_color(t.markCellBorder).bg(t.markCellBg)
    .child(div().absolute().inset_0().rounded(2 * k).bg(t.accent + 'd9').loop('opacity', { from: 0.2, to: 1, period }))
  return div().size(size).flex_none().rounded(8 * size / MARK).border_1().border_color(t.accent + (t.light ? '59' : '4d'))
    .bg(t.markBg).overflow_hidden()
    .child(div().relative().size_full()
      .children(MARK_CELLS.map(cell))
      .child(icon('mark-prompt', 8 * k).absolute().top(4 * k).left(4 * k).text_color(t.markPrompt)))
}
