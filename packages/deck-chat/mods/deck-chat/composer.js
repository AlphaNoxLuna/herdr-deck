// The input box under the chat: a growing multi-line field and the send button. Enter sends,
// Shift+Enter starts a new line. The bar under the field holds the pickers the pane gives it.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Textarea } from 'gpui-base'
import { Field, tr } from './ui.js'

const COLUMN = 780

export class Composer {
  /**
   * onSend(text, cx): returns true if the text went out (then the field is cleared).
   * onCommand(text, cx): returns true if the pane took the text as its own command (`/model`); then it
   * isn't sent, the field is cleared, and this works while the agent is busy too.
   */
  constructor({ onSend, onCommand }) {
    this.onSend = onSend
    this.onCommand = onCommand
    this.focused = false
    this.field = new Field('Message Claude…', { area: true, rows: 1 })
    // Field remakes its state when the language changes; each new one grows with its text too.
    const make = this.field.make.bind(this.field)
    this.field.make = (value) => {
      make(value)
      this.field.s.set_auto_grow(1, 8)
    }
    this.field.s.set_auto_grow(1, 8)
    this.field.on('submit', (e, cx) => { if (!e.shift) this.submit(cx) })
    this.field.on('focus', (_e, cx) => { this.focused = true; cx.notify() })
    this.field.on('blur', (_e, cx) => { this.focused = false; cx.notify() })
  }

  focus() {
    this.field.focus()
  }

  submit(cx) {
    const text = this.field.value().trim()
    if (!text) return
    if (this.onCommand?.(text, cx)) this.field.set_value('')
    else if (this.ready && this.onSend(text, cx)) this.field.set_value('')
    cx.notify()
  }

  /** ready: the agent can take a message now. tools: the pickers for the bar. */
  render(t, { ready, tools = [] }, cx) {
    this.ready = ready
    this.field.sync(cx)
    const can = ready && Boolean(this.field.value().trim())
    const send = h_flex().id('chat-send').size(26).flex_none().rounded(7).items_center().justify_center()
      .bg(can ? t.accent : t.raised).text_color(can ? t.accent_foreground : t.dim).text_size(14).font_bold()
      .when(can, (el) => el.cursor_pointer())
      .tooltip(tr('Send (Enter)'))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => this.submit(cx))
      .child('↑')
    return div().w_full().flex_none().px(20).pt(6).pb(14)
      .child(v_flex().w_full().max_w(COLUMN).mx_auto().rounded(12).border_1()
        .border_color(this.focused ? t.accent + '80' : t.line2).bg(t.panel2).pl(12).pr(8).pt(8).pb(6)
        .child(Textarea.new(this.field.state()).w_full().text_size(13.5).text_color(t.foreground))
        .child(h_flex().w_full().mt(6).gap(2).items_center()
          .children(tools)
          .child(div().flex_1())
          .child(send)))
  }

  release() {
    this.field.release()
  }
}
