// What the model and effort pickers know and decide, apart from how they look (models.js draws them).
//
// Each agent family's CLI lists its own models (the adapters turn that list into this shape):
//   { id, name, about?, efforts: string[], more? }
//   id: what the CLI is told to switch to; efforts: the levels the model takes ([] for none);
//   more: an older or extra model the CLI lists after its main ones.
// `catalogs` holds them by family: { [kind]: Model[] }.
//
// A pick is only staged: it goes with the next message, and the bridge applies it before handing that
// message to the CLI. `cur` is what the agent uses now, { kind, model, effort }; `next` what is staged.

/** The agent families, in the order the model picker lists them (Deck's kinds, as `kindOf` names them). */
export const FAMILIES = [
  { kind: 'claude', name: 'Claude' },
  { kind: 'codex', name: 'Codex' },
  { kind: 'antigravity', name: 'Antigravity' },
]

/** Each family's name by kind, for the words that name its agents. */
export const NAMES = Object.fromEntries(FAMILIES.map((f) => [f.kind, f.name]))
/** Family `kind`'s program, as Deck names it: Claude's is Claude Code. */
export const productOf = (kind) => (kind === 'claude' ? 'Claude Code' : NAMES[kind] ?? kind)

/** The levels `model` of family `kind` takes; [] when it takes none or isn't listed. */
export function effortsOf(catalogs, kind, model) {
  return catalogs?.[kind]?.find((m) => m.id === model)?.efforts ?? []
}

/**
 * `next` with `pick` ({ kind?, model?, effort? }) staged on top. A value equal to the one in use isn't
 * staged, so picking the old value again takes the change back; an effort the next model doesn't take
 * is dropped.
 */
export function stage(cur, next, pick, catalogs) {
  const n = { ...next, ...pick }
  const kind = n.kind ?? cur.kind
  if (n.model === cur.model && kind === cur.kind) delete n.model
  if (n.kind === cur.kind) delete n.kind
  if (n.effort === cur.effort && !n.kind) delete n.effort
  if (n.effort && !effortsOf(catalogs, kind, n.model ?? cur.model).includes(n.effort)) delete n.effort
  return n
}

/** The picker a typed `/model` or `/effort` opens in place of sending it to the agent; null for other text. */
export function pickerFor(text) {
  return /^\/(model|effort)(\s|$)/.exec(String(text).trim())?.[1] ?? null
}

/**
 * The models the pickers know, by family: the agent's own from its session, the other families' as the
 * bridge found them on its machine (session `catalogs`, lib/catalogs.js: null where that CLI isn't).
 */
export function catalogsOf(session) {
  if (!session?.kind) return {}
  return { ...(session.catalogs ?? {}), [session.kind]: session.models ?? [] }
}

/** Every level a family names, least first, to find the new model's level nearest the old one. */
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

/**
 * The effort a chat handed to another family carries over to a model that takes `levels`: `effort`
 * when the model takes it, else the model's nearest level (the lower of two as near); null when the
 * model takes none, or there is none to carry.
 */
export function carriedEffort(effort, levels) {
  if (!effort || !levels?.length) return null
  if (levels.includes(effort)) return effort
  const at = EFFORT_ORDER.indexOf(effort)
  if (at < 0) return null
  let best = null
  for (const level of levels) {
    const i = EFFORT_ORDER.indexOf(level)
    if (i < 0) continue
    const far = Math.abs(i - at)
    if (!best || far < best.far || (far === best.far && i < best.i)) best = { level, far, i }
  }
  return best?.level ?? null
}

/** What the next message hands the chat to, when a model of another family is staged: { kind, model,
 * effort? }, with the effort picked for it, else the one in use carried over (catalogs: by family, as
 * catalogsOf gives them); null when it stays in the family. */
export function handoffTo(cur, next, catalogs) {
  if (!next?.kind || next.kind === cur.kind || !next.model) return null
  const effort = next.effort ?? carriedEffort(cur.effort, effortsOf(catalogs, next.kind, next.model))
  return { kind: next.kind, model: next.model, ...(effort ? { effort } : {}) }
}

