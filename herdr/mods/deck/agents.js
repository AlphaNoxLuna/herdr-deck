// The agents column: every agent on every machine, grouped by status or machine, with its helpers.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { spaces, machines, setAgentOrder, checking, window } from 'herdr'
import { palette, MONO, icon, label, chip, seg, dot, tile, machineTag, machineColor, STATUS_LABEL, STATUS_ORDER } from './ui.js'
import { agentList, contextOf, pump, rev } from './data.js'
import { pickAgent, selectedAgent } from './nav.js'
import { ago, duration } from './lib/format.js'

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    return v ?? fallback
  } catch {
    return fallback
  }
}
const save = (key, value) => { if (!checking()) localStorage.setItem(key, JSON.stringify(value)) }

const clean = (s) => (s ?? '').replace(/^(?:\[ [!.] \] |[✋⏳✳✶✻✢·⠀-⣿]️?\s*)+/u, '').trim()

/** A row's title: what the agent says it's doing, else its tab, else its program. */
function titleOf(a) {
  const live = clean(a.title)
  if (live && live !== a.address && live !== a.program?.name && !/^[~/]/.test(live) && !/^t\d+$/.test(live)) return live
  if (a.pane_name) return a.pane_name
  if (a.tab_name && !/^\d+$/.test(a.tab_name)) return a.tab_name
  return a.program?.name ?? a.address
}

