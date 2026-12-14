import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TAKEOVER_SH, parseTakeover, occupied, holderTerminal, RECENT_SEC } from '../mods/deck-chat/lib/takeover.js'

function home(files, ageSec = 600) {
  const h = mkdtempSync(join(tmpdir(), 'deck-chat-takeover-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(h, path, '..'), { recursive: true })
    writeFileSync(join(h, path), text)
    const t = Date.now() / 1000 - ageSec
    utimesSync(join(h, path), t, t)
  }
  return h
}
const look = (h, kind, id) =>
  parseTakeover(execFileSync('sh', ['-c', TAKEOVER_SH, 'deck-chat', kind, id, ''], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } }))

/** A process that looks like `claude --resume <id>` (its argv names claude and the id) until stopped. */
function holder(...args) {
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', ...args], { stdio: 'ignore' })
  return p
}
const until = async (fn) => {
  for (let i = 0; i < 50 && !fn(); i++) await new Promise((r) => setTimeout(r, 20))
}

const LOG = '{"type":"user","cwd":"/r/first","message":{"content":"a"}}\n{"type":"assistant","cwd":"/r/now \\"here\\"","message":{"content":[]}}\n'

test('a session nobody has open: where its file is, how many lines it has, how long ago it was written, and the folder it last worked in', () => {
  const h = home({ '.claude/projects/-r/s1.jsonl': LOG })
  const t = look(h, 'claude', 's1')
  assert.equal(t.file, join(h, '.claude/projects/-r/s1.jsonl'))
  assert.equal(t.lines, 2)
  assert.ok(t.age >= 590 && t.age < 700, `age ${t.age}`)
  assert.equal(t.cwd, '/r/now "here"')
  assert.deepEqual(t.holders, [])
  assert.equal(occupied(t), null)
})

test('a session with no file here has none, and an id that is not one word is not looked for', () => {
  const h = home({})
  assert.deepEqual(look(h, 'claude', 'nope'), { file: null, lines: 0, age: null, cwd: null, holders: [] })
  assert.equal(execFileSync('sh', ['-c', TAKEOVER_SH, 'deck-chat', 'claude', 'a b', ''], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } }), '')
})

test('a process whose arguments name the session holds it, with the processes it runs under; the check itself does not', async () => {
  const h = home({ '.claude/projects/-r/s2.jsonl': LOG })
  const p = holder('claude', '--resume', 's2')
  try {
    let t
    await until(() => (t = look(h, 'claude', 's2')).holders.length)
    assert.deepEqual(t.holders.map((x) => [x.pid, x.how]), [[p.pid, ['argv']]])
    const chain = t.holders[0].chain
    assert.equal(chain[0].pid, p.pid)
    assert.equal(chain[1].pid, process.pid)
    assert.match(chain[0].args, /claude --resume s2/)
    assert.deepEqual(occupied(t), { by: 'process', holders: t.holders })
    // Another session's id in the arguments is not this one.
    assert.deepEqual(look(h, 'claude', 's').holders, [])
  } finally {
    p.kill()
  }
})

test('Claude’s own record of a running process names the session it has open', async () => {
  const p = holder('claude')
  const h = home({ '.claude/projects/-r/s3.jsonl': LOG, [`.claude/sessions/${p.pid}.json`]: `{"pid":${p.pid},"sessionId":"s3","cwd":"/r"}`, '.claude/sessions/1.json': '{"pid":999999,"sessionId":"s3"}' })
  try {
    const t = look(h, 'claude', 's3')
    assert.deepEqual(t.holders.map((x) => [x.pid, x.how]), [[p.pid, ['registry']]])
  } finally {
    p.kill()
  }
  // Once the process is gone its record names no one.
  await until(() => p.exitCode !== null || p.signalCode !== null)
  assert.deepEqual(look(h, 'claude', 's3').holders, [])
})

test('a file written moments ago may still be in use by a program the check can’t see', () => {
  const t = { file: '/f', lines: 3, age: 2, cwd: null, holders: [] }
  assert.deepEqual(occupied(t), { by: 'recent', age: 2 })
  assert.equal(occupied({ ...t, age: RECENT_SEC }), null)
  // Whoever just ended the process that wrote it can say so.
  assert.equal(occupied(t, { recent: 0 }), null)
})

