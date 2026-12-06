// "Continue in another agent": start a new agent in this agent's folder, in a tab beside it, with
// its conversation (read from the session log, newest first within a budget) as context.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Textarea } from 'gpui-base'
import { exec, hc, run, knownAgents, notify, shared, setShared, checking, writeTextFile } from 'herdr'
import { MONO, label, mono, note, seg, tile, programForAgent, agentEntriesConfig, icon, tr, Field } from './ui.js'
import { usageEntry } from './data.js'
import { enabledMenuAgents } from './lib/entries.js'
import {
  BUDGET, SPILL_BYTES, claudeItems, codexItems, antigravityItems, terminalFallbackItems,
  parseAntigravityModels, pickRecent, handoffText, handoffSpillText, utf8Bytes, agentLaunch, modelChoices, est,
} from './lib/handoff.js'
import { kfmt } from './lib/format.js'

const SHOWN = 40
const LOG_TAIL = 3_000_000
const CHUNK_CHARS = 16_000
export const HANDOFFS = 'deck.handoffs'

const kindLabel = (k) => ({ you: tr('You'), agent: tr('Agent'), edit: tr('Edit'), command: tr('Command'), waiting: tr('Waiting'), screen: tr('Screen') })[k] ?? k
const busy = (a) => a.status === 'working' || a.status === 'blocked'

async function writeHandoffFile(text, machine) {
  const file = `/tmp/herdr-handoff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`
  if (!machine) {
    await writeTextFile(file, text, null)
    return file
  }
  const init = await exec('sh', ['-c', ': > "$1"', 'deck', file], { on: machine, timeout: 10_000 })
  if (init.code !== 0) throw new Error(init.stderr.trim() || 'init failed')
  for (let i = 0; i < text.length; i += CHUNK_CHARS) {
    const r = await exec('sh', ['-c', 'printf "%s" "$2" >> "$1"', 'deck', file, text.slice(i, i + CHUNK_CHARS)], { on: machine, timeout: 10_000 })
    if (r.code !== 0) throw new Error(r.stderr.trim() || 'write failed')
  }
  return file
}

function checkbox(t, on) {
  return div().size(13).flex_none().rounded(3).border_1().border_color(on ? t.accent : t.line2).bg(on ? t.accent : '#00000000')
    .flex().items_center().justify_center().when(on, (el) => el.child(icon('check', 11).text_color(t.accent_foreground)))
}

/** The handoff links of an agent: { from, to } as addresses with their program names. */
export const handoffOf = (address) => (shared(HANDOFFS) ?? {})[address] ?? null

export class ContinueCard {
  constructor() {
    this.known = {} // machine key → installed agents (knownAgents), or 'loading'
    this.agModels = {} // machine key → { ids, labels } or 'loading'
    this.s = null // the open setup: { address, target, model, modelOpen, items, on, message, stop, preview, loading, error, fallback }
  }

  close() {
    this.s?.message.release()
  }

  /** Closes the open setup. */
  reset() {
    this.close()
    this.s = null
  }

  /** Configured & enabled agents on that machine (knownAgents merged with Deck settings overrides). */
  agentsOn(machine, cx) {
    const k = machine ?? ''
    if (!(k in this.known) && !checking()) {
      const cached = shared('new-menu.agents')?.[k]
      if (Array.isArray(cached)) {
        this.known[k] = cached
      } else {
        this.known[k] = 'loading'
        cx.spawn(async (cx) => {
          const list = await knownAgents({ on: machine }).catch(() => [])
          this.known[k] = list
          cx.notify()
        })
      }
    }
    const raw = Array.isArray(this.known[k]) ? this.known[k] : []
    return enabledMenuAgents(machine, raw, agentEntriesConfig())
  }

