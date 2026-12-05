// A file's preview: code with line numbers, Markdown rendered or raw, HTML rendered (no CSS) or
// raw, images and SVG drawn, binaries described. Files on another machine are read there.
import { div, image } from 'gpui-kit'
import { h_flex, v_flex, Editor, EditorState, TextView } from 'gpui-base'
import { readTextFile, exec, appHome, settings } from 'herdr'
import { palette, MONO, iconButton, seg, mono, emptyBox } from './ui.js'
import { basename, parentDir, relative, fileKind, langOf, bytes, extname } from './lib/format.js'

const MAX_TEXT = 400_000
// Travels back as base64 in one argument: keep it well under ARG_MAX (1 MiB on macOS).
const MAX_REMOTE_IMAGE = 384 * 1024

function syntax(t) {
  return {
    keyword: '#c792ea', string: '#b5e07a', comment: t.dim, function: '#5ab0ff', type: '#e9d35b', number: '#f2a65a',
    constant: '#f2a65a', boolean: '#f2a65a', variable: t.foreground, operator: t.muted, punctuation: t.muted, 'string.escape': '#7fd6e8',
    heading: t.foreground, strong: t.foreground, emphasis: t.fg2, code: '#b5e07a', quote: t.muted, list: t.accent, link: t.accent,
  }
}

function hash(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(16)
}

/** "../a.md" from a file's folder → an absolute path. */
export function resolveFrom(file, rel) {
  const parts = parentDir(file).split('/')
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/') || '/'
}

export class Preview {
  constructor() {
    this.path = null
    this.mode = 'rendered'
    this.wrap = false
  }

  release() {
    this.code?.release()
    this.code = null
  }

  close() {
    this.release()
    this.path = null
    this.text = null
  }

  /** Opens a file (absolute; `on`: its machine). */
  open(cx, path, on) {
    if (this.path === path && this.on === on && !this.error) return
    this.release()
    Object.assign(this, { path, on, kind: fileKind(path), text: null, size: null, error: null, picture: null, loading: true })
    if (this.kind !== 'markdown' && this.kind !== 'html' && this.kind !== 'svg') this.mode = 'raw'
    else this.mode = 'rendered'
    cx.spawn(async (cx) => {
      try {
        const r = await exec('wc', ['-c', path], { on })
        if (this.path !== path) return
        this.size = Number(r.stdout.trim().split(/\s+/)[0]) || 0
        if (r.code !== 0) throw new Error(r.stderr.trim() || 'Cannot read this file')
        if (this.kind === 'image' || this.kind === 'svg') await this.loadPicture(path, on)
        if (this.kind !== 'image' && this.kind !== 'binary') {
          if (this.size > 1024 * 1024) throw new Error(`Too large to preview (${bytes(this.size)})`)
          const text = await readTextFile(path, { on })
          if (this.path !== path) return
          if (text === null) throw new Error('This file is no longer there')
          if (text.includes('\0')) this.kind = 'binary'
          else this.setText(text)
        }
      } catch (e) {
        if (this.path === path) this.error = String(e?.message ?? e)
      } finally {
        if (this.path === path) this.loading = false
        cx.notify()
      }
    })
    cx.notify()
  }

  setText(text) {
    this.text = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '\n… (truncated)' : text
    const lang = this.kind === 'markdown' ? 'markdown' : this.kind === 'svg' ? 'xml' : langOf(this.path)
    this.code = EditorState.new({ language: lang, readonly: true, value: this.text, soft_wrap: this.wrap, font_family: settings().font_family, syntax: syntax(palette()) })
  }

  /** image() draws only from Herdr's folder: copy the picture there first. */
  async loadPicture(path, on) {
    const dir = `${appHome()}/data/deck/preview`
    const name = `${hash(`${on ?? ''}:${path}`)}-${this.size}.${extname(path) || 'img'}`
    const dest = `${dir}/${name}`
    if (!on) {
      const r = await exec('sh', ['-c', 'mkdir -p "$1" && cp "$2" "$3"', 'deck', dir, path, dest])
      if (r.code !== 0) throw new Error(r.stderr.trim() || 'Cannot copy the picture')
    } else {
      if (this.size > MAX_REMOTE_IMAGE) throw new Error(`Pictures on ${on} preview up to ${bytes(MAX_REMOTE_IMAGE)} (this one is ${bytes(this.size)})`)
      // From stdin: macOS base64 takes no file argument (it wants -i), GNU's takes no -i.
      const b = await exec('sh', ['-c', 'base64 < "$1"', 'deck', path], { on })
      if (b.code !== 0) throw new Error(b.stderr.trim() || 'Cannot read the picture')
      const r = await exec('sh', ['-c', 'mkdir -p "$1" && printf %s "$2" | base64 -d > "$3"', 'deck', dir, b.stdout.replace(/\s+/g, ''), dest])
      if (r.code !== 0) throw new Error(r.stderr.trim() || 'Cannot keep the picture')
    }
    if (this.path === path) this.picture = `data/deck/preview/${name}`
  }

