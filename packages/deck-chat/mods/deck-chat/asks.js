// The cards an agent waits on, drawn in the message list as in the prototype: an approval card (allow
// once, always allow, deny) and a question card (its options, plus "other" in the person's own words;
// a plan waiting for approval is one too). Clicks and number keys answer them (lib/asks.js); an
// answered card stays as a one-line record.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Input, TextView } from 'gpui-base'
import { Field, tr, MONO, mono, icon, mix } from './ui.js'
import { APPROVAL_CHOICES, waitingCard, questionsOf, emptyDraft, current, choose, submit, complete, digit, answerText } from './lib/asks.js'
import { PLAN_OPTIONS } from './lib/protocol.js'

/** How a plan card's options read, by PLAN_OPTIONS. */
const PLAN_LABELS = {
  edit: () => tr('Yes, and edit without asking'),
  ask: () => tr('Yes, and ask before edits'),
  keep: () => tr('No, keep planning'),
}

export class Asks {
  /** send(cmd): a command to the bridge, false when it couldn't go. answered(): an answer went. */
  constructor({ send, answered }) {
    this.send = send
    this.answered = answered
    /** Question cards' answers so far, by card id (lib/asks.js drafts). */
    this.drafts = new Map()
    // One "other" field serves the question card at hand; a plan's asks what to change instead.
    this.other = new Field('Other…')
    this.change = new Field('Tell Claude what to change…')
    /** Whether one of them has the keyboard, so number keys go into it. */
    this.typing = false
    /** The question card the fields belong to now. */
    this.card = null
    for (const f of [this.other, this.change]) {
      f.on('focus', (_e, cx) => { this.typing = true; cx.notify() })
      f.on('blur', (_e, cx) => { this.typing = false; cx.notify() })
      f.on('submit', (_e, cx) => { if (this.card) this.update(this.card, submit(this.card, this.draft(this.card), f.value()), cx) })
    }
  }

  field(card) {
    return card.kind === 'plan' ? this.change : this.other
  }

  draft(card) {
    return this.drafts.get(card.id) ?? emptyDraft()
  }

  decide(card, choice, cx) {
    if (!this.send({ type: 'answer', id: card.id, choice })) return
    this.answered?.()
    cx.notify()
  }

  /** A question card's new draft: sent once every question has its answer. */
  update(card, draft, cx) {
    if (draft.answers.length > this.draft(card).answers.length) this.field(card).set_value('')
    if (complete(card, draft)) {
      if (!this.send({ type: 'answer', id: card.id, answers: draft.answers })) return
      this.drafts.delete(card.id)
      this.answered?.()
    } else {
      this.drafts.set(card.id, draft)
    }
    cx.notify()
  }

  /** Number key `k` on the card waiting longest. true: the key answered (or went to "other"). */
  key(items, k, cx) {
    const card = waitingCard(items)
    const r = card ? digit(card, this.draft(card), k) : null
    if (!r) return false
    if (r.choice) this.decide(card, r.choice, cx)
    else if (r.draft) this.update(card, r.draft, cx)
    else if (r.other && card.id === this.card?.id) this.field(card).focus()
    return true
  }

  /** The line under the list while the agent waits: which keys answer. */
  waiting(t, items) {
    const card = waitingCard(items)
    const n = !card ? 0 : card.t === 'approval' ? APPROVAL_CHOICES.length : (questionsOf(card)[current(this.draft(card))]?.options.length ?? 0) + 1
    return h_flex().gap(8).items_center().mt(6).mb(4).p(4).font_family(MONO).text_size(12).text_color(t.blocked)
      .child(div().size(7).flex_none().rounded_full().bg(t.blocked))
      .child(n ? tr('Waiting for you · press 1–{n}', { n }) : tr('Waiting for you'))
  }

  /** Before the chat's items are drawn: the fields go with the first question card still waiting
   * (another one waits its turn for them). */
  sync(items) {
    this.card = items.find((x) => x.t === 'question' && !x.answer && !x.cancelled) ?? null
  }

  /** A card item of lib/asks.js: the card while it waits, its record once answered. */
  render(t, x, cx) {
    if (x.t === 'approval') return x.answer || x.cancelled ? this.approvalRecord(t, x) : this.approval(t, x)
    return x.answer || x.cancelled ? this.questionRecord(t, x) : this.question(t, x, cx)
  }

