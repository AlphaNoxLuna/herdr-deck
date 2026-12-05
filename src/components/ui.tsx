import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cls } from '../lib/util'

/* ---------- toast ---------- */
type ToastFn = (msg: ReactNode) => void
const ToastCtx = createContext<ToastFn>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: ReactNode }[]>([])
  const seq = useRef(0)
  const push = useCallback<ToastFn>((msg) => {
    const id = ++seq.current
    setItems((xs) => [...xs.slice(-2), { id, msg }])
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 1800)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className="toast">{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* ---------- context menu ---------- */
export type MenuItem =
  | { kind?: 'item'; label: string; icon?: ReactNode; shortcut?: string; onSelect: () => void }
  | { kind: 'sep' }
  | { kind: 'header'; label: string }

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const actionable = items.map((it, i) => ((it.kind ?? 'item') === 'item' ? i : -1)).filter((i) => i >= 0)
  const [k, setK] = useState(-1)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) })
    el.focus()
  }, [x, y])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const blur = () => onClose()
    window.addEventListener('mousedown', down, true)
    window.addEventListener('blur', blur)
    window.addEventListener('resize', blur)
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('resize', blur)
    }
  }, [onClose])

  const pick = (i: number) => {
    const it = items[i]
    if (it && (it.kind ?? 'item') === 'item') {
      onClose()
      ;(it as { onSelect: () => void }).onSelect()
    }
  }

  return (
    <div
      ref={ref}
      className="ctxmenu"
      style={{ left: pos.x, top: pos.y }}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const cur = actionable.indexOf(k)
          const next = e.key === 'ArrowDown' ? (cur + 1) % actionable.length : (cur - 1 + actionable.length) % actionable.length
          setK(actionable[next])
        } else if (e.key === 'Enter' && k >= 0) pick(k)
      }}
    >
      {items.map((it, i) => {
        if (it.kind === 'sep') return <div key={i} className="sep" />
        if (it.kind === 'header') return <div key={i} className="hd">{it.label}</div>
        return (
          <button key={i} className={cls('mi', k === i && 'k')} onMouseEnter={() => setK(i)} onClick={() => pick(i)}>
            {it.icon}
            <span className="trunc">{it.label}</span>
            {it.shortcut && <span className="sc">{it.shortcut}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Manages one open context menu. */
export function useContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; key?: string } | null>(null)
  const close = useCallback(() => setMenu(null), [])
  const open = useCallback((e: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuItem[], key?: string) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items, key })
  }, [])
  const node = menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={close} /> : null
  return { open, close, node, openKey: menu?.key }
}

/* ---------- drag resizers ---------- */
export function useDrag(onMove: (dx: number, dy: number) => void, onEnd?: () => void) {
  const [dragging, setDragging] = useState(false)
  const start = (e: React.MouseEvent) => {
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    setDragging(true)
    const move = (ev: MouseEvent) => onMove(ev.clientX - sx, ev.clientY - sy)
    const up = () => {
      setDragging(false)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      onEnd?.()
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return { dragging, start }
}

export function VResizer({ width, setWidth, min, max, dir }: { width: number; setWidth: (w: number) => void; min: number; max: number; dir: 1 | -1 }) {
  const base = useRef(width)
  const { dragging, start } = useDrag((dx) => setWidth(Math.max(min, Math.min(max, base.current + dx * dir))))
  return (
    <div
      className={cls('resizer', dragging && 'drag')}
      onMouseDown={(e) => {
        base.current = width
        start(e)
      }}
      onDoubleClick={() => setWidth(dir === 1 ? 280 : 460)}
    />
  )
}

export function HResizer({ size, setSize, min, max }: { size: number; setSize: (h: number) => void; min: number; max: number }) {
  const base = useRef(size)
  const { dragging, start } = useDrag((_dx, dy) => setSize(Math.max(min, Math.min(max, base.current - dy))))
  return (
    <div
      className={cls('hresizer', dragging && 'drag')}
      onMouseDown={(e) => {
        base.current = size
        start(e)
      }}
    />
  )
}

/** useState persisted in localStorage. */
export function usePersist<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem('hp:' + key)
      return s ? (JSON.parse(s) as T) : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    localStorage.setItem('hp:' + key, JSON.stringify(v))
  }, [key, v])
  return [v, setV] as const
}

/** Re-render every `ms` so relative times stay fresh. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