  toggleWrap(cx) {
    this.wrap = !this.wrap
    this.code?.set_soft_wrap(this.wrap)
    cx.notify()
  }

  body(t, onOpen) {
    if (this.error) return emptyBox(t, "Can't open this file", this.error)
    if (this.loading) return div().p(24).child(mono(t, 'Loading…', 12))
    const rendered = this.mode === 'rendered'
    if (this.kind === 'image' || (this.kind === 'svg' && rendered)) {
      return div().size_full().flex().items_center().justify_center().p(16).bg(t.canvas)
        .child(this.picture ? image(this.picture).max_w('100%').max_h('100%') : mono(t, 'No picture', 12))
    }
    if (this.kind === 'binary') return emptyBox(t, 'Binary file', `${bytes(this.size ?? 0)} · no text preview${this.on ? '' : ' · open it with its app'}`)
    if (this.kind === 'markdown' && rendered) {
      return v_flex().id('pv-md').size_full().overflow_y_scrollbar().px(22).pt(18).pb(40)
        .child(TextView.markdown(`md-${this.path}`, this.text ?? '').selectable(true)
          .on_link_click((url, cx) => {
            if (/^[a-z][a-z0-9+.-]*:/i.test(url)) cx.open_url(url)
            else if (!url.startsWith('#')) onOpen(resolveFrom(this.path, url.split('#')[0]))
          }))
    }
    if (this.kind === 'html' && rendered) {
      return v_flex().size_full()
        .child(h_flex().px(12).py(6).gap(8).items_center().border_b(1).border_color(t.border).bg(t.panel2)
          .child(mono(t, 'Rendered without CSS or scripts', 11))
          .child(div().flex_1())
          .when(!this.on, (el) => el.child(div().id('pv-browser').px(8).py(3).rounded(5).border_1().border_color(t.line2)
            .font_family(MONO).text_size(11).text_color(t.fg2).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => cx.open_url(`file://${encodeURI(this.path)}`))
            .child('Open in browser'))))
        .child(v_flex().id('pv-html').flex_1().min_h(0).overflow_y_scrollbar().px(22).py(16).bg(t.surface)
          .child(TextView.html(`html-${this.path}`, this.text ?? '').selectable(true).on_link_click((url, cx) => cx.open_url(url))))
    }
    if (!this.code) return div()
    const s = settings()
    return Editor.new(this.code).font_family(s.font_family).text_size(Math.max(11, (s.font_size ?? 13) - 1)).size_full()
  }

  render(cx, { root, maximized, onMax, onClose, onOpen, onCopy }) {
    if (!this.path) return div()
    const t = palette()
    const renderable = this.kind === 'markdown' || this.kind === 'html' || this.kind === 'svg'
    const dir = relative(root ?? '', parentDir(this.path))
    const meta = [dir === '.' ? null : dir, this.size !== null ? bytes(this.size) : null, this.kind === 'text' ? langOf(this.path) : this.kind].filter(Boolean).join(' · ')
    const wrapOn = !renderable || this.mode === 'raw'
    return v_flex().id('preview').size_full().min_h(0).bg(t.surface)
      .child(h_flex().h(36).flex_none().pl(12).pr(6).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().max_w(220).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(basename(this.path)))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.dim).child(meta))
        .when(renderable, (el) => el.child(seg(t, 'pv-mode', [{ value: 'rendered', label: 'Rendered' }, { value: 'raw', label: 'Raw' }], this.mode,
          (v, cx) => { this.mode = v; cx.notify() })))
        .when(wrapOn && Boolean(this.code), (el) => el.child(iconButton(t, 'pv-wrap', 'wrap', 'Wrap lines', (_e, cx) => this.toggleWrap(cx), { on: this.wrap })))
        .child(iconButton(t, 'pv-copy', 'copy', 'Copy path', (_e, cx) => onCopy(this.path, cx)))
        .child(iconButton(t, 'pv-max', maximized ? 'min' : 'max', maximized ? 'Restore' : 'Maximize preview', (_e, cx) => onMax(cx), { on: maximized }))
        .child(iconButton(t, 'pv-close', 'x', 'Close preview (Esc)', (_e, cx) => onClose(cx))))
      .child(div().flex_1().min_h(0).relative().child(this.body(t, onOpen)))
  }
}
