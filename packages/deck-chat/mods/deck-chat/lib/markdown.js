// An answer's Markdown cut into prose and fenced code blocks: Herdr's TextView.markdown draws the
// prose but colors no code, so the chat draws each code block in a read-only editor instead.
import { langOf } from './format.js'

/** A fence's opening line: up to 3 spaces, 3 or more backticks or tildes, then the info string. */
const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/

/**
 * md → [{ t: 'md', text } | { t: 'code', lang, code, closed }], in order. `closed` is false for a
 * block still streaming. Prose parts are trimmed; empty ones are left out.
 */
export function splitMarkdown(md) {
  const parts = []
  let prose = []
  const flush = () => {
    const text = prose.join('\n').trim()
    if (text) parts.push({ t: 'md', text })
    prose = []
  }
  const all = String(md ?? '').split('\n')
  for (let i = 0; i < all.length; i++) {
    const m = all[i].match(OPEN)
    // A backtick fence's info string has no backticks (else it is inline code).
    if (!m || (m[2][0] === '`' && m[3].includes('`'))) {
      prose.push(all[i])
      continue
    }
    flush()
    const [, indent, fence, info] = m
    const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`)
    const code = []
    let closed = false
    for (i++; i < all.length; i++) {
      if (close.test(all[i])) {
        closed = true
        break
      }
      // Inside a list item the code is indented as its fence is.
      code.push(all[i].startsWith(indent) ? all[i].slice(indent.length) : all[i].trimStart())
    }
    parts.push({ t: 'code', lang: info.trim().split(/\s+/)[0] ?? '', code: code.join('\n'), closed })
  }
  flush()
  return parts
}

/** Fence names that aren't file extensions, as the extension langOf knows. */
const ALIAS = {
  javascript: 'js', typescript: 'ts', node: 'js', python: 'py', python3: 'py', shell: 'sh', console: 'sh',
  shellscript: 'sh', terminal: 'sh', golang: 'go', rust: 'rs', ruby: 'rb', markdown: 'md', kotlin: 'kt', csharp: 'cs',
}

/** The editor language for a fence's info string (its first word). */
export function fenceLang(info) {
  const word = String(info ?? '').trim().split(/\s+/)[0].toLowerCase()
  return langOf(`code.${ALIAS[word] ?? word}`)
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Plain text as HTML that shows it as written (TextView.html, which can be selected): markup escaped,
 * line breaks kept, and spaces where HTML would collapse them (runs, a line's start, tabs as four). */
export function plainHtml(text) {
  return String(text ?? '')
    .replace(/[&<>"']/g, (c) => ESCAPES[c])
    .replace(/\t/g, '    ')
    .split('\n')
    .map((line) => line.replace(/^ +| {2,}/g, (run, at) => (at === 0 ? '&nbsp;'.repeat(run.length) : ` ${'&nbsp;'.repeat(run.length - 1)}`)))
    .join('<br>')
}
