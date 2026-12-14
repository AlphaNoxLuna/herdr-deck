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

/** What the next message hands the chat to, when a model of another family is staged: { kind, model,
 * effort? }; null when it stays in the family. */
export function handoffTo(cur, next) {
  if (!next?.kind || next.kind === cur.kind || !next.model) return null
  return { kind: next.kind, model: next.model, ...(next.effort ? { effort: next.effort } : {}) }
}
