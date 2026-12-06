// Deck's accent palette: the default lime plus seven restrained, low-saturation dark-mode tones.
export const ACCENT_KEY = 'deck.accent'
export const DEFAULT_ACCENT = 'lime'
const ACCENT_FG = '#0a0b0d'
const SOFT_WORKING = '#86c989'

export const ACCENTS = [
  { id: 'lime', hex: '#c8f25a', working: '#c8f25a', focus: '#3a4a1c', en: 'Lime', zh: '青柠', isDefault: true },
  { id: 'sage', hex: '#8fb996', working: SOFT_WORKING, focus: '#2d3d30', en: 'Sage', zh: '鼠尾草' },
  { id: 'mist', hex: '#7fb5b5', working: SOFT_WORKING, focus: '#283b3b', en: 'Mist', zh: '雾青' },
  { id: 'fjord', hex: '#89a8c9', working: SOFT_WORKING, focus: '#2b3643', en: 'Fjord', zh: '雾蓝' },
  { id: 'iris', hex: '#a99fd1', working: SOFT_WORKING, focus: '#363345', en: 'Iris', zh: '暮紫' },
  { id: 'sand', hex: '#d4b483', working: SOFT_WORKING, focus: '#443a29', en: 'Sand', zh: '暖沙' },
  { id: 'clay', hex: '#cf928a', working: SOFT_WORKING, focus: '#432f2c', en: 'Clay', zh: '陶粉' },
  { id: 'stone', hex: '#c4c8ce', working: SOFT_WORKING, focus: '#3c3f43', en: 'Stone', zh: '石白' },
]

export function getAccent(id) {
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]
}

export const accentLabel = (a, language) => (language === 'zh' ? a.zh : a.en)

/** Applies the picked accent to a base theme palette; default lime leaves the theme as-is. */
export function applyAccent(base, id) {
  const a = getAccent(id)
  if (a.isDefault) return base
  return { ...base, accent: a.hex, accent_foreground: ACCENT_FG, working: a.working }
}

function patchFocus(node, color) {
  if (!node || typeof node !== 'object') return node
  const next = { ...node }
  if (next.id === 'main' && next.content?.pane?.focus) {
    next.content = { ...next.content, pane: { ...next.content.pane, focus: { ...next.content.pane.focus, color } } }
  }
  if (Array.isArray(next.children)) next.children = next.children.map((c) => patchFocus(c, color))
  return next
}

/** Returns a cloned layout tree with root accent overrides and main pane focus color synced to `id`. */
export function withLayoutAccent(tree, id) {
  if (!tree || typeof tree !== 'object') return null
  const a = getAccent(id)
  const next = patchFocus(tree, a.focus)
  const colors = { ...(next.colors ?? {}) }
  if (a.isDefault) {
    delete colors.accent
    delete colors.accent_foreground
    delete colors.working
  } else {
    colors.accent = a.hex
    colors.accent_foreground = ACCENT_FG
    colors.working = a.working
  }
  if (Object.keys(colors).length) next.colors = colors
  else delete next.colors
  return next
}
