import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, lstatSync, symlinkSync, chmodSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  validateEntryName,
  stemEndOffset,
  remapPath,
  remapDirEntries,
  isPathOrDescendant,
  targetCreateDir,
  canMoveEntry,
  CREATE_ENTRY_SH,
  RENAME_ENTRY_SH,
  DELETE_ENTRY_SH,
  splitUtf8Chunks,
  utf8ByteLength,
  writeFileText,
} from '../mods/deck/lib/fileops.js'

test('validateEntryName accepts valid names and rejects empty, slashes, dot segments, and duplicates', () => {
  const siblings = [{ name: 'index.js' }, { name: 'src' }]
  assert.deepEqual(validateEntryName('  notes.md  ', siblings), { ok: true, name: 'notes.md' })
  assert.deepEqual(validateEntryName('   ', siblings), { ok: false, empty: true })
  assert.deepEqual(validateEntryName('.', siblings), { ok: false, reason: 'Invalid name' })
  assert.deepEqual(validateEntryName('..', siblings), { ok: false, reason: 'Invalid name' })
  assert.deepEqual(validateEntryName('a/b.ts', siblings), { ok: false, reason: 'Name cannot contain "/"' })
  assert.deepEqual(validateEntryName('a\0b', siblings), { ok: false, reason: 'Name cannot contain "/"' })
  assert.deepEqual(validateEntryName('src', siblings), { ok: false, reason: 'Already exists' })
  assert.deepEqual(validateEntryName('index.js', siblings, 'index.js'), { ok: true, name: 'index.js', unchanged: true })
  assert.deepEqual(validateEntryName('Index.js', siblings, 'index.js'), { ok: true, name: 'Index.js' })
})

test('stemEndOffset selects file stem without extension, and full name for folders, dotfiles, and extensionless files', () => {
  assert.equal(stemEndOffset('FilesTab.tsx', false), 8)
  assert.equal(stemEndOffset('archive.tar.gz', false), 11)
  assert.equal(stemEndOffset('.gitignore', false), 10)
  assert.equal(stemEndOffset('Makefile', false), 8)
  assert.equal(stemEndOffset('v1.2', true), 4)
})

test('remapPath and isPathOrDescendant match exact paths and children without matching sibling prefixes', () => {
  assert.equal(remapPath('/a/src', '/a/src', '/a/lib'), '/a/lib')
  assert.equal(remapPath('/a/src/app.js', '/a/src', '/a/lib'), '/a/lib/app.js')
  assert.equal(remapPath('/a/src-old/app.js', '/a/src', '/a/lib'), '/a/src-old/app.js')
  assert.equal(isPathOrDescendant('/a/src', '/a/src'), true)
  assert.equal(isPathOrDescendant('/a/src/x.js', '/a/src'), true)
  assert.equal(isPathOrDescendant('/a/src2/x.js', '/a/src'), false)
  const nested = [
    { name: 'deep.js', path: '/a/src/sub/deep.js', dir: false },
    { name: 'other.js', path: '/a/src-old/other.js', dir: false },
  ]
  assert.deepEqual(remapDirEntries(nested, '/a/src', '/a/lib'), [
    { name: 'deep.js', path: '/a/lib/sub/deep.js', dir: false },
    { name: 'other.js', path: '/a/src-old/other.js', dir: false },
  ])
  assert.equal(remapDirEntries('loading', '/a/src', '/a/lib'), 'loading')
})

test('targetCreateDir targets selected folder, selected file parent, or root fallback', () => {
  const rows = [
    { e: { path: '/repo/src', dir: true } },
    { e: { path: '/repo/src/app.js', dir: false } },
    { e: { path: '/repo/README.md', dir: false } },
  ]
  assert.equal(targetCreateDir('/repo', null, rows), '/repo')
  assert.equal(targetCreateDir('/repo', '/repo/src', rows), '/repo/src')
  assert.equal(targetCreateDir('/repo', '/repo/src/app.js', rows), '/repo/src')
  assert.equal(targetCreateDir('/repo', '/repo/README.md', rows), '/repo')
  assert.equal(targetCreateDir('/repo', '/other/file.js', rows), '/repo')
  assert.equal(targetCreateDir('', null, rows), null)
})

