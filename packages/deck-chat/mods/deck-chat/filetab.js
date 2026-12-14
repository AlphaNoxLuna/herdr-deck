// Opens a file in a tab of the work area as Deck's Files panel does (deck's preview.js openFileTab):
// the deck mod's `file` part, noted in the registry Deck keeps of its file tabs, so a file already
// open gets its tab shown instead of a second one.
import { run, spaces, panes, shared, setShared } from 'herdr'
import { basename, parentDir } from './lib/format.js'

const FILE_TABS = 'deck.fileTabs'

/** Shows a file in a tab of the active space: its tab when one is open, else a new one. */
export function openFileTab(path, on, root) {
  const space = spaces().find((s) => s.active)
  const tabs = space?.tabs ?? []
  const known = shared(FILE_TABS) ?? {}
  const holds = (tab) => panes().some((p) => p.tab === tab.id && p.mod === 'deck')
  const same = (f) => f && f.path === path && (f.on ?? null) === (on ?? null)
  const open = tabs.find((tb) => holds(tb) && same(known[`${space?.id}\0${tb.name}`]))
  if (open) return run('tab.select', { id: open.id })
  // Another file with this name is open: name the folder too.
  const taken = tabs.some((tb) => tb.name === basename(path) && holds(tb))
  const name = taken ? `${basename(path)} · ${basename(parentDir(path))}` : basename(path)
  setShared(FILE_TABS, Object.fromEntries([...Object.entries(known), [`${space?.id}\0${name}`, { path, on: on ?? null }]].slice(-50)))
  run('tab.new', { name, mod: 'deck', props: { part: 'file', path, on: on ?? null, root, space: space?.id ?? null, tabName: name } })
}