test('the terminal a holder runs in is the nearest one up its chain whose program or shell it is', () => {
  const chain = [{ pid: 30, ppid: 20, args: 'claude --resume s' }, { pid: 20, ppid: 10, args: '-zsh' }, { pid: 10, ppid: 1, args: 'herdr-core' }]
  const terms = [{ address: 't1', pid: 10, fg: 99 }, { address: 't2', pid: 20, fg: 30 }, { address: 't3', pid: 5, fg: 6 }]
  assert.equal(holderTerminal({ chain }, terms).address, 't2')
  assert.equal(holderTerminal({ chain: chain.slice(1) }, terms).address, 't2')
  assert.equal(holderTerminal({ chain }, [terms[2]]), null)
})

const AG = '.gemini/antigravity-cli'
const AGY_LOG = '{"type":"USER_INPUT","content":"<USER_REQUEST>\\nhi\\n</USER_REQUEST>"}\n{"type":"PLANNER_RESPONSE","content":"hi"}\n'

test('an Antigravity conversation: its transcript, and the folder agy last ran it in, from what agy and Deck keep', () => {
  const transcript = `${AG}/brain/c1/.system_generated/logs/transcript.jsonl`
  // Deck's statusLine heartbeat names the folder; without one, agy's last conversation per folder; without that, its metadata.
  const h = home({
    [transcript]: AGY_LOG,
    [`${AG}/deck-heartbeats/c1.json`]: '{"cwd":"/r/beat","session_id":"c1"}',
    [`${AG}/cache/last_conversations.json`]: '{\n  "/r/last": "c1",\n  "/r/other": "c2"\n}',
  })
  const t = look(h, 'antigravity', 'c1')
  assert.equal(t.file, join(h, transcript))
  assert.equal(t.lines, 2)
  assert.equal(t.cwd, '/r/beat')
  const h2 = home({ [transcript]: AGY_LOG, [`${AG}/cache/last_conversations.json`]: '{\n  "/r/last \\"x\\"": "c1",\n  "/r/other": "c2"\n}' })
  assert.equal(look(h2, 'antigravity', 'c1').cwd, '/r/last "x"')
  const h3 = home({
    [transcript]: AGY_LOG,
    [`${AG}/cache/conversation_metadata.json`]: '{\n "conversations": {\n  "c1": {\n   "summary": {\n    "ID": "c1",\n    "WorkspaceURIs": [\n     "file:///r/meta%20dir"\n    ]\n   }\n  }\n }\n}',
  })
  assert.equal(look(h3, 'antigravity', 'c1').cwd, '/r/meta dir')
  assert.equal(look(home({ [transcript]: AGY_LOG }), 'antigravity', 'c1').cwd, null)
})

test('a process with an Antigravity conversation’s database open for writing holds it, as `agy acp` and agy’s terminal UI do; a reader doesn’t', async () => {
  const h = home({ [`${AG}/brain/c3/.system_generated/logs/transcript.jsonl`]: AGY_LOG, [`${AG}/conversations/c3.db`]: '' })
  const db = join(h, `${AG}/conversations/c3.db`)
  // Antigravity's desktop app keeps every CLI conversation's database open to read it.
  const open = (mode) => spawn(process.execPath, ['-e', `require('fs').openSync(${JSON.stringify(db)}, '${mode}'); setTimeout(() => {}, 30000)`], { stdio: 'ignore' })
  const reader = open('r')
  const writer = open('r+')
  try {
    let t
    await until(() => (t = look(h, 'antigravity', 'c3')).holders.length)
    await new Promise((r) => setTimeout(r, 200))
    t = look(h, 'antigravity', 'c3')
    assert.deepEqual(t.holders.map((x) => [x.pid, x.how]), [[writer.pid, ['open']]])
    assert.ok(occupied(t))
  } finally {
    reader.kill()
    writer.kill()
  }
})
