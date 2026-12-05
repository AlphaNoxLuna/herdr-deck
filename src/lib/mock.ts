// Mock agents, sessions and usage. The browser can't reach real terminals,
// so everything in this file stands in for what herdr-core would report.

export type Status = 'blocked' | 'working' | 'done' | 'idle'
export type ProgramId = 'claude' | 'codex' | 'pi' | 'gemini' | 'shell'

export const PROGRAMS: Record<ProgramId, { name: string; letter: string; tile: string; fg: string }> = {
  claude: { name: 'Claude Code', letter: 'C', tile: '#d97757', fg: '#0b0c0e' },
  codex: { name: 'Codex', letter: 'X', tile: '#e8eaed', fg: '#0b0c0e' },
  pi: { name: 'Pi', letter: 'π', tile: '#7c6cf2', fg: '#ffffff' },
  gemini: { name: 'Gemini CLI', letter: 'G', tile: '#5ab0ff', fg: '#0b0c0e' },
  shell: { name: 'zsh', letter: '$', tile: '#2c3138', fg: '#c8f25a' },
}

export const STATUS_LABEL: Record<Status, string> = { blocked: 'Needs you', working: 'Working', done: 'Done', idle: 'Idle' }

export type Line =
  | { k: 'user'; t: string }
  | { k: 'tool'; t: string; arg?: string }
  | { k: 'out'; t: string }
  | { k: 'text'; t: string }
  | { k: 'add'; t: string }
  | { k: 'del'; t: string }
  | { k: 'ok'; t: string }
  | { k: 'err'; t: string }
  | { k: 'shell'; t: string; cwd?: string }
  | { k: 'blank' }

export type ContextPart = { key: string; label: string; tokens: number; color: string }

export type Agent = {
  id: string
  address: string
  program: ProgramId
  model: string
  title: string
  space: string
  branch: string
  folder: string
  status: Status
  since: number
  startedAt: number
  parent?: string
  contextWindow: number
  context: ContextPart[]
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  cost: number
  turns: number
  tools: { name: string; count: number }[]
  activity: number[]
  timeline: { prompt: string; start: number; dur: number; state: 'ok' | 'running' | 'waiting' }[]
  files: { path: string; op: 'R' | 'E' | 'W' }[]
  transcript: Line[]
  ask?: { tool: string; detail: string }
}

export type Space = { id: string; name: string; folder: string; color: string; branch: string }

export type Tab = { id: string; space: string; title: string; agent?: string; shell?: Line[] }

export type Limit = { label: string; pct: number; resetsAt: number }
export type ProviderLimits = { provider: string; program: ProgramId; plan: string; items: Limit[] }

const now = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN

function series(seed: number, n: number, base: number, amp: number, live: boolean) {
  let s = seed
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280)
  const out: number[] = []
  let v = base
  for (let i = 0; i < n; i++) {
    v = Math.max(0, v + (rnd() - 0.45) * amp)
    const quiet = !live && i > n - 6
    out.push(quiet ? 0 : Math.round(v * (0.6 + rnd() * 0.8)))
  }
  return out
}

function ctx(parts: [number, number, number, number, number]): ContextPart[] {
  const [sys, tools, mcp, memory, messages] = parts
  return [
    // Categorical slots validated for adjacency on the dark panel surface (#131518).
    { key: 'sys', label: 'System prompt', tokens: sys, color: '#338ced' },
    { key: 'tools', label: 'System tools', tokens: tools, color: '#e76624' },
    { key: 'mcp', label: 'MCP tools', tokens: mcp, color: '#00a888' },
    { key: 'memory', label: 'Memory files', tokens: memory, color: '#d28e05' },
    { key: 'messages', label: 'Messages', tokens: messages, color: '#e24d8b' },
  ]
}

export const SPACES: Space[] = [
  { id: 'sp-api', name: 'api-gateway', folder: '~/Project/api-gateway', color: '#5ab0ff', branch: 'fix/token-expiry' },
  { id: 'sp-herdr', name: 'herdr-layout', folder: '~/Project/AI/herdr-layout', color: '#c8f25a', branch: 'main' },
  { id: 'sp-ds', name: 'design-system', folder: '~/Project/design-system', color: '#c792ea', branch: 'chore/tokens' },
  { id: 'sp-infra', name: 'infra', folder: '~/Project/infra', color: '#f2a65a', branch: 'feat/staging-bucket' },
]

