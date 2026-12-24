// The model chip beside the input box and the panel it opens, as in the prototype: a rail of the agent
// families (favorites first, "+" to add an agent at the bottom), the shown family's models under a
// search over every family's, and the thinking levels of the model under the pointer.
// A pick is only staged (lib/models.js): the next message takes
// it to the bridge, which switches before handing that message to the CLI. The chip shows it as it shows
// a value in use. A model of another family is a handoff instead (pane.js), which carries the effort in
// use over, or the new model's nearest level.
import { div, svg, image } from 'gpui-kit'
import { h_flex, v_flex, Popover, Input } from 'gpui-base'
import { openOverlay } from 'herdr'
import { tr, MONO, icon, Field, load, save } from './ui.js'
import { FAMILIES, NAMES, stage, effortsOf, catalogsOf, handoffTo, carriedEffort, shortName, searchModels, favoriteModels, favoriteKey, toggleFavorite } from './lib/models.js'

/** The families on the rail, in its order. */
const RAIL = ['codex', 'claude', 'antigravity']
/** The person's starred models, `kind:id`, kept for every chat. */
const FAVORITES = 'deck-chat.favorites'
const BODY = 240
const ROW = 26
/** The panel's key context: ⌘1…⌘9 pick its rows there, over Herdr's own ⌘1…⌘9 (a tab each elsewhere). */
const KEYS = 'DeckChatModels'
const rowAction = (n) => `deck-chat.model-row-${n}`

/** Binds ⌘1…⌘9 to the panel's row actions each time it opens: Herdr's keymap can lose them (composer.js). */
function bindRowKeys(cx) {
  cx.bind_keys(Array.from({ length: 9 }, (_, i) => ({ keystroke: `cmd-${i + 1}`, action: rowAction(i + 1), context: KEYS })))
}

/** What the agent uses now, as the bridge reports it in the session. */
const current = (session) => ({ kind: session.kind, model: session.model, effort: session.effort })

/** A thinking level as the panel and the chip name it. */
function levelName(level) {
  if (level === 'none') return tr('None')
  if (level === 'minimal') return tr('Minimal')
  if (level === 'low') return tr('Low')
  if (level === 'medium') return tr('Medium')
  if (level === 'high') return tr('High')
  if (level === 'xhigh') return tr('Extra')
  if (level === 'max') return tr('Max')
  if (level === 'ultra') return tr('Ultra')
  return level
}

export class ModelPicker {
  /** onClose(): the panel closed after a pick, so the input box can take the keyboard back. */
  constructor({ onClose } = {}) {
    this.onClose = onClose
    /** What is staged for the next message: { kind?, model?, effort? }. */
    this.next = {}
    this.open = false
    /** What the list shows: a family's kind, 'fav', or null for the next model's family. */
    this.view = null
    /** The row under the pointer, `kind:id`, whose levels the right column shows. */
    this.hover = null
    this.favorites = load(FAVORITES, [])
    this.search = new Field('Search models…').on('change', (_e, cx) => {
      this.hover = null
      cx.notify()
    })
  }

  /** Opens the panel, as `/model` and `/effort` do: the next model's family, an empty search. */
  show(cx) {
    if (cx) bindRowKeys(cx)
    this.open = true
    this.view = null
    this.hover = null
    this.search.set_value('')
    this.search.focus()
  }

  close() {
    this.open = false
    this.onClose?.()
  }

  /** The effort the next message runs at on `model` of `kind`: the one picked, else the one in use (on
   * another model, carried over: it, or the model's nearest level). */
  effortFor(session, kind, model) {
    if (this.next.effort) return this.next.effort
    if (kind === session.kind && model === session.model) return session.effort ?? null
    return carriedEffort(session.effort, effortsOf(catalogsOf(session), kind, model))
  }

  /** Keeps the search field's placeholder in the deck's language; the pane calls it as it renders. */
  sync(cx) {
    this.search.sync(cx)
  }

  /**
   * What goes with the next message to the bridge: the staged { model?, effort? } of this family; a new
   * model takes the effort in use, or its nearest level. It stays staged until the session says the agent
   * uses it, so the chip doesn't fall back to the old model while the bridge switches.
   */
  staged(session) {
    const { kind, model, effort } = stage(current(session), this.next, {}, catalogsOf(session))
    if (kind) return {}
    if (session.unresolvedModel && this.confirmed === session.unresolvedModel) {
      const id = model ?? session.model
      const level = this.effortFor(session, session.kind, id)
      return { model: id, ...(level ? { effort: level } : {}) }
    }
    const carried = model ? this.effortFor(session, session.kind, model) : null
    const e = effort ?? (carried && carried !== session.effort ? carried : null)
    return { ...(model ? { model } : {}), ...(e ? { effort: e } : {}) }
  }

