// Subtasks in the chat, as in the prototype: a card in the conversation (what the subagent was asked,
// what it is doing or what it reported, its steps) with "Open conversation", which shows its own
// conversation in the pane in place of the main one: read-only, live while it runs, with a bar to
// go back. The main list is kept as it was, scroll position included; the Subtask's list is a list
// of its own.
//
// A Subtask from the session's history may come without its conversation (lib/items.js `subtask`
// with `agent`, and `log` or `session` saying where its session's files are); opening it reads its
// subagent's log on the agent's machine (lib/subtasks.js). An agent that tells nothing of its
// subagent's conversation (Antigravity: `opaque`) gives a card with no way in and no steps.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { exec, checking, home } from 'herdr'
import { tr, MONO, mono, label, icon, spinner } from './ui.js'
import { Messages } from './messages.js'
import { findSubtask, subtaskStep, subtaskSteps, subtaskItems, subtaskLogArgs } from './lib/subtasks.js'
import { HISTORY_SH, FIRST_LINES, subtaskHistory } from './lib/history.js'
import { relative, tildify } from './lib/format.js'

/** A report longer than this many lines (or characters) shows its start until the person opens it. */
const REPORT_LINES = 6
const REPORT_CHARS = 480

/** A report's start: its first lines, cut at a line end; null when it is short enough to show whole. */
function reportStart(text) {
  const all = String(text ?? '')
  const rows = all.split('\n')
  if (rows.length <= REPORT_LINES && all.length <= REPORT_CHARS) return null
  let out = rows.slice(0, REPORT_LINES).join('\n')
  if (out.length > REPORT_CHARS) out = out.slice(0, out.lastIndexOf('\n', REPORT_CHARS) > 0 ? out.lastIndexOf('\n', REPORT_CHARS) : REPORT_CHARS)
  return `${out.trimEnd()} …`
}

export class Subtasks {
  /** onBack(): the person went back to the main conversation. */
  constructor({ onBack } = {}) {
    this.onBack = onBack
    /** The Subtask shown in place of the main conversation, as the ids from the main one down to it. */
    this.path = []
    /** The shown Subtask's list, made when it opens, so it scrolls on its own. */
    this.list = null
    /** Lists no longer shown, freed once no frame can draw them (as cards.js frees editors). */
    this.retired = []
    this.dying = []
    /** Conversations read from subagents' logs, by Subtask id: { loading } | { items } | { error }. */
    this.logs = new Map()
    /** Reports the person opened in full, by Subtask id. */
    this.full = new Set()
  }

  /** Its conversation, as it came or as its log reads. */
  itemsOf(x) {
    return x.items?.length ? x.items : (this.logs.get(x.id)?.items ?? [])
  }

  /** Whether there's a conversation to open: one came, or its log can be read. */
  openable(x) {
    return Boolean(x.items?.length || x.agent)
  }

  /** ctx: the chat's { cwd, on, session } (session: lib/items.js's, the CLI's cwd and session id). */
  enter(x, ctx, cx) {
    this.path = [...this.path, x.id]
    this.fresh()
    if (!x.items?.length && x.agent && !this.logs.has(x.id) && !checking()) this.read(x, ctx, cx)
    cx.notify()
  }

  back(cx) {
    this.path = this.path.slice(0, -1)
    this.fresh()
    if (!this.path.length) this.onBack?.()
    cx.notify()
  }

  /** A new list for the Subtask now shown (none on the main conversation), the old one retired. */
  fresh() {
    if (this.list) this.retired.push(this.list)
    this.list = this.path.length ? new Messages({ subtasks: this, id: 'chat-sub-scroll' }) : null
  }

