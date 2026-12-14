import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync, realpathSync, chmodSync, statSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { USAGE_SH, ACCOUNT_SH, GIT_SNAPSHOT_SH, parseUsageOutput, parseAccountOutput } from '../mods/deck/lib/collect.js'
import {
  CLAUDE_STATUSLINE_SH, INSTALL_CLAUDE_STATUSLINE_SH, claudeInstallArgs, patchClaudeSettings,
  ANTIGRAVITY_STATUSLINE_SH, INSTALL_ANTIGRAVITY_STATUSLINE_SH, antigravityInstallArgs, patchAntigravitySettings,
} from '../mods/deck/lib/statusline.js'
import { PRUNE_ARCHIVE_SH } from '../mods/deck/lib/handoff.js'
import { createSessionFile, SESSION_DIR } from '../../packages/deck-chat/mods/deck-chat/lib/sessionfile.js'

function home() {
  const h = mkdtempSync(join(tmpdir(), 'deck-home-'))
  return h
}
function put(path, text, ageSec = 0) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  if (ageSec) {
    const t = Date.now() / 1000 - ageSec
    utimesSync(path, t, t)
  }
}
const run = (h, script, args) => execFileSync('sh', ['-c', script, 'deck', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
const ECHO = '{ print "L\\t" FILENAME }'

test('a claude agent finds its transcript through its process session file', () => {
  const h = home()
  put(join(h, '.claude/sessions/123.json'), '{"pid":123,"sessionId":"s1","cwd":"/r/a b","name":"Fix login"}')
  put(join(h, '.claude/projects/-r-a-b/s1.jsonl'), '{"x":1}\n', 60)
  put(join(h, '.claude/projects/-r-a-b/s2.jsonl'), '{"x":2}\n')
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a b', '123', '', ECHO]))
  assert.equal(r.file, join(h, '.claude/projects/-r-a-b/s1.jsonl'))
  assert.equal(r.size, 8)
  assert.equal(r.name, 'Fix login')
  assert.equal(r.same, false)
  assert.match(r.body, /s1\.jsonl/)
})

test('without a pid the newest session file for the folder wins, else the newest transcript', () => {
  const h = home()
  put(join(h, '.claude/sessions/9.json'), '{"pid":9,"sessionId":"old","cwd":"/r/a"}', 120)
  put(join(h, '.claude/sessions/10.json'), '{"pid":10,"sessionId":"s1","cwd":"/r/a"}', 30)
  put(join(h, '.claude/sessions/11.json'), '{"pid":11,"sessionId":"s9","cwd":"/r/other"}')
  put(join(h, '.claude/projects/-r-a/s1.jsonl'), '{}\n', 60)
  put(join(h, '.claude/projects/-r-a/s3.jsonl'), '{}\n')
  assert.equal(parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a', '', '', ECHO])).file, join(h, '.claude/projects/-r-a/s1.jsonl'))
  const bare = home()
  put(join(bare, '.claude/projects/-r-a/s1.jsonl'), '{}\n', 60)
  put(join(bare, '.claude/projects/-r-a/s3.jsonl'), '{}\n')
  assert.equal(parseUsageOutput(run(bare, USAGE_SH, ['claude', '/r/a', '', '', ECHO])).file, join(bare, '.claude/projects/-r-a/s3.jsonl'))
})

test('a fresh session whose transcript does not exist yet is not mistaken for an older one', () => {
  const h = home()
  put(join(h, '.claude/sessions/77.json'), '{"pid":77,"sessionId":"new","cwd":"/r"}')
  put(join(h, '.claude/projects/-r/old.jsonl'), '{}\n', 60)
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r', '77', '', ECHO]))
  assert.equal(r.file, null)
  assert.equal(r.fresh, true)
})

test('without a session registry, a transcript older than the agent process is not its', () => {
  const h = home()
  put(join(h, '.claude/projects/-r/old.jsonl'), '{}\n', 600)
  // This test's own process started moments ago: the transcript predates it.
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r', String(process.pid), '', ECHO]))
  assert.equal(r.file, null)
  assert.equal(r.fresh, true)
})

test('an unchanged transcript is not read again', () => {
  const h = home()
  put(join(h, '.claude/projects/-r/s.jsonl'), '{"x":1}\n')
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r', '', '8', ECHO]))
  assert.equal(r.same, true)
  assert.equal(r.body, '')
})

test('a codex agent finds the newest rollout started in its folder', () => {
  const h = home()
  const meta = (cwd) => JSON.stringify({ timestamp: 't', type: 'session_meta', payload: { id: 'x', timestamp: 't', cwd } }) + '\n'
  put(join(h, '.codex/sessions/2026/12/04/rollout-a.jsonl'), meta('/r'), 300)
  put(join(h, '.codex/sessions/2026/12/05/rollout-b.jsonl'), meta('/r'), 100)
  put(join(h, '.codex/sessions/2026/12/05/rollout-c.jsonl'), meta('/elsewhere'))
  const r = parseUsageOutput(run(h, USAGE_SH, ['codex', '/r', '', '', ECHO]))
  assert.equal(r.file, join(h, '.codex/sessions/2026/12/05/rollout-b.jsonl'))
})

test('no log at all reports nothing', () => {
  const h = home()
  assert.equal(parseUsageOutput(run(h, USAGE_SH, ['claude', '/r', '', '', ECHO])).file, null)
})

// Reading another process's environment needs ps -E (macOS) or /proc; sandboxes may refuse both.
const canReadEnv = (() => {
  try {
    return /PATH=/.test(execFileSync('sh', ['-c', `tr '\\0' '\\n' < /proc/${process.pid}/environ 2>/dev/null || ps -wwE -p ${process.pid} -o command=`], { encoding: 'utf8' }))
  } catch {
    return false
  }
})()

test('a claude agent started with CLAUDE_CONFIG_DIR keeps its logs there', { skip: !canReadEnv && 'this shell cannot read process environments' }, async () => {
  const h = home()
  const cfg = join(h, '.tclaude')
  // A stand-in agent: a wrapper whose child carries the variable, as tclaude does.
  // (macOS hides the environment of its own binaries such as sh, so the agent itself is node.)
  const child = spawn('sh', ['-c', `"${process.execPath}" -e "setTimeout(() => {}, 30000)" & wait`], { env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: cfg } })
  await new Promise((r) => setTimeout(r, 300))
  try {
    put(join(h, '.claude/projects/-r/wrong.jsonl'), '{}\n')
    put(join(cfg, 'projects/-r/right.jsonl'), '{}\n')
    const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r', String(child.pid), '', ECHO]))
    assert.equal(r.cfg, cfg)
    assert.equal(r.file, join(cfg, 'projects/-r/right.jsonl'))
  } finally {
    execFileSync('pkill', ['-P', String(child.pid)])
    child.kill()
  }
})

/**
 * A stand-in for a Deck Chat bridge: a node process running a file named bridge.mjs, with a CLI
 * child when `child`, and the session file the real bridge writes for `session` (its events'
 * kind, cwd, sessionId and costUsd). Returns { pid, child }.
 */
async function chatBridge(t, h, session, { child = false, name = 'bridge.mjs' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'deck-bridge-'))
  const file = join(dir, name)
  writeFileSync(file, child
    ? `import { spawn } from 'node:child_process'
       const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' })
       console.log(c.pid)
       setTimeout(() => {}, 30000)`
    : `console.log(0); setTimeout(() => {}, 30000)`)
  const proc = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'ignore'] })
  const kid = Number(await new Promise((resolve) => proc.stdout.once('data', (d) => resolve(String(d).trim())))) || null
  t.after(() => {
    if (kid) try { process.kill(kid) } catch {}
    proc.kill()
  })
  if (session) {
    const file = createSessionFile({ dir: join(h, SESSION_DIR), pid: proc.pid })
    file.note({ type: 'session', kind: session.kind, cwd: session.cwd, sessionId: session.sessionId })
    if (session.costUsd !== undefined) file.note({ type: 'turn_end', ok: true, costUsd: session.costUsd })
  }
  return { pid: proc.pid, child: kid }
}

