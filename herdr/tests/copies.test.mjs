import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Files the deck mod and the parts that are mods of their own each ship, kept byte for byte the same:
// a mod loads only from its own folder, so a shared helper is copied, and a fix goes into every copy.
const DECK = new URL('../mods/deck/', import.meta.url)
const PACKAGE = (name) => new URL(`../../packages/${name}/mods/${name}/`, import.meta.url)
const COPIES = {
  'kit.js': ['deck-git', 'deck-browser', 'deck-chat'],
  'filetab.js': ['deck-chat'],
  'menu.js': ['deck-git'],
  'browser.js': ['deck-browser'],
  'lib/browser.js': ['deck-browser', 'deck-chat'],
  'lib/entries.js': ['deck-chat'],
  'lib/format.js': ['deck-git', 'deck-chat'],
  'lib/gitparse.js': ['deck-git'],
  'lib/handoff.js': ['deck-chat'],
  'lib/i18n.js': ['deck-git', 'deck-browser', 'deck-chat'],
  'lib/modes.js': ['deck-chat'],
  'lib/sessionlog.js': ['deck-chat'],
  'lib/theme.js': ['deck-git', 'deck-browser', 'deck-chat'],
}

for (const [file, mods] of Object.entries(COPIES)) {
  test(`${file} is the same in deck and ${mods.join(', ')}`, () => {
    const deck = readFileSync(new URL(file, DECK), 'utf8')
    for (const mod of mods) assert.equal(readFileSync(new URL(file, PACKAGE(mod)), 'utf8'), deck, `${mod}/${file} differs from deck/${file}`)
  })
}

// A piece of a file copied into a file of another mod that isn't a copy as a whole.
test('deck-chat’s Workspace Snapshot script for a handoff is Deck’s', async () => {
  const { GIT_SNAPSHOT_SH } = await import('../mods/deck/lib/collect.js')
  const chat = await import('../../packages/deck-chat/mods/deck-chat/lib/switch.js')
  assert.equal(chat.GIT_SNAPSHOT_SH, GIT_SNAPSHOT_SH)
})
