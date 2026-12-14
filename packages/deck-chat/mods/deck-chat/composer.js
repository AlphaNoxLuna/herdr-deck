// The input box under the chat, as in the prototype: the messages waiting for their turn above it, a
// growing multi-line field (Enter sends, Shift+Enter starts a new line), the pictures going with the
// next message, the `/` and `@` menus over it, and a bar with the paperclip, the pane's pickers and the
// send button, or the stop button while the agent works.
import { div, image } from 'gpui-kit'
import { h_flex, v_flex, Textarea, Popup, ScrollHandle, InputState, Input } from 'gpui-base'
import { exec, appHome, pickFiles, settings } from 'herdr'
import * as fs from 'fs/promises'
import { Buffer } from 'buffer'
import { Field, tr, MONO, mono, icon } from './ui.js'
import { menuFor, slashRows, fileRows, insertMention } from './lib/menus.js'
import { FILES_SH, FILES_MAX, parseFiles } from './lib/files.js'
import { IMAGE_SH, IMAGE_MAX, imageType, isImagePath } from './lib/images.js'

const COLUMN = 780
/** The `@` menu asks the agent's machine for its files again after this long. */
const FILES_FRESH_MS = 30_000
/** How long a note under the box stays. */
const NOTE_MS = 5000

export class Composer {
  /**
   * chat: the chat's id (its pictures are kept under it); kind: its agent's family.
   * onSend({ text, images }, cx): true if the pane took the message (sent, or queued behind the turn).
   * onCommand(text, cx): true if the pane took the text as its own command (`/model`, `/clear`); then it
   *   isn't sent, the field is cleared, and this works while the agent is busy too.
   * onStop(cx): stop the turn in progress.
   * queue: { send(id, cx), edit(id, text, cx), remove(id, cx) } for the messages waiting their turn.
   * kind: the agent's family, which the empty field names.
   */
  constructor({ chat, onSend, onCommand, onStop, queue, kind }) {
    this.chat = chat
    this.onSend = onSend
    this.onCommand = onCommand
    this.onStop = onStop
    this.queue = queue
    this.focused = false
    /** Pictures going with the next message: [{ ref (under Herdr's folder), mediaType, data (base64) }]. */
    this.attach = []
    this.pictures = 0
    /** The menu the text calls up (lib/menus.js), the row picked in it, and the menu Esc closed. */
    this.menu = null
    this.menuKey = ''
    this.shut = null
    this.at = 0
    this.menuScroll = ScrollHandle.new()
    /** The agent's files for the `@` menu: { cwd, machine, at, list, loading } (list null until the first answer). */
    this.files = null
    /** A short word under the box: { text, until }. */
    this.note = null
    /** The queued message being edited: { id, input }. */
    this.editing = null
    /** What render was last told about the agent: { name, images, commands, cwd, machine }. */
    this.agent = { name: 'Claude', images: false, commands: [] }
    this.width = 0
    this.blank = true
    this.field = kind === 'codex'
      ? new Field('Message Codex…  / for commands, @ for files', { area: true, rows: 1 })
      : kind === 'antigravity'
      ? new Field('Message Antigravity…  / for commands, @ for files', { area: true, rows: 1 })
      : new Field('Message Claude…  / for commands, @ for files', { area: true, rows: 1 })
    // Field remakes its state when the language changes; each new one grows with its text too.
    const make = this.field.make.bind(this.field)
    this.field.make = (value) => {
      make(value)
      this.field.s.set_auto_grow(1, 8)
    }
    this.field.s.set_auto_grow(1, 8)
    this.field.on('submit', (e, cx) => { if (!e.shift) this.submit(cx) })
    this.field.on('change', (_e, cx) => this.typed(cx))
    // A paste with no text in it: a picture, read from the clipboard (the event carries none).
    this.field.on('paste_other', (_e, cx) => this.addPicture('-', cx))
    this.field.on('focus', (_e, cx) => { this.focused = true; cx.notify() })
    this.field.on('blur', (_e, cx) => { this.focused = false; cx.notify() })
  }

  focus() {
    this.field.focus()
  }

