import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './lib/api'
import { AGENTS, SPACES, TABS, type Agent } from './lib/mock'
import { usePersist } from './components/ui'

export type RightTab = 'files' | 'git' | 'agent'

type Store = {
  home: string
  cwd: string
  agents: Agent[]
  agent: Agent
  selectAgent: (id: string) => void
  activeSpace: string
  setActiveSpace: (id: string) => void
  activeTab: string
  setActiveTab: (id: string) => void
  rightTab: RightTab
  setRightTab: (t: RightTab) => void
  root: string
  setRoot: (p: string) => void
  draft: string
  setDraft: (s: string | ((s: string) => string)) => void
  fileRequest: { path: string; n: number } | null
  requestFile: (path: string) => void
  answer: (id: string, choice: 'yes' | 'always' | 'no') => void
  send: (id: string, text: string) => void
}

const Ctx = createContext<Store | null>(null)
export const useStore = () => {
  const s = useContext(Ctx)
  if (!s) throw new Error('no store')
  return s
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [env, setEnv] = useState({ home: '', cwd: '' })
  const [agents, setAgents] = useState<Agent[]>(AGENTS)
  const [agentId, setAgentId] = usePersist('agent', 'a1')
  const [activeSpace, setActiveSpace] = usePersist('space', 'sp-api')
  const [tabBySpace, setTabBySpace] = usePersist<Record<string, string>>('tabs', {})
  const [rightTab, setRightTab] = usePersist<RightTab>('rtab', 'files')
  const [root, setRootRaw] = usePersist('root', '')
  const [draft, setDraft] = useState('')
  const [fileRequest, setFileRequest] = useState<{ path: string; n: number } | null>(null)

  useEffect(() => {
    api.env().then((e) => {
      setEnv({ home: e.home, cwd: e.cwd })
      setRootRaw((r) => r || e.cwd)
    })
  }, [setRootRaw])

  // Live mock: working agents keep using tokens.
  useEffect(() => {
    const t = setInterval(() => {
      setAgents((xs) =>
        xs.map((a) => {
          if (a.status !== 'working') return a
          const add = Math.round(300 + Math.random() * 1500)
          const out = Math.round(add * 0.25)
          const context = a.context.map((p) => (p.key === 'messages' ? { ...p, tokens: p.tokens + add } : p))
          const activity = [...a.activity]
          activity[activity.length - 1] += add + out
          return {
            ...a,
            context,
            activity,
            tokens: { ...a.tokens, input: a.tokens.input + add, output: a.tokens.output + out, cacheRead: a.tokens.cacheRead + add * 8 },
            cost: a.cost + add * 0.000015 + out * 0.000075,
          }
        }),
      )
    }, 2500)
    return () => clearInterval(t)
  }, [])

  const agent = agents.find((a) => a.id === agentId) ?? agents[0]

  const selectAgent = useCallback(
    (id: string) => {
      setAgentId(id)
      const a = AGENTS.find((x) => x.id === id)
      if (!a) return
      setActiveSpace(a.space)
      const host = TABS.find((t) => t.agent === (a.parent ?? a.id))
      if (host) setTabBySpace((m) => ({ ...m, [a.space]: host.id }))
    },
    [setAgentId, setActiveSpace, setTabBySpace],
  )

  const activeTab = tabBySpace[activeSpace] ?? TABS.find((t) => t.space === activeSpace)?.id ?? TABS[0].id
  const setActiveTab = useCallback(
    (id: string) => {
      setTabBySpace((m) => ({ ...m, [activeSpace]: id }))
      const t = TABS.find((x) => x.id === id)
      if (t?.agent) setAgentId(t.agent)
    },
    [activeSpace, setTabBySpace, setAgentId],
  )

  const changeSpace = useCallback(
    (id: string) => {
      setActiveSpace(id)
      const tid = tabBySpace[id] ?? TABS.find((t) => t.space === id)?.id
      const t = TABS.find((x) => x.id === tid)
      if (t?.agent) setAgentId(t.agent)
    },
    [setActiveSpace, tabBySpace, setAgentId],
  )

  const answer = useCallback((id: string, choice: 'yes' | 'always' | 'no') => {
    setAgents((xs) =>
      xs.map((a) => {
        if (a.id !== id || a.status !== 'blocked' || !a.ask) return a
        const lines =
          choice === 'no'
            ? [{ k: 'tool' as const, t: a.ask.tool, arg: a.ask.detail }, { k: 'err' as const, t: 'Denied by user' }, { k: 'blank' as const }]
            : [
                { k: 'tool' as const, t: a.ask.tool, arg: a.ask.detail },
                { k: 'out' as const, t: 'Running…' },
                { k: 'blank' as const },
              ]
        return {
          ...a,
          status: choice === 'no' ? 'idle' : 'working',
          since: Date.now(),
          ask: undefined,
          transcript: [...a.transcript, ...lines],
          timeline: a.timeline.map((t) => (t.state === 'waiting' ? { ...t, state: choice === 'no' ? 'ok' : 'running' } : t)),
        }
      }),
    )
  }, [])

  const send = useCallback((id: string, text: string) => {
    setAgents((xs) =>
      xs.map((a) =>
        a.id !== id
          ? a
          : {
              ...a,
              status: 'working',
              since: Date.now(),
              turns: a.turns + 1,
              transcript: [...a.transcript, { k: 'user', t: text }, { k: 'blank' }],
              timeline: [...a.timeline.map((t) => (t.state === 'running' ? { ...t, state: 'ok' as const } : t)), { prompt: text, start: Date.now(), dur: 0, state: 'running' }],
            },
      ),
    )
  }, [])

  const requestFile = useCallback(
    (path: string) => {
      setRightTab('files')
      setFileRequest({ path, n: Date.now() })
    },
    [setRightTab],
  )

  const value = useMemo<Store>(
    () => ({
      home: env.home,
      cwd: env.cwd,
      agents,
      agent,
      selectAgent,
      activeSpace,
      setActiveSpace: changeSpace,
      activeTab,
      setActiveTab,
      rightTab,
      setRightTab,
      root,
      setRoot: setRootRaw,
      draft,
      setDraft,
      fileRequest,
      requestFile,
      answer,
      send,
    }),
    [env, agents, agent, selectAgent, activeSpace, changeSpace, activeTab, setActiveTab, rightTab, setRightTab, root, setRootRaw, draft, fileRequest, requestFile, answer, send],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export { SPACES, TABS }
