import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// Intercept Herdr/GPUI runtime imports so the real Deck views run under Node.
const RUNTIME_KEY = '__herdrFilesNavTestRuntime'
const ls = new Map()
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
}

const herdrState = {
  shared: {},
  spaces: [],
  panes: [],
  focused: null,
  agents: [],
  machines: [{ name: null, layout: 'ready' }],
  layout: { id: 'root', children: [{ id: 'deck-right', hidden: false }, { id: 'deck-panel', active: 'deck-files' }] },
  settings: { zoom: 1, dark: true },
  theme: {
    background: '#111111', surface: '#181818', canvas: '#0d0d0d', chrome: '#141414',
    popover: '#1e1e1e', raised: '#222222', hover: '#2a2a2a', selected: '#303030',
    border: '#2f2f2f', input: '#3a3a3a', foreground: '#eeeeee', muted: '#999999',
    dim: '#666666', accent: '#c8f25a', accent_foreground: '#111111',
    working: '#c8f25a', blocked: '#f2845a', done: '#8fd16a', idle: '#666666',
    ansi1: '#ff7b72', ansi2: '#8fd16a', ansi3: '#e9d35b', ansi7: '#cccccc',
  },
  home: '/Users/me',
  window: { platform: 'macos', titlebar: 'none', buttons: false, maximized: false, fullscreen: false, active: true, visible: true },
  checking: false,
}

class StubEl {
  constructor(tag) {
    this.tag = tag
    this._id = null
    this._children = []
    this._handlers = {}
  }
  id(v) { this._id = v; return this }
  child(c) { if (c !== null && c !== undefined && c !== false) this._children.push(c); return this }
  children(arr) { for (const c of arr ?? []) this.child(c); return this }
  when(cond, fn) { if (cond) fn(this); return this }
  on_click(fn) { this._handlers.click = fn; return this }
  on_mouse_down(btn, fn) { this._handlers[`mouse_down:${btn}`] = fn; return this }
  on_mouse_up(btn, fn) { this._handlers[`mouse_up:${btn}`] = fn; return this }
  on_mouse_move(fn) { this._handlers.mouse_move = fn; return this }
  on_window_mouse_move(fn) { this._handlers.window_mouse_move = fn; return this }
  on_window_mouse_up(btn, fn) { this._handlers[`window_mouse_up:${btn}`] = fn; return this }
  on_size_change(fn) { this._handlers.size_change = fn; return this }
  on_hover(fn) { this._handlers.hover = fn; return this }
  on_key_down(fn) { this._handlers.key_down = fn; return this }
}

const makeEl = (tag) => {
  const el = new StubEl(tag)
  const proxy = new Proxy(el, {
    get(target, prop) {
      if (prop in target) return target[prop]
      return () => proxy
    },
  })
  return proxy
}

class StubTextState {
  constructor(opts = {}) { this._val = opts.value ?? '' }
  on() { return this }
  value() { return this._val }
  set_value(v) { this._val = String(v ?? '') }
  focus() {}
  blur() {}
  set_selected_range() {}
  set_auto_grow() {}
  release() {}
}

globalThis[RUNTIME_KEY] = {
  herdr: {
    shared: (k) => herdrState.shared[k],
    setShared: (k, v) => { herdrState.shared[k] = v; return null },
    spaces: () => herdrState.spaces,
    panes: () => herdrState.panes,
    terminals: () => herdrState.terminals ?? [],
    keys: () => [],
    knownAgents: async () => [],
    focused: () => herdrState.focused,
    agents: () => herdrState.agents,
    machines: () => herdrState.machines,
    layout: () => herdrState.layout,
    settings: () => herdrState.settings,
    theme: () => herdrState.theme,
    home: () => herdrState.home,
    appHome: () => '/tmp/herdr-test',
    window: () => herdrState.window,
    checking: () => herdrState.checking,
    props: () => ({ part: 'files' }),
    run: (name, args) => { if (name === 'tab.new') herdrState.newTab = args },
    openOverlay: (spec) => { herdrState.overlay = spec; return 'ov-1' },
    closeOverlay: () => null,
    notify: () => 'n-1',
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '{}', stderr: '' }),
    readTextFile: async () => null,
    watchFolder: () => {
      let resolve
      const p = new Promise((r) => { resolve = r })
      p.cancel = () => resolve([])
      return p
    },
  },
  gpui: {
    View: class View {},
    div: () => makeEl('div'),
    svg: () => makeEl('svg'),
    image: () => makeEl('image'),
    h_flex: () => makeEl('h_flex'),
    v_flex: () => makeEl('v_flex'),
    Input: { new: () => makeEl('Input') },
    Editor: { new: () => makeEl('Editor') },
    TextView: { markdown: () => makeEl('TextView') },
    InputState: { new: (o) => new StubTextState(o) },
    TextareaState: { new: (o) => new StubTextState(o) },
    EditorState: { new: (o) => new StubTextState(o) },
    ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }) }) },
    WebSocket: class WebSocket {},
  },
}

