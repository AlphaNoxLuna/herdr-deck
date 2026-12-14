// The chat's message list: the items of lib/items.js drawn as in the prototype (the person's messages
// as bubbles on the right, the agent's answers, thinking, tool calls, todo list and plan as cards.js
// draws them, Subtasks as subtask.js does), and below them what the agent is doing now. It follows new
// output to the bottom unless the reader has scrolled up. An open Subtask's conversation is a list
// of its own. A chat that took a session over shows the session's history above (history.js), drawn
// the same way, a page at a time: scrolling to the top or "Show earlier" loads the page before, and
// the reader stays where they were.
import { div, image, svg } from 'gpui-kit'
import { h_flex, v_flex, ScrollHandle } from 'gpui-base'
import { terminals, home } from 'herdr'
import { tr, MONO, mono, spinner } from './ui.js'
import { Cards } from './cards.js'
import { duration, tildify } from './lib/format.js'
import { withLive } from './lib/history.js'
import { FAMILIES } from './lib/models.js'

/** The column the conversation reads in, as wide as the prototype's. */
const COLUMN = 780
/** Room above the list, and the line at its top that loads earlier history: both fixed, so the
 * list can keep the reader's place when a page comes in above it. */
const TOP = 18
const HEAD = 44
/** Scrolling up this close to the top loads the page before. */
const NEAR_TOP = 240

export class Messages {
  /** asks: draws the cards the agent waits on (asks.js); subtasks: draws Subtask cards (subtask.js);
   * id: the scroll area's. */
  constructor({ asks, subtasks, id = 'chat-scroll' } = {}) {
    this.asks = asks
    this.subtasks = subtasks
    this.id = id
    this.scroll = ScrollHandle.new()
    this.cards = new Cards()
    /** What the list showed last time, to tell when new output arrived. */
    this.shown = ''
    /** The list's height and whether it was at its end, at the last render. */
    this.view = 0
    this.wasEnd = true
  }

  release() {
    this.cards.release()
    this.scroll.release()
  }

  /** Whether the list was scrolled to its end at the last layout (true before the first). */
  atEnd() {
    const o = this.scroll.offset()
    const v = this.scroll.viewport_size()
    const c = this.scroll.content_size()
    return o.y + v.height >= c.height - 1
  }

  /**
   * conn: the pane's Connection (its chat and state). ctx: { cwd, on, now, session, items?, history? };
   * items: a Subtask's conversation to show instead of the chat's, with nothing below it; history: what
   * the session said before the chat took it over (history.js), shown above the chat.
   */
  render(t, conn, ctx, cx) {
    const { cwd, now } = ctx
    const chat = conn.chat
    const items = ctx.items ?? chat.items
    const history = ctx.items ? null : (ctx.history ?? null)
    this.cards.begin()
    // Tool calls sit close together, as in the prototype; everything else has room around it.
    const row = (x) => div().w_full().mb(x.t === 'tool' ? 2 : 10).child(this.item(t, x, ctx, cx))
    const pages = history ? history.pages().map((p) => ({ from: p.from, rows: withLive(p.items, chat.items).map(row) })) : []
    const rows = items.map(row)
    this.cards.end()
    const below = ctx.items ? null : this.below(t, conn, now)
    const column = () => v_flex().w_full().max_w(COLUMN).mx_auto()
    const children = []
    if (history && (history.more || history.loading || history.error)) children.push(this.head(t, history))
    let anchored = false
    for (const p of pages) {
      if (history.anchor === p.from) anchored = this.keepPlace(children)
      children.push(column().children(p.rows))
    }
    if (history) history.anchor = null
    const said = items.length || pages.some((p) => p.rows.length)
    children.push(column()
      .when(!said && !ctx.items, (el) => el.child(this.empty(t, conn, cwd)))
      .children(rows)
      .when(Boolean(below), (el) => el.child(below)))
    // The last child is an end mark that is also the bottom padding: scrolling to it shows the newest
    // output and leaves the list exactly at its end, so the next output follows too.
    children.push(div().h(8).w_full().flex_none())
    // Any event, a page of history, or a code block's editor taking the place of its plain text, is new output.
    const shown = `${chat.seq}:${items.length}:${conn.state}:${this.cards.made}:${history?.items.length ?? 0}`
    // The input box growing (a queue, pictures, more lines) shrinks the list: one that was at its end stays there.
    const view = this.scroll.viewport_size().height
    const shrunk = this.wasEnd && view < this.view - 1
    const end = this.atEnd()
    if (shown !== this.shown || shrunk) {
      // A page that just came in above keeps the reader's place instead.
      if (!anchored && (end || shrunk)) this.scroll.scroll_to_item(children.length - 1)
      this.shown = shown
    }
    this.view = view
    this.wasEnd = end || shrunk
    return v_flex().id(this.id).flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
      .px(20).pt(TOP)
      .when(Boolean(history), (el) => el.on_scroll_wheel((_e, cx) => {
        if (history.more && !history.loading && !history.error && this.scroll.offset().y < NEAR_TOP) history.load(cx)
      }))
      .children(children)
  }

