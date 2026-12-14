import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CACHE, probeScript, parseProbe, nodeReady, packScript, parsePack, uploadSteps, bridgeAt, handAt, pieces } from '../mods/deck-chat/lib/remote.js'

const MOD = fileURLToPath(new URL('../mods/deck-chat/', import.meta.url))

/**
 * A home whose login shell (`$SHELL`, named `shell`) runs commands with PATH = bin only, printing
 * some rc-file chatter first, as people's shells do. `node` in bin, if given, reports `node`.
 */
function machine(t, { shell = 'zsh', node } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-remote-')))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const sh = join(home, 'shells', shell)
  mkdirSync(join(home, 'shells'))
  // Called as `<shell> -lic '<command>'`.
  writeFileSync(sh, `#!/bin/sh\necho 'Welcome back!'\nPATH="${bin}:/usr/bin:/bin" exec /bin/sh -c "$2"\n`)
  chmodSync(sh, 0o755)
  if (node) {
    writeFileSync(join(bin, 'node'), `#!/bin/sh\necho ${node}\n`)
    chmodSync(join(bin, 'node'), 0o755)
  }
  return { home, shell: sh, bin }
}

const probe = (m, version = 'v-1') => parseProbe(execFileSync('/bin/sh', ['-c', probeScript(), 'deck-chat', CACHE, version], {
  env: { HOME: m.home, SHELL: m.shell, PATH: '/usr/bin:/bin' },
  encoding: 'utf8',
}))

test('the probe finds node the way the bridge will, through the login shell, and says where home is', (t) => {
  const m = machine(t, { node: 'v22.14.0' })
  assert.deepEqual(probe(m), { home: m.home, shell: m.shell, node: join(m.bin, 'node'), version: 'v22.14.0', have: false })
})

test('no node in the login shell: the probe says so', (t) => {
  const m = machine(t)
  assert.deepEqual(probe(m), { home: m.home, shell: m.shell, node: '', version: '', have: false })
})

test('a login shell that doesn’t speak sh (fish) gives way to /bin/sh, as the host terminal does', (t) => {
  const m = machine(t, { shell: 'fish' })
  assert.equal(probe(m).shell, '/bin/sh')
})

// The bridge needs Node 22 or newer, run by path from the shell that found it.
test('the bridge can run with node 22 or newer found on a path', () => {
  assert.equal(nodeReady({ node: '/usr/local/bin/node', version: 'v22.14.0' }), true)
  assert.equal(nodeReady({ node: '/opt/homebrew/bin/node', version: 'v26.7.0' }), true)
  assert.equal(nodeReady({ node: '/usr/bin/node', version: 'v20.11.1' }), false)
  assert.equal(nodeReady({ node: '', version: '' }), false)
  // A shell function (lazy nvm) isn't something `exec` can start.
  assert.equal(nodeReady({ node: 'node', version: 'v22.1.0' }), false)
})

/** Packs a mod folder on this machine, as the launch does. */
const pack = (folder) => parsePack(execFileSync('/bin/sh', ['-c', packScript(), 'deck-chat', folder], { encoding: 'utf8', maxBuffer: 1 << 24 }))