  /** The chat went on with an agent of family `kind` (a cross-family switch): the empty field names it. */
  retarget(kind) {
    this.field.placeholder = kind === 'codex' ? 'Message Codex…  / for commands, @ for files'
      : kind === 'antigravity' ? 'Message Antigravity…  / for commands, @ for files'
        : 'Message Claude…  / for commands, @ for files'
    // A new state carries the new words; the old one is freed with the field, what was typed goes along.
    const old = this.field.s
    this.field.make(old.value())
    this.field.old.push(old)
  }

  /** The text changed: which menu it calls up now. Plain typing redraws only when the box turns empty or not. */
  typed(cx) {
    const value = this.field.value()
    const m = menuFor(value, this.field.state().selected_range().end)
    const key = m ? `${m.kind}:${m.start ?? 0}:${m.query}` : ''
    const blank = !value.trim()
    const changed = key !== this.menuKey || blank !== this.blank
    this.menu = m
    this.blank = blank
    if (key !== this.menuKey) {
      this.menuKey = key
      this.at = 0
      if (this.shut !== key) this.shut = null
    }
    if (m?.kind === 'mention') this.loadFiles(cx)
    if (changed) cx.notify()
  }

  /** The rows of the open menu: commands ({ kind: 'slash', name, about, hint, from }) or files ({ kind: 'file', path }). */
  rows() {
    const m = this.menu
    if (!m || this.shut === this.menuKey) return []
    if (m.kind === 'slash') return slashRows(this.agent.commands, m.query).map((r) => ({ kind: 'slash', ...r }))
    return this.files?.list ? fileRows(this.files.list, m.query).map((path) => ({ kind: 'file', path })) : []
  }

  /** The agent's files, from its machine, asked again when the folder changed or after a while. */
  loadFiles(cx) {
    const { cwd, machine } = this.agent
    const f = this.files
    const same = f?.cwd === cwd && f?.machine === machine
    if (!cwd || (same && (f.loading || Date.now() - f.at < FILES_FRESH_MS))) return
    // While asking again, the menu keeps the list it has.
    this.files = { cwd, machine, at: Date.now(), list: same ? f.list : null, loading: true }
    cx.spawn(async (cx) => {
      const r = await exec('sh', ['-c', FILES_SH, 'deck', cwd, String(FILES_MAX)], { on: machine, timeout: 15_000 }).catch(() => null)
      const now = this.files
      if (now?.cwd !== cwd || now?.machine !== machine) return
      this.files = { cwd, machine, at: Date.now(), list: r?.code === 0 ? parseFiles(r.stdout) : (now.list ?? []), loading: false }
      cx.notify()
    })
  }

  /** Picks a menu row: Deck's command runs, the agent's goes in the box to be finished, a file goes in at the `@`. */
  pick(row, cx) {
    if (row.kind === 'slash' && row.from === 'deck') {
      this.field.set_value('')
      this.typed(cx)
      this.onCommand?.(`/${row.name}`, cx)
    } else if (row.kind === 'slash') {
      this.put(`/${row.name} `, `/${row.name} `.length, cx)
    } else if (this.menu?.kind === 'mention') {
      const r = insertMention(this.field.value(), this.menu, row.path)
      this.put(r.text, r.cursor, cx)
    }
    cx.notify()
  }

  put(text, cursor, cx) {
    this.field.set_value(text)
    this.field.state().set_selected_range({ start: cursor, end: cursor })
    this.field.focus()
    this.typed(cx)
  }

  /** ↑ ↓ move in the open menu, Tab picks, Esc closes it. Other keys go on to the pane. */
  key(e, cx) {
    const rows = this.rows()
    if (!rows.length || e.modifiers?.shift || e.modifiers?.control || e.modifiers?.platform || e.modifiers?.alt) return
    if (e.key === 'down') this.at = (this.at + 1) % rows.length
    else if (e.key === 'up') this.at = (this.at - 1 + rows.length) % rows.length
    else if (e.key === 'tab') this.pick(rows[Math.min(this.at, rows.length - 1)], cx)
    else if (e.key === 'escape') this.shut = this.menuKey
    else return
    this.menuScroll.scroll_to_item(this.at)
    cx.stop_propagation()
    cx.notify()
  }