test('a chat bridge’s session file names the Claude session its CLI child runs, and what it has cost', async (t) => {
  const h = home()
  // Another Claude in the same folder, newer: the folder guess would pick it.
  put(join(h, '.claude/sessions/999.json'), '{"pid":999,"sessionId":"other","cwd":"/r/a"}')
  put(join(h, '.claude/projects/-r-a/other.jsonl'), '{}\n')
  put(join(h, '.claude/projects/-r-a/mine.jsonl'), '{"x":1}\n', 60)
  const b = await chatBridge(t, h, { kind: 'claude', sessionId: 'mine', cwd: '/r/a', costUsd: 0.42 })
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a', String(b.pid), '', ECHO]))
  assert.equal(r.file, join(h, '.claude/projects/-r-a/mine.jsonl'))
  assert.equal(r.cost, 0.42)
})

test('a chat bridge with no transcript yet is fresh, and a session file whose pid is no bridge now is ignored', async (t) => {
  const h = home()
  put(join(h, '.claude/projects/-r-a/old.jsonl'), '{}\n')
  const fresh = await chatBridge(t, h, { kind: 'claude', sessionId: 'new', cwd: '/r/a' })
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a', String(fresh.pid), '', ECHO]))
  assert.equal(r.file, null)
  assert.equal(r.fresh, true)
  // A file left behind by a bridge that died, its pid now someone else's.
  const reused = await chatBridge(t, h, { kind: 'claude', sessionId: 'gone', cwd: '/r/a', costUsd: 9 }, { name: 'agent.mjs' })
  const s = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a', String(reused.pid), '', ECHO]))
  assert.equal(s.cost, null)
  assert.equal(s.file, join(h, '.claude/projects/-r-a/old.jsonl'))
})

