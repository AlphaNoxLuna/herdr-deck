import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type Commit, type CommitDetail, type DiffMode, type GitInfo, type NumStat } from '../lib/api'
import { ago, basename, cls, copyText, dirname, fullDate, tildify } from '../lib/util'
import { useStore } from '../store'
import { HResizer, useContextMenu, usePersist, useToast, type MenuItem } from './ui'
import { DiffView } from './DiffView'
import { IBack, IBranch, ICopy, IOpen, IRefresh, ISearch, ISplit, ITerminal, IWrap, IX } from './icons'

const LANE_COLORS = ['#c8f25a', '#5ab0ff', '#f2a65a', '#c792ea', '#4fd1c5', '#ff7b72', '#e9d35b', '#7fd6e8']
const WIP = -1
const H = 26
const W = 12
const X0 = 10

type GRow = {
  c: Commit
  col: number
  color: number
  before: (string | null)[]
  beforeColors: number[]
  parentCols: number[]
  afterColors: number[]
}

function layoutGraph(commits: Commit[], head: string | undefined, wip: boolean) {
  const lanes: (string | null)[] = []
  const colors: number[] = []
  let seq = 0
  if (wip && head) {
    lanes.push(head)
    colors.push(WIP)
  }
  const rows: GRow[] = []
  let maxLanes = lanes.length
  for (const c of commits) {
    const before = lanes.slice()
    const beforeColors = colors.slice()
    let col = lanes.indexOf(c.hash)
    if (col === -1) {
      col = lanes.indexOf(null)
      if (col === -1) {
        col = lanes.length
        lanes.push(null)
      }
      colors[col] = seq++
    } else if (colors[col] === WIP) colors[col] = seq++
    for (let j = 0; j < lanes.length; j++) if (j !== col && lanes[j] === c.hash) lanes[j] = null
    const color = colors[col]
    const parentCols: number[] = []
    if (c.parents.length === 0) lanes[col] = null
    else {
      lanes[col] = c.parents[0]
      parentCols.push(col)
      for (const p of c.parents.slice(1)) {
        let k = lanes.indexOf(p)
        if (k === -1) {
          k = lanes.findIndex((x, i) => x === null && i !== col)
          if (k === -1) {
            k = lanes.length
            lanes.push(null)
          }
          lanes[k] = p
          colors[k] = seq++
        }
        parentCols.push(k)
      }
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop()
    maxLanes = Math.max(maxLanes, before.length, lanes.length, col + 1)
    rows.push({ c, col, color, before, beforeColors, parentCols, afterColors: colors.slice() })
  }
  return { rows, width: X0 * 2 + Math.max(0, Math.min(maxLanes, 16) - 1) * W }
}

const laneColor = (i: number) => (i === WIP ? 'var(--dim)' : LANE_COLORS[i % LANE_COLORS.length])
const x = (j: number) => X0 + j * W
const curve = (x1: number, y1: number, x2: number, y2: number) =>
  x1 === x2 ? `M${x1} ${y1}L${x2} ${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`

function GraphCell({ r, width, isHead }: { r: GRow; width: number; isHead: boolean }) {
  const yc = H / 2
  const node = x(r.col)
  return (
    <svg width={width} height={H}>
      {r.before.map((h, j) => {
        if (!h) return null
        const dashed = r.beforeColors[j] === WIP
        const stroke = laneColor(r.beforeColors[j])
        const d = h === r.c.hash ? curve(x(j), 0, node, yc) : curve(x(j), 0, x(j), H)
        return <path key={'b' + j} d={d} stroke={stroke} strokeWidth={1.6} fill="none" strokeDasharray={dashed ? '3 3' : undefined} />
      })}
      {r.parentCols.map((k, i) => (
        <path key={'p' + i} d={curve(node, yc, x(k), H)} stroke={laneColor(i === 0 ? r.color : r.afterColors[k])} strokeWidth={1.6} fill="none" />
      ))}
      {isHead && <circle cx={node} cy={yc} r={7} fill="none" stroke="var(--accent)" strokeWidth={1.4} />}
      {r.c.parents.length > 1 ? (
        <circle cx={node} cy={yc} r={3.6} fill="var(--panel)" stroke={laneColor(r.color)} strokeWidth={1.8} />
      ) : (
        <circle cx={node} cy={yc} r={4} fill={laneColor(r.color)} />
      )}
    </svg>
  )
}

function WipCell({ width }: { width: number }) {
  return (
    <svg width={width} height={H}>
      <path d={`M${x(0)} ${H / 2}L${x(0)} ${H}`} stroke="var(--dim)" strokeWidth={1.6} strokeDasharray="3 3" />
      <circle cx={x(0)} cy={H / 2} r={4} fill="var(--panel)" stroke="var(--muted)" strokeWidth={1.4} strokeDasharray="2 2" />
    </svg>
  )
}

type Ref = { kind: 'head' | 'branch' | 'remote' | 'tag' | 'stash'; name: string }
function parseRefs(refs: string[]): Ref[] {
  const out: Ref[] = []
  for (const r of refs) {
    if (r.startsWith('HEAD -> ')) out.push({ kind: 'head', name: r.slice(8).replace('refs/heads/', '') })
    else if (r === 'HEAD') out.push({ kind: 'head', name: 'HEAD' })
    else if (r.startsWith('tag: ')) out.push({ kind: 'tag', name: r.slice(5).replace('refs/tags/', '') })
    else if (r.startsWith('refs/remotes/')) {
      const name = r.slice(13)
      if (!name.endsWith('/HEAD')) out.push({ kind: 'remote', name })
    } else if (r.startsWith('refs/heads/')) out.push({ kind: 'branch', name: r.slice(11) })
    else if (r === 'refs/stash') out.push({ kind: 'stash', name: 'stash' })
    else out.push({ kind: 'branch', name: r })
  }
  return out
}

function Refs({ refs }: { refs: string[] }) {
  return (
    <>
      {parseRefs(refs).map((r) => (
        <span key={r.kind + r.name} className={cls('ref', r.kind)} title={r.kind}>
          {r.kind === 'tag' ? '◆ ' : r.kind === 'head' ? '● ' : ''}
          {r.name}
        </span>
      ))}
    </>
  )
}

function StatBar({ add, del }: { add: number | null; del: number | null }) {
  if (add === null || del === null) return <span className="dim">bin</span>
  const total = add + del
  const blocks = 5
  const a = total ? Math.round((add / total) * blocks) : 0
  return (
    <span className="stat">
      {add > 0 && <span className="a">+{add}</span>}
      {del > 0 && <span className="d">−{del}</span>}
      <span className="stbar">
        {Array.from({ length: blocks }, (_, i) => (
          <i key={i} className={total ? (i < a ? 'a' : 'd') : ''} />
        ))}
      </span>
    </span>
  )
}

const ST_COLOR: Record<string, string> = { M: 'var(--warn)', A: 'var(--add)', D: 'var(--del)', R: 'var(--done)', C: 'var(--done)', U: 'var(--del)', '?': 'var(--add)' }

type Sel = { path: string; mode: DiffMode; sha?: string } | null

export function GitTab({ active }: { active: boolean }) {
  const { root, home, setDraft, requestFile } = useStore()
  const toast = useToast()
  const menu = useContextMenu()
  const [view, setView] = usePersist<'changes' | 'history'>('gitView', 'changes')
  const [info, setInfo] = useState<GitInfo | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const [head, setHead] = useState<string | undefined>()
  const [selFile, setSelFile] = useState<Sel>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [split, setSplit] = usePersist('diffSplit', false)
  const [wrap, setWrap] = usePersist('diffWrap', false)
  const [bottomH, setBottomH] = usePersist('gitBottomH', 380)
  const [selCommit, setSelCommit] = useState<string | null>(null)
  const [detail, setDetail] = useState<CommitDetail | null>(null)
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (!root) return
    setLoading(true)
    try {
      const [i, l] = await Promise.all([api.gitInfo(root), api.gitLog(root, 500)])
      setInfo(i)
      setCommits(l.commits)
      setHead(l.head)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [root, toast])

  useEffect(() => {
    setSelFile(null)
    setSelCommit(null)
    setDiff(null)
    setDetail(null)
  }, [root])

  useEffect(() => {
    if (active) reload()
  }, [active, reload])

  useEffect(() => {
    if (!selFile || !info?.repo) return setDiff(null)
    let alive = true
    setDiff(null)
    api
      .gitDiff(info.root, selFile.path, selFile.mode, selFile.sha)
      .then((d) => alive && setDiff(d.diff))
      .catch((e: Error) => alive && setDiff(`error: ${e.message}`))
    return () => {
      alive = false
    }
  }, [selFile, info])

  useEffect(() => {
    if (!selCommit || !info?.repo) return setDetail(null)
    let alive = true
    api.gitCommit(info.root, selCommit).then((d) => alive && setDetail(d)).catch(() => {})
    return () => {
      alive = false
    }
  }, [selCommit, info])

  const groups = useMemo(() => {
    if (!info?.repo) return null
    const ns = (list: NumStat[], p: string) => list.find((r) => r.path === p)
    const staged: { path: string; st: string; orig?: string; n?: NumStat }[] = []
    const unstaged: typeof staged = []
    const untracked: typeof staged = []
    for (const f of info.files) {
      if (f.x === '?') untracked.push({ path: f.path, st: '?' })
      else {
        const conflict = f.x === 'U' || f.y === 'U'
        if (f.x !== ' ' && !conflict) staged.push({ path: f.path, st: f.x, orig: f.orig, n: ns(info.staged, f.path) })
        if (f.y !== ' ' || conflict) unstaged.push({ path: f.path, st: conflict ? 'U' : f.y, n: ns(info.unstaged, f.path) })
      }
    }
    return { staged, unstaged, untracked }
  }, [info])

  const graph = useMemo(() => layoutGraph(commits, head, !!(info?.repo && info.files.length)), [commits, head, info])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return null
    return commits.filter((c) => c.subject.toLowerCase().includes(s) || c.author.toLowerCase().includes(s) || c.hash.startsWith(s) || c.refs.some((r) => r.toLowerCase().includes(s)))
  }, [q, commits])

  if (!info) return <div className="emptybox">Loading repository…</div>
  if (!info.repo)
    return (
      <div className="emptybox">
        <div className="boxed">
          <div className="big">Not a git repository</div>
          <div>{tildify(root, home)}</div>
          <div className="dim">The Git tab follows the folder open in Files.<br />Open a repo there to see its changes and history.</div>
        </div>
      </div>
    )

  const abs = (p: string) => info.root + '/' + p
  const fileMenu = (p: string): MenuItem[] => [
    { kind: 'header', label: basename(p) },
    { label: 'Open in Files', icon: <IOpen />, onSelect: () => requestFile(abs(p)) },
    { kind: 'sep' },
    { label: 'Copy path', icon: <ICopy />, onSelect: () => (copyText(abs(p)), toast(<>Copied <b>{abs(p)}</b></>)) },
    { label: 'Copy relative path', icon: <ICopy />, onSelect: () => (copyText(p), toast(<>Copied <b>{p}</b></>)) },
    { label: 'Insert path into terminal', icon: <ITerminal />, onSelect: () => setDraft((d) => (d ? d + ' ' : '') + p) },
  ]

  const changeCount = info.files.length
  const diffOpen = view === 'changes' ? !!selFile : !!selCommit

  const fileRows = (title: string, list: NonNullable<typeof groups>['staged'], mode: DiffMode) =>
    list.length > 0 && (
      <div key={title}>
        <div className="fsect">
          <span className="label">{title}</span>
          <span className="label dim">{list.length}</span>
        </div>
        {list.map((f) => {
          const on = selFile?.path === f.path && selFile.mode === mode
          return (
            <div
              key={mode + f.path}
              className={cls('frow', on && 'sel')}
              onClick={() => setSelFile({ path: f.path, mode })}
              onContextMenu={(e) => menu.open(e, fileMenu(f.path))}
              title={f.orig ? `${f.orig} → ${f.path}` : f.path}
            >
              <span className="st" style={{ color: ST_COLOR[f.st] ?? 'var(--muted)' }}>{f.st === '?' ? 'U' : f.st}</span>
              <span className="fn">{basename(f.path)}</span>
              <span className="fd trunc grow">{dirname(f.path) === '/' || !f.path.includes('/') ? '' : dirname(f.path)}</span>
              {f.n && <StatBar add={f.n.add} del={f.n.del} />}
            </div>
          )
        })}
      </div>
    )

  const diffPanel = (
    <div className="col" style={{ flex: 1, minHeight: 0, background: 'var(--panel)' }}>
      <div className="backbar">
        {view === 'history' && selFile && (
          <button className="ghost" onClick={() => setSelFile(null)}>
            <IBack /> Files
          </button>
        )}
        <span className="mono trunc grow" style={{ fontSize: 11.5, color: 'var(--fg-2)' }}>
          {selFile ? selFile.path : detail ? detail.hash.slice(0, 10) : ''}
        </span>
        {selFile && (
          <>
            <button className={cls('ghost', split && 'on')} onClick={() => setSplit(!split)} title="Side by side">
              <ISplit /> Split
            </button>
            <button className={cls('ghost', wrap && 'on')} onClick={() => setWrap(!wrap)} title="Wrap lines" disabled={split}>
              <IWrap />
            </button>
          </>
        )}
        <button
          className="iconbtn"
          onClick={() => {
            if (view === 'changes') setSelFile(null)
            else {
              setSelFile(null)
              setSelCommit(null)
            }
          }}
          title="Close"
        >
          <IX />
        </button>
      </div>
      <div className="pbody">
        {selFile ? (
          diff === null ? <div className="pnote">Loading diff…</div> : <DiffView text={diff} split={split} wrap={wrap} />
        ) : detail ? (
          <CommitInfo d={detail} onFile={(p) => setSelFile({ path: p, mode: 'commit', sha: detail.hash })} onParent={(h) => setSelCommit(h)} onMenu={(e, p) => menu.open(e, fileMenu(p))} />
        ) : (
          <div className="pnote">Loading commit…</div>
        )}
      </div>
    </div>
  )

  return (
    <div className="col" style={{ flex: 1 }}>
      <div className="repohead">
        <span className="rname">{info.name}</span>
        <span className="branchchip" title={info.upstream ? `tracking ${info.upstream}` : 'no upstream'}>
          <IBranch />
          <span className="trunc">{info.branch}</span>
        </span>
        {info.ahead !== null && (
          <span className="ab" title={`ahead ${info.ahead}, behind ${info.behind}`}>
            ↑{info.ahead} ↓{info.behind}
          </span>
        )}
        <span className="grow" />
        <span className="dim mono trunc" style={{ fontSize: 11, maxWidth: 140 }} title={info.root}>
          {tildify(dirname(info.root), home)}
        </span>
        <button className="iconbtn" onClick={reload} title="Refresh">
          <IRefresh style={loading ? { animation: 'spin 0.8s linear infinite' } : undefined} />
        </button>
      </div>
      <div className="subtabs">
        <button className={cls('subtab', view === 'changes' && 'on')} onClick={() => setView('changes')}>
          Changes <span className="c">{changeCount}</span>
        </button>
        <button className={cls('subtab', view === 'history' && 'on')} onClick={() => setView('history')}>
          History <span className="c">{commits.length}</span>
        </button>
        {view === 'history' && (
          <label className="searchbox" style={{ margin: '0 0 0 auto', width: 170 }}>
            <ISearch />
            <input placeholder="Filter commits" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
          </label>
        )}
      </div>

      {view === 'changes' ? (
        <div className="flist" style={{ minHeight: 80 }}>
          {changeCount === 0 ? (
            <div className="emptybox" style={{ height: 220 }}>
              <div className="boxed">
                <div className="big">Working tree clean</div>
                <div className="dim">Nothing to commit on {info.branch}</div>
              </div>
            </div>
          ) : (
            <>
              {fileRows('Staged', groups!.staged, 'staged')}
              {fileRows('Changes', groups!.unstaged, 'unstaged')}
              {fileRows('Untracked', groups!.untracked, 'untracked')}
            </>
          )}
        </div>
      ) : (
        <div className="graph" style={{ minHeight: 80 }}>
          {filtered ? (
            filtered.map((c) => (
              <div key={c.hash} className={cls('crow', selCommit === c.hash && 'sel')} onClick={() => (setSelCommit(c.hash), setSelFile(null))} style={{ paddingLeft: 12 }}>
                <span className="sha" style={{ marginLeft: 0, marginRight: 8 }}>{c.hash.slice(0, 7)}</span>
                <Refs refs={c.refs} />
                <span className="subj trunc grow">{c.subject}</span>
                <span className="who">{c.author}</span>
                <span className="when">{ago(c.time)}</span>
              </div>
            ))
          ) : (
            <>
              {info.files.length > 0 && (
                <div className={cls('crow')} onClick={() => setView('changes')} title="Uncommitted changes">
                  <WipCell width={graph.width} />
                  <span className="subj trunc grow" style={{ color: 'var(--muted)', fontStyle: 'italic' }}>
                    Uncommitted changes ({info.files.length})
                  </span>
                </div>
              )}
              {graph.rows.map((r) => (
                <div
                  key={r.c.hash}
                  className={cls('crow', selCommit === r.c.hash && 'sel', r.c.parents.length > 1 && 'merge')}
                  onClick={() => {
                    setSelCommit(r.c.hash)
                    setSelFile(null)
                  }}
                  onContextMenu={(e) =>
                    menu.open(e, [
                      { kind: 'header', label: r.c.hash.slice(0, 10) },
                      { label: 'Copy commit hash', icon: <ICopy />, onSelect: () => (copyText(r.c.hash), toast(<>Copied <b>{r.c.hash.slice(0, 10)}</b></>)) },
                      { label: 'Copy subject', icon: <ICopy />, onSelect: () => (copyText(r.c.subject), toast('Copied subject')) },
                      { label: 'Insert hash into terminal', icon: <ITerminal />, onSelect: () => setDraft((d) => (d ? d + ' ' : '') + r.c.hash.slice(0, 10)) },
                    ])
                  }
                  title={`${r.c.hash.slice(0, 10)} · ${r.c.author} · ${fullDate(r.c.time)}`}
                >
                  <GraphCell r={r} width={graph.width} isHead={r.c.hash === head} />
                  <Refs refs={r.c.refs} />
                  <span className="subj trunc grow">{r.c.subject}</span>
                  <span className="who">{r.c.author}</span>
                  <span className="when">{ago(r.c.time)}</span>
                </div>
              ))}
              {commits.length === 0 && <div className="tree-empty">No commits yet.</div>}
            </>
          )}
        </div>
      )}

      {diffOpen && (
        <>
          <HResizer size={bottomH} setSize={setBottomH} min={160} max={1400} />
          <div className="col" style={{ height: bottomH, flex: 'none', maxHeight: 'calc(100% - 160px)' }}>{diffPanel}</div>
        </>
      )}
      {menu.node}
    </div>
  )
}

