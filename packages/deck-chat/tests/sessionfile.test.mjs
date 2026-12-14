import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSessionFile } from '../mods/deck-chat/lib/sessionfile.js'

const fresh = () => join(mkdtempSync(join(tmpdir(), 'deck-chat-sessions-')), 'sessions')

test('the bridge writes down the session its CLI runs, its folder and what it has cost, for Deck’s usage collector', () => {
  const dir = fresh()
  const file = createSessionFile({ dir, pid: 4242 })
  file.note({ seq: 1, at: 1, type: 'session', kind: 'claude', app: 'claude-code', cwd: '/r/a b', sessionId: 'S1' })
  const path = join(dir, '4242.txt')
  assert.equal(readFileSync(path, 'utf8'), 'kind=claude\nsession=S1\ncwd=/r/a b\n')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(statSync(dir).mode & 0o777, 0o700)

  file.note({ seq: 2, at: 2, type: 'session', model: 'claude-haiku-5-5' })
  file.note({ seq: 3, at: 3, type: 'turn_end', ok: true, costUsd: 0.0087 })
  assert.equal(readFileSync(path, 'utf8'), 'kind=claude\nsession=S1\ncwd=/r/a b\ncost=0.0087\n')
})

test('a new session (after /clear) forgets what the last one cost', () => {
  const dir = fresh()
  const file = createSessionFile({ dir, pid: 7 })
  file.note({ type: 'session', kind: 'claude', cwd: '/r', sessionId: 'S1' })
  file.note({ type: 'turn_end', ok: true, costUsd: 0.5 })
  file.note({ type: 'session', sessionId: 'S2' })
  assert.equal(readFileSync(join(dir, '7.txt'), 'utf8'), 'kind=claude\nsession=S2\ncwd=/r\n')
})

test('a CLI that has no session yet is written down as one, so Deck never guesses another by folder', () => {
  const dir = fresh()
  const file = createSessionFile({ dir, pid: 8 })
  file.note({ type: 'session', kind: 'codex', app: 'codex', cwd: '/r' })
  assert.equal(readFileSync(join(dir, '8.txt'), 'utf8'), 'kind=codex\nsession=\ncwd=/r\n')
})

test('the file goes when the bridge ends, and files of bridges that are gone are cleared when one starts', () => {
  const dir = fresh()
  mkdirSync(dir, { recursive: true })
  // A pid no process has (above every system's pid limit), and this test's own, which is alive.
  writeFileSync(join(dir, '99999999.txt'), 'kind=claude\nsession=old\ncwd=/r\n')
  writeFileSync(join(dir, `${process.pid}.txt`), 'kind=claude\nsession=live\ncwd=/r\n')
  const file = createSessionFile({ dir, pid: 9 })
  assert.equal(existsSync(join(dir, '99999999.txt')), false)
  assert.equal(existsSync(join(dir, `${process.pid}.txt`)), true)
  file.note({ type: 'session', kind: 'claude', cwd: '/r', sessionId: 'S1' })
  file.remove()
  assert.equal(existsSync(join(dir, '9.txt')), false)
})
