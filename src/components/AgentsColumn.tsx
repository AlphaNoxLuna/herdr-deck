import { useMemo, useState } from 'react'
import { useStore, SPACES } from '../store'
import { LIMITS, PROGRAMS, STATUS_LABEL, STATUS_ORDER, type Agent, type Status } from '../lib/mock'
import { ago, cls, duration } from '../lib/util'
import { usePersist, useNow } from './ui'
import { IChevronDown } from './icons'

type Filter = 'all' | 'space' | Status

export function ProgramTile({ id, size = 18 }: { id: keyof typeof PROGRAMS; size?: number }) {
  const p = PROGRAMS[id]
  return (
    <span className="tile" style={{ background: p.tile, color: p.fg, width: size, height: size, fontSize: size * 0.56 }} title={p.name}>
      {p.letter}
    </span>
  )
}

export const ctxUsed = (a: Agent) => a.context.reduce((s, p) => s + p.tokens, 0)

function AgentRow({ a, helper, now, children }: { a: Agent; helper?: boolean; now: number; children?: React.ReactNode }) {
  const { agent, selectAgent } = useStore()
  const used = ctxUsed(a)
  const pct = Math.min(100, (used / a.contextWindow) * 100)
  const space = SPACES.find((s) => s.id === a.space)
  return (
    <>
      <button className={cls('agent', a.status, helper && 'helper', agent.id === a.id && 'sel')} onClick={() => selectAgent(a.id)} title={`${a.title}\n${a.address} · ${a.model}`}>
        <span className={cls('dot', a.status)} />
        <ProgramTile id={a.program} />
        <span className="title trunc">{a.title}</span>
        <span className="time">{a.status === 'working' ? duration(now - a.since) : ago(a.since, now)}</span>
        <span className="meta">
          <span className="trunc grow">
            {helper ? a.address : `${space?.name ?? ''} · ${a.branch}`}
          </span>
          <span className={cls('ctxbar', pct > 75 && 'hi')} title={`context ${Math.round(pct)}%`}>
            <i style={{ width: `${pct}%` }} />
          </span>
        </span>
        {a.status === 'blocked' && a.ask && (
          <span className="ask trunc">
            {a.ask.tool}: {a.ask.detail}
          </span>
        )}
      </button>
      {children}
    </>
  )
}

export function AgentsColumn() {
  const { agents, activeSpace } = useStore()
  const now = useNow(1000)
  const [filter, setFilter] = usePersist<Filter>('agentFilter', 'all')
  const [folded, setFolded] = usePersist<Record<string, boolean>>('folded', { idle: false })
  const [helpersOpen, setHelpersOpen] = useState<Record<string, boolean>>({})

  const top = agents.filter((a) => !a.parent)
  const helpersOf = (id: string) => agents.filter((a) => a.parent === id)
  const visible = useMemo(
    () => top.filter((a) => (filter === 'all' ? true : filter === 'space' ? a.space === activeSpace : a.status === filter)),
    [top, filter, activeSpace],
  )
  const count = (s: Status) => top.filter((a) => a.status === s).length

  return (
    <div className="pane-col" style={{ width: '100%' }}>
      <div className="sect-head">
        <span className="label">
          <span className="n">01</span>Agents
        </span>
        <span className="label dim">{top.length}</span>
        <span className="grow" />
        {count('blocked') > 0 && <span className="pill blocked">{count('blocked')} need you</span>}
      </div>
      <div className="filters">
        {(['all', 'space', 'blocked', 'working'] as Filter[]).map((f) => (
          <button key={f} className={cls('chip', filter === f && 'on')} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'space' ? 'This space' : STATUS_LABEL[f as Status]}
            {f !== 'all' && f !== 'space' && <span className="c">{count(f as Status)}</span>}
          </button>
        ))}
      </div>
      <div className="agents-scroll">
        {STATUS_ORDER.map((s) => {
          const list = visible.filter((a) => a.status === s)
          if (!list.length) return null
          const isFolded = folded[s]
          return (
            <section key={s}>
              <button className={cls('group-head', isFolded && 'folded')} onClick={() => setFolded({ ...folded, [s]: !isFolded })}>
                <IChevronDown className="chev" />
                <span className={cls('dot', s)} style={{ width: 6, height: 6 }} />
                <span className="label">{STATUS_LABEL[s]}</span>
                <span className="count">{list.length}</span>
              </button>
              {!isFolded &&
                list.map((a) => {
                  const hs = helpersOf(a.id)
                  const open = helpersOpen[a.id] ?? true
                  const needs = hs.some((h) => h.status === 'blocked')
                  return (
                    <AgentRow key={a.id} a={a} now={now}>
                      {hs.length > 0 && (open || needs) && hs.map((h) => <AgentRow key={h.id} a={h} helper now={now} />)}
                      {hs.length > 0 && (
                        <button className="helpers-toggle" style={{ marginLeft: 49 }} onClick={() => setHelpersOpen({ ...helpersOpen, [a.id]: !open })}>
                          {open ? '− hide' : '+ show'} {hs.length} helper{hs.length > 1 ? 's' : ''}
                        </button>
                      )}
                    </AgentRow>
                  )
                })}
            </section>
          )
        })}
        {!visible.length && <div className="tree-empty">No agents match this filter.</div>}
      </div>
      <UsageFoot now={now} />
    </div>
  )
}

function UsageFoot({ now }: { now: number }) {
  const { setRightTab } = useStore()
  const rows = LIMITS.flatMap((p) => p.items.slice(0, 2).map((it) => ({ ...it, provider: p.provider })))
  return (
    <div className="usage-foot" onClick={() => setRightTab('agent')} style={{ cursor: 'pointer' }} title="Open the Agent tab">
      {rows.map((r) => (
        <div className="meter" key={r.provider + r.label}>
          <span className="name">
            {r.provider} · {r.label}
          </span>
          <span className="val">{r.pct}%</span>
          <span className={cls('bar', r.pct >= 90 ? 'hot' : r.pct >= 70 && 'warn')}>
            <i style={{ width: `${r.pct}%` }} />
          </span>
          {r.label.startsWith('5h') && <span className="sub">resets in {duration(r.resetsAt - now)}</span>}
        </div>
      ))}
    </div>
  )
}