  /**
   * A page just came in above the one the list began with: the reader stays where they were. The
   * list can only be scrolled to reveal a child, so a mark as tall as the view (and taking no room:
   * its negative margin gives it back) starts where the old first page now starts, lowered by how
   * far the reader had scrolled past the history line, and is revealed from the bottom; that puts
   * the old first page as far from the top of the view as it was. false: the view had no size yet.
   */
  keepPlace(children) {
    const h = this.scroll.viewport_size().height + this.scroll.offset().y - TOP - HEAD
    if (h <= 0) return false
    children.push(div().w_full().flex_none().h(h).mb(-h))
    this.scroll.scroll_to_item(children.length - 1)
    return true
  }

  /** The line at the top of a session's history: what loads the page before, or that it is loading. */
  head(t, history) {
    const first = !history.pages().length
    const pill = h_flex().id('chat-earlier').h(26).px(12).gap(8).items_center().rounded_full().border_1().border_color(t.line2)
      .font_family(MONO).text_size(11.5).text_color(t.muted)
    const go = (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground).border_color(t.muted))
      .on_click((_e, cx) => history.load(cx))
    return h_flex().w_full().h(HEAD).flex_none().justify_center().items_start()
      .child(history.loading
        ? pill.child(spinner(t, 11)).child(first ? tr('Loading the session’s history…') : tr('Loading earlier messages…'))
        : history.error
          ? go(pill.text_color(t.warn)).tooltip(history.error).child(tr('Couldn’t read the history · Try again'))
          : go(pill).child(tr('Show earlier')))
  }

  item(t, x, ctx, cx) {
    if (x.t === 'user') {
      return v_flex().w_full().items_end().gap(6).mt(18)
        .when(Boolean(x.images?.length), (el) => el.child(h_flex().flex_wrap().justify_end().gap(6)
          .children(x.images.map((p) => div().size(72).rounded(8).border_1().border_color(t.line2).bg(t.raised).overflow_hidden()
            .child(p.ref ? image(p.ref).size(70) : div())))))
        .when(Boolean(x.text), (el) => el.child(div().max_w('78%').px(12).py(8).bg(t.raised).border_1().border_color(t.line2)
          .rounded_tl(12).rounded_tr(12).rounded_bl(12).rounded_br(4)
          .text_size(13.5).text_color(t.foreground).child(x.text)))
    }
    if (x.t === 'text') return div().w_full().text_size(13.5).text_color(t.foreground).child(this.cards.markdown(t, `chat-md-${x.id}`, x.md, x.streaming, cx))
    if (x.t === 'thinking') return this.cards.thinking(t, x)
    if (x.t === 'tool') return this.cards.tool(t, x, ctx)
    if (x.t === 'todo') return this.cards.todo(t, x)
    if (x.t === 'plan') return this.cards.plan(t, x, cx)
    if (x.t === 'status') return mono(t, x.interrupted ? tr('Interrupted') : x.text, 12, t.warn).px(4)
    if (x.t === 'meta') return mono(t, [x.model, x.effort].filter(Boolean).join(' · '), 10.5, t.dim).px(4)
    if (x.t === 'divider') return this.divider(t, x)
    if ((x.t === 'approval' || x.t === 'question') && this.asks) return this.asks.render(t, x, cx)
    if (x.t === 'subtask' && this.subtasks) return this.subtasks.card(t, x, this.cards, ctx, cx)
    return div()
  }

  /** A line across the chat where the context was cleared or compacted, or another agent handed over. */
  divider(t, x) {
    const handoff = x.kind === 'handoff'
    const label = x.kind === 'clear' ? tr('Context cleared')
      : x.kind === 'compact' ? tr('Compacted')
        : x.model ? tr('Handed off from {from} · {model}', { from: x.from ?? '?', model: x.model }) : tr('Handed off from {from}', { from: x.from ?? '?' })
    const rule = () => div().flex_1().h(1).bg(handoff ? `${t.accent}59` : t.line2)
    return h_flex().w_full().gap(12).items_center().mt(12).mb(8)
      .child(rule())
      .child(div().max_w('75%').text_center().font_family(MONO).text_size(10.5).font_medium().text_color(handoff ? t.accent : t.dim)
        .child(label.toUpperCase()))
      .child(rule())
  }

  /** What's going on after the last item: the agent at work, or the line to the bridge. */
  below(t, conn, now) {
    const chat = conn.chat
    const agent = agentName(chat.session.kind ?? conn.kind)
    const line = (lead, text, color = t.fg2) => h_flex().gap(8).items_center().mt(6).mb(4).p(4)
      .font_family(MONO).text_size(12).text_color(color).child(lead).child(text)
    if (chat.ended?.missing) {
      return v_flex().gap(4).mt(6).p(4)
        .child(mono(t, tr('{command} wasn’t found on {machine}.', { command: chat.ended.missing, machine: conn.machine ?? tr('this computer') }), 12, t.warn))
        .child(mono(t, tr('Install it there, or add it to the PATH your login shell sets up.'), 12, t.dim))
    }
    if (conn.state === 'ended' || chat.ended) {
      const e = chat.ended
      return v_flex().gap(4).mt(6).p(4)
        .child(mono(t, tr('This agent has ended.'), 12, t.muted))
        .when(Boolean(e && (e.code || e.signal)), (el) => el.child(mono(t, e.signal ? tr('{agent} stopped ({signal}).', { agent, signal: e.signal }) : tr('{agent} exited with code {code}.', { agent, code: e.code }), 12, t.warn)))
        .when(Boolean(e?.stderr), (el) => el.child(mono(t, e.stderr, 11.5, t.dim)))
    }
    if (conn.state === 'failed') {
      return v_flex().gap(4).mt(6).p(4)
        .child(mono(t, tr('The chat bridge didn’t start.'), 12, t.warn))
        .child(mono(t, tr('It needs Node 22 or newer in your login shell. Its terminal shows why.'), 12, t.dim))
    }
    if (conn.state === 'replaced') return line(div(), tr('This chat is open in another pane.'), t.muted)
    if (conn.state === 'lost') return this.trying(t, line(spinner(t), tr('Reconnecting…'), t.muted), conn)
    if (conn.state !== 'live') return chat.items.length ? this.trying(t, line(spinner(t), tr('Connecting…'), t.muted), conn) : null
    if (chat.status.state === 'blocked' && this.asks) return this.asks.waiting(t, chat.items)
    if (chat.turn || chat.status.state === 'working') {
      const since = chat.turn?.since
      return line(spinner(t), since ? tr('Working · {time}', { time: duration(now - since) }) : tr('Working'))
        .child(div().text_color(t.dim).child(tr('· esc to stop')))
    }
    return null
  }

  /** A line saying the pane is trying to reach its bridge, with why the last try failed, if it did. */
  trying(t, el, conn) {
    return conn.problem ? v_flex().child(el).child(mono(t, conn.problem, 11.5, t.dim).px(4)) : el
  }

  /** Before the first message: which agent this is, where it works, and with what. */
  empty(t, conn, cwd) {
    const s = conn.chat.session
    const kind = s.kind ?? conn.kind
    const agent = agentName(kind)
    const program = terminals().find((x) => x.address === conn.terminal)?.program
    const tile = div().size(28).rounded(8).flex().items_center().justify_center().bg(program?.tile ?? t.raised)
      .child(program?.icon
        ? (program.tint ? svg(program.icon).size(18).text_color(program.color ?? t.foreground) : image(program.icon).size(18))
        : div().font_family(MONO).text_size(15).font_bold().text_color(t.accent).child(agent[0]))
    const where = [s.model, tildify(s.cwd ?? cwd, home())].filter(Boolean).join(' · ')
    return v_flex().w_full().items_center().gap(8).mt(120)
      .child(tile)
      .child(div().text_size(15).text_color(t.foreground).child(program?.name && program.agent ? program.name : kind === 'claude' ? 'Claude Code' : agent))
      .child(mono(t, where, 11.5, t.dim))
      .when(conn.state === 'starting' || conn.state === 'connecting', (el) => el.child(this.trying(t, h_flex().gap(8).items_center().mt(10)
        .child(spinner(t)).child(mono(t, conn.state === 'starting' ? tr('Starting {agent}…', { agent }) : tr('Connecting…'), 12, t.muted)), conn)))
  }
}

/** An agent family's name, as the model picker lists it. */
const agentName = (kind) => FAMILIES.find((f) => f.kind === kind)?.name ?? 'Claude'