/** Runs the upload's steps against machine m, as the launch does through exec(…, { on }). */
function upload(m, packed, size) {
  return uploadSteps(packed.version, packed.payload, 'x1', size).map(([script, args]) =>
    execFileSync('/bin/sh', ['-c', script, 'deck-chat', ...args], { env: { HOME: m.home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' }).trim())
}

function modFolder(files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-mod-')))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

test('the bridge and its lib arrive whole, as a module folder, and the probe then finds that version there', (t) => {
  const m = machine(t, { node: 'v22.14.0' })
  const mod = modFolder({ 'bridge.mjs': 'import "./lib/a.js"\n', 'lib/a.js': 'export const a = "\u00e9t\u00e9"\n', 'lib/b.js': 'export const b = 2\n', 'composer.js': 'pane only\n' })
  const packed = pack(mod)
  assert.match(packed.version, /^v-\d+-\d+$/)
  assert.deepEqual(upload(m, packed), ['INSTALLED'])
  const at = join(m.home, CACHE, packed.version)
  assert.equal(readFileSync(join(at, 'lib/a.js'), 'utf8'), 'export const a = "\u00e9t\u00e9"\n')
  assert.equal(readFileSync(join(at, 'bridge.mjs'), 'utf8'), 'import "./lib/a.js"\n')
  assert.deepEqual(JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')), { type: 'module' })
  assert.equal(existsSync(join(at, 'composer.js')), false)
  assert.equal(probe(m, packed.version).have, true)
  assert.equal(probe(m, 'v-0-0').have, false)
})

test('a payload too long for one argument goes in pieces, and the pieces are cleaned up', (t) => {
  const m = machine(t)
  const mod = modFolder({ 'bridge.mjs': 'x'.repeat(5000), 'lib/a.js': 'y' })
  const packed = pack(mod)
  const out = upload(m, packed, 40)
  assert.ok(out.length > 2)
  assert.equal(out.at(-1), 'INSTALLED')
  assert.equal(readFileSync(join(m.home, CACHE, packed.version, 'bridge.mjs'), 'utf8'), 'x'.repeat(5000))
  assert.deepEqual(readdirSync(join(m.home, CACHE)), [packed.version])
})

test('the version follows the content: same files, same version; a changed file, a new one', () => {
  const a = pack(modFolder({ 'bridge.mjs': 'b', 'lib/a.js': 'a' }))
  assert.equal(pack(modFolder({ 'bridge.mjs': 'b', 'lib/a.js': 'a' })).version, a.version)
  assert.notEqual(pack(modFolder({ 'bridge.mjs': 'b', 'lib/a.js': 'A' })).version, a.version)
  assert.notEqual(pack(modFolder({ 'bridge.mjs': 'b', 'lib/c.js': 'a' })).version, a.version)
})

test('a version already there is kept as it is, and only the newest few versions stay', (t) => {
  const m = machine(t)
  const versions = []
  for (const n of [1, 2, 3, 4]) {
    const packed = pack(modFolder({ 'bridge.mjs': `v${n}`, 'lib/a.js': 'a' }))
    assert.deepEqual(upload(m, packed), ['INSTALLED'])
    versions.push(packed.version)
    execFileSync('/bin/sh', ['-c', `touch -t 20260101000${n} "$1"`, 'x', join(m.home, CACHE, packed.version)])
  }
  const again = pack(modFolder({ 'bridge.mjs': 'v4', 'lib/a.js': 'a' }))
  assert.deepEqual(upload(m, again), ['HAD'])
  assert.deepEqual(readdirSync(join(m.home, CACHE)).sort(), versions.slice(1).sort())
})

// The real bridge, copied the way it reaches another machine, loads everything it imports from
// the copy (lib/ and nothing else), on Node versions that read .js as CommonJS by default too.
test('the shipped bridge runs from its copy', (t) => {
  const m = machine(t)
  const packed = pack(MOD)
  upload(m, packed)
  let usage = ''
  try {
    execFileSync(process.execPath, [join(m.home, CACHE, packed.version, 'bridge.mjs')], { encoding: 'utf8', stdio: 'pipe' })
  } catch (e) {
    usage = `${e.status} ${e.stderr}`
  }
  assert.match(usage, /^2 usage: node bridge\.mjs --kind claude/)
})

test('on a machine, the bridge runs from its version’s copy and writes its handshake beside the copies', () => {
  assert.equal(bridgeAt('/home/a', 'v-1-2'), '/home/a/.cache/herdr-deck/chat/v-1-2/bridge.mjs')
  assert.equal(handAt('/home/a', 'c-1'), '/home/a/.cache/herdr-deck/chat/hand/c-1.json')
})

test('what one exec writes goes in pieces of at most so many characters, none ending inside a character', () => {
  assert.deepEqual(pieces('abcdefg', 3), ['abc', 'def', 'g'])
  assert.deepEqual(pieces('', 3), [''])
  assert.deepEqual(pieces('ab😀c', 3), ['ab', '😀c'])
})