/** The levels every family's permission modes come down to, least first (as Orca has them): what the
 * agent may do without asking. ask: nothing; edit: edit files; auto: what it judges safe; full: anything. */
export const PERM_LEVELS = ['ask', 'edit', 'auto', 'full']

/**
 * Family `kind`'s mode for each level it has one for, least first: [{ level, mode }]. Antigravity's
 * default mode asks as its settings say: with always-proceed (`alwaysProceed`, its settings on the
 * agent's machine) never, so then it is full access and agy has no asking mode.
 */
export function permModes(kind, { alwaysProceed = false } = {}) {
  if (kind === 'claude') return [{ level: 'ask', mode: 'default' }, { level: 'edit', mode: 'acceptEdits' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'bypassPermissions' }]
  if (kind === 'codex') return [{ level: 'ask', mode: 'read-only' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'full-access' }]
  if (kind === 'antigravity') {
    return alwaysProceed
      ? [{ level: 'edit', mode: 'accept-edits' }, { level: 'auto', mode: 'auto' }, { level: 'full', mode: 'default' }]
      : [{ level: 'ask', mode: 'default' }, { level: 'edit', mode: 'accept-edits' }, { level: 'auto', mode: 'auto' }]
  }
  return []
}

/** The level family `kind`'s `mode` is; null for a mode of none (plan, or a Codex config that is none of its presets). */
export const levelOf = (kind, mode, opts) => permModes(kind, opts).find((m) => m.mode === mode)?.level ?? null

/**
 * The mode a chat handed from family `kind`, in `mode`, to family `to` starts its new agent in: `to`'s
 * mode of the same level, else of the nearest level below it, so the new agent never does more than the
 * old one did; a mode of no level goes over as ask. Only a family with nothing that low (agy that always
 * proceeds can't ask) gives its least.
 */
export function carriedMode(kind, mode, to, opts) {
  const at = PERM_LEVELS.indexOf(levelOf(kind, mode, opts) ?? 'ask')
  const modes = permModes(to, opts)
  return [...modes].reverse().find((m) => PERM_LEVELS.indexOf(m.level) <= at)?.mode ?? modes[0]?.mode
}

/** The mode the new agent of family `to` starts in: the one `picked` for it ({ kind, mode }, in the
 * permission control while the switch was staged), else the current one carried over. */
export function switchMode(kind, mode, to, picked, opts) {
  if (picked?.kind === to && permModes(to, opts).some((m) => m.mode === picked.mode)) return picked.mode
  return carriedMode(kind, mode, to, opts)
}

/** A model's name without its maker's, over its thinking levels: "4 Neon" for Gemini 4 Neon. */
export const shortName = (name) => String(name ?? '').replace(/^(Gemini|Claude|GPT-)\s*/, '')

/** Every family's models in the order the model panel's rail lists the families: [{ kind, model }]. */
const listed = (catalogs) => FAMILIES.flatMap((f) => (catalogs?.[f.kind] ?? []).map((model) => ({ kind: f.kind, model })))

/** The models whose name, id or family name has every word of `query` (case aside): [{ kind, model }]. */
export function searchModels(catalogs, query, limit = 40) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  return listed(catalogs).filter(({ kind, model }) => {
    const hay = `${model.name} ${model.id} ${NAMES[kind] ?? kind}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  }).slice(0, limit)
}

/** A starred model's key in the person's favorites. */
export const favoriteKey = (kind, id) => `${kind}:${id}`

/** The starred models (`keys`) still listed, in the order they were starred: [{ kind, model }]. */
export function favoriteModels(catalogs, keys) {
  const all = listed(catalogs)
  return (keys ?? []).map((k) => all.find((r) => favoriteKey(r.kind, r.model.id) === k)).filter(Boolean)
}

/** The favorites with `key` starred, or unstarred when it was. */
export const toggleFavorite = (keys, key) => ((keys ?? []).includes(key) ? keys.filter((k) => k !== key) : [...(keys ?? []), key])