  submit(cx) {
    const rows = this.rows()
    if (rows.length) {
      const row = rows[Math.min(this.at, rows.length - 1)]
      // An agent's command typed out in full goes as a message; otherwise Enter picks the row.
      const whole = row.kind === 'slash' && row.from === 'agent' && this.menu?.query === row.name.toLowerCase()
      if (!whole) return this.pick(row, cx)
    }
    const text = this.field.value().trim()
    if (!text && !this.attach.length) return
    if (!this.attach.length && this.onCommand?.(text, cx)) return this.clear(cx)
    if (this.onSend({ text, images: this.attach }, cx)) this.clear(cx)
    cx.notify()
  }

  clear(cx) {
    this.field.set_value('')
    this.attach = []
    this.typed(cx)
    cx.notify()
  }

  say(text, cx) {
    this.note = { text, until: Date.now() + NOTE_MS }
    cx.timer.after(NOTE_MS, (cx) => cx.notify())
    cx.notify()
  }

  /** Files dropped on the chat: the pictures among them go with the next message. */
  dropped(paths, cx) {
    const pictures = (paths ?? []).filter(isImagePath)
    if (pictures.length < (paths ?? []).length) this.say(tr('Only pictures can be added to a message.'), cx)
    cx.spawn(async (cx) => {
      for (const p of pictures) await this.addPicture(p, cx)
    })
  }

  /** The paperclip: pictures from the system's file picker. */
  browse(cx) {
    cx.spawn(async (cx) => {
      const got = await pickFiles({ prompt: tr('Attach'), multiple: true }).catch(() => null)
      if (got) this.dropped(got, cx)
    })
  }

  /**
   * Copies a picture (a file, or `-` for the clipboard) under Herdr's folder, where the thumbnail can
   * draw it, and reads it for sending (lib/images.js).
   */
  async addPicture(src, cx) {
    if (!this.agent.images) return this.say(tr('{agent} doesn’t take pictures.', { agent: this.agent.name }), cx)
    const dest = `${appHome()}/data/deck-chat/images/${this.chat}/${Date.now().toString(36)}-${++this.pictures}`
    const r = await exec('sh', ['-c', IMAGE_SH, 'deck', src, dest, String(IMAGE_MAX)]).catch(() => null)
    if (!r || r.code !== 0) {
      // Pasting text that isn't text (a file list, say) with no picture on the clipboard: nothing to add.
      if (src === '-' && r?.code === 3) return
      return this.say(tr('Couldn’t read that picture.'), cx)
    }
    const path = r.stdout.trim()
    const bytes = await fs.readFile(path).catch(() => null)
    const mediaType = bytes && imageType(bytes)
    if (!mediaType) return this.say(tr('Pictures go as PNG, JPEG, GIF or WebP.'), cx)
    if (bytes.length > IMAGE_MAX) return this.say(tr('That picture is too large to send.'), cx)
    this.attach = [...this.attach, { ref: path.slice(appHome().length + 1), mediaType, data: Buffer.from(bytes).toString('base64') }]
    cx.notify()
  }

