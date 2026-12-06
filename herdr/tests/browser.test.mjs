import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_URL,
  normalizeUrl,
  parseDevToolsActivePort,
  parseLaunchOutput,
  parseTunnelOutput,
  parseSshTarget,
  buildLaunchScript,
  FrameSlots,
  stripHeadlessUa,
  cdpModifiers,
  mapViewportPoint,
  cdpKeyEvents,
  formatTabLabel,
} from '../mods/deck/lib/browser.js'

test('normalizeUrl handles schemes, localhost/IP, domains, and search queries', () => {
  assert.equal(normalizeUrl(''), DEFAULT_URL)
  assert.equal(normalizeUrl('   '), DEFAULT_URL)
  assert.equal(normalizeUrl('https://google.com'), 'https://google.com')
  assert.equal(normalizeUrl('http://127.0.0.1:3000/api'), 'http://127.0.0.1:3000/api')
  assert.equal(normalizeUrl('about:blank'), 'about:blank')
  assert.equal(normalizeUrl('localhost:5173'), 'http://localhost:5173')
  assert.equal(normalizeUrl('127.0.0.1:8080/health'), 'http://127.0.0.1:8080/health')
  assert.equal(normalizeUrl('[::1]:3000'), 'http://[::1]:3000')
  assert.equal(normalizeUrl('192.168.1.20'), 'http://192.168.1.20')
  assert.equal(normalizeUrl('google.com'), 'https://google.com')
  assert.equal(normalizeUrl('github.com/zed-industries/zed'), 'https://github.com/zed-industries/zed')
  assert.equal(normalizeUrl('devbox:8000'), 'http://devbox:8000')
  assert.equal(normalizeUrl('rust gpui'), 'https://www.google.com/search?q=rust%20gpui')
  assert.equal(normalizeUrl('天气'), 'https://www.google.com/search?q=%E5%A4%A9%E6%B0%94')
})

test('parseDevToolsActivePort and launch/tunnel parsers validate output', () => {
  assert.deepEqual(
    parseDevToolsActivePort('54857\n/devtools/browser/abc-123\n'),
    { port: 54857, wsPath: '/devtools/browser/abc-123' },
  )
  assert.equal(parseDevToolsActivePort('not-a-port\n/devtools/browser/x'), null)
  assert.equal(parseDevToolsActivePort('54857'), null)

  assert.deepEqual(
    parseLaunchOutput('PID=1234\nPORT=54857\nWS=/devtools/browser/abc\nDIR=/tmp/x\nBIN=/usr/bin/chromium\n'),
    { pid: 1234, port: 54857, wsPath: '/devtools/browser/abc', dir: '/tmp/x', bin: '/usr/bin/chromium' },
  )
  assert.equal(parseLaunchOutput('PID=0\nPORT=54857\nWS=/x\nDIR=/tmp/x'), null)

  assert.deepEqual(
    parseTunnelOutput('PID=999\nPORT=31234\nLOG=/tmp/ssh.log\n'),
    { pid: 999, port: 31234, log: '/tmp/ssh.log' },
  )
  assert.equal(parseTunnelOutput(''), null)
})

test('parseSshTarget parses host, user@host:port, IPv6, ssh://, and --via ssh', () => {
  assert.deepEqual(parseSshTarget('vps', false), { ok: true, sshArgs: ['vps'] })
  assert.deepEqual(parseSshTarget('alice@10.0.0.7', false), { ok: true, sshArgs: ['alice@10.0.0.7'] })
  assert.deepEqual(parseSshTarget('alice@10.0.0.7:2222', false), { ok: true, sshArgs: ['-p', '2222', 'alice@10.0.0.7'] })
  assert.deepEqual(parseSshTarget('alice@[::1]:2200', false), { ok: true, sshArgs: ['-p', '2200', 'alice@::1'] })
  assert.deepEqual(parseSshTarget('ssh://alice@example.com:2222', false), { ok: true, sshArgs: ['ssh://alice@example.com:2222'] })
  assert.deepEqual(
    parseSshTarget('ssh -p 2222 -i "/tmp/my key" alice@10.0.0.7', true),
    { ok: true, sshArgs: ['-p', '2222', '-i', '/tmp/my key', 'alice@10.0.0.7'] },
  )
  assert.equal(parseSshTarget('fly ssh console -a app --pty=false -C', true).ok, false)
  assert.equal(parseSshTarget('', false).ok, false)
})

test('stripHeadlessUa removes Headless prefix without altering normal Chrome UA', () => {
  assert.equal(
    stripHeadlessUa('Mozilla/5.0 HeadlessChrome/136.0.0.0 Safari/537.36'),
    'Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36',
  )
})