  /** The family the next message hands the chat to, with its model and effort ({ kind, model, effort? }),
   * or null when it stays in this one. */
  handoff(session) {
    if (!session.kind) return null
    const cats = catalogsOf(session)
    return handoffTo(current(session), stage(current(session), this.next, {}, cats), cats)
  }

  pick(session, p, cx) {
    this.confirmed = session.unresolvedModel
    this.next = stage(current(session), { ...this.next, effort: undefined }, p, catalogsOf(session))
    if (!this.next.effort) delete this.next.effort
    this.close()
    cx.notify()
  }

  needsPick(session) {
    return Boolean(session.unsentModelMessage || (session.unresolvedModel && this.confirmed !== session.unresolvedModel))
  }

  warning(t, s, send) {
    if (!this.needsPick(s) || !s.unresolvedModel || s.modelPending) return []
    const name = (id, effort) => [s.models?.find((m) => m.id === id)?.name ?? id, effort && levelName(effort)].filter(Boolean).join(' · ')
    const current = name(s.model, s.effort)
    const id = s.unsentModelMessage
    const selected = this.confirmed === s.unresolvedModel ? this.staged(s) : {}
    const model = selected.model ?? s.model
    const effort = selected.model ? selected.effort : s.effort
    const action = (key, text, run) => h_flex().id(`chat-model-${key}`).h(24).px(8).rounded(6).items_center()
      .text_color(t.fg2).bg(t.raised).cursor_pointer().hover((el) => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { run(cx); cx.notify() }).child(text)
    return [v_flex().w_full().max_w(780).mx_auto().flex_none().px(16).py(6).gap(5).text_size(12)
      .child(div().text_color(t.warn).child(tr('Couldn’t apply {requested}. Current model is {current}.', { requested: s.unresolvedModel, current })))
      .child(h_flex().flex_wrap().gap(6).items_center()
        .child(action('choose', tr('Choose model'), (cx) => this.show(cx)))
        .when(Boolean(model), (el) => el.child(id
          ? action('retry', tr('Send unsent message with {model}', { model: name(model, effort) }), () => send({ type: 'resolve_model', id, model, effort }))
          : action('accept', tr('Use current model'), (cx) => this.pick(s, { kind: s.kind, model, effort }, cx))))
        .when(Boolean(id), (el) => el.child(action('discard', tr('Discard unsent message'), () => send({ type: 'resolve_model', id, discard: true })))))]
  }

  /**
   * The chip for the input box's bar. session: the chat's session (kind, model, effort, models,
   * catalogs, catalogErrors); programs: how Herdr shows each family's program (its tile), by kind;
   * machine: the agent's (null: this computer); onRetry(kind): ask the bridge to probe a failed
   * family again.
   */
  render(t, session, programs = {}, machine = null, onRetry = null) {
    if (!session.kind) return []
    if (!session.unresolvedModel) this.confirmed = null
    else if (this.confirmed !== session.unresolvedModel) this.next = {}
    const cats = session.unsentModelMessage ? { [session.kind]: session.models } : catalogsOf(session)
    const cur = current(session)
    this.next = stage(cur, this.next, {}, cats)
    const kind = this.next.kind ?? cur.kind
    const model = this.next.model ?? cur.model
    const effort = this.effortFor(session, kind, model)
    const family = FAMILIES.find((f) => f.kind === kind) ?? { kind, name: NAMES[kind] ?? kind }
    const name = cats[kind]?.find((m) => m.id === model)?.name ?? model ?? family.name
    const tip = kind !== cur.kind ? tr('Switches to {agent} when you send.', { agent: family.name }) : tr('Model and thinking level')
    const chip = h_flex().id('chat-model').h(22).min_w(0).px(6).gap(5).flex_none().items_center().rounded(6)
      .text_size(11.5).text_color(t.fg2)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .child(tile(t, family, programs[kind], 13))
      .child(div().min_w(0).truncate().child(effort ? `${name} · ${levelName(effort)}` : name))
      .child(icon('chevron-down', 10).text_color(t.dim))
    return [Popover.new('chat-model-pop').anchor('bottom_left').open(this.open)
      .on_open_change((open, cx) => {
        if (open) this.show(cx)
        else if (this.open) this.close()
        cx.notify()
      })
      .trigger(chip)
      .content(this.panel(t, session, cats, programs, machine, { kind, model, effort }, onRetry))]
  }