  /** Models available in Antigravity on that machine (`<bin> models`), asked once per machine+binary. */
  agModelsOn(machine, bin, cx) {
    const cmd = bin || 'agy'
    const k = `${machine ?? ''}\0${cmd}`
    if (!(k in this.agModels) && !checking()) {
      this.agModels[k] = 'loading'
      cx.spawn(async (cx) => {
        const r = await exec(cmd, ['models'], { on: machine, timeout: 25_000 }).catch(() => null)
        const parsed = r?.code === 0 ? parseAntigravityModels(r.stdout) : []
        this.agModels[k] = { ids: parsed.map((m) => m.id), labels: new Map(parsed.map((m) => [m.id, m.label])) }
        cx.notify()
      })
    }
    const v = this.agModels[k]
    return v && v !== 'loading' ? v : { ids: [], labels: new Map() }
  }

  defaultMessage(a) {
    return a.status === 'blocked'
      ? tr('The previous agent was waiting for approval to run the last command. Decide whether it is still needed, then continue the task.')
      : tr('Continue the task from where the previous agent stopped. Check the current state of the files before changing anything.')
  }

  pick(a, target, cx) {
    if (this.s?.address === a.address && this.s.target.id === target.id) {
      this.reset()
      return cx.notify()
    }
    this.close()
    const message = new Field(null, { area: true, rows: 3 })
    message.set_value(this.defaultMessage(a))
    const current = usageEntry(a)?.summary?.model ?? null
    const proto = target.protocol ?? target.key
    const agList = proto === 'antigravity' ? this.agModelsOn(a.machine, target.run?.[0], cx) : { ids: [], labels: new Map() }
    this.s = {
      address: a.address, target,
      model: proto === a.kind && current && modelChoices(proto, current, agList.ids).includes(current) ? current : '',
      modelOpen: false,
      items: [], on: new Set(), message, stop: busy(a), preview: false, loading: true, error: null, fallback: false,
    }
    const s = this.s
    const entry = usageEntry(a)
    cx.spawn(async (cx) => {
      try {
        if (entry?.file && (a.kind === 'claude' || a.kind === 'codex' || a.kind === 'antigravity')) {
          const r = await exec('tail', ['-c', String(LOG_TAIL), entry.file], { on: a.machine, timeout: 20_000 })
          if (r.code !== 0) throw new Error(r.stderr.trim() || tr("Can't read its log"))
          s.items = a.kind === 'claude' ? claudeItems(r.stdout) : a.kind === 'codex' ? codexItems(r.stdout) : antigravityItems(r.stdout)
          const last = s.items[s.items.length - 1]
          if (a.status === 'blocked' && last?.pending) last.kind = 'waiting'
          // Picked from the items the list shows, so everything carried can be unticked there.
          s.on = pickRecent(s.items.slice(-SHOWN), BUDGET)
        } else {
          // Fallback for agents without a readable session log: capture recent terminal screen lines.
          const r = await hc(['read', '--lines', '120', a.address]).catch(() => null)
          if (r?.code === 0 && r.stdout.trim()) {
            s.items = terminalFallbackItems(r.stdout)
            s.on = pickRecent(s.items, BUDGET)
            s.fallback = s.items.length > 0
          }
        }
      } catch (e) {
        s.error = String(e?.message ?? e)
      } finally {
        s.loading = false
        cx.notify()
      }
    })
    cx.notify()
  }

  toggle(id, cx) {
    if (this.s.on.has(id)) this.s.on.delete(id)
    else this.s.on.add(id)
    cx.notify()
  }

  text(a) {
    const s = this.s
    const picked = s.items.filter((i) => s.on.has(i.id))
    return handoffText({
      from: a.address, program: a.program?.name ?? a.kind ?? tr('Agent'), model: usageEntry(a)?.summary?.model ?? '',
      folder: a.cwd ?? '', branch: a.branch, log: usageEntry(a)?.file, items: picked, earlier: s.items.length - picked.length,
      message: s.message.value().trim(),
    }, tr)
  }

