import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Entry, type GitInfo } from '../lib/api'
import { basename, cls, copyText, dirname, fileBadge, relative, tildify } from '../lib/util'
import { useStore } from '../store'
import { HResizer, useContextMenu, usePersist, useToast, type MenuItem } from './ui'
import { FilePreview, resolvePath } from './FilePreview'
import {
  IAt, IChevron, ICollapse, ICopy, IEye, IEyeOff, IFolder, IFolderOpen, IHome, IOpen, IRefresh, IReveal, ISearch, ITerminal, IUp, IX,
} from './icons'

type Row = { e: Entry; depth: number }
type DirState = Entry[] | 'loading' | { error: string }

export function FilesTab() {
  const { root, setRoot, home, cwd, setDraft, fileRequest } = useStore()
  const toast = useToast()
  const menu = useContextMenu()
  const [dirs, setDirs] = useState<Record<string, DirState>>({})
  const [expanded, setExpanded] = usePersist<string[]>('expanded', [])
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = usePersist<string | null>('openFile', null)
  const [showHidden, setShowHidden] = usePersist('hidden', false)
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState(false)
  const [pathDraft, setPathDraft] = useState('')
  const [previewH, setPreviewH] = usePersist('previewH', 360)
  const [maxed, setMaxed] = useState(false)
  const [git, setGit] = useState<GitInfo>({ repo: false })
  const [recent, setRecent] = usePersist<string[]>('recentRoots', [])
  const treeRef = useRef<HTMLDivElement>(null)
  const expandedSet = useMemo(() => new Set(expanded), [expanded])

  const load = useCallback(async (dir: string, force = false) => {
    setDirs((d) => (d[dir] && !force ? d : { ...d, [dir]: d[dir] && force ? d[dir] : 'loading' }))
    try {
      const l = await api.ls(dir)
      setDirs((d) => ({ ...d, [dir]: l.entries }))
    } catch (e) {
      setDirs((d) => ({ ...d, [dir]: { error: (e as Error).message } }))
    }
  }, [])

  const loadGit = useCallback(() => {
    if (root) api.gitInfo(root).then(setGit).catch(() => setGit({ repo: false }))
  }, [root])

  useEffect(() => {
    if (!root) return
    load(root, true)
    loadGit()
    setRecent((r) => [root, ...r.filter((x) => x !== root)].slice(0, 8))
  }, [root, load, loadGit, setRecent])

  // Load every expanded folder under the root.
  useEffect(() => {
    expanded.forEach((d) => {
      if (root && d.startsWith(root) && !dirs[d]) load(d)
    })
  }, [expanded, root, dirs, load])

  const refresh = () => {
    load(root, true)
    expanded.filter((d) => d.startsWith(root)).forEach((d) => load(d, true))
    loadGit()
  }

  const gitMarks = useMemo(() => {
    const files = new Map<string, string>()
    const dirsWith = new Set<string>()
    if (git.repo) {
      for (const f of git.files) {
        const abs = git.root + '/' + f.path
        const letter = f.x === '?' ? 'U' : (f.y !== ' ' ? f.y : f.x) || 'M'
        files.set(abs, letter)
        let d = dirname(abs)
        while (d.length >= git.root.length && d !== '/') {
          dirsWith.add(d)
          d = dirname(d)
        }
      }
    }
    return { files, dirsWith }
  }, [git])

  const q = filter.trim().toLowerCase()
  const rows = useMemo(() => {
    const out: Row[] = []
    const walk = (dir: string, depth: number): Row[] => {
      const st = dirs[dir]
      if (!Array.isArray(st)) return []
      const res: Row[] = []
      for (const e of st) {
        if (!showHidden && e.hidden) continue
        const kids = e.dir && (expandedSet.has(e.path) || q) ? walk(e.path, depth + 1) : []
        if (q && !e.name.toLowerCase().includes(q) && kids.length === 0) continue
        res.push({ e, depth })
        if (e.dir && (expandedSet.has(e.path) || (q && kids.length))) res.push(...kids)
      }
      return res
    }
    out.push(...walk(root, 0))
    return out
  }, [dirs, root, expandedSet, showHidden, q])

  const toggle = (p: string, force?: boolean) => {
    const isOpen = expandedSet.has(p)
    const want = force ?? !isOpen
    if (want === isOpen) return
    setExpanded(want ? [...expanded, p] : expanded.filter((x) => x !== p && !x.startsWith(p + '/')))
    if (want) load(p)
  }

  const openFile = (p: string) => {
    setOpen(p)
    setSel(p)
  }

  const goRoot = (p: string) => {
    setRoot(p)
    setSel(null)
    setFilter('')
  }

  // Reveal a path asked for by another panel.
  useEffect(() => {
    if (!fileRequest || !root) return
    const target = fileRequest.path.startsWith('/') ? fileRequest.path : resolvePath(root, fileRequest.path)
    api
      .file(target)
      .then(() => {
        const ancestors: string[] = []
        let d = dirname(target)
        while (d.startsWith(root) && d !== root) {
          ancestors.push(d)
          d = dirname(d)
        }
        if (!target.startsWith(root + '/')) setRoot(dirname(target))
        else setExpanded((xs) => [...new Set([...xs, ...ancestors])])
        openFile(target)
      })
      .catch(() => toast(<>Not found here: <b>{relative(root, target)}</b> (mock agent data)</>))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileRequest])

  useEffect(() => {
    if (sel) treeRef.current?.querySelector(`[data-path="${CSS.escape(sel)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const copy = (text: string, what = text) => {
    copyText(text)
    toast(<>Copied <b>{what}</b></>)
  }

  const itemsFor = (e: Entry): MenuItem[] => {
    const rel = relative(root, e.path)
    const common: MenuItem[] = [
      { kind: 'sep' },
      { label: 'Copy path', icon: <ICopy />, shortcut: '⌘C', onSelect: () => copy(e.path) },
      { label: 'Copy relative path', icon: <ICopy />, shortcut: '⌥⌘C', onSelect: () => copy(rel) },
      { label: 'Copy name', icon: <ICopy />, onSelect: () => copy(e.name) },
      { label: 'Copy as @mention', icon: <IAt />, onSelect: () => copy('@' + rel) },
      { kind: 'sep' },
      { label: 'Insert path into terminal', icon: <ITerminal />, shortcut: '⌘⏎', onSelect: () => setDraft((d) => (d ? d + ' ' : '') + rel) },
      { label: 'Reveal in Finder', icon: <IReveal />, onSelect: () => api.reveal(e.path) },
    ]
    if (e.dir)
      return [
        { kind: 'header', label: e.name + '/' },
        { label: expandedSet.has(e.path) ? 'Collapse' : 'Expand', icon: <IFolderOpen />, shortcut: '⏎', onSelect: () => toggle(e.path) },
        { label: 'Open as root', icon: <IFolder />, onSelect: () => goRoot(e.path) },
        ...common,
      ]
    return [{ kind: 'header', label: e.name }, { label: 'Open preview', icon: <IOpen />, shortcut: '⏎', onSelect: () => openFile(e.path) }, ...common]
  }

  const onKey = (ev: React.KeyboardEvent) => {
    const i = rows.findIndex((r) => r.e.path === sel)
    const cur = rows[i]
    const mod = ev.metaKey || ev.ctrlKey
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      const n = ev.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1)
      const r = rows[i < 0 ? 0 : n]
      if (r) {
        setSel(r.e.path)
        if (!r.e.dir && open) setOpen(r.e.path)
      }
    } else if (!cur) return
    else if (ev.key === 'ArrowRight' && cur.e.dir) {
      ev.preventDefault()
      if (!expandedSet.has(cur.e.path)) toggle(cur.e.path, true)
      else if (rows[i + 1]?.depth > cur.depth) setSel(rows[i + 1].e.path)
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault()
      if (cur.e.dir && expandedSet.has(cur.e.path)) toggle(cur.e.path, false)
      else {
        const parent = dirname(cur.e.path)
        if (parent !== root && parent.startsWith(root)) setSel(parent)
      }
    } else if (ev.key === 'Enter' && mod) {
      ev.preventDefault()
      setDraft((d) => (d ? d + ' ' : '') + relative(root, cur.e.path))
    } else if (ev.key === 'Enter') {
      ev.preventDefault()
      cur.e.dir ? toggle(cur.e.path) : openFile(cur.e.path)
    } else if (mod && ev.key.toLowerCase() === 'c') {
      ev.preventDefault()
      copy(ev.altKey ? relative(root, cur.e.path) : cur.e.path)
    } else if (ev.key === 'Escape') {
      if (open) setOpen(null)
    }
  }

  const rootState = dirs[root]
  const segs = root.split('/').filter(Boolean)

  return (
    <div className="col" style={{ flex: 1 }}>
      <div className="toolbar">
        <button className="iconbtn" title="Parent folder" onClick={() => root !== '/' && goRoot(dirname(root))}>
          <IUp />
        </button>
        {editing ? (
          <input
            className="pathinput"
            autoFocus
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false)
              if (e.key === 'Enter') {
                const p = pathDraft.trim().replace(/^~(?=\/|$)/, home).replace(/\/+$/, '') || '/'
                api
                  .ls(p)
                  .then(() => {
                    goRoot(p)
                    setEditing(false)
                  })
                  .catch((err: Error) => toast(<>Can't open <b>{p}</b>: {err.message}</>))
              }
            }}
            list="recent-roots"
            spellCheck={false}
          />
        ) : (
          <div
            className="crumbs"
            title="Click to type a path"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPathDraft(tildify(root, home))
                setEditing(true)
              }
            }}
          >
            <button onClick={() => goRoot('/')}>/</button>
            {segs.map((s, i) => {
              const p = '/' + segs.slice(0, i + 1).join('/')
              return (
                <span key={p} className="row" style={{ gap: 2 }}>
                  {i > 0 && <span className="sep">/</span>}
                  <button onClick={() => goRoot(p)}>{p === home ? '~' : s}</button>
                </span>
              )
            })}
          </div>
        )}
        <datalist id="recent-roots">
          {[...new Set([cwd, home, ...recent].filter(Boolean))].map((r) => (
            <option key={r} value={tildify(r, home)} />
          ))}
        </datalist>
        <button className="iconbtn" title="Home" onClick={() => goRoot(home)}>
          <IHome />
        </button>
        <button className={cls('iconbtn', showHidden && 'on')} title={showHidden ? 'Hide dotfiles' : 'Show dotfiles'} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? <IEye /> : <IEyeOff />}
        </button>
        <button className="iconbtn" title="Collapse all" onClick={() => setExpanded(expanded.filter((x) => !x.startsWith(root)))}>
          <ICollapse />
        </button>
        <button className="iconbtn" title="Refresh" onClick={refresh}>
          <IRefresh />
        </button>
      </div>

      {!maxed && (
        <>
          <label className="searchbox">
            <ISearch />
            <input placeholder="Filter loaded files…" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setFilter('')} />
            {filter && (
              <button className="iconbtn" style={{ width: 18, height: 18 }} onClick={() => setFilter('')}>
                <IX />
              </button>
            )}
            {git.repo && <span className="branchchip" title={git.root}>⎇ {git.branch}</span>}
          </label>

          <div
            className="tree"
            ref={treeRef}
            tabIndex={0}
            onKeyDown={onKey}
            onContextMenu={(e) => {
              if (e.target === e.currentTarget)
                menu.open(e, [
                  { kind: 'header', label: basename(root) + '/' },
                  { label: 'Copy folder path', icon: <ICopy />, onSelect: () => copy(root) },
                  { label: 'Reveal in Finder', icon: <IReveal />, onSelect: () => api.reveal(root) },
                  { label: 'Refresh', icon: <IRefresh />, onSelect: refresh },
                ])
            }}
          >
            {rootState === 'loading' && <div className="tree-empty">Loading…</div>}
            {rootState && !Array.isArray(rootState) && rootState !== 'loading' && <div className="tree-empty">{rootState.error}</div>}
            {Array.isArray(rootState) && rows.length === 0 && <div className="tree-empty">{q ? 'No loaded file matches.' : 'Empty folder.'}</div>}
            {rows.map(({ e, depth }) => {
              const isOpen = expandedSet.has(e.path) || (!!q && e.dir)
              const st = e.dir ? dirs[e.path] : undefined
              const badge = fileBadge(e.name, e.dir)
              const gm = gitMarks.files.get(e.path)
              return (
                <div
                  key={e.path}
                  data-path={e.path}
                  className={cls('trow', sel === e.path && 'sel', menu.openKey === e.path && 'ctx', e.hidden && 'hidden-file', gm && `g-${gm}`)}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  title={e.path}
                  onClick={() => {
                    setSel(e.path)
                    e.dir ? toggle(e.path) : openFile(e.path)
                  }}
                  onDoubleClick={() => e.dir && goRoot(e.path)}
                  onContextMenu={(ev) => {
                    setSel(e.path)
                    menu.open(ev, itemsFor(e), e.path)
                  }}
                >
                  {e.dir ? <IChevron className={cls('chev', isOpen && 'open')} /> : <span style={{ width: 12, flex: 'none' }} />}
                  {e.dir ? (
                    isOpen ? <IFolderOpen className="folder" /> : <IFolder className="folder" />
                  ) : (
                    <span className="ftag" style={{ color: badge.color }}>{badge.label}</span>
                  )}
                  <span className="name trunc">{e.name}</span>
                  {e.symlink && <span className="dim mono" style={{ fontSize: 10 }}>↪</span>}
                  {st === 'loading' && <span className="loading">…</span>}
                  {gm ? <span className={cls('gm', `gm-${gm}`)}>{gm}</span> : e.dir && gitMarks.dirsWith.has(e.path) ? <span className="gdot" /> : null}
                </div>
              )
            })}
          </div>
        </>
      )}

      {open && (
        <>
          {!maxed && <HResizer size={previewH} setSize={setPreviewH} min={140} max={1400} />}
          <div className="col" style={maxed ? { flex: 1 } : { height: previewH, flex: 'none', maxHeight: 'calc(100% - 140px)' }}>
            <FilePreview
              path={open}
              root={root}
              onClose={() => {
                setOpen(null)
                setMaxed(false)
              }}
              onOpen={(p) => openFile(p)}
              maximized={maxed}
              onToggleMax={() => setMaxed((m) => !m)}
            />
          </div>
        </>
      )}
      {menu.node}
    </div>
  )
}
