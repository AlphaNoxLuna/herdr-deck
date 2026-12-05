// Moving between the deck's parts: layout nodes, the panel's pages, and hand-offs between parts.
import { layout, run, setShared, shared, focused, panes, agents } from 'herdr'

export const PANELS = [
  { id: 'files', node: 'deck-files', label: 'Files' },
  { id: 'git', node: 'deck-git', label: 'Git' },
  { id: 'agent', node: 'deck-agent', label: 'Agent' },
]

export function findNode(node, id) {
  if (!node || typeof node !== 'object') return null
  if (node.id === id) return node
  for (const child of node.children ?? []) {
    const hit = findNode(child, id)
    if (hit) return hit
  }
  return null
}

export const shown = (id) => {
  const n = findNode(layout(), id)
  return Boolean(n) && !n.hidden
}

/** The panel page on show, or null when the right column is hidden. */
export function activePanel() {
  const root = layout()
  if (findNode(root, 'deck-right')?.hidden) return null
  const node = findNode(root, 'deck-panel')?.active
  return PANELS.find((p) => p.node === node)?.id ?? 'files'
}

export function showPanel(id) {
  const p = PANELS.find((x) => x.id === id)
  if (!p) return
  run('layout.select', { stack: 'deck-panel', child: p.node })
  run('layout.show', { id: 'deck-right' })
}

export const toggle = (id) => run('layout.toggle', { id })

/** The agent the Agent page shows: the one picked in the list, else the focused pane's. */
export function selectedAgent() {
  const list = agents()
  const picked = shared('deck.agent')
  if (picked && list.some((a) => a.address === picked)) return picked
  const f = focused()
  return list.find((a) => a.focused || (f?.pane && a.pane === f.pane))?.address ?? list[0]?.address ?? null
}

export function pickAgent(a) {
  setShared('deck.agent', a.address)
  if (a.pane) run('pane.focus', { pane: a.pane })
  else run('terminal.peek', { terminal: a.address })
}

/** Ask the Files page to show a file (absolute, on that machine). */
export function requestFile(path, on) {
  setShared('deck.files.request', { path, on: on ?? null, at: Date.now() })
  showPanel('files')
}

/** Types text at the focused terminal's prompt without pressing Enter (through the clipboard). */
export function insertIntoTerminal(cx, text) {
  cx.write_to_clipboard(text)
  const pane = focused()?.pane ?? panes().find((p) => p.focused)?.pane
  if (pane) run('pane.focus', { pane })
  run('terminal.paste')
}
