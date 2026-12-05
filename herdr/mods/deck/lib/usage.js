// Agent usage from the agents' own session logs, summarized by awk on the machine
// that holds them (so remote logs never travel whole) and parsed here.

/**
 * Claude Code transcript (one JSON object per line) → tab-separated records:
 *   A ts model usage   one per assistant message (repeated lines of a message count once)
 *   T name file_path   one per tool call
 *   U ts text          one per typed prompt (string content, not tool results)
 */
export const CLAUDE_AWK = String.raw`{
  line = $0
  if (index(line, "\"isMeta\":true")) next
  if (index(line, "\"type\":\"assistant\",\"uuid\":\"")) {
    id = ""
    if (match(line, /"id":"msg_[A-Za-z0-9_]+"/)) id = substr(line, RSTART + 6, RLENGTH - 7)
    else {
      # Behind a gateway the message id is a UUID, written after the content: the last id that isn't a tool call's.
      s = line
      while (match(s, /"id":"[^"]*"/)) {
        v = substr(s, RSTART + 6, RLENGTH - 7)
        if (v !~ /^(srv)?toolu_/) id = v
        s = substr(s, RSTART + RLENGTH)
      }
    }
    ts = ""
    if (match(line, /"type":"assistant","uuid":"[^"]*","timestamp":"[^"]*"/)) {
      s = substr(line, RSTART, RLENGTH)
      if (match(s, /"timestamp":"[^"]*"/)) ts = substr(s, RSTART + 13, RLENGTH - 14)
    }
    m = ""
    if (match(line, /"model":"[^"]*"/)) m = substr(line, RSTART + 9, RLENGTH - 10)
    if (id != "" && !(id in seen) && match(line, /"usage":\{[^}]*\}/)) {
      seen[id] = 1
      print "A\t" ts "\t" m "\t" substr(line, RSTART + 8, RLENGTH - 8)
    }
    # One tool call per "type":"tool_use", read up to the next one. Its name comes right
    # after its id, or (behind a gateway, which writes the input first) right before it.
    s = line
    while ((i = index(s, "\"type\":\"tool_use\"")) > 0) {
      s = substr(s, i + 17)
      j = index(s, "\"type\":\"tool_use\"")
      seg = j ? substr(s, 1, j - 1) : s
      name = ""
      if (match(seg, /^,"id":"[^"]*","name":"[^"]*"/)) {
        t = substr(seg, RSTART, RLENGTH)
        if (match(t, /"name":"[^"]*"/)) name = substr(t, RSTART + 8, RLENGTH - 9)
      } else if (match(seg, /"name":"[^"]*","id":"(srv)?toolu_/)) {
        name = substr(seg, RSTART + 8)
        name = substr(name, 1, index(name, "\"") - 1)
      }
      fp = ""
      if (match(seg, /"file_path":"[^"]*"/)) fp = substr(seg, RSTART + 13, RLENGTH - 14)
      if (name != "") print "T\t" name "\t" fp
    }
    next
  }
  if (index(line, "\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"")) {
    ts = ""
    if (match(line, /"uuid":"[^"]*","timestamp":"[^"]*"/)) {
      s = substr(line, RSTART, RLENGTH)
      if (match(s, /"timestamp":"[^"]*"/)) ts = substr(s, RSTART + 13, RLENGTH - 14)
    }
    if (match(line, /"content":"([^"\\]|\\.)*"/)) print "U\t" ts "\t" substr(line, RSTART + 11, (RLENGTH - 12 > 400 ? 400 : RLENGTH - 12))
  }
}`

/**
 * Codex rollout → records:
 *   M model           from each turn_context
 *   C ts json         each token_count event, whole
 *   T name            each tool call
 *   U ts text         each user_message event
 */
