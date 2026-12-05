// Deck: a three-column layout. Spaces and agents on the left, the tab's terminals in the middle,
// Files / Git / Agent on the right. One mod; the layout says which part each block shows.
import { View, div } from 'gpui-kit'
import { props } from 'herdr'
import { Bar } from './bar.js'
import { Agents } from './agents.js'
import { Tabs } from './tabs.js'
import { PaneHead } from './pane.js'
import { PanelTabs } from './rtabs.js'
import { Files } from './files.js'
import { Git } from './git.js'
import { Agent } from './agent.js'
import { Menu } from './menu.js'
import { Spaces, Foot } from './side.js'

const PARTS = { bar: Bar, spaces: Spaces, foot: Foot, agents: Agents, tabs: Tabs, pane: PaneHead, rtabs: PanelTabs, files: Files, git: Git, agent: Agent }

export default class Deck extends View {
  init(_props, cx) {
    const p = props() ?? {}
    const Part = p.menu ? Menu : PARTS[p.part]
    this.part = Part ? new Part(cx, p) : null
  }

  render(cx) {
    return this.part ? this.part.render(cx) : div()
  }

  async close(cx) {
    await this.part?.close?.(cx)
  }
}
