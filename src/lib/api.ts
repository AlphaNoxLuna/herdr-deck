export type Entry = { name: string; path: string; dir: boolean; size: number; mtime: number; hidden: boolean; symlink: boolean }
export type Listing = { dir: string; parent: string | null; entries: Entry[] }
export type FileData = { path: string; size: number; mtime: number; text?: string; binary?: boolean; tooLarge?: boolean }
export type StatusFile = { path: string; x: string; y: string; orig?: string }
export type NumStat = { path: string; orig?: string; add: number | null; del: number | null }
export type GitInfo =
  | { repo: false }
  | {
      repo: true
      root: string
      name: string
      branch: string
      head: string
      upstream: string | null
      ahead: number | null
      behind: number | null
      files: StatusFile[]
      unstaged: NumStat[]
      staged: NumStat[]
    }
export type Commit = { hash: string; parents: string[]; author: string; email: string; time: number; refs: string[]; subject: string }
export type GitLog = { repo: boolean; root?: string; head?: string; commits: Commit[] }
export type CommitDetail = Commit & { committer: string; committerTime: number; message: string; files: NumStat[] }
export type DiffMode = 'unstaged' | 'staged' | 'untracked' | 'commit'

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url)
  const body = await r.json()
  if (!r.ok) throw new Error(body.error ?? r.statusText)
  return body as T
}

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined) as [string, string][]).toString()

export const api = {
  env: () => get<{ home: string; cwd: string; platform: string }>('/api/env'),
  ls: (dir: string) => get<Listing>(`/api/ls?${qs({ dir })}`),
  file: (path: string) => get<FileData>(`/api/file?${qs({ path })}`),
  reveal: (path: string) => get<{ ok: boolean }>(`/api/reveal?${qs({ path })}`),
  gitInfo: (dir: string) => get<GitInfo>(`/api/git/info?${qs({ dir })}`),
  gitLog: (dir: string, n = 400) => get<GitLog>(`/api/git/log?${qs({ dir, n })}`),
  gitCommit: (dir: string, sha: string) => get<CommitDetail>(`/api/git/commit?${qs({ dir, sha })}`),
  gitDiff: (dir: string, path: string, mode: DiffMode, sha?: string) => get<{ diff: string }>(`/api/git/diff?${qs({ dir, path, mode, sha })}`),
}

/** URL that serves a local file as-is, so relative links inside HTML resolve. */
export const rawUrl = (p: string) => '/raw' + p.split('/').map(encodeURIComponent).join('/')
