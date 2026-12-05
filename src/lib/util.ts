export const basename = (p: string) => p.replace(/\/+$/, '').split('/').pop() || '/'
export const dirname = (p: string) => {
  const i = p.replace(/\/+$/, '').lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}
export const extname = (p: string) => {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i > 0 ? b.slice(i + 1).toLowerCase() : ''
}
export const relative = (root: string, p: string) => (p === root ? '.' : p.startsWith(root + '/') ? p.slice(root.length + 1) : p)
export const tildify = (p: string, home: string) => (home && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p)

export function bytes(n: number) {
  if (n < 1024) return `${n} B`
  const u = ['KB', 'MB', 'GB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`
}

export function ago(t: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h`
  const d = Math.round(h / 24)
  if (d < 60) return `${d}d`
  const mo = Math.round(d / 30)
  if (mo < 24) return `${mo}mo`
  return `${Math.round(d / 365)}y`
}

export function duration(ms: number) {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m) return `${m}m ${String(sec).padStart(2, '0')}s`
  return `${sec}s`
}

export const kfmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n))
export const num = (n: number) => n.toLocaleString('en-US')

export const fullDate = (t: number) =>
  new Date(t).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

export type FileKind = 'markdown' | 'html' | 'image' | 'svg' | 'video' | 'audio' | 'pdf' | 'text'

export function fileKind(p: string): FileKind {
  const e = extname(p)
  if (['md', 'markdown', 'mdx'].includes(e)) return 'markdown'
  if (['html', 'htm'].includes(e)) return 'html'
  if (e === 'svg') return 'svg'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp'].includes(e)) return 'image'
  if (['mp4', 'webm', 'mov'].includes(e)) return 'video'
  if (['mp3', 'wav', 'ogg', 'm4a'].includes(e)) return 'audio'
  if (e === 'pdf') return 'pdf'
  return 'text'
}

const LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonc: 'json', md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  css: 'css', scss: 'scss', less: 'less', html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', lua: 'lua',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini',
  sql: 'sql', dockerfile: 'dockerfile', makefile: 'makefile', diff: 'diff', patch: 'diff',
}

export function langOf(p: string): string | undefined {
  const b = basename(p).toLowerCase()
  if (b === 'dockerfile') return 'dockerfile'
  if (b === 'makefile') return 'makefile'
  if (b.startsWith('.') && !b.slice(1).includes('.')) return 'bash'
  return LANG[extname(p)]
}

/** A small colored tag standing in for a file-type icon. */
export function fileBadge(name: string, isDir: boolean): { label: string; color: string } {
  if (isDir) return { label: '', color: 'var(--dim)' }
  const e = extname(name)
  const map: Record<string, [string, string]> = {
    ts: ['TS', '#5ab0ff'], tsx: ['TX', '#5ab0ff'], js: ['JS', '#e9d35b'], jsx: ['JX', '#e9d35b'], mjs: ['JS', '#e9d35b'],
    json: ['{}', '#e9a35b'], md: ['MD', '#c8f25a'], mdx: ['MD', '#c8f25a'], html: ['<>', '#f2845a'], css: ['#', '#c792ea'],
    py: ['PY', '#5ab0ff'], go: ['GO', '#4fd1c5'], rs: ['RS', '#f2a65a'], sh: ['$', '#8fd16a'], zsh: ['$', '#8fd16a'],
    yml: ['YM', '#ff7b72'], yaml: ['YM', '#ff7b72'], toml: ['TM', '#9aa0a8'], lock: ['LK', '#5f656e'],
    png: ['IM', '#c792ea'], jpg: ['IM', '#c792ea'], jpeg: ['IM', '#c792ea'], gif: ['IM', '#c792ea'], svg: ['SV', '#f2a65a'], webp: ['IM', '#c792ea'],
    pdf: ['PD', '#ff7b72'], txt: ['TX', '#9aa0a8'], swift: ['SW', '#f2845a'], java: ['JV', '#f2845a'], rb: ['RB', '#ff7b72'],
  }
  const hit = map[e]
  if (hit) return { label: hit[0], color: hit[1] }
  return { label: e ? e.slice(0, 2).toUpperCase() : '··', color: 'var(--dim)' }
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

export function cls(...xs: (string | false | null | undefined)[]) {
  return xs.filter(Boolean).join(' ')
}
