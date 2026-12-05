// The Agent page: one agent (what it is, its context window, activity, tools, prompts, files,
// helpers) or every agent at once, and the accounts and limits behind them.
import { div, PathBuilder, Background } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { spaces, settings, checking, window as win } from 'herdr'
import { palette, MONO, label, mono, seg, dot, pill, tile, machineTag, machineColor, meter, note, emptyBox, STATUS_LABEL } from './ui.js'
import { agentList, usageOf, usageEntry, contextOf, claudeLogin, accounts, pump, rev } from './data.js'
import { selectedAgent, pickAgent, requestFile } from './nav.js'
import { spaceMark } from './tabs.js'
import { ago, duration, kfmt, num, basename } from './lib/format.js'

const BUCKET_MIN = 10
const AUTO_COMPACT = 0.8
const SEG = { base: '#338ced', conversation: '#00a888' }
const layer = (path, fill) => window.paint_path(path, fill).absolute().top(0).left(0).size_full()

function card(t, n, title, right, body, pad = true) {
  return v_flex().flex_none().rounded(10).border_1().border_color(t.border).bg(t.panel2).overflow_hidden()
    .child(h_flex().px(12).py(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(label(t, title, n)).child(div().flex_1()).when(Boolean(right), (el) => el.child(right)))
    .child(pad ? div().p(12).child(body) : body)
}

function tileStat(t, title, value, detail, { right = false, bottom = false } = {}) {
  return v_flex().flex_1().min_w(0).p(12).gap(6)
    .when(!right, (el) => el.border_r(1).border_color(t.border))
    .when(!bottom, (el) => el.border_b(1).border_color(t.border))
    .child(label(t, title))
    .child(div().text_size(18).font_medium().text_color(t.foreground).child(value))
    .child(mono(t, detail, 10.5))
}

function kv(t, k, v) {
  return h_flex().gap(10).items_center().font_family(MONO).text_size(11.5)
    .child(div().w(76).flex_none().text_color(t.dim).child(k))
    .child(div().flex_1().min_w(0).text_color(t.fg2).child(v))
}

export class Agent {
  constructor(cx) {
    this.view = 'one'
    this.hover = null
    this.chartW = 400
    this.seen = rev()
    if (checking()) return
    cx.timer.every(2500, (cx) => {
      if (win()?.visible === false) return
      pump(cx, selectedAgent())
      if (rev() !== this.seen) { this.seen = rev(); cx.notify() }
    })
    cx.timer.every(15_000, (cx) => { if (win()?.visible !== false) cx.notify() })
  }

  // ---- one agent

  hero(t, a, s, now) {
    const entry = usageEntry(a)
    const space = spaces().find((x) => x.id === a.space)
    const parent = a.parent ? agentList().find((x) => x.address === a.parent) : null
    const login = a.kind === 'claude' ? claudeLogin(a) : null
    const acc = accounts().find((x) => x.agents.some((y) => y.address === a.address))
    const sid = entry?.file ? basename(entry.file).replace(/\.jsonl$/, '') : null
    const cost = login?.heartbeat?.sessionId && login.heartbeat.sessionId === sid ? login.heartbeat.cost : null
    const total = s ? s.tokens.input + s.tokens.output : 0
    const cacheHit = s ? s.tokens.cacheRead / Math.max(1, s.tokens.cacheRead + s.tokens.input + s.tokens.cacheWrite) : 0
    const calls = s ? s.tools.reduce((n, x) => n + x.count, 0) : 0
    const since = a.since ?? now
    return v_flex().flex_none().rounded(10).border_1().border_color(t.border).bg(t.panel2).overflow_hidden()
      .child(v_flex().p(14).gap(10)
        .child(h_flex().gap(8).items_center()
          .child(tile(t, a.program, 22))
          .child(div().text_color(t.muted).child(a.program?.name ?? a.kind ?? 'Agent'))
          .child(div().flex_1())
          .child(pill(t, a.status, `${STATUS_LABEL[a.status] ?? a.status} · ${a.status === 'working' ? duration(now - since) : ago(since, now)}`)))
        .child(div().text_size(16).font_medium().text_color(t.foreground).child(entry?.name || a.title || a.tab_name || a.address))
        .child(v_flex().gap(4)
          .child(kv(t, 'terminal', div().id('ag-addr').text_color(t.accent).cursor_pointer().tooltip('Copy address')
            .on_click((_e, cx) => cx.write_to_clipboard(a.address)).child(a.address)))
          .child(kv(t, 'machine', h_flex().gap(6).child(machineTag(t, a.machine)).child(div().text_color(t.dim).child(a.machine ? 'ssh' : 'local'))))
          .child(kv(t, 'account', div().truncate().child(acc ? [acc.provider, acc.plan, acc.identity].filter(Boolean).join(' · ') : '—')))
          .when(Boolean(space), (el) => el.child(kv(t, 'space', h_flex().gap(6).items_center().child(spaceMark(space, 12)).child(div().truncate().child([space.name, a.branch].filter(Boolean).join(' · '))))))
          .child(kv(t, 'folder', div().truncate().child(a.cwd ?? '—')))
          .when(Boolean(s), (el) => el.child(kv(t, 'session', div().child(`${s.firstAt ? duration(now - s.firstAt) : '—'} · ${s.requests} requests · ${s.model || '—'}`))))
          .when(Boolean(entry?.fresh), (el) => el.child(kv(t, 'session', div().child('new: no messages yet'))))
          .when(Boolean(entry), (el) => el.child(kv(t, 'log', div().id('ag-log').truncate().text_color(entry.error ? t.del : t.dim)
            .tooltip(entry.error ?? entry.file ?? '')
            .child(entry.error ? `error: ${entry.error}` : `${entry.file ? basename(entry.file) : 'none yet'}${entry.cfg ? ` · ${entry.cfg}` : ''} · read ${ago(entry.at, now)} ago`))))
          .when(Boolean(parent), (el) => el.child(kv(t, 'helper of', div().id('ag-parent').text_color(t.accent).cursor_pointer().truncate()
            .on_click(() => pickAgent(parent)).child(`${parent.address} · ${parent.title}`))))))
      .when(Boolean(s), (el) => el.child(v_flex().border_t(1).border_color(t.border)
        .child(h_flex()
          .child(tileStat(t, 'Tokens', kfmt(total), `in ${kfmt(s.tokens.input)} · out ${kfmt(s.tokens.output)}`))
          .child(tileStat(t, 'Cost', cost !== null ? `$${cost.toFixed(2)}` : '—', cost !== null ? `≈ $${(cost / Math.max(1, s.requests)).toFixed(3)} / request` : 'only the status line’s session reports it', { right: true })))
        .child(h_flex()
          .child(tileStat(t, 'Cache read', kfmt(s.tokens.cacheRead), `hit rate ${Math.round(cacheHit * 100)}%`, { bottom: true }))
          .child(tileStat(t, 'Cache write', kfmt(s.tokens.cacheWrite), `${calls} tool calls`, { right: true, bottom: true })))))
  }

  contextCard(t, a, s) {
    const ctx = contextOf(a)
    if (!ctx) return null
    const pct = ctx.used / ctx.window
    const base = Math.min(ctx.base, ctx.used)
    const parts = [
      { key: 'base', label: 'System, tools & memory', tokens: base, color: SEG.base, tip: 'the smallest request of the session: what every request carries' },
      { key: 'conversation', label: 'Conversation', tokens: Math.max(0, ctx.used - base), color: SEG.conversation, tip: 'everything since' },
    ].filter((p) => p.tokens > 0)
    const left = Math.max(0, ctx.window * AUTO_COMPACT - ctx.used)
    const free = Math.max(0, ctx.window - ctx.used)
    const legend = (sw, name, tokens, p, on) => h_flex().gap(8).items_center().font_family(MONO).text_size(11.5)
      .child(sw).child(div().flex_1().text_color(on ? t.foreground : t.muted).child(name))
      .child(div().text_color(t.fg2).child(kfmt(tokens))).child(div().w(42).text_right().text_color(t.dim).child(`${(p * 100).toFixed(1)}%`))
    return card(t, '02', 'Context window', mono(t, s?.model || '', 11), v_flex()
      .child(h_flex().items_end()
        .child(h_flex().items_end().gap(4).child(div().text_size(28).font_medium().text_color(t.foreground).child(kfmt(ctx.used)))
          .child(div().pb(4).text_size(14).text_color(t.dim).child(`/ ${kfmt(ctx.window)}`)))
        .child(div().flex_1())
        .child(div().font_family(MONO).text_size(18).text_color(pct > AUTO_COMPACT ? t.warn : t.foreground).child(`${(pct * 100).toFixed(1)}%`)))
      .child(div().relative().mt(24).mb(12)
        .child(h_flex().h(12).gap(2).rounded(4).overflow_hidden()
          .children(parts.map((p) => div().id(`ctx-${p.key}`).h_full().w(`${(p.tokens / ctx.window) * 100}%`).bg(p.color)
            .opacity(this.hover && this.hover !== p.key ? 0.35 : 1)
            .tooltip(`${p.label}: ${num(p.tokens)} tokens (${p.tip})`)
            .on_hover((over, cx) => { this.hover = over ? p.key : null; cx.notify() })))
          .child(div().flex_1().h_full().relative().bg(t.surface)
            .child(layer(PathBuilder.fill().move_to('0%', '0%').line_to('100%', '0%').line_to('100%', '100%').line_to('0%', '100%').close().build(), Background.pattern_slash(t.line2, 1.5, 6)))))
        .child(div().absolute().top(-4).bottom(-4).w(1).left(`${AUTO_COMPACT * 100}%`).bg(t.fg2))
        .child(div().absolute().top(-18).left(`${AUTO_COMPACT * 100 - 9}%`).font_family(MONO).text_size(10).text_color(t.muted).child('auto-compact')))
      .child(v_flex().gap(6)
        .children(parts.map((p) => legend(div().size(8).rounded(2).bg(p.color), p.label, p.tokens, p.tokens / ctx.window, this.hover === p.key)))
        .child(legend(div().size(8).rounded(2).bg(t.line2), 'Free space', free, free / ctx.window, false)))
      .child(div().mt(12).child(mono(t, left > 0 ? `≈${kfmt(left)} tokens until auto-compact` : 'Past the auto-compact threshold', 11)))
      .child(div().mt(6).child(note(t, 'The split is estimated from the session log: its smallest request against everything since.'))))
  }

  chart(t, data, now) {
    const h = 130
    const pad = { l: 34, r: 8, t: 10, b: 20 }
    const w = this.chartW
    const iw = Math.max(10, w - pad.l - pad.r)
    const ih = h - pad.t - pad.b
    const max = Math.max(1, ...data)
    const e = 10 ** Math.floor(Math.log10(max))
    const m = max / e
    const nice = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e
    const X = (i) => pad.l + (i / (data.length - 1)) * iw
    const Y = (v) => pad.t + ih - (v / nice) * ih
    const line = PathBuilder.stroke(2)
    data.forEach((v, i) => (i ? line.line_to(X(i), Y(v)) : line.move_to(X(i), Y(v))))
    const area = PathBuilder.fill()
    data.forEach((v, i) => (i ? area.line_to(X(i), Y(v)) : area.move_to(X(i), Y(v))))
    area.line_to(X(data.length - 1), pad.t + ih).line_to(X(0), pad.t + ih).close()
    const grid = [0, nice / 2, nice]
    const hours = (data.length * BUCKET_MIN) / 60
    const hi = this.hi
    const hm = (ms) => new Date(ms).toTimeString().slice(0, 5)
    const zoom = settings().zoom ?? 1
    return div().id('ag-chart').relative().w_full().h(h)
      .on_size_change((size, cx) => { const nw = size.width / zoom; if (Math.abs(nw - this.chartW) > 1) { this.chartW = nw; cx.notify() } })
      .on_mouse_move((ev, cx) => {
        const i = Math.round(((ev.local_position.x / zoom - pad.l) / iw) * (data.length - 1))
        const next = i >= 0 && i < data.length ? i : null
        if (next !== this.hi) { this.hi = next; cx.notify() }
      })
      .on_hover((over, cx) => { if (!over && this.hi !== null) { this.hi = null; cx.notify() } })
      .children(grid.map((v) => layer(PathBuilder.stroke(1).move_to(pad.l, Y(v)).line_to(pad.l + iw, Y(v)).build(), t.border)))
      .children(grid.map((v) => div().absolute().left(0).w(pad.l - 6).top(Y(v) - 7).text_right().font_family(MONO).text_size(10).text_color(t.dim).child(kfmt(v))))
      .children([0, 1, 2, 3].map((k) => {
        const i = Math.round((k / 3) * (data.length - 1))
        return div().absolute().top(h - 15).left(X(i) - (k === 0 ? 0 : k === 3 ? 30 : 15)).w(30).font_family(MONO).text_size(10).text_color(t.dim)
          .when(k === 3, (el) => el.text_right()).when(k > 0 && k < 3, (el) => el.text_center())
          .child(k === 3 ? 'now' : `-${Math.round(hours - (k / 3) * hours)}h`)
      }))
      .child(layer(area.build(), Background.linear_gradient(180, t.accent + '48', t.accent + '05')))
      .child(layer(line.build(), t.accent))
      .when(hi !== null && hi !== undefined, (el) => el
        .child(layer(PathBuilder.stroke(1).dash_array([2, 3]).move_to(X(hi), pad.t).line_to(X(hi), pad.t + ih).build(), t.fg2))
        .child(div().absolute().left(X(hi) - 4.5).top(Y(data[hi]) - 4.5).size(9).rounded_full().bg(t.accent).border(2).border_color(t.panel2))
        .child(div().absolute().top(Math.max(0, Y(data[hi]) - 34)).left(Math.max(0, Math.min(w - 190, X(hi) - 95))).w(190)
          .px(8).py(5).rounded(6).border_1().border_color(t.line2).bg(t.popover).font_family(MONO).text_size(11).text_color(t.foreground)
          .child(`${hm(now - (data.length - hi) * BUCKET_MIN * 60_000)}–${hm(now - (data.length - 1 - hi) * BUCKET_MIN * 60_000)} · ${num(data[hi])}`)))
  }

  toolsCard(t, s) {
    if (!s.tools.length) return null
    const top = s.tools.slice(0, 10)
    const max = Math.max(...top.map((x) => x.count))
    return card(t, '04', 'Tool calls', s.tools.length > 10 ? mono(t, `top 10 of ${s.tools.length}`, 11) : null, v_flex().gap(7)
      .children(top.map((x, i) => h_flex().id(`tool-${x.name}`).gap(10).items_center().font_family(MONO).text_size(11.5).tooltip(`${x.name}: ${x.count} calls`)
        .child(div().w(110).flex_none().truncate().text_color(t.muted).child(x.name.replace(/^mcp__[^_]+__/, '')))
        .child(div().flex_1().h(8).rounded(2).bg(t.border).overflow_hidden().child(div().h_full().w(`${(x.count / max) * 100}%`).rounded(2).bg(i === 0 ? t.accent : t.fg2)))
        .child(div().w(34).flex_none().text_right().text_color(t.fg2).child(String(x.count))))))
  }

  timeline(t, a, s, now) {
    if (!s.prompts.length) return null
    const list = [...s.prompts].reverse()
    return card(t, '05', 'Timeline', mono(t, 'your prompts', 11), v_flex()
      .children(list.map((p, i) => {
        const latest = i === 0
        const state = latest && a.status === 'working' ? 'running' : latest && a.status === 'blocked' ? 'waiting' : 'done'
        const end = i === 0 ? (state === 'done' ? s.lastAt : now) : list[i - 1].at
        return h_flex().gap(10).items_start().relative().pb(i === list.length - 1 ? 0 : 12)
          .when(i < list.length - 1, (el) => el.child(div().absolute().left(6).top(14).bottom(0).w(1).bg(t.line2)))
          .child(div().mt(4).size(9).flex_none().rounded_full().border(2)
            .border_color(state === 'running' ? t.accent : state === 'waiting' ? t.blocked : t.muted)
            .bg(state === 'running' ? t.accent : state === 'waiting' ? t.blocked : t.panel2))
          .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.fg2).child(p.text))
          .child(v_flex().flex_none().items_end().font_family(MONO).text_size(11).text_color(t.dim)
            .child(state === 'running' ? duration(now - p.at) : state === 'waiting' ? 'waiting on you' : duration(Math.max(0, end - p.at)))
            .child(`${ago(p.at, now)} ago`))
      })))
  }

  filesCard(t, a, s) {
    if (!s.files.length) return null
    const tone = { R: [t.muted, t.raised], E: [t.warn, t.warn + '1f'], W: [t.add, t.add + '1a'] }
    return card(t, '06', 'Files touched', mono(t, 'R read · E edit · W write', 11), v_flex().gap(2)
      .children(s.files.slice(-40).reverse().map((f) => h_flex().id(`touched-${f.path}`).h(24).px(6).gap(8).items_center().rounded(5).cursor_pointer()
        .hover((st) => st.bg(t.hover)).tooltip('Open in Files')
        .on_click(() => requestFile(f.path, a.machine))
        .child(div().size(16).flex_none().rounded(4).flex().items_center().justify_center().bg(tone[f.op][1])
          .font_family(MONO).text_size(10).font_bold().text_color(tone[f.op][0]).child(f.op))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(a.cwd && f.path.startsWith(a.cwd + '/') ? f.path.slice(a.cwd.length + 1) : f.path)))))
  }

  helpersCard(t, a) {
    const kids = agentList().filter((x) => x.parent === a.address)
    if (!kids.length) return null
    return card(t, '07', 'Helpers', null, v_flex().gap(2)
      .children(kids.map((h) => {
        const ctx = contextOf(h)
        return h_flex().id(`helper-${h.address}`).h(24).px(6).gap(8).items_center().rounded(5).cursor_pointer().hover((st) => st.bg(t.hover))
          .on_click(() => pickAgent(h))
          .child(dot(t, h.status, 7))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(h.title))
          .child(mono(t, `${h.address}${ctx ? ` · ${kfmt(ctx.used)}` : ''}`, 11))
      })))
  }

  // ---- accounts

  windowMeter(t, acc, w, now) {
    const parts = acc.split.filter((p) => p.share > 0)
    // Past its reset the reported use is gone; the next report gives the new figure.
    const reset = w.resetsAt > 0 && w.resetsAt <= now
    const pct = reset ? 0 : w.pct
    return v_flex().gap(4)
      .child(h_flex().font_family(MONO).text_size(11)
        .child(div().flex_1().text_color(t.muted).child(w.label))
        .child(div().text_color(t.fg2).font_medium().child(`${pct}%`))
        .child(div().ml(4).text_color(t.dim).child(reset ? '· reset, updates on the next request' : w.resetsAt > now ? `· resets ${duration(w.resetsAt - now)}` : '')))
      .child(h_flex().id(`mbar-${acc.id}-${w.label}`).h(6).gap(2).rounded(3).bg(t.line2).overflow_hidden()
        .tooltip(parts.map((p) => `${p.machine ?? 'local'} ≈${Math.round(p.share * pct)}%`).join(' · ') + ' (split estimated from session logs)')
        .children(parts.map((p) => div().h_full().w(`${p.share * pct}%`).bg(acc.machines.length > 1 ? machineColor(p.machine) : pct >= 90 ? t.blocked : pct >= 80 ? t.warn : t.accent))))
      .when(pct >= 80, (el) => el.child(mono(t, '▲ near the limit', 10.5, t.warn)))
  }

  accountBlock(t, acc, mine, now) {
    const multi = acc.machines.length > 1
    return v_flex().gap(10)
      .child(h_flex().gap(8).items_center()
        .child(tile(t, acc.program, 16))
        .child(div().font_medium().child(acc.provider))
        .when(Boolean(acc.plan), (el) => el.child(pill(t, null, acc.plan, 18)))
        .when(mine, (el) => el.child(pill(t, 'working', 'this agent', 18)))
        .child(div().flex_1())
        .children(acc.machines.map((m) => machineTag(t, m))))
      .child(mono(t, [acc.identity, `${acc.agents.length} agent${acc.agents.length === 1 ? '' : 's'}`, multi ? `same login on ${acc.machines.length} machines, counted once` : null].filter(Boolean).join(' · '), 11))
      .when(acc.kind === 'subscription' && acc.windows.length > 0, (el) => el.children(acc.windows.map((w) => this.windowMeter(t, acc, w, now))))
      .when(acc.kind === 'subscription' && !acc.windows.length, (el) => el.child(note(t, acc.program?.key === 'codex'
        ? 'Limits appear after the next Codex request on this login.'
        : 'Limits appear once Claude Code’s status line reports them (claude-hud on this machine).')))
      .when(multi && acc.windows.length > 0, (el) => el.child(h_flex().gap(12).font_family(MONO).text_size(10.5).text_color(t.muted)
        .children(acc.machines.map((m) => h_flex().gap(5).items_center().child(div().size(6).rounded(2).bg(machineColor(m))).child(m ?? 'local')))))
      .when(acc.kind === 'api', (el) => el
        .child(h_flex().rounded(8).border_1().border_color(t.border).overflow_hidden()
          .child(tileStat(t, 'Input', kfmt(acc.tokens.input + acc.tokens.cacheWrite), 'uncached', { bottom: true }))
          .child(tileStat(t, 'Cached', kfmt(acc.tokens.cacheRead), 'cache reads', { bottom: true }))
          .child(tileStat(t, 'Output', kfmt(acc.tokens.output), 'live sessions', { right: true, bottom: true })))
        .child(note(t, 'Pay as you go: no 5h or weekly window. Totals cover these agents’ current sessions.')))
      .when(acc.kind === 'unknown', (el) => el.child(note(t, 'Login not read yet.')))
  }

  accountsCard(t, n, current, now) {
    const list = accounts()
    if (!list.length) return null
    const mine = (acc) => current && acc.agents.some((a) => a.address === current.address)
    list.sort((x, y) => Number(mine(y)) - Number(mine(x)))
    return card(t, n, 'Accounts & limits', mono(t, 'per login, all machines', 11), v_flex().gap(14)
      .children(list.map((acc, i) => this.accountBlock(t, acc, mine(acc), now).when(i > 0, (el) => el.pt(14).border_t(1).border_color(t.border)))))
  }

  one(t, a, now) {
    const s = usageOf(a)
    const entry = usageEntry(a)
    const blocks = [this.hero(t, a, s, now), this.contextCard(t, a, s)]
    if (s) blocks.push(
      card(t, '03', 'Activity', mono(t, `tokens / ${BUCKET_MIN} min`, 11), this.chart(t, s.activity, now)),
      this.toolsCard(t, s), this.timeline(t, a, s, now), this.filesCard(t, a, s),
    )
    else if (!a.kind) blocks.push(card(t, '03', 'Usage', null, note(t, `${a.program?.name ?? 'This agent'} keeps no log Deck reads (Claude Code and Codex do).`)))
    else if (!entry?.fresh) blocks.push(card(t, '03', 'Usage', null, note(t, entry?.error ? `Can't read its log: ${entry.error}` : entry ? 'No session log found for this folder.' : 'Reading the session log…')))
    blocks.push(this.helpersCard(t, a), this.accountsCard(t, '08', a, now))
    return blocks.filter(Boolean)
  }

  // ---- all agents

  all(t, now) {
    const list = agentList()
    const totals = list.reduce((n, a) => {
      const s = usageOf(a)
      return s ? n + s.tokens.input + s.tokens.output : n
    }, 0)
    const sel = selectedAgent()
    const head = h_flex().px(10).py(7).gap(8).font_family(MONO).text_size(10).text_color(t.dim).border_b(1).border_color(t.border)
      .child(div().flex_1().child('AGENT')).child(div().w(90).text_right().child('CONTEXT')).child(div().w(54).text_right().child('TOKENS'))
    return [
      v_flex().flex_none().rounded(10).border_1().border_color(t.border).bg(t.panel2).overflow_hidden()
        .child(h_flex()
          .child(tileStat(t, 'Agents', String(list.filter((a) => !a.helper).length), `${list.filter((a) => a.status === 'working').length} working · ${list.filter((a) => a.status === 'blocked').length} need you`, { bottom: true }))
          .child(tileStat(t, 'Tokens', kfmt(totals), 'current sessions, in + out', { right: true, bottom: true }))),
      card(t, '01', 'By agent', null, v_flex().child(head).children(list.map((a) => {
        const ctx = contextOf(a)
        const s = usageOf(a)
        const pct = ctx ? ctx.used / ctx.window : null
        return h_flex().id(`all-${a.address}`).px(10).py(7).gap(8).items_center().border_b(1).border_color(t.border).cursor_pointer()
          .bg(a.address === sel ? t.selected : '#00000000').hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { pickAgent(a); this.view = 'one'; cx.notify() })
          .child(h_flex().flex_1().min_w(0).gap(7).items_center()
            .child(dot(t, a.status, 7))
            .when(Boolean(a.parent), (el) => el.child(mono(t, '↳', 11)))
            .when(Boolean(a.machine), (el) => el.child(machineTag(t, a.machine)))
            .child(div().min_w(0).truncate().text_size(12).text_color(t.fg2).child(usageEntry(a)?.name || a.title || a.address)))
          .child(h_flex().w(90).flex_none().gap(6).items_center().justify_end().font_family(MONO).text_size(11.5).text_color(t.fg2)
            .when(pct !== null, (el) => el.child(meter(t, pct * 100, { w: 44, color: pct > AUTO_COMPACT ? t.warn : t.fg2 })).child(`${Math.round(pct * 100)}%`))
            .when(pct === null, (el) => el.child('—')))
          .child(div().w(54).flex_none().text_right().font_family(MONO).text_size(11.5).text_color(t.fg2).child(s ? kfmt(s.tokens.input + s.tokens.output) : '—'))
      })), false),
      this.accountsCard(t, '02', null, now),
    ].filter(Boolean)
  }

  render() {
    const t = palette()
    const now = Date.now()
    const address = selectedAgent()
    const a = agentList().find((x) => x.address === address)
    const body = this.view === 'all' ? this.all(t, now) : a ? this.one(t, a, now) : [emptyBox(t, 'No agent', 'Start Claude Code or Codex in a terminal')]
    return v_flex().id('deck-agent').size_full().min_h(0).bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().px(8).gap(2).items_center().border_b(1).border_color(t.border)
        .child(seg(t, 'ag-view', [{ value: 'one', label: 'This agent' }, { value: 'all', label: 'All agents' }], this.view, (v, cx) => { this.view = v; cx.notify() }, { h: 26, size: 11 }))
        .child(div().flex_1())
        .when(Boolean(a) && this.view === 'one', (el) => el.child(dot(t, a.status, 6)).child(div().ml(4).max_w(200).truncate().font_family(MONO).text_size(11).text_color(t.muted).child(a.address))))
      .child(v_flex().id('ag-scroll').flex_1().min_h(0).p(12).gap(12).overflow_y_scrollbar().children(body))
  }
}
