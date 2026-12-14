// The model and effort pickers beside the input box, as in the prototype. Each is a chip that opens a
// panel above it. The model panel lists the agent families on the left and the pointed-at family's
// models on the right; the effort panel lists the levels the next model takes. A pick is only staged
// (lib/models.js): the next message takes it to the bridge, which switches before handing that message
// to the CLI. The chip shows it, marked NEXT, until the bridge reports the agent uses it. A model of
// another family is a handoff instead (pane.js): its chip and NEXT mark take the warning color.
import { div, svg, image } from 'gpui-kit'
import { h_flex, v_flex, Popover } from 'gpui-base'
import { tr, MONO, icon } from './ui.js'
import { FAMILIES, stage, effortsOf, catalogsOf, handoffTo } from './lib/models.js'

/** Row heights in the panels. They are fixed so the model panel's height can be worked out. */
const ROW = 26
const HEAD = 24
/** The tallest the model list grows before it scrolls. */
const LIST_MAX = 320
const PAD = 5

/** What the agent uses now, as the bridge reports it in the session. */
const current = (session) => ({ kind: session.kind, model: session.model, effort: session.effort })
/** The models the pickers know, by family: the agent's own, and the other families' the bridge found. */
const catalogs = (session) => catalogsOf(session)

/** How tall a family's model list is: its title, its main models, and the older ones under their own title. */
function listHeight(models) {
  const more = models.filter((m) => m.more).length
  const rows = Math.max(1, models.length) + (more && more < models.length ? 1 : 0)
  return PAD * 2 + HEAD + rows * ROW
}

export class ModelPicker {
  /** onClose(): a panel closed after a pick, so the input box can take the keyboard back. */
  constructor({ onClose } = {}) {
    this.onClose = onClose
    /** What is staged for the next message: { kind?, model?, effort? }. */
    this.next = {}
    /** The open panel: 'model' | 'effort' | null. */
    this.open = null
    /** The family whose models the model panel shows; null: the next model's. */
    this.family = null
  }

  /** Opens a picker ('model' | 'effort'), as `/model` and `/effort` do. */
  show(which) {
    this.open = which
    this.family = null
  }

  /**
   * What goes with the next message to the bridge: the staged { model?, effort? } of this family. It
   * stays staged until the session says the agent uses it, so the chip doesn't fall back to the old
   * model while the bridge switches.
   */
  staged(session) {
    const { kind, model, effort } = stage(current(session), this.next, {}, catalogs(session))
    if (kind) return {}
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }

  /** The family the next message hands the chat to, with its model and effort ({ kind, model, effort? }),
   * or null when it stays in this one. */
  handoff(session) {
    if (!session.kind) return null
    return handoffTo(current(session), stage(current(session), this.next, {}, catalogs(session)))
  }

  pick(session, p, cx) {
    this.next = stage(current(session), this.next, p, catalogs(session))
    this.open = null
    this.onClose?.()
    cx.notify()
  }

  /** A controlled popover that opens above its chip. */
  panel(id, which, trigger, content) {
    return Popover.new(id).anchor('bottom_left').open(this.open === which)
      .on_open_change((open, cx) => {
        if (open) this.show(which)
        else if (this.open === which) this.open = null
        cx.notify()
      })
      .trigger(trigger)
      .content(content)
  }

