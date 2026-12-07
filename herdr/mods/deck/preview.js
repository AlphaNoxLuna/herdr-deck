// A file's preview: code with line numbers, Markdown rendered or raw, HTML in an embedded
// headless Chromium (CSS and scripts run there) or raw, images and SVG drawn, binaries described.
// Files on another machine are read there. FileTab shows one in a tab of the work area (Files'
// "Open in a tab").
import { div, image } from 'gpui-kit'
import { h_flex, v_flex, Editor, EditorState, TextView } from 'gpui-base'
import { readTextFile, exec, appHome, settings, run, notify, spaces, panes, shared, setShared, checking } from 'herdr'
import { palette, MONO, iconButton, seg, mono, emptyBox, tr } from './ui.js'
import { selectTab } from './nav.js'
import { BrowserTab } from './browser.js'
import { fileUrl } from './lib/browser.js'
import { basename, parentDir, relative, fileKind, langOf, bytes, extname } from './lib/format.js'

const MAX_TEXT = 400_000
// Travels back as base64 in one argument: keep it well under ARG_MAX (1 MiB on macOS).
const MAX_REMOTE_IMAGE = 384 * 1024

const themeKey = (t) => `${t.background}:${t.accent}`

function syntax(t) {
  return {
    keyword: t.ansi5, string: t.ansi10, comment: t.dim, function: t.ansi4, type: t.ansi11, number: t.ansi3,
    constant: t.ansi3, boolean: t.ansi3, variable: t.foreground, operator: t.muted, punctuation: t.muted, 'string.escape': t.ansi14,
    heading: t.foreground, strong: t.foreground, emphasis: t.fg2, code: t.ansi10, quote: t.muted, list: t.accent, link: t.accent,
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
    this.oldCodes = []
    this.codeThemeKey = null
    this.remakingCode = false
    // An HTML file in "Rendered" mode is drawn by a headless Chromium of its own (see startBrowser).
    this.browser = null
    this.visible = true
    this.gone = false
  }

  release() {
    for (const c of [...this.oldCodes, this.code]) c?.release()
    this.oldCodes = []
    this.code = null
    this.codeThemeKey = null
    this.remakingCode = false
  }

  disposeBrowser() {
    const b = this.browser
    this.browser = null
    b?.close()
  }

  close() {
    this.gone = true
    this.disposeBrowser()
    this.release()
    this.path = null
    this.text = null
  }

  /** Opens a file (absolute; `on`: its machine). */
  open(cx, path, on) {
    if (this.path === path && this.on === on && !this.error) return
    this.release()
    this.disposeBrowser()
    this.gone = false
    Object.assign(this, { path, on, kind: fileKind(path), text: null, size: null, error: null, picture: null, loading: true })
    if (this.kind !== 'markdown' && this.kind !== 'html' && this.kind !== 'svg') this.mode = 'raw'
    else this.mode = 'rendered'
    cx.spawn(async (cx) => {
      try {
        const r = await exec('wc', ['-c', path], { on })
        if (this.path !== path) return
        this.size = Number(r.stdout.trim().split(/\s+/)[0]) || 0
        if (r.code !== 0) throw new Error(r.stderr.trim() || tr('Cannot read this file'))
        if (this.kind === 'image' || this.kind === 'svg') await this.loadPicture(path, on)
        if (this.kind !== 'image' && this.kind !== 'binary') {
          if (this.size > 1024 * 1024) throw new Error(tr('Too large to preview ({size})', { size: bytes(this.size) }))
          const text = await readTextFile(path, { on })
          if (this.path !== path) return
          if (text === null) throw new Error(tr('This file is no longer there'))
          if (text.includes('\0')) this.kind = 'binary'
          else this.setText(text)
        }
        if (this.kind === 'html' && this.mode === 'rendered' && !this.gone) this.startBrowser(cx, path, on)
      } catch (e) {
        if (this.path === path) this.error = String(e?.message ?? e)
      } finally {
        if (this.path === path) this.loading = false
        cx.notify()
      }
    })
    cx.notify()
  }

  /**
   * Draws this HTML file with a headless Chromium of its own: a page's CSS and scripts only mean
   * anything to a real engine. The page is not readable as text, so the browser keeps the file
   * itself (file://), on the machine it lives on. Closing the preview stops it.
   */
  startBrowser(cx, path, on) {
    if (this.browser) return
    const id = `pv-${hash(`${on ?? ''}:${path}`)}-${Date.now().toString(36)}`
    this.browser = new BrowserTab(cx, {
      id,
      on: on ?? null,
      url: fileUrl(path),
      embedded: true,
      shown: () => this.visible !== false && !this.gone,
    })
  }

  makeCode(t) {
    const lang = this.kind === 'markdown' ? 'markdown' : this.kind === 'svg' ? 'xml' : langOf(this.path)
    this.codeThemeKey = themeKey(t)
    this.code = EditorState.new({ language: lang, readonly: true, value: this.text, soft_wrap: this.wrap, font_family: settings().font_family, syntax: syntax(t) })
  }

  setText(text) {
    this.text = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + `\n${tr('… (truncated)')}` : text
    this.makeCode(palette())
  }

  /** Rebuilds the readonly EditorState outside render() when dark/light theme or accent changes. */
  syncCode(cx, t) {
    if (checking() || !this.code || this.text === null || this.remakingCode) return
    if (this.codeThemeKey === themeKey(t)) return
    this.remakingCode = true
    const path = this.path
    cx.spawn(async (cx) => {
      this.remakingCode = false
      if (this.path !== path || this.text === null) return
      if (this.code) this.oldCodes.push(this.code)
      this.makeCode(palette())
      cx.notify()
    })
  }

  /** image() draws only from Herdr's folder: copy the picture there first. */
  async loadPicture(path, on) {
    const dir = `${appHome()}/data/deck/preview`
    const name = `${hash(`${on ?? ''}:${path}`)}-${this.size}.${extname(path) || 'img'}`
    const dest = `${dir}/${name}`
    if (!on) {
      const r = await exec('sh', ['-c', 'mkdir -p "$1" && cp "$2" "$3"', 'deck', dir, path, dest])
      if (r.code !== 0) throw new Error(r.stderr.trim() || tr('Cannot copy the picture'))
    } else {
      if (this.size > MAX_REMOTE_IMAGE) throw new Error(tr('Pictures on {machine} preview up to {max} (this one is {size})', { machine: on, max: bytes(MAX_REMOTE_IMAGE), size: bytes(this.size) }))
      // From stdin: macOS base64 takes no file argument (it wants -i), GNU's takes no -i.
      const b = await exec('sh', ['-c', 'base64 < "$1"', 'deck', path], { on })
      if (b.code !== 0) throw new Error(b.stderr.trim() || tr('Cannot read the picture'))
      const r = await exec('sh', ['-c', 'mkdir -p "$1" && printf %s "$2" | base64 -d > "$3"', 'deck', dir, b.stdout.replace(/\s+/g, ''), dest])
      if (r.code !== 0) throw new Error(r.stderr.trim() || tr('Cannot keep the picture'))
    }
    if (this.path === path) this.picture = `data/deck/preview/${name}`
  }

  toggleWrap(cx) {
    this.wrap = !this.wrap
    this.code?.set_soft_wrap(this.wrap)
    cx.notify()
  }

  /** Rendered / Raw. An HTML page needs a browser to render, so leaving Rendered stops it. */
  setMode(cx, mode) {
    if (this.mode === mode) return
    this.mode = mode
    if (mode === 'raw') this.disposeBrowser()
    else if (this.kind === 'html' && this.path && !this.loading && !this.error) this.startBrowser(cx, this.path, this.on)
    cx.notify()
  }

  body(t, cx, onOpen) {
    if (this.error) return emptyBox(t, tr("Can't open this file"), this.error)
    if (this.loading) return div().p(24).child(mono(t, tr('Loading…'), 12))
    const rendered = this.mode === 'rendered'
    if (this.kind === 'image' || (this.kind === 'svg' && rendered)) {
      return div().size_full().flex().items_center().justify_center().p(16).bg(t.canvas)
        .child(this.picture ? image(this.picture).max_w('100%').max_h('100%') : mono(t, tr('No picture'), 12))
    }
    if (this.kind === 'binary') {
      const size = bytes(this.size ?? 0)
      return emptyBox(t, tr('Binary file'), this.on ? tr('{size} · no text preview', { size }) : tr('{size} · no text preview · open it with its app', { size }))
    }
    if (this.kind === 'markdown' && rendered) {
      return v_flex().id('pv-md').size_full().overflow_y_scrollbar().px(22).pt(18).pb(40)
        .child(TextView.markdown(`md-${this.path}`, this.text ?? '').selectable(true)
          .on_link_click((url, cx) => {
            if (/^[a-z][a-z0-9+.-]*:/i.test(url)) cx.open_url(url)
            else if (!url.startsWith('#')) onOpen(resolveFrom(this.path, url.split('#')[0]), cx)
          }))
    }
    if (this.kind === 'html' && rendered) {
      if (!this.browser) return emptyBox(t, tr('Waiting for first frame…'), this.on ? tr('Rendering on {machine}', { machine: this.on }) : tr('Rendering on this computer'))
      return div().id('pv-html').size_full().min_h(0).bg(t.canvas).child(this.browser.render(cx))
    }
    if (!this.code) return div()
    const s = settings()
    return Editor.new(this.code).font_family(s.font_family).text_size(Math.max(11, (s.font_size ?? 13) - 1)).size_full()
  }

  /** `onExpand`: in the side panel, moves the file to a tab; without it (in a tab) the close button closes the tab. */
  render(cx, { root, onExpand, onClose, onOpen, onCopy, shown }) {
    if (!this.path) return div()
    const t = palette()
    this.syncCode(cx, t)
    this.visible = shown ? Boolean(shown()) : true
    const renderable = this.kind === 'markdown' || this.kind === 'html' || this.kind === 'svg'
    const dir = relative(root ?? '', parentDir(this.path))
    const kind = this.kind === 'text' ? langOf(this.path) : { markdown: tr('Markdown'), html: 'HTML', svg: 'SVG', image: tr('image'), binary: tr('binary') }[this.kind] ?? this.kind
    const meta = [dir === '.' ? null : dir, this.size !== null ? bytes(this.size) : null, kind].filter(Boolean).join(' · ')
    const wrapOn = !renderable || this.mode === 'raw'
    const page = this.kind === 'html' && this.mode === 'rendered' && Boolean(this.browser)
    return v_flex().id('preview').size_full().min_h(0).bg(t.surface)
      .child(h_flex().h(36).flex_none().pl(12).pr(6).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().max_w(220).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(basename(this.path)))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.dim).child(meta))
        .when(renderable, (el) => el.child(seg(t, 'pv-mode', [{ value: 'rendered', label: tr('Rendered') }, { value: 'raw', label: tr('Raw') }], this.mode,
          (v, cx) => { this.setMode(cx, v) })))
        .when(page, (el) => el.child(iconButton(t, 'pv-reload', 'refresh', tr('Reload'), (_e, cx) => this.browser?.reloadOrStop(cx))))
        .when(wrapOn && Boolean(this.code), (el) => el.child(iconButton(t, 'pv-wrap', 'wrap', tr('Wrap lines'), (_e, cx) => this.toggleWrap(cx), { on: this.wrap })))
        .child(iconButton(t, 'pv-copy', 'copy', tr('Copy path'), (_e, cx) => onCopy(this.path, cx)))
        .when(Boolean(onExpand), (el) => el.child(iconButton(t, 'pv-tab', 'max', tr('Open in a tab'), (_e, cx) => onExpand(cx))))
        .child(iconButton(t, 'pv-close', 'x', onExpand ? tr('Close preview (Esc)') : tr('Close tab'), (_e, cx) => onClose(cx))))
      .child(div().flex_1().min_h(0).relative().child(this.body(t, cx, onOpen)))
  }
}

