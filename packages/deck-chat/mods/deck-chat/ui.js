// The look of the chat pane: Deck's shared palette, words and elements come from kit.js (the same file
// in every Deck mod); this adds the mod's own icons.
import { svg } from 'gpui-kit'

export * from './kit.js'

export const icon = (name, size = 15) => svg(`mods/deck-chat/icons/${name}.svg`).size(size).flex_none()

/** A small ring that turns: work in progress. */
export const spinner = (t, size = 12) => icon('spinner', size).text_color(t.accent).spin(800)

