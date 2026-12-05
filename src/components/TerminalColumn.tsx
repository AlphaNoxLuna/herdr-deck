import { useEffect, useRef, useState } from 'react'
import { useStore, SPACES, TABS } from '../store'
import { MACHINES, PROGRAMS, STATUS_LABEL, type Line } from '../lib/mock'
import { cls, duration, kfmt } from '../lib/util'
import { useNow } from './ui'
import { IBranch, IMax, IPlus, ISplit, IX } from './icons'
import { ctxUsed, MachineTag, ProgramTile } from './AgentsColumn'

const SPIN = ['✻', '✶', '✳', '✢', '·', '✢', '✳', '✶']
const VERBS = ['Thinking', 'Reticulating', 'Weaving', 'Composing', 'Pondering']

function TermLine({ l }: { l: Line }) {
  switch (l.k) {
    case 'blank':
      return <div className="ln" />
    case 'user':
      return <div className="ln user">{l.t}</div>
    case 'tool':
      return (
        <div className="ln tool">
          <b>{l.t}</b>
          {l.arg && <span>({l.arg})</span>}
        </div>
      )
    case 'shell':
      return (
        <div className="ln shell">
          <span className="cwd">{l.cwd ?? '~'}</span> <span className="p">❯</span> {l.t}
        </div>
      )
    default:
      return <div className={cls('ln', l.k)}>{l.t}</div>
  }
}