  start(a, cx) {
    const s = this.s
    const message = s.message.value().trim()
    if (!message) return
    const text = this.text(a)
    const model = s.model
    const sourceModel = usageEntry(a)?.summary?.model ?? ''
    const name = a.tab_name && !/^\d+$/.test(a.tab_name) ? `${a.tab_name} · ${s.target.name}` : s.target.name
    const n = s.on.size
    const stop = s.stop && busy(a)
    const target = s.target
    this.reset()
    cx.spawn(async (cx) => {
      let launchText = text
      if (utf8Bytes(text) > SPILL_BYTES) {
        const file = await writeHandoffFile(text, a.machine).catch(() => null)
        if (file) {
          launchText = handoffSpillText(file, {
            from: a.address, program: a.program?.name ?? a.kind ?? tr('Agent'), model: sourceModel,
            folder: a.cwd ?? '', branch: a.branch, message,
          }, tr)
        }
      }
      const launch = agentLaunch(target.run, target.protocol ?? target.key, model, launchText)
      // `herdr-app do` answers with the new terminal, so the two agents can link to each other.
      const args = ['do', 'tab.new', '--name', name, '--argv', JSON.stringify(launch.argv)]
      if (launch.task) args.push('--task', launch.task)
      if (a.space) args.push('--space', a.space)
      if (a.cwd) args.push('--folder', a.cwd)
      const r = await exec('herdr-app', args, { timeout: 20_000 }).catch(() => null)
      let made = null
      try {
        made = r?.code === 0 ? JSON.parse(r.stdout).terminal ?? null : null
      } catch {
        made = null
      }
      if (!made) {
        run('tab.new', {
          name, argv: launch.argv,
          ...(launch.task ? { task: launch.task } : {}),
          ...(a.space ? { space: a.space } : {}),
          ...(a.cwd ? { folder: a.cwd } : {}),
        })
      }
      if (stop) await hc(['interrupt', a.address]).catch(() => null)
      if (made) {
        const links = { ...(shared(HANDOFFS) ?? {}) }
        links[made] = { ...links[made], from: a.address, fromName: a.program?.name ?? a.kind }
        links[a.address] = { ...links[a.address], to: made, toName: target.name }
        // Addresses come back once their terminals are gone: keep the latest few.
        setShared(HANDOFFS, Object.fromEntries(Object.entries(links).slice(-60)))
      }
      notify({ title: tr('Started {program} with {n} items from {from}', { program: target.name, n, from: a.address }), level: 'success', timeout: 3000 })
      cx.notify()
    })
    cx.notify()
  }

  render(t, n, a, cx) {
    const targets = this.agentsOn(a.machine, cx)
    const s = this.s?.address === a.address ? this.s : null
    s?.message.sync(cx)
    const link = handoffOf(a.address)
    const body = v_flex().gap(12)
      .child(note(t, tr('Start a new agent in this folder with this conversation as its context. Good when the context is nearly full or another model suits the next step.')))
      .when(Boolean(link?.to), (el) => el.child(mono(t, tr('Already continued in {address} · {program}', { address: link.to, program: link.toName ?? '' }), 11, t.muted)))
      .child(h_flex().flex_wrap().gap(6)
        .children(targets.map((p) => h_flex().id(`hand-${p.id}`).h(34).px(10).gap(8).min_w(150).flex_1().items_center().rounded(7).border_1()
          .border_color(s?.target.id === p.id ? t.accent : t.line2).bg(s?.target.id === p.id ? t.accent + '24' : '#00000000')
          .text_size(12.5).text_color(s?.target.id === p.id ? t.foreground : t.fg2).cursor_pointer().hover((st) => st.bg(t.hover))
          .tooltip(`${p.name} · $ ${p.command}`)
          .on_click((_e, cx) => this.pick(a, p, cx))
          .child(tile(t, p, 16))
          .child(div().flex_1().min_w(0).truncate().child(p.name))
          .when(p.commandOverridden || p.source === 'custom', (el) => el.child(mono(t, p.command, 10)))))
        .when(!targets.length, (el) => el.child(mono(t, this.known[a.machine ?? ''] === 'loading' ? tr('Looking for agents on this machine…') : tr('No agent program found on this machine.'), 11))))
    if (s) body.children(this.setup(t, a, s, cx))
    return { n, title: tr('Continue in another agent'), body }
  }

