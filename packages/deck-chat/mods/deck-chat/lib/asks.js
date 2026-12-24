// The cards an agent waits on, approvals and questions (lib/protocol.js `approval`, `question`,
// `answered`): how they fold into the chat's items, and how the person's choices
// become an answer. Pure, like lib/items.js, which hands these events here.
//
// Items:
//   { t: 'approval', id, tool, detail, about?, always? | alwaysEdits?, answer?: 'once' | 'always' | 'deny', cancelled? }
//   { t: 'question', id, questions | kind: 'plan' + plan, answer?: [{ picks, other? }], cancelled? }
import { PLAN_OPTIONS } from './protocol.js'

/** The chat's items with approval, question and answered event `e` folded in. */
export function foldAsk(items, e) {
  if (e.type === 'approval' || e.type === 'question') {
    const { type, seq: _s, at: _a, ...card } = e
    return [...items, { t: type, ...card }]
  }
  if (e.type !== 'answered') return items
  const i = items.findIndex((x) => x.id === e.id && (x.t === 'approval' || x.t === 'question'))
  if (i < 0) return items
  const next = items.slice()
  next[i] = e.cancelled ? { ...items[i], cancelled: true } : { ...items[i], answer: e.choice ?? e.answers }
  return next
}

/** The oldest card still waiting for a response. */
export const waitingCard = (items) => items.find((x) => (x.t === 'approval' || x.t === 'question') && !x.answer && !x.cancelled)

const PLAN_QUESTION = { options: PLAN_OPTIONS.map((label) => ({ label })) }

/** A question card's questions; a plan card has one, whose options are PLAN_OPTIONS. */
export const questionsOf = (card) => (card.kind === 'plan' ? [PLAN_QUESTION] : card.questions ?? [])

/**
 * A question card's answers so far, kept by the pane until every question has one: `answers`, one
 * per question answered, and `picks`, the options ticked on the question at hand when it takes several.
 */
export const emptyDraft = () => ({ answers: [], picks: [] })

/** The index of the question at hand. */
export const current = (draft) => draft.answers.length

/** Whether every question has its answer, so the card can be sent. */
export const complete = (card, draft) => draft.answers.length >= questionsOf(card).length

/** Option i of the question at hand: it answers a single-choice question, and ticks or unticks one of a multi-select. */
export function choose(card, draft, i) {
  const q = questionsOf(card)[current(draft)]
  if (!q || !q.options[i]) return draft
  if (!q.multi) return { answers: [...draft.answers, { picks: [i] }], picks: [] }
  const picks = draft.picks.includes(i) ? draft.picks.filter((x) => x !== i) : [...draft.picks, i].sort((a, b) => a - b)
  return { ...draft, picks }
}

/** Answers the question at hand with its ticked options and the person's own words; nothing answers nothing. */
export function submit(card, draft, other) {
  const words = (other ?? '').trim()
  if (!questionsOf(card)[current(draft)] || (!words && !draft.picks.length)) return draft
  return { answers: [...draft.answers, { picks: draft.picks, ...(words ? { other: words } : {}) }], picks: [] }
}

/** How an answer reads in the card's record: the picked labels, then the person's own words. */
export const answerText = (q, a) => [...(a.picks ?? []).map((i) => q.options[i]?.label).filter(Boolean), a.other].filter(Boolean).join(', ')