  /** The rows the list shows: the search's over every family, the favorites, or the shown family's. */
  rows(cats, view) {
    const q = this.search.value().trim()
    if (q) return searchModels(cats, q)
    if (view === 'fav') return favoriteModels(cats, this.favorites)
    return (cats[view] ?? []).map((model) => ({ kind: view, model }))
  }

  panel(t, session, cats, programs, machine, shown, onRetry = null) {
    const cur = current(session)
    const view = this.view ?? shown.kind
    const query = this.search.value().trim()
    const rows = this.rows(cats, view)
    const keyOf = (r) => favoriteKey(r.kind, r.model.id)
    const isShown = (r) => r.kind === shown.kind && r.model.id === shown.model
    const focus = rows.find((r) => keyOf(r) === this.hover) ?? rows.find(isShown) ?? rows[0] ?? null
    // The level the focused model would run at: the one staged for it, else the one in use carried over.
    const focusLevel = focus ? (isShown(focus) ? shown.effort : carriedEffort(cur.effort, focus.model.efforts)) : null
    const mixed = Boolean(query) || view === 'fav'
    const main = rows.filter((r) => mixed || !r.model.more)
    const more = mixed ? [] : rows.filter((r) => r.model.more)

    const railButton = (id, on, tip, content, click) => h_flex().w(38).h(28).flex_none().items_center()
      .child(div().w(5))
      .child(h_flex().id(id).size(28).items_center().justify_center().rounded(6)
        .text_color(on ? t.foreground : t.fg2).bg(on ? t.selected : '#00000000')
        .cursor_pointer().hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
        .tooltip(tip)
        .on_click((_e, cx) => click(cx))
        .child(content))
      .child(div().w(2).h(16).rounded(1).bg(on ? t.accent : '#00000000'))
    const showView = (v) => (cx) => {
      this.view = v
      this.hover = null
      this.search.set_value('')
      cx.notify()
    }
    const rail = v_flex().w(38).h_full().flex_none().py(5).gap(3).border_r_1().border_color(t.border)
      .child(railButton('chat-rail-fav', view === 'fav' && !query, tr('Favorites'), icon('star', 15), showView('fav')))
      .child(h_flex().w(38).justify_center().child(div().w(20).h(1).my(2).bg(t.border)))
      .children(RAIL.filter((k) => !session.unsentModelMessage || k === session.kind).map((k) => {
        const f = FAMILIES.find((x) => x.kind === k) ?? { kind: k, name: k }
        return railButton(`chat-rail-${k}`, view === k && !query, f.name, tile(t, f, programs[k], 16), showView(k))
      }))
      .child(div().flex_1())
      .child(railButton('chat-rail-add', false, tr('Add an agent'), icon('plus', 14).text_color(t.dim), (cx) => {
        // Deck's settings dialog, on its Agents section (herdr/mods/deck/settings.js deckSettingsSpec).
        this.close()
        openOverlay({ mod: 'deck', kind: 'dialog', width: 820, height: 580, props: { part: 'settings', section: 'agents', machine } })
        cx.notify()
      }))

    const row = (r, i) => {
      const k = keyOf(r)
      const on = isShown(r)
      const pointed = focus && keyOf(focus) === k
      const starred = this.favorites.includes(k)
      const f = FAMILIES.find((x) => x.kind === r.kind) ?? { kind: r.kind, name: r.kind }
      return h_flex().id(`chat-model-${r.kind}-${r.model.id}`).w_full().h(ROW).flex_none().px(6).gap(7).items_center().rounded(6)
        .text_size(12.5).text_color(on || pointed ? t.foreground : t.fg2).bg(pointed ? t.hover : '#00000000')
        .cursor_pointer()
        .on_hover((over, cx) => {
          if (over && this.hover !== k) {
            this.hover = k
            cx.notify()
          }
        })
        .on_click((_e, cx) => this.pick(session, { kind: r.kind, model: r.model.id }, cx))
        .child(tile(t, f, programs[r.kind], 13))
        .child(div().min_w(0).truncate().child(r.model.name))
        .when(on, (el) => el.child(icon('check', 12).text_color(t.fg2)))
        .when(!on && r.kind === cur.kind && r.model.id === cur.model, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(tr('current'))))
        .child(div().flex_1())
        .when(starred || pointed, (el) => el.child(h_flex().id(`chat-star-${r.kind}-${r.model.id}`).size(18).flex_none().items_center().justify_center().rounded(4)
          .text_color(starred ? t.warn : t.dim).hover((s) => s.bg(t.raised).text_color(starred ? t.warn : t.foreground))
          .tooltip(starred ? tr('Remove from favorites') : tr('Add to favorites'))
          .on_mouse_down('left', (_e, cx) => {
            cx.stop_propagation()
            this.favorites = toggleFavorite(this.favorites, k)
            save(FAVORITES, this.favorites)
            cx.notify()
          })
          .child(icon(starred ? 'star-fill' : 'star', 11))))
        .when(i < 9, (el) => el.child(div().flex_none().px(5).py(2).rounded(4).bg(t.raised).font_family(MONO).text_size(10).text_color(t.dim).child(`⌘${i + 1}`)))
    }
    const problem = !query && view !== 'fav' ? session.catalogErrors?.[view] ?? null : null
    // An empty list says why: nothing found, no favorites yet, or the family's CLI still answering, missing, or failed.
    const why = query ? tr('No models match your search.')
      : view === 'fav' ? tr('Star a model to keep it here.')
        : cats[view] === undefined ? tr('Looking for its models…')
          : cats[view] === null ? tr('Not installed on {machine}.', { machine: machine ?? tr('this computer') })
            : problem ?? tr('No models listed yet.')
    const list = v_flex().flex_1().min_w(0).h_full().border_r_1().border_color(t.border)
      .child(h_flex().h(32).flex_none().px(10).gap(7).items_center().border_b_1().border_color(t.border)
        .child(icon('search', 13).text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().child(Input.new(this.search.state()).h_full().text_size(12.5).text_color(t.foreground)))
        .when(Boolean(query), (el) => el.child(h_flex().id('chat-search-clear').size(18).flex_none().items_center().justify_center().rounded(4)
          .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(tr('Clear'))
          .on_click((_e, cx) => {
            this.search.set_value('')
            this.hover = null
            cx.notify()
          })
          .child(icon('x', 11)))))
      .child(v_flex().id('chat-model-rows').w_full().flex_1().min_h(0).overflow_y_scroll().p(4)
        .on_hover((over, cx) => {
          if (!over && this.hover) {
            this.hover = null
            cx.notify()
          }
        })
        .children(main.map(row))
        .when(more.length > 0, (el) => el.child(h_flex().h(22).flex_none().px(6).items_end().pb(3).font_family(MONO).text_size(9.5).font_semibold().text_color(t.muted)
          .child(tr('More models').toUpperCase())))
        .children(more.map((r, i) => row(r, main.length + i)))
        .when(!rows.length, (el) => el.child(v_flex().w_full().p(8).gap(8).items_start()
          .child(div().w_full().text_size(11.5).text_color(problem ? t.warn : t.dim).child(why))
          .when(Boolean(problem && onRetry), (el) => el.child(h_flex().id('chat-catalog-retry').h(24).px(8).rounded(6).items_center()
            .text_size(11.5).text_color(t.fg2).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { onRetry(view); cx.notify() })
            .child(tr('Retry')))))))

    const levels = v_flex().w(156).h_full().flex_none()
      .child(h_flex().h(32).flex_none().px(10).gap(6).items_center().justify_between().border_b_1().border_color(t.border).text_size(11.5).text_color(t.dim)
        .child(div().flex_none().child(tr('Thinking Level')))
        .child(div().min_w(0).truncate().child(focus ? shortName(focus.model.name) : '')))
      .child(v_flex().w_full().pt(4).px(4)
        .when(Boolean(focus && !focus.model.efforts.length), (el) => el.child(div().p(6).text_size(11.5).text_color(t.dim).child(tr('This model takes no thinking level.'))))
        .children((focus?.model.efforts ?? []).map((e) => h_flex().id(`chat-level-${e}`).w_full().h(ROW).flex_none().px(6).items_center().rounded(6)
          .text_size(12.5).text_color(e === focusLevel ? t.foreground : t.fg2)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.pick(session, { kind: focus.kind, model: focus.model.id, effort: e }, cx))
          .child(div().flex_1().child(levelName(e)))
          .when(e === focusLevel, (el) => el.child(icon('check', 12))))))

    let root = v_flex().w(440).mb(6).bg(t.popover).border_1().border_color(t.line2).rounded(10).shadow_lg().overflow_hidden()
      // ⌘1…⌘9 pick the list's rows while the panel has the keyboard (the search field has it when it opens).
      .key_context(KEYS)
      .child(h_flex().w_full().h(BODY).flex_none().child(rail).child(list).child(levels))
    for (let n = 1; n <= 9; n++) {
      const r = rows[n - 1]
      if (r) root = root.on_action(rowAction(n), (_e, cx) => this.pick(session, { kind: r.kind, model: r.model.id }, cx))
    }
    return root
  }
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
