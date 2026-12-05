// Read-only local API for the prototype: file listing, file contents and git data.
// Runs only inside the Vite dev server, which listens on 127.0.0.1.
import type { Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const MAX_TEXT = 2 * 1024 * 1024

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function git(cwd: string, args: string[], okCodes: number[] = [0]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? ((err as NodeJS.ErrnoException & { code?: number }).code as number | undefined) : 0
      if (!err || (typeof code === 'number' && okCodes.includes(code))) resolve(stdout)
      else reject(new Error(stderr.trim() || err.message))
    })
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function expand(p: string | null): string {
  if (!p) throw new Error('missing path')
  if (p === '~') return os.homedir()
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return path.resolve(p)
}

async function list(dir: string) {
  const dirents = await fs.readdir(dir, { withFileTypes: true })
  const entries = await Promise.all(
    dirents.map(async (d) => {
      const full = path.join(dir, d.name)
      let isDir = d.isDirectory()
      let size = 0
      let mtime = 0
      try {
        const st = await fs.stat(full)
        isDir = st.isDirectory()
        size = st.size
        mtime = st.mtimeMs
      } catch {
        // broken symlink: keep the dirent's own answer
      }
      return { name: d.name, path: full, dir: isDir, size, mtime, hidden: d.name.startsWith('.'), symlink: d.isSymbolicLink() }
    }),
  )
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.dir ? -1 : 1))
  const parent = path.dirname(dir)
  return { dir, parent: parent === dir ? null : parent, entries }
}

async function readFile(file: string) {
  const st = await fs.stat(file)
  if (st.isDirectory()) throw new Error('is a directory')
  const base = { path: file, size: st.size, mtime: st.mtimeMs }
  if (st.size > MAX_TEXT) return { ...base, tooLarge: true }
  const buf = await fs.readFile(file)
  const probe = buf.subarray(0, 8000)
  if (probe.includes(0)) return { ...base, binary: true }
  return { ...base, text: buf.toString('utf8') }
}

async function repoRoot(dir: string): Promise<string | null> {
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).trim()
  } catch {
    return null
  }
}

function parseStatus(out: string) {
  const tokens = out.split('\0')
  const files: { path: string; x: string; y: string; orig?: string }[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!t) continue
    const x = t[0]
    const y = t[1]
    const p = t.slice(3)
    if (x === 'R' || x === 'C') {
      files.push({ path: p, x, y, orig: tokens[i + 1] })
      i++
    } else files.push({ path: p, x, y })
  }
  return files
}

function parseNumstat(out: string) {
  const tokens = out.split('\0')
  const rows: { path: string; orig?: string; add: number | null; del: number | null }[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!t) continue
    const [a, d, p] = t.split('\t')
    const add = a === '-' ? null : Number(a)
    const del = d === '-' ? null : Number(d)
    if (p === '') {
      rows.push({ orig: tokens[i + 1], path: tokens[i + 2], add, del })
      i += 2
    } else rows.push({ path: p, add, del })
  }
  return rows
}

async function gitInfo(dir: string) {
  const root = await repoRoot(dir)
  if (!root) return { repo: false }
  const [branch, status, unstaged, staged, head] = await Promise.all([
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD'),
    git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    git(root, ['diff', '--numstat', '-z']).catch(() => ''),
    git(root, ['diff', '--cached', '--numstat', '-z']).catch(() => ''),
    git(root, ['rev-parse', 'HEAD']).catch(() => ''),
  ])
  let ahead: number | null = null
  let behind: number | null = null
  let upstream: string | null = null
  try {
    upstream = (await git(root, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim()
    const [b, a] = (await git(root, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])).trim().split(/\s+/).map(Number)
    ahead = a
    behind = b
  } catch {
    // no upstream
  }
  return {
    repo: true,
    root,
    name: path.basename(root),
    branch: branch.trim(),
    head: head.trim(),
    upstream,
    ahead,
    behind,
    files: parseStatus(status),
    unstaged: parseNumstat(unstaged),
    staged: parseNumstat(staged),
  }
}

async function gitLog(dir: string, n: number) {
  const root = await repoRoot(dir)
  if (!root) return { repo: false, commits: [] }
  const out = await git(root, [
    'log',
    '--all',
    '--date-order',
    '--decorate=full',
    `-n${n}`,
    '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e',
  ]).catch(() => '')
  const commits = out
    .split('\x1e')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [hash, parents, author, email, at, refs, subject] = r.split('\x1f')
      return {
        hash,
        parents: parents ? parents.split(' ') : [],
        author,
        email,
        time: Number(at) * 1000,
        refs: refs ? refs.split(', ').filter(Boolean) : [],
        subject,
      }
    })
  const head = (await git(root, ['rev-parse', 'HEAD']).catch(() => '')).trim()
  return { repo: true, root, head, commits }
}