const herdrStubUrl = 'data:text/javascript,' + encodeURIComponent(
  `const h = globalThis[${JSON.stringify(RUNTIME_KEY)}].herdr;
   export const { shared, setShared, spaces, panes, focused, agents, machines, layout, settings, theme, home, appHome, window, checking, props, run, openOverlay, closeOverlay, notify, exec, hc, readTextFile, watchFolder, terminals, keys, knownAgents, pickFiles, writeTextFile, setAgentOrder, nextCommand } = h;`
)
const gpuiStubUrl = 'data:text/javascript,' + encodeURIComponent(
  `const g = globalThis[${JSON.stringify(RUNTIME_KEY)}].gpui;
   export const { View, div, svg, image, h_flex, v_flex, Input, Editor, TextView, InputState, TextareaState, EditorState, ScrollHandle, WebSocket, Textarea, Popup, Popover } = g;`
)
const loaderUrl = 'data:text/javascript,' + encodeURIComponent(
  `export async function resolve(specifier, context, nextResolve) {
     if (specifier === 'herdr') return { url: ${JSON.stringify(herdrStubUrl)}, shortCircuit: true };
     if (specifier === 'gpui-kit' || specifier === 'gpui-base' || specifier === 'websocket') return { url: ${JSON.stringify(gpuiStubUrl)}, shortCircuit: true };
     return nextResolve(specifier, context);
   }`
)

register(loaderUrl)

const { Files } = await import('../mods/deck/files.js')
const { NewMenu } = await import('../mods/deck/newmenu.js')
const { Agents } = await import('../mods/deck/agents.js')
const { DeckSettings } = await import('../mods/deck/settings.js')
const { ChatPane } = await import('../../packages/deck-chat/mods/deck-chat/pane.js')

function makeCx() {
  const timers = []
  const intervals = []
  let stopped = false
  const cx = {
    bind_keys: (bindings) => bindings.length,
    focus_handle: () => ({ focus() {}, is_focused: () => false }),
    notify: () => {},
    stop_propagation: () => { stopped = true },
    propagate: () => { stopped = false },
    write_to_clipboard: () => {},
    spawn: (fn) => { Promise.resolve().then(() => fn(cx)) },
    sleep: () => Promise.resolve(),
    timer: { every: (_, fn) => intervals.push(fn), after: (ms, fn) => timers.push({ ms, fn }) },
    async _tick() {
      for (const fn of intervals) fn(cx)
      await new Promise((resolve) => setImmediate(resolve))
    },
    _flushTimers() { while (timers.length) timers.shift().fn(cx) },
    _resetStop() { stopped = false },
    _stopped() { return stopped },
  }
  return cx
}

function findWithPath(node, id, trail = []) {
  if (!node || typeof node !== 'object') return null
  const next = [...trail, node]
  if (node._id === id) return next
  for (const c of node._children ?? []) {
    const hit = findWithPath(c, id, next)
    if (hit) return hit
  }
  return null
}

function click(tree, id, cx) {
  const path = findWithPath(tree, id)
  assert.ok(path, `expected element id="${id}"`)
  cx._resetStop()
  for (let i = path.length - 1; i >= 0; i--) {
    path[i]._handlers?.['mouse_down:left']?.({ button: 'left', position: { x: 10, y: 10 } }, cx)
    if (cx._stopped()) break
  }
  cx._resetStop()
  for (let i = path.length - 1; i >= 0; i--) {
    path[i]._handlers?.click?.({ click_count: 1, modifiers: {} }, cx)
    if (cx._stopped()) break
  }
}

