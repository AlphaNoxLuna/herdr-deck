// The chat's message list: the items of lib/items.js drawn as in the prototype (the person's messages
// as bubbles on the right, the agent's answers, thinking, tool calls, todo list and plan as cards.js
// draws them, Subtasks as subtask.js does), and below them what the agent is doing now. Runs of
// thinking and tool calls, and runs of edits, are one row each (lib/rows.js). Messages and answers
// can be selected, and copied whole with the button that shows on hover. It follows new
// output to the bottom unless the reader has scrolled up. An open Subtask's conversation is a list
// of its own. A chat that took a session over shows the session's history above (history.js), drawn
// the same way, a page at a time: scrolling to the top or "Show earlier" loads the page before, and
// the reader stays where they were. A chat handed to another family keeps what the agents before said
// above a line naming the one it went to, faded and read-only.
import { div, image, svg } from 'gpui-kit'
import { h_flex, v_flex, ScrollHandle, TextView } from 'gpui-base'
import { terminals, home, appHome, checking } from 'herdr'
import * as fs from 'fs/promises'
import { cachePreview } from './lib/previews.js'
import { tr, MONO, mono, icon, spinner, herdrMark } from './ui.js'
import { Cards } from './cards.js'
import { duration, tildify } from './lib/format.js'
import { withLive } from './lib/history.js'
import { withoutPacketLine } from './lib/switch.js'
import { chatRows, listPosition } from './lib/rows.js'
import { waitingCard } from './lib/asks.js'
import { plainHtml } from './lib/markdown.js'

/** The column the conversation reads in, as wide as the prototype's. */
const COLUMN = 780
/** Room above the list, and the line at its top that loads earlier history: both fixed, so the
 * list can keep the reader's place when a page comes in above it. */
const TOP = 18
const HEAD = 44
/** Scrolling up this close to the top loads the page before. */
const NEAR_TOP = 240
/** How faint what the agents before a handoff said is, as in the prototype. */
const PAST = 0.55

export class Messages {
  /** asks: draws the cards the agent waits on (asks.js); subtasks: draws Subtask cards (subtask.js);
   * id: the scroll area's. */
  constructor({ asks, subtasks, id = 'chat-scroll' } = {}) {
    this.asks = asks
    this.subtasks = subtasks
    this.id = id
    this.scroll = ScrollHandle.new()
    this.cards = new Cards()
    this.previews = new WeakMap()
    this.position = null
    this.measuring = false
  }

  release() {
    this.cards.release()
    this.scroll.release()
    this.scroll = null
  }

  /** Whether the list was scrolled to its end at the last layout (true before the first). */
  atEnd() {
    const o = this.scroll.offset()
    const v = this.scroll.viewport_size()
    const c = this.scroll.content_size()
    return o.y + v.height >= c.height - 1
  }

  /** The handle reports the last layout. Recheck after a scroll or a fold, even in an idle chat. */
  afterLayout(cx) {
    if (this.measuring) return
    this.measuring = true
    cx.timer.after(16, (cx) => {
      this.measuring = false
      if (this.scroll && this.atEnd() !== this.position?.end) cx.notify()
    })
  }