  setup(t, a, s, cx) {
    const picked = s.items.filter((i) => s.on.has(i.id))
    const tokens = picked.reduce((n, i) => n + i.tokens, 0) + est(s.message.value())
    const over = tokens > BUDGET
    const sec = () => v_flex().gap(8).pt(12).border_t(1).border_color(t.border)
    const proto = s.target.protocol ?? s.target.key
    const agList = proto === 'antigravity' ? this.agModelsOn(a.machine, s.target.run?.[0], cx) : { ids: [], labels: new Map() }
    const models = modelChoices(proto, s.model || null, agList.ids)
    const modelLabel = (m) => (!m ? tr('default') : (agList.labels.get(m) ?? m))
    const shown = s.items.slice(-SHOWN).reverse()
    const active = busy(a)
    return [
      sec()
        .child(h_flex().gap(7).items_center().font_family(MONO).text_size(11.5).text_color(t.fg2)
          .child(tile(t, programForAgent(a), 14)).child(a.address).child(div().text_color(t.dim).child('→'))
          .child(tile(t, s.target, 14)).child(proto === a.kind ? tr('fresh session') : tr('new tab'))
          .child(div().flex_1())
          .when(models.length > 1 && models.length <= 4, (el) => el.child(seg(t, 'hand-model', models.map((m) => ({ value: m, label: modelLabel(m) })), s.model,
            (v, cx) => { s.model = v; cx.notify() }, { h: 22, size: 10 })))
          .when(models.length > 4, (el) => el.child(h_flex().id('hand-model-pick').h(22).px(8).gap(6).max_w(180).items_center().rounded(6).border_1()
            .border_color(s.modelOpen ? t.accent : t.line2).bg(s.modelOpen ? t.accent + '1c' : '#00000000')
            .font_family(MONO).text_size(10).text_color(s.model ? t.foreground : t.muted).cursor_pointer().hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { s.modelOpen = !s.modelOpen; cx.notify() })
            .child(div().flex_1().min_w(0).truncate().child(modelLabel(s.model)))
            .child(icon(s.modelOpen ? 'chevron-down' : 'chevron', 10).text_color(t.dim)))))
        .when(s.modelOpen && models.length > 4, (el) => el.child(v_flex().id('hand-model-list').max_h(176).overflow_y_scrollbar().rounded(7).border_1().border_color(t.line2).bg(t.canvas).p(4).gap(1)
          .children(models.map((m) => {
            const on = m === s.model
            return h_flex().id(`hand-m-${m || 'default'}`).h(24).px(8).gap(8).items_center().rounded(5).cursor_pointer()
              .bg(on ? t.selected : '#00000000').hover((st) => st.bg(on ? t.selected : t.hover))
              .on_click((_e, cx) => { s.model = m; s.modelOpen = false; cx.notify() })
              .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(on ? t.accent : t.fg2).child(modelLabel(m)))
              .when(Boolean(m) && agList.labels.has(m), (row) => row.child(mono(t, m, 10)))
          }))))
        .child(note(t, tr('Beside this tab in {folder}, same branch and files. Nothing is copied: both agents work on the same checkout.', { folder: a.cwd ?? '—' }))),
      sec()
        .child(h_flex().items_center().child(label(t, tr('Context'))).child(div().flex_1())
          .child(mono(t, `≈${kfmt(tokens)} / ${kfmt(BUDGET)} ${tr('tokens')}`, 10.5, over ? t.warn : t.muted)))
        .child(div().h(4).rounded(2).bg(t.line2).overflow_hidden().child(div().h_full().w(`${Math.min(100, (tokens / BUDGET) * 100)}%`).rounded(2).bg(over ? t.warn : t.accent)))
        .when(a.status === 'working', (el) => el.child(this.warn(t, tr('{address} is still working. The handoff covers what it has done so far.', { address: a.address }))))
        .when(a.status === 'blocked', (el) => el.child(this.warn(t, tr('{address} is waiting for you. What it was about to do goes along as the last item.', { address: a.address }))))
        .when(!a.kind && !s.fallback, (el) => el.child(this.warn(t, tr('Herdr can’t read {program}’s session log, so only your message goes along.', { program: a.program?.name ?? tr('this agent') }))))
        .when(s.fallback, (el) => el.child(this.warn(t, tr('No readable session log for {program}; using recent terminal output as context.', { program: a.program?.name ?? tr('this agent') }))))
        .when(s.loading, (el) => el.child(mono(t, tr('Reading the session log…'), 11)))
        .when(Boolean(s.error), (el) => el.child(mono(t, s.error, 11, t.del)))
        .child(v_flex().id('hand-items').max_h(232).overflow_y_scrollbar().gap(1)
          .children(shown.map((i) => {
            const on = s.on.has(i.id)
            return h_flex().id(`hand-i-${i.id}`).h(26).px(6).gap(8).items_center().rounded(5).cursor_pointer().hover((st) => st.bg(t.hover))
              .tooltip(i.text).on_click((_e, cx) => this.toggle(i.id, cx))
              .child(checkbox(t, on))
              .child(div().w(62).flex_none().font_family(MONO).text_size(10).font_medium()
                .text_color(i.kind === 'you' ? t.done : i.kind === 'waiting' ? t.blocked : t.muted).opacity(on ? 1 : 0.5).child(kindLabel(i.kind).toUpperCase()))
              .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(on ? t.fg2 : t.dim).when(!on, (el) => el.line_through()).child(i.text))
              .child(mono(t, kfmt(i.tokens), 10.5))
          })))
        .when(s.items.length > picked.length, (el) => el.child(note(t, tr('{n} earlier items stay in the log. The handoff says where, so {program} can read one when it needs it.', { n: s.items.length - picked.length, program: s.target.name })))),
      sec()
        .child(label(t, tr('First message')))
        .child(div().rounded(7).border_1().border_color(t.line2).bg(t.canvas).px(8).py(6)
          .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
          .child(Textarea.new(s.message.state()).w_full().text_size(12.5).text_color(t.foreground)))
        .when(active, (el) => el.child(h_flex().id('hand-stop').gap(8).items_start().cursor_pointer()
          .on_click((_e, cx) => { s.stop = !s.stop; cx.notify() })
          .child(checkbox(t, s.stop).mt(2))
          .child(v_flex().gap(2)
            .child(div().text_size(12.5).text_color(t.fg2).child(tr('Stop {address} after the handoff', { address: a.address })))
            .child(note(t, tr('So two agents don’t edit {folder} at once.', { folder: a.cwd ?? '—' }))))))
        .child(div().id('hand-preview').font_family(MONO).text_size(11).text_color(t.muted).cursor_pointer().hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { s.preview = !s.preview; cx.notify() })
          .child(s.preview ? tr('Hide what {program} receives', { program: s.target.name }) : tr('Show what {program} receives', { program: s.target.name })))
        .when(s.preview, (el) => el.child(div().id('hand-text').max_h(240).overflow_y_scrollbar().rounded(7).border_1().border_color(t.border).bg(t.canvas).p(10)
          .font_family(MONO).text_size(11).line_height('16px').text_color(t.fg2).whitespace_normal().child(this.text(a)))),
      h_flex().gap(8).pt(12).justify_end().border_t(1).border_color(t.border)
        .child(this.button(t, 'hand-cancel', tr('Cancel'), false, (cx) => { this.reset(); cx.notify() }))
        .child(this.button(t, 'hand-start', tr('Start {program}', { program: s.target.name }), true, (cx) => this.start(a, cx), s.loading || !s.message.value().trim())),
    ]
  }

  warn(t, text) {
    return div().px(8).py(6).rounded(6).border_1().border_color(t.warn + '40').bg(t.warn + '14')
      .font_family(MONO).text_size(11).line_height('16px').text_color(t.warn).child(text)
  }

  button(t, id, text, primary, onClick, disabled = false) {
    return h_flex().id(id).h(30).px(12).gap(8).items_center().rounded(7).border_1().text_size(12.5).font_medium()
      .border_color(primary ? t.accent : t.line2).bg(primary ? t.accent : '#00000000').text_color(primary ? t.accent_foreground : t.fg2)
      .when(disabled, (el) => el.opacity(0.45))
      .when(!disabled, (el) => el.cursor_pointer().hover((st) => (primary ? st.opacity(0.9) : st.bg(t.hover)))
        .on_click((_e, cx) => onClick(cx)))
      .child(text)
  }
}