function CommitInfo({
  d,
  onFile,
  onParent,
  onMenu,
}: {
  d: CommitDetail
  onFile: (p: string) => void
  onParent: (h: string) => void
  onMenu: (e: React.MouseEvent, p: string) => void
}) {
  const toast = useToast()
  const [subject, ...rest] = d.message.split('\n')
  const body = rest.join('\n').trim()
  const add = d.files.reduce((s, f) => s + (f.add ?? 0), 0)
  const del = d.files.reduce((s, f) => s + (f.del ?? 0), 0)
  return (
    <div className="col" style={{ height: '100%' }}>
      <div className="cmeta">
        <div className="msg">
          {subject}
          {body && <div className="body">{'\n' + body}</div>}
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          <Refs refs={d.refs} />
        </div>
        <div className="kv">
          <span className="k">commit</span>
          <span className="v link" onClick={() => (copyText(d.hash), toast(<>Copied <b>{d.hash.slice(0, 10)}</b></>))} title="Copy">
            {d.hash}
          </span>
          <span className="k">author</span>
          <span className="v">
            {d.author} &lt;{d.email}&gt;
          </span>
          <span className="k">date</span>
          <span className="v">
            {fullDate(d.time)} · {ago(d.time)} ago
          </span>
          {d.parents.length > 0 && (
            <>
              <span className="k">parent{d.parents.length > 1 ? 's' : ''}</span>
              <span className="v">
                {d.parents.map((p) => (
                  <span key={p} className="link" style={{ color: 'var(--accent)', cursor: 'pointer', marginRight: 10 }} onClick={() => onParent(p)}>
                    {p.slice(0, 8)}
                  </span>
                ))}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="fsect">
        <span className="label">Files</span>
        <span className="label dim">{d.files.length}</span>
        <span className="grow" />
        <span className="stat mono" style={{ fontSize: 11 }}>
          <span className="a">+{add}</span> <span className="d">−{del}</span>
        </span>
      </div>
      <div className="flist">
        {d.files.map((f) => (
          <div key={f.path} className="frow" onClick={() => onFile(f.path)} onContextMenu={(e) => onMenu(e, f.path)} title={f.orig ? `${f.orig} → ${f.path}` : f.path}>
            <span className="st" style={{ color: f.orig ? 'var(--done)' : 'var(--muted)' }}>{f.orig ? 'R' : '·'}</span>
            <span className="fn">{basename(f.path)}</span>
            <span className="fd trunc grow">{f.path.includes('/') ? dirname(f.path) : ''}</span>
            <StatBar add={f.add} del={f.del} />
          </div>
        ))}
      </div>
    </div>
  )
}
