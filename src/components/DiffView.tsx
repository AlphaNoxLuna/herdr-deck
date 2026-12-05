import { useMemo } from 'react'
import { cls } from '../lib/util'
import { highlight, splitHighlighted } from './FilePreview'
import { langOf } from '../lib/util'

type DLine = { t: 'ctx' | 'add' | 'del'; o?: number; n?: number; s: string }
type Hunk = { header: string; lines: DLine[] }
type FileDiff = { from: string; to: string; hunks: Hunk[]; binary: boolean; note: string[] }

export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = []
  let f: FileDiff | null = null
  let h: Hunk | null = null
  let o = 0
  let n = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git') || (!f && (line.startsWith('--- ') || line.startsWith('@@')))) {
      f = { from: '', to: '', hunks: [], binary: false, note: [] }
      files.push(f)
      h = null
      if (line.startsWith('diff --git')) {
        const m = line.match(/^diff --git a\/(.*) b\/(.*)$/)
        if (m) {
          f.from = m[1]
          f.to = m[2]
        }
        continue
      }
    }
    if (!f) continue
    if (line.startsWith('--- ') && !h) {
      f.from = line.slice(4).replace(/^a\//, '')
    } else if (line.startsWith('+++ ') && !h) {
      f.to = line.slice(4).replace(/^b\//, '')
    } else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/)
      o = m ? Number(m[1]) : 0
      n = m ? Number(m[2]) : 0
      h = { header: line, lines: [] }
      f.hunks.push(h)
    } else if (line.startsWith('Binary files')) {
      f.binary = true
    } else if (h) {
      if (line.startsWith('+')) h.lines.push({ t: 'add', n: n++, s: line.slice(1) })
      else if (line.startsWith('-')) h.lines.push({ t: 'del', o: o++, s: line.slice(1) })
      else if (line.startsWith(' ')) h.lines.push({ t: 'ctx', o: o++, n: n++, s: line.slice(1) })
      else if (line === '' ) continue
    } else if (/^(new|deleted) file mode|^rename (from|to)|^similarity index/.test(line)) {
      f.note.push(line)
    }
  }
  return files
}

/** Highlight each line on its own; good enough for a diff. */
function useHighlighted(file: FileDiff) {
  return useMemo(() => {
    const lang = langOf(file.to || file.from)
    const map = new Map<DLine, string>()
    for (const h of file.hunks) {
      const text = h.lines.map((l) => l.s).join('\n')
      const html = highlight(text, lang)
      const parts = html ? splitHighlighted(html) : null
      h.lines.forEach((l, i) => map.set(l, parts?.[i] ?? l.s.replace(/&/g, '&amp;').replace(/</g, '&lt;')))
    }
    return map
  }, [file])
}

function Unified({ file }: { file: FileDiff }) {
  const hl = useHighlighted(file)
  return (
    <>
      {file.hunks.map((h, i) => (
        <div key={i}>
          <div className="hunk">{h.header}</div>
          {h.lines.map((l, j) => (
            <div key={j} className={cls('dl', l.t)}>
              <span className="o">{l.o ?? ''}</span>
              <span className="n">{l.n ?? ''}</span>
              <span className="m">{l.t === 'add' ? '+' : l.t === 'del' ? '−' : ''}</span>
              <span className="s" dangerouslySetInnerHTML={{ __html: hl.get(l) || ' ' }} />
            </div>
          ))}
        </div>
      ))}
    </>
  )
}

function Split({ file }: { file: FileDiff }) {
  const hl = useHighlighted(file)
  return (
    <>
      {file.hunks.map((h, i) => {
        const rows: [DLine | null, DLine | null][] = []
        let dels: DLine[] = []
        let adds: DLine[] = []
        const flush = () => {
          const k = Math.max(dels.length, adds.length)
          for (let x = 0; x < k; x++) rows.push([dels[x] ?? null, adds[x] ?? null])
          dels = []
          adds = []
        }
        for (const l of h.lines) {
          if (l.t === 'del') dels.push(l)
          else if (l.t === 'add') adds.push(l)
          else {
            flush()
            rows.push([l, l])
          }
        }
        flush()
        return (
          <div key={i}>
            <div className="hunk">{h.header}</div>
            {rows.map(([L, R], j) => (
              <div key={j} className="sl">
                <div className={cls('o', L?.t === 'del' && 'del', !L && 'empty')}>{L?.o ?? ''}</div>
                <div className={cls('L', L?.t === 'del' && 'del', !L && 'empty')} dangerouslySetInnerHTML={{ __html: L ? hl.get(L) || ' ' : ' ' }} />
                <div className={cls('n', R?.t === 'add' && 'add', !R && 'empty')}>{R?.n ?? ''}</div>
                <div className={cls('R', R?.t === 'add' && 'add', !R && 'empty')} dangerouslySetInnerHTML={{ __html: R ? hl.get(R) || ' ' : ' ' }} />
              </div>
            ))}
          </div>
        )
      })}
    </>
  )
}

export function DiffView({ text, split, wrap }: { text: string; split: boolean; wrap: boolean }) {
  const files = useMemo(() => parseDiff(text), [text])
  if (!text.trim()) return <div className="pnote">No changes to show.</div>
  return (
    <div className={cls('diff', split && 'split', wrap && !split && 'wrap')}>
      {files.map((f, i) => {
        const add = f.hunks.reduce((s, h) => s + h.lines.filter((l) => l.t === 'add').length, 0)
        const del = f.hunks.reduce((s, h) => s + h.lines.filter((l) => l.t === 'del').length, 0)
        return (
          <div key={i}>
            <div className="fileh">
              <span className="trunc grow">{f.from && f.from !== f.to && f.from !== '/dev/null' ? `${f.from} → ${f.to}` : f.to || f.from}</span>
              <span className="stat">
                <span className="a">+{add}</span>
                <span className="d">−{del}</span>
              </span>
            </div>
            {f.note.map((x) => (
              <div key={x} className="hunk" style={{ color: 'var(--muted)' }}>{x}</div>
            ))}
            {f.binary ? <div className="pnote">Binary file changed</div> : split ? <Split file={f} /> : <Unified file={f} />}
          </div>
        )
      })}
    </div>
  )
}
