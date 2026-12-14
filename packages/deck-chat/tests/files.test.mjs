import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { FILES_SH, FILES_MAX, parseFiles } from '../mods/deck-chat/lib/files.js'

// FILES_SH runs for real, as the chat pane runs it on the agent's machine (`exec(…, { on })`).
const list = (dir, max = FILES_MAX) => parseFiles(execFileSync('sh', ['-c', FILES_SH, 'deck', dir, String(max)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } }))

function folder(files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-files-')))
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    writeFileSync(join(dir, f), 'x')
  }
  return dir
}
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' })

test('in a git repository the files are what git knows: tracked and new, not ignored, under the agent’s folder', () => {
  const dir = folder(['.gitignore', 'src/main.js', 'src/中文.md', 'build/out.js', 'notes new.txt'])
  writeFileSync(join(dir, '.gitignore'), 'build/\n')
  git(dir, 'init', '-q')
  git(dir, 'add', '.gitignore', 'src')
  git(dir, 'commit', '-qm', 'one')
  assert.deepEqual(list(dir).sort(), ['.gitignore', 'notes new.txt', 'src/main.js', 'src/中文.md'])
  assert.deepEqual(list(join(dir, 'src')).sort(), ['main.js', '中文.md'])
})

test('outside git the folder is walked, skipping hidden and dependency folders', () => {
  const dir = folder(['a.txt', 'lib/b.js', '.git2/c', '.env', 'node_modules/x/index.js', 'deep/er/d.md'])
  assert.deepEqual(list(dir).sort(), ['.env', 'a.txt', 'deep/er/d.md', 'lib/b.js'])
})

test('the list stops at the limit, so a huge folder answers quickly and small', () => {
  const dir = folder(Array.from({ length: 30 }, (_, i) => `f${i}.txt`))
  assert.equal(list(dir, 10).length, 10)
})

test('a folder that is gone lists nothing', () => {
  assert.deepEqual(list('/nonexistent/deck-chat-files'), [])
})
