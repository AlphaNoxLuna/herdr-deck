import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, SPACES } from '../store'
import { ACCOUNTS, MACHINES, PROGRAMS, STATUS_LABEL, type Account, type Agent, type Window } from '../lib/mock'
import { ago, cls, copyText, duration, kfmt, num } from '../lib/util'
import { usePersist, useNow, useToast } from './ui'
import { ctxUsed, MachineTag, ProgramTile } from './AgentsColumn'

const BUCKET_MIN = 10
const AUTO_COMPACT = 0.8

function Card({ n, title, right, children, pad = true }: { n: string; title: string; right?: React.ReactNode; children: React.ReactNode; pad?: boolean }) {
  return (
    <section className="card">
      <div className="ch">
        <span className="label">
          <span className="n">{n}</span>
          {title}
        </span>
        <span className="grow" />
        {right}
      </div>
      {pad ? <div className="cb">{children}</div> : children}
    </section>
  )
}

function ContextCard({ a }: { a: Agent }) {
  const [hover, setHover] = useState<string | null>(null)
  const used = ctxUsed(a)
  const pct = used / a.contextWindow
  const left = Math.max(0, a.contextWindow * AUTO_COMPACT - used)
  return (
    <Card n="02" title="Context window" right={<span className="mono dim" style={{ fontSize: 11 }}>{a.model}</span>}>
      <div className="row" style={{ alignItems: 'baseline' }}>
        <span className="big">
          {kfmt(used)}
          <span className="of">/ {kfmt(a.contextWindow)}</span>
        </span>
        <span className="grow" />
        <span className="mono" style={{ fontSize: 18, color: pct > AUTO_COMPACT ? 'var(--warn)' : 'var(--fg)' }}>{(pct * 100).toFixed(1)}%</span>
      </div>
      <div className="stack-wrap" style={{ margin: '24px 0 12px' }}>
        <div className="stack" style={{ margin: 0 }}>
          {a.context
            .filter((p) => p.tokens > 0)
            .map((p) => (
              <i
                key={p.key}
                style={{ width: `${(p.tokens / a.contextWindow) * 100}%`, background: p.color, opacity: hover && hover !== p.key ? 0.35 : 1 }}
                onMouseEnter={() => setHover(p.key)}
                onMouseLeave={() => setHover(null)}
                title={`${p.label}: ${num(p.tokens)} tokens`}
              />
            ))}
          <i className="free" title={`Free: ${num(a.contextWindow - used)} tokens`} />
        </div>
        <div className="mark" style={{ left: `${AUTO_COMPACT * 100}%` }}>
          <span>auto-compact</span>
        </div>
      </div>
      <div className="legend">
        {a.context.map((p) => (
          <div key={p.key} style={{ display: 'contents' }} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <span className="sw" style={{ background: p.color }} />
            <span style={{ color: hover === p.key ? 'var(--fg)' : 'var(--muted)' }}>{p.label}</span>
            <span className="lv">{kfmt(p.tokens)}</span>
            <span className="lp">{((p.tokens / a.contextWindow) * 100).toFixed(1)}%</span>
          </div>
        ))}
        <span className="sw" style={{ background: 'repeating-linear-gradient(135deg,#2a2f36 0 2px,#15181b 2px 4px)' }} />
        <span className="muted">Free space</span>
        <span className="lv">{kfmt(a.contextWindow - used)}</span>
        <span className="lp">{((1 - pct) * 100).toFixed(1)}%</span>
      </div>
      <div className="mono dim" style={{ fontSize: 11, marginTop: 12 }}>
        {left > 0 ? `≈${kfmt(left)} tokens until auto-compact` : 'Past the auto-compact threshold'}
      </div>
    </Card>
  )
}