  approval(t, x) {
    const always = x.alwaysEdits ? [tr('Allow all edits this session')] : [tr('Always allow'), ...(x.always ? [code(t, x.always)] : [])]
    return box(t)
      .child(heading(t, tr('Allow {tool}?', { tool: x.tool })))
      .when(Boolean(x.about), (el) => el.child(div().mb(6).text_size(12.5).text_color(t.fg2).child(x.about)))
      .child(div().w_full().mb(10).px(12).py(9).rounded(7).border_1().border_color(t.border).bg(t.well)
        .font_family(MONO).text_size(11.5).text_color(t.fg2).child(x.detail))
      .child(h_flex().flex_wrap().gap(6)
        .child(choice(t, `ask-${x.id}-once`, 1, [tr('Allow once')], 'primary', (cx) => this.decide(x, 'once', cx)))
        .child(choice(t, `ask-${x.id}-always`, 2, always, null, (cx) => this.decide(x, 'always', cx)))
        .child(choice(t, `ask-${x.id}-deny`, 3, [tr('Deny')], 'danger', (cx) => this.decide(x, 'deny', cx))))
  }

  approvalRecord(t, x) {
    if (x.cancelled) return record(t, 'x', t.dim, [tr('Withdrawn · {tool}', { tool: x.tool }), code(t, x.detail)])
    if (x.answer === 'deny') {
      return v_flex().gap(2)
        .child(record(t, 'x', t.del, [tr('Denied · {tool}', { tool: x.tool }), code(t, x.detail)]))
        .child(mono(t, tr('The agent stopped and waits for your next message.'), 11.5, t.dim).pl(23))
    }
    const what = x.answer === 'always' ? (x.alwaysEdits ? tr('all edits this session') : x.always ?? x.detail) : x.detail
    const text = x.answer === 'always' ? tr('Always allowed · {tool}', { tool: x.tool }) : tr('Allowed once · {tool}', { tool: x.tool })
    return record(t, 'check', t.add, [text, code(t, what)])
  }

  question(t, x, cx) {
    const qs = questionsOf(x)
    const draft = this.draft(x)
    const at = current(draft)
    const q = qs[at]
    const plan = x.kind === 'plan'
    const label = (o) => (plan ? PLAN_LABELS[o.label]() : o.label)
    const head = plan ? tr('Approve the plan?') : qs.length > 1 ? tr('Question {n} of {total}', { n: at + 1, total: qs.length }) : tr('Question')
    const mine = this.card?.id === x.id
    const field = this.field(x)
    const options = (q?.options ?? []).map((o, i) => {
      const ticked = draft.picks.includes(i)
      return h_flex().id(`ask-${x.id}-${at}-${i}`).w_full().gap(9).items_start().px(9).py(7).rounded(7).border_1()
        .border_color(ticked ? t.accent : t.line2).bg(t.surface).cursor_pointer().hover((s) => s.border_color(t.accent + '99'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.update(x, choose(x, draft, i), cx))
        .child(badge(t, i + 1, ticked ? 'ticked' : null).mt(1))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(13).text_color(t.foreground).child(label(o)))
          .when(Boolean(o.about), (el) => el.child(div().text_size(12).text_color(t.dim).child(o.about))))
    })
    const other = h_flex().w_full().gap(9).items_center().px(9).py(4).rounded(7).border_1().border_dashed().border_color(t.line2)
      .child(badge(t, options.length + 1))
      .child(mine
        ? div().flex_1().min_w(0).h(24).child(Input.new(field.state()).h_full().text_size(13).text_color(t.foreground))
        : div().flex_1().text_size(13).text_color(t.dim).child(tr('Other…')))
    if (mine) field.sync(cx)
    return box(t)
      .child(heading(t, head))
      .when(plan && !x.planShown, (el) => el.child(planText(t, x)))
      .when(Boolean(q?.text), (el) => el.child(div().mb(8).text_size(13.5).text_color(t.foreground).child(q.text)))
      .child(v_flex().w_full().gap(4).children(options).child(other))
      .when(Boolean(q?.multi), (el) => el.child(h_flex().mt(8).gap(8).items_center()
        .child(choice(t, `ask-${x.id}-${at}-done`, null, [tr('Submit')], 'primary', (cx) => this.update(x, submit(x, draft, mine ? field.value() : ''), cx)))
        .child(mono(t, tr('Pick any that apply.'), 11.5, t.dim))))
  }

  questionRecord(t, x) {
    const qs = questionsOf(x)
    if (x.cancelled) return record(t, 'x', t.dim, [x.kind === 'plan' ? tr('Plan approval withdrawn') : tr('Question withdrawn'), ...(qs[0]?.text ? [code(t, qs[0].text)] : [])])
    if (x.kind === 'plan') {
      const a = x.answer[0] ?? {}
      const pick = PLAN_OPTIONS[a.picks?.[0]]
      if (a.other) return record(t, 'x', t.warn, [tr('Plan sent back'), bold(t, a.other)])
      if (pick === 'keep') return record(t, 'x', t.del, [tr('Kept planning')])
      return record(t, 'check', t.add, [tr('Plan approved'), bold(t, PLAN_LABELS[pick]?.() ?? '')])
    }
    return v_flex().gap(2).children(qs.map((q, i) => record(t, 'check', t.add, [plain(q.text), bold(t, answerText(q, x.answer[i] ?? {}))])))
  }

  release() {
    this.other.release()
    this.change.release()
  }
}

