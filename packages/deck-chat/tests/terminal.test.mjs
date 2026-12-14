import { test } from 'node:test'
import assert from 'node:assert/strict'
import { osc7501, logLine } from '../mods/deck-chat/lib/terminal.js'

// Herdr-core keeps a 7501 report only when its key=value pairs are joined by colons and every key is
// one it knows; `state` and `app` are all Herdr needs to show the host terminal as that agent.
test('the status report is OSC 7501 with colon-joined state and app, ended by BEL', () => {
  assert.equal(osc7501({ state: 'working', app: 'claude-code' }), '\x1b]7501;state=working:app=claude-code\x07')
  assert.equal(osc7501({ state: 'idle', app: 'claude-code' }), '\x1b]7501;state=idle:app=claude-code\x07')
})

test('a blocked report says what it waits for', () => {
  assert.equal(osc7501({ state: 'blocked', app: 'claude-code', kind: 'permission' }), '\x1b]7501;state=blocked:app=claude-code:kind=permission\x07')
})

test('log lines carry the time and end the line', () => {
  assert.equal(logLine('listening', new Date(2026, 11, 14, 9, 5, 7)), '\x1b[2m09:05:07\x1b[0m listening\n')
})