  /**
   * The chips for the input box's bar. session: the chat's session (kind, model, effort, models,
   * catalogs); programs: how Herdr shows each family's program (its tile), by kind; machine: the
   * agent's (null: this computer).
   */
  render(t, session, programs = {}, machine = null) {
    if (!session.kind) return []
    const cats = catalogs(session)
    const cur = current(session)
    this.next = stage(cur, this.next, {}, cats)
    const kind = this.next.kind ?? cur.kind
    const away = kind !== cur.kind
    const model = this.next.model ?? cur.model
    // Another family starts on its own effort unless one is picked for it.
    const effort = this.next.effort ?? (away ? null : cur.effort)
    const family = FAMILIES.find((f) => f.kind === kind)
    const name = cats[kind]?.find((m) => m.id === model)?.name ?? model ?? family?.name ?? kind
    const levels = effortsOf(cats, kind, model)
    const tip = away ? tr('Switches to {agent} when you send.', { agent: family?.name ?? kind })
      : this.next.model ? tr('Takes effect from your next message.') : tr('Model')
    const out = [this.panel('chat-model-pop', 'model',
      chip(t, 'chat-model', Boolean(this.next.model), tip, [
        tile(t, family ?? { kind, name: kind }, programs[kind], 13),
        div().min_w(0).truncate().child(name),
      ], away),
      this.models(t, session, cats, programs, { kind, model }, machine))]
    if (levels.length) {
      out.push(this.panel('chat-effort-pop', 'effort',
        chip(t, 'chat-effort', Boolean(this.next.effort), this.next.effort ? tr('Takes effect from your next message.') : tr('Reasoning effort'), [
          div().child(tr('effort {level}', { level: effort ?? '–' })),
        ], away && Boolean(this.next.effort)),
        this.efforts(t, session, family?.name ?? kind, levels, effort)))
    }
    return out
  }

  /** The model panel: families on the left, a family's models on the right. */
  models(t, session, cats, programs, shown, machine) {
    const families = FAMILIES
    const open = families.some((f) => f.kind === this.family) ? this.family : shown.kind
    // Every family's list is as tall as the tallest, so the panel, which grows upward from the chip,
    // keeps its height and the family rows stay under the pointer while it moves between them.
    const height = Math.min(LIST_MAX, Math.max(listHeight([]), ...families.map((f) => listHeight(cats[f.kind] ?? []))))
    const cur = current(session)
    const row = (f, m) => {
      const isNext = f.kind === shown.kind && m.id === shown.model
      const isCur = f.kind === cur.kind && m.id === cur.model
      return option(t, `chat-model-${f.kind}-${m.id}`, isNext, (cx) => this.pick(session, { kind: f.kind, model: m.id }, cx))
        .child(div().flex_1().min_w(0).truncate().child(m.name))
        .when(isCur, (el) => el.child(div().flex_none().text_color(t.dim).child(tr('current'))))
        .when(isNext, (el) => el.child(icon('check', 12).text_color(t.accent)))
    }
    const list = (f) => {
      const all = cats[f.kind] ?? []
      const main = all.filter((m) => !m.more)
      const more = all.filter((m) => m.more)
      // undefined: the bridge is still asking that family's CLI; null: it isn't on the machine.
      const why = cats[f.kind] === undefined ? tr('Looking for its models…')
        : cats[f.kind] === null ? tr('Not installed on {machine}.', { machine: machine ?? tr('this computer') })
          : tr('No models listed yet.')
      return v_flex().w_full().p(PAD)
        .child(heading(t, f.name))
        .when(!all.length, (el) => el.child(h_flex().h(ROW).px(8).items_center().text_size(12).text_color(t.dim).truncate().child(why)))
        .children(main.map((m) => row(f, m)))
        .when(Boolean(main.length && more.length), (el) => el.child(heading(t, tr('More models'))))
        .children(more.map((m) => row(f, m)))
    }
    return h_flex().w(400).items_start().bg(t.popover).border_1().border_color(t.line2).rounded(9).shadow_lg().mb(6).overflow_hidden()
      .child(v_flex().w(150).flex_none().self_stretch().p(PAD).gap(1).border_r_1().border_color(t.border)
        .children(families.map((f) => h_flex().id(`chat-family-${f.kind}`).w_full().h(30).px(8).gap(8).items_center().rounded(6)
          .text_size(12.5).text_color(f.kind === open ? t.foreground : t.fg2).bg(f.kind === open ? t.selected : '#00000000')
          .cursor_pointer().hover((s) => s.bg(f.kind === open ? t.selected : t.hover).text_color(t.foreground))
          .on_hover((on, cx) => {
            if (on && this.family !== f.kind) {
              this.family = f.kind
              cx.notify()
            }
          })
          .child(tile(t, f, programs[f.kind], 14))
          .child(div().flex_1().min_w(0).truncate().child(f.name))
          .when(f.kind === shown.kind, (el) => el.child(div().size(6).flex_none().rounded_full().bg(t.accent))))))
      .child(v_flex().flex_1().min_w(0)
        .child(v_flex().id('chat-model-list').w_full().h(height).overflow_y_scroll()
          .child(list(families.find((f) => f.kind === open) ?? { kind: open, name: open })))
        .child(div().mx(PAD).px(8).pt(8).pb(4 + PAD).border_t_1().border_color(t.border).text_size(11).text_color(t.dim)
          .child(tr('Takes effect from your next message.'))))
  }

