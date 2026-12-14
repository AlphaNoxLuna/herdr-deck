// The chat's message list: the items of lib/items.js drawn as in the prototype (the person's messages
// as bubbles on the right, the agent's answers as Markdown), and below them what the agent is doing
// now. It follows new output to the bottom unless the reader has scrolled up.
import { div, image, svg } from 'gpui-kit'
import { h_flex, v_flex, TextView, ScrollHandle } from 'gpui-base'
import { terminals, home } from 'herdr'
import { tr, MONO, mono, spinner } from './ui.js'
import { duration, tildify } from './lib/format.js'

/** The column the conversation reads in, as wide as the prototype's. */
const COLUMN = 780

export class Messages {
  constructor() {
    this.scroll = ScrollHandle.new()
    /** What the list showed last time, to tell when new output arrived. */
    this.shown = ''
  }

  /** Whether the list was scrolled to its end at the last layout (true before the first). */
  atEnd() {
    const o = this.scroll.offset()
    const v = this.scroll.viewport_size()
    const c = this.scroll.content_size()
    return o.y + v.height >= c.height - 1
  }

  /**
   * conn: the pane's Connection (its chat and state). ctx: { cwd, now }.
   */
  render(t, conn, { cwd, now }, cx) {
    const chat = conn.chat
    const rows = chat.items.map((x) => div().w_full().mb(10).child(this.item(t, x, cx)))
    const below = this.below(t, conn, now)
    const last = chat.items.at(-1)
    const shown = `${chat.items.length}:${last?.md?.length ?? 0}:${chat.status.state}:${conn.state}`
    if (shown !== this.shown) {
      if (this.atEnd()) this.scroll.scroll_to_item(1)
      this.shown = shown
    }
    const column = v_flex().w_full().max_w(COLUMN).mx_auto()
      .when(!chat.items.length, (el) => el.child(this.empty(t, conn, cwd)))
      .children(rows)
      .when(Boolean(below), (el) => el.child(below))
    // The last child is a 1px end mark: scrolling to it shows the newest output.
    return v_flex().id('chat-scroll').flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
      .px(20).pt(18).pb(8)
      .child(column)
      .child(div().h(1).w_full().flex_none())
  }

  item(t, x, cx) {
    if (x.t === 'user') {
      return v_flex().w_full().items_end().gap(6).mt(18)
        .when(Boolean(x.images?.length), (el) => el.child(h_flex().flex_wrap().justify_end().gap(6)
          .children(x.images.map((p) => div().size(72).rounded(8).border_1().border_color(t.line2).bg(t.raised).overflow_hidden()
            .child(p.ref ? image(p.ref).size(70) : div())))))
        .when(Boolean(x.text), (el) => el.child(div().max_w('78%').px(12).py(8).bg(t.raised).border_1().border_color(t.line2)
          .rounded_tl(12).rounded_tr(12).rounded_bl(12).rounded_br(4)
          .text_size(13.5).text_color(t.foreground).child(x.text)))
    }
    if (x.t === 'text') {
      return div().w_full().text_size(13.5).text_color(t.foreground)
        .child(TextView.markdown(`chat-md-${x.id}`, x.streaming ? `${x.md}▍` : x.md).selectable(true)
          .on_link_click((url, cx) => { if (/^[a-z][a-z0-9+.-]*:/i.test(url)) cx.open_url(url) }))
    }
    if (x.t === 'status') return mono(t, x.interrupted ? tr('Interrupted') : x.text, 12, t.warn).px(4)
    if (x.t === 'divider') {
      const rule = () => div().flex_1().h(1).bg(t.line2)
      return h_flex().w_full().gap(12).items_center().mt(12).mb(8)
        .child(rule())
        .child(div().flex_none().font_family(MONO).text_size(10.5).font_medium().text_color(t.dim).child(tr('Context cleared').toUpperCase()))
        .child(rule())
    }
    if (x.t === 'meta') return mono(t, [x.model, x.effort].filter(Boolean).join(' · '), 10.5, t.dim).px(4)
    return div()
  }

  /** What's going on after the last item: the agent at work, or the line to the bridge. */
  below(t, conn, now) {
    const chat = conn.chat
    const line = (lead, text, color = t.fg2) => h_flex().gap(8).items_center().mt(6).mb(4).p(4)
      .font_family(MONO).text_size(12).text_color(color).child(lead).child(text)
    if (conn.state === 'ended' || chat.ended) {
      const e = chat.ended
      return v_flex().gap(4).mt(6).p(4)
        .child(mono(t, tr('This agent has ended.'), 12, t.muted))
        .when(Boolean(e && (e.code || e.signal)), (el) => el.child(mono(t, e.signal ? tr('Claude stopped ({signal}).', { signal: e.signal }) : tr('Claude exited with code {code}.', { code: e.code }), 12, t.warn)))
        .when(Boolean(e?.stderr), (el) => el.child(mono(t, e.stderr, 11.5, t.dim)))
    }
    if (conn.state === 'failed') {
      return v_flex().gap(4).mt(6).p(4)
        .child(mono(t, tr('The chat bridge didn’t start.'), 12, t.warn))
        .child(mono(t, tr('It needs Node 22 or newer in your login shell. Its terminal shows why.'), 12, t.dim))
    }
    if (conn.state === 'replaced') return line(div(), tr('This chat is open in another pane.'), t.muted)
    if (conn.state === 'lost') return line(spinner(t), tr('Reconnecting…'), t.muted)
    if (conn.state !== 'live') return chat.items.length ? line(spinner(t), tr('Connecting…'), t.muted) : null
    if (chat.turn || chat.status.state === 'working') {
      const since = chat.turn?.since
      return line(spinner(t), since ? tr('Working · {time}', { time: duration(now - since) }) : tr('Working'))
        .child(div().text_color(t.dim).child(tr('· esc to stop')))
    }
    return null
  }

  /** Before the first message: which agent this is, where it works, and with what. */
  empty(t, conn, cwd) {
    const s = conn.chat.session
    const program = terminals().find((x) => x.address === conn.terminal)?.program
    const tile = div().size(28).rounded(8).flex().items_center().justify_center().bg(program?.tile ?? t.raised)
      .child(program?.icon
        ? (program.tint ? svg(program.icon).size(18).text_color(program.color ?? t.foreground) : image(program.icon).size(18))
        : div().font_family(MONO).text_size(15).font_bold().text_color(t.accent).child('C'))
    const where = [s.model, tildify(s.cwd ?? cwd, home())].filter(Boolean).join(' · ')
    return v_flex().w_full().items_center().gap(8).mt(120)
      .child(tile)
      .child(div().text_size(15).text_color(t.foreground).child(program?.name && program.agent ? program.name : 'Claude Code'))
      .child(mono(t, where, 11.5, t.dim))
      .when(conn.state === 'starting' || conn.state === 'connecting', (el) => el.child(h_flex().gap(8).items_center().mt(10)
        .child(spinner(t)).child(mono(t, conn.state === 'starting' ? tr('Starting Claude…') : tr('Connecting…'), 12, t.muted))))
  }
}