export const CODEX_AWK = String.raw`{
  line = $0
  ts = ""
  if (match(line, /^\{"timestamp":"[^"]*"/)) ts = substr(line, 15, RLENGTH - 15)
  if (index(line, "\"type\":\"turn_context\"")) {
    if (match(line, /"model":"[^"]*"/)) print "M\t" substr(line, RSTART + 9, RLENGTH - 10)
  } else if (index(line, "\"type\":\"token_count\"")) {
    print "C\t" ts "\t" line
  } else if (index(line, "\"type\":\"function_call\"") || index(line, "\"type\":\"custom_tool_call\"")) {
    if (match(line, /"name":"[^"]*"/)) print "T\t" substr(line, RSTART + 8, RLENGTH - 9)
  } else if (index(line, "\"type\":\"user_message\",\"message\":\"")) {
    if (match(line, /"type":"user_message","message":"([^"\\]|\\.)*"/)) {
      s = substr(line, RSTART, RLENGTH)
      print "U\t" ts "\t" substr(s, 34, (RLENGTH - 34 > 400 ? 400 : RLENGTH - 34))
    }
  }
}`

const BUCKET_MS = 10 * 60_000
const BUCKETS = 36

/** [[time, value]] → BUCKETS ten-minute sums, the last ending now. */
export function bucketize(events, now, bucketMs = BUCKET_MS, n = BUCKETS) {
  const out = new Array(n).fill(0)
  for (const [t, v] of events) {
    const i = n - 1 - Math.floor((now - t) / bucketMs)
    if (i >= 0 && i < n) out[i] += v
  }
  return out
}

