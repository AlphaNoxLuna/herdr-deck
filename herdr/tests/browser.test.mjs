import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_URL,
  normalizeUrl,
  fileUrl,
  parseDevToolsActivePort,
  parseLaunchOutput,
  parseTunnelOutput,
  parseSshTarget,
  buildLaunchScript,
  buildSweepScript,
  FrameSlots,
  InputGate,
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

test('fileUrl encodes each segment and keeps the path absolute', () => {
  assert.equal(fileUrl('/tmp/x/index.html'), 'file:///tmp/x/index.html')
  assert.equal(fileUrl('/tmp/a b/index.html'), 'file:///tmp/a%20b/index.html')
  // A # or ? in a name is part of the path, not a fragment or query.
  assert.equal(fileUrl('/tmp/a#b/c?.html'), 'file:///tmp/a%23b/c%3F.html')
  assert.equal(fileUrl('/Users/noxluna/Project/Me/ai/agent_eng/index.html'), 'file:///Users/noxluna/Project/Me/ai/agent_eng/index.html')
  assert.equal(fileUrl('/tmp/学习/笔记.html'), `file:///tmp/${encodeURIComponent('学习')}/${encodeURIComponent('笔记')}.html`)
  assert.equal(fileUrl('tmp/x.html'), 'file:///tmp/x.html')
  assert.equal(fileUrl(''), '')
  assert.equal(fileUrl(null), '')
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A stand-in for Chrome: takes --user-data-dir and keeps it on its command line, writes
// DevToolsActivePort, and (like Chrome) writes into its profile while it shuts down.
function fakeBrowser(dir) {
  const path = join(dir, 'fake-chrome')
  writeFileSync(path, [
    '#!/bin/sh',
    'for a in "$@"; do case "$a" in --user-data-dir=*) d="${a#--user-data-dir=}";; esac; done',
    'trap \'sleep 0.3; mkdir -p "$d/Default"; echo x > "$d/Default/Preferences"; exit 0\' TERM',
    'printf "45678\\n/devtools/browser/fake\\n" > "$d/DevToolsActivePort"',
    'while :; do sleep 0.05; done',
  ].join('\n'), { mode: 0o755 })
  return path
}

async function launch(fake, tmp, previous = ['', ''], tag = 'tab1') {
  const child = spawn('sh', ['-c', buildLaunchScript(), `deck-launch:${tag}`, 'about:blank', 'en-US', '800,600', ...previous, tag], {
    detached: true,
    env: { ...process.env, HERDR_BROWSER_BIN: fake, TMPDIR: tmp },
  })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  const code = await new Promise((resolve) => child.on('close', resolve))
  assert.equal(code, 0)
  const info = parseLaunchOutput(out)
  assert.ok(info, `launcher printed no browser: ${out}`)
  return { child, info }
}

const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

test('launch script keeps the browser alive when its process group is killed', async () => {
  // herdr-core's `exec --on <machine>` kills the command's whole process group once it returns,
  // nohup or not; a remote browser that stays in that group dies before DevTools is reached.
  const dir = mkdtempSync(join(tmpdir(), 'deck-launch-'))
  let pid = null
  try {
    const { child, info } = await launch(fakeBrowser(dir), dir)
    pid = info.pid
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
    await wait(200)
    assert.ok(alive(pid), 'browser died with the launcher process group')
  } finally {
    if (pid) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('launch script reattaches to its live browser and replaces a dead one', async () => {
  // Reconnecting (Retry, a dropped tunnel, a reloaded mod or app) must find the same browser, or
  // its pages and history are gone and the old one keeps running with no tab.
  const dir = mkdtempSync(join(tmpdir(), 'deck-launch-'))
  const fake = fakeBrowser(dir)
  const pids = []
  try {
    const { info: first } = await launch(fake, dir)
    pids.push(first.pid)
    const { info: again } = await launch(fake, dir, [String(first.pid), first.dir])
    assert.deepEqual(
      { pid: again.pid, port: again.port, wsPath: again.wsPath, dir: again.dir },
      { pid: first.pid, port: first.port, wsPath: first.wsPath, dir: first.dir },
    )

    process.kill(first.pid, 'SIGKILL')
    while (alive(first.pid)) await wait(20)
    const { info: fresh } = await launch(fake, dir, [String(first.pid), first.dir])
    pids.push(fresh.pid)
    assert.notEqual(fresh.pid, first.pid)
    assert.notEqual(fresh.dir, first.dir)
    assert.equal(existsSync(first.dir), false, 'the dead browser\'s profile was left behind')
  } finally {
    for (const pid of pids) try { process.kill(pid, 'SIGKILL') } catch {}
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

test('InputGate keeps one command in flight and folds the events that wait into one', async () => {
  const sent = []
  const answers = []
  const send = (event) => {
    sent.push(event)
    return new Promise((resolve, reject) => answers.push({ resolve, reject }))
  }
  const settled = () => new Promise((resolve) => setImmediate(resolve))

  // A trackpad scroll: the first turn goes out, the rest add up while it is in flight.
  const wheel = new InputGate(send, (waiting, next) => ({ ...next, deltaY: waiting.deltaY + next.deltaY }))
  for (let i = 0; i < 10; i++) wheel.push({ x: i, deltaY: 40 })
  assert.deepEqual(sent, [{ x: 0, deltaY: 40 }])

  answers.shift().resolve()
  await settled()
  assert.deepEqual(sent, [{ x: 0, deltaY: 40 }, { x: 9, deltaY: 360 }])

  // A failed command frees the gate too; with nothing waiting, nothing more is sent.
  answers.shift().reject(new Error('CDP disconnected'))
  await settled()
  assert.equal(sent.length, 2)
  wheel.push({ x: 1, deltaY: -40 })
  assert.deepEqual(sent.at(-1), { x: 1, deltaY: -40 })

  // Pointer moves: the newest replaces the waiting one, and drop() forgets it.
  sent.length = 0
  answers.length = 0
  const move = new InputGate(send)
  move.push({ x: 1 })
  move.push({ x: 2 })
  move.push({ x: 3 })
  move.drop()
  answers.shift().resolve()
  await settled()
  assert.deepEqual(sent, [{ x: 1 }])
  move.push({ x: 4 })
  move.push({ x: 5 })
  answers.shift().resolve()
  await settled()
  assert.deepEqual(sent, [{ x: 1 }, { x: 4 }, { x: 5 }])
})

const sweep =(tag, tmp) => new Promise((resolve) => {
  spawn('sh', ['-c', buildSweepScript(), 'deck-sweep', tag], { stdio: 'ignore', env: { ...process.env, TMPDIR: tmp } })
    .on('close', resolve)
})

test('sweep stops a tab\'s browser and tunnel, removes its files, and leaves other tabs alone', async () => {
  // Closing a tab stops what it started by name (its tab id), since a tab closed while starting
  // never learns its browser's PID. Chrome writes into its profile while shutting down, so the
  // profile goes only once the browser has exited.
  const dir = mkdtempSync(join(tmpdir(), 'deck-sweep-'))
  const fake = fakeBrowser(dir)
  const sshFake = join(dir, 'ssh')
  writeFileSync(sshFake, '#!/bin/sh\nwhile :; do sleep 0.05; done\n', { mode: 0o755 })
  const mine = join(dir, 'herdr-deck-browser.tabA.abc123')
  const other = join(dir, 'herdr-deck-browser.tabB.def456')
  const log = join(dir, 'herdr-deck-ssh.tabA.ghi789')
  for (const d of [mine, other]) mkdirSync(d)
  writeFileSync(log, '')
  const procs = [
    spawn(fake, [`--user-data-dir=${mine}`], { stdio: 'ignore' }),
    spawn(fake, [`--user-data-dir=${other}`], { stdio: 'ignore' }),
    spawn(sshFake, ['-N', '-T', '-E', log, 'host'], { stdio: 'ignore' }),
    spawn('sleep', ['30'], { stdio: 'ignore' }),
  ]
  try {
    for (const d of [mine, other]) while (!existsSync(join(d, 'DevToolsActivePort'))) await wait(20)
    assert.equal(await sweep('tabA', dir), 0)
    await wait(500)
    assert.ok(!alive(procs[0].pid), 'tab browser still running')
    assert.ok(!alive(procs[2].pid), 'tab tunnel still running')
    assert.equal(existsSync(mine), false, 'profile left behind (or recreated by the exiting browser)')
    assert.equal(existsSync(log), false)
    assert.ok(alive(procs[1].pid), 'another tab\'s browser was stopped')
    assert.ok(existsSync(other))
    assert.ok(alive(procs[3].pid), 'an unrelated process was stopped')
  } finally {
    for (const pr of procs) try { pr.kill('SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('sweep waits for the tab\'s launch still running and stops the browser it starts', async () => {
  // A tab closed while its browser is starting: the launch finishes after the sweep began.
  const dir = mkdtempSync(join(tmpdir(), 'deck-sweep-'))
  const slow = join(dir, 'slow-chrome')
  writeFileSync(slow, `#!/bin/sh\nsleep 0.8\nexec ${fakeBrowser(dir)} "$@"\n`, { mode: 0o755 })
  let pid = null
  try {
    const launching = launch(slow, dir, ['', ''], 'tabA')
    await wait(300)
    const swept = sweep('tabA', dir)
    pid = (await launching).info.pid
    assert.equal(await swept, 0)
    assert.ok(!alive(pid), 'browser started by the in-flight launch kept running')
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('herdr-deck-browser.')), [])
  } finally {
    if (pid) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})