  jump(t, key, label, index) {
    const pending = key === 'pending'
    return h_flex().id(`${this.id}-${key}`).h(26).px(10).gap(5).items_center().rounded_full().border_1()
      .border_color(pending ? t.blocked : t.line2).bg(t.popover).text_color(pending ? t.blocked : t.fg2)
      .text_size(12).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        this.scroll.scroll_to_item(index)
        this.afterLayout(cx)
        cx.notify()
      })
      .when(!pending, (el) => el.child(icon('chevron-down', 12)))
      .child(label)
  }

  /**
   * conn: the pane's Connection (its chat and state). ctx: { cwd, on, now, session, agent, product, items?,
   * history?, past?, handing? }; items: a Subtask's conversation to show instead of the chat's, with
   * nothing below it; history: what the session said before the chat took it over (history.js), shown
   * above the chat; past: the conversations before the chat was handed to another family, oldest first,
   * [{ items, history?, to: { agent, model } }] (only the first has a history); handing: { agent } while
   * the chat is being handed to it.
   */
  render(t, conn, ctx, cx) {
    const { cwd, now } = ctx
    const chat = conn.chat
    const past = ctx.items ? [] : (ctx.past ?? [])
    // A chat that was handed over says where it came from on the line above it, not again below.
    const items = ctx.items ?? (past.length ? withoutPacketLine(chat.items) : chat.items)
    // The one history there is: this session's, or the first conversation's before a handoff.
    const history = ctx.items ? null : (ctx.history ?? past[0]?.history ?? null)
    const before = !ctx.history && past.length > 0
    this.cards.begin()
    // Tool calls, groups and Subtask lines sit close together, as in the prototype; an answer keeps
    // room for its copy button; everything else has room around it.
    const gap = (x) => (x.t === 'tool' || x.t === 'subtask' ? 2 : x.t === 'text' ? 4 : 10)
    const draw = (list) => chatRows(list).map((r) => (r.t === 'process' ? div().w_full().mb(2).child(this.cards.processGroup(t, r.items, ctx))
      : r.t === 'edits' ? div().w_full().mb(2).child(this.cards.editGroup(t, r.items, ctx))
        : div().w_full().mb(gap(r.item)).child(this.item(t, r.item, ctx, cx, conn.id))))
    const pages = history ? history.pages().map((p) => ({ from: p.from, rows: draw(withLive(p.items, before ? past[0].items : chat.items)) })) : []
    const earlier = past.map((p) => ({ rows: draw(p.items), to: p.to }))
    const waiting = this.asks && waitingCard(items)
    const split = waiting ? items.indexOf(waiting) : -1
    // ScrollHandle can reveal only a direct child. A waiting card gets a column of its own.
    const above = waiting ? draw(items.slice(0, split)) : []
    const pending = waiting ? draw([waiting]) : []
    const rows = draw(waiting ? items.slice(split + 1) : items)
    this.cards.end()
    const below = ctx.items ? null : this.below(t, conn, now, ctx.agent ?? 'Claude', ctx.handing)
    const column = () => v_flex().w_full().max_w(COLUMN).mx_auto()
    const faded = (el, i) => el.id(`chat-past-${i}`).opacity(PAST).hover((s) => s.opacity(0.8))
    const children = []
    if (history && (history.more || history.loading || history.error)) children.push(this.head(t, history))
    let anchored = false
    pages.forEach((p, i) => {
      if (history.anchor === p.from) anchored = this.keepPlace(children)
      children.push(before ? faded(column(), `h${i}`).children(p.rows) : column().children(p.rows))
    })
    if (history) history.anchor = null
    earlier.forEach((p, i) => {
      children.push(faded(column(), i).children(p.rows))
      children.push(column().child(this.divider(t, { kind: 'handoff', to: p.to.agent, model: p.to.model })))
    })
    const said = items.length || pages.some((p) => p.rows.length) || past.length
    if (above.length) children.push(column().children(above))
    const pendingAt = children.length
    if (waiting) children.push(column().children(pending))
    children.push(column().id(`${this.id}-live`).on_size_change((_size, cx) => this.afterLayout(cx))
      .when(!said && !ctx.items, (el) => el.child(this.empty(t, conn, cwd, ctx.agent ?? 'Claude', ctx.product ?? 'Claude Code')))
      .children(rows)
      .when(Boolean(below), (el) => el.child(below)))
    // The last child is an end mark that is also the bottom padding: scrolling to it shows the newest
    // output and leaves the list exactly at its end, so the next output follows too.
    children.push(div().h(8).w_full().flex_none())
    // Any event, a page of history, or a code block's editor taking the place of its plain text, is new output.
    const shown = `${chat.seq}:${items.length}:${conn.state}:${this.cards.made}:${history?.items.length ?? 0}:${past.length}:${ctx.handing ? 1 : 0}`
    const latest = children.length - 1
    this.position = listPosition(this.position, {
      shown, tail: items.at(-1), view: this.scroll.viewport_size().height, end: this.atEnd(), anchored,
    })
    const { follow, end, unread } = this.position
    if (follow) this.scroll.scroll_to_item(latest)
    const list = v_flex().id(this.id).flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
      .px(20).pt(TOP)
      .on_scroll_wheel((_e, cx) => {
        this.afterLayout(cx)
        if (history?.more && !history.loading && !history.error && this.scroll.offset().y < NEAR_TOP) history.load(cx)
      })
      .on_window_mouse_up('left', (_e, cx) => this.afterLayout(cx))
      .children(children)
    const showPending = waiting && (!end || rows.length > 0)
    return v_flex().relative().flex_1().min_h(0).w_full().child(list)
      .when(Boolean(showPending || !end), (el) => el.child(h_flex().absolute().bottom(8).right(24).gap(6)
        .when(Boolean(showPending), (el) => el.child(this.jump(t, 'pending', waiting.t === 'approval' ? tr('Pending approval') : tr('Pending question'), rows.length ? pendingAt : latest)))
        .when(!end, (el) => el.child(this.jump(t, 'latest', unread ? tr('New messages') : tr('Jump to latest'), latest)))))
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

  picture(t, p, key, chat, cx) {
    if (!this.previews.has(p) && !checking()) {
      this.previews.set(p, null)
      cx.spawn(async (cx) => {
        const ref = await cachePreview(p, chat, appHome(), fs).catch(() => null)
        this.previews.set(p, ref || false)
        cx.notify()
      })
    }
    const tile = v_flex().id(key).size(72).items_center().justify_center().rounded(8).border_1().border_color(t.line2)
      .bg(t.raised).overflow_hidden()
    const ref = this.previews.get(p)
    if (ref === null) return tile.child(spinner(t))
    if (ref) return tile.child(image(ref).size(70))
    const failed = tile.text_size(10.5).text_center().text_color(t.warn).child(tr('No preview'))
    if (!p.preview && !p.ref) return failed.tooltip(tr('No preview was sent. Check the original device.'))
    return failed.cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(tr('Couldn’t load the picture on this device.'))
      .child(div().text_color(t.accent).child(tr('Retry')))
      .on_click((_e, cx) => { this.previews.delete(p); cx.notify() })
  }

  item(t, x, ctx, cx, chat) {
    if (x.t === 'user') {
      // Its copy button hangs below the bubble's right edge, in the room above what follows.
      const key = `user-${x.id}`
      return this.cards.hoverable(v_flex().id(`chat-user-${x.id}`), key).relative().w_full().items_end().gap(6).mt(18)
        .when(Boolean(x.images?.length), (el) => el.child(h_flex().flex_wrap().justify_end().gap(6)
          .children(x.images.map((p, i) => this.picture(t, p, `${key}-picture-${i}`, chat, cx)))))
        .when(Boolean(x.text), (el) => el
          .child(div().max_w('78%').px(12).py(8).bg(t.raised).border_1().border_color(t.line2)
            .rounded_tl(12).rounded_tr(12).rounded_bl(12).rounded_br(4)
            .text_size(13.5).text_color(t.foreground).child(TextView.html(`chat-user-text-${x.id}`, plainHtml(x.text)).selectable(true)))
          .child(div().absolute().right(0).bottom(-22).child(this.cards.copyButton(t, key, x.text))))
    }
    if (x.t === 'text') {
      // Its copy button sits under it, at the left, once it stops streaming.
      const key = `md-${x.id}`
      return this.cards.hoverable(v_flex().id(`chat-text-${x.id}`), key).w_full().text_size(13.5).text_color(t.foreground)
        .child(this.cards.markdown(t, `chat-md-${x.id}`, x.md, x.streaming, cx))
        .when(!x.streaming, (el) => el.child(h_flex().w_full().mt(2).ml(-4).child(this.cards.copyButton(t, key, x.md))))
    }
    if (x.t === 'thinking') return this.cards.thinking(t, x)
    if (x.t === 'tool') return this.cards.tool(t, x, ctx)
    if (x.t === 'todo') return this.cards.todo(t, x)
    if (x.t === 'plan') return this.cards.plan(t, x, cx)
    if (x.t === 'status') return mono(t, x.interrupted ? tr('Turn interrupted') : x.failed ? tr('The turn failed.') : x.text, 12, t.warn).px(4)
    if (x.t === 'meta') return mono(t, [x.model, x.effort].filter(Boolean).join(' · '), 10.5, t.dim).px(4)
    if (x.t === 'divider') return this.divider(t, x)
    if ((x.t === 'approval' || x.t === 'question') && this.asks) return this.asks.render(t, x, cx)
    if (x.t === 'subtask' && this.subtasks) return this.subtasks.line(t, x, ctx)
    return div()
  }

  /** A line across the chat where the context was cleared or compacted, or another agent handed over
   * (from: who handed it here; to: who this chat handed it to). */
  divider(t, x) {
    const handoff = x.kind === 'handoff'
    const label = x.kind === 'clear' ? tr('Context cleared')
      : x.kind === 'compact' ? tr('Compacted')
        : x.to ? (x.model ? tr('Handed off to {to} · {model}', { to: x.to, model: x.model }) : tr('Handed off to {to}', { to: x.to }))
          : x.model ? tr('Handed off from {from} · {model}', { from: x.from ?? '?', model: x.model }) : tr('Handed off from {from}', { from: x.from ?? '?' })
    const rule = () => div().flex_1().h(1).bg(handoff ? `${t.accent}59` : t.line2)
    return h_flex().w_full().gap(12).items_center().mt(12).mb(8)
      .child(rule())
      .child(div().max_w('75%').text_center().font_family(MONO).text_size(10.5).font_medium().text_color(handoff ? t.accent : t.dim)
        .child(label.toUpperCase()))
      .child(rule())
  }

  /** What's going on after the last item: the agent at work, or the line to the bridge. agent: its name;
   * handing: { agent } while the chat is being handed to that one. */
  below(t, conn, now, agent, handing = null) {
    const chat = conn.chat
    const line = (lead, text, color = t.fg2) => h_flex().gap(8).items_center().mt(6).mb(4).p(4)
      .font_family(MONO).text_size(12).text_color(color).child(lead).child(text)
    if (handing) return line(spinner(t), tr('Handing off to {agent}…', { agent: handing.agent }), t.warn)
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
        .child(mono(t, tr('Couldn’t connect to the chat.'), 12, t.warn))
        .child(mono(t, conn.problem ?? tr('Check the host connection and the chat terminal.'), 12, t.dim))
    }
    if (conn.state === 'legacy') return null
    if (conn.state === 'replaced') return line(div(), tr('This chat is open in another pane.'), t.muted)
    if (conn.state === 'lost') return this.trying(t, line(spinner(t), tr('Reconnecting…'), t.muted), conn)
    if (conn.state !== 'live' && conn.state !== 'watching') return chat.items.length ? this.trying(t, line(spinner(t), tr('Connecting…'), t.muted), conn) : null
    if (chat.status.state === 'blocked' && this.asks) return this.asks.waiting(t, chat.items)
    if (chat.turn || chat.status.state === 'working') {
      const since = chat.turn?.since
      return line(herdrMark(t, 16, (px) => icon('mark-prompt', px)), since ? tr('Working · {time}', { time: duration(now - since) }) : tr('Working'))
        .when(conn.state === 'live', (el) => el.child(div().text_color(t.dim).child(tr('· esc to stop'))))
    }
    return null
  }

  /** A line saying the pane is trying to reach its bridge, with why the last try failed, if it did. */
  trying(t, el, conn) {
    return conn.problem ? v_flex().child(el).child(mono(t, conn.problem, 11.5, t.dim).px(4)) : el
  }

  /** Before the first message: which agent this is (agent: its name, product: its program's), where it works, and with what. */
  empty(t, conn, cwd, agent, product) {
    const s = conn.chat.session
    const program = terminals().find((x) => x.address === conn.terminal)?.program
    const tile = div().size(28).rounded(8).flex().items_center().justify_center().bg(program?.tile ?? t.raised)
      .child(program?.icon
        ? (program.tint ? svg(program.icon).size(18).text_color(program.color ?? t.foreground) : image(program.icon).size(18))
        : div().font_family(MONO).text_size(15).font_bold().text_color(t.accent).child(product[0]))
    const where = [s.model, tildify(s.cwd ?? cwd, home())].filter(Boolean).join(' · ')
    return v_flex().w_full().items_center().gap(8).mt(120)
      .child(tile)
      .child(div().text_size(15).text_color(t.foreground).child(program?.name && program.agent ? program.name : product))
      .child(mono(t, where, 11.5, t.dim))
      .when(conn.state === 'starting' || conn.state === 'connecting', (el) => el.child(this.trying(t, h_flex().gap(8).items_center().mt(10)
        .child(spinner(t)).child(mono(t, conn.state === 'starting' ? tr('Starting {agent}…', { agent }) : tr('Connecting…'), 12, t.muted)), conn)))
  }
}
