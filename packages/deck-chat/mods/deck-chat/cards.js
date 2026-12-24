// How the agent's work looks in the chat, as in the prototype: answers as Markdown with their code
// blocks in read-only editors (TextView.markdown colors no code), thinking folded, each tool call a
// line that folds open (a command's output, an edit's diff, a search's hits), the todo list and the
// plan as cards. A run of thinking and tool calls folds into one Process Group line that sums it up,
// a run of edits into one line with the files and lines they changed (lib/rows.js); both start shut.
// Messages, answers and code blocks have a copy button that shows on hover. Cards keeps what the
// person opened and the code editors, so they live as long as the pane.
import { div } from 'gpui-kit'
import { h_flex, v_flex, TextView, Editor, EditorState } from 'gpui-base'
import { settings, checking, home } from 'herdr'
import { palette, tr, MONO, mono, label, icon, spinner } from './ui.js'
import { splitMarkdown, fenceLang, plainHtml } from './lib/markdown.js'
import { diffRows, hitCount } from './lib/tools.js'
import { processParts, liveStep, failedCount, editTotals } from './lib/rows.js'
import { relative, tildify } from './lib/format.js'
import { openFileTab } from './filetab.js'

/** Code in an editor: its text size and the height of one of its lines. */
const CODE_SIZE = 12
const CODE_LINE = 19
/** A long block scrolls inside its editor past this many lines. */
const CODE_MAX_LINES = 24
const DIFF_ROW = 19

const themeKey = (t) => `${t.background}:${t.accent}:${t.foreground}`

/** Editor colors from the theme, as Deck's file preview picks them. */
function syntax(t) {
  return {
    keyword: t.ansi5, string: t.ansi10, comment: t.dim, function: t.ansi4, type: t.ansi11, number: t.ansi3,
    constant: t.ansi3, boolean: t.ansi3, variable: t.foreground, operator: t.muted, punctuation: t.muted, 'string.escape': t.ansi14,
    heading: t.foreground, strong: t.foreground, emphasis: t.fg2, code: t.ansi10, quote: t.muted, list: t.accent, link: t.accent,
  }
}

/** Opens links that name a scheme; anything else in a chat answer has no file to resolve against. */
const openLink = (url, cx) => { if (/^[a-z][a-z0-9+.-]*:/i.test(url)) cx.open_url(url) }

/** A tool's result in a box of its own: mono, wrapped, scrolling past a few hundred pixels. */
const outBox = (t, id) => v_flex().id(id).w_full().max_h(260).overflow_y_scroll().px(12).py(10).bg(t.well)
  .border_1().border_color(t.border).rounded(7).font_family(MONO).text_size(11.5).line_height('18px').text_color(t.fg2)

/** How long a copy button shows its check after copying. */
const COPIED_MS = 1500

/** Text as written that can be selected and copied: thinking, a command's output, a search's hits. */
const selectable = (id, text) => TextView.html(id, plainHtml(text)).selectable(true)

/** One part of a Process Group's summary (lib/rows.js processParts), in words. */
function partText(p) {
  if (p.k === 'skill') return tr('used skill {name}', { name: p.name })
  if (p.k === 'skills') return tr('used {n} skills', { n: p.n })
  if (p.k === 'thought') return p.secs ? tr('thought for {n}s', { n: p.secs }) : tr('thought')
  if (p.k === 'commands') return p.n === 1 ? tr('ran 1 command') : tr('ran {n} commands', { n: p.n })
  if (p.k === 'reads') return p.n === 1 ? tr('read 1 file') : tr('read {n} files', { n: p.n })
  if (p.k === 'searches') return p.n === 1 ? tr('searched 1 time') : tr('searched {n} times', { n: p.n })
  return p.n === 1 ? tr('used 1 tool') : tr('used {n} tools', { n: p.n })
}

