import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('install registers only the existing new-tab shortcuts in Deck and preserves custom bindings on reinstall', (t) => {
  const app = mkdtempSync(join(tmpdir(), 'deck terminal keys-'))
  t.after(() => rmSync(app, { recursive: true, force: true }))
  const path = join(app, 'keys.json')
  const install = () => {
    execFileSync('sh', [fileURLToPath(new URL('../install.sh', import.meta.url))], { env: { ...process.env, HERDR_APP_HOME: app } })
    return JSON.parse(readFileSync(path, 'utf8'))
  }
  const global = { 'cmd-t': 'tab.new', 'ctrl-shift-t': 'custom' }
  writeFileSync(path, JSON.stringify({ global }))
  const keys = install()
  assert.deepEqual(keys.global, global)
  assert.equal(keys['layout:deck']['cmd-t'], 'deck.terminal')
  assert.equal(keys['layout:deck']['ctrl-shift-t'], undefined)
  keys['layout:deck']['cmd-t'] = 'custom.new'
  keys.global['ctrl-shift-t'] = 'tab.new'
  writeFileSync(path, JSON.stringify(keys))
  const second = install()
  assert.equal(second['layout:deck']['cmd-t'], 'custom.new')
  assert.equal(second['layout:deck']['ctrl-shift-t'], 'deck.terminal')
  assert.deepEqual(install(), second)
})
