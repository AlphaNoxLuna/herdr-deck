import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ago, duration, kfmt, tildify, relative, fileKind, fileBadge, machineOf, joinPath, parentDir, natural, num, pathCrumbs, foldCrumbs, osKind } from '../mods/deck/lib/format.js'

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

test('path crumbs start at ~ under home, else at /', () => {
  assert.deepEqual(pathCrumbs('/Users/me/p/x', '/Users/me'), [
    { text: '~', path: '/Users/me' },
    { text: 'p', path: '/Users/me/p' },
    { text: 'x', path: '/Users/me/p/x' },
  ])
  assert.deepEqual(pathCrumbs('/Users/me', '/Users/me'), [{ text: '~', path: '/Users/me' }])
  assert.deepEqual(pathCrumbs('/etc/nginx', '/Users/me'), [
    { text: '/', path: '/' },
    { text: 'etc', path: '/etc' },
    { text: 'nginx', path: '/etc/nginx' },
  ])
  assert.deepEqual(pathCrumbs('/Users/meow', '/Users/me').map((c) => c.text), ['/', 'Users', 'meow'])
  assert.deepEqual(pathCrumbs('/', '/Users/me'), [{ text: '/', path: '/' }])
  assert.deepEqual(pathCrumbs('/home/u/x', null).map((c) => c.text), ['/', 'home', 'u', 'x'])
})

test('crumbs that do not fit fold their middle into a "…", keeping the first and the last', () => {
  const crumbs = ['~', 'a', 'b', 'c', 'd'].map((text) => ({ text, path: text }))
  const byCount = (list) => list.length * 10
  assert.deepEqual(foldCrumbs(crumbs, 50, byCount), { shown: crumbs, hidden: [], tight: false })
  const two = foldCrumbs(crumbs, 40, byCount)
  assert.deepEqual(two.shown, [crumbs[0], null, crumbs[3], crumbs[4]])
  assert.deepEqual(two.hidden, [crumbs[1], crumbs[2]])
  assert.equal(two.tight, false)
  const all = foldCrumbs(crumbs, 5, byCount)
  assert.deepEqual(all.shown, [crumbs[0], null, crumbs[4]])
  assert.deepEqual(all.hidden, crumbs.slice(1, 4))
  assert.equal(all.tight, true)
  assert.equal(foldCrumbs(crumbs.slice(0, 2), 5, byCount).tight, true)
})

test("a machine's OS picks its mark", () => {
  for (const os of ['macos', 'Darwin', 'macOS 27']) assert.equal(osKind(os), 'apple')
  for (const os of ['windows', 'Windows_NT', 'MINGW64_NT-10.0', 'MSYS_NT-10.0', 'CYGWIN_NT-10.0']) assert.equal(osKind(os), 'windows')
  for (const os of ['linux', 'Linux', 'Ubuntu 24.04']) assert.equal(osKind(os), 'linux')
  for (const os of ['FreeBSD', '', null, undefined]) assert.equal(osKind(os), 'monitor')
})

test('fileBadge keeps dark colors by default and switches to darker tones on light themes', () => {
  assert.deepEqual(fileBadge('app.ts'), { label: 'TS', color: '#5ab0ff' })
  assert.deepEqual(fileBadge('README.md'), { label: 'MD', color: '#c8f25a' })
  assert.deepEqual(fileBadge('app.ts', true), { label: 'TS', color: '#1d6fd8' })
  assert.deepEqual(fileBadge('README.md', true), { label: 'MD', color: '#4d7c0f' })
  assert.deepEqual(fileBadge('index.js', true), { label: 'JS', color: '#9a6700' })
  assert.deepEqual(fileBadge('Makefile', true), { label: '··', color: '#7c8696' })
})
