import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStatusZ, parseNumstatZ, parseLog, groupChanges, parseRefs, logArgs, LOG_FORMAT, checkoutArgs } from '../mods/deck/lib/gitparse.js'

test('a double-clicked commit: its local branch when it has one, else a detached HEAD', () => {
  const c = (hash, refs) => ({ hash, refs })
  assert.equal(checkoutArgs(c('aaa', ['HEAD -> refs/heads/main']), 'aaa'), null)
  assert.deepEqual(checkoutArgs(c('bbb', ['refs/heads/feat/x', 'refs/remotes/origin/feat/x']), 'aaa'), { args: ['switch', 'feat/x'], branch: 'feat/x' })
  assert.deepEqual(checkoutArgs(c('ccc', ['refs/remotes/origin/main', 'tag: refs/tags/v1']), 'aaa'), { args: ['switch', '--detach', 'ccc'], branch: null })
  // HEAD detached elsewhere, the branch's own commit: switch to the branch.
  assert.deepEqual(checkoutArgs(c('ddd', ['refs/heads/main']), 'aaa'), { args: ['switch', 'main'], branch: 'main' })
})

test('status -z keeps renames and untracked files', () => {
  const out = 'M  src/a.ts\0R  new.ts\0old.ts\0?? notes.md\0 M b.ts\0UU c.ts\0'
  assert.deepEqual(parseStatusZ(out), [
    { path: 'src/a.ts', x: 'M', y: ' ' },
    { path: 'new.ts', x: 'R', y: ' ', orig: 'old.ts' },
    { path: 'notes.md', x: '?', y: '?' },
    { path: 'b.ts', x: ' ', y: 'M' },
    { path: 'c.ts', x: 'U', y: 'U' },
  ])
})

test('numstat -z reads counts, binaries and renames', () => {
  const out = '3\t1\tsrc/a.ts\0-\t-\timg.png\0' + '2\t0\t\0old.ts\0new.ts\0'
  assert.deepEqual(parseNumstatZ(out), [
    { path: 'src/a.ts', add: 3, del: 1 },
    { path: 'img.png', add: null, del: null },
    { path: 'new.ts', orig: 'old.ts', add: 2, del: 0 },
  ])
})

test('log records split on the format separators', () => {
  assert.ok(LOG_FORMAT.includes('%H'))
  const rec = (h, p, refs, s) => [h, p, 'Ann', 'ann@x', '1700000000', refs, s].join('\x1f') + '\x1e'
  const out = rec('aaa', 'bbb ccc', 'HEAD -> refs/heads/main, tag: refs/tags/v1', 'Merge x') + '\n' + rec('bbb', '', '', 'root')
  const [m, root] = parseLog(out)
  assert.deepEqual(m.parents, ['bbb', 'ccc'])
  assert.equal(m.time, 1700000000000)
  assert.deepEqual(m.refs, ['HEAD -> refs/heads/main', 'tag: refs/tags/v1'])
  assert.deepEqual(root.parents, [])
  assert.equal(root.subject, 'root')
})

test('changes split into staged, unstaged, untracked; conflicts stay unstaged', () => {
  const files = parseStatusZ('MM a.ts\0A  b.ts\0?? c.ts\0UU d.ts\0')
  const g = groupChanges(files, [{ path: 'a.ts', add: 1, del: 0 }], [{ path: 'a.ts', add: 2, del: 2 }])
  assert.deepEqual(g.staged.map((f) => [f.path, f.st]), [['a.ts', 'M'], ['b.ts', 'A']])
  assert.deepEqual(g.unstaged.map((f) => [f.path, f.st]), [['a.ts', 'M'], ['d.ts', 'U']])
  assert.deepEqual(g.untracked.map((f) => f.path), ['c.ts'])
  assert.deepEqual(g.staged[0].n, { path: 'a.ts', add: 1, del: 0 })
  assert.deepEqual(g.unstaged[0].n, { path: 'a.ts', add: 2, del: 2 })
})

test('full refs become head, branch, remote and tag badges', () => {
  assert.deepEqual(parseRefs(['HEAD -> refs/heads/main', 'refs/remotes/origin/main', 'refs/remotes/origin/HEAD', 'tag: refs/tags/v1', 'refs/heads/dev']), [
    { kind: 'head', name: 'main' },
    { kind: 'remote', name: 'origin/main' },
    { kind: 'tag', name: 'v1' },
    { kind: 'branch', name: 'dev' },
  ])
})

test('log args: every ref by default, HEAD only and first parents on request', () => {
  const tail = ['--date-order', '-n500', '--decorate=full', `--format=${LOG_FORMAT}`]
  assert.deepEqual(logArgs({}, 500), ['log', '--all', ...tail])
  assert.deepEqual(logArgs({ branch: true }, 500), ['log', 'HEAD', ...tail])
  assert.deepEqual(logArgs({ firstParent: true, branch: true }, 500), ['log', 'HEAD', '--first-parent', ...tail])
})
