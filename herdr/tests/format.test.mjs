import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ago, duration, kfmt, tildify, relative, fileKind, machineOf, joinPath, parentDir, natural, num } from '../mods/deck/lib/format.js'

test('relative times and durations', () => {
  assert.equal(ago(1000 - 30_000, 1000), '30s')
  assert.equal(ago(0, 3 * 3600_000), '3h')
  assert.equal(duration(65_000), '1m 05s')
  assert.equal(duration(3_720_000), '1h 02m')
})

test('token counts', () => {
  assert.equal(kfmt(950), '950')
  assert.equal(kfmt(1500), '1.5k')
  assert.equal(kfmt(142_300), '142k')
  assert.equal(kfmt(2_400_000), '2.4M')
})

test('paths', () => {
  assert.equal(tildify('/Users/me/x', '/Users/me'), '~/x')
  assert.equal(tildify('/Users/meow', '/Users/me'), '/Users/meow')
  assert.equal(relative('/r', '/r/a/b.ts'), 'a/b.ts')
  assert.equal(joinPath('/r/', 'a'), '/r/a')
  assert.equal(parentDir('/r/a'), '/r')
  assert.equal(parentDir('/r'), '/')
})

test('file kinds pick the preview', () => {
  assert.equal(fileKind('README.md'), 'markdown')
  assert.equal(fileKind('index.HTML'), 'html')
  assert.equal(fileKind('logo.svg'), 'svg')
  assert.equal(fileKind('a.png'), 'image')
  assert.equal(fileKind('a.ts'), 'text')
})

test('machine prefixes on addresses', () => {
  assert.equal(machineOf('company/t8'), 'company')
  assert.equal(machineOf('t8'), null)
})

test('natural order: case-insensitive, numbers by value', () => {
  assert.deepEqual(['b', 'a10', 'a2', 'A1', 'a2.md'].sort(natural), ['A1', 'a2', 'a2.md', 'a10', 'b'])
})

test('num groups thousands', () => {
  assert.equal(num(0), '0')
  assert.equal(num(1234567), '1,234,567')
  assert.equal(num(999), '999')
})