test('a chat bridge’s session file names the Codex thread, whose rollout appears with the first turn', async (t) => {
  const h = home()
  const meta = (cwd) => JSON.stringify({ timestamp: 't', type: 'session_meta', payload: { id: 'x', timestamp: 't', cwd } }) + '\n'
  put(join(h, '.codex/sessions/2026/12/05/rollout-2026-12-05T10-00-00-other.jsonl'), meta('/r'))
  const b = await chatBridge(t, h, { kind: 'codex', sessionId: '019b-thread', cwd: '/r' })
  const before = parseUsageOutput(run(h, USAGE_SH, ['codex', '/r', String(b.pid), '', ECHO]))
  assert.equal(before.file, null)
  assert.equal(before.fresh, true)
  const mine = join(h, '.codex/sessions/2026/12/04/rollout-2026-12-04T09-00-00-019b-thread.jsonl')
  put(mine, meta('/r'), 300)
  assert.equal(parseUsageOutput(run(h, USAGE_SH, ['codex', '/r', String(b.pid), '', ECHO])).file, mine)
})

test('a chat bridge’s session file names the Antigravity conversation, which agy acp holds no presence lock for', async (t) => {
  const h = home()
  const ag = join(h, '.gemini/antigravity-cli')
  const mine = 'aaaaaaaa-0000-0000-0000-000000000001'
  put(join(ag, 'cache/last_conversations.json'), JSON.stringify({ '/r/app': 'bbbbbbbb-0000-0000-0000-000000000002' }))
  put(join(ag, 'brain/bbbbbbbb-0000-0000-0000-000000000002/.system_generated/logs/transcript.jsonl'), '{}\n')
  put(join(ag, `brain/${mine}/.system_generated/logs/transcript.jsonl`), '{"type":"USER_INPUT"}\n', 600)
  put(join(ag, `annotations/${mine}.pbtxt`), 'title:"Chat in agy"')
  const b = await chatBridge(t, h, { kind: 'antigravity', sessionId: mine, cwd: '/r/app' })
  const r = parseUsageOutput(run(h, USAGE_SH, ['antigravity', '/r/app', String(b.pid), '', ECHO]))
  // Older than the bridge (a resumed conversation) and still its own.
  assert.equal(r.file, join(ag, `brain/${mine}/.system_generated/logs/transcript.jsonl`))
  assert.equal(r.name, 'Chat in agy')
})

test('Claude’s own record of a child process names the session when the agent’s process is a bridge without a session file', async (t) => {
  const h = home()
  put(join(h, '.claude/projects/-r-a/other.jsonl'), '{}\n')
  put(join(h, '.claude/projects/-r-a/mine.jsonl'), '{"x":1}\n', 60)
  const b = await chatBridge(t, h, null, { child: true })
  put(join(h, `.claude/sessions/${b.child}.json`), `{"pid":${b.child},"sessionId":"mine","cwd":"/r/a","name":"Chat about logs"}`, 30)
  put(join(h, '.claude/sessions/999.json'), '{"pid":999,"sessionId":"other","cwd":"/r/a"}')
  const r = parseUsageOutput(run(h, USAGE_SH, ['claude', '/r/a', String(b.pid), '', ECHO]))
  assert.equal(r.file, join(h, '.claude/projects/-r-a/mine.jsonl'))
  assert.equal(r.name, 'Chat about logs')
  assert.equal(r.cost, null)
})

