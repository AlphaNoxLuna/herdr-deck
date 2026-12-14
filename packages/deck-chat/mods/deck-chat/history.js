// The history of a session the chat took over: what its CLI session file held before the chat
// started, read a page at a time from the end on the agent's machine (lib/history.js), and kept
// across reloads of the mod, so a reloaded pane shows it at once.
import { exec, checking } from 'herdr'
import { HISTORY_SH, parseHistory, historyEntries, historyItems, PAGE_ITEMS, FIRST_LINES, nextLines } from './lib/history.js'

const KEY = Symbol.for('herdr.deck-chat.history')
const kept = () => (globalThis[KEY] ??= new Map())

export class History {
  /** p: the chat pane's props: { id, kind, resume (the session id), until (lines its file had then), cfg?, on? }. */
  constructor(p) {
    this.p = p
    /** entries: decoded so far, oldest first; items: what they show; pages: the line each loaded page
     * starts at, oldest first; file: the session's file on the agent's machine. */
    this.s = kept().get(p.id) ?? { entries: [], items: [], pages: [], lines: FIRST_LINES, done: false, error: null, file: null }
    kept().set(p.id, this.s)
    this.loading = false
    /** After a page came: the line the list began at before it, where the reader's place is kept. */
    this.anchor = null
  }

  get items() {
    return this.s.items
  }

  /** Whether lines before the first one shown are still to read. */
  get more() {
    return !this.s.done && this.s.pages[0] !== 0
  }

  get error() {
    return this.s.error
  }

  /** The items in the pages they came in, oldest first: [{ from: line, items }]. */
  pages() {
    const starts = this.s.pages
    const out = starts.map((from) => ({ from, items: [] }))
    let p = 0
    for (const x of this.s.items) {
      while (p + 1 < starts.length && x.line >= starts[p + 1]) p++
      out[p]?.items.push(x)
    }
    return out
  }

  /** Reads the page before the first one shown: at least PAGE_ITEMS items, or what is left. */
  load(cx) {
    if (this.loading || !this.more || checking()) return
    this.loading = true
    this.s.error = null
    cx.notify()
    cx.spawn(async (cx) => this.read(cx))
  }

  async read(cx) {
    const s = this.s
    const had = s.items.length
    const top = s.pages[0] ?? null
    // Reads go on until the page has its items; all of them make one page.
    let start = top
    try {
      for (;;) {
        const end = start ?? this.p.until ?? ''
        const r = await exec('sh', ['-c', HISTORY_SH, 'deck-chat', this.p.kind, this.p.resume, this.p.cfg ?? '', String(end), String(s.lines)],
          { on: this.p.on ?? null, timeout: 120_000 })
        if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`)
        const page = parseHistory(r.stdout)
        if (!page) {
          s.done = true
          break
        }
        s.file = page.file
        s.entries = [...historyEntries(this.p.kind, page.text, page.start), ...s.entries]
        s.items = historyItems(this.p.kind, s.entries, { log: s.file })
        start = page.start
        if (start === 0 || s.items.length - had >= PAGE_ITEMS) break
        s.lines = nextLines(s.lines)
      }
    } catch (err) {
      s.error = err.message
    }
    if (start !== null && start !== top) s.pages.unshift(start)
    this.anchor = top !== null && start !== top ? top : null
    this.loading = false
    cx.notify()
  }

  /** The pane is gone for good. */
  forget() {
    kept().delete(this.p.id)
  }
}
