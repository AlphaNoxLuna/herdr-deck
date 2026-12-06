// Deck's accent palette: the default lime plus seven restrained, low-saturation dark-mode tones.
export const DEFAULT_ACCENT = 'lime'
const ACCENT_FG = '#0a0b0d'
const SOFT_WORKING = '#86c989'

export const ACCENTS = [
  { id: 'lime', hex: '#c8f25a', working: '#c8f25a', en: 'Lime', zh: '青柠', isDefault: true },
  { id: 'sage', hex: '#8fb996', working: SOFT_WORKING, en: 'Sage', zh: '鼠尾草' },
  { id: 'mist', hex: '#7fb5b5', working: SOFT_WORKING, en: 'Mist', zh: '雾青' },
  { id: 'fjord', hex: '#89a8c9', working: SOFT_WORKING, en: 'Fjord', zh: '雾蓝' },
  { id: 'iris', hex: '#a99fd1', working: SOFT_WORKING, en: 'Iris', zh: '暮紫' },
  { id: 'sand', hex: '#d4b483', working: SOFT_WORKING, en: 'Sand', zh: '暖沙' },
  { id: 'clay', hex: '#cf928a', working: SOFT_WORKING, en: 'Clay', zh: '陶粉' },
  { id: 'stone', hex: '#c4c8ce', working: SOFT_WORKING, en: 'Stone', zh: '石白' },
]

export function getAccent(id) {
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]
}

/** Applies the picked accent to a base theme palette; default lime leaves the theme as-is. */
export function applyAccent(base, id) {
  const a = getAccent(id)
  if (a.isDefault) return base
  return { ...base, accent: a.hex, accent_foreground: ACCENT_FG, working: a.working }
}