function WindowMeter({ w, now }: { w: Window; now: number }) {
  const parts = MACHINES.filter((m) => (w.byMachine[m.id] ?? 0) > 0)
  return (
    <div className="meter">
      <span className="name">{w.label}</span>
      <span className="val">
        {w.pct}% <span className="dim">· resets {duration(w.resetsAt - now)}</span>
      </span>
      <span className="mbar" title={parts.map((m) => `${m.name} ${w.byMachine[m.id]}%`).join(' · ')}>
        {parts.map((m) => (
          <i key={m.id} style={{ width: `${w.byMachine[m.id]}%`, background: m.color }} />
        ))}
      </span>
      {w.pct >= 80 && (
        <span className="sub" style={{ color: 'var(--warn)' }}>
          ▲ near the limit
        </span>
      )}
    </div>
  )
}

function AccountBlock({ acc, mine, now }: { acc: Account; mine: boolean; now: number }) {
  const { agents } = useStore()
  const users = agents.filter((a) => a.account === acc.id)
  const machines = MACHINES.filter((m) => users.some((a) => a.machine === m.id))
  return (
    <div className={cls('acct', mine && 'mine')}>
      <div className="row">
        <ProgramTile id={acc.program} size={16} />
        <span style={{ fontWeight: 500 }}>{acc.provider}</span>
        <span className="pill" style={{ height: 18 }}>{acc.plan}</span>
        {mine && <span className="pill working" style={{ height: 18 }}>this agent</span>}
        <span className="grow" />
        {machines.map((m) => (
          <MachineTag key={m.id} id={m.id} />
        ))}
      </div>
      <div className="who">
        {acc.identity} · {users.length} agent{users.length === 1 ? '' : 's'}
        {machines.length > 1 && ` · same login on ${machines.length} machines, counted once`}
      </div>
      {acc.kind === 'subscription' ? (
        <>
          {acc.windows.map((w) => (
            <WindowMeter key={w.label} w={w} now={now} />
          ))}
          {machines.length > 1 && (
            <div className="mlegend">
              {machines.map((m) => (
                <span key={m.id}>
                  <i style={{ background: m.color }} />
                  {m.name}
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        <ApiBlock acc={acc} />
      )}
    </div>
  )
}

function ApiBlock({ acc }: { acc: Extract<Account, { kind: 'api' }> }) {
  const budget = acc.budgetMonth
  return (
    <>
      <div className="apigrid">
        <div>
          <span className="label">Today</span>
          <span className="v">${acc.spendToday.toFixed(2)}</span>
          <span className="d">{kfmt(acc.tokensToday)} tokens</span>
        </div>
        <div>
          <span className="label">This month</span>
          <span className="v">${acc.spendMonth.toFixed(0)}</span>
          <span className="d">{budget ? `of $${budget} budget` : 'no budget set'}</span>
        </div>
        <div>
          <span className="label">Rate limit</span>
          <span className="v">{Math.round(acc.tpmLeft * 100)}%</span>
          <span className="d">tokens/min left</span>
        </div>
      </div>
      {budget !== null && (
        <div className="meter">
          <span className="name">Monthly budget</span>
          <span className="val">{Math.round((acc.spendMonth / budget) * 100)}%</span>
          <span className="mbar">
            {MACHINES.filter((m) => acc.byMachine[m.id]).map((m) => (
              <i key={m.id} style={{ width: `${(acc.spendMonth / budget) * 100}%`, background: m.color }} />
            ))}
          </span>
        </div>
      )}
      <div className="note">Pay as you go: no 5h or weekly window. Spend is estimated from token counts × list price.</div>
    </>
  )
}

function AccountsCard({ n, current }: { n: string; current?: Agent }) {
  const now = useNow(1000)
  const list = current ? [...ACCOUNTS].sort((a, b) => Number(b.id === current.account) - Number(a.id === current.account)) : ACCOUNTS
  return (
    <Card n={n} title="Accounts & limits" right={<span className="mono dim" style={{ fontSize: 11 }}>per login, all machines</span>}>
      <div className="col" style={{ gap: 14 }}>
        {list.map((acc) => (
          <AccountBlock key={acc.id} acc={acc} mine={acc.id === current?.account} now={now} />
        ))}
      </div>
    </Card>
  )
}

function ActivityChart({ data, now }: { data: number[]; now: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(400)
  const [hi, setHi] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const h = 130
  const pad = { l: 34, r: 8, t: 10, b: 20 }
  const iw = Math.max(10, w - pad.l - pad.r)
  const ih = h - pad.t - pad.b
  const max = Math.max(1, ...data)
  const nice = (() => {
    const e = Math.pow(10, Math.floor(Math.log10(max)))
    const m = max / e
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e
  })()
  const X = (i: number) => pad.l + (i / (data.length - 1)) * iw
  const Y = (v: number) => pad.t + ih - (v / nice) * ih
  const line = data.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('')
  const area = `${line}L${X(data.length - 1)} ${pad.t + ih}L${X(0)} ${pad.t + ih}Z`
  const ticks = [0, nice / 2, nice]
  const hours = (data.length * BUCKET_MIN) / 60
  const t = (i: number) => new Date(now - (data.length - 1 - i) * BUCKET_MIN * 60_000)
  const hm = (d: Date) => d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg
        className="chart"
        width={w}
        height={h}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (data.length - 1))
          setHi(i >= 0 && i < data.length ? i : null)
        }}
        onMouseLeave={() => setHi(null)}
      >
        <defs>
          <linearGradient id="actfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line className="gl" x1={pad.l} x2={pad.l + iw} y1={Y(v)} y2={Y(v)} />
            <text className="ax" x={pad.l - 6} y={Y(v) + 3} textAnchor="end">{kfmt(v)}</text>
          </g>
        ))}
        {[0, 1, 2, 3].map((k) => {
          const i = Math.round((k / 3) * (data.length - 1))
          return (
            <text key={k} className="ax" x={X(i)} y={h - 5} textAnchor={k === 0 ? 'start' : k === 3 ? 'end' : 'middle'}>
              {k === 3 ? 'now' : `-${Math.round(hours - (k / 3) * hours)}h`}
            </text>
          )
        })}
        <path d={area} fill="url(#actfill)" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
        {hi !== null && (
          <g>
            <line x1={X(hi)} x2={X(hi)} y1={pad.t} y2={pad.t + ih} stroke="var(--fg-2)" strokeWidth={1} strokeDasharray="2 3" />
            <circle cx={X(hi)} cy={Y(data[hi])} r={4.5} fill="var(--accent)" stroke="var(--panel-2)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hi !== null && (
        <div className="tip" style={{ left: X(hi), top: Y(data[hi]) }}>
          <span className="dim">{hm(new Date(t(hi).getTime() - BUCKET_MIN * 60_000))}–{hm(t(hi))}</span> · {num(data[hi])} tokens
        </div>
      )}
    </div>
  )
}