test('accounts read identities and deck heartbeat per config folder, ignore claude-hud, and never leak secrets', () => {
  const h = home()
  put(join(h, '.claude.json'), JSON.stringify({
    numStartups: 3,
    oauthAccount: { accountUuid: 'acc-1', emailAddress: 'me@example.com', planDisplayName: 'Max', organizationName: 'Org', billingType: 'stripe' },
  }, null, 2))
  put(join(h, '.claude/settings.json'), JSON.stringify({
    statusLine: { type: 'command', command: join(h, '.claude/deck-statusline.sh') },
    env: { ANTHROPIC_AUTH_TOKEN: 'sk-settings-secret' },
  }, null, 2))
  put(join(h, '.claude/deck-statusline.sh'), '#!/bin/sh\n')
  chmodSync(join(h, '.claude/deck-statusline.sh'), 0o700)
  put(join(h, '.claude/deck-heartbeat.json'), JSON.stringify({
    session_id: 's1',
    model: { id: 'claude-opus-5-5' },
    context_window: { context_window_size: 1_000_000 },
    rate_limits: { five_hour: { used_percentage: 62, resets_at: 1 } },
  }, null, 2))
  // A third-party claude-hud heartbeat in another config dir must be ignored completely.
  put(join(h, '.tclaude/.claude.json'), JSON.stringify({ primaryApiKey: 'sk-ant-secret', userID: 'u' }, null, 2))
  put(join(h, '.tclaude/plugins/claude-hud/heartbeat.json'), JSON.stringify({
    at: 999,
    stdin: { session_id: 'hud', rate_limits: { five_hour: { used_percentage: 88, resets_at: 2 } } },
  }))
  put(join(h, '.codex/auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-secret', tokens: { access_token: 'tok-secret', account_id: 'org-7' } }, null, 2))
  const out = run(h, ACCOUNT_SH, ['', join(h, '.tclaude')])
  assert.doesNotMatch(out, /secret/)
  const a = parseAccountOutput(out)
  const main = a.claude['']
  assert.deepEqual(main.account, { accountUuid: 'acc-1', emailAddress: 'me@example.com', planDisplayName: 'Max', organizationName: 'Org', billingType: 'stripe' })
  assert.equal(main.heartbeat.sessionId, 's1')
  assert.ok(main.heartbeat.at > 0)
  assert.equal(main.heartbeat.windows[0].pct, 62)
  assert.equal(main.statusLineInstalled, true)
  // An API key login: no account, no windows, claude-hud ignored, and the key stays put.
  assert.deepEqual(a.claude[join(h, '.tclaude')], {
    account: null,
    heartbeat: null,
    apiKey: true,
    statusLineInstalled: false,
    modelWindows: {},
    autoCompact: { default: null, models: {} },
  })
  assert.deepEqual(a.codex, { authMode: 'apikey', accountId: 'org-7' })
})

test('accounts extract model context windows from model-catalog and autoCompactWindow from settings without leaking secrets', () => {
  const h = home()
  put(join(h, '.claude/cache/model-catalog/old.json'), JSON.stringify({
    catalog: {
      config: {
        models: [
          { id: 'claude-opus-5-5', runtime: { max_input_tokens: 200000 } },
          { id: 'claude-legacy-4', runtime: { max_input_tokens: 200000 } },
        ],
      },
    },
  }), 120)
  put(join(h, '.claude/cache/model-catalog/new.json'), JSON.stringify({
    version: 2,
    catalog: {
      config: {
        id: 'ccd',
        models: [
          {
            id: 'claude-opus-5-5',
            name: 'Opus 5.5',
            thinking: { effort_options: [{ id: 'low', name: 'Low' }, { id: 'max', name: 'Max' }] },
            runtime: { max_input_tokens: 1000000, max_output_tokens: 128000 },
          },
          {
            id: 'claude-fable-5-2',
            runtime: { max_input_tokens: 1000000 },
          },
          {
            id: 'claude-haiku-4-5-20251001',
            runtime: { max_input_tokens: 200000 },
          },
        ],
      },
    },
  }))
  // statusLine points to deck-statusline.sh, but the script itself is absent: must report statusLineInstalled: false.
  put(join(h, '.claude/settings.json'), JSON.stringify({
    env: { ANTHROPIC_API_KEY: 'sk-top-secret' },
    autoCompactWindow: 400000,
    statusLine: { type: 'command', command: join(h, '.claude/deck-statusline.sh') },
    hooks: { Stop: [{ hooks: [{ command: 'echo deck-statusline.sh' }] }] },
    modelSettings: {
      'claude-opus-5-5': { autoCompactWindow: 500000 },
      'claude-fable-5-2': { effort: 'high', autoCompactWindow: 600000 },
    },
  }, null, 2))
  const out = run(h, ACCOUNT_SH, [''])
  assert.doesNotMatch(out, /secret/)
  const main = parseAccountOutput(out).claude['']
  assert.equal(main.statusLineInstalled, false)
  assert.deepEqual(main.modelWindows, {
    'claude-legacy-4': 200000,
    'claude-opus-5-5': 1000000,
    'claude-fable-5-2': 1000000,
    'claude-haiku-4-5-20251001': 200000,
  })
  assert.deepEqual(main.autoCompact, {
    default: 400000,
    models: {
      'claude-opus-5-5': 500000,
      'claude-fable-5-2': 600000,
    },
  })
})

