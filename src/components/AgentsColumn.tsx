import { useMemo, useState } from 'react'
import { useStore, SPACES } from '../store'
import { MACHINES, PROGRAMS, STATUS_LABEL, STATUS_ORDER, type Agent, type Status } from '../lib/mock'
import { ago, cls, duration } from '../lib/util'
import { usePersist, useNow } from './ui'
import { IChevronDown } from './icons'

type Filter = 'all' | 'space' | Status
type GroupBy = 'status' | 'machine'

export function ProgramTile({ id, size = 18 }: { id: keyof typeof PROGRAMS; size?: number }) {
  const p = PROGRAMS[id]
  return (
    <span className="tile" style={{ background: p.tile, color: p.fg, width: size, height: size, fontSize: size * 0.56 }} title={p.name}>
      {p.letter}
    </span>
  )
}

/** Machine identity: a colored square plus its name. */
export function MachineTag({ id, host }: { id: string; host?: boolean }) {
  const m = MACHINES.find((x) => x.id === id)
  if (!m) return null
  return (
    <span className={cls('mtag', !m.online && 'off')} title={`${m.name}${m.host ? ` · ${m.host}` : ''} · ${m.os}${m.online ? '' : ' · offline'}`}>
      <i style={{ background: m.color }} />
      {m.name}
      {host && m.host && <span className="dim">{m.host}</span>}
    </span>
  )
}

export const ctxUsed = (a: Agent) => a.context.reduce((s, p) => s + p.tokens, 0)

function AgentRow({ a, helper, now, showMachine, children }: { a: Agent; helper?: boolean; now: number; showMachine: boolean; children?: React.ReactNode }) {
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
          {showMachine && !helper && a.machine !== 'local' && <MachineTag id={a.machine} />}
          <span className="trunc grow">{helper ? a.address : `${space?.name ?? ''} · ${a.branch}`}</span>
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
  const [groupBy, setGroupBy] = usePersist<GroupBy>('groupBy', 'status')
  const [folded, setFolded] = usePersist<Record<string, boolean>>('folded', {})
  const [helpersOpen, setHelpersOpen] = useState<Record<string, boolean>>({})

  const top = agents.filter((a) => !a.parent)
  const helpersOf = (id: string) => agents.filter((a) => a.parent === id)
  const visible = useMemo(
    () => top.filter((a) => (filter === 'all' ? true : filter === 'space' ? a.space === activeSpace : a.status === filter)),
    [top, filter, activeSpace],
  )
  const count = (s: Status) => top.filter((a) => a.status === s).length
  const rank = (a: Agent) => STATUS_ORDER.indexOf(a.status)

  const groups =
    groupBy === 'status'
      ? STATUS_ORDER.map((s) => ({ key: s, list: visible.filter((a) => a.status === s), head: <StatusHead s={s} /> }))
      : MACHINES.map((m) => ({
          key: 'm:' + m.id,
          list: visible.filter((a) => a.machine === m.id).sort((x, y) => rank(x) - rank(y)),
          head: <MachineHead id={m.id} />,
        }))

  const renderAgent = (a: Agent) => {
    const hs = helpersOf(a.id)
    const open = helpersOpen[a.id] ?? true
    const needs = hs.some((h) => h.status === 'blocked')
    return (
      <AgentRow key={a.id} a={a} now={now} showMachine={groupBy === 'status'}>
        {hs.length > 0 && (open || needs) && hs.map((h) => <AgentRow key={h.id} a={h} helper now={now} showMachine={false} />)}
        {hs.length > 0 && (
          <button className="helpers-toggle" style={{ marginLeft: 49, display: 'block' }} onClick={() => setHelpersOpen({ ...helpersOpen, [a.id]: !open })}>
            {open ? '− hide' : '+ show'} {hs.length} helper{hs.length > 1 ? 's' : ''}
          </button>
        )}
      </AgentRow>
    )
  }

  return (
    <div className="pane-col" style={{ width: '100%' }}>
      <div className="sect-head">
        <span className="label">
          <span className="n">01</span>Agents
        </span>
        <span className="label dim">{top.length}</span>
        <span className="grow" />
        <div className="seg" title="Group agents by">
          <button className={cls(groupBy === 'status' && 'on')} onClick={() => setGroupBy('status')}>
            Status
          </button>
          <button className={cls(groupBy === 'machine' && 'on')} onClick={() => setGroupBy('machine')}>
            Machine
          </button>
        </div>
      </div>
      <div className="filters">
        {(['all', 'space', 'blocked', 'working'] as Filter[]).map((f) => (
          <button key={f} className={cls('chip', filter === f && 'on')} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'space' ? 'Space' : STATUS_LABEL[f as Status]}
            {f !== 'all' && f !== 'space' && <span className="c">{count(f as Status)}</span>}
          </button>
        ))}
      </div>
      <div className="agents-scroll">
        {groups.map((g) => {
          if (!g.list.length && groupBy === 'status') return null
          const isFolded = folded[g.key]
          return (
            <section key={g.key}>
              <button className={cls('group-head', isFolded && 'folded')} onClick={() => setFolded({ ...folded, [g.key]: !isFolded })}>
                <IChevronDown className="chev" />
                {g.head}
                <span className="count">{g.list.length}</span>
              </button>
              {!isFolded && g.list.map(renderAgent)}
              {!isFolded && !g.list.length && <div className="tree-empty" style={{ padding: '4px 14px 8px 36px' }}>No agents here.</div>}
            </section>
          )
        })}
        {!visible.length && <div className="tree-empty">No agents match this filter.</div>}
      </div>
    </div>
  )
}

function StatusHead({ s }: { s: Status }) {
  return (
    <>
      <span className={cls('dot', s)} style={{ width: 6, height: 6 }} />
      <span className="label">{STATUS_LABEL[s]}</span>
    </>
  )
}

function MachineHead({ id }: { id: string }) {
  const m = MACHINES.find((x) => x.id === id)!
  return (
    <>
      <i style={{ width: 8, height: 8, borderRadius: 2, background: m.color, display: 'block', flex: 'none' }} />
      <span className="label" style={{ color: 'var(--fg-2)' }}>{m.name}</span>
      <span className="mono dim trunc" style={{ fontSize: 10.5 }}>
        {m.host ? `ssh · ${m.latency}ms` : 'local'}
      </span>
    </>
  )
}