  /** Reads a Subtask's conversation from its subagent's log, where the agent runs. */
  read(x, ctx, cx) {
    this.logs.set(x.id, { loading: true })
    if (x.family === 'codex') {
      // Codex's subagent runs in a thread of its own: its rollout, read as history is.
      cx.spawn(async (cx) => {
        const r = await exec('sh', ['-c', HISTORY_SH, 'deck-chat', 'codex', x.agent, '', '', String(FIRST_LINES * 4)], { on: ctx.on ?? null, timeout: 120_000 })
          .catch((e) => ({ code: -1, stdout: '', stderr: String(e?.message ?? e) }))
        const items = r.code === 0 ? subtaskHistory('codex', r.stdout) : null
        this.logs.set(x.id, items ? { items } : { error: true })
        cx.notify()
      })
      return
    }
    // Claude names the project folder after the folder it runs in, as it reports it.
    const args = subtaskLogArgs({ log: x.log, cwd: ctx.session?.cwd ?? ctx.cwd, session: x.session ?? ctx.session?.sessionId, agent: x.agent, toolUseId: x.id })
    cx.spawn(async (cx) => {
      const r = await exec('sh', args, { on: ctx.on ?? null }).catch((e) => ({ code: -1, stdout: '', stderr: String(e?.message ?? e) }))
      this.logs.set(x.id, r.code === 0 ? { items: subtaskItems(r.stdout, { ended: x.status !== 'running' }) } : { error: true })
      cx.notify()
    })
  }

  release() {
    for (const l of [...this.dying, ...this.retired, ...(this.list ? [this.list] : [])]) l.release()
    this.dying = []
    this.retired = []
    this.list = null
  }

  // ---- the card in a conversation

  pill(t, status) {
    const color = status === 'running' ? t.working : status === 'err' ? t.del : t.done
    return h_flex().flex_none().h(16).px(6).gap(5).items_center().rounded_full().border_1()
      .border_color(`${color}5c`).bg(`${color}1c`).font_family(MONO).text_size(10).font_medium().text_color(color)
      .when(status === 'running', (el) => el.child(div().size(5).rounded_full().bg(color)))
      .child((status === 'running' ? tr('running') : status === 'err' ? tr('failed') : tr('done')).toUpperCase())
  }

  /** What a running Subtask is doing now, in a line. ctx: { cwd } to show paths by. */
  step(x, ctx) {
    const s = subtaskStep({ ...x, items: this.itemsOf(x) })
    const shown = (p) => {
      const r = ctx.cwd ? relative(ctx.cwd, p ?? '') : (p ?? '')
      return r === p ? tildify(p, home()) : r
    }
    if (s.kind === 'tool') {
      const b = s.body ?? {}
      if (b.kind === 'command') return `$ ${b.cmd}`
      if (b.kind === 'search') return tr('Searching {pattern}', { pattern: b.pattern })
      if (b.kind === 'read') return tr('Reading {path}', { path: shown(b.path) })
      if (b.kind === 'edit') return tr('Editing {path}', { path: shown(b.path) })
      return [b.name, b.summary].filter(Boolean).join(' ')
    }
    if (s.kind === 'subtask') return `${tr('Subtask')} · ${s.title}`
    if (s.kind === 'thinking') return tr('Thinking…')
    if (s.kind === 'text') return s.text
    return tr('Starting…')
  }

