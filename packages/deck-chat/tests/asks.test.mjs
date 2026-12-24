import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyChat, reduce } from '../mods/deck-chat/lib/items.js'
import { waitingCard, questionsOf, emptyDraft, current, choose, submit, complete, answerText } from '../mods/deck-chat/lib/asks.js'
import { PLAN_OPTIONS } from '../mods/deck-chat/lib/protocol.js'

const fold = (events, chat = emptyChat()) => events.reduce(reduce, chat)
const n = (events, from = 1) => events.map((e, i) => ({ seq: from + i, at: 1000 + i, ...e }))

const BASH = { type: 'approval', id: 'a1', tool: 'Bash', detail: 'date > t2-now.txt', about: 'Write current date', always: 'date > t2-now.txt', toolUseId: 'toolu_1' }
const COLOR = { type: 'question', id: 'q1', questions: [{ text: 'Which color?', header: 'Color', options: [{ label: 'red', about: 'Choose red' }, { label: 'blue' }] }], toolUseId: 'toolu_2' }

test('an approval and a question become cards in the chat, in the order they came', () => {
  const chat = fold(n([BASH, COLOR]))
  assert.deepEqual(chat.items, [
    { t: 'approval', id: 'a1', tool: 'Bash', detail: 'date > t2-now.txt', about: 'Write current date', always: 'date > t2-now.txt', toolUseId: 'toolu_1' },
    { t: 'question', id: 'q1', questions: COLOR.questions, toolUseId: 'toolu_2' },
  ])
})

test('an answered card keeps its place and carries the answer, so it can show as a one-line record', () => {
  const chat = fold(n([BASH, COLOR, { type: 'answered', id: 'a1', choice: 'always' }, { type: 'answered', id: 'q1', answers: [{ picks: [1] }] }]))
  assert.equal(chat.items[0].answer, 'always')
  assert.deepEqual(chat.items[1].answer, [{ picks: [1] }])
})

test('a card the agent withdrew is marked so, with no answer', () => {
  const chat = fold(n([BASH, { type: 'answered', id: 'a1', cancelled: true }]))
  assert.equal(chat.items[0].cancelled, true)
  assert.equal(chat.items[0].answer, undefined)
})

const card = (e) => fold(n([e])).items[0]
const TWO = card({ type: 'question', id: 'q2', questions: [
  { text: 'Which colors?', options: [{ label: 'Red' }, { label: 'Green' }, { label: 'Blue' }], multi: true },
  { text: 'Why?', options: [{ label: 'Taste' }, { label: 'Habit' }] },
] })

test('the oldest unanswered card is first in line', () => {
  const chat = fold(n([BASH, COLOR]))
  assert.equal(waitingCard(chat.items).id, 'a1')
  assert.equal(waitingCard(fold(n([{ type: 'answered', id: 'a1', choice: 'once' }], 3), chat).items).id, 'q1')
  assert.equal(waitingCard(fold(n([{ type: 'answered', id: 'a1', cancelled: true }, { type: 'answered', id: 'q1', answers: [{ picks: [0] }] }], 3), chat).items), undefined)
})

test('selecting a single option completes its question', () => {
  const q = card(COLOR)
  const d = choose(q, emptyDraft(), 1)
  assert.deepEqual(d.answers, [{ picks: [1] }])
  assert.ok(complete(q, d))
  assert.deepEqual(choose(q, emptyDraft(), 2), emptyDraft())
})

test('a multi-select question toggles picks until submitted; then the next question is the one at hand', () => {
  let d = emptyDraft()
  d = choose(TWO, d, 0)
  d = choose(TWO, d, 2)
  d = choose(TWO, d, 0)
  assert.deepEqual(d.picks, [2])
  assert.equal(current(d), 0)
  assert.ok(!complete(TWO, d))
  d = submit(TWO, d, '')
  assert.deepEqual(d.answers, [{ picks: [2] }])
  assert.equal(current(d), 1)
  d = choose(TWO, d, 1)
  assert.ok(complete(TWO, d))
  assert.deepEqual(d.answers, [{ picks: [2] }, { picks: [1] }])
})

test('the person’s own words answer the question at hand, along with any picks; nothing at all answers nothing', () => {
  const q = card(COLOR)
  assert.deepEqual(submit(q, emptyDraft(), '  green  ').answers, [{ picks: [], other: 'green' }])
  assert.deepEqual(submit(q, emptyDraft(), '   '), emptyDraft())
  assert.deepEqual(submit(TWO, choose(TWO, emptyDraft(), 1), 'and teal').answers, [{ picks: [1], other: 'and teal' }])
})

test('a plan card is one question: start accepting edits, start asking before edits, keep planning', () => {
  const p = card({ type: 'question', id: 'p1', kind: 'plan', plan: '# Plan' })
  assert.deepEqual(questionsOf(p).map((q) => q.options.map((o) => o.label)), [PLAN_OPTIONS])
  assert.deepEqual(choose(p, emptyDraft(), 0).answers, [{ picks: [0] }])
  assert.deepEqual(submit(p, emptyDraft(), 'revise').answers, [{ picks: [], other: 'revise' }])
})

test('an answer reads as the picked labels, then the person’s own words', () => {
  const [colors] = TWO.questions
  assert.equal(answerText(colors, { picks: [0, 2] }), 'Red, Blue')
  assert.equal(answerText(colors, { picks: [1], other: 'teal' }), 'Green, teal')
  assert.equal(answerText(colors, { picks: [], other: 'none' }), 'none')
})