  /**
   * ready: the agent can take a message now. working: a turn is running (the stop button shows).
   * agent: { name, images, commands, cwd, machine }. queue: { items, held }. tools: the pane's pickers.
   */
  render(t, { ready, working, agent, queue, tools = [] }, cx) {
    this.agent = agent
    this.field.sync(cx)
    const rows = this.rows()
    if (this.at >= rows.length) this.at = 0
    const empty = !this.field.value().trim() && !this.attach.length
    const action = working
      ? h_flex().id('chat-stop').size(26).flex_none().rounded(7).items_center().justify_center().bg(t.foreground).cursor_pointer()
        .tooltip(tr('Stop (Esc)'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.onStop(cx))
        .child(div().size(9).rounded(2).bg(t.background))
      : h_flex().id('chat-send').size(26).flex_none().rounded(7).items_center().justify_center()
        .bg(empty ? t.raised : t.accent).text_color(empty ? t.dim : t.accent_foreground).text_size(14).font_bold()
        .when(!empty, (el) => el.cursor_pointer())
        .tooltip(tr('Send (Enter)'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.submit(cx))
        .child('↑')
    const clip = h_flex().id('chat-attach').size(24).flex_none().rounded(6).items_center().justify_center()
      .text_color(agent.images ? t.muted : t.dim).when(!agent.images, (el) => el.opacity(0.5))
      .when(agent.images, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(agent.images ? tr('Attach pictures') : tr('{agent} doesn’t take pictures.', { agent: agent.name }))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { if (this.agent.images) this.browse(cx) })
      .child(icon('plus', 14))
    const box = v_flex().id('chat-box').w_full().rounded(12).border_1()
      .border_color(this.focused ? t.accent + '80' : t.line2).bg(t.panel2).pl(12).pr(8).pt(8).pb(6)
      .on_size_change((size, cx) => {
        const w = size.width / (settings().zoom ?? 1)
        if (Math.abs(w - this.width) > 1) {
          this.width = w
          cx.notify()
        }
      })
      .when(this.attach.length > 0, (el) => el.child(this.thumbs(t)))
      .child(div().w_full().on_key_down((e, cx) => this.key(e, cx))
        .child(Textarea.new(this.field.state()).w_full().text_size(13.5).text_color(t.foreground)))
      .child(h_flex().w_full().mt(6).gap(2).items_center()
        .child(clip)
        .children(tools)
        .child(div().flex_1())
        .child(action))
    const note = this.note && this.note.until > Date.now() ? this.note.text : null
    return div().w_full().flex_none().px(20).pt(6).pb(14)
      .child(v_flex().w_full().max_w(COLUMN).mx_auto()
        .when(queue.items.length > 0, (el) => el.child(this.queued(t, queue, ready)))
        .child(Popup.new('chat-menu', box).w_full().anchor('bottom_left')
          .when(rows.length > 0, (el) => el.content(this.list(t, rows))))
        .when(Boolean(note), (el) => el.child(mono(t, note ?? '', 11.5, t.warn).px(12).pt(5))))
  }

  /** The pictures going with the next message, each with a button to take it off. */
  thumbs(t) {
    return h_flex().w_full().flex_wrap().gap(6).mb(8).children(this.attach.map((a, i) => div().relative().size(52).flex_none()
      .child(div().size(52).rounded(6).border_1().border_color(t.line2).bg(t.raised).overflow_hidden().child(image(a.ref).size(50)))
      .child(h_flex().id(`chat-thumb-x-${i}`).absolute().top(-5).right(-5).size(16).rounded(8).items_center().justify_center()
        .bg(t.foreground).text_color(t.background).cursor_pointer()
        .tooltip(tr('Remove'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          this.attach = this.attach.filter((x) => x !== a)
          cx.notify()
        })
        .child(icon('x', 10)))))
  }

  /** The open menu, above the box: Deck's and the agent's commands, or the agent's files. */
  list(t, rows) {
    const at = Math.min(this.at, rows.length - 1)
    const row = (r, i) => h_flex().id(`chat-menu-${i}`).w_full().gap(10).px(8).py(6).rounded(6).items_center().min_w(0)
      .text_size(12.5).text_color(t.fg2).cursor_pointer()
      .when(i === at, (el) => el.bg(t.selected ?? t.hover))
      .on_hover((on, cx) => { if (on && this.at !== i) { this.at = i; cx.notify() } })
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => this.pick(r, cx))
      .children(r.kind === 'slash'
        ? [
            div().flex_none().font_family(MONO).text_size(12).text_color(t.foreground).child(`/${r.name}`),
            div().flex_1().min_w(0).truncate().text_color(t.dim).child(r.from === 'deck' ? deckAbout(r.name) : r.about || agentAbout(r.name)),
            div().flex_none().px(4).py(2).rounded(4).border_1().border_color(t.line2)
              .font_family(MONO).text_size(9.5).text_color(t.dim).child((r.from === 'deck' ? 'Deck' : this.agent.name).toUpperCase()),
          ]
        : [
            div().flex_none().font_family(MONO).text_size(12).text_color(t.dim).child('@'),
            div().flex_1().min_w(0).truncate().font_family(MONO).text_size(12).text_color(t.foreground).child(r.path),
          ])
    return v_flex().id('chat-menu-list').w(this.width || COLUMN).max_h(280).mb(6).p(5).rounded(9).border_1().border_color(t.line2)
      .bg(t.popover).shadow_lg().overflow_y_scrollbar().track_scroll(this.menuScroll)
      .children(rows.map(row))
  }

  /** The messages waiting for their turn, above the box: each can be edited, sent now when the agent is free, or removed. */
  queued(t, queue, ready) {
    const row = (m) => {
      const editing = this.editing?.id === m.id
      return h_flex().id(`chat-q-${m.id}`).w_full().min_h(24).gap(6).items_center().text_size(12.5).text_color(t.fg2)
        .child(div().flex_none().font_family(MONO).text_color(t.dim).child('↳'))
        .children(m.images.map((x) => div().flex_none().size(18).rounded(3).overflow_hidden().border_1().border_color(t.line2)
          .child(image(x.ref).size(16))))
        .child(editing
          ? div().flex_1().min_w(0).h(22).px(6).flex().items_center().rounded(5).border_1().border_color(t.line2).bg(t.background)
            .on_key_down((e, cx) => {
              if (e.key !== 'escape') return
              cx.stop_propagation()
              this.stopEditing(cx)
            })
            .child(Input.new(this.editing.input).w_full().text_size(12.5).text_color(t.foreground))
          : div().id(`chat-q-${m.id}-text`).flex_1().min_w(0).truncate()
            .tooltip(tr('Double-click to edit'))
            .on_click((e, cx) => { if (e.click_count >= 2) this.edit(m, cx) })
            .child(m.text || ' '))
        .when(ready && !editing, (el) => el.child(h_flex().id(`chat-q-${m.id}-send`).flex_none().px(6).py(4).rounded(5)
          .text_size(11.5).font_medium().text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.queue.send(m.id, cx))
          .child(tr('Send now'))))
        .child(h_flex().id(`chat-q-${m.id}-x`).flex_none().size(20).rounded(5).items_center().justify_center()
          .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(tr('Remove'))
          .on_click((_e, cx) => this.queue.remove(m.id, cx))
          .child(icon('x', 12)))
    }
    return v_flex().w_full().px(10)
      .child(v_flex().w_full().border_t(1).border_x(1).border_color(t.line2).rounded_t(10).bg(t.panel2).px(10).pt(8).pb(6)
        .child(div().mb(6).font_family(MONO).text_size(10).font_medium().text_color(t.muted)
          .child((queue.held ? tr('Paused after the stop · resumes when you send') : tr('Queued · sends when this turn ends')).toUpperCase()))
        .children(queue.items.map(row)))
  }