/** A path as the chat shows it: from the agent's folder when inside it, else from home. ctx: { cwd }. */
function shownPath(p, ctx) {
  const r = ctx.cwd ? relative(ctx.cwd, p ?? '') : (p ?? '')
  return r === p ? tildify(p, home()) : r
}

/** What a step is doing, in a line: a Process Group's live step, a running Subtask's. ctx: { cwd } for paths. */
export function stepText(x, ctx) {
  if (x?.t === 'thinking') return tr('Thinking…')
  const b = x?.body ?? {}
  if (b.kind === 'command') return `$ ${b.cmd}`
  if (b.kind === 'search') return tr('Searching {pattern}', { pattern: b.pattern })
  if (b.kind === 'read') return tr('Reading {path}', { path: shownPath(b.path, ctx) })
  if (b.kind === 'edit') return tr('Editing {path}', { path: shownPath(b.path, ctx) })
  return [b.name, b.summary].filter(Boolean).join(' ')
}

/** "Used skill forge:diagnose, thought for 12s, ran 3 commands". */
function summaryText(items) {
  const s = processParts(items).map(partText).join(tr(', '))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export class Cards {
  constructor() {
    /** What the person folded open or shut, by item id; the rest show as their kind starts. */
    this.open = new Map()
    /** What is under the pointer, by the key of the copy button it shows: the parts of it there (the
     * message, answer or code block, and the button, which may hang outside it). An answer holding a
     * code block keeps its own while the pointer is on the block. And the button that just copied,
     * which shows a check for a moment. */
    this.over = new Map()
    this.copied = null
    /** Code editors by `<item id>:<part>`: { state, code, theme }. Made outside render, on a task. */
    this.editors = new Map()
    this.wanted = new Map()
    this.making = false
    /** Bumps when an editor replaces the plain text it stood in for, so the list can follow it. */
    this.made = 0
    /** Markdown shown in the frame being drawn. Editors no longer drawn wait in `stale`, then in
     * `dying` for one more frame, and are freed after it: never while a frame may still draw them. */
    this.seen = new Set()
    this.stale = []
    this.dying = []
  }

  isOpen(id, start) {
    return this.open.has(id) ? this.open.get(id) : start
  }

  /**
   * A line that folds open: `head` is its parts after the chevron; `body()` draws what it hides (null:
   * nothing to open). start: open before the person chose; ui: in the interface font, not mono;
   * inset: how far the body sits in from the line's left edge.
   */
  fold(t, id, head, body, { start = false, ui = false, inset = 24 } = {}) {
    const open = Boolean(body) && this.isOpen(id, start)
    return v_flex().w_full()
      .child(h_flex().id(`fold-${id}`).w_full().min_h(26).gap(8).items_center().py(3).pl(4).pr(8).rounded(6)
        .text_color(t.muted)
        .when(ui, (el) => el.text_size(12.5).italic())
        .when(!ui, (el) => el.font_family(MONO).text_size(12))
        .when(Boolean(body), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            this.open.set(id, !open)
            cx.notify()
          }))
        .child(body ? icon(open ? 'chevron-down' : 'chevron', 12).text_color(t.dim) : div().w(12).flex_none())
        .children(head))
      .when(open, (el) => el.child(div().w_full().pl(inset).mt(4).mb(6).child(body())))
  }

  // ---- copying

  /** Notes the pointer entering or leaving `part` of what copy button `key` copies; the button shows
   * while any part is under it, whichever order entering one and leaving another come in. */
  hoverable(el, key, part = 'box') {
    return el.on_hover((over, cx) => {
      const parts = this.over.get(key) ?? new Set()
      if (over) parts.add(part)
      else parts.delete(part)
      if (parts.size) this.over.set(key, parts)
      else this.over.delete(key)
      cx.notify()
    })
  }

  /** Whether copy button `key` shows: what it copies is under the pointer, or it just copied. */
  showsCopy(key) {
    return this.copied === key || this.over.has(key)
  }

  /**
   * A button that copies `text`, shown while what it copies is under the pointer (hoverable(), same
   * key) and for a moment after copying, when it is a check. Always drawn, so the pointer can reach it.
   */
  copyButton(t, key, text) {
    const done = this.copied === key
    return this.hoverable(div().id(`copy-${key}`), key, 'button').size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
      .opacity(this.showsCopy(key) ? 1 : 0)
      .text_color(done ? t.add : t.dim)
      .hover((s) => s.bg(t.hover).text_color(done ? t.add : t.foreground))
      .tooltip(done ? tr('Copied') : tr('Copy'))
      .on_click((_e, cx) => {
        cx.stop_propagation()
        cx.write_to_clipboard(text)
        this.copied = key
        cx.notify()
        cx.timer.after(COPIED_MS, (cx) => {
          if (this.copied === key) this.copied = null
          cx.notify()
        })
      })
      .child(icon(done ? 'check' : 'copy', 12))
  }

  // ---- Markdown and its code

  /** An answer (or a plan): its prose as Markdown, its fenced code in editors; `▍` ends text still coming. */
  markdown(t, id, md, streaming, cx) {
    this.seen.add(id)
    const parts = splitMarkdown(md)
    if (streaming) {
      const last = parts.at(-1)
      if (last?.t === 'md') parts[parts.length - 1] = { ...last, text: `${last.text}▍` }
      else if (last?.t === 'code' && !last.closed) parts[parts.length - 1] = { ...last, code: `${last.code}▍` }
      else parts.push({ t: 'md', text: '▍' })
    }
    return v_flex().w_full().gap(10).children(parts.map((p, i) => (p.t === 'md'
      ? TextView.markdown(`${id}-${i}`, p.text).selectable(true).on_link_click(openLink)
      : this.code(t, `${id}:${i}`, p, cx))))
  }

  /** A fenced code block: in an editor once the fence closed, as plain text while it streams. */
  code(t, key, part, cx) {
    const n = part.code.split('\n').length
    const copy = `code-${key}`
    const box = (el) => this.hoverable(el.id(`code-box-${key}`), copy).relative().w_full().rounded(7).border_1().border_color(t.border).bg(t.well).overflow_hidden()
      .when(Boolean(part.closed), (el) => el.child(div().absolute().top(5).right(5).rounded(6).border_1().border_color(t.line2).bg(t.panel2)
        .opacity(this.showsCopy(copy) ? 1 : 0)
        .child(this.copyButton(t, copy, part.code))))
    const e = this.editors.get(key)
    const ready = e && e.code === part.code && e.theme === themeKey(t)
    if (part.closed && !ready && !checking()) this.want(key, part, t, cx)
    const s = settings()
    if (!part.closed || !e) {
      return box(div()).px(12).py(8).font_family(s.font_family || MONO).text_size(CODE_SIZE).line_height(`${CODE_LINE}px`).text_color(t.fg2)
        .child(part.code || ' ')
    }
    return box(div()).h(Math.min(n, CODE_MAX_LINES) * CODE_LINE + 16).py(8)
      .child(Editor.new(e.state).font_family(s.font_family).text_size(CODE_SIZE).size_full())
  }

  /** Asks for an editor for this block; a timer right after the render makes it (a state can't be
   * made in render, and a task from cx.spawn runs in it up to its first await). */
  want(key, part, t, cx) {
    this.wanted.set(key, { code: part.code, lang: fenceLang(part.lang), theme: themeKey(t) })
    if (this.making) return
    this.making = true
    cx.timer.after(0, (cx) => {
      this.making = false
      const t = palette()
      for (const [key, w] of this.wanted) {
        const old = this.editors.get(key)
        if (old && old.code === w.code && old.theme === w.theme) continue
        const state = EditorState.new({
          language: w.lang, value: w.code, readonly: true, line_numbers: false, folding: false, soft_wrap: false,
          font_family: settings().font_family, font_size: CODE_SIZE, syntax: syntax(t),
        })
        // The old editor may still be in the frame on screen: free it with the next batch.
        if (old) this.stale.push(old.state)
        this.editors.set(key, { state, code: w.code, theme: w.theme })
      }
      this.wanted.clear()
      this.made++
      cx.notify()
    })
  }

  /** Call before drawing the items: markdown() notes what it shows. */
  begin() {
    this.seen = new Set()
  }

  /** Call after: lets go of the editors of answers no longer shown (a chat that started over). */
  end() {
    for (const s of this.dying) s.release()
    for (const [key, e] of this.editors) {
      if (this.seen.has(key.slice(0, key.lastIndexOf(':')))) continue
      this.stale.push(e.state)
      this.editors.delete(key)
    }
    this.dying = this.stale
    this.stale = []
  }

  release() {
    for (const s of [...this.dying, ...this.stale]) s.release()
    for (const e of this.editors.values()) e.state.release()
    this.dying = []
    this.stale = []
    this.editors.clear()
  }

  // ---- thinking

  thinking(t, x) {
    const head = x.live
      ? [div().text_color(t.fg2).child(tr('Thinking…')), spinner(t, 10)]
      // A subagent's thinking, or one read from a log that doesn't say, has no duration.
      : [div().child(x.secs ? tr('Thought for {n}s', { n: x.secs }) : tr('Thought'))]
    return this.fold(t, x.id, head, x.text.trim() ? () => div().w_full().border_l(2).border_color(t.line2).px(12).py(2)
      .text_size(12.5).line_height('20px').italic().text_color(t.muted).child(selectable(`think-${x.id}`, x.text.trim())) : null, { ui: true })
  }

  // ---- tool calls

  mark(t, status) {
    if (status === 'running') return spinner(t, 11)
    if (status === 'declined') return mono(t, tr('Declined · not run'), 11.5, t.warn).flex_none()
    if (status === 'unknown') return mono(t, tr('Status unconfirmed'), 11.5, t.warn).flex_none()
    if (status === 'stopped') return mono(t, tr('Stopped'), 11.5, t.warn).flex_none()
    return status === 'ok' ? icon('check', 12).text_color(t.add) : icon('x', 12).text_color(t.del)
  }

  /** ctx: { cwd, on } of the chat, for paths and for opening files. */
  tool(t, x, ctx) {
    const b = x.body ?? {}
    const k = (text) => div().flex_none().font_medium().text_color(t.foreground).child(text)
    const code = (text) => div().min_w(0).truncate().text_color(t.fg2).child(text || ' ')
    const grow = div().flex_1()
    const dim = (text) => div().flex_none().text_color(t.dim).child(text)
    const error = () => (b.error ? mono(t, b.error, 11.5, t.del).whitespace_normal() : null)
    if (b.kind === 'command') {
      const exit = typeof b.exit === 'number' ? tr('exit {code}', { code: b.exit }) : null
      const badge = exit ? (b.exit ? this.badge(t, exit) : dim(exit)) : null
      return this.fold(t, x.id, [k(tr('Command')), code(b.cmd), grow, badge, this.mark(t, x.status)].filter(Boolean),
        () => outBox(t, `out-${x.id}`)
          .when(Boolean(b.earlier), (el) => el.child(div().text_color(t.dim).child(tr('… {n} earlier lines', { n: b.earlier }))))
          .child(h_flex().w_full().items_start().child(div().flex_none().text_color(t.dim).child('$ ')).child(div().flex_1().min_w(0).child(b.cmd)))
          .when(x.status === 'running', (el) => el.child('…'))
          .when(Boolean(b.output), (el) => el.child(selectable(`out-text-${x.id}`, b.output)))
          .when(x.status === 'unknown', (el) => el.child(div().text_color(t.warn).child(tr('This command may still be running. Check before retrying.')))))
    }
    const link = (path) => h_flex().id(`open-${x.id}`).min_w(0).cursor_pointer().text_color(t.fg2)
      .hover((s) => s.text_color(t.accent))
      .tooltip(tr('Open in a tab'))
      .on_click((_e, cx) => {
        cx.stop_propagation()
        if (path) openFileTab(path, ctx.on ?? null, ctx.cwd)
      })
      .child(div().min_w(0).truncate().child(shownPath(path, ctx) || ' '))
    if (b.kind === 'edit') {
      return this.fold(t, x.id, [
        k(x.status === 'ok' ? tr('Edited') : tr('Edit')), link(b.path),
        div().flex_none().text_color(t.add).child(`+${b.add ?? 0}`), div().flex_none().text_color(t.del).child(`−${b.del ?? 0}`),
        grow, this.mark(t, x.status),
      ], b.diff || b.error ? () => v_flex().w_full().gap(6)
        .when(Boolean(b.diff), (el) => el.child(this.diff(t, x.id, b)))
        .when(Boolean(b.error), (el) => el.child(error())) : null)
    }
    if (b.kind === 'read') {
      const path = link(b.path)
      const lines = typeof b.lines === 'number' ? dim(b.lines === 1 ? tr('1 line') : tr('{n} lines', { n: b.lines })) : null
      return this.fold(t, x.id, [k(tr('Read')), path, lines, grow, this.mark(t, x.status)].filter(Boolean), b.error ? error : null)
    }
    if (b.kind === 'search') {
      const n = hitCount(b.hits) + (b.more ?? 0)
      const hits = x.status === 'ok' ? dim(n === 1 ? tr('1 hit') : tr('{n} hits', { n })) : null
      return this.fold(t, x.id, [k(tr('Searched')), code(b.pattern), hits, grow, this.mark(t, x.status)].filter(Boolean),
        b.hits || b.error ? () => (b.hits
          ? outBox(t, `out-${x.id}`).child(selectable(`hits-${x.id}`, b.hits))
            .when(Boolean(b.more), (el) => el.child(div().text_color(t.dim).child(tr('… {n} more', { n: b.more }))))
          : error()) : null)
    }
    return this.fold(t, x.id, [k(b.name ?? tr('Tool')), code(b.summary), grow, this.mark(t, x.status)],
      b.output ? () => outBox(t, `out-${x.id}`).child(div().whitespace_normal().child(b.output))
        .when(Boolean(b.more), (el) => el.child(div().text_color(t.dim).child(tr('… {n} more', { n: b.more })))) : null)
  }

  /** A small red label on a line: a failed command's exit code, how many steps of a group failed. */
  badge(t, text) {
    return div().flex_none().px(5).py(1).rounded(4).text_size(10.5).text_color(t.del).bg(`${t.del}1f`).child(text)
  }

  /** The steps a group folds away, one under the other along a rule; each still opens on its own. */
  steps(t, items, draw) {
    return v_flex().w_full().gap(1).pl(8).border_l_1().border_color(t.line2).children(items.map(draw))
  }

  /**
   * A Process Group: a run of thinking and tool calls as one line that says what it did, shut until
   * opened. While a step runs, the line says what it is doing now; failed steps are counted on it.
   */
  processGroup(t, items, ctx) {
    const live = liveStep(items)
    const failed = failedCount(items)
    const id = `group-${items[0].id}`
    return this.fold(t, id, [
      div().flex_initial().min_w(0).truncate().text_color(t.fg2).child(summaryText(items)),
      live ? div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${stepText(live, ctx)}`) : div().flex_1(),
      failed ? this.badge(t, tr('{n} failed', { n: failed })) : null,
      live ? spinner(t, 11) : null,
    ].filter(Boolean), () => this.steps(t, items, (x) => (x.t === 'thinking' ? this.thinking(t, x) : this.tool(t, x, ctx))), { inset: 10 })
  }

  /** A run of edits as one line: the files and lines they changed, shut until opened; each edit opens its diff. */
  editGroup(t, items, ctx) {
    const totals = editTotals(items)
    return this.fold(t, `edits-${items[0].id}`, [
      div().flex_none().font_medium().text_color(t.foreground).child(tr('Edited')),
      div().flex_none().text_color(t.fg2).child(totals.files === 1 ? tr('1 file') : tr('{n} files', { n: totals.files })),
      div().flex_none().text_color(t.add).child(`+${totals.add}`), div().flex_none().text_color(t.del).child(`−${totals.del}`),
      div().flex_1(),
      totals.failed ? this.badge(t, tr('{n} failed', { n: totals.failed })) : null,
      totals.running ? spinner(t, 11) : totals.failed ? null : icon('check', 12).text_color(t.add),
    ].filter(Boolean), () => this.steps(t, items, (x) => this.tool(t, x, ctx)), { inset: 10 })
  }

  /** An edit's diff, one row per line with its old and new numbers, as Deck's Git page draws one. */
  diff(t, id, b) {
    const rows = diffRows(b.diff)
    const num = (v, color) => div().w(36).flex_none().pr(8).text_right().text_color(color).child(v === undefined ? '' : String(v))
    const row = (r) => {
      if (r.t === 'hunk') return div().w_full().min_h(DIFF_ROW).px(12).flex().items_center().bg(`${t.done}12`).text_color(t.ansi12).truncate().child(r.s)
      const color = r.t === 'add' ? t.add : r.t === 'del' ? t.del : t.fg2
      return h_flex().w_full().min_h(DIFF_ROW).items_start()
        .bg(r.t === 'add' ? `${t.add}1a` : r.t === 'del' ? `${t.del}1a` : '#00000000')
        .child(num(r.o, r.t === 'del' ? `${t.del}99` : t.dim))
        .child(num(r.n, r.t === 'add' ? `${t.add}99` : t.dim))
        .child(div().w(16).flex_none().text_center().text_color(r.t === 'ctx' ? t.dim : color).child(r.t === 'add' ? '+' : r.t === 'del' ? '−' : ''))
        .child(div().flex_1().min_w(0).pr(12).whitespace_normal().text_color(color).child(r.s.replace(/\t/g, '    ') || ' '))
    }
    return v_flex().id(`diff-${id}`).w_full().max_h(320).overflow_y_scroll().py(4).rounded(7).border_1().border_color(t.border).bg(t.well)
      .font_family(MONO).text_size(12).line_height(`${DIFF_ROW}px`)
      .children(rows.map(row))
      .when(Boolean(b.more), (el) => el.child(div().px(12).text_color(t.dim).child(tr('… {n} more lines', { n: b.more }))))
  }

  // ---- todo list and plan

  card(t, head, body) {
    return v_flex().w_full().px(12).py(10).rounded(10).border_1().border_color(t.line2).bg(t.panel2)
      .child(h_flex().mb(8).gap(8).items_center().child(head))
      .child(body)
  }

  todo(t, x) {
    const done = x.todos.filter((d) => d.state === 'done').length
    const row = (d) => {
      const box = div().size(14).flex_none().rounded(4).border_1().flex().items_center().justify_center()
      return h_flex().w_full().gap(9).py(3).items_center().text_size(13)
        .child(d.state === 'done' ? box.bg(t.accent).border_color(t.accent).child(icon('check', 10).text_color(t.accent_foreground))
          : d.state === 'doing' ? box.border_color(t.accent).child(spinner(t, 8))
            : box.border_color(t.line2))
        .child(div().flex_1().min_w(0)
          .text_color(d.state === 'done' ? t.muted : d.state === 'doing' ? t.foreground : t.fg2)
          .when(d.state === 'done', (el) => el.line_through())
          .child(d.text))
    }
    return this.card(t, label(t, `${tr('Todo')} · ${done}/${x.todos.length}`), v_flex().w_full().children(x.todos.map(row)))
  }

  plan(t, x, cx) {
    return this.card(t, label(t, tr('Plan')), div().w_full().text_size(13).text_color(t.foreground).child(this.markdown(t, `chat-plan-${x.id}`, x.md, false, cx)))
  }
}