export function TerminalColumn() {
  const { agents, agent, activeSpace, setActiveSpace, activeTab, setActiveTab, answer, send, draft, setDraft } = useStore()
  const now = useNow(120)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const [spaceMenu, setSpaceMenu] = useState<{ x: number; y: number } | false>(false)
  const [local, setLocal] = useState<Record<string, Line[]>>({})

  const space = SPACES.find((s) => s.id === activeSpace) ?? SPACES[0]
  const tabs = TABS.filter((t) => t.space === space.id)
  const tab = tabs.find((t) => t.id === activeTab) ?? tabs[0]
  // A helper has no pane of its own: show it as a peek over its parent's tab.
  const peek = agent.parent && agent.space === space.id && TABS.find((t) => t.agent === agent.parent)?.id === tab.id ? agent : null
  const shown = peek ?? (tab.agent ? agents.find((a) => a.id === tab.agent) : undefined)
  const lines: Line[] = [...(shown ? shown.transcript : (tab.shell ?? [])), ...(local[shown?.id ?? tab.id] ?? [])]

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, shown?.id, shown?.status, tab.id])

  // Paths inserted from other panels land in the prompt.
  useEffect(() => {
    if (draft) input.current?.focus()
  }, [draft])

  const submit = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    if (shown) send(shown.id, text)
    else {
      const key = tab.id
      setLocal((m) => ({
        ...m,
        [key]: [...(m[key] ?? []), { k: 'shell', t: text, cwd: space.folder }, { k: 'out', t: `zsh: prototype terminal, "${text.split(' ')[0]}" not run` }],
      }))
    }
  }

  const spin = SPIN[Math.floor(now / 120) % SPIN.length]
  const verb = shown ? VERBS[(shown.id.charCodeAt(1) + shown.turns) % VERBS.length] : ''

  return (
    <div className="pane-col center-col">
      <div className="tabstrip">
        <div style={{ position: 'relative', display: 'flex' }}>
          <button className="space-switch" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setSpaceMenu((v) => (v ? false : { x: r.left + 6, y: r.bottom + 2 }))
            }} title="Switch space">
            <span className="space-mark" style={{ background: space.color }}>{space.name[0].toUpperCase()}</span>
            {space.name}
            {space.machine !== 'local' && <MachineTag id={space.machine} />}
            <span className="dim">▾</span>
          </button>
          {spaceMenu && (
            <div className="ctxmenu" style={{ left: spaceMenu.x, top: spaceMenu.y, minWidth: 280 }} onMouseLeave={() => setSpaceMenu(false)}>
              {MACHINES.map((m) => [
                <div key={m.id} className="hd row" style={{ gap: 6 }}>
                  <i style={{ width: 6, height: 6, borderRadius: 2, background: m.color, display: 'block' }} />
                  {m.name}
                  <span style={{ marginLeft: 'auto', textTransform: 'none', letterSpacing: 0 }}>{m.host ? `${m.host} · ${m.latency}ms` : 'local'}</span>
                </div>,
                ...SPACES.filter((s) => s.machine === m.id).map((s) => {
                const st = agents.filter((a) => a.space === s.id && !a.parent)
                const worst = (['blocked', 'working', 'done', 'idle'] as const).find((x) => st.some((a) => a.status === x))
                return (
                  <button
                    key={s.id}
                    className="mi"
                    onClick={() => {
                      setActiveSpace(s.id)
                      setSpaceMenu(false)
                    }}
                  >
                    <span className="space-mark" style={{ background: s.color }}>{s.name[0].toUpperCase()}</span>
                    <span className="trunc">{s.name}</span>
                    {worst && <span className={cls('dot', worst)} style={{ marginLeft: 'auto' }} />}
                  </button>
                )
              }),
              ])}
            </div>
          )}
        </div>
        {tabs.map((t, i) => {
          const a = t.agent ? agents.find((x) => x.id === t.agent) : undefined
          return (
            <button key={t.id} className={cls('ttab', t.id === tab.id && 'on')} onClick={() => setActiveTab(t.id)}>
              <span className="n">{String(i + 1).padStart(2, '0')}</span>
              {a ? <span className={cls('dot', a.status)} style={{ width: 6, height: 6 }} /> : <span className="dim">$</span>}
              {t.title}
              <span className="x">
                <IX width={11} height={11} />
              </span>
            </button>
          )
        })}
        <button className="ttab" title="New tab">
          <IPlus width={13} height={13} />
        </button>
      </div>

      <div className={cls('paneframe', focused && 'focus')}>
        <div className="panehead">
          {shown ? <ProgramTile id={shown.program} size={16} /> : <ProgramTile id="shell" size={16} />}
          {space.machine !== 'local' && <MachineTag id={space.machine} />}
          <span className="trunc">{peek ? `peek · ${peek.address} · helper of ${agents.find((a) => a.id === peek.parent)?.address}` : space.folder}</span>
          <span className="row" style={{ gap: 5 }}>
            <IBranch width={12} height={12} style={{ color: 'var(--accent)' }} />
            <span className="branch">{shown?.branch ?? space.branch}</span>
          </span>
          <span className="grow" />
          {shown && (
            <>
              <span className="dim" title="context used">
                ctx {kfmt(ctxUsed(shown))}/{kfmt(shown.contextWindow)}
              </span>
              <span className={cls('pill', shown.status)}>
                {shown.status === 'working' && <span className={cls('dot', 'working')} style={{ width: 6, height: 6 }} />}
                {STATUS_LABEL[shown.status]}
              </span>
            </>
          )}
          <button className="iconbtn" title="Split right">
            <ISplit />
          </button>
          <button className="iconbtn" title="Zoom">
            <IMax />
          </button>
        </div>

        <div className="term" ref={scroller} onClick={() => input.current?.focus()}>
          {shown && (
            <div className="ln dim" style={{ marginBottom: 6 }}>
              {PROGRAMS[shown.program].name} · {shown.model} · {shown.address} · {shown.machine === 'local' ? '' : `${MACHINES.find((m) => m.id === shown.machine)?.host}:`}
              {shown.folder}
            </div>
          )}
          {lines.map((l, i) => (
            <TermLine key={i} l={l} />
          ))}
          {shown?.status === 'working' && (
            <div className="ln working">
              <span className="spin">{spin}</span> {verb}… <span className="hint">({duration(now - shown.since)} · ↑ {kfmt(shown.tokens.output)} tokens · esc to interrupt)</span>
            </div>
          )}
          {shown?.status === 'blocked' && shown.ask && (
            <div className="askbox">
              <div className="label" style={{ color: 'var(--blocked)' }}>
                {shown.ask.tool} command
              </div>
              <div className="q">
                <span className="cmd">{shown.ask.detail}</span>
              </div>
              <div className="q">Do you want to proceed?</div>
              <button className="opt k" onClick={() => answer(shown.id, 'yes')}>
                <span className="n">❯ 1.</span> Yes
              </button>
              <button className="opt" onClick={() => answer(shown.id, 'always')}>
                <span className="n">&nbsp; 2.</span> Yes, and don't ask again for <b>pnpm vitest</b> in this project
              </button>
              <button className="opt" onClick={() => answer(shown.id, 'no')}>
                <span className="n">&nbsp; 3.</span> No, and tell the agent what to do differently
              </button>
            </div>
          )}
          {shown && shown.status !== 'working' && shown.status !== 'blocked' && (
            <div className="ln dim">
              ✓ {STATUS_LABEL[shown.status].toLowerCase()} · {shown.turns} turns · ${shown.cost.toFixed(2)}
            </div>
          )}
        </div>

        <div className="prompt-line">
          <span className="p">{shown ? '>' : '❯'}</span>
          <input
            ref={input}
            value={draft}
            placeholder={shown ? `Message ${PROGRAMS[shown.program].name}…` : 'Type a command…'}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
              if (e.key === 'Escape') setDraft('')
            }}
          />
          {!focused && !draft && <span className="cursor" />}
          <span className="hint">⏎ send</span>
        </div>
      </div>
    </div>
  )
}