function unescapeJson(s) {
  try {
    return JSON.parse(`"${s}"`)
  } catch {
    return s.replace(/\\n/g, ' ').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
}

const num = (s, key) => {
  const m = s.match(new RegExp(`"${key}":(\\d+)`))
  return m ? Number(m[1]) : 0
}

const OPS = { Read: 'R', Edit: 'E', MultiEdit: 'E', NotebookEdit: 'E', Write: 'W' }
const RANK = { R: 0, E: 1, W: 2 }

function countTools(names) {
  const counts = new Map()
  for (const n of names) if (n) counts.set(n, (counts.get(n) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

function prompt(text, at) {
  const t = unescapeJson(text).replace(/\s+/g, ' ').trim()
  if (!t || t.startsWith('<') || t.startsWith('Caveat:')) return null
  return { text: t.length > 200 ? t.slice(0, 199) + '…' : t, at }
}

export function parseClaudeSummary(out, now = Date.now()) {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const activity = []
  const tools = []
  const files = new Map()
  const prompts = []
  let model = ''
  let requests = 0
  let context = 0
  let base = 0
  let lastAt = 0
  let firstAt = 0
  const seen = (t) => {
    if (t && (!firstAt || t < firstAt)) firstAt = t
  }
  for (const line of String(out).split('\n')) {
    const [kind, a, b, c] = line.split('\t')
    if (kind === 'A') {
      const t = Date.parse(a) || 0
      seen(t)
      const u = { input: num(c, 'input_tokens'), cw: num(c, 'cache_creation_input_tokens'), cr: num(c, 'cache_read_input_tokens'), out: num(c, 'output_tokens') }
      tokens.input += u.input
      tokens.output += u.out
      tokens.cacheRead += u.cr
      tokens.cacheWrite += u.cw
      context = u.input + u.cw + u.cr
      // The smallest request approximates what every request carries (system, tools, memory):
      // after a compaction the first request can be larger than the whole context now.
      if (context && (!base || context < base)) base = context
      requests++
      if (b && !b.startsWith('<')) model = b
      if (t) activity.push([t, u.input + u.cw + u.out])
      lastAt = Math.max(lastAt, t)
    } else if (kind === 'T') {
      tools.push(a)
      const op = OPS[a]
      if (op && b) {
        const prev = files.get(b)
        if (!prev || RANK[op] > RANK[prev]) files.set(b, op)
      }
    } else if (kind === 'U') {
      const p = prompt(b ?? '', Date.parse(a) || 0)
      seen(Date.parse(a) || 0)
      if (p) prompts.push(p)
    }
  }
  return {
    model,
    requests,
    tokens,
    context,
    base,
    tools: countTools(tools),
    files: [...files].map(([path, op]) => ({ path, op })),
    prompts: prompts.slice(-8),
    activity: bucketize(activity, now),
    firstAt,
    lastAt,
  }
}

export function parseCodexSummary(out, now = Date.now()) {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const activity = []
  const tools = []
  const prompts = []
  let model = ''
  let requests = 0
  let context = 0
  let contextWindow = 0
  let rateLimits = null
  let lastAt = 0
  let firstAt = 0
  const seen = (t) => {
    if (t && (!firstAt || t < firstAt)) firstAt = t
  }
  for (const line of String(out).split('\n')) {
    const tab = line.indexOf('\t')
    const kind = line.slice(0, tab)
    if (kind === 'M') model = line.slice(tab + 1)
    else if (kind === 'T') tools.push(line.slice(tab + 1))
    else if (kind === 'U') {
      const [, ts, text] = line.split('\t')
      seen(Date.parse(ts) || 0)
      const p = prompt(text ?? '', Date.parse(ts) || 0)
      if (p) prompts.push(p)
    } else if (kind === 'C') {
      const second = line.indexOf('\t', tab + 1)
      const t = Date.parse(line.slice(tab + 1, second)) || 0
      seen(t)
      let ev
      try {
        ev = JSON.parse(line.slice(second + 1)).payload
      } catch {
        continue
      }
      if (ev?.rate_limits) rateLimits = ev.rate_limits
      const info = ev?.info
      if (!info) continue
      requests++
      const total = info.total_token_usage ?? {}
      const last = info.last_token_usage ?? {}
      tokens.input = (total.input_tokens ?? 0) - (total.cached_input_tokens ?? 0)
      tokens.cacheRead = total.cached_input_tokens ?? 0
      tokens.cacheWrite = total.cache_write_input_tokens ?? 0
      tokens.output = total.output_tokens ?? 0
      context = last.input_tokens ?? context
      contextWindow = info.model_context_window ?? contextWindow
      if (t) activity.push([t, (last.input_tokens ?? 0) - (last.cached_input_tokens ?? 0) + (last.output_tokens ?? 0)])
      lastAt = Math.max(lastAt, t)
    }
  }
  return { model, requests, tokens, context, contextWindow, rateLimits, tools: countTools(tools), files: [], prompts: prompts.slice(-8), activity: bucketize(activity, now), firstAt, lastAt }
}

function windowLabel(minutes) {
  if (minutes === 300) return '5h session'
  if (minutes === 10080) return 'Weekly'
  return minutes >= 1440 ? `${Math.round(minutes / 1440)}d window` : `${Math.round(minutes / 60)}h window`
}

/** Codex's rate_limits → usage windows. */
export function codexWindows(limits) {
  if (!limits) return []
  return [limits.primary, limits.secondary]
    .filter((w) => w && typeof w.used_percent === 'number')
    .map((w) => ({ label: windowLabel(w.window_minutes), pct: Math.round(w.used_percent), resetsAt: (w.resets_at ?? 0) * 1000 }))
}

/** claude-hud's heartbeat.json: the last status-line input Claude Code sent, limits included. */
export function parseHeartbeat(text) {
  let d
  try {
    d = JSON.parse(text)
  } catch {
    return null
  }
  const s = d?.stdin ?? {}
  const rl = s.rate_limits ?? {}
  const reset = (v) => (typeof v === 'number' ? (v > 1e12 ? v : v * 1000) : Date.parse(v) || 0)
  const windows = [
    ['5h session', rl.five_hour],
    ['Weekly', rl.seven_day],
  ]
    .filter(([, w]) => w && typeof w.used_percentage === 'number')
    .map(([label, w]) => ({ label, pct: Math.round(w.used_percentage), resetsAt: reset(w.resets_at) }))
  return {
    at: Number(d.at) || 0,
    sessionId: s.session_id ?? null,
    model: s.model?.id ?? null,
    contextWindow: s.context_window?.context_window_size ?? null,
    cost: typeof s.cost?.total_cost_usd === 'number' ? s.cost.total_cost_usd : null,
    windows,
  }
}

/** ~/.claude/projects/<this> holds a working directory's transcripts. */
export const claudeProjectDir = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, '-')
