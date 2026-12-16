import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stage, pickerFor, catalogsOf, handoffTo, NAMES, productOf, PERM_LEVELS, permModes, levelOf, carriedMode, switchMode, carriedEffort, shortName, searchModels, favoriteModels, toggleFavorite } from '../mods/deck-chat/lib/models.js'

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

// Every family's permission modes come down to four levels, least first: ask, edit (edits without
// asking), auto, full. A family shows only the levels it has a mode for.
test('each family has its modes for the levels it has, least first', () => {
  assert.deepEqual(PERM_LEVELS, ['ask', 'edit', 'auto', 'full'])
  assert.deepEqual(permModes('claude'), [{ level: 'ask', mode: 'default' }, { level: 'edit', mode: 'acceptEdits' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'bypassPermissions' }])
  assert.deepEqual(permModes('codex'), [{ level: 'ask', mode: 'read-only' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'full-access' }])
  assert.deepEqual(permModes('antigravity'), [{ level: 'ask', mode: 'default' }, { level: 'edit', mode: 'accept-edits' }, { level: 'auto', mode: 'auto' }])
  assert.deepEqual(permModes('other'), [])
})

// agy's default mode asks as its settings say: with always-proceed, never. Then it is full access, and
// agy has no asking mode at all.
test('agy that always proceeds has full access in its default mode and no asking one', () => {
  assert.deepEqual(permModes('antigravity', { alwaysProceed: true }), [{ level: 'edit', mode: 'accept-edits' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'default' }])
  assert.equal(levelOf('antigravity', 'default', { alwaysProceed: true }), 'full')
  assert.equal(levelOf('antigravity', 'default'), 'ask')
  assert.equal(levelOf('claude', 'plan'), null, 'plan is no level')
  assert.equal(levelOf('codex', 'untrusted · read-only'), null, 'a Codex config that is none of its presets')
})

// A chat handed to another family keeps its level: the new family's mode of that level, else of the
// nearest level below it, so the new agent never does more than the old one did.
test('a handoff keeps the permission level, or takes the nearest level below it', () => {
  assert.equal(carriedMode('codex', 'read-only', 'claude'), 'default')
  assert.equal(carriedMode('codex', 'auto', 'claude'), 'auto')
  assert.equal(carriedMode('codex', 'full-access', 'claude'), 'bypassPermissions')
  assert.equal(carriedMode('claude', 'bypassPermissions', 'codex'), 'full-access')
  assert.equal(carriedMode('claude', 'acceptEdits', 'antigravity'), 'accept-edits')
  assert.equal(carriedMode('claude', 'acceptEdits', 'codex'), 'read-only', 'Codex has no edit level: ask')
  assert.equal(carriedMode('claude', 'bypassPermissions', 'antigravity'), 'auto', 'agy has no full level: auto')
})

test('full access goes over as full access to agy that always proceeds, and back', () => {
  const ap = { alwaysProceed: true }
  assert.equal(carriedMode('codex', 'full-access', 'antigravity', ap), 'default')
  assert.equal(carriedMode('antigravity', 'default', 'claude', ap), 'bypassPermissions')
  assert.equal(carriedMode('antigravity', 'default', 'codex', ap), 'full-access')
  assert.equal(carriedMode('antigravity', 'default', 'claude'), 'default', 'without always-proceed agy’s default asks')
  // agy that always proceeds can't ask: a chat that asked gets its least.
  assert.equal(carriedMode('codex', 'read-only', 'antigravity', ap), 'accept-edits')
})

test('a mode of no level (plan, or a Codex config) goes over as ask', () => {
  assert.equal(carriedMode('claude', 'plan', 'antigravity'), 'default')
  assert.equal(carriedMode('codex', 'untrusted · read-only', 'claude'), 'default')
  assert.equal(carriedMode('codex', undefined, 'claude'), 'default')
})