test('canMoveEntry blocks no-op parent, self, and descendants, and allows valid folder moves', () => {
  assert.equal(canMoveEntry('/repo/a.txt', false, '/repo'), false)
  assert.equal(canMoveEntry('/repo/a.txt', false, '/repo/sub'), true)
  assert.equal(canMoveEntry('/repo/sub/a.txt', false, '/repo'), true)
  assert.equal(canMoveEntry('/repo/dir', true, '/repo/dir'), false)
  assert.equal(canMoveEntry('/repo/dir', true, '/repo/dir/child'), false)
  assert.equal(canMoveEntry('/repo/dir', true, '/repo/dir2'), true)
  assert.equal(canMoveEntry('/repo/dir', true, ''), false)
})

function runSh(script, args, env = {}) {
  return spawnSync('sh', ['-c', script, 'deck', ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

test('CREATE_ENTRY_SH creates empty files and folders without overwriting existing entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-fops-'))
  const file = join(dir, 'hello.txt')
  const folder = join(dir, 'sub dir')
  assert.equal(runSh(CREATE_ENTRY_SH, [file, '0']).status, 0)
  assert.equal(readFileSync(file, 'utf8'), '')
  writeFileSync(file, 'keep me')
  const dupFile = runSh(CREATE_ENTRY_SH, [file, '0'])
  assert.notEqual(dupFile.status, 0)
  assert.equal(readFileSync(file, 'utf8'), 'keep me')

  assert.equal(runSh(CREATE_ENTRY_SH, [folder, '1']).status, 0)
  assert.equal(statSync(folder).isDirectory(), true)
  const dupDir = runSh(CREATE_ENTRY_SH, [folder, '1'])
  assert.notEqual(dupDir.status, 0)
})

test('RENAME_ENTRY_SH renames files and folders, allows case-only rename, and refuses to overwrite another entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-fops-'))
  const a = join(dir, 'alpha.txt')
  const b = join(dir, 'beta.txt')
  const c = join(dir, 'Alpha.txt')
  writeFileSync(a, 'content-a')
  writeFileSync(b, 'content-b')

  const clash = runSh(RENAME_ENTRY_SH, [a, b])
  assert.notEqual(clash.status, 0)
  assert.equal(readFileSync(a, 'utf8'), 'content-a')
  assert.equal(readFileSync(b, 'utf8'), 'content-b')

  assert.equal(runSh(RENAME_ENTRY_SH, [a, c]).status, 0)
  assert.equal(readFileSync(c, 'utf8'), 'content-a')
  assert.ok(readdirSync(dir).includes('Alpha.txt'))

  const d1 = join(dir, 'old')
  const d2 = join(dir, 'renamed')
  mkdirSync(d1)
  writeFileSync(join(d1, 'inside.txt'), 'ok')
  assert.equal(runSh(RENAME_ENTRY_SH, [d1, d2]).status, 0)
  assert.equal(readFileSync(join(d2, 'inside.txt'), 'utf8'), 'ok')

  // Cross-directory move & refusing moving a folder into its own descendant
  const dest = join(dir, 'dest')
  mkdirSync(dest)
  assert.equal(runSh(RENAME_ENTRY_SH, [c, join(dest, 'Alpha.txt')]).status, 0)
  assert.equal(readFileSync(join(dest, 'Alpha.txt'), 'utf8'), 'content-a')
  const intoSelf = runSh(RENAME_ENTRY_SH, [dest, join(dest, 'sub')])
  assert.notEqual(intoSelf.status, 0)
  assert.match(intoSelf.stderr, /Cannot move a folder into itself/)
})

