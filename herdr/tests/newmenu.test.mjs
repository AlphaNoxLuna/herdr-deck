import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MENU_PAD, ROW_H, HEADER_H, STATUS_H, SEP_H, MAX_HEIGHT,
  installedAgents, newMenuLayout, formatShortcut,
} from '../mods/deck/lib/newmenu.js'

test('installedAgents keeps only installed non-shell agents in original order', () => {
  const input = [
    { key: 'claude', name: 'Claude Code', installed: true },
    { key: 'pi', name: 'Pi', installed: false },
    { key: 'codex', name: 'Codex', installed: true },
    { key: 'shell', name: 'Shell', installed: true },
    { key: 'opencode', name: 'OpenCode', installed: false },
    { key: 'antigravity', name: 'Antigravity', installed: true },
  ]
  assert.deepEqual(installedAgents(input).map((a) => a.key), ['claude', 'codex', 'antigravity'])
  assert.deepEqual(installedAgents(null), [])
  assert.deepEqual(installedAgents([]), [])
})

test('newMenuLayout sizes tightly for installed agents and caps at MAX_HEIGHT', () => {
  const base = MENU_PAD * 2 + ROW_H * 2 + SEP_H + ROW_H * 3
  const three = newMenuLayout({ installedCount: 3 })
  assert.equal(three.showAgents, true)
  assert.equal(three.status, null)
  assert.equal(three.height, base + HEADER_H + 3 * ROW_H)

  const many = newMenuLayout({ installedCount: 25 })
  assert.equal(many.showAgents, true)
  assert.equal(many.height, MAX_HEIGHT)
})

test('newMenuLayout hides the agent section when zero agents are installed', () => {
  const base = MENU_PAD * 2 + ROW_H * 2 + SEP_H + ROW_H * 3
  const none = newMenuLayout({ installedCount: 0, loading: false, failed: false })
  assert.equal(none.showAgents, false)
  assert.equal(none.status, null)
  assert.equal(none.height, base)
})

test('newMenuLayout shows checking or failed status only when no installed agents are available', () => {
  const base = MENU_PAD * 2 + ROW_H * 2 + SEP_H + ROW_H * 3
  const checking = newMenuLayout({ installedCount: 0, loading: true })
  assert.equal(checking.showAgents, true)
  assert.equal(checking.status, 'checking')
  assert.equal(checking.height, base + HEADER_H + STATUS_H)

  const failed = newMenuLayout({ installedCount: 0, failed: true })
  assert.equal(failed.showAgents, true)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.height, base + HEADER_H + STATUS_H)

  const cachedButFailed = newMenuLayout({ installedCount: 2, failed: true })
  assert.equal(cachedButFailed.showAgents, true)
  assert.equal(cachedButFailed.status, null)
  assert.equal(cachedButFailed.height, base + HEADER_H + 2 * ROW_H)
})

test('newMenuLayout keeps the agent section visible with an empty status when configurable is true', () => {
  const base = MENU_PAD * 2 + ROW_H * 2 + SEP_H + ROW_H * 3
  const empty = newMenuLayout({ installedCount: 0, loading: false, failed: false, configurable: true })
  assert.equal(empty.showAgents, true)
  assert.equal(empty.status, 'empty')
  assert.equal(empty.height, base + HEADER_H + STATUS_H)
})

test('formatShortcut formats macOS and non-macOS bindings', () => {
  assert.equal(formatShortcut('cmd-t', true), '⌘T')
  assert.equal(formatShortcut('cmd-n', true), '⌘N')
  assert.equal(formatShortcut('secondary-t', true), '⌘T')
  assert.equal(formatShortcut('secondary-t', false), 'Ctrl T')
  assert.equal(formatShortcut('cmd-shift-p', true), '⇧⌘P')
  assert.equal(formatShortcut('', true), '')
})
