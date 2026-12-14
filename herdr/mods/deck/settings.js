// Deck settings: a dialog laid out like Herdr's Settings (sections on the left, grouped rows on
// the right). Sections: Appearance (theme mode & accent color), Agent entries (per machine), Chat
// (each agent kind's Interaction Mode) and Language.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { props, closeOverlay, shared, setShared, appHome, readTextFile, writeTextFile, notify, checking } from 'herdr'
import { palette, MONO, icon, iconButton, seg, tile, lang, accent, agentEntriesConfig, tr } from './ui.js'
import { pickAccent } from './nav.js'
import { LANGS } from './lib/i18n.js'
import { ACCENTS, DEFAULT_ACCENT, accentLabel, accentTone, parseAppearanceJson, patchAppearanceJson } from './lib/theme.js'
import { resolveMachineEntries } from './lib/entries.js'
import { MODES_KEY, STAY_KEY, CHAT_KINDS, readModes, withMode, withoutStays } from './lib/modes.js'
import { AgentEntriesSection } from './entries.js'

const SECTIONS = ['appearance', 'agents', 'chat', 'language']

/** Opens the dialog (from the left column's footer, or from NewMenu's Configure button). */
export const deckSettingsSpec = ({ section = 'appearance', machine = null } = {}) => ({
  mod: 'deck',
  kind: /** @type {'dialog'} */ ('dialog'),
  width: 820,
  height: 580,
  props: { part: 'settings', section, machine },
})

export class DeckSettings {
  constructor(cx, p = {}) {
    this.section = SECTIONS.includes(p.section) ? p.section : 'appearance'
    this.entries = new AgentEntriesSection(p.machine ?? null)
    this.appearance = 'system'
    this.settingsRaw = null
    if (!checking()) this.loadAppearance(cx)
  }

  close() {
    this.entries.close()
  }

  /** The close button. */
  dismiss() {
    closeOverlay(props().overlay)
  }

  settingsFile() {
    return `${appHome()}/settings.json`
  }

  loadAppearance(cx) {
    cx.spawn(async (cx) => {
      const raw = await readTextFile(this.settingsFile()).catch(() => null)
      this.settingsRaw = raw
      const parsed = parseAppearanceJson(raw)
      if (parsed) this.appearance = parsed
      cx.notify()
    })
  }