export const AGENTS: Agent[] = [
  {
    id: 'a1',
    address: 't12',
    program: 'claude',
    model: 'claude-opus-5-5',
    title: 'Fix token expiry check in auth middleware',
    space: 'sp-api',
    branch: 'fix/token-expiry',
    folder: '~/Project/api-gateway',
    status: 'blocked',
    since: now - 3 * MIN,
    startedAt: now - 42 * MIN,
    contextWindow: 200_000,
    context: ctx([3_100, 11_800, 6_400, 2_300, 98_900]),
    tokens: { input: 48_210, output: 12_904, cacheRead: 1_284_000, cacheWrite: 96_400 },
    cost: 3.84,
    turns: 9,
    tools: [
      { name: 'Read', count: 31 },
      { name: 'Grep', count: 14 },
      { name: 'Edit', count: 9 },
      { name: 'Bash', count: 7 },
      { name: 'Task', count: 2 },
    ],
    activity: series(7, 36, 2200, 1400, false),
    timeline: [
      { prompt: 'Tokens expire one second late, find out why', start: now - 42 * MIN, dur: 11 * MIN, state: 'ok' },
      { prompt: 'Use <= and add a regression test', start: now - 24 * MIN, dur: 9 * MIN, state: 'ok' },
      { prompt: 'Run the auth suite', start: now - 3 * MIN, dur: 3 * MIN, state: 'waiting' },
    ],
    files: [
      { path: 'src/middleware/auth.ts', op: 'E' },
      { path: 'src/middleware/auth.test.ts', op: 'W' },
      { path: 'src/lib/jwt.ts', op: 'R' },
      { path: 'src/config/clock.ts', op: 'R' },
    ],
    ask: { tool: 'Bash', detail: 'pnpm vitest run src/middleware --reporter=dot' },
    transcript: [
      { k: 'user', t: 'Run the auth suite' },
      { k: 'blank' },
      { k: 'text', t: 'Expiry check fixed. The suite covers both boundaries now.' },
      { k: 'tool', t: 'Update', arg: 'src/middleware/auth.ts' },
      { k: 'out', t: 'Updated src/middleware/auth.ts with 1 addition and 1 removal' },
      { k: 'del', t: '  41 -   if (payload.exp * 1000 < Date.now()) {' },
      { k: 'add', t: '  41 +   if (payload.exp * 1000 <= clock.now()) {' },
      { k: 'tool', t: 'Write', arg: 'src/middleware/auth.test.ts' },
      { k: 'out', t: 'Wrote 48 lines to src/middleware/auth.test.ts' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a2',
    address: 't14',
    program: 'codex',
    model: 'gpt-5.5-codex',
    title: 'Cursor pagination for /orders',
    space: 'sp-api',
    branch: 'feat/orders-pagination',
    folder: '~/Project/api-gateway',
    status: 'working',
    since: now - 7 * MIN,
    startedAt: now - 18 * MIN,
    contextWindow: 272_000,
    context: ctx([2_800, 9_200, 0, 1_100, 61_400]),
    tokens: { input: 31_400, output: 8_210, cacheRead: 402_000, cacheWrite: 0 },
    cost: 1.12,
    turns: 4,
    tools: [
      { name: 'shell', count: 22 },
      { name: 'apply_patch', count: 6 },
      { name: 'read', count: 18 },
    ],
    activity: series(11, 36, 1200, 1600, true),
    timeline: [
      { prompt: 'Add cursor pagination to GET /orders', start: now - 18 * MIN, dur: 11 * MIN, state: 'ok' },
      { prompt: 'Keep page_size max at 100, update OpenAPI', start: now - 7 * MIN, dur: 7 * MIN, state: 'running' },
    ],
    files: [
      { path: 'src/routes/orders.ts', op: 'E' },
      { path: 'src/db/orders.sql.ts', op: 'E' },
      { path: 'openapi.yaml', op: 'E' },
      { path: 'src/lib/cursor.ts', op: 'W' },
    ],
    transcript: [
      { k: 'user', t: 'Keep page_size max at 100, update OpenAPI' },
      { k: 'blank' },
      { k: 'text', t: "I'll clamp page_size in the handler and mirror the limit in openapi.yaml." },
      { k: 'tool', t: 'shell', arg: 'rg -n "page_size" src openapi.yaml' },
      { k: 'out', t: 'src/routes/orders.ts:18:  const pageSize = Number(q.page_size ?? 20)' },
      { k: 'out', t: 'openapi.yaml:212:        - name: page_size' },
      { k: 'tool', t: 'apply_patch', arg: 'src/routes/orders.ts' },
      { k: 'add', t: '  18 +   const pageSize = Math.min(Number(q.page_size ?? 20), 100)' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a2h1',
    address: 't15',
    parent: 'a2',
    program: 'codex',
    model: 'gpt-5.5-codex-mini',
    title: 'Explore: orders query plans',
    space: 'sp-api',
    branch: 'feat/orders-pagination',
    folder: '~/Project/api-gateway',
    status: 'working',
    since: now - 2 * MIN,
    startedAt: now - 2 * MIN,
    contextWindow: 272_000,
    context: ctx([2_100, 4_000, 0, 0, 18_300]),
    tokens: { input: 9_800, output: 1_240, cacheRead: 22_000, cacheWrite: 0 },
    cost: 0.08,
    turns: 1,
    tools: [{ name: 'shell', count: 9 }],
    activity: series(3, 36, 200, 500, true),
    timeline: [{ prompt: 'Find every query that touches orders.created_at', start: now - 2 * MIN, dur: 2 * MIN, state: 'running' }],
    files: [{ path: 'src/db/orders.sql.ts', op: 'R' }],
    transcript: [
      { k: 'user', t: 'Find every query that touches orders.created_at' },
      { k: 'tool', t: 'shell', arg: 'rg -n "created_at" src/db' },
      { k: 'out', t: 'src/db/orders.sql.ts:44:  ORDER BY created_at DESC, id DESC' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a2h2',
    address: 't16',
    parent: 'a2',
    program: 'codex',
    model: 'gpt-5.5-codex-mini',
    title: 'Run the orders test suite',
    space: 'sp-api',
    branch: 'feat/orders-pagination',
    folder: '~/Project/api-gateway',
    status: 'done',
    since: now - 9 * MIN,
    startedAt: now - 12 * MIN,
    contextWindow: 272_000,
    context: ctx([2_100, 4_000, 0, 0, 7_900]),
    tokens: { input: 4_100, output: 610, cacheRead: 9_000, cacheWrite: 0 },
    cost: 0.03,
    turns: 1,
    tools: [{ name: 'shell', count: 3 }],
    activity: series(5, 36, 100, 300, false),
    timeline: [{ prompt: 'Run src/routes/orders tests', start: now - 12 * MIN, dur: 3 * MIN, state: 'ok' }],
    files: [],
    transcript: [
      { k: 'tool', t: 'shell', arg: 'pnpm vitest run src/routes/orders' },
      { k: 'ok', t: '✓ 24 passed (1.84s)' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a3',
    address: 't8',
    program: 'claude',
    model: 'claude-opus-5-5',
    title: 'Three-column Herdr layout prototype',
    space: 'sp-herdr',
    branch: 'main',
    folder: '~/Project/AI/herdr-layout',
    status: 'working',
    since: now - 12 * MIN,
    startedAt: now - 1.6 * HOUR,
    contextWindow: 1_000_000,
    context: ctx([3_100, 11_800, 14_200, 4_600, 268_000]),
    tokens: { input: 122_400, output: 41_880, cacheRead: 6_920_000, cacheWrite: 288_000 },
    cost: 14.62,
    turns: 17,
    tools: [
      { name: 'Read', count: 58 },
      { name: 'Write', count: 21 },
      { name: 'Bash', count: 34 },
      { name: 'Edit', count: 26 },
      { name: 'WebFetch', count: 6 },
      { name: 'Task', count: 3 },
    ],
    activity: series(19, 36, 3600, 2200, true),
    timeline: [
      { prompt: 'What can I change in the layout?', start: now - 96 * MIN, dur: 6 * MIN, state: 'ok' },
      { prompt: 'Look at the gallery mods', start: now - 70 * MIN, dur: 14 * MIN, state: 'ok' },
      { prompt: 'Prototype a three-column layout', start: now - 12 * MIN, dur: 12 * MIN, state: 'running' },
    ],
    files: [
      { path: 'src/App.tsx', op: 'W' },
      { path: 'src/styles.css', op: 'W' },
      { path: 'server/api.ts', op: 'W' },
      { path: 'package.json', op: 'E' },
    ],
    transcript: [
      { k: 'user', t: 'Prototype a three-column layout: agents, terminal, a multi-tool panel' },
      { k: 'blank' },
      { k: 'text', t: 'Building it as a Vite app with a read-only local API for files and git.' },
      { k: 'tool', t: 'Write', arg: 'server/api.ts' },
      { k: 'out', t: 'Wrote 262 lines to server/api.ts' },
      { k: 'tool', t: 'Write', arg: 'src/components/FilesTab.tsx' },
      { k: 'out', t: 'Wrote 410 lines to src/components/FilesTab.tsx' },
      { k: 'tool', t: 'Bash', arg: 'pnpm typecheck' },
      { k: 'ok', t: 'No errors' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a3h1',
    address: 't9',
    parent: 'a3',
    program: 'claude',
    model: 'claude-haiku-5-5',
    title: 'Research: gallery mod patterns',
    space: 'sp-herdr',
    branch: 'main',
    folder: '~/Project/AI/herdr-layout',
    status: 'done',
    since: now - 64 * MIN,
    startedAt: now - 69 * MIN,
    contextWindow: 200_000,
    context: ctx([2_400, 6_100, 0, 0, 22_800]),
    tokens: { input: 18_200, output: 3_100, cacheRead: 61_000, cacheWrite: 9_200 },
    cost: 0.11,
    turns: 1,
    tools: [
      { name: 'WebFetch', count: 8 },
      { name: 'Read', count: 4 },
    ],
    activity: series(23, 36, 300, 400, false),
    timeline: [{ prompt: 'Summarize how popular mods hook into layouts', start: now - 69 * MIN, dur: 5 * MIN, state: 'ok' }],
    files: [],
    transcript: [{ k: 'ok', t: 'Summary sent to parent agent.' }, { k: 'blank' }],
  },
  {
    id: 'a4',
    address: 't21',
    program: 'claude',
    model: 'claude-sonnet-5-5',
    title: 'Migrate Button to the new color tokens',
    space: 'sp-ds',
    branch: 'chore/tokens',
    folder: '~/Project/design-system',
    status: 'done',
    since: now - 5 * MIN,
    startedAt: now - 31 * MIN,
    contextWindow: 200_000,
    context: ctx([3_100, 11_800, 6_400, 2_300, 41_200]),
    tokens: { input: 22_300, output: 9_840, cacheRead: 512_000, cacheWrite: 44_000 },
    cost: 0.94,
    turns: 5,
    tools: [
      { name: 'Read', count: 19 },
      { name: 'Edit', count: 14 },
      { name: 'Bash', count: 5 },
    ],
    activity: series(29, 36, 900, 900, false),
    timeline: [
      { prompt: 'Move Button to tokens v2', start: now - 31 * MIN, dur: 18 * MIN, state: 'ok' },
      { prompt: 'Update the stories too', start: now - 12 * MIN, dur: 7 * MIN, state: 'ok' },
    ],
    files: [
      { path: 'src/button/button.css', op: 'E' },
      { path: 'src/button/Button.stories.tsx', op: 'E' },
      { path: 'tokens/color.json', op: 'R' },
    ],
    transcript: [
      { k: 'user', t: 'Update the stories too' },
      { k: 'tool', t: 'Edit', arg: 'src/button/Button.stories.tsx' },
      { k: 'out', t: 'Updated 6 stories to use --color-action-*' },
      { k: 'tool', t: 'Bash', arg: 'pnpm build-storybook --quiet' },
      { k: 'ok', t: 'Storybook built in 14.2s' },
      { k: 'blank' },
      { k: 'text', t: 'Done. Button and all six stories now read the v2 tokens; no visual diffs in the snapshot run.' },
      { k: 'blank' },
    ],
  },
  {
    id: 'a5',
    address: 't23',
    program: 'pi',
    model: 'pi-agent',
    title: 'Draft release notes for v2.4',
    space: 'sp-ds',
    branch: 'release/2.4',
    folder: '~/Project/design-system',
    status: 'idle',
    since: now - 2.2 * HOUR,
    startedAt: now - 2.6 * HOUR,
    contextWindow: 128_000,
    context: ctx([1_900, 5_200, 0, 900, 17_400]),
    tokens: { input: 11_200, output: 4_300, cacheRead: 88_000, cacheWrite: 0 },
    cost: 0.21,
    turns: 3,
    tools: [
      { name: 'read', count: 12 },
      { name: 'bash', count: 4 },
    ],
    activity: series(31, 36, 400, 300, false),
    timeline: [{ prompt: 'Draft notes from the merged PRs since v2.3', start: now - 2.6 * HOUR, dur: 22 * MIN, state: 'ok' }],
    files: [{ path: 'CHANGELOG.md', op: 'E' }],
    transcript: [{ k: 'text', t: 'Draft is in CHANGELOG.md under ## 2.4.0.' }, { k: 'blank' }],
  },
  {
    id: 'a6',
    address: 't30',
    program: 'gemini',
    model: 'gemini-3-pro',
    title: 'Terraform: staging assets bucket',
    space: 'sp-infra',
    branch: 'feat/staging-bucket',
    folder: '~/Project/infra',
    status: 'idle',
    since: now - 5 * HOUR,
    startedAt: now - 5.5 * HOUR,
    contextWindow: 1_000_000,
    context: ctx([2_600, 8_400, 3_100, 1_200, 52_000]),
    tokens: { input: 27_000, output: 6_100, cacheRead: 140_000, cacheWrite: 0 },
    cost: 0.48,
    turns: 4,
    tools: [
      { name: 'shell', count: 11 },
      { name: 'edit', count: 7 },
    ],
    activity: series(37, 36, 500, 500, false),
    timeline: [{ prompt: 'Add a private staging bucket with lifecycle rules', start: now - 5.5 * HOUR, dur: 26 * MIN, state: 'ok' }],
    files: [{ path: 'modules/storage/main.tf', op: 'E' }],
    transcript: [{ k: 'tool', t: 'shell', arg: 'terraform plan -out=staging.plan' }, { k: 'ok', t: 'Plan: 3 to add, 0 to change, 0 to destroy.' }, { k: 'blank' }],
  },
]

export const TABS: Tab[] = [
  { id: 'tb1', space: 'sp-api', title: 'fix token expiry', agent: 'a1' },
  { id: 'tb2', space: 'sp-api', title: 'orders pagination', agent: 'a2' },
  {
    id: 'tb3',
    space: 'sp-api',
    title: 'dev server',
    shell: [
      { k: 'shell', t: 'pnpm dev', cwd: '~/Project/api-gateway' },
      { k: 'out', t: '> api-gateway@3.8.0 dev' },
      { k: 'out', t: '> tsx watch src/server.ts' },
      { k: 'ok', t: 'listening on http://127.0.0.1:8080' },
      { k: 'out', t: 'GET /orders?page_size=50 200 18ms' },
      { k: 'out', t: 'GET /orders?cursor=b3JkXzk5 200 11ms' },
      { k: 'blank' },
    ],
  },
  { id: 'tb4', space: 'sp-herdr', title: 'prototype', agent: 'a3' },
  { id: 'tb5', space: 'sp-ds', title: 'button tokens', agent: 'a4' },
  { id: 'tb6', space: 'sp-ds', title: 'release notes', agent: 'a5' },
  { id: 'tb7', space: 'sp-infra', title: 'staging bucket', agent: 'a6' },
]

export const LIMITS: ProviderLimits[] = [
  {
    provider: 'Claude',
    program: 'claude',
    plan: 'Max 20x',
    items: [
      { label: '5h session', pct: 62, resetsAt: now + 72 * MIN },
      { label: 'Weekly · all models', pct: 38, resetsAt: now + 3.4 * 24 * HOUR },
      { label: 'Weekly · Opus', pct: 81, resetsAt: now + 3.4 * 24 * HOUR },
    ],
  },
  {
    provider: 'Codex',
    program: 'codex',
    plan: 'Pro',
    items: [
      { label: '5h session', pct: 21, resetsAt: now + 3.1 * HOUR },
      { label: 'Weekly', pct: 44, resetsAt: now + 5.2 * 24 * HOUR },
    ],
  },
]

export const STATUS_ORDER: Status[] = ['blocked', 'working', 'done', 'idle']
