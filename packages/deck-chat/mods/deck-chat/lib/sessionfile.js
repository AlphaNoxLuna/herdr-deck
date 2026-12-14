// The session file: how Deck's usage collector (herdr/mods/deck/lib/collect.js, USAGE_SH) learns which
// session a bridge runs. Deck finds an agent's session log from its terminal's foreground process,
// which in Chat Mode is this bridge, not the CLI, and after /clear or a resume the CLI's own files may
// not say which session is current; so the bridge writes it down, in
// ~/.cache/herdr-deck/chat/sessions/<bridge pid>.txt (mode 0600), one `key=value` a line:
//
//   kind=claude | codex | antigravity
//   session=<the session id: Claude's session id, Codex's thread id, Antigravity's conversation id;
//            empty while the CLI has none yet>
//   cwd=<the folder the CLI runs in>
//   cost=<USD the session has cost so far, once a turn_end has said>
//
// Adapters need do nothing for it: the bridge passes it every event they emit, and it takes kind, cwd
// and sessionId from `session` events and costUsd from `turn_end`. Runs in the bridge under Node.
import { mkdirSync, writeFileSync, renameSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Where the files live, under the home folder of the machine the bridge runs on. */
export const SESSION_DIR = '.cache/herdr-deck/chat/sessions'

/** dir: the folder (SESSION_DIR under home); pid: the bridge's. log(text): a write that failed. */
export function createSessionFile({ dir, pid, log = () => {} }) {
  const path = join(dir, `${pid}.txt`)
  const cur = { kind: '', session: '', cwd: '', cost: '' }
  let written = ''
  let failed = false

  // Files of bridges that ended without removing theirs (killed, a crash, a reboot).
  try {
    for (const name of readdirSync(dir)) {
      const other = Number(name.match(/^(\d+)\.txt$/)?.[1])
      if (!other || other === pid) continue
      try {
        process.kill(other, 0)
      } catch (e) {
        if (e.code === 'ESRCH') rmSync(join(dir, name), { force: true })
      }
    }
  } catch {}

  function write() {
    const text = `kind=${cur.kind}\nsession=${cur.session}\ncwd=${cur.cwd}\n${cur.cost === '' ? '' : `cost=${cur.cost}\n`}`
    if (text === written) return
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(`${path}.tmp`, text, { mode: 0o600 })
      renameSync(`${path}.tmp`, path)
      written = text
    } catch (e) {
      if (!failed) log(`can't write ${path}: ${e.message}`)
      failed = true
    }
  }

  return {
    /** One event the adapter emitted. */
    note(e) {
      if (e.type === 'session') {
        if (e.kind) cur.kind = e.kind
        if (e.cwd) cur.cwd = e.cwd
        if (e.sessionId && e.sessionId !== cur.session) {
          cur.session = e.sessionId
          cur.cost = ''
        }
      } else if (e.type === 'turn_end' && typeof e.costUsd === 'number') cur.cost = String(e.costUsd)
      else return
      if (cur.kind) write()
    },
    remove() {
      rmSync(path, { force: true })
    },
  }
}
