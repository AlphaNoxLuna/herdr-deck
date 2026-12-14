import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  LOG_SH, SNAPSHOT_SH, parseLogRead, parseSnapshot, needsHead, chatPacket, firstMessage, writeSteps,
  followHandoffs, handOn, forgetChain, withoutPacketLine,
} from '../mods/deck-chat/lib/switch.js'
import { packetParts, packetItems } from '../mods/deck-chat/lib/packet.js'
import { parseSessionLog, visibleHandoffItems, selectHandoffItems, buildHandoffPacket, handoffArchivePath, est, BUDGET, LOG_TAIL } from '../mods/deck-chat/lib/handoff.js'

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const sh = (script, args, env = {}) => execFileSync('sh', ['-c', script, 'deck-chat', ...args], { encoding: 'utf8', env: { ...process.env, ...env } })

// The packet a chat hands over is the one Deck's "Continue in another agent" makes (herdr/mods/deck/
// continue.js): the newest 40 items and the goal, picked within the budget left after the snapshot.
test('the chat’s Handoff Packet is made the way Continue in another agent makes it', () => {
  const tail = fixture('claude-history.jsonl')
  const snapshot = 'Status:\n M notes.txt'
  const facts = { from: 'w1:t3', program: 'Claude Code', model: 'claude-haiku-5-5', folder: '/work', branch: 'main', gitSnapshot: snapshot, message: 'Carry on with the notes', file: '/home/me/.claude/projects/p/s.jsonl' }
  const got = chatPacket({ kind: 'claude', tail, id: 'abc', ...facts })

  const items = parseSessionLog('claude', tail).items
  const vis = visibleHandoffItems(items, 40)
  const on = selectHandoffItems(vis.items, Math.max(2000, BUDGET - est(snapshot)))
  const want = buildHandoffPacket({ ...facts, log: facts.file, allItems: items, selectedIds: on, archivePath: handoffArchivePath('abc') })
  assert.deepEqual(got, want)
  assert.match(got.launchText, /^<herdr-handoff v="2" from="w1:t3" program="Claude Code" model="claude-haiku-5-5" folder="\/work" branch="main"/)
  assert.ok(got.launchText.endsWith('User message:\nCarry on with the notes'))
  assert.ok(got.launchText.includes('Workspace snapshot:\nStatus:\n M notes.txt'))
})

test('a session without a log hands over the message and the snapshot alone', () => {
  const got = chatPacket({ kind: 'codex', from: 'w1:t3', program: 'Codex', model: 'gpt-6-luna', folder: '/work', message: 'Go on', id: 'x' })
  assert.equal(got.needsArchive, false)
  assert.ok(got.launchText.endsWith('User message:\nGo on'))
})

test('the start of the log is read too only when the end read has no boundary and the log is longer', () => {
  const tail = fixture('claude-history.jsonl')
  assert.equal(needsHead('claude', tail, tail.length), false)
  assert.equal(needsHead('claude', tail, LOG_TAIL + 1), true)
  const cleared = '{"type":"system","subtype":"compact_boundary","timestamp":"2026-01-01T00:00:00Z"}\n' + tail
  assert.equal(needsHead('claude', cleared, LOG_TAIL + 1), parseSessionLog('claude', cleared).hasBoundary === false)
})

test('the start of a long log rescues the goal the end has lost', () => {
  const head = '{"type":"user","message":{"role":"user","content":"The original goal"},"timestamp":"2026-01-01T00:00:00Z"}\n'
  const got = chatPacket({ kind: 'claude', tail: fixture('claude-history.jsonl'), head, from: 'w1:t3', program: 'Claude Code', model: 'm', folder: '/w', message: 'Go', id: 'h' })
  assert.ok(got.launchText.includes('[you] The original goal') || got.archiveText.includes('The original goal'))
})

test('Antigravity’s first message keeps the slash commands quoted in the history inert, but not in the message', () => {
  const text = '<herdr-handoff v="2">\n[you] run /clear now\n</herdr-handoff>\n\nUser message:\n/compact'
  assert.equal(firstMessage('antigravity', text, {}).text, '<herdr-handoff v="2">\n[you] run /⁠clear now\n</herdr-handoff>\n\nUser message:\n/compact')
  assert.deepEqual(firstMessage('codex', text, { effort: 'high', images: [] }), { text, effort: 'high' })
  assert.deepEqual(firstMessage('claude', 'x', { images: [{ mediaType: 'image/png', data: 'AA', ref: '/r' }] }), { text: 'x', images: [{ mediaType: 'image/png', data: 'AA', ref: '/r' }] })
})

test('the log script prints the session file’s size and path, then its end; N without one', () => {
  const home = mkdtempSync(join(tmpdir(), 'deck-chat-switch-'))
  mkdirSync(join(home, '.claude/projects/p'), { recursive: true })
  writeFileSync(join(home, '.claude/projects/p/S1.jsonl'), 'one\ntwo\nthree\n')
  const out = sh(LOG_SH, ['claude', 'S1', '', '9'], { HOME: home })
  assert.deepEqual(parseLogRead(out), { size: 14, file: join(home, '.claude/projects/p/S1.jsonl'), text: 'wo\nthree\n' })
  assert.equal(parseLogRead(sh(LOG_SH, ['claude', 'S2', '', '9'], { HOME: home })), null)
  assert.equal(parseLogRead(sh(LOG_SH, ['claude', '../x', '', '9'], { HOME: home })), null)
})