test('cdpModifiers and mapViewportPoint translate GPUI pointer input', () => {
  assert.equal(cdpModifiers({ alt: true, control: true, platform: false, shift: true }), 1 | 2 | 8)
  assert.deepEqual(
    mapViewportPoint(
      { local_position: { x: 300, y: 200 }, bounds: { x: 10, y: 20, width: 600, height: 400 } },
      { width: 1200, height: 800 },
    ),
    { x: 600, y: 400 },
  )
  assert.deepEqual(
    mapViewportPoint(
      { local_position: { x: -10, y: 999 }, bounds: { x: 0, y: 0, width: 100, height: 100 } },
      { width: 800, height: 600 },
    ),
    { x: 0, y: 600 },
  )
  assert.equal(mapViewportPoint({}, { width: 800, height: 600 }), null)
})

test('cdpKeyEvents maps printable, special, modified, and keyUp events', () => {
  const enter = cdpKeyEvents({ key: 'enter', modifiers: {} }, 'down')
  assert.equal(enter.length, 1)
  assert.equal(enter[0].type, 'keyDown')
  assert.equal(enter[0].key, 'Enter')
  assert.equal(enter[0].text, '\r')

  const back = cdpKeyEvents({ key: 'backspace', modifiers: {} }, 'down')
  assert.equal(back[0].type, 'rawKeyDown')
  assert.equal(back[0].windowsVirtualKeyCode, 8)

  const letter = cdpKeyEvents({ key: 'a', key_char: 'A', modifiers: { shift: true } }, 'down')
  assert.equal(letter[0].type, 'keyDown')
  assert.equal(letter[0].text, 'A')
  assert.equal(letter[0].code, 'KeyA')
  assert.equal(letter[0].modifiers, 8)

  const cmdA = cdpKeyEvents({ key: 'a', key_char: 'a', modifiers: { platform: true } }, 'down')
  assert.equal(cmdA[0].type, 'rawKeyDown')
  assert.equal(cmdA[0].text, undefined)
  assert.equal(cmdA[0].modifiers, 4)

  const up = cdpKeyEvents({ key: 'enter', modifiers: {} }, 'up')
  assert.equal(up[0].type, 'keyUp')
  assert.equal(up[0].key, 'Enter')
})

test('formatTabLabel prefers non-blank title, else URL host, else fallback', () => {
  assert.equal(formatTabLabel('Google', 'https://www.google.com'), 'Google')
  assert.equal(formatTabLabel('', 'http://127.0.0.1:3000/app'), '127.0.0.1:3000')
  assert.equal(formatTabLabel('about:blank', 'about:blank', 'Browser'), 'Browser')
})

test('launch script keeps the browser alive when its process group is killed', async () => {
  // herdr-core's `exec --on <machine>` kills the command's whole process group once it returns,
  // nohup or not; a remote browser that stays in that group dies before DevTools is reached.
  const dir = mkdtempSync(join(tmpdir(), 'deck-launch-'))
  const fake = join(dir, 'fake-chrome')
  writeFileSync(fake, [
    '#!/bin/sh',
    'for a in "$@"; do case "$a" in --user-data-dir=*) d="${a#--user-data-dir=}";; esac; done',
    'printf "45678\\n/devtools/browser/fake\\n" > "$d/DevToolsActivePort"',
    'exec sleep 30',
  ].join('\n'), { mode: 0o755 })
  let pid = null
  try {
    const child = spawn('sh', ['-c', buildLaunchScript(), 'deck-browser', 'about:blank', 'en-US', '800,600'], {
      detached: true,
      env: { ...process.env, HERDR_BROWSER_BIN: fake, TMPDIR: dir },
    })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    const code = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(code, 0)
    pid = parseLaunchOutput(out)?.pid
    assert.ok(pid, `launcher printed no PID: ${out}`)
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.doesNotThrow(() => process.kill(pid, 0), 'browser died with the launcher process group')
  } finally {
    if (pid) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('FrameSlots shows a frame only after it settled in the hidden slot', () => {
  const f = new FrameSlots()
  assert.deepEqual(f.offer('f-1'), [])
  assert.deepEqual(f.load(), [])
  assert.equal(f.shown, null)
  assert.equal(f.paths[1 - f.front], 'f-1')

  // Frames arriving while one is settling collapse to the latest; the skipped one can go.
  assert.deepEqual(f.offer('f-2'), [])
  assert.deepEqual(f.offer('f-3'), ['f-2'])
  assert.equal(f.load(), null)
  assert.equal(f.shown, null)

  f.settle()
  assert.equal(f.shown, 'f-1')
  assert.deepEqual(f.load(), [])
  assert.equal(f.paths[1 - f.front], 'f-3')
  assert.equal(f.shown, 'f-1')

  f.settle()
  assert.equal(f.shown, 'f-3')
  assert.deepEqual(f.offer('f-4'), [])
  assert.deepEqual(f.load(), ['f-1'])
  assert.equal(f.shown, 'f-3')
  assert.equal(f.load(), null)
})