function resetState({ spaces, panes, focused, roots = {} }) {
  ls.clear()
  herdrState.shared = { 'deck.files.roots': { ...roots } }
  herdrState.spaces = spaces
  herdrState.panes = panes
  herdrState.terminals = []
  herdrState.agents = []
  herdrState.newTab = null
  herdrState.focused = focused
}

test('clicking parent crumbs navigates after switching between spaces with the same root', () => {
  const dir = '/Users/me/Project/Me/ai'
  const sp1 = { id: 'sp-1', name: 'one', folder: dir, machine: null, active: true }
  const sp2 = { id: 'sp-2', name: 'two', folder: dir, machine: null, active: false }
  resetState({
    spaces: [sp1, sp2],
    panes: [{ pane: 'p-1', cwd: dir }, { pane: 'p-2', cwd: dir }],
    focused: { space: 'sp-1', tab: 'tb-1', pane: 'p-1', cwd: dir },
  })

  const cx = makeCx()
  const view = new Files(cx)
  view.render(cx)

  // Switch to sp-2, which resolves to the exact same (on, root) as sp-1.
  sp1.active = false
  sp2.active = true
  herdrState.focused = { space: 'sp-2', tab: 'tb-2', pane: 'p-2', cwd: dir }
  let tree = view.render(cx)

  // Clicking the parent crumb updates sp-2 without mutating sp-1.
  click(tree, 'crumb-/Users/me/Project/Me', cx)
  cx._flushTimers()
  tree = view.render(cx)
  assert.equal(view.root, '/Users/me/Project/Me')
  assert.equal(herdrState.shared['deck.files.roots']['sp-2'], '/Users/me/Project/Me')
  assert.equal(herdrState.shared['deck.files.roots']['sp-1'], undefined)

  // Clicking a parent breadcrumb navigates further up for sp-2 and stops mouse_down propagation.
  const crumbPath = findWithPath(tree, 'crumb-/Users/me/Project')
  assert.ok(crumbPath)
  const crumbEl = crumbPath[crumbPath.length - 1]
  cx._resetStop()
  crumbEl._handlers?.['mouse_down:left']?.({ button: 'left', position: { x: 10, y: 10 } }, cx)
  assert.equal(cx._stopped(), true)

  click(tree, 'crumb-/Users/me/Project', cx)
  cx._flushTimers()
  view.render(cx)
  assert.equal(view.root, '/Users/me/Project')
  assert.equal(view.editing, false)
  assert.equal(herdrState.shared['deck.files.roots']['sp-2'], '/Users/me/Project')
  assert.equal(herdrState.shared['deck.files.roots']['sp-1'], undefined)
})

test('parent navigation works when initial render has no active space yet or falls back to focused space', () => {
  const dir = '/Users/me/Project/Me/ai'
  resetState({
    spaces: [],
    panes: [],
    focused: { space: 'sp-1', tab: 'tb-1', pane: null, cwd: dir },
  })

  const cx = makeCx()
  const view = new Files(cx)
  let tree = view.render(cx)

  // Even before spaces() reports an active entry, focused().space allows navigating up.
  click(tree, 'crumb-/Users/me/Project/Me', cx)
  cx._flushTimers()
  tree = view.render(cx)
  assert.equal(view.root, '/Users/me/Project/Me')
  assert.equal(herdrState.shared['deck.files.roots']['sp-1'], '/Users/me/Project/Me')

  // Once spaces() populates with the same root, clicking a parent crumb continues working.
  herdrState.spaces = [{ id: 'sp-1', name: 'one', folder: '/Users/me', machine: null, active: true }]
  tree = view.render(cx)
  click(tree, 'crumb-/Users/me', cx)
  cx._flushTimers()
  view.render(cx)
  assert.equal(view.root, '/Users/me')
  assert.equal(herdrState.shared['deck.files.roots']['sp-1'], '/Users/me')
})