test('the snapshot script names the branch, then gives Deck’s Workspace Snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-chat-snap-'))
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' })
  git('init', '-q', '-b', 'feat/x')
  git('-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'first')
  writeFileSync(join(dir, 'a.txt'), 'hi\n')
  const got = parseSnapshot(sh(SNAPSHOT_SH, [dir]))
  assert.equal(got.branch, 'feat/x')
  assert.match(got.snapshot, /^Status:\n\?\? a\.txt/)
  assert.match(got.snapshot, /Recent commits:\n[0-9a-f]+ first/)
  assert.deepEqual(parseSnapshot(sh(SNAPSHOT_SH, [mkdtempSync(join(tmpdir(), 'deck-chat-nogit-'))])), { branch: '', snapshot: '' })
})

test('a file is written on the agent’s machine in pieces, private, and never with half a character', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-chat-write-'))
  const file = join(dir, 'sub', 'first.json')
  const text = 'ab😀cd😀e'.repeat(3)
  const steps = writeSteps(file, text, 3)
  assert.ok(steps.length > 3)
  for (const [script, args] of steps) {
    assert.ok(!/[\uD800-\uDBFF]$/.test(args[1]), 'no piece ends inside a surrogate pair')
    sh(script, args)
  }
  assert.equal(readFileSync(file, 'utf8'), text)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  // Written again, the file starts over.
  for (const [script, args] of writeSteps(file, 'new')) sh(script, args)
  assert.equal(readFileSync(file, 'utf8'), 'new')
})

test('a Handoff Packet’s parts: who it came from and the person’s own words', () => {
  const packet = '<herdr-handoff v="2" from="w1:t2" program="Codex" model="gpt-6-luna">\n[you] a </herdr-handoff> quoted\n</herdr-handoff>\n\nUser message:\nGo on\nplease'
  assert.deepEqual(packetParts(packet), { from: 'w1:t2', program: 'Codex', model: 'gpt-6-luna', message: 'Go on\nplease' })
  assert.equal(packetParts('just words'), null)
})

// Codex's paged rollout keeps the person's message whole, so history takes the packet apart itself.
test('a history message that is a Handoff Packet shows as the handoff line and the person’s words', () => {
  const packet = '<herdr-handoff v="2" from="t6p" program="Claude Code" model="claude-haiku-5-5">\n[you] hi\n</herdr-handoff>\n\nUser message:\nGo on'
  assert.deepEqual(packetItems({ t: 'user', id: 'h:l3', text: packet, line: 3 }), [
    { id: 'h:l3.h', line: 3, t: 'divider', kind: 'handoff', from: 'Claude Code', model: 'claude-haiku-5-5' },
    { t: 'user', id: 'h:l3', text: 'Go on', line: 3 },
  ])
  const plain = { t: 'user', id: 'h:l4', text: 'hi', line: 4 }
  assert.deepEqual(packetItems(plain), [plain])
})

// A chat pane's props never change; the chats it handed off to are kept in shared deck.chat.handed.
test('a chat pane follows the chats it handed off to, and knows the ones before', () => {
  const a = { id: 'c-a', kind: 'claude', hand: 'ha', terminal: 't1', cwd: '/w' }
  const b = { id: 'c-b', kind: 'codex', hand: 'hb', terminal: 't2', cwd: '/w' }
  const c = { id: 'c-c', kind: 'antigravity', hand: 'hc', terminal: 't3', cwd: '/w' }
  let handed = handOn({}, 'c-a', { to: b, from: { kind: 'claude', session: 'S1' }, label: { agent: 'Codex', model: 'gpt-6-luna' } }, 1000)
  handed = handOn(handed, 'c-b', { to: c, from: { kind: 'codex', session: 'T1', on: 'company' }, label: { agent: 'Antigravity', model: 'Gemini 4 Neon' } }, 2000)
  const got = followHandoffs(handed, a)
  assert.deepEqual(got.p, c)
  assert.deepEqual(got.past, [
    { id: 'c-a', kind: 'claude', session: 'S1', to: { agent: 'Codex', model: 'gpt-6-luna' } },
    { id: 'c-b', kind: 'codex', session: 'T1', on: 'company', to: { agent: 'Antigravity', model: 'Gemini 4 Neon' } },
  ])
  assert.deepEqual(followHandoffs(handed, c), { p: c, past: [] })
  assert.deepEqual(followHandoffs({ 'c-a': { to: a } }, a).p, a, 'a loop ends')
  assert.deepEqual(Object.keys(forgetChain(handed, ['c-a', 'c-b'])), [])
})

test('handoffs a month old are forgotten as new ones are kept', () => {
  const day = 86_400_000
  const handed = handOn({ old: { to: {}, at: 0 }, recent: { to: {}, at: 20 * day } }, 'new', { to: {} }, 31 * day)
  assert.deepEqual(Object.keys(handed).sort(), ['new', 'recent'])
  assert.equal(handed.new.at, 31 * day)
})

test('a chat handed over from another agent leaves out its packet’s line where the line above says it', () => {
  const items = [{ t: 'divider', id: 'you-1.h', kind: 'handoff', from: 'Claude Code' }, { t: 'user', id: 'you-1', text: 'Go' }, { t: 'divider', id: 'b', kind: 'clear' }]
  assert.deepEqual(withoutPacketLine(items), items.slice(1))
  const plain = [{ t: 'user', id: 'you-1', text: 'Go' }]
  assert.equal(withoutPacketLine(plain), plain)
})
