// The input box under the chat, as in the prototype: the messages waiting for their turn above it, a
// growing multi-line field (Enter sends, Shift+Enter starts a new line), the pictures going with the
// next message, the `/` and `@` menus over it, and a bar with the paperclip, the pane's pickers and the
// send button, next to Stop while the agent works.
import { div, image } from 'gpui-kit'
import { h_flex, v_flex, Textarea, TextareaState, Popup, ScrollHandle } from 'gpui-base'
import { exec, appHome, pickFiles, settings } from 'herdr'
import * as fs from 'fs/promises'
import { Buffer } from 'buffer'
import { randomUUID } from 'crypto'
import { Field, tr, MONO, mono, icon, spinner } from './ui.js'
import { pickerFor, NAMES } from './lib/models.js'
import { menuAction, menuFor, slashRows, fileRows, insertMention } from './lib/menus.js'
import { FILES_SH, FILES_MAX, parseFiles } from './lib/files.js'
import { IMAGE_SH, IMAGE_MAX, imageType, isImagePath } from './lib/images.js'
import { jpegPreview } from './lib/previews.js'

const COLUMN = 780
const MENU_KEYS = ['up', 'down', 'tab', 'escape']
const action = (key) => `deck-chat.composer-${key}`
/** The `@` menu asks the agent's machine for its files again after this long. */
const FILES_FRESH_MS = 30_000
/** How long a note under the box stays. */
const NOTE_MS = 5000

const pictureReady = (slot) => Boolean(slot.ref) && !slot.awaitingPreview

export class Composer {
  /** onSend accepts a draft into the pane's queue. A false return leaves it in the field. */
  constructor({ chat, onSend, onPickModel, onStop, queue, kind, draft, onDraft, editDraft }) {
    this.chat = chat
    this.onSend = onSend
    this.onPickModel = onPickModel
    this.onDraft = onDraft
    this.onStop = onStop
    this.queue = queue
    this.focused = false
    this.attach = draft?.images ?? []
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
    this.editor = null
    if (editDraft) this.edit(editDraft)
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
    if (draft?.text) this.field.set_value(draft.text)
    this.field.on('change', (_e, cx) => this.typed(cx))
    // A paste with no text in it: a picture, read from the clipboard (the event carries none).
    this.field.on('paste_other', (_e, cx) => this.addPictures(['-'], cx))
    this.field.on('focus', (_e, cx) => { this.focused = true; this.typed(cx); cx.notify() })
    this.field.on('blur', (_e, cx) => { this.focused = false; cx.notify() })
  }

  /** Native Textarea inserts a newline *before* submit. Bind at Input depth, only under the
   * relevant field, so the IME still gets first refusal and Shift+Enter stays native. */
  bindKeys(cx) {
    const bound = Symbol.for('herdr.deck-chat.composer-keys')
    if (globalThis[bound]) return
    const bind = (context, keys) => keys.map((keystroke) => ({
      keystroke, action: action(keystroke.endsWith('enter') ? 'enter' : keystroke), context: `${context} > Input`,
    }))
    cx.bind_keys([
      ...bind('DeckChatComposer', ['enter', 'cmd-enter', 'ctrl-enter']),
      ...bind('DeckChatMenu', MENU_KEYS),
      ...bind('DeckChatEdit', ['enter', 'escape']),
    ])
    globalThis[bound] = true
  }