function ThisAgent({ a }: { a: Agent }) {
  const { agents, selectAgent, requestFile } = useStore()
  const toast = useToast()
  const now = useNow(1000)
  const space = SPACES.find((s) => s.id === a.space)
  const parent = a.parent ? agents.find((x) => x.id === a.parent) : undefined
  const helpers = agents.filter((x) => x.parent === a.id)
  const maxTool = Math.max(...a.tools.map((t) => t.count))
  const totalTokens = a.tokens.input + a.tokens.output
  const account = ACCOUNTS.find((x) => x.id === a.account)
  const cacheHit = a.tokens.cacheRead / Math.max(1, a.tokens.cacheRead + a.tokens.input + a.tokens.cacheWrite)

  return (
    <>
      <section className="card">
        <div className="ahero">
          <div className="row">
            <ProgramTile id={a.program} size={22} />
            <span className="muted">{PROGRAMS[a.program].name}</span>
            <span className="grow" />
            <span className={cls('pill', a.status)}>
              {a.status === 'working' && <span className="dot working" style={{ width: 6, height: 6 }} />}
              {STATUS_LABEL[a.status]} · {a.status === 'working' ? duration(now - a.since) : ago(a.since, now)}
            </span>
          </div>
          <div className="t">{a.title}</div>
          <div className="kv">
            <span className="k">terminal</span>
            <span className="v link" onClick={() => (copyText(a.address), toast(<>Copied <b>{a.address}</b></>))} title="Copy address">
              {a.address}
            </span>
            <span className="k">machine</span>
            <span className="v">
              <MachineTag id={a.machine} host />
            </span>
            <span className="k">account</span>
            <span className="v">
              {account?.provider} · {account?.plan} · {account?.identity}
            </span>
            <span className="k">space</span>
            <span className="v">
              <span className="space-mark" style={{ background: space?.color, display: 'inline-grid', width: 12, height: 12, fontSize: 8, marginRight: 6, verticalAlign: -1 }}>
                {space?.name[0].toUpperCase()}
              </span>
              {space?.name} · {a.branch}
            </span>
            <span className="k">session</span>
            <span className="v">{duration(now - a.startedAt)} · {a.turns} turns</span>
            {parent && (
              <>
                <span className="k">helper of</span>
                <span className="v link" onClick={() => selectAgent(parent.id)}>
                  {parent.address} · {parent.title}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="stats">
          <div className="stat-tile">
            <span className="label">Tokens</span>
            <span className="v">{kfmt(totalTokens)}</span>
            <span className="d">
              in {kfmt(a.tokens.input)} · out {kfmt(a.tokens.output)}
            </span>
          </div>
          <div className="stat-tile">
            <span className="label">Cost</span>
            <span className="v">${a.cost.toFixed(2)}</span>
            <span className="d">≈ ${(a.cost / Math.max(1, a.turns)).toFixed(2)} / turn</span>
          </div>
          <div className="stat-tile">
            <span className="label">Cache read</span>
            <span className="v">{kfmt(a.tokens.cacheRead)}</span>
            <span className="d">hit rate {(cacheHit * 100).toFixed(0)}%</span>
          </div>
          <div className="stat-tile">
            <span className="label">Cache write</span>
            <span className="v">{kfmt(a.tokens.cacheWrite)}</span>
            <span className="d">{a.tools.reduce((s, t) => s + t.count, 0)} tool calls</span>
          </div>
        </div>
      </section>

      <ContextCard a={a} />

      <Card n="03" title="Activity" right={<span className="mono dim" style={{ fontSize: 11 }}>tokens / {BUCKET_MIN} min</span>}>
        <ActivityChart data={a.activity} now={now} />
      </Card>

      <Card n="04" title="Tool calls">
        <div className="bars">
          {[...a.tools]
            .sort((x, y) => y.count - x.count)
            .map((t, i) => (
              <div key={t.name} style={{ display: 'contents' }} title={`${t.name}: ${t.count} calls`}>
                <span className="bl trunc">{t.name}</span>
                <span className="bt">
                  <i className={cls(i === 0 && 'top')} style={{ width: `${(t.count / maxTool) * 100}%` }} />
                </span>
                <span className="bv">{t.count}</span>
              </div>
            ))}
        </div>
      </Card>

      <Card n="05" title="Timeline">
        <div className="tl">
          {[...a.timeline].reverse().map((t, i) => (
            <div className="tli" key={i}>
              <span className={cls('td', t.state)} />
              <span className="tp">{t.prompt}</span>
              <span className="tm">
                {t.state === 'running' ? duration(now - t.start) : t.state === 'waiting' ? 'waiting on you' : duration(t.dur)}
                <br />
                {ago(t.start, now)} ago
              </span>
            </div>
          ))}
        </div>
      </Card>

      {a.files.length > 0 && (
        <Card n="06" title="Files touched" right={<span className="mono dim" style={{ fontSize: 11 }}>R read · E edit · W write</span>}>
          <div className="touched">
            {a.files.map((f) => (
              <div key={f.path} className="frow" onClick={() => requestFile(f.path)} title="Open in Files">
                <span className={cls('op', f.op)}>{f.op}</span>
                <span className="fn trunc">{f.path}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {helpers.length > 0 && (
        <Card n="07" title="Helpers">
          <div className="touched">
            {helpers.map((h) => (
              <div key={h.id} className="frow" onClick={() => selectAgent(h.id)}>
                <span className={cls('dot', h.status)} />
                <span className="fn trunc grow">{h.title}</span>
                <span className="mono dim" style={{ fontSize: 11 }}>
                  {h.address} · {kfmt(ctxUsed(h))}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <AccountsCard n="08" current={a} />
    </>
  )
}

function AllAgents({ onPick }: { onPick: () => void }) {
  const { agents, agent, selectAgent } = useStore()
  const total = agents.reduce(
    (s, a) => ({ tokens: s.tokens + a.tokens.input + a.tokens.output, cost: s.cost + a.cost, ctx: s.ctx + ctxUsed(a) }),
    { tokens: 0, cost: 0, ctx: 0 },
  )
  const sorted = useMemo(() => [...agents].sort((x, y) => y.cost - x.cost), [agents])
  return (
    <>
      <section className="card">
        <div className="stats" style={{ borderTop: 0 }}>
          <div className="stat-tile">
            <span className="label">Agents</span>
            <span className="v">{agents.length}</span>
            <span className="d">{agents.filter((a) => a.status === 'working').length} working · {agents.filter((a) => a.status === 'blocked').length} need you</span>
          </div>
          <div className="stat-tile">
            <span className="label">Spend today</span>
            <span className="v">${total.cost.toFixed(2)}</span>
            <span className="d">{kfmt(total.tokens)} tokens</span>
          </div>
        </div>
      </section>
      <Card n="01" title="By agent" pad={false}>
        <table className="alltable">
          <thead>
            <tr>
              <th>Agent</th>
              <th>Context</th>
              <th>Tokens</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((a) => {
              const pct = ctxUsed(a) / a.contextWindow
              return (
                <tr
                  key={a.id}
                  className={cls('click', a.id === agent.id && 'sel')}
                  onClick={() => {
                    selectAgent(a.id)
                    onPick()
                  }}
                >
                  <td style={{ maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <span className={cls('dot', a.status)} style={{ display: 'inline-block', width: 7, height: 7, marginRight: 7, verticalAlign: 0 }} />
                    {a.parent ? '↳ ' : ''}
                    {a.machine !== 'local' && <span style={{ marginRight: 6 }}><MachineTag id={a.machine} /></span>}
                    {a.title}
                  </td>
                  <td>
                    <span className="minibar">
                      <i style={{ width: `${pct * 100}%`, background: pct > AUTO_COMPACT ? 'var(--warn)' : undefined }} />
                    </span>
                    {Math.round(pct * 100)}%
                  </td>
                  <td>{kfmt(a.tokens.input + a.tokens.output)}</td>
                  <td>${a.cost.toFixed(2)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
      <AccountsCard n="02" />
    </>
  )
}

export function AgentTab() {
  const { agent } = useStore()
  const [view, setView] = usePersist<'one' | 'all'>('agentView', 'one')
  return (
    <div className="col" style={{ flex: 1 }}>
      <div className="subtabs">
        <button className={cls('subtab', view === 'one' && 'on')} onClick={() => setView('one')}>
          <span className={cls('dot', agent.status)} style={{ width: 6, height: 6 }} />
          This agent
        </button>
        <button className={cls('subtab', view === 'all' && 'on')} onClick={() => setView('all')}>
          All agents
        </button>
      </div>
      <div className="ascroll" key={view === 'one' ? agent.id : 'all'}>{view === 'one' ? <ThisAgent a={agent} /> : <AllAgents onPick={() => setView('one')} />}</div>
    </div>
  )
}
