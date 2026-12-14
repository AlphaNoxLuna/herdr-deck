import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { KILL_SH, othersHolding } from '../mods/deck-chat/lib/convert.js'

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
// Run without blocking, so this process can reap the children it ends (a zombie still answers kill -0).
const run = promisify(execFile)
const ended = (p) => new Promise((resolve) => (p.exitCode !== null || p.signalCode ? resolve() : p.once('exit', resolve)))

// Switching to Chat Mode ends the agent's terminal UI first, so the chat can take its session over.
test('KILL_SH ends the agent’s process, and only it', async () => {
  const shell = spawn('sh', ['-c', 'sleep 30 & wait'], { stdio: 'ignore' })
  const agent = spawn('sleep', ['30'], { stdio: 'ignore' })
  try {
    await run('sh', ['-c', KILL_SH, 'deck-chat', String(agent.pid)], { timeout: 5000 })
    await ended(agent)
    assert.equal(agent.signalCode, 'SIGTERM')
    assert.equal(alive(shell.pid), true)
  } finally {
    agent.kill('SIGKILL')
    shell.kill('SIGKILL')
  }
})

test('KILL_SH kills a process that doesn’t end on TERM', async () => {
  const stubborn = spawn('sh', ['-c', 'trap "" TERM; while :; do sleep 0.1; done'], { stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 200))
  const t = Date.now()
  try {
    await run('sh', ['-c', KILL_SH, 'deck-chat', String(stubborn.pid), '1'], { timeout: 5000 })
    await ended(stubborn)
    assert.equal(stubborn.signalCode, 'SIGKILL')
    assert.ok(Date.now() - t < 4000)
  } finally {
    stubborn.kill('SIGKILL')
  }
})

test('KILL_SH is quiet about a process that is already gone', () => {
  const p = execFileSync('sh', ['-c', 'sh -c "exit 0" & echo $!']).toString().trim()
  assert.doesNotThrow(() => execFileSync('sh', ['-c', KILL_SH, 'deck-chat', p]))
})

// The agent being switched holds its own session; anyone else holding it keeps the switch from happening.
test('the agent being switched doesn’t count as holding its session; other processes do', () => {
  const mine = { pid: 41, how: ['registry'], chain: [{ pid: 41, ppid: 40, args: 'claude' }, { pid: 40, ppid: 1, args: '-zsh' }] }
  const child = { pid: 52, how: ['open'], chain: [{ pid: 52, ppid: 41, args: 'codex-native' }, { pid: 41, ppid: 40, args: 'codex' }] }
  const other = { pid: 77, how: ['argv'], chain: [{ pid: 77, ppid: 70, args: 'claude --resume s' }, { pid: 70, ppid: 1, args: '-zsh' }] }
  assert.deepEqual(othersHolding([mine, child, other], 41), [other])
  assert.deepEqual(othersHolding([mine], 41), [])
  assert.deepEqual(othersHolding([other], null), [other])
  const daemon = { pid: 90, how: ['lock'], chain: [{ pid: 90, ppid: 77, args: '/Users/a/.codex/packages/app-server-daemon/releases/0.177.4/bin/codex app-server --listen unix:// --managed-daemon' }, { pid: 77, ppid: 70, args: 'codex resume t' }] }
  assert.deepEqual(othersHolding([daemon], 41), [])
})