test('a machine with neither agent reports empty accounts', () => {
  const a = parseAccountOutput(run(home(), ACCOUNT_SH, ['']))
  assert.deepEqual(a, {
    claude: {
      '': {
        account: null,
        heartbeat: null,
        apiKey: false,
        statusLineInstalled: false,
        modelWindows: {},
        autoCompact: { default: null, models: {} },
      },
    },
    codex: null,
    antigravity: null,
  })
})

test('antigravity finds its transcript, title and per-session heartbeat', () => {
  const h = home()
  const cid = '11111111-2222-3333-4444-555555555555'
  put(join(h, '.gemini/antigravity-cli/cache/last_conversations.json'), JSON.stringify({ '/r/app': cid }))
  put(join(h, `.gemini/antigravity-cli/annotations/${cid}.pbtxt`), 'title:"Fix deck panels"')
  put(join(h, `.gemini/antigravity-cli/brain/${cid}/.system_generated/logs/transcript.jsonl`), '{"type":"USER_INPUT"}\n')
  put(join(h, `.gemini/antigravity-cli/deck-heartbeats/${cid}.json`), JSON.stringify({
    conversation_id: cid,
    context_window: { context_window_size: 1048576 },
    cost: { total_usd: 0.35 },
  }))
  const r = parseUsageOutput(run(h, USAGE_SH, ['antigravity', '/r/app', '', '', ECHO]))
  assert.equal(r.file, join(h, `.gemini/antigravity-cli/brain/${cid}/.system_generated/logs/transcript.jsonl`))
  assert.equal(r.name, 'Fix deck panels')
  assert.equal(r.heartbeat.contextWindow, 1048576)
  assert.equal(r.heartbeat.cost, 0.35)
})

test('antigravity reports a fresh session when transcript does not exist yet', () => {
  const h = home()
  const cid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  put(join(h, '.gemini/antigravity-cli/cache/last_conversations.json'), JSON.stringify({ '/r/new': cid }))
  const r = parseUsageOutput(run(h, USAGE_SH, ['antigravity', '/r/new', '', '', ECHO]))
  assert.equal(r.file, null)
  assert.equal(r.fresh, true)
})

