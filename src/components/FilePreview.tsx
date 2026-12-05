import { useEffect, useMemo, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import { api, rawUrl, type FileData } from '../lib/api'
import { basename, bytes, cls, copyText, dirname, fileKind, langOf, relative } from '../lib/util'
import { useToast } from './ui'
import { ICopy, IMax, IWrap, IX } from './icons'

/** Resolve `rel` against directory `dir`, handling `.` and `..`. */
export function resolvePath(dir: string, rel: string) {
  if (rel.startsWith('/')) return rel
  const parts = dir.split('/').filter(Boolean)
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return '/' + parts.join('/')
}

/** Split highlight.js HTML into lines, closing and reopening spans across line breaks. */
export function splitHighlighted(html: string): string[] {
  const lines: string[] = []
  const open: string[] = []
  let cur = ''
  const re = /(<span[^>]*>)|(<\/span>)|(\n)|([^<\n]+|<)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    if (m[1]) {
      open.push(m[1])
      cur += m[1]
    } else if (m[2]) {
      open.pop()
      cur += m[2]
    } else if (m[3]) {
      lines.push(cur + '</span>'.repeat(open.length))
      cur = open.join('')
    } else cur += m[4]
  }
  lines.push(cur + '</span>'.repeat(open.length))
  return lines
}

export function highlight(text: string, lang?: string) {
  if (text.length > 400_000) return null
  try {
    if (lang && hljs.getLanguage(lang)) return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
    return null
  } catch {
    return null
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const MAX_LINES = 8000

export function CodeView({ text, lang, wrap }: { text: string; lang?: string; wrap: boolean }) {
  const lines = useMemo(() => {
    const h = highlight(text, lang)
    const all = h ? splitHighlighted(h) : text.split('\n').map(esc)
    if (all.length > 1 && all[all.length - 1] === '') all.pop()
    return all
  }, [text, lang])
  const shown = lines.slice(0, MAX_LINES)
  return (
    <pre className={cls('code', wrap && 'wrap')}>
      {shown.map((l, i) => (
        <div className="cl" key={i}>
          <span className="lnum">{i + 1}</span>
          <span className="src" dangerouslySetInnerHTML={{ __html: l || ' ' }} />
        </div>
      ))}
      {lines.length > MAX_LINES && <div className="pnote">… {lines.length - MAX_LINES} more lines not shown</div>}
    </pre>
  )
}

export function Markdown({ text, file, onOpen }: { text: string; file: string; onOpen: (p: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const html = useMemo(() => {
    const raw = marked.parse(text, { gfm: true, async: false }) as string
    return DOMPurify.sanitize(raw)
  }, [text])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const dir = dirname(file)
    el.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('src') ?? ''
      if (src && !/^[a-z]+:|^\/\/|^data:|^\/raw\//i.test(src)) img.src = rawUrl(resolvePath(dir, decodeURI(src)))
    })
    el.querySelectorAll('pre code').forEach((c) => {
      const lang = [...c.classList].find((x) => x.startsWith('language-'))?.slice(9)
      const h = highlight(c.textContent ?? '', lang && hljs.getLanguage(lang) ? lang : undefined)
      if (h) c.innerHTML = h
    })
    el.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') ?? ''
      if (/^[a-z]+:|^\/\//i.test(href)) {
        a.target = '_blank'
        a.rel = 'noreferrer'
      }
    })
  }, [html, file])

  return (
    <div
      ref={ref}
      className="md"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a')
        const href = a?.getAttribute('href')
        if (!href || href.startsWith('#') || /^[a-z]+:|^\/\//i.test(href)) return
        e.preventDefault()
        onOpen(resolvePath(dirname(file), decodeURI(href.split('#')[0])))
      }}
    />
  )
}

type Mode = 'rendered' | 'raw'

export function FilePreview({
  path,
  root,
  onClose,
  onOpen,
  maximized,
  onToggleMax,
}: {
  path: string
  root: string
  onClose: () => void
  onOpen: (p: string) => void
  maximized: boolean
  onToggleMax: () => void
}) {
  const toast = useToast()
  const [data, setData] = useState<FileData | null>(null)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<Mode>('rendered')
  const [wrap, setWrap] = useState(false)
  const kind = fileKind(path)
  const renderable = kind === 'markdown' || kind === 'html' || kind === 'svg'
  const media = kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf'

  useEffect(() => {
    let alive = true
    setData(null)
    setErr('')
    if (media) return
    api
      .file(path)
      .then((d) => alive && setData(d))
      .catch((e: Error) => alive && setErr(e.message))
    return () => {
      alive = false
    }
  }, [path, media])

  const body = () => {
    if (err) return <div className="pnote">Can't open this file<br /><span className="dim">{err}</span></div>
    if (kind === 'image') return <div className="media"><img src={rawUrl(path)} alt={basename(path)} /></div>
    if (kind === 'video') return <div className="media"><video src={rawUrl(path)} controls /></div>
    if (kind === 'audio') return <div className="media"><audio src={rawUrl(path)} controls /></div>
    if (kind === 'pdf') return <iframe className="htmlframe" src={rawUrl(path)} title={basename(path)} />
    if (!data) return <div className="pnote">Loading…</div>
    if (data.tooLarge) return <div className="pnote">File is {bytes(data.size)}, too large to preview.</div>
    if (data.binary) return <div className="pnote">Binary file · {bytes(data.size)}</div>
    const text = data.text ?? ''
    if (mode === 'rendered') {
      if (kind === 'markdown') return <Markdown text={text} file={path} onOpen={onOpen} />
      if (kind === 'html')
        return <iframe className="htmlframe" src={rawUrl(path)} title={basename(path)} sandbox="allow-scripts allow-forms allow-popups allow-modals" />
      if (kind === 'svg') return <div className="media"><img src={rawUrl(path)} alt={basename(path)} /></div>
    }
    return <CodeView text={text} lang={langOf(path)} wrap={wrap} />
  }

  const showWrap = !media && (!renderable || mode === 'raw')

  return (
    <div className="preview" style={{ flex: 1, minHeight: 0 }}>
      <div className="phead">
        <span className="fname trunc" title={path}>{basename(path)}</span>
        <span className="fmeta trunc grow" title={path}>
          {relative(root, dirname(path))}
          {data && !data.binary ? ` · ${bytes(data.size)}` : ''}
        </span>
        {renderable && (
          <div className="seg">
            <button className={cls(mode === 'rendered' && 'on')} onClick={() => setMode('rendered')}>
              {kind === 'markdown' ? 'Preview' : 'Render'}
            </button>
            <button className={cls(mode === 'raw' && 'on')} onClick={() => setMode('raw')}>
              Raw
            </button>
          </div>
        )}
        {showWrap && (
          <button className={cls('iconbtn', wrap && 'on')} onClick={() => setWrap((w) => !w)} title="Wrap lines">
            <IWrap />
          </button>
        )}
        <button
          className="iconbtn"
          title="Copy path"
          onClick={() => {
            copyText(path)
            toast(<>Copied <b>{path}</b></>)
          }}
        >
          <ICopy />
        </button>
        <button className={cls('iconbtn', maximized && 'on')} onClick={onToggleMax} title={maximized ? 'Restore' : 'Maximize preview'}>
          <IMax />
        </button>
        <button className="iconbtn" onClick={onClose} title="Close preview (Esc)">
          <IX />
        </button>
      </div>
      <div className="pbody">{body()}</div>
    </div>
  )
}