// Which file each file tab was opened for, by "space\0tab name": a mod pane isn't told its own tab.
const FILE_TABS = 'deck.fileTabs'

/** Shows a file in a tab of the active space: its tab when one is open, else a new one. */
export function openFileTab(path, on, root) {
  const space = spaces().find((s) => s.active)
  const tabs = space?.tabs ?? []
  const known = shared(FILE_TABS) ?? {}
  const holds = (tab) => panes().some((p) => p.tab === tab.id && p.mod === 'deck')
  const same = (f) => f && f.path === path && (f.on ?? null) === (on ?? null)
  const open = tabs.find((tb) => holds(tb) && same(known[`${space?.id}\0${tb.name}`]))
  if (open) return selectTab(open.id)
  // Another file with this name is open: name the folder too.
  const taken = tabs.some((tb) => tb.name === basename(path) && holds(tb))
  const name = taken ? `${basename(path)} · ${basename(parentDir(path))}` : basename(path)
  setShared(FILE_TABS, Object.fromEntries([...Object.entries(known), [`${space?.id}\0${name}`, { path, on: on ?? null }]].slice(-50)))
  run('tab.new', { name, mod: 'deck', props: { part: 'file', path, on: on ?? null, root } })
}

/** A tab whose only pane shows one file: props { path, on, root }. A linked file opens in a tab of its own. */
export class FileTab {
  constructor(cx, p) {
    this.p = p
    this.preview = new Preview()
    if (p.path) this.preview.open(cx, p.path, p.on ?? null)
  }

  close() {
    this.preview.close()
  }

  render(cx) {
    const t = palette()
    const on = this.p.on ?? null
    if (!this.p.path) return v_flex().size_full().bg(t.surface).child(emptyBox(t, tr('No file')))
    return v_flex().id('deck-file-tab').size_full().min_h(0).bg(t.surface)
      .child(this.preview.render(cx, {
        root: this.p.root,
        // The button is in this tab's pane, so this tab is the one on show.
        onClose: () => run('tab.close'),
        onOpen: (path) => openFileTab(path, on, this.p.root),
        onCopy: (path, cx) => {
          cx.write_to_clipboard(path)
          notify({ title: tr('Copied'), body: path, level: 'success', timeout: 1800 })
        },
      }))
  }
}
