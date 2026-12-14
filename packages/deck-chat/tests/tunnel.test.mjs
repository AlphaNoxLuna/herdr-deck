import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STOP_TUNNEL_SH, STRAY_TUNNELS_SH } from '../mods/deck-chat/lib/tunnel.js'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const run = (script, args) => new Promise((resolve) => spawn('sh', ['-c', script, 'deck-chat', ...args], { stdio: 'ignore' }).on('close', resolve))

/** A stand-in for `ssh -N -L …` (named ssh, so ps shows it as one), forwarding `port` and logging to `log`. */
function fakeTunnel(dir, port, log) {
  const ssh = join(dir, 'ssh')
  if (!existsSync(ssh)) writeFileSync(ssh, '#!/bin/sh\nwhile :; do sleep 0.05; done\n', { mode: 0o755 })
  writeFileSync(log, '')
  return spawn(ssh, ['-N', '-T', '-E', log, '-L', `127.0.0.1:${port}:127.0.0.1:4100`, 'host'], { stdio: 'ignore' })
}

test('a tunnel is stopped only while its pid still forwards its port; its log goes either way', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-chat-tunnel-'))
  const mine = join(dir, 'herdr-deck-ssh.c1.aaa')
  const reused = join(dir, 'herdr-deck-ssh.c1.bbb')
  const procs = [fakeTunnel(dir, 41001, mine), fakeTunnel(dir, 41002, join(dir, 'other.log'))]
  try {
    await wait(200)
    assert.equal(await run(STOP_TUNNEL_SH, [String(procs[0].pid), mine, '41001']), 0)
    // A pid that forwards another port now (reused) is left alone.
    writeFileSync(reused, '')
    assert.equal(await run(STOP_TUNNEL_SH, [String(procs[1].pid), reused, '41001']), 0)
    await wait(200)
    assert.ok(!alive(procs[0].pid), 'the tunnel still runs')
    assert.equal(existsSync(mine), false)
    assert.ok(alive(procs[1].pid), 'a process forwarding another port was stopped')
    assert.equal(existsSync(reused), false)
  } finally {
    for (const p of procs) try { p.kill('SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a chat’s other tunnels are stopped by name; the one it keeps and other chats’ stay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-chat-tunnel-'))
  const procs = [
    fakeTunnel(dir, 41011, join(dir, 'herdr-deck-ssh.c1.old')),
    fakeTunnel(dir, 41012, join(dir, 'herdr-deck-ssh.c1.new')),
    fakeTunnel(dir, 41013, join(dir, 'herdr-deck-ssh.c12.x')),
  ]
  try {
    await wait(200)
    assert.equal(await run(STRAY_TUNNELS_SH, ['c1', String(procs[1].pid)]), 0)
    await wait(200)
    assert.ok(!alive(procs[0].pid), 'a stray tunnel still runs')
    assert.ok(alive(procs[1].pid), 'the tunnel kept was stopped')
    assert.ok(alive(procs[2].pid), 'another chat’s tunnel was stopped')
  } finally {
    for (const p of procs) try { p.kill('SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})