test('the New menu starts agents in the focused chat’s folder, even with two hosts in the tab', () => {
  const chat = { pane: 'chat', tab: 'tb', mod: 'deck-chat', focused: true, terminal: null }
  resetState({
    spaces: [{ id: 'sp', active: true, folder: '/old', machine: null }],
    panes: [{ tab: 'tb', terminal: 't1', cwd: '/other' }, { tab: 'tb', terminal: 't2', cwd: '/current' }, chat],
    focused: { space: 'sp', tab: 'tb', pane: chat.pane, cwd: null },
  })
  herdrState.terminals = ['t1', 't2'].map((address) => ({
    address, argv: ['node', '/deck-chat/bridge.mjs', '--hand', `/tmp/${address}.json`],
  }))
  herdrState.shared['deck.chat.panes'] = { chat: 't2' }
  herdrState.shared['deck.chat.modes'] = { antigravity: 'chat' }
  herdrState.shared['new-menu.agents'] = { '': [{ key: 'antigravity', installed: true }, { key: 'codex', installed: true }] }
  const cx = makeCx()
  const start = (kind) => {
    herdrState.newTab = null
    click(new NewMenu(cx).render(), `nm-agent-${kind}`, cx)
    return herdrState.newTab
  }
  assert.equal(start('antigravity').props.cwd, '/current')
  assert.equal(start('codex').folder, '/current')
  click(new NewMenu(cx).render(), 'nm-terminal', cx)
  assert.equal(herdrState.newTab.folder, '/current')

  herdrState.terminals[1].foreground = { cwd: '/current/subdir' }
  assert.equal(start('antigravity').props.cwd, '/current/subdir')

  herdrState.shared['deck.chat.panes'] = {}
  assert.equal(start('antigravity').props.cwd, '/old')
  assert.equal(start('codex').folder, undefined)

  chat.focused = false
  herdrState.panes[0].focused = true
  assert.equal(start('antigravity').props.cwd, '/other')
  assert.equal(start('codex').folder, undefined)
})

test('Chat mode only opens new Deck agents as chats, including when Codex is running in a shell', async () => {
  const pane = { pane: 'p', terminal: 't', focused: true, cwd: '/work' }
  resetState({ spaces: [{ id: 'sp', active: true }], panes: [pane], focused: pane })
  herdrState.shared['new-menu.agents'] = { '': [{ key: 'codex', installed: true }] }
  herdrState.terminals = [{ address: 't', argv: ['/bin/zsh', '-l'], foreground: { argv: ['codex'] } }]
  herdrState.agents = [{ address: 't', pane: 'p', app: 'codex', status: 'working' }]
  herdrState.overlay = null
  const cx = makeCx()
  new Agents(cx)
  const settings = new DeckSettings(cx)
  settings.pickMode('codex', 'chat')
  click(new NewMenu(cx).render(), 'nm-agent-codex', cx)
  assert.equal(herdrState.newTab.mod, 'deck-chat')
  assert.equal(herdrState.newTab.props.kind, 'codex')
  for (const status of ['working', 'blocked', 'idle']) {
    herdrState.agents[0].status = status
    await cx._tick()
    assert.equal(herdrState.overlay, null)
  }

  // A new command typed into another shell after Chat was selected also stays in its terminal.
  herdrState.panes.push({ pane: 'p2', terminal: 't2', cwd: '/work' })
  herdrState.terminals.push({ address: 't2', argv: ['/bin/zsh', '-l'], foreground: { argv: ['codex'] } })
  herdrState.agents.push({ address: 't2', pane: 'p2', app: 'codex', status: 'idle' })
  await cx._tick()
  assert.equal(herdrState.overlay, null)
})

test('picking CLI leaves an open chat running even after the turn ends', async () => {
  const pane = { pane: 'p', tab: 'tb', mod: 'deck-chat', focused: true }
  resetState({ spaces: [{ id: 'sp', active: true, tabs: [{ id: 'tb' }] }], panes: [pane], focused: pane })
  herdrState.shared['deck.chat.panes'] = { p: 'c1' }
  herdrState.shared['deck.chat.modes'] = { codex: 'chat' }
  herdrState.shared['new-menu.agents'] = { '': [{ key: 'codex', installed: true }] }
  const cx = makeCx()
  // Skip the bridge connection and command loop. Run the pane's regular timers with a live chat.
  const chat = new ChatPane({ ...cx, spawn() {} }, { id: 'c1', kind: 'codex', terminal: 'host' })
  const sent = []
  chat.conn.state = 'live'
  chat.conn.send = (cmd) => sent.push(cmd)
  chat.conn.chat.turn = { since: 1 }
  new DeckSettings(cx).pickMode('codex', 'cli')
  click(new NewMenu(cx).render(), 'nm-agent-codex', cx)
  assert.deepEqual(herdrState.newTab.argv, ['codex'])
  await cx._tick()
  chat.conn.chat.turn = null
  await cx._tick()
  assert.deepEqual(sent, [])
})
