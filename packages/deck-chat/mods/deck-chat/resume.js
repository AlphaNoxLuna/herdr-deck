// Taking a session over in a chat: `claude --resume <id>` (Codex: thread/resume) in a new chat, which
// then shows the session's history and goes on writing the same session file. A session some other
// process has open (a terminal running `claude --resume`, another chat) is refused, naming the
// terminal that has it (lib/takeover.js).
import { exec, hc, focused, spaces, terminals } from 'herdr'
import { tr } from './ui.js'
import { newChat } from './launch.js'
import { TAKEOVER_SH, parseTakeover, occupied, holderTerminal } from './lib/takeover.js'
import { NAMES } from './lib/models.js'

/**
 * The machine's live terminals as `hc get` describes them: { address, pid, fg, name, where, chat }.
 * chat: it is a chat's host terminal (it runs the bridge).
 */
async function machineTerminals(on) {
  const here = terminals().filter((x) => x.state === 'live' && (on ? x.address.startsWith(`${on}/`) : !x.address.includes('/')))
  const got = await Promise.all(here.map(async (x) => {
    try {
      const r = JSON.parse((await hc(['get', x.address, '--json'])).stdout)
      const argv = [...(r.argv ?? []), ...(r.foreground?.argv ?? [])]
      return {
        address: x.address, pid: r.pid ?? null, fg: r.foreground?.pid ?? null,
        // Claude Code names its process after its version: the program's name or its file says more.
        name: r.name || r.title || x.program?.name || String(r.foreground?.argv?.[0] ?? '').split('/').pop() || x.address,
        where: r.labels?.where ?? r.where ?? '',
        chat: argv.some((a) => /(^|\/)bridge[^/]*\.mjs$/.test(String(a))),
      }
    } catch {
      return null
    }
  }))
  return got.filter(Boolean)
}

/** Why a session in use can't be taken over, in words: { error, terminal? }. */
async function refusal(busy, on) {
  if (busy.by === 'recent') return { error: tr('This session was written {n} s ago, perhaps by a program Deck can’t see. Try again in a moment.', { n: busy.age }) }
  const terms = await machineTerminals(on)
  for (const h of busy.holders) {
    const term = holderTerminal(h, terms)
    if (term) {
      return {
        error: term.chat
          ? tr('This session is open in a chat ({where}). Close that chat first.', { where: term.where || term.address })
          : term.where
          ? tr('This session is open in the terminal “{name}” ({where}). End it there first.', { name: term.name, where: term.where })
          : tr('This session is open in the terminal “{name}”. End it there first.', { name: term.name }),
        terminal: term.address,
      }
    }
  }
  const h = busy.holders[0]
  const program = (h.chain[0]?.args ?? '').slice(0, 80)
  return { error: tr('This session is open in another program: {program} (pid {pid}).', { program, pid: h.pid }) }
}

/**
 * Takes session `session` over in a new chat in the shown tab. Without a kind, use the first family
 * with that session ID. Returns { ok, error?, terminal? } with the terminal holding the session if
 * known. cfg: Claude's config folder ("" = ~/.claude). Set recent to false if the caller just ended
 * the process that wrote the session.
 */
export async function continueChat(cx, { launch, kind = null, session, cfg = '', recent = true }) {
  // A host call made before the palette's click returns never settles: wait a tick first.
  await cx.sleep(0)
  const f = launch?.focus ?? focused()
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active)
  const on = space?.machine ?? null
  let t = null
  let found = null
  // A bare session id is looked for in every family, in the model picker's order.
  for (const k of kind ? [kind] : Object.keys(NAMES)) {
    try {
      const r = await exec('sh', ['-c', TAKEOVER_SH, 'deck-chat', k, session, cfg], { on, timeout: 30_000 })
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`)
      t = parseTakeover(r.stdout)
    } catch (err) {
      return { ok: false, error: tr('Couldn’t look the session up: {error}', { error: err.message }) }
    }
    if (t.file) {
      found = k
      break
    }
  }
  if (!found) {
    return { ok: false, error: kind ? tr('There is no {name} session {id} here.', { name: NAMES[kind] ?? kind, id: session }) : tr('There is no session {id} here.', { id: session }) }
  }
  const busy = occupied(t, recent ? {} : { recent: 0 })
  if (busy) return { ok: false, ...(await refusal(busy, on)) }
  return { ok: await newChat(cx, { launch, kind: found, resume: session, until: t.lines, cwd: t.cwd }) }
}