  draftChanged() {
    this.onDraft({ text: this.field.value(), images: this.attach.filter(pictureReady) })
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
    this.draftChanged()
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
      if (row.name === 'clear' && this.field.value() !== '/clear') this.put('/clear', 6, cx)
      else this.submit(cx, `/${row.name}`)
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

  loadingFiles() {
    return this.menu?.kind === 'mention' && this.shut !== this.menuKey && this.files?.loading
  }

  key(key, cx) {
    cx.stop_propagation()
    const result = menuAction(key, this.menu, this.rows(), this.at, this.loadingFiles())
    if (!result) return key === 'enter' ? this.submit(cx) : undefined
    if (result.pick) return this.pick(result.pick, cx)
    if (result.close) this.shut = this.menuKey
    if (result.at !== undefined) {
      this.at = result.at
      this.menuScroll.scroll_to_item(this.at)
    }
    cx.notify()
  }

  submit(cx, text = this.field.value().trim()) {
    if (!text && !this.attach.length) return
    if (pickerFor(text)) {
      this.field.set_value('')
      this.typed(cx)
      this.onPickModel(cx)
      return cx.notify()
    }
    if (this.blocked || !this.attach.every(pictureReady)) return
    if (this.attach.length && text === '/clear') return this.say(tr('Remove pictures before clearing.'), cx)
    if (this.attach.length && !this.agent.images) return this.say(tr('{agent} doesn’t take pictures.', { agent: this.agent.name }), cx)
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
    this.addPictures(pictures, cx)
  }

  /** The paperclip: pictures from the system's file picker. */
  browse(cx) {
    cx.spawn(async (cx) => {
      const got = await pickFiles({ prompt: tr('Attach'), multiple: true }).catch(() => null)
      if (got) this.dropped(got, cx)
    })
  }

  addPictures(sources, cx) {
    if (!sources.length) return
    if (!this.agent.images) return this.say(tr('{agent} doesn’t take pictures.', { agent: this.agent.name }), cx)
    const slots = sources.map(() => ({}))
    this.attach = [...this.attach, ...slots]
    cx.notify()
    cx.spawn(async (cx) => {
      for (const [i, slot] of slots.entries()) {
        if (!this.attach.includes(slot)) continue
        const picture = await this.readPicture(sources[i]).catch(() => null)
        if (!this.attach.includes(slot)) continue
        if (!picture?.ref) {
          this.removePicture(slot, cx)
          this.say(picture?.error ?? tr('Couldn’t read that picture.'), cx)
          continue
        }
        Object.assign(slot, picture, { awaitingPreview: true })
        cx.notify()
      }
    })
  }

  removePicture(slot, cx) {
    this.attach = this.attach.filter((a) => a !== slot)
    this.draftChanged()
    cx.notify()
  }

  async readPicture(src) {
    const dest = `${appHome()}/data/deck-chat/images/${this.chat}/${randomUUID()}`
    const r = await exec('sh', ['-c', IMAGE_SH, 'deck', src, dest, String(IMAGE_MAX)]).catch(() => null)
    if (r?.code !== 0) return null
    const path = r.stdout.trim()
    const [bytes, thumb] = await Promise.all([fs.readFile(path), fs.readFile(dest + '-thumb.jpg').catch(() => null)])
    const mediaType = imageType(bytes)
    if (!mediaType) return { error: tr('Pictures go as PNG, JPEG, GIF or WebP.') }
    if (bytes.length > IMAGE_MAX) return { error: tr('That picture is too large to send.') }
    return { ref: path.slice(appHome().length + 1), mediaType, data: Buffer.from(bytes).toString('base64'), preview: jpegPreview(thumb) }
  }

  render(t, { ready, working, blocked, agent, queue, tools = [] }, cx) {
    this.agent = agent
    this.blocked = blocked
    this.field.sync(cx)
    const rows = this.rows()
    if (this.at >= rows.length) this.at = 0
    const menu = rows.length > 0 || this.loadingFiles()
    let input = div().w_full().key_context(menu ? 'DeckChatComposer DeckChatMenu' : 'DeckChatComposer')
      .on_action(action('enter'), (_e, cx) => this.key('enter', cx))
    if (menu) {
      for (const key of MENU_KEYS) input = input.on_action(action(key), (_e, cx) => this.key(key, cx))
    }
    const empty = !this.field.value().trim() && !this.attach.length
    const disabled = Boolean(blocked || empty || !this.attach.every(pictureReady))
    const queueing = !blocked && (!ready || queue.items.length > 0)
    const send = h_flex().id('chat-send').h(26).flex_none().rounded(7).items_center().justify_center()
      .bg(disabled ? t.raised : t.accent).text_color(disabled ? t.dim : t.accent_foreground)
      .tooltip(blocked || (queueing ? tr('Add to queue (Enter)') : tr('Send (Enter)')))
      .when(!disabled, (el) => el.cursor_pointer()
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.key('enter', cx)))
      .child(queueing ? div().px(8).text_size(11.5).font_medium().child(tr('Queue')) : div().px(8).text_size(14).font_bold().child('↑'))
    const stop = h_flex().id('chat-stop').size(26).flex_none().rounded(7).mr(4).items_center().justify_center().bg(t.foreground).cursor_pointer()
      .tooltip(tr('Stop (Esc)'))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => this.onStop(cx))
      .child(div().size(9).rounded(2).bg(t.background))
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
      .child(input
        .child(Textarea.new(this.field.state()).w_full().text_size(13.5).text_color(t.foreground)))
      .child(h_flex().w_full().mt(6).gap(2).items_center()
        .child(clip)
        .children(tools)
        .child(div().flex_1())
        .when(working, (el) => el.child(stop))
        .child(send))
    const note = this.note && this.note.until > Date.now() ? this.note.text
      : blocked && (!empty || queue.items.length) ? blocked : queue.pending ? tr('Sending…') : null
    return div().w_full().flex_none().px(20).pt(6).pb(14)
      .child(v_flex().w_full().max_w(COLUMN).mx_auto()
        .when(queue.items.length > 0, (el) => el.child(this.queued(t, queue, ready, blocked)))
        .child(Popup.new('chat-menu', box).w_full().anchor('bottom_left')
          .when(rows.length > 0, (el) => el.content(this.list(t, rows))))
        .when(Boolean(note), (el) => el.child(h_flex().w_full().items_center().px(12).pt(5)
          .child(mono(t, note ?? '', 11.5, t.warn).flex_1())
          .when(Boolean(blocked && this.field.value()), (e) => e.child(this.copy(t, 'draft'))))))
  }

  /** The pictures going with the next message, each with a button to take it off. */
  thumbs(t) {
    return h_flex().w_full().flex_wrap().gap(6).mb(8).children(this.attach.map((a, i) => div().relative().size(52).flex_none()
      .child(h_flex().size(52).items_center().justify_center().rounded(6).border_1().border_color(t.line2).bg(t.raised).overflow_hidden()
        .child(!a.ref ? div().tooltip(tr('Preparing picture…')).child(spinner(t, 16)) : div().id(`chat-preview-${a.ref}`).size(50).child(image(a.ref).size(50))
          .when(a.awaitingPreview, (el) => el.on_size_change((_size, cx) => {
            if (!a.awaitingPreview || !this.attach.includes(a)) return
            delete a.awaitingPreview
            this.draftChanged()
            cx.notify()
          }))))
      .child(h_flex().id(`chat-thumb-x-${i}`).absolute().top(-5).right(-5).size(16).rounded(8).items_center().justify_center()
        .bg(t.foreground).text_color(t.background).cursor_pointer()
        .tooltip(tr('Remove'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.removePicture(a, cx))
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

  copy(t, id, text) {
    return button(t, `chat-q-${id}-copy`, tr('Copy'), (cx) => {
      cx.write_to_clipboard(text ?? this.field.value())
      this.say(tr('Copied'), cx)
    }, 'copy')
  }

  queued(t, queue, ready, blocked) {
    const row = (m) => {
      const id = `chat-q-${m.id}`
      const editing = queue.editing?.id === m.id
      const target = m.type === 'clear' ? { kind: m.kind } : m.target
      const name = [NAMES[target?.kind], target?.model, target?.effort].filter(Boolean).join(' · ')
      const save = (cx) => this.finishEdit(m, true, cx)
      const cancel = (cx) => this.finishEdit(m, false, cx)
      return h_flex().id(id).w_full().min_h(26).gap(5).items_center().text_size(12.5).text_color(t.fg2)
        .when(Boolean(name), (el) => el.child(div().max_w(155).min_w(0).truncate().text_size(10.5).text_color(t.dim).tooltip(name).child(name)))
        .children(m.images.map((x) => div().flex_none().size(18).rounded(3).overflow_hidden().border_1().border_color(t.line2)
          .child(image(x.ref).size(16))))
        .child(editing
          ? div().flex_1().min_w(0).py(3).px(6).rounded(5).border_1().border_color(t.accent).bg(t.background)
            .key_context('DeckChatEdit')
            .on_action(action('enter'), (_e, cx) => save(cx))
            .on_action(action('escape'), (_e, cx) => cancel(cx))
            .child(Textarea.new(this.editor).w_full().text_size(12.5).text_color(t.foreground))
          : div().id(`${id}-text`).flex_1().min_w(0).truncate()
            .tooltip(m.text || tr('Double-click to edit'))
            .on_click((e, cx) => { if (e.click_count >= 2) this.edit(m, cx) })
            .child(m.text || ' '))
        .when(editing, (el) => el.child(button(t, `${id}-save`, tr('Save'), save))
          .child(button(t, `${id}-cancel`, tr('Cancel'), cancel)))
        .when(ready, (el) => el.child(button(t, `${id}-send`, tr('Send now'), (cx) => this.queue.send(m.id, cx))))
        .when(!queue.editing, (el) => el.child(button(t, `${id}-edit`, tr('Edit'), (cx) => this.edit(m, cx), 'pencil')))
        .when(!editing && Boolean(m.text), (el) => el.child(this.copy(t, m.id, m.text)))
        .when(!editing, (el) => el.child(button(t, `${id}-x`, tr('Remove'), (cx) => this.queue.remove(m.id, cx), 'x')))
    }
    return v_flex().w_full().px(10)
      .child(v_flex().w_full().border_t(1).border_x(1).border_color(t.line2).rounded_t(10).bg(t.panel2).px(10).pt(6).pb(5)
        .child(h_flex().w_full().items_center().mb(3)
          .child(div().flex_1().min_w(0).text_size(11.5).font_medium().text_color(blocked || queue.held ? t.warn : t.muted)
            .child(queueStatus(queue, blocked)))
          .when(ready && Boolean(queue.held), (el) => el.child(button(t, 'chat-q-resume', tr('Resume queue'), this.queue.resume))))
        .child(v_flex().id('chat-queue').w_full().max_h(180).overflow_y_scrollbar().children(queue.items.map(row))))
  }

  edit(m, cx) {
    if (this.editor || (cx && !this.queue.editing(m.id, m.text))) return
    const input = TextareaState.new({ value: m.text, rows: 1 })
    input.set_auto_grow(1, 4)
    this.editor = input
    input.on('change', () => {
      if (input === this.editor) this.queue.editing(m.id, input.value())
    })
    if (!cx) return
    input.focus()
    cx.notify()
  }

  finishEdit(m, save, cx) {
    const input = this.editor
    if (!input) return
    const text = save ? input.value().trim() : null
    if (save && !text && !m.images.length) return this.say(tr('Enter a message or remove it.'), cx)
    if (save && text === '/clear' && m.images.length) return this.say(tr('Remove pictures before clearing.'), cx)
    if (save && pickerFor(text)) return this.say(tr('Use the model picker below.'), cx)
    this.editor = null
    this.queue.finish(m.id, text, cx)
    cx.spawn(async () => input.release())
    this.field.focus()
    cx.notify()
  }

  release() {
    this.field.release()
    this.editor?.release()
  }
}

function button(t, id, label, click, glyph) {
  return h_flex().id(id).flex_none().h(22).px(glyph ? 4 : 6).rounded(5).items_center().justify_center()
    .text_size(11.5).font_medium().text_color(glyph ? t.muted : t.accent).cursor_pointer().hover((s) => s.bg(t.hover))
    .tooltip(label)
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => click(cx))
    .child(glyph ? icon(glyph, 12) : label)
}

function queueStatus(queue, blocked) {
  const n = queue.items.length
  if (blocked) return tr('Unsent · {n}', { n })
  if (queue.editing) return tr('Editing · queue paused')
  if (queue.held === 'denied') return tr('Denied · {n} pending', { n })
  if (queue.held === 'failed') return tr('Turn failed · queue paused')
  if (queue.held === 'delivery') return tr('Check delivery before retrying.')
  if (queue.held === 'target') return tr('Select the queued model to continue.')
  if (queue.held === 'permission') return tr('Permissions changed. Check the permission level before sending again.')
  if (queue.held) return tr('Paused · {n} pending', { n })
  return tr('Queued · sends after a successful turn')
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