  /** Edits a queued message in place: Enter or leaving the field keeps the change, Esc drops it. */
  edit(m, cx) {
    this.stopEditing(cx)
    const input = InputState.new({ value: m.text })
    this.editing = { id: m.id, input }
    const keep = (cx) => {
      if (this.editing?.input !== input) return
      this.queue.edit(m.id, input.value().trim() || m.text, cx)
      this.stopEditing(cx)
    }
    input.on('submit', (_e, cx) => keep(cx))
    input.on('blur', (_e, cx) => keep(cx))
    input.focus()
    cx.notify()
  }

  /** Leaves the queued message's field; its state is freed after the frame that may still draw it. */
  stopEditing(cx) {
    const e = this.editing
    if (!e) return
    this.editing = null
    cx.spawn(async () => e.input.release())
    this.field.focus()
    cx.notify()
  }

  release() {
    this.field.release()
    this.editing?.input.release()
  }
}

/** What a command the agent lists without saying what it does does: Codex's /compact (lib/codex.js). */
function agentAbout(name) {
  return name === 'compact' ? tr('Summarize the conversation to free context') : ''
}

/** What Deck's own commands do, in the menu. */
function deckAbout(name) {
  if (name === 'model') return tr('Pick the model for the next message')
  if (name === 'effort') return tr('Pick the reasoning effort for the next message')
  return tr('Start a new session in this pane')
}
