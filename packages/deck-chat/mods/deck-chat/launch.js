// Starting a chat agent: its host terminal (running the bridge) goes into the shown tab, the chat pane
// is split beside it, and the chat pane, once it finds itself, zooms over the terminal (pane.js).
import { appHome, exec, hc, focused, spaces, panes, run, setShared, notify, home } from 'herdr'
import { tr } from './ui.js'
import { hostArgv, hcRunArgs, bridgeArgs, handPath } from './lib/host.js'

/** The chat pane a launch is about to split: { id, before (pane ids), at }. The new pane claims it. */
export const PENDING = 'deck.chat.pending'

const fail = (body) => {
  notify({ title: tr('Couldn’t start the chat'), body, level: 'error' })
  return false
}

/**
 * Starts a chat of `kind` ('claude') in the shown tab. Resolves true once the chat pane is split.
 * resume: a session to take over (resume.js checked nobody else has it), until: how many lines its
 * file had, so history shows only those; cwd: the folder to work in, else the shown one.
 */
export async function newChat(cx, { kind, model, resume, until, cwd: folder } = {}) {
  // A host call made before the palette's click returns never settles: wait a tick first.
  await cx.sleep(0)
  const f = focused()
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active)
  const tab = f?.tab ?? space?.tabs.find((t) => t.active)?.id
  if (!space || !tab) return fail(tr('No tab is shown.'))
  if (space.machine) return fail(tr('Chat runs on this computer only for now.'))

  const id = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const hand = handPath(appHome(), id)
  const cwd = folder || f?.cwd || space.folder || home()
  const shell = (await exec('sh', ['-c', 'printf %s "$SHELL"']).catch(() => null))?.stdout.trim()
  const argv = hostArgv(shell, `${appHome()}/mods/deck-chat/bridge.mjs`, bridgeArgs({ kind, hand, model, resume }))
  const r = await hc(hcRunArgs({ space: space.id, tab, cwd, argv }))
  let terminal = null
  try {
    terminal = JSON.parse(r.stdout).address
  } catch {}
  if (r.code !== 0 || !terminal) return fail(r.stderr.trim() || r.stdout.trim())

  // The terminal joins the tab as a pane a moment after hc returns.
  let host = null
  for (let i = 0; i < 100 && !host; i++) {
    host = panes().find((p) => p.terminal === terminal)?.pane ?? null
    if (!host) await cx.sleep(20)
  }
  if (!host) return fail(tr('The agent’s terminal didn’t show up in the tab.'))

  setShared(PENDING, { id, before: panes().map((p) => p.pane), at: Date.now() })
  // Zoomed onto the terminal first, so the split happens behind the zoom and the chat takes it over
  // without a frame of the two side by side.
  if (!panes().find((p) => p.pane === host)?.zoomed) run('pane.zoom', { pane: host })
  run('pane.split', { direction: 'right', pane: host, mod: 'deck-chat', props: { id, kind, hand, terminal, cwd, ...(resume ? { resume, until } : {}) } })
  return true
}