  /** Updates Herdr's settings.json `appearance` using compare-and-swap so external edits aren't clobbered. */
  pickAppearance(mode, cx) {
    if (checking()) return
    this.appearance = mode
    cx.notify()
    cx.spawn(async (cx) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await readTextFile(this.settingsFile()).catch(() => null)
        const next = patchAppearanceJson(raw, mode)
        if (next === null) {
          notify({ title: tr('settings.json has errors: fix it first'), level: 'error' })
          return
        }
        try {
          await writeTextFile(this.settingsFile(), next, raw)
          this.settingsRaw = next
          cx.notify()
          return
        } catch {
          // Concurrent write: re-read and retry.
        }
      }
      notify({ title: tr('Not saved to settings.json'), level: 'error' })
    })
  }

  row(t, title, about, control) {
    return h_flex().w_full().min_h(52).px(16).py(12).gap(12).items_center().flex_wrap()
      .child(v_flex().flex_grow(1).flex_basis(130).min_w(0).gap(3)
        .child(div().text_size(13.5).text_color(t.foreground).child(title))
        .child(div().text_size(12).line_height('17px').text_color(t.muted).child(about)))
      .when(control != null, (el) => el.child(div().flex_none().child(control)))
  }

  // A tile in the accent and language grids, the picked one outlined in the accent.
  tile(t, id, active) {
    return h_flex().id(id).flex_1().min_w(0).h(38).px(10).gap(8).items_center().rounded(8).border_1()
      .border_color(active ? t.accent : t.line2).bg(active ? t.accent + '24' : t.inset)
      .text_size(12).font_medium().text_color(active ? t.foreground : t.fg2).cursor_pointer()
      .when(!active, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
  }

  // Tiles four to a row below a hairline, the way the accent and language grids sit in their cards.
  grid(t, tiles) {
    const rows = []
    for (let i = 0; i < tiles.length; i += 4) rows.push(h_flex().w_full().gap(8).children(tiles.slice(i, i + 4)))
    return v_flex().w_full().px(16).pt(14).pb(16).gap(8).border_t(1).border_color(t.border).children(rows)
  }

  swatch(t, a, current, language) {
    const active = a.id === current.id
    const tone = accentTone(a, t.light)
    const name = accentLabel(a, language, t.light)
    return this.tile(t, `ds-accent-${a.id}`, active)
      .tooltip(`${name} · ${tone.hex}${a.isDefault ? ` (${tr('Default')})` : ''}`)
      .on_click(() => pickAccent(a.id))
      .child(h_flex().size(16).flex_none().items_center().justify_center().rounded_full().bg(tone.hex)
        .when(active, (el) => el.child(icon('check', 10).text_color(tone.fg))))
      .child(div().flex_1().min_w(0).truncate().child(name))
  }

  appearanceBody(t) {
    const current = accent()
    const tone = accentTone(current, t.light)
    const language = lang()
    const label = accentLabel(current, language, t.light)
    const modes = [
      { value: 'system', label: tr('System') },
      { value: 'light', label: tr('Light') },
      { value: 'dark', label: tr('Dark') },
    ]
    return v_flex().w_full()
      .child(div().px(2).pb(8).text_size(13).font_semibold().text_color(t.foreground).child(tr('Appearance')))
      .child(v_flex().w_full().rounded(11).border_1().border_color(t.border).bg(t.surface)
        .child(this.row(t, tr('Theme mode'), tr('Synced with Herdr Settings › Look › Appearance.'),
          seg(t, 'ds-mode', modes, this.appearance, (v, cx) => this.pickAppearance(v, cx), { h: 28, size: 11.5 })))
        .child(this.row(t, tr('Accent color'), tr('Highlights active tabs, buttons and focus borders.'),
          h_flex().h(24).px(9).gap(6).items_center().rounded_full().border_1().border_color(t.line2).bg(t.subtle)
            .font_family(MONO).text_size(11).font_medium().text_color(t.fg2)
            .child(div().size(8).rounded_full().bg(tone.hex))
            .child(label)
            .child(div().text_color(t.dim).child(current.isDefault ? tr('Default') : tone.hex))).border_t(1).border_color(t.border))
        .child(this.grid(t, ACCENTS.map((a) => this.swatch(t, a, current, language)))))
      .child(h_flex().px(2).pt(8).items_center().justify_between()
        .child(div().text_size(12).line_height('17px').text_color(t.muted).child(tr('Saved on this computer.')))
        .when(!current.isDefault, (el) => el.child(div().id('ds-accent-reset').font_family(MONO).text_size(11.5).font_medium()
          .text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.accent))
          .on_click(() => pickAccent(DEFAULT_ACCENT))
          .child(tr('Reset')))))
  }

  // One language in the grid, named in itself.
  langTile(t, l, current) {
    return this.tile(t, `ds-lang-${l.value}`, l.value === current)
      .on_click(() => setShared('deck.lang', l.value))
      .child(div().flex_1().min_w(0).truncate().child(l.label))
  }

  languageBody(t) {
    const current = lang()
    return v_flex().w_full()
      .child(div().px(2).pb(8).text_size(13).font_semibold().text_color(t.foreground).child(tr('Language')))
      .child(v_flex().w_full().rounded(11).border_1().border_color(t.border).bg(t.surface)
        .child(this.row(t, tr('Display language'), tr('The language the deck’s panels and dialogs use.')))
        .child(this.grid(t, LANGS.map((l) => this.langTile(t, l, current)))))
      .child(div().px(2).pt(8).text_size(12).line_height('17px').text_color(t.muted)
        .child(tr('Herdr’s own menus and dialogs follow Herdr, not this setting.')))
  }

  /** A kind's Interaction Mode: every part follows at once, and its running agents switch (modes.js). */
  pickMode(kind, mode) {
    if (checking()) return
    setShared(MODES_KEY, withMode(shared(MODES_KEY), kind, mode))
    // Machines and sessions that kept this kind in CLI Mode get another try.
    setShared(STAY_KEY, withoutStays(shared(STAY_KEY), kind))
  }

  chatBody(t) {
    const modes = readModes(shared(MODES_KEY))
    const entries = resolveMachineEntries(null, [], agentEntriesConfig())
    const choices = [{ value: 'cli', label: tr('CLI') }, { value: 'chat', label: tr('Chat') }]
    const rows = CHAT_KINDS.map((k, i) => {
      const e = entries.find((x) => x.key === k)
      return h_flex().w_full().min_h(52).px(16).py(12).gap(12).items_center()
        .when(i > 0, (el) => el.border_t(1).border_color(t.border))
        .child(tile(t, e, 22))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(13.5).text_color(t.foreground).child(e.defaultName))
          .child(div().text_size(12).line_height('17px').text_color(t.muted)
            .child(tr('How new and running agents of this kind are shown: their own terminal UI, or a chat pane.'))))
        .child(div().flex_none().child(seg(t, `ds-chat-${k}`, choices, modes[k], (v) => this.pickMode(k, v), { h: 28, size: 11.5 })))
    })
    return v_flex().w_full()
      .child(div().px(2).pb(8).text_size(13).font_semibold().text_color(t.foreground).child(tr('Interaction mode')))
      .child(v_flex().w_full().rounded(11).border_1().border_color(t.border).bg(t.surface).children(rows))
      .child(div().px(2).pt(10).text_size(12).line_height('19px').text_color(t.muted)
        .child(tr('Agents at rest switch at once. Working agents, and agents waiting on you, switch when their current turn ends. Chat needs Node 22 or newer on the agent’s machine; without it the agent stays in CLI. Custom entries always run as CLI.')))
  }

  render(cx) {
    const t = palette()
    const navItem = (id, glyph, title) => {
      const on = this.section === id
      return h_flex().id(`ds-${id}`).gap(10).px(10).py(7).items_center().rounded(7).cursor_pointer()
        .bg(on ? t.elevated : '#00000000').hover((s) => s.bg(on ? t.elevated : t.hover))
        .on_click((_e, cx) => { this.section = id; cx.notify() })
        .child(icon(glyph, 15).text_color(on ? t.accent : t.dim))
        .child(div().flex_1().text_size(13.5).text_color(on ? t.foreground : t.muted).child(title))
    }
    const nav = v_flex().w(190).flex_none().h_full().p(10).gap(2).border_r(1).border_color(t.border).bg(t.sidebar)
      .child(div().px(10).pt(6).pb(12).text_size(16).font_semibold().text_color(t.foreground).child(tr('Deck settings')))
      .child(navItem('appearance', 'palette', tr('Appearance')))
      .child(navItem('agents', 'cpu', tr('Agent entries')))
      .child(navItem('chat', 'chat', tr('Chat')))
      .child(navItem('language', 'globe', tr('Language')))
    const content = this.section === 'appearance'
      ? this.appearanceBody(t)
      : this.section === 'agents'
        ? this.entries.render(t, cx)
        : this.section === 'chat'
          ? this.chatBody(t)
          : this.languageBody(t)
    const body = div().flex_1().min_w(0).h_full().relative()
      .child(v_flex().id('ds-body-scroll').size_full().min_h(0).px(24).py(22).overflow_y_scrollbar().child(content))
      .child(div().absolute().top(10).right(10).child(iconButton(t, 'ds-close', 'x', tr('Close (Esc)'), () => this.dismiss())))
    return h_flex().id('deck-settings').size_full().min_h(0).bg(t.sheet).text_color(t.foreground).child(nav).child(body)
  }
}
