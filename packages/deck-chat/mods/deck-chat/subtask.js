// Subtasks in the chat, as in the prototype: a line in the conversation (what the subagent was asked,
// what it is doing now, or once done how many steps it took and how long), which opens its own
// conversation in the pane in place of the main one: read-only, live while it runs, with a bar to go
// back. Its report is not shown on the line; it ends the conversation. The main list is kept as it
// was, scroll position included; the Subtask's list is a list of its own.
//
// A Subtask from the session's history may come without its conversation (lib/items.js `subtask`
// with `agent`, and `log` or `session` saying where its session's files are); opening it reads its
// subagent's log on the agent's machine (lib/subtasks.js). An agent that tells nothing of its
// subagent's conversation (Antigravity: `opaque`) gives a line with no steps, whose conversation is
// its report alone.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { exec, checking } from 'herdr'
import { tr, MONO, mono, icon, spinner } from './ui.js'
import { Messages } from './messages.js'
import { findSubtask, subtaskStep, subtaskSteps, subtaskItems, subtaskLogArgs, reportOnly } from './lib/subtasks.js'
import { HISTORY_SH, FIRST_LINES, subtaskHistory } from './lib/history.js'
import { duration } from './lib/format.js'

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
  }

  /** Its conversation: as it came, as its log reads, or its report alone when its agent tells nothing more. */
  itemsOf(x) {
    if (x.items?.length) return x.items
    return this.logs.get(x.id)?.items ?? reportOnly(x)
  }

  /** Whether there's a conversation to open: one came, its log can be read, or there is a report. */
  openable(x) {
    return Boolean(x.items?.length || x.agent || reportOnly(x).length)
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

  /** What a running Subtask is doing now, in a line. cards: the list's cards.js; ctx: { cwd } to show paths by. */
  step(x, cards, ctx) {
    const s = subtaskStep({ ...x, items: this.itemsOf(x) })
    if (s.kind === 'tool') return cards.stepText({ t: 'tool', body: s.body }, ctx)
    if (s.kind === 'subtask') return `${tr('Subtask')} · ${s.title}`
    if (s.kind === 'thinking') return tr('Thinking…')
    if (s.kind === 'text') return s.text
    return tr('Starting…')
  }

  /**
   * The line in a conversation: "Subtask", what it was asked, and what it is doing now or (once done)
   * its steps and how long it took, as far as its agent says; clicking it opens its conversation.
   * cards: the list's cards.js. ctx: the chat's.
   */
  card(t, x, cards, ctx) {
    const running = x.status === 'running'
    // A count only when its agent gave one or its conversation is here to count: a Subtask from history
    // whose log hasn't been read has none yet.
    const own = this.itemsOf(x)
    const steps = x.opaque || (x.steps === undefined && !own.length) ? null : subtaskSteps({ ...x, items: own })
    const meta = running
      ? (x.opaque ? '' : this.step(x, cards, ctx))
      : [steps === null ? '' : steps === 1 ? tr('1 step') : tr('{n} steps', { n: steps }), x.secs ? duration(x.secs * 1000) : ''].filter(Boolean).join(' · ')
    const mark = running ? spinner(t, 11) : x.status === 'err' ? icon('x', 12).text_color(t.del) : icon('check', 12).text_color(t.add)
    const go = this.openable(x)
    return h_flex().id(`sub-open-${x.id}`).w_full().min_h(26).gap(8).items_center().py(3).pl(4).pr(8).rounded(6)
      .text_size(12).text_color(t.muted)
      .when(go, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tr('Open conversation'))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          this.enter(x, ctx, cx)
        }))
      .child(div().w(12).flex_none())
      .child(div().flex_none().font_family(MONO).font_medium().text_color(t.foreground).child(tr('Subtask')))
      .child(div().flex_initial().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(x.title || ' '))
      .child(div().flex_initial().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.dim).child(meta || ' '))
      .child(div().flex_1())
      .child(mark)
      .when(go, (el) => el.child(icon('chevron', 12).text_color(t.dim)))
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