/** A waiting card: outlined in the "needs you" color. */
function box(t) {
  return v_flex().w_full().px(12).py(10).rounded(10).border_1().border_color(t.blocked + '8c').bg(mix(t.panel2, t.blocked, 0.05))
}

function heading(t, text) {
  return h_flex().mb(8).gap(8).items_center().font_family(MONO).text_size(10).font_semibold().text_color(t.blocked)
    .child(String(text).toUpperCase())
}

/** The plan the agent asks to start on, as Markdown in a box that scrolls when it is long. */
function planText(t, x) {
  if (!x.plan) return div().mb(8).text_size(12.5).text_color(t.dim).child(tr('The agent wrote no plan file.'))
  return div().id(`ask-${x.id}-plan`).w_full().max_h(260).overflow_y_scroll().mb(10).px(12).py(8).rounded(7).border_1()
    .border_color(t.border).bg(t.panel2).text_size(13).text_color(t.foreground)
    .child(TextView.markdown(`ask-${x.id}-plan-md`, x.plan).selectable(true))
}

/** A number in a small square: the key that picks an option. */
function badge(t, n, how) {
  const on = how === 'ticked' || how === 'primary'
  return h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1()
    .border_color(how === 'primary' ? t.accent_foreground + '40' : how === 'ticked' ? t.accent : t.line2)
    .bg(how === 'ticked' ? t.accent : '#00000000')
    .font_family(MONO).text_size(10).font_semibold().text_color(on ? t.accent_foreground : t.muted)
    .child(String(n))
}

/** One of a card's buttons: its number key, then what it does. */
function choice(t, id, n, children, how, click) {
  const primary = how === 'primary'
  return h_flex().id(id).h(28).pl(n ? 6 : 10).pr(10).gap(7).flex_none().items_center().rounded(7).border_1()
    .border_color(primary ? t.accent : t.line2).bg(primary ? t.accent : t.surface)
    .text_size(12.5).text_color(primary ? t.accent_foreground : t.fg2).cursor_pointer()
    .hover((s) => (primary ? s.opacity(0.9) : s.border_color(how === 'danger' ? t.del + '99' : t.muted).text_color(how === 'danger' ? t.del : t.foreground)))
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => click(cx))
    .when(Boolean(n), (el) => el.child(badge(t, n, primary ? 'primary' : null)))
    .children(children)
}

/** An answered card: one line with a mark. */
function record(t, mark, color, children) {
  return h_flex().w_full().min_w(0).gap(7).items_center().px(4).py(2).font_family(MONO).text_size(12).text_color(t.muted)
    .child(icon(mark, 12).text_color(color))
    .children(children)
}

const plain = (text) => div().min_w(0).truncate().child(String(text))
const code = (t, text) => div().min_w(0).truncate().font_family(MONO).text_size(11.5).text_color(t.fg2).child(String(text))
const bold = (t, text) => div().min_w(0).truncate().font_medium().text_color(t.foreground).child(String(text))
