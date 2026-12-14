// Taking a session over in a chat: `claude --resume <id>` (Codex: thread/resume) in a new chat, which
// then shows the session's history and goes on writing the same session file. A session some other
// process has open (a terminal running `claude --resume`, another chat) is refused, naming the
// terminal that has it (lib/takeover.js). The palette's "Chat: Continue a session in chat" opens a tab with the form
// below; until Deck offers it elsewhere, that is the way in.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Input } from 'gpui-base'
import { exec, hc, checking, focused, spaces, terminals, run } from 'herdr'
import { palette, tr, Field, MONO, mono, spinner } from './ui.js'
import { newChat } from './launch.js'
import { TAKEOVER_SH, parseTakeover, occupied, holderTerminal } from './lib/takeover.js'

/** Which agent families a chat can take a session of, in the order a bare session id is looked for. */
const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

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
 * Takes session `session` of family `kind` over in a new chat in the shown tab (no kind: the first
 * family that has a session by that id here). Resolves { ok: true } once the chat pane is split, else
 * { ok: false, error?, terminal? } (terminal: the one that has the session). cfg: Claude's config
 * folder ("" = ~/.claude). recent: false when the caller just ended the process that wrote the
 * session itself, so a file written moments ago doesn't count as in use.
 */
export async function continueChat(cx, { kind = null, session, cfg = '', recent = true }) {
  // A host call made before the palette's click returns never settles: wait a tick first.
  await cx.sleep(0)
  const f = focused()
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active)
  const on = space?.machine ?? null
  let t = null
  let found = null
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
  return { ok: await newChat(cx, { kind: found, resume: session, until: t.lines, cwd: t.cwd }) }
}

/** The palette's way in: a tab asking for the session's id, which becomes the chat's tab. */
export class ResumeForm {
  constructor(cx) {
    this.field = new Field('Session id')
    this.field.on('submit', (_e, cx) => this.submit(cx))
    /** While the session is looked up and the chat starts. */
    this.busy = false
    /** What went wrong last: { error, terminal? }. */
    this.result = null
    if (!checking()) cx.timer.after(0, () => this.field.focus())
  }

  submit(cx) {
    const id = this.field.value().trim()
    if (!id || this.busy) return
    if (!/^[A-Za-z0-9_-]+$/.test(id)) {
      this.result = { error: tr('A session id has only letters, digits and dashes.') }
      return cx.notify()
    }
    // The form has the keyboard: its pane is the focused one, and its tab is where the chat goes.
    const own = focused()?.pane ?? null
    this.busy = true
    this.result = null
    cx.notify()
    cx.spawn(async (cx) => {
      const r = await continueChat(cx, { session: id })
      this.busy = false
      if (r.ok) {
        if (own) run('pane.close', { pane: own })
        return
      }
      this.result = r
      cx.notify()
    })
  }

  render(cx) {
    const t = palette()
    this.field.sync(cx)
    const r = this.result
    const go = h_flex().id('resume-go').h(30).px(14).flex_none().items_center().rounded(7).bg(this.busy ? t.raised : t.accent)
      .text_size(13).text_color(this.busy ? t.dim : t.accent_foreground)
      .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.9)).on_click((_e, cx) => this.submit(cx)))
      .child(tr('Continue'))
    return div().size_full().bg(t.background).flex().items_center().justify_center().p(24)
      .child(v_flex().w(480).max_w('100%').gap(10).px(18).py(16).rounded(10).border_1().border_color(t.line2).bg(t.surface)
        .child(div().text_size(15).font_medium().text_color(t.foreground).child(tr('Continue a session in chat')))
        .child(div().text_size(12.5).text_color(t.fg2).child(tr('The chat takes the session over: it shows what was said so far and goes on in the same session file.')))
        .child(h_flex().w_full().gap(8).items_center()
          .child(div().flex_1().min_w(0).h(30).px(9).rounded(7).border_1().border_color(t.line2).bg(t.background).flex().items_center()
            .child(Input.new(this.field.state()).w_full().font_family(MONO).text_size(12.5).text_color(t.foreground)))
          .child(go))
        .child(mono(t, tr('Claude Code and Codex show it with /status. It is also in the name of the session’s file, under ~/.claude/projects or ~/.codex/sessions.'), 11.5, t.dim).whitespace_normal())
        .when(this.busy, (el) => el.child(h_flex().gap(8).items_center().child(spinner(t, 11)).child(mono(t, tr('Looking the session up…'), 12, t.muted))))
        .when(Boolean(r?.error), (el) => el.child(mono(t, r.error, 12, t.warn).whitespace_normal()))
        .when(Boolean(r?.terminal), (el) => el.child(h_flex().id('resume-show').cursor_pointer().text_size(12.5).text_color(t.accent)
          .hover((s) => s.opacity(0.8))
          .on_click(() => run('pane.focus', { terminal: r.terminal }))
          .child(tr('Show that terminal')))))
  }

  release() {
    this.field.release()
  }
}
