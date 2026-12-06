// Deck settings: a dialog laid out like Herdr's Settings (sections on the left, grouped rows on
// the right). Its one setting: the language the deck's panels use.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { props, closeOverlay, setShared } from 'herdr'
import { palette, icon, iconButton, seg, lang, tr } from './ui.js'
import { LANGS } from './lib/i18n.js'

/** Opens the dialog (from the left column's footer). */
export const deckSettingsSpec = () => ({ mod: 'deck', kind: 'dialog', width: 720, height: 460, props: { part: 'settings' } })

export class DeckSettings {
  /** The close button. (close() would be the teardown hook main.js calls once the overlay is gone.) */
  dismiss() {
    closeOverlay(props().overlay)
  }

  row(t, title, about, control) {
    return h_flex().w_full().min_h(52).px(16).py(12).gap(12).items_center().flex_wrap()
      .child(v_flex().flex_grow(1).flex_basis(130).min_w(0).gap(3)
        .child(div().text_size(13.5).text_color(t.foreground).child(title))
        .child(div().text_size(12).line_height('17px').text_color(t.muted).child(about)))
      .child(div().flex_none().child(control))
  }

  render() {
    const t = palette()
    const nav = v_flex().w(190).flex_none().h_full().p(10).gap(2).border_r(1).border_color(t.border).bg(t.panel2)
      .child(div().px(10).pt(6).pb(12).text_size(16).font_semibold().text_color(t.foreground).child(tr('Deck settings')))
      .child(h_flex().id('ds-language').gap(10).px(10).py(7).items_center().rounded(7).bg(t.raised)
        .child(icon('globe', 15).text_color(t.accent))
        .child(div().flex_1().text_size(13.5).text_color(t.foreground).child(tr('Language'))))
    const body = v_flex().flex_1().min_w(0).h_full().px(24).py(22).relative()
      .child(div().absolute().top(10).right(10).child(iconButton(t, 'ds-close', 'x', tr('Close (Esc)'), () => this.dismiss())))
      .child(div().px(2).pb(8).text_size(13).font_semibold().text_color(t.foreground).child(tr('Language')))
      .child(v_flex().w_full().rounded(11).border_1().border_color(t.border).bg(t.surface)
        .child(this.row(t, tr('Display language'), tr('The language the deck’s panels and dialogs use.'),
          seg(t, 'ds-lang', LANGS, lang(), (v) => setShared('deck.lang', v), { h: 28, size: 12 }))))
      .child(div().px(2).pt(8).text_size(12).line_height('17px').text_color(t.muted)
        .child(tr('Herdr’s own menus and dialogs follow Herdr, not this setting.')))
    return h_flex().id('deck-settings').size_full().min_h(0).bg(t.popover).text_color(t.foreground).child(nav).child(body)
  }
}
