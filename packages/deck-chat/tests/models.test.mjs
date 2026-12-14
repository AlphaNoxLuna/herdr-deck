import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stage, pickerFor, catalogsOf, handoffTo, NAMES, productOf } from '../mods/deck-chat/lib/models.js'

// Models as the pickers know them, by family: Claude's as its CLI lists them (2.1.346), trimmed.
const ALL = ['low', 'medium', 'high', 'xhigh', 'max']
const CATALOGS = {
  claude: [
    { id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ALL },
    { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: ALL },
    { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: ['low', 'medium', 'high', 'max'], more: true },
    { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5', efforts: [], more: true },
  ],
  codex: [{ id: 'gpt-5.5', name: 'GPT-5.5', efforts: ['low', 'medium', 'high'] }],
}
const NOW = { kind: 'claude', model: 'claude-haiku-5-5', effort: 'xhigh' }

test('picking another model stages it; picking the one in use again takes the change back', () => {
  const next = stage(NOW, {}, { kind: 'claude', model: 'claude-opus-5-5' }, CATALOGS)
  assert.deepEqual(next, { model: 'claude-opus-5-5' })
  assert.deepEqual(stage(NOW, next, { kind: 'claude', model: 'claude-haiku-5-5' }, CATALOGS), {})
})

test('an effort is staged the same way, and picking the one in use again takes it back', () => {
  const next = stage(NOW, {}, { effort: 'low' }, CATALOGS)
  assert.deepEqual(next, { effort: 'low' })
  assert.deepEqual(stage(NOW, next, { effort: 'xhigh' }, CATALOGS), {})
})

test('model and effort are staged together, and taking one back keeps the other', () => {
  let next = stage(NOW, {}, { kind: 'claude', model: 'claude-opus-5-5' }, CATALOGS)
  next = stage(NOW, next, { effort: 'max' }, CATALOGS)
  assert.deepEqual(next, { model: 'claude-opus-5-5', effort: 'max' })
  assert.deepEqual(stage(NOW, next, { kind: 'claude', model: 'claude-haiku-5-5' }, CATALOGS), { effort: 'max' })
})

test('an effort the next model doesn’t take is dropped, whichever is picked first', () => {
  const effortFirst = stage(NOW, stage(NOW, {}, { effort: 'max' }, CATALOGS), { kind: 'claude', model: 'claude-haiku-4-5-20251001' }, CATALOGS)
  assert.deepEqual(effortFirst, { model: 'claude-haiku-4-5-20251001' })
  const modelFirst = stage(NOW, stage(NOW, {}, { kind: 'claude', model: 'claude-sonnet-4-6' }, CATALOGS), { effort: 'xhigh' }, CATALOGS)
  assert.deepEqual(modelFirst, { model: 'claude-sonnet-4-6' })
})

test('a model of another family stages the family too, with an effort even when it reads like the current one', () => {
  const next = stage(NOW, {}, { kind: 'codex', model: 'gpt-5.5', effort: 'high' }, CATALOGS)
  assert.deepEqual(next, { kind: 'codex', model: 'gpt-5.5', effort: 'high' })
  assert.deepEqual(stage({ ...NOW, effort: 'high' }, {}, { kind: 'codex', model: 'gpt-5.5', effort: 'high' }, CATALOGS), { kind: 'codex', model: 'gpt-5.5', effort: 'high' })
  assert.deepEqual(stage(NOW, next, { kind: 'claude', model: 'claude-haiku-5-5' }, CATALOGS), { effort: 'high' }, 'back in the family, a picked effort the model takes stays')
})

test('staging nothing re-checks what is staged against what is in use now', () => {
  assert.deepEqual(stage({ ...NOW, model: 'claude-opus-5-5' }, { model: 'claude-opus-5-5', effort: 'low' }, {}, CATALOGS), { effort: 'low' })
})

test('/model and /effort typed as a message open their picker instead of going to the agent', () => {
  assert.equal(pickerFor('/model'), 'model')
  assert.equal(pickerFor('  /effort '), 'effort')
  assert.equal(pickerFor('/model sonnet'), 'model')
  assert.equal(pickerFor('/models'), null)
  assert.equal(pickerFor('/compact'), null)
  assert.equal(pickerFor('use /model to switch'), null)
})

// The agent's own family lists its models in the session; the bridge lists the other families' as it
// finds them on its machine (lib/catalogs.js): null when that family's CLI isn't there.
test('the pickers know the agent’s own models and the other families’ the bridge found', () => {
  const own = CATALOGS.claude
  assert.deepEqual(catalogsOf({ kind: 'claude', models: own, catalogs: { codex: CATALOGS.codex, antigravity: null, claude: [] } }), { claude: own, codex: CATALOGS.codex, antigravity: null })
  assert.deepEqual(catalogsOf({ kind: 'codex' }), { codex: [] })
  assert.deepEqual(catalogsOf({}), {})
})

test('a model of another family staged for the next message is a handoff to that family', () => {
  assert.equal(handoffTo(NOW, {}), null)
  assert.equal(handoffTo(NOW, { model: 'claude-opus-5-5', effort: 'low' }), null)
  assert.deepEqual(handoffTo(NOW, { kind: 'codex', model: 'gpt-5.5', effort: 'high' }), { kind: 'codex', model: 'gpt-5.5', effort: 'high' })
  assert.deepEqual(handoffTo(NOW, { kind: 'codex', model: 'gpt-5.5' }), { kind: 'codex', model: 'gpt-5.5' })
  assert.equal(handoffTo(NOW, { kind: 'claude', model: 'claude-opus-5-5' }), null)
})

test('each family is named once, in the picker’s order; Claude’s program is Claude Code', () => {
  assert.deepEqual(NAMES, { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' })
  assert.deepEqual(Object.keys(NAMES), ['claude', 'codex', 'antigravity'])
  assert.deepEqual(['claude', 'codex', 'antigravity', 'other'].map(productOf), ['Claude Code', 'Codex', 'Antigravity', 'other'])
})
