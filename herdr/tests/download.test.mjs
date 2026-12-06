import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DOWNLOAD_SH } from '../mods/deck/lib/download.js'

// A stand-in `hc` that runs `hc exec --on <m> [--timeout s] -- <argv>` here, so the script runs for real.
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'deck-dl-'))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'hc'), '#!/bin/sh\n[ "$1" = exec ] || exit 9\nshift\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n')
  chmodSync(join(bin, 'hc'), 0o755)
  const remote = join(root, 'remote')
  const downloads = join(root, 'Downloads')
  mkdirSync(join(remote, 'app', 'src'), { recursive: true })
  writeFileSync(join(remote, 'app', 'notes.md'), 'hello')
  writeFileSync(join(remote, 'app', 'src', 'a.bin'), Buffer.from([0, 1, 2, 255]))
  const run = (path, dir) => execFileSync('sh', ['-c', DOWNLOAD_SH, 'deck', 'box', path, dir ? '1' : '0', downloads], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  }).toString().trim()
  return { remote, downloads, run }
}

test('a file lands in Downloads under its name, bytes intact', () => {
  const s = sandbox()
  const got = s.run(join(s.remote, 'app', 'src', 'a.bin'), false)
  assert.equal(got, join(s.downloads, 'a.bin'))
  assert.deepEqual([...readFileSync(got)], [0, 1, 2, 255])
})

test('a second download of the same name gets a numbered name, keeping the extension', () => {
  const s = sandbox()
  const p = join(s.remote, 'app', 'notes.md')
  s.run(p, false)
  assert.equal(s.run(p, false), join(s.downloads, 'notes (1).md'))
  assert.equal(s.run(p, false), join(s.downloads, 'notes (2).md'))
})

test('a folder comes over whole, as a folder', () => {
  const s = sandbox()
  const got = s.run(join(s.remote, 'app'), true)
  assert.equal(got, join(s.downloads, 'app'))
  assert.deepEqual(readdirSync(got).sort(), ['notes.md', 'src'])
  assert.deepEqual([...readFileSync(join(got, 'src', 'a.bin'))], [0, 1, 2, 255])
  assert.equal(s.run(join(s.remote, 'app'), true), join(s.downloads, 'app (1)'))
})

test('a failed copy leaves nothing behind and says why', () => {
  const s = sandbox()
  assert.throws(() => s.run(join(s.remote, 'nope.txt'), false))
  assert.deepEqual(readdirSync(s.downloads), [])
})