test('antigravity accounts read statusLine heartbeat and cli.log email fallback without leaking secrets', () => {
  const h = home()
  put(join(h, '.gemini/antigravity-cli/settings.json'), JSON.stringify({ model: 'Gemini 4 Neon (XHigh)', apiKey: 'sk-secret' }))
  put(join(h, '.gemini/antigravity-cli/deck-heartbeat.json'), JSON.stringify({
    email: 'me@example.com',
    plan_tier: 'Google AI Pro',
    quota: {
      'gemini-5h': { remaining_fraction: 0.5, reset_time: '2026-12-06T18:00:00Z' },
      '3p-weekly': { remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
    },
  }))
  const out = run(h, ACCOUNT_SH, [''])
  assert.doesNotMatch(out, /secret/)
  const a = parseAccountOutput(out)
  assert.equal(a.antigravity.heartbeat.email, 'me@example.com')
  assert.equal(a.antigravity.heartbeat.planTier, 'Google AI Pro')
  assert.equal(a.antigravity.heartbeat.windows.length, 2)

  const h2 = home()
  put(join(h2, '.gemini/antigravity-cli/log/cli-20261206.log'), 'I1206 applyAuthResult: email=fallback@example.com, authMethod=consumer, quotaProject=\n')
  const a2 = parseAccountOutput(run(h2, ACCOUNT_SH, ['']))
  assert.equal(a2.antigravity.email, 'fallback@example.com')
  assert.equal(a2.antigravity.authMethod, 'consumer')
})

test('a codex agent prefers the rollout file held open by its process tree over a newer rollout in the same folder', async () => {
  const h = home()
  const meta = (cwd) => JSON.stringify({ timestamp: 't', type: 'session_meta', payload: { id: 'x', timestamp: 't', cwd } }) + '\n'
  const older = join(h, '.codex/sessions/2026/12/04/rollout-older.jsonl')
  const newer = join(h, '.codex/sessions/2026/12/05/rollout-newer.jsonl')
  put(older, meta('/r'), 300)
  put(newer, meta('/r'), 10)
  const child = spawn(process.execPath, ['-e', `const fs=require('fs'); const fd=fs.openSync(${JSON.stringify(older)},'r'); console.log('READY'); setTimeout(()=>{fs.closeSync(fd)},30000)`], { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((resolve) => child.stdout.once('data', resolve))
  try {
    const r = parseUsageOutput(run(h, USAGE_SH, ['codex', '/r', String(child.pid), '', ECHO]))
    assert.equal(realpathSync(r.file), realpathSync(older))
  } finally {
    child.kill()
  }
})

test('GIT_SNAPSHOT_SH captures status, diff stat and recent commits in a git repo and returns empty outside git', () => {
  const nonGit = home()
  assert.equal(run(nonGit, GIT_SNAPSHOT_SH, [nonGit]).trim(), '')

  const repo = home()
  const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
  git(['init'])
  writeFileSync(join(repo, 'a.txt'), 'hello\n')
  git(['add', 'a.txt'])
  git(['commit', '-m', 'Initial commit'])
  writeFileSync(join(repo, 'a.txt'), 'hello\nworld\n')
  writeFileSync(join(repo, 'untracked.txt'), 'x\n')

  const snap = run(repo, GIT_SNAPSHOT_SH, [repo])
  assert.match(snap, /Status:/)
  assert.match(snap, /M a\.txt/)
  assert.match(snap, /\?\? untracked\.txt/)
  assert.match(snap, /Diff stat:/)
  assert.match(snap, /a\.txt/)
  assert.match(snap, /Recent commits:/)
  assert.match(snap, /Initial commit/)
})

test('PRUNE_ARCHIVE_SH creates the archive folder and deletes only handoff archives older than TTL', () => {
  const dir = join(home(), 'herdr-handoffs')
  const stale = join(dir, 'handoff-old.md')
  const fresh = join(dir, 'handoff-fresh.md')
  const unrelated = join(dir, 'keep.txt')
  put(stale, 'old', 80 * 3600)
  put(fresh, 'new', 10 * 3600)
  put(unrelated, 'other', 100 * 3600)

  run(home(), PRUNE_ARCHIVE_SH, [dir, '72'])
  assert.equal(execFileSync('sh', ['-c', `[ ! -e "$1" ] && [ -f "$2" ] && [ -f "$3" ] && echo OK`, 't', stale, fresh, unrelated], { encoding: 'utf8' }).trim(), 'OK')
})

test('patchClaudeSettings installs statusLine, wraps an existing command, is idempotent, and rejects bad JSON', () => {
  const script = '/Users/me/.claude/deck-statusline.sh'

  const fresh = patchClaudeSettings('', script)
  assert.equal(fresh.error, null)
  assert.equal(fresh.prevCommand, null)
  assert.equal(fresh.prevMode, 'clear')
  assert.equal(fresh.alreadyInstalled, false)
  assert.deepEqual(JSON.parse(fresh.settingsJson), { statusLine: { type: 'command', command: script } })

  const wrapped = patchClaudeSettings(JSON.stringify({
    theme: 'dark',
    statusLine: { type: 'command', command: 'my-bar --compact', padding: 2 },
  }), script)
  assert.equal(wrapped.error, null)
  assert.equal(wrapped.prevCommand, 'my-bar --compact')
  assert.equal(wrapped.prevMode, 'set')
  assert.equal(wrapped.alreadyInstalled, false)
  assert.deepEqual(JSON.parse(wrapped.settingsJson), {
    theme: 'dark',
    statusLine: { type: 'command', command: script, padding: 2 },
  })

  const again = patchClaudeSettings(wrapped.settingsJson, script)
  assert.equal(again.error, null)
  assert.equal(again.prevCommand, null)
  assert.equal(again.prevMode, 'keep')
  assert.equal(again.alreadyInstalled, true)

  const spaced = patchClaudeSettings('', '/Users/Jane Doe/.claude/deck-statusline.sh')
  assert.equal(JSON.parse(spaced.settingsJson).statusLine.command, "'/Users/Jane Doe/.claude/deck-statusline.sh'")

  assert.equal(patchClaudeSettings('{not valid json', script).error, 'invalid_json')
  assert.equal(patchClaudeSettings('[]', script).error, 'invalid_json')
})

test('installing and running deck-statusline.sh patches settings locally with private perms, preserves prior output and keeps cached limits', () => {
  const h = home()
  const payload = JSON.stringify({
    session_id: 'sess-42',
    model: { id: 'claude-opus-5-5' },
    context_window: { context_window_size: 1_000_000 },
    cost: { total_cost_usd: 2.5 },
    rate_limits: {
      five_hour: { used_percentage: 37, resets_at: 1796000000 },
      seven_day: { used_percentage: 14, resets_at: 1796702400 },
    },
  })

  // 1. Fresh install on custom config dir (.tclaude), invoked without CLAUDE_CONFIG_DIR in env.
  const cfg = join(h, '.tclaude')
  run(h, INSTALL_CLAUDE_STATUSLINE_SH, claudeInstallArgs(cfg))
  assert.equal(statSync(join(cfg, 'settings.json')).mode & 0o777, 0o600)
  const out1 = execFileSync(join(cfg, 'deck-statusline.sh'), [], { input: payload, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
  assert.equal(out1, '')
  assert.equal(statSync(join(cfg, 'deck-heartbeat.json')).mode & 0o777, 0o600)
  const acc1 = parseAccountOutput(run(h, ACCOUNT_SH, [cfg])).claude[cfg]
  assert.equal(acc1.statusLineInstalled, true)
  assert.equal(acc1.heartbeat.sessionId, 'sess-42')
  assert.equal(acc1.heartbeat.contextWindow, 1_000_000)
  assert.equal(acc1.heartbeat.cost, 2.5)
  assert.deepEqual(acc1.heartbeat.windows, [
    { label: '5h session', pct: 37, resetsAt: 1796000000_000 },
    { label: 'Weekly', pct: 14, resetsAt: 1796702400_000 },
  ])

  // 2. Default ~/.claude has a private 0600 settings.json with a prior statusLine using bash syntax.
  const prior = join(h, 'my-bar.sh')
  put(prior, '#!/bin/sh\nbody=$(cat)\nprintf "BAR:%s" "$(printf "%s" "$body" | sed -n \'s/.*"session_id":"\\([^"]*\\)".*/\\1/p\')"\n')
  chmodSync(prior, 0o700)
  const settingsPath = join(h, '.claude/settings.json')
  put(settingsPath, JSON.stringify({ env: { ANTHROPIC_API_KEY: 'sk-stay-on-disk' }, statusLine: { type: 'command', command: `[[ -x "${prior}" ]] && "${prior}"` } }))
  chmodSync(settingsPath, 0o600)

  run(h, INSTALL_CLAUDE_STATUSLINE_SH, claudeInstallArgs(''))
  // Re-installing must keep deck-statusline-prev.sh intact and preserve 0600 perms.
  run(h, INSTALL_CLAUDE_STATUSLINE_SH, claudeInstallArgs(''))
  assert.equal(statSync(settingsPath).mode & 0o777, 0o600)

  const out2 = execFileSync(join(h, '.claude/deck-statusline.sh'), [], { input: payload, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
  assert.equal(out2, 'BAR:sess-42')
  const acc2 = parseAccountOutput(run(h, ACCOUNT_SH, [''])).claude['']
  assert.equal(acc2.statusLineInstalled, true)
  assert.equal(acc2.heartbeat.windows[0].pct, 37)

  // 3. Initial/empty/null rate_limits payloads must not wipe cached limits.
  for (const empty of [
    { session_id: 'sess-new', model: { id: 'claude-opus-5-5' }, context_window: { context_window_size: 1_000_000 } },
    { session_id: 'sess-empty', rate_limits: { five_hour: {}, seven_day: { used_percentage: null } } },
  ]) {
    const out = execFileSync(join(h, '.claude/deck-statusline.sh'), [], { input: JSON.stringify(empty), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
    assert.equal(out, `BAR:${empty.session_id}`)
    const acc = parseAccountOutput(run(h, ACCOUNT_SH, [''])).claude['']
    assert.equal(acc.heartbeat.windows[0].pct, 37)
  }

  // 4. Invalid settings.json fails cleanly without writing deck-statusline.sh.
  const badCfg = join(h, '.badclaude')
  put(join(badCfg, 'settings.json'), '{not valid json')
  assert.throws(() => run(h, INSTALL_CLAUDE_STATUSLINE_SH, claudeInstallArgs(badCfg)), /ERR:invalid_json/)
  assert.equal(existsSync(join(badCfg, 'deck-statusline.sh')), false)
})

test('INSTALL_CLAUDE_STATUSLINE_SH python3 fallback works identically when node is absent', () => {
  const py = (() => {
    try {
      return execFileSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim()
    } catch {
      return ''
    }
  })()
  if (!py) return
  const h = home()
  const binDir = join(h, 'bin')
  mkdirSync(binDir, { recursive: true })
  execFileSync('ln', ['-s', py, join(binDir, 'python3')])
  put(join(h, '.claude/settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo HI', padding: 1 } }))
  chmodSync(join(h, '.claude/settings.json'), 0o600)
  execFileSync('sh', ['-c', INSTALL_CLAUDE_STATUSLINE_SH, 'deck', ...claudeInstallArgs('')], {
    encoding: 'utf8',
    env: { PATH: `${binDir}:/bin:/usr/bin`, HOME: h },
  })
  assert.equal(statSync(join(h, '.claude/settings.json')).mode & 0o777, 0o600)
  const out = execFileSync(join(h, '.claude/deck-statusline.sh'), [], { input: '{"session_id":"p1","rate_limits":{"five_hour":{"used_percentage":12,"resets_at":9}}}', encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
  assert.equal(out.trim(), 'HI')
  const acc = parseAccountOutput(run(h, ACCOUNT_SH, [''])).claude['']
  assert.equal(acc.statusLineInstalled, true)
  assert.equal(acc.heartbeat.windows[0].pct, 12)
})

test('patchAntigravitySettings keeps default statusLine stacked when fresh, wraps prior command, and re-enables disabled hook', () => {
  const script = '/Users/me/.gemini/antigravity-cli/deck-statusline.sh'

  const fresh = patchAntigravitySettings('', script)
  assert.equal(fresh.error, null)
  assert.equal(fresh.prevMode, 'clear')
  assert.deepEqual(JSON.parse(fresh.settingsJson), {
    statusLine: { type: 'command', command: script, enabled: true, stack_with_default: true },
  })

  const wrapped = patchAntigravitySettings(JSON.stringify({
    model: 'Gemini 4 Neon',
    statusLine: { type: 'command', command: 'my-agy-bar', enabled: false, stack_with_default: false, padding: 1 },
  }), script)
  assert.equal(wrapped.error, null)
  assert.equal(wrapped.prevCommand, 'my-agy-bar')
  assert.equal(wrapped.prevMode, 'set')
  assert.deepEqual(JSON.parse(wrapped.settingsJson), {
    model: 'Gemini 4 Neon',
    statusLine: { type: 'command', command: script, enabled: true, stack_with_default: false, padding: 1 },
  })

  const again = patchAntigravitySettings(wrapped.settingsJson, script)
  assert.equal(again.alreadyInstalled, true)
  assert.equal(again.prevMode, 'keep')
})

test('installing and running Antigravity deck-statusline.sh writes global and per-conversation heartbeats and detects disabled state', () => {
  const h = home()
  const ag = join(h, '.gemini/antigravity-cli')
  const cid = '22222222-3333-4444-5555-666666666666'
  const payload = JSON.stringify({
    conversation_id: cid,
    conversation_title: 'Ship statusLine',
    model: { id: 'Gemini 4 Neon (XHigh)', display_name: 'Gemini 4 Neon (XHigh)' },
    context_window: { context_window_size: 1048576, current_usage: { input_tokens: 12000, cache_read_input_tokens: 40000 } },
    cost: { total_usd: 0.25 },
    email: 'me@example.com',
    plan_tier: 'Google AI Ultra',
    quota: {
      'gemini-5h': { remaining_fraction: 0.7, reset_time: '2026-12-07T23:00:00Z' },
      'gemini-weekly': { remaining_fraction: 0.9, reset_time: '2026-12-13T00:00:00Z' },
    },
  })

  // Fresh install into ~/.gemini/antigravity-cli.
  run(h, INSTALL_ANTIGRAVITY_STATUSLINE_SH, antigravityInstallArgs())
  assert.equal(statSync(join(ag, 'settings.json')).mode & 0o777, 0o600)
  const out = execFileSync(join(ag, 'deck-statusline.sh'), [], { input: payload, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
  assert.equal(out, '')
  assert.equal(statSync(join(ag, 'deck-heartbeat.json')).mode & 0o777, 0o600)
  assert.equal(statSync(join(ag, `deck-heartbeats/${cid}.json`)).mode & 0o777, 0o600)

  const acc = parseAccountOutput(run(h, ACCOUNT_SH, [''])).antigravity
  assert.equal(acc.statusLineInstalled, true)
  assert.equal(acc.heartbeat.email, 'me@example.com')
  assert.equal(acc.heartbeat.windows[0].pct, 30)

  // A follow-up payload without quota updates per-conversation heartbeat without wiping global quota.
  const noQuota = JSON.stringify({ conversation_id: cid, conversation_title: 'Updated title', context_window: { context_window_size: 1048576 } })
  execFileSync(join(ag, 'deck-statusline.sh'), [], { input: noQuota, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: h } })
  const accAfter = parseAccountOutput(run(h, ACCOUNT_SH, [''])).antigravity
  assert.equal(accAfter.heartbeat.windows[0].pct, 30)

  // Disabled statusLine in settings.json must report statusLineInstalled: false.
  put(join(ag, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: join(ag, 'deck-statusline.sh'), enabled: false } }))
  assert.equal(parseAccountOutput(run(h, ACCOUNT_SH, [''])).antigravity.statusLineInstalled, false)
})

test('PRUNE_ARCHIVE_SH keeps the archive folder private and refuses a symlinked one', () => {
  const dir = join(home(), 'herdr-handoffs')
  run(home(), PRUNE_ARCHIVE_SH, [dir, '72'])
  assert.equal(execFileSync('sh', ['-c', 'ls -ld "$1" | cut -c1-10', 't', dir], { encoding: 'utf8' }).trim(), 'drwx------')
  const link = join(home(), 'link')
  execFileSync('ln', ['-s', dir, link])
  assert.throws(() => run(home(), PRUNE_ARCHIVE_SH, [link, '72']))
})