test('DELETE_ENTRY_SH removes files and non-empty folders and refuses root or HOME', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-fops-'))
  const file = join(dir, 'bye.txt')
  const nested = join(dir, 'tree', 'leaf')
  mkdirSync(nested, { recursive: true })
  writeFileSync(file, 'x')
  writeFileSync(join(nested, 'a.txt'), 'y')

  assert.equal(runSh(DELETE_ENTRY_SH, [file]).status, 0)
  assert.equal(existsSync(file), false)

  assert.equal(runSh(DELETE_ENTRY_SH, [join(dir, 'tree')]).status, 0)
  assert.equal(existsSync(join(dir, 'tree')), false)

  const fakeHome = join(dir, 'home')
  mkdirSync(fakeHome)
  assert.notEqual(runSh(DELETE_ENTRY_SH, ['/']).status, 0)
  assert.notEqual(runSh(DELETE_ENTRY_SH, [fakeHome], { HOME: fakeHome }).status, 0)
  assert.equal(existsSync(fakeHome), true)
})

function realExec(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return Promise.resolve({ code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' })
}

test('splitUtf8Chunks preserves surrogate pairs and utf8ByteLength matches UTF-8 byte count', () => {
  assert.deepEqual(splitUtf8Chunks('', 10), [])
  assert.deepEqual(splitUtf8Chunks('a🚀b', 2), ['a', '🚀', 'b'])
  assert.equal(splitUtf8Chunks('hello🚀world中文', 4).join(''), 'hello🚀world中文')
  for (const s of ['', 'ascii', 'café', '中文', '🚀✨', 'line1\n$HOME\t"ok"']) {
    assert.equal(utf8ByteLength(s), Buffer.byteLength(s, 'utf8'))
  }
})

test('writeFileText writes arbitrary text across chunks, preserves permissions and symlinks, and cleans up on failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-save-'))
  const file = join(dir, 'script.sh')
  writeFileSync(file, '#!/bin/sh\necho old\n')
  chmodSync(file, 0o755)

  const tricky = '#!/bin/sh\n# 中文 🚀\nprintf \'%s\\n\' "$HOME" `uname` "-n" "\\\\"\n'
  const res = await writeFileText(realExec, file, tricky, { chunkChars: 12 })
  assert.equal(readFileSync(file, 'utf8'), tricky)
  assert.equal(res.size, Buffer.byteLength(tricky, 'utf8'))
  assert.equal(statSync(file).mode & 0o777, 0o755)
  assert.deepEqual(readdirSync(dir), ['script.sh'])

  // Empty file
  const emptyRes = await writeFileText(realExec, file, '', { chunkChars: 12 })
  assert.equal(readFileSync(file, 'utf8'), '')
  assert.equal(emptyRes.size, 0)

  // Symlink target stays a symlink
  const realTarget = join(dir, 'real.txt')
  const link = join(dir, 'link.txt')
  writeFileSync(realTarget, 'before')
  symlinkSync(realTarget, link)
  await writeFileText(realExec, link, 'after-link', { chunkChars: 4 })
  assert.equal(lstatSync(link).isSymbolicLink(), true)
  assert.equal(readFileSync(realTarget, 'utf8'), 'after-link')

  // Failure mid-stream leaves original untouched and removes temp file
  writeFileSync(file, 'original-content')
  let calls = 0
  const flakyExec = (cmd, args, opts) => {
    calls++
    if (calls === 3) return Promise.resolve({ code: 1, stdout: '', stderr: 'connection reset' })
    return realExec(cmd, args, opts)
  }
  await assert.rejects(() => writeFileText(flakyExec, file, 'abcdefghij1234567890', { chunkChars: 5 }), /connection reset/)
  assert.equal(readFileSync(file, 'utf8'), 'original-content')
  assert.equal(readdirSync(dir).some((n) => n.startsWith('.deck-save.')), false)
})