  /** The effort panel: the levels the next model takes. */
  efforts(t, session, familyName, levels, shown) {
    const cur = current(session)
    const same = (this.next.kind ?? cur.kind) === cur.kind
    return v_flex().min_w(200).p(PAD).bg(t.popover).border_1().border_color(t.line2).rounded(9).shadow_lg().mb(6)
      .child(heading(t, tr('{name} · effort', { name: familyName })))
      .children(levels.map((level) => option(t, `chat-effort-${level}`, level === shown, (cx) => this.pick(session, { effort: level }, cx))
        .child(div().flex_1().child(level))
        .when(same && level === cur.effort, (el) => el.child(div().flex_none().text_color(t.dim).child(tr('current'))))
        .when(level === shown, (el) => el.child(icon('check', 12).text_color(t.accent)))))
  }
}

/** A picker's chip in the input box's bar: what it shows, then a chevron. A staged one is outlined in the
 * accent and marked NEXT; in the warning color when it hands the chat to another family (away). */
function chip(t, id, staged, tip, children, away = false) {
  const ink = away ? t.warn : t.accent
  return h_flex().id(id).h(22).min_w(0).px(6).gap(5).flex_none().items_center().rounded(6).border_1()
    .border_color(staged ? ink + (away ? '99' : '80') : '#00000000').when(staged, (el) => el.border_dashed())
    .font_family(MONO).text_size(11).text_color(staged ? ink : t.fg2)
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(staged ? ink : t.foreground))
    .tooltip(tip)
    .children(children)
    .when(staged, (el) => el.child(nextMark(t, ink)))
    .child(icon('chevron-down', 10).text_color(t.dim))
}

/** The NEXT mark on a chip whose value waits for the next message. */
function nextMark(t, ink = t.accent) {
  return div().flex_none().px(4).py(2).rounded(3).bg(ink + '24').text_color(ink)
    .font_family(MONO).text_size(9).font_semibold().child(tr('Next').toUpperCase())
}

function heading(t, text) {
  return h_flex().h(HEAD).flex_none().px(8).items_center().font_family(MONO).text_size(10).font_semibold()
    .text_color(t.muted).child(String(text).toUpperCase())
}

function option(t, id, on, click) {
  return h_flex().id(id).w_full().h(ROW).flex_none().px(8).gap(8).items_center().rounded(6)
    .font_family(MONO).text_size(12).text_color(on ? t.foreground : t.fg2)
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => click(cx))
}

/** A family's tile: its program's icon when Herdr shows one, else its initial. */
function tile(t, family, program, size) {
  const box = h_flex().size(size).flex_none().items_center().justify_center().rounded(Math.max(3, size * 0.28)).overflow_hidden()
    .bg(program?.tile ?? t.raised)
  if (program?.icon) {
    return box.child(program.tint ? svg(program.icon).size(size * 0.7).text_color(program.color ?? t.foreground) : image(program.icon).size(size * 0.7))
  }
  return box.font_family(MONO).text_size(size * 0.6).font_bold().text_color(program?.color ?? t.accent).child(family.name[0])
}