async function gitCommit(dir: string, sha: string) {
  const root = await repoRoot(dir)
  if (!root) throw new Error('not a git repository')
  const meta = await git(root, ['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%D%x1f%B', sha])
  const [hash, parents, author, email, at, committer, ct, refs, body] = meta.split('\x1f')
  const ps = parents ? parents.split(' ') : []
  const numstat = ps.length
    ? await git(root, ['diff', '--numstat', '-z', '-M', ps[0], hash])
    : await git(root, ['show', '--numstat', '-z', '--format=', hash])
  return {
    hash,
    parents: ps,
    author,
    email,
    time: Number(at) * 1000,
    committer,
    committerTime: Number(ct) * 1000,
    refs: refs ? refs.split(', ').filter(Boolean) : [],
    message: body.trim(),
    files: parseNumstat(numstat),
  }
}

async function gitDiff(dir: string, file: string, mode: string, sha: string | null) {
  const root = await repoRoot(dir)
  if (!root) throw new Error('not a git repository')
  if (mode === 'commit' && sha) {
    const parents = (await git(root, ['show', '-s', '--format=%P', sha])).trim()
    const p0 = parents.split(' ').filter(Boolean)[0]
    const diff = p0
      ? await git(root, ['diff', '-M', p0, sha, '--', file])
      : await git(root, ['show', '--format=', sha, '--', file])
    return { diff }
  }
  if (mode === 'untracked') {
    const diff = await git(root, ['diff', '--no-index', '--', '/dev/null', file], [0, 1])
    return { diff }
  }
  const args = mode === 'staged' ? ['diff', '--cached', '-M', '--', file] : ['diff', '-M', '--', file]
  return { diff: await git(root, args) }
}

async function serveRaw(req: IncomingMessage, res: ServerResponse, pathname: string) {
  const file = decodeURIComponent(pathname.slice('/raw'.length))
  const st = await fs.stat(file)
  if (st.isDirectory()) throw new Error('is a directory')
  res.statusCode = 200
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'text/plain; charset=utf-8')
  res.setHeader('Content-Length', String(st.size))
  res.setHeader('Cache-Control', 'no-store')
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

export function localApi(): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://local')
        const q = url.searchParams
        try {
          if (url.pathname.startsWith('/raw/')) return await serveRaw(req, res, url.pathname)
          if (!url.pathname.startsWith('/api/')) return next()
          switch (url.pathname) {
            case '/api/env':
              return sendJson(res, 200, { home: os.homedir(), cwd: process.cwd(), platform: process.platform })
            case '/api/ls':
              return sendJson(res, 200, await list(expand(q.get('dir'))))
            case '/api/file':
              return sendJson(res, 200, await readFile(expand(q.get('path'))))
            case '/api/reveal': {
              const p = expand(q.get('path'))
              if (process.platform === 'darwin') execFile('open', ['-R', p])
              return sendJson(res, 200, { ok: process.platform === 'darwin' })
            }
            case '/api/git/info':
              return sendJson(res, 200, await gitInfo(expand(q.get('dir'))))
            case '/api/git/log':
              return sendJson(res, 200, await gitLog(expand(q.get('dir')), Math.min(Number(q.get('n') ?? 400), 2000)))
            case '/api/git/commit':
              return sendJson(res, 200, await gitCommit(expand(q.get('dir')), q.get('sha') ?? 'HEAD'))
            case '/api/git/diff':
              return sendJson(res, 200, await gitDiff(expand(q.get('dir')), q.get('path') ?? '', q.get('mode') ?? 'unstaged', q.get('sha')))
            default:
              return sendJson(res, 404, { error: 'unknown endpoint' })
          }
        } catch (e) {
          sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) })
        }
      })
    },
  }
}
