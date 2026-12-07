// The Files page: a lazy tree of the focused terminal's folder (or one picked), git marks,
// a filter, keyboard moves, a context menu for paths, and a preview below (or in a tab of its own).
// Another machine's files and folders download to this computer.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Input, ScrollHandle } from 'gpui-base'
import { exec, watchFolder, home, shared, openOverlay, settings, window, checking, notify } from 'herdr'
import { palette, MONO, icon, iconButton, mono, machineTag, load, save, tr, Field } from './ui.js'
import { Preview, openFileTab } from './preview.js'
import { here, pickedRoot, pickRoot, activePanel } from './nav.js'
import { DOWNLOAD_SH } from './lib/download.js'
import { parseStatusZ } from './lib/gitparse.js'
import { basename, parentDir, joinPath, relative, tildify, fileBadge, natural, pathCrumbs, foldCrumbs } from './lib/format.js'

const PER_FOLDER = 2000
const LIST_SH = [
  'n=0',
  'for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do',
  '  [ -e "$p" ] || [ -L "$p" ] || continue',
  '  name=${p##*/}',
  '  [ "$name" = .git ] && continue',
  '  if [ -L "$p" ]; then if [ -d "$p" ]; then k=D; else k=F; fi',
  '  elif [ -d "$p" ]; then k=d; else k=f; fi',
  "  printf '%s\\0%s\\0' \"$k\" \"$name\"",
  `  n=$((n+1)); [ "$n" -ge ${PER_FOLDER} ] && break`,
  'done',
  'test -d "$1"',
].join('\n')

async function list(dir, on) {
  const r = await exec('sh', ['-c', LIST_SH, 'deck', dir], { on })
  if (r.code !== 0) throw new Error(r.stderr.trim() || tr('Cannot list this folder'))
  const f = r.stdout.split('\0')
  const out = []
  for (let i = 0; i + 1 < f.length; i += 2) {
    const k = f[i]
    const name = f[i + 1]
    out.push({ name, path: joinPath(dir, name), dir: k === 'd' || k === 'D', link: k === 'D' || k === 'F', hidden: name.startsWith('.') })
  }
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || natural(a.name, b.name))
}

export class Files {
  constructor(cx) {
    this.dirs = new Map()
    this.expanded = new Set(load('files.expanded', []))
    this.showHidden = load('files.hidden', false)
    this.previewH = load('files.previewH', 360)
    this.sel = null
    this.filter = ''
    this.marks = { files: new Map(), dirs: new Set() }
    this.git = null
    this.preview = new Preview()
    this.homes = {}
    this.scroll = ScrollHandle.new()
    this.keys = cx.focus_handle()
    this.filterInput = new Field('Filter loaded files…').on('change', (_e, cx) => { this.filter = this.filterInput.value(); cx.notify() })
    this.pathInput = new Field('A folder, ~ for home')
      .on('submit', (_e, cx) => this.submitPath(cx))
      .on('blur', (_e, cx) => { this.editing = false; cx.notify() })
    this.cmdAt = shared('deck.files.cmd')?.at ?? 0
    this.requestAt = shared('deck.files.request')?.at ?? 0
    if (checking()) return
    cx.timer.every(10_000, (cx) => {
      // Another machine can't be watched: look again while shown.
      if (this.on && window()?.visible !== false) this.refresh(cx)
    })
  }

  close() {
    this.watch?.cancel()
    this.preview.close()
    this.filterInput.release()
    this.pathInput.release()
  }

  // ---- where

  sync(cx) {
    const h = here()
    const root = pickedRoot(h.space) ?? h.cwd
    const key = JSON.stringify([h.on, root])
    if (key === this.key) return
    this.key = key
    this.root = root
    this.on = h.on
    this.space = h.space
    this.dirs = new Map()
    this.sel = null
    this.git = null
    this.marks = { files: new Map(), dirs: new Set() }
    if (h.on && !(h.on in this.homes)) {
      // Another machine's home, for its path from ~.
      this.homes[h.on] = null
      cx.spawn(async (cx) => {
        const r = await exec('sh', ['-c', 'cd && pwd'], { on: h.on }).catch(() => null)
        if (r?.code === 0) { this.homes[h.on] = r.stdout.trim(); cx.notify() }
      })
    }
    if (!root) return
    this.load(root, cx)
    for (const d of this.expanded) if (d.startsWith(root + '/')) this.load(d, cx)
    this.loadGit(cx)
    this.startWatch(cx)
  }

