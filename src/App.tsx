import { useEffect } from 'react'
import { StoreProvider, useStore, SPACES, type RightTab } from './store'
import { ToastHost, usePersist, VResizer } from './components/ui'
import { AgentsColumn, MachineTag } from './components/AgentsColumn'
import { MACHINES } from './lib/mock'
import { TerminalColumn } from './components/TerminalColumn'
import { FilesTab } from './components/FilesTab'
import { GitTab } from './components/GitTab'
import { AgentTab } from './components/AgentTab'
import { IPanelLeft, IPanelRight, ISearch } from './components/icons'
import { cls } from './lib/util'

const RTABS: { id: RightTab; label: string }[] = [
  { id: 'files', label: 'Files' },
  { id: 'git', label: 'Git' },
  { id: 'agent', label: 'Agent' },
]

function Shell() {
  const { rightTab, setRightTab, activeSpace, agents } = useStore()
  const [leftW, setLeftW] = usePersist('leftW', 288)
  const [rightW, setRightW] = usePersist('rightW', 480)
  const [showLeft, setShowLeft] = usePersist('showLeft', true)
  const [showRight, setShowRight] = usePersist('showRight', true)
  const space = SPACES.find((s) => s.id === activeSpace)
  const blocked = agents.filter((a) => a.status === 'blocked').length

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'b' && !e.shiftKey) {
        e.preventDefault()
        setShowLeft((v) => !v)
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setShowRight((v) => !v)
      } else if (e.altKey && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault()
        setShowRight(true)
        setRightTab(RTABS[Number(e.key) - 1].id)
      } else if (e.altKey && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
        e.preventDefault()
        setShowRight(true)
        setRightTab(RTABS[Number(e.code.slice(-1)) - 1].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setShowLeft, setShowRight, setRightTab])

  return (
    <div className="app">
      <header className="titlebar">
        <div className="lights">
          <i style={{ background: '#ff5f57' }} />
          <i style={{ background: '#febc2e' }} />
          <i style={{ background: '#28c840' }} />
        </div>
        <div className="brand">
          <span className="mark">
            <i /><i /><i /><i />
          </span>
          herdr
        </div>
        <div className="navcell">
          <span className="n">SPACE</span>
          <span style={{ color: 'var(--fg)' }}>{space?.name}</span>
        </div>
        <div className="navcell">
          <span className="n">LAYOUT</span>
          <span style={{ color: 'var(--fg)' }}>three-column</span>
        </div>
        <div className="navcell machines-nav">
          <span className="n">MACHINES</span>
          {MACHINES.map((m) => (
            <MachineTag key={m.id} id={m.id} />
          ))}
        </div>
        <div className="spacer" />
        <div className="navcell" style={{ gap: 10 }}>
          <ISearch width={13} height={13} />
          Search
          <span className="kbd">⌘K</span>
        </div>
        {blocked > 0 && (
          <div className="navcell" style={{ color: 'var(--blocked)' }}>
            <span className="dot blocked" style={{ width: 6, height: 6 }} />
            {blocked} waiting
          </div>
        )}
        <div className="row" style={{ padding: '0 8px', gap: 2 }}>
          <button className={cls('iconbtn', showLeft && 'on')} onClick={() => setShowLeft((v) => !v)} title="Toggle agents (⌘B)">
            <IPanelLeft />
          </button>
          <button className={cls('iconbtn', showRight && 'on')} onClick={() => setShowRight((v) => !v)} title="Toggle panel (⌘J)">
            <IPanelRight />
          </button>
        </div>
      </header>

      <div className="cols">
        {showLeft && (
          <>
            <div style={{ width: leftW, flex: 'none', display: 'flex', minHeight: 0 }}>
              <AgentsColumn />
            </div>
            <VResizer width={leftW} setWidth={setLeftW} min={220} max={440} dir={1} />
          </>
        )}
        <TerminalColumn />
        {showRight && (
          <>
            <VResizer width={rightW} setWidth={setRightW} min={340} max={1000} dir={-1} />
            <div className="pane-col" style={{ width: rightW, flex: 'none' }}>
              <div className="rtabs">
                {RTABS.map((t, i) => (
                  <button key={t.id} className={cls('navcell', rightTab === t.id && 'on')} onClick={() => setRightTab(t.id)} title={`Alt+${i + 1}`}>
                    <span className="n">{String(i + 1).padStart(2, '0')}</span>
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="rbody">
                <div className="rpage" hidden={rightTab !== 'files'}>
                  <FilesTab />
                </div>
                <div className="rpage" hidden={rightTab !== 'git'}>
                  <GitTab active={rightTab === 'git'} />
                </div>
                <div className="rpage" hidden={rightTab !== 'agent'}>
                  <AgentTab />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default function App() {
  return (
    <ToastHost>
      <StoreProvider>
        <Shell />
      </StoreProvider>
    </ToastHost>
  )
}