test('a mode picked for the new family wins over the carried one; one picked for another family doesn’t count', () => {
  assert.equal(switchMode('codex', 'read-only', 'claude', null), 'default')
  assert.equal(switchMode('codex', 'read-only', 'claude', { kind: 'claude', mode: 'auto' }), 'auto')
  assert.equal(switchMode('codex', 'read-only', 'claude', { kind: 'antigravity', mode: 'auto' }), 'default')
  assert.equal(switchMode('codex', 'read-only', 'claude', { kind: 'claude', mode: 'plan' }), 'default', 'plan is no level to pick')
})

// The model panel: a search over every family's models, favorites kept as `kind:id`, and the short name
// over the thinking levels.
const PANEL = {
  claude: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'high'] }],
  codex: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', efforts: ['low', 'xhigh'] }],
  antigravity: [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'xhigh'] },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'high'] },
  ],
}
test('the search finds models by every word of their name, id or family, in every family', () => {
  const ids = (q) => searchModels(PANEL, q).map((r) => `${r.kind}:${r.model.id}`)
  assert.deepEqual(ids('opus'), ['claude:claude-opus-5-5', 'antigravity:claude-opus-5-5'])
  assert.deepEqual(ids('opus antigravity'), ['antigravity:claude-opus-5-5'])
  assert.deepEqual(ids('Neon'), ['antigravity:gemini-4-neon'])
  assert.deepEqual(ids('astra 6.3'), ['codex:gpt-6.3-astra'])
  assert.deepEqual(ids('nothing'), [])
  assert.deepEqual(searchModels({ codex: null }, 'gpt'), [], 'a family not on the machine')
})

test('favorites are the starred models still listed, in the order they were starred; a star toggles', () => {
  assert.deepEqual(favoriteModels(PANEL, ['codex:gpt-6.3-astra', 'claude:gone', 'antigravity:gemini-4-neon']).map((r) => r.model.id), ['gpt-6.3-astra', 'gemini-4-neon'])
  assert.deepEqual(toggleFavorite(['a:1'], 'b:2'), ['a:1', 'b:2'])
  assert.deepEqual(toggleFavorite(['a:1', 'b:2'], 'a:1'), ['b:2'])
})

test('a model’s short name leaves its maker out', () => {
  assert.equal(shortName('Gemini 4 Neon'), '4 Neon')
  assert.equal(shortName('Claude Opus 5.5'), 'Opus 5.5')
  assert.equal(shortName('GPT-6.3-Astra'), '6.3-Astra')
  assert.equal(shortName('Orchestrator (Neon)'), 'Orchestrator (Neon)')
})

// A chat handed to another family keeps its reasoning effort: the new model's own level of that name,
// else its nearest one, so the chip always says what the new agent runs at.
test('a handoff carries the effort over, or the new model’s nearest level, the lower of two as near', () => {
  assert.equal(carriedEffort('xhigh', ['low', 'medium', 'high', 'xhigh']), 'xhigh')
  assert.equal(carriedEffort('xhigh', ['low', 'medium', 'high']), 'high')
  assert.equal(carriedEffort('max', ['low', 'medium', 'high']), 'high')
  assert.equal(carriedEffort('minimal', ['low', 'high']), 'low')
  assert.equal(carriedEffort('medium', ['low', 'high']), 'low')
  assert.equal(carriedEffort('high', []), null, 'a model that takes none gets none')
  assert.equal(carriedEffort(null, ['low', 'high']), null, 'nothing to carry')
  assert.equal(carriedEffort('persistent', ['low', 'high']), null, 'a level Deck can’t place')
})

test('the handoff takes the carried effort, unless one was picked for the new model', () => {
  const cats = { antigravity: [{ id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] }] }
  const cur = { kind: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' }
  assert.deepEqual(handoffTo(cur, { kind: 'antigravity', model: 'gemini-4-carbon' }, cats), { kind: 'antigravity', model: 'gemini-4-carbon', effort: 'high' })
  assert.deepEqual(handoffTo(cur, { kind: 'antigravity', model: 'gemini-4-carbon', effort: 'low' }, cats), { kind: 'antigravity', model: 'gemini-4-carbon', effort: 'low' })
})