  goRoot(path, cx) {
    pickRoot(this.space, path)
    this.filter = ''
    this.filterInput.set_value('')
    this.sync(cx)
    cx.notify()
  }

  follow(cx) {
    pickRoot(this.space, null)
    this.sync(cx)
    cx.notify()
  }

  submitPath(cx) {
    const raw = this.pathInput.value().trim()
    const p = (raw.replace(/^~(?=\/|$)/, this.on ? '~' : home()).replace(/\/+$/, '') || '/')
    const key = this.key
    cx.spawn(async (cx) => {
      const r = await exec('sh', ['-c', 'cd "$1" 2>/dev/null && pwd', 'deck', p.startsWith('~') ? p.replace(/^~/, '$HOME') : p], { on: this.on }).catch(() => null)
      if (this.key !== key) return
      if (r?.code === 0 && r.stdout.trim()) {
        this.editing = false
        this.goRoot(r.stdout.trim(), cx)
      } else {
        this.pathError = tr("Can't open {path}", { path: p })
        cx.notify()
      }
    })
  }

  startWatch(cx) {
    this.watch?.cancel()
    this.watch = null
    if (this.on || !this.root) return
    const key = this.key
    cx.spawn(async (cx) => {
      try {
        while (this.key === key) {
          const w = (this.watch = watchFolder(this.root))
          const changed = await w
          if (this.key !== key || !changed.length) continue
          await cx.sleep(300)
          this.refresh(cx)
        }
      } catch {
        // Too many folders watched: the timer still refreshes remote ones; local ones on demand.
      }
    })
  }

  // ---- data

  load(dir, cx, force = false) {
    if (!force && this.dirs.has(dir) && this.dirs.get(dir) !== 'error') return
    if (!this.dirs.has(dir)) this.dirs.set(dir, 'loading')
    const key = this.key
    cx.spawn(async (cx) => {
      try {
        const entries = await list(dir, this.on)
        if (this.key === key) this.dirs.set(dir, entries)
      } catch (e) {
        if (this.key === key) this.dirs.set(dir, { error: String(e?.message ?? e) })
      }
      cx.notify()
    })
  }