  /** The card. cards: the list's cards.js, which draws the report's Markdown. ctx: the chat's. */
  card(t, x, cards, ctx, cx) {
    const color = x.status === 'running' ? t.working : x.status === 'err' ? t.del : t.done
    const steps = subtaskSteps({ ...x, items: this.itemsOf(x) })
    const open = h_flex().id(`sub-open-${x.id}`).flex_none().gap(4).items_center().px(6).py(4).rounded(5).cursor_pointer()
      .text_size(11.5).font_medium().text_color(t.accent)
      .hover((s) => s.bg(`${t.accent}1f`))
      .on_click((_e, cx) => {
        cx.stop_propagation()
        this.enter(x, ctx, cx)
      })
      .child(tr('Open conversation'))
      .child(icon('chevron', 11))
    const report = () => {
      const start = reportStart(x.result)
      const full = !start || this.full.has(x.id)
      return v_flex().w_full().gap(4)
        .child(div().w_full().text_size(12.5).text_color(t.fg2).child(cards.markdown(t, `chat-sub-${x.id}`, full ? x.result : start, false, cx)))
        .when(Boolean(start), (el) => el.child(div().id(`sub-more-${x.id}`).flex_none().cursor_pointer().text_size(11.5).text_color(t.accent)
          .on_click((_e, cx) => {
            if (full) this.full.delete(x.id)
            else this.full.add(x.id)
            cx.notify()
          })
          .child(full ? tr('Show less') : tr('Show the whole report'))))
    }
    return h_flex().w_full().items_stretch().rounded(10).border_1().border_color(t.line2).bg(t.panel2).overflow_hidden()
      .child(div().w(2).flex_none().bg(color))
      .child(v_flex().flex_1().min_w(0).pl(10).pr(12).py(10)
        .child(h_flex().w_full().mb(8).gap(8).items_center()
          .child(label(t, tr('Subtask')))
          .child(this.pill(t, x.status))
          .child(div().flex_1())
          .when(this.openable(x), (el) => el.child(open)))
        .child(div().w_full().mb(4).text_size(13.5).font_medium().text_color(t.foreground).child(x.title || ' '))
        .when(x.status === 'running' && !x.opaque, (el) => el.child(div().w_full().truncate().font_family(MONO).text_size(11.5).text_color(t.dim).child(this.step(x, ctx) || ' ')))
        .when(x.status !== 'running' && Boolean(x.result), (el) => el.child(report()))
        .when(!x.opaque, (el) => el.child(mono(t, steps === 1 ? tr('1 step') : tr('{n} steps', { n: steps }), 10.5, t.dim).mt(8))))
  }

  // ---- the conversation, in place of the main one

  /**
   * What the pane shows while a Subtask is open: the bar, its conversation and the read-only note, in
   * place of the main list and the input box; null on the main conversation. ctx: the chat's
   * { cwd, on, session, now }.
   */
  view(t, conn, ctx, cx) {
    for (const l of this.dying) l.release()
    this.dying = this.retired
    this.retired = []
    if (!this.path.length) return null
    // A Subtask from the session's history, or from before a handoff, is opened from there.
    const before = (ctx.past ?? []).flatMap((p) => [...(p.history?.items ?? []), ...p.items])
    const x = findSubtask([...before, ...(ctx.history?.items ?? []), ...conn.chat.items], this.path)
    if (!x) {
      // The chat started over, or the Subtask is gone with it: back to the main conversation.
      this.path = []
      this.fresh()
      this.onBack?.()
      return null
    }
    const log = this.logs.get(x.id)
    const items = this.itemsOf(x)
    const note = (lead, text) => v_flex().flex_1().min_h(0).w_full().items_center().pt(120)
      .child(h_flex().gap(8).items_center().child(lead).child(mono(t, text, 12, t.muted)))
    const body = items.length || !log ? this.list.render(t, conn, { ...ctx, items }, cx)
      : log.loading ? note(spinner(t), tr('Reading its conversation…'))
        : note(div(), tr('Its conversation isn’t in the session’s files.'))
    const bar = h_flex().w_full().h(34).flex_none().px(12).gap(8).items_center().border_b_1().border_color(t.border).bg(t.panel2)
      .text_size(12.5).text_color(t.foreground)
      .child(h_flex().id('sub-back').flex_none().gap(4).items_center().px(6).py(4).rounded(5).cursor_pointer()
        .text_size(11.5).font_medium().text_color(t.accent)
        .hover((s) => s.bg(`${t.accent}1f`))
        .on_click((_e, cx) => this.back(cx))
        .child(icon('back', 12))
        .child(this.path.length > 1 ? tr('Back') : tr('Back to main conversation')))
      .child(div().flex_none().text_color(t.dim).child('·'))
      .child(div().min_w(0).truncate().child(x.title || ' '))
      .child(this.pill(t, x.status))
      .child(div().flex_1())
      .child(div().flex_none().text_color(t.dim).child(tr('read-only')))
    const foot = div().w_full().flex_none().p(12).border_t_1().border_color(t.border).text_center().text_size(12).text_color(t.dim)
      .child(tr('Subtask conversations are read-only.'))
    return [bar, body, foot]
  }
}