export class Agents {
  constructor(cx) {
    this.filter = load('agents.filter', 'all')
    this.groupBy = load('agents.groupBy', 'status')
    this.folded = load('agents.folded', {})
    this.helpersOpen = {}
    this.seen = rev()
    if (checking()) return
    pump(cx, selectedAgent())
    cx.timer.every(2500, (cx) => {
      pump(cx, selectedAgent())
      if (rev() !== this.seen) { this.seen = rev(); cx.notify() }
    })
    // Working times and ages move on.
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false) cx.notify() })
  }

  setFilter(v, cx) { this.filter = v; save('agents.filter', v); cx.notify() }
  setGroup(v, cx) { this.groupBy = v; save('agents.groupBy', v); cx.notify() }
  fold(k, cx) { this.folded = { ...this.folded, [k]: !this.folded[k] }; save('agents.folded', this.folded); cx.notify() }

  row(t, a, { helper = false, showMachine, selected, now, lines = [] }) {
    const ctx = contextOf(a)
    const pct = ctx ? Math.min(100, (ctx.used / ctx.window) * 100) : null
    const since = a.since ?? now
    const time = a.status === 'working' ? duration(now - since) : ago(since, now)
    const where = helper ? a.address : [a.space_name, a.branch].filter(Boolean).join(' · ')
    return h_flex().id(`agent-${a.address}`).relative().mx(6).px(8).py(7).gap(9).items_start().rounded(7).flex_none()
      .when(helper, (el) => el.pl(8 + 16 * lines.length))
      .bg(selected ? t.selected : '#00000000').hover((s) => s.bg(selected ? t.selected : t.hover)).cursor_pointer()
      .tooltip(`${a.title || titleOf(a)}\n${a.address}${a.kind ? ` · ${a.kind}` : ''}`)
      .on_click((_e, cx) => { pickAgent(a); cx.notify() })
      .when(selected, (el) => el.child(div().absolute().left(-6).top(8).bottom(8).w(2).rounded(2).bg(t.accent)))
      .children(lines.map((l, i) => div().absolute().top(-2).left(14 + 16 * i).w(9).h(l === '│' ? 46 : 20)
        .when(Boolean(l), (el) => el.border_l(1).border_color(t.line2))
        .when(l === '└' || l === '├', (el) => el.border_b(1).rounded_bl(5))))
      .child(div().pt(5).child(dot(t, a.status, 8)))
      .child(tile(t, a.program, 18))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(a.status === 'idle' && !selected ? t.fg2 : t.foreground).child(titleOf(a)))
          .child(div().flex_none().font_family(MONO).text_size(11).text_color(a.status === 'blocked' ? t.blocked : t.dim).child(time)))
        .child(h_flex().gap(8).items_center().font_family(MONO).text_size(11).text_color(t.dim)
          .when(showMachine && Boolean(a.machine), (el) => el.child(machineTag(t, a.machine)))
          .child(div().flex_1().min_w(0).truncate().child(where))
          .when(pct !== null, (el) => el.child(div().id(`ctx-${a.address}`).w(38).h(3).flex_none().rounded(2).bg(t.line2).overflow_hidden()
            .tooltip(`context ${Math.round(pct)}%`)
            .child(div().h_full().w(`${pct}%`).bg(pct > 75 ? t.warn : t.muted)))))
        .when(a.status === 'blocked', (el) => el.child(div().mt(3).px(6).py(4).rounded(5).border_1().border_color(t.blocked + '40').bg(t.blocked + '14')
          .font_family(MONO).text_size(11).text_color(t.blocked).truncate().child(a.helper ? 'A helper needs you' : 'Waiting for your answer'))))
  }

  groupHead(t, k, head, count, folded, cx) {
    return h_flex().id(`group-${k}`).w_full().px(14).pt(10).pb(6).gap(8).items_center().flex_none().cursor_pointer()
      .on_click((_e, cx) => this.fold(k, cx))
      .child(icon(folded ? 'chevron' : 'chevron-down', 10).text_color(t.dim))
      .child(head)
      .child(div().font_family(MONO).text_size(10.5).text_color(t.dim).child(String(count)))
  }

  render(cx) {
    const t = palette()
    const now = Date.now()
    const all = agentList()
    const active = spaces().find((s) => s.active)?.id
    const sel = selectedAgent()
    const top = all.filter((a) => !a.helper)
    const kids = new Map()
    for (const a of all) if (a.parent) kids.set(a.parent, [...(kids.get(a.parent) ?? []), a])
    const visible = top.filter((a) => this.filter === 'all' ? true : this.filter === 'space' ? a.space === active : a.status === this.filter)
    const count = (s) => top.filter((a) => a.status === s).length
    const rank = (a) => STATUS_ORDER.indexOf(a.status)
    const hosts = [null, ...machines().map((m) => m.name).filter(Boolean)]
    const groups = this.groupBy === 'status'
      ? STATUS_ORDER.map((s) => ({ k: s, list: visible.filter((a) => a.status === s), head: h_flex().gap(8).items_center().child(dot(t, s, 6)).child(label(t, STATUS_LABEL[s])) }))
      : hosts.map((m) => {
        const info = machines().find((x) => x.name === m)
        return {
          k: `m:${m ?? ''}`,
          list: visible.filter((a) => a.machine === m).sort((x, y) => rank(x) - rank(y)),
          head: h_flex().gap(8).items_center().min_w(0)
            .child(div().size(8).rounded(2).flex_none().bg(machineColor(m)))
            .child(div().text_size(12).font_medium().text_color(t.fg2).child(m ?? 'This computer'))
            .child(div().font_family(MONO).text_size(10.5).text_color(info?.layout === 'unavailable' ? t.blocked : t.dim)
              .child(m ? (info?.layout === 'unavailable' ? 'offline' : info?.layout === 'loading' ? 'connecting…' : 'ssh') : 'local')),
        }
      })
    const order = []
    const tree = (a, lead, depth) => {
      const hs = kids.get(a.address) ?? []
      const needs = hs.some((h) => h.status === 'blocked')
      const open = this.helpersOpen[a.address] ?? true
      const out = []
      if (hs.length && (open || needs)) hs.forEach((h, i) => {
        const last = i === hs.length - 1
        out.push(this.row(t, h, { helper: true, selected: h.address === sel, now, lines: [...lead, last ? '└' : '├'] }))
        if (depth < 4) out.push(...tree(h, [...lead, last ? '' : '│'], depth + 1))
      })
      if (hs.length && depth === 0) out.push(div().id(`helpers-${a.address}`).ml(49).mb(2).font_family(MONO).text_size(11).text_color(t.dim)
        .cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.helpersOpen = { ...this.helpersOpen, [a.address]: !open }; cx.notify() })
        .child(`${open ? '− hide' : '+ show'} ${hs.length} helper${hs.length > 1 ? 's' : ''}`))
      return out
    }
    const body = []
    for (const g of groups) {
      if (!g.list.length && this.groupBy === 'status') continue
      const folded = Boolean(this.folded[g.k])
      body.push(this.groupHead(t, g.k, g.head, g.list.length, folded, cx))
      if (folded) continue
      for (const a of g.list) {
        order.push(a.address)
        body.push(this.row(t, a, { showMachine: this.groupBy === 'status', selected: a.address === sel, now }))
        body.push(...tree(a, [], 0))
      }
      if (!g.list.length) body.push(div().pl(36).pr(14).pt(4).pb(8).font_family(MONO).text_size(12).text_color(t.dim).child('No agents here.'))
    }
    if (!checking()) setAgentOrder(order)
    const filters = [
      ['all', 'All'], ['space', 'Space'], ['blocked', STATUS_LABEL.blocked, count('blocked')], ['working', STATUS_LABEL.working, count('working')],
    ]
    return v_flex().id('deck-agents').size_full().min_h(0).bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().pl(14).pr(10).gap(8).items_center().border_b(1).border_color(t.border)
        .child(label(t, 'Agents', '01'))
        .child(label(t, String(top.length), undefined, t.dim))
        .child(div().flex_1())
        .child(seg(t, 'group', [{ value: 'status', label: 'Status' }, { value: 'machine', label: 'Machine' }], this.groupBy, (v, cx) => this.setGroup(v, cx), { h: 22, size: 10 })))
      .child(h_flex().flex_none().flex_wrap().gap(4).px(10).py(8).border_b(1).border_color(t.border)
        .children(filters.map(([v, text, n]) => chip(t, `filter-${v}`, text, this.filter === v, (_e, cx) => this.setFilter(v, cx), n))))
      .child(v_flex().id('agents-scroll').flex_1().min_h(0).pt(6).pb(12).overflow_y_scrollbar()
        .children(body)
        .when(!visible.length, (el) => el.child(div().p(20).font_family(MONO).text_size(12).text_color(t.dim)
          .child(top.length ? 'No agents match this filter.' : 'Agents show up here once they report their status.'))))
  }
}