  loadGit(cx) {
    const key = this.key
    const root = this.root
    cx.spawn(async (cx) => {
      const top = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: root, on: this.on }).catch(() => null)
      if (this.key !== key) return
      if (top?.code !== 0) {
        this.git = { repo: false }
        this.marks = { files: new Map(), dirs: new Set() }
        return cx.notify()
      }
      const repo = top.stdout.trim()
      const [st, br] = await Promise.all([
        exec('git', ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: repo, on: this.on }),
        exec('git', ['branch', '--show-current'], { cwd: repo, on: this.on }),
      ]).catch(() => [null, null])
      if (this.key !== key) return
      const files = new Map()
      const dirs = new Set()
      for (const f of st?.code === 0 ? parseStatusZ(st.stdout).slice(0, 10_000) : []) {
        const abs = joinPath(repo, f.path)
        files.set(abs, f.x === '?' ? 'U' : f.y !== ' ' ? f.y : f.x)
        for (let d = parentDir(abs); d.length > repo.length; d = parentDir(d)) dirs.add(d)
      }
      this.git = { repo: true, root: repo, branch: br?.stdout.trim() || 'HEAD' }
      this.marks = { files, dirs }
      cx.notify()
    })
  }

  refresh(cx) {
    if (!this.root) return
    this.load(this.root, cx, true)
    for (const d of this.expanded) if (d.startsWith(this.root + '/') && this.dirs.has(d)) this.load(d, cx, true)
    this.loadGit(cx)
  }

  toggle(path, cx, want) {
    const open = this.expanded.has(path)
    if ((want ?? !open) === open) return
    if (open) for (const d of [...this.expanded]) { if (d === path || d.startsWith(path + '/')) this.expanded.delete(d) }
    else {
      this.expanded.add(path)
      this.load(path, cx)
    }
    save('files.expanded', [...this.expanded].slice(-300))
    cx.notify()
  }

  openFile(path, cx) {
    this.sel = path
    this.preview.open(cx, path, this.on)
  }

  /** A path asked for elsewhere (Git's Open in Files): show its folder and open it. */
  reveal(path, on, cx) {
    if ((on ?? null) !== (this.on ?? null)) {
      return this.say(tr('{name} is on {there}; Files shows {here}', { name: basename(path), there: on ?? tr('this computer'), here: this.on ?? tr('this computer') }), cx)
    }
    if (!this.root || !path.startsWith(this.root + '/')) this.goRoot(parentDir(path), cx)
    for (let d = parentDir(path); d.length > this.root.length; d = parentDir(d)) {
      this.expanded.add(d)
      this.load(d, cx)
    }
    this.openFile(path, cx)
  }

  rows() {
    const q = this.filter.trim().toLowerCase()
    const walk = (dir, depth) => {
      const st = this.dirs.get(dir)
      if (!Array.isArray(st)) return []
      const out = []
      for (const e of st) {
        if (!this.showHidden && e.hidden) continue
        const open = this.expanded.has(e.path)
        const kids = e.dir && (open || q) ? walk(e.path, depth + 1) : []
        if (q && !e.name.toLowerCase().includes(q) && !kids.length) continue
        out.push({ e, depth, open: open || Boolean(q && kids.length) })
        if (e.dir && (open || (q && kids.length))) out.push(...kids)
      }
      return out
    }
    return this.root ? walk(this.root, 0) : []
  }

  // ---- actions

  copy(text, cx) {
    cx.write_to_clipboard(text)
    this.say(tr('Copied {text}', { text }), cx)
  }

  say(text, cx) {
    this.toast = text
    this.toastAt = Date.now()
    cx.timer.after(2100, (cx) => cx.notify())
    cx.notify()
  }

  /** Finder for this machine's paths; another machine's download to this computer instead. */
  machineItems(path, dir) {
    return this.on
      ? [{ label: tr('Download'), icon: 'download', do: { shared: 'deck.files.cmd', value: { op: 'download', path, dir, on: this.on } } }]
      : [{ label: tr('Reveal in Finder'), icon: 'reveal', do: { reveal: path } }]
  }

  menu(e) {
    const rel = relative(this.root, e.path)
    const items = [
      { header: e.dir ? `${e.name}/` : e.name },
      ...(e.dir ? [] : [{ label: tr('Open preview'), icon: 'open', shortcut: '⏎', do: { shared: 'deck.files.cmd', value: { op: 'open', path: e.path } } }, { sep: true }]),
      { label: tr('Copy path'), icon: 'copy', shortcut: '⌘C', do: { copy: e.path } },
      { label: tr('Copy relative path'), icon: 'copy', shortcut: '⌥⌘C', do: { copy: rel } },
      { label: tr('Copy name'), icon: 'copy', do: { copy: e.name } },
      { sep: true },
      ...(e.dir ? [{ label: tr('Open terminal here'), icon: 'terminal', do: { run: 'tab.new', args: { folder: e.path } } }] : []),
      ...this.machineItems(e.path, e.dir),
    ]
    this.openMenu(items)
  }

  rootMenu() {
    this.openMenu([
      { header: `${basename(this.root)}/` },
      { label: tr('Copy folder path'), icon: 'copy', do: { copy: this.root } },
      { label: tr('Open terminal here'), icon: 'terminal', do: { run: 'tab.new', args: { folder: this.root } } },
      ...this.machineItems(this.root, true),
      { label: tr('Refresh'), icon: 'refresh', do: { shared: 'deck.files.cmd', value: { op: 'refresh' } } },
    ])
  }

  openMenu(items) {
    const h = items.reduce((n, i) => n + (i.sep ? 9 : i.header ? 24 : 28), 12)
    openOverlay({ mod: 'deck', kind: 'popup', width: 250, height: h, props: { menu: 'items', items } })
  }

  /** Copies `path` from machine `on` to this computer's Downloads. The menu hands it here: its popup closes first. */
  download(path, dir, on, cx) {
    const name = `${basename(path)}${dir ? '/' : ''}`
    this.say(tr('Downloading {name}…', { name }), cx)
    cx.spawn(async () => {
      const r = await exec('sh', ['-c', DOWNLOAD_SH, 'deck', on, path, dir ? '1' : '0', `${home()}/Downloads`], { timeout: 620_000 })
        .catch((e) => ({ code: 1, stdout: '', stderr: String(e?.message ?? e) }))
      if (r.code === 0) {
        notify({ title: tr('Downloaded {name}', { name }), body: tildify(r.stdout.trim(), home()), level: 'success', timeout: 4000 })
      } else {
        const why = r.stderr.trim().split('\n').pop() || tr('Copying from {machine} failed.', { machine: on })
        notify({ title: tr("Couldn't download {name}", { name }), body: why, level: 'error' })
      }
    })
  }

  /** Moves the preview to a tab of its own in the work area (the file's tab, when one is open). */
  openInTab(path, cx) {
    openFileTab(path, this.on, this.root)
    this.preview.close()
    cx.notify()
  }

  /**
   * render() picks up commands from other parts and carries them out from a timer right after it:
   * they redraw, which render() may not do, and work started from a task's `cx` ends with that task.
   */
  handleShared(cx) {
    const cmd = shared('deck.files.cmd')
    if (cmd?.at > this.cmdAt) {
      this.cmdAt = cmd.at
      cx.timer.after(0, (cx) => {
        if (cmd.op === 'open') this.openFile(cmd.path, cx)
        else if (cmd.op === 'root') this.goRoot(cmd.path, cx)
        else if (cmd.op === 'refresh') this.refresh(cx)
        else if (cmd.op === 'download') this.download(cmd.path, cmd.dir, cmd.on, cx)
      })
    }
    const req = shared('deck.files.request')
    if (req?.at > this.requestAt) {
      this.requestAt = req.at
      cx.timer.after(0, (cx) => this.reveal(req.path, req.on, cx))
    }
  }

  onKey(e, rows, cx) {
    const i = rows.findIndex((r) => r.e.path === this.sel)
    const cur = rows[i]
    const mod = e.modifiers.platform || e.modifiers.control
    const move = (n) => {
      const r = rows[n]
      if (!r) return
      this.sel = r.e.path
      if (!r.e.dir && this.preview.path) this.preview.open(cx, r.e.path, this.on)
      this.scroll.scroll_to_item(n)
    }
    if (e.key === 'down') move(i < 0 ? 0 : Math.min(rows.length - 1, i + 1))
    else if (e.key === 'up') move(Math.max(0, i - 1))
    else if (!cur) return
    else if (e.key === 'right' && cur.e.dir) {
      if (!this.expanded.has(cur.e.path)) this.toggle(cur.e.path, cx, true)
      else if (rows[i + 1]?.depth > cur.depth) move(i + 1)
    } else if (e.key === 'left') {
      if (cur.e.dir && this.expanded.has(cur.e.path)) this.toggle(cur.e.path, cx, false)
      else {
        const up = rows.findIndex((r) => r.e.path === parentDir(cur.e.path))
        if (up >= 0) move(up)
      }
    } else if (e.key === 'enter') cur.e.dir ? this.toggle(cur.e.path, cx) : this.openFile(cur.e.path, cx)
    else if (e.key === 'c' && mod) this.copy(e.modifiers.alt ? relative(this.root, cur.e.path) : cur.e.path, cx)
    else if (e.key === 'escape' && this.preview.path) this.preview.close()
    else return
    cx.stop_propagation()
    cx.notify()
  }

  // ---- view

  toolbar(t, cx) {
    const root = this.root ?? '/'
    const homeDir = this.on ? this.homes[this.on] : home()
    const following = pickedRoot(this.space) === null
    // The crumbs are mono: each character is 0.6em wide, so what fits is known before drawing.
    const ch = 11.5 * 0.6
    const fixed = 8 + (this.on ? [...this.on].length * 10.5 * 0.6 + 33 : 0)
    // No "/" after the root crumb.
    const sepBefore = (list, i) => i > 0 && list[i - 1]?.path !== '/'
    const measure = (list) => list.reduce((w, c, i) => w + (i ? 2 : 0) + ([...(c?.text ?? '…')].length * ch + 6)
      + (sepBefore(list, i) ? ch + 2 : 0), fixed)
    const { shown, hidden, tight } = foldCrumbs(pathCrumbs(root, homeDir), this.crumbsW ?? Infinity, measure)
    const crumbs = this.editing
      ? div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent).bg(t.panel2)
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .child(Input.new(this.pathInput.state()).h_full().font_family(MONO).text_size(11.5).text_color(t.foreground))
      : h_flex().id('crumbs').flex_1().min_w(0).h(28).px(4).gap(2).items_center().rounded(6).overflow_hidden()
        .font_family(MONO).text_size(11.5).text_color(t.muted).cursor_text().hover((s) => s.bg(t.panel2))
        .tooltip(`${tildify(root, homeDir)}\n${tr('Click to type a path')}`)
        .on_size_change((size, cx) => {
          const w = size.width / (settings().zoom ?? 1)
          if (w !== this.crumbsW) { this.crumbsW = w; cx.notify() }
        })
        .on_click((_e, cx) => {
          this.editing = true
          this.pathError = null
          this.pathInput.set_value(tildify(this.root ?? '', homeDir))
          this.pathInput.focus()
          cx.notify()
        })
        .when(Boolean(this.on), (el) => el.child(machineTag(t, this.on).mr(4)))
        .children(shown.flatMap((c, i) => {
          const last = i === shown.length - 1
          const crumb = c
            ? this.crumb(t, `crumb-${c.path}`, c.text, last, tight && last, (cx) => this.goRoot(c.path, cx))
            : this.crumb(t, 'crumb-more', '…', false, false, () => this.openMenu(hidden.map((h) => ({ label: h.text, icon: 'folder', do: { shared: 'deck.files.cmd', value: { op: 'root', path: h.path } } }))))
              .tooltip(hidden.map((h) => h.text).join('/'))
          return [...(sepBefore(shown, i) ? [div().flex_none().text_color(t.dim).child('/')] : []), crumb]
        }))
    return h_flex().h(40).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
      .child(iconButton(t, 'f-up', 'up', tr('Parent folder'), (_e, cx) => this.root && this.root !== '/' && this.goRoot(parentDir(this.root), cx)))
      .child(crumbs)
      .child(iconButton(t, 'f-follow', 'terminal', following ? tr('Following the terminal’s folder') : tr('Follow the terminal’s folder'), (_e, cx) => this.follow(cx), { on: following }))
      .child(iconButton(t, 'f-hidden', this.showHidden ? 'eye' : 'eye-off', this.showHidden ? tr('Hide dotfiles') : tr('Show dotfiles'),
        (_e, cx) => { this.showHidden = !this.showHidden; save('files.hidden', this.showHidden); cx.notify() }, { on: this.showHidden }))
      .child(iconButton(t, 'f-refresh', 'refresh', tr('Refresh'), (_e, cx) => this.refresh(cx)))
  }

  /** `shrink`: the current folder's name, truncating once nothing is left to fold. */
  crumb(t, id, text, last, shrink, onPick) {
    return div().id(id).px(3).py(4).rounded(4).cursor_pointer()
      .when(shrink, (el) => el.min_w(0).truncate()).when(!shrink, (el) => el.flex_none())
      .text_color(last ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onPick(cx) })
      .child(text)
  }

  row(t, { e, depth, open }, cx) {
    const mark = this.marks.files.get(e.path)
    const badge = fileBadge(e.name, t.light)
    const markColor = mark === 'M' ? t.warn : mark === 'A' || mark === 'U' ? t.add : mark === 'D' ? t.del : mark === 'R' ? t.done : t.muted
    const st = e.dir ? this.dirs.get(e.path) : null
    const sel = this.sel === e.path
    return h_flex().id(`f-${e.path}`).h(24).flex_none().pl(8 + depth * 14).pr(10).gap(6).items_center()
      .bg(sel ? t.selected : '#00000000').hover((s) => s.bg(sel ? t.selected : t.hover))
      .when(sel && this.keys.is_focused(), (el) => el.border_l(2).border_color(t.accent))
      .on_click((ev, cx) => {
        this.keys.focus()
        this.sel = e.path
        if (e.dir && ev.click_count === 2) this.goRoot(e.path, cx)
        else if (e.dir) this.toggle(e.path, cx)
        else this.openFile(e.path, cx)
        cx.notify()
      })
      .on_mouse_down('right', (_ev, cx) => { cx.stop_propagation(); this.sel = e.path; this.menu(e); cx.notify() })
      .child(e.dir ? icon(open ? 'chevron-down' : 'chevron', 12).text_color(t.dim) : div().w(12).flex_none())
      .child(e.dir
        ? icon(open ? 'folder-open' : 'folder', 14).text_color(t.muted)
        : div().w(18).flex_none().font_family(MONO).text_size(8.5).font_bold().text_center().text_color(badge.color).child(badge.label))
      .child(div().min_w(0).truncate().text_size(12.5)
        .text_color(mark === 'M' ? t.warn : mark === 'A' || mark === 'U' ? t.add : mark === 'D' ? t.del : e.hidden ? t.dim : t.fg2)
        .when(mark === 'D', (el) => el.line_through())
        .child(e.name))
      .when(e.link, (el) => el.child(mono(t, '↪', 10)))
      .when(st === 'loading', (el) => el.child(mono(t, '…', 11)))
      .child(div().flex_1())
      .when(Boolean(mark), (el) => el.child(div().font_family(MONO).text_size(10.5).font_semibold().text_color(markColor).child(mark)))
      .when(!mark && e.dir && this.marks.dirs.has(e.path), (el) => el.child(div().size(6).rounded_full().bg(t.warn).opacity(0.8)))
  }

  render(cx) {
    this.sync(cx)
    this.handleShared(cx)
    this.filterInput.sync(cx)
    this.pathInput.sync(cx)
    const t = palette()
    const rows = this.rows()
    const rootSt = this.root ? this.dirs.get(this.root) : null
    const zoom = settings().zoom ?? 1
    const toastOn = this.toast && Date.now() - this.toastAt < 2000
    const tree = v_flex().id('f-tree').flex_1().min_h(0).pt(2).pb(10).overflow_y_scrollbar().track_scroll(this.scroll)
      .track_focus(this.keys).on_key_down((e, cx) => this.onKey(e, rows, cx))
      .on_mouse_down('right', (_e, cx) => this.root && this.rootMenu())
      .children(rows.map((r) => this.row(t, r, cx)))
      .when(!this.root, (el) => el.child(div().p(20).child(mono(t, tr('No folder: focus a terminal.'), 12))))
      .when(rootSt === 'loading', (el) => el.child(div().p(20).child(mono(t, tr('Loading…'), 12))))
      .when(Boolean(rootSt?.error), (el) => el.child(div().p(20).child(mono(t, rootSt.error, 12, t.del))))
      .when(Array.isArray(rootSt) && !rows.length, (el) => el.child(div().p(20).child(mono(t, this.filter ? tr('No loaded file matches.') : tr('Empty folder.'), 12))))
    return v_flex().id('deck-files').size_full().min_h(0).bg(t.chrome).text_color(t.foreground).relative()
      .on_size_change((size, cx) => { this.height = size.height / zoom; cx.notify() })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return
        if (e.pressed_button !== 'left') { this.drag = null; return }
        const max = Math.max(140, (this.height ?? 800) - 180)
        this.previewH = Math.max(140, Math.min(max, this.drag.h - (e.position.y - this.drag.y) / zoom))
        cx.notify()
      })
      .on_window_mouse_up('left', () => { if (this.drag) { this.drag = null; save('files.previewH', this.previewH) } })
      .child(this.toolbar(t, cx))
      .when(Boolean(this.pathError) && this.editing, (el) => el.child(div().px(12).py(4).child(mono(t, this.pathError, 11, t.del))))
      .child(h_flex().h(28).flex_none().mx(8).my(6).px(8).gap(6).items_center().rounded(6).border_1().border_color(t.line2).bg(t.panel2)
        .child(icon('search', 13).text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().on_mouse_down('left', (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.filterInput.state()).h_full().text_size(12).text_color(t.foreground)))
        .when(Boolean(this.filter), (el) => el.child(iconButton(t, 'f-clear', 'x', tr('Clear'), (_e, cx) => { this.filter = ''; this.filterInput.set_value(''); cx.notify() }, { size: 18, glyph: 11 })))
        .when(Boolean(this.git?.repo), (el) => el.child(h_flex().id('f-branch').h(20).px(7).gap(5).flex_none().items_center().rounded(6).border_1().border_color(t.line2).bg(t.raised)
          .font_family(MONO).text_size(11).text_color(t.fg2).tooltip(this.git.root)
          .child(icon('branch', 11).text_color(t.accent)).child(div().max_w(120).truncate().child(this.git.branch)))))
      .child(tree)
      .when(Boolean(this.preview.path), (el) => el
        .child(div().id('f-split').h(5).flex_none().cursor_row_resize().border_t(1).border_color(t.border)
          .hover((s) => s.border_color(t.accent))
          .on_mouse_down('left', (e, cx) => { cx.stop_propagation(); this.drag = { y: e.position.y, h: this.previewH } }))
        .child(div().h(this.previewH).flex_none().min_h(0)
          .child(this.preview.render(cx, {
            root: this.root,
            onExpand: (cx) => this.openInTab(this.preview.path, cx),
            onClose: (cx) => { this.preview.close(); cx.notify() },
            onOpen: (p, cx) => this.reveal(p, this.on, cx),
            onCopy: (p, cx) => this.copy(p, cx),
            // A previewed page's browser stops streaming frames while Files is off screen.
            shown: () => activePanel() === 'files',
          }))))
      .when(Boolean(toastOn), (el) => el.child(div().absolute().bottom(14).left(0).right(0).flex().justify_center()
        .child(div().max_w(360).truncate().px(12).py(8).rounded(8).bg(t.foreground).text_color(t.canvas).font_family(MONO).text_size(12).child(this.toast))))
  }
}
